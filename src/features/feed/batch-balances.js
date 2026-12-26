/** @file Batch location balances — remaining stays the sum of balance rows. */

import { getAll, getById, add, update, remove, runDurableWrite } from '../../data/store.js';
import { isCertificationCaptureReleased } from '../../data/schema-release.js';
import * as BatchEntity from '../../entities/batch.js';
import * as BalanceEntity from '../../entities/batch-location-balance.js';
import * as MoveEntity from '../../entities/batch-move.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';

export function balancesFor(batchId) {
  return getAll('batchLocationBalances').filter(row => row.batchId === batchId);
}

export function positiveBalances(batchId) {
  return balancesFor(batchId).filter(row => Number(row.quantity) > 0);
}

export function movesFor(batchId) {
  return getAll('batchMoves')
    .filter(row => row.batchId === batchId)
    .sort((a, b) => {
      const byDate = (b.movedAt || '').localeCompare(a.movedAt || '');
      if (byDate !== 0) return byDate;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
}

export function locationName(locationId) {
  if (!locationId) return '';
  return getById('locations', locationId)?.name || '';
}

/**
 * Card summary. One holding shows the name. Several show "Name (qty) · Name (qty)".
 * No balance rows yet returns null.
 */
export function locationSummaryText(batchId) {
  const rows = balancesFor(batchId);
  if (!rows.length) return null;
  const holding = rows.filter(row => Number(row.quantity) > 0);
  const shown = holding.length ? holding : rows;
  const named = shown.map(row => ({
    name: locationName(row.locationId) || '?',
    qty: row.quantity,
  })).sort((a, b) => a.name.localeCompare(b.name));
  if (named.length === 1) return named[0].name;
  return named.map(row => `${row.name} (${row.qty})`).join(' · ');
}

function upsertBalance(operationId, batchId, locationId, quantity) {
  const existing = balancesFor(batchId).find(row => row.locationId === locationId);
  if (existing) {
    update('batchLocationBalances', existing.id, { quantity },
      BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
    return existing.id;
  }
  const record = BalanceEntity.create({ operationId, batchId, locationId, quantity });
  add('batchLocationBalances', record,
    BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
  return record.id;
}

/** When the batch has balance rows, remaining becomes their sum. */
export function syncRemaining(batchId) {
  const rows = balancesFor(batchId);
  if (!rows.length) return;
  const batch = getById('batches', batchId);
  if (!batch) return;
  const remaining = rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  if (Number(batch.remaining) === remaining) return;
  update('batches', batchId, { remaining },
    BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
}

/** One placement: a balance row and a move with a null source. No remaining sync. */
function writeInitialPlacement({ operationId, batchId, locationId, quantity, movedAt, notes }) {
  upsertBalance(operationId, batchId, locationId, quantity);
  const move = MoveEntity.create({
    operationId,
    batchId,
    fromLocationId: null,
    toLocationId: locationId,
    quantity,
    movedAt: movedAt || getLocalTodayStr(),
    notes: notes || null,
  });
  add('batchMoves', move, MoveEntity.validate, MoveEntity.toSupabaseShape, 'batch_moves');
  return move;
}

/** First placement: one balance and one move with a null source. */
export function placeInitialBalance(args) {
  const move = writeInitialPlacement(args);
  syncRemaining(args.batchId);
  return move;
}

/** Shift quantity between two holdings and record the move. No remaining sync. */
function writeTransfer({ operationId, batchId, fromLocationId, toLocationId, quantity, movedAt, notes }) {
  const from = balancesFor(batchId).find(row => row.locationId === fromLocationId);
  const to = balancesFor(batchId).find(row => row.locationId === toLocationId);
  const toQty = Number(to?.quantity || 0) + quantity;
  upsertBalance(operationId, batchId, fromLocationId, Number(from.quantity) - quantity);
  upsertBalance(operationId, batchId, toLocationId, toQty);
  const move = MoveEntity.create({
    operationId,
    batchId,
    fromLocationId,
    toLocationId,
    quantity,
    movedAt: movedAt || getLocalTodayStr(),
    notes: notes || null,
  });
  add('batchMoves', move, MoveEntity.validate, MoveEntity.toSupabaseShape, 'batch_moves');
  return move;
}

/**
 * Move quantity from one holding to another.
 * @returns {string|null} error message, or null on success
 */
export function moveBatchQuantity({ operationId, batchId, fromLocationId, toLocationId, quantity, movedAt, notes }) {
  if (!fromLocationId || !toLocationId) return 'location';
  if (fromLocationId === toLocationId) return 'same';
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return 'quantity';
  const from = balancesFor(batchId).find(row => row.locationId === fromLocationId);
  if (!from || quantity > Number(from.quantity)) return 'tooMuch';
  writeTransfer({ operationId, batchId, fromLocationId, toLocationId, quantity, movedAt, notes });
  syncRemaining(batchId);
  return null;
}

/**
 * Apply a change in the batch total onto one balance.
 * Batches with no balances only update remaining (not yet placed).
 * @returns {string|null}
 */
export function applyRemainingDelta(batchId, locationId, delta) {
  const batch = getById('batches', batchId);
  if (!batch) return 'missing';
  const rows = balancesFor(batchId);
  if (!rows.length) {
    const remaining = Number(batch.remaining) + delta;
    if (remaining < 0) return 'tooMuch';
    update('batches', batchId, { remaining },
      BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    return null;
  }
  const targetId = rows.length === 1 ? rows[0].locationId : locationId;
  const target = rows.find(row => row.locationId === targetId);
  if (!target) return 'location';
  const next = Number(target.quantity) + delta;
  if (next < 0) return 'tooMuch';
  upsertBalance(batch.operationId, batchId, target.locationId, next);
  syncRemaining(batchId);
  return null;
}

/** Tiny slack so 0.1 + 0.2 is not treated as more than 0.3. */
const STOCK_EPSILON = 1e-9;

/** The exact quantity deductDelivery will draw from for this batch and store. */
export function availableDeliveryStock(batchId, sourceLocationId) {
  const batch = getById('batches', batchId);
  if (!batch) return { status: 'missing' };
  const rows = balancesFor(batchId);
  if (!rows.length) {
    return { status: 'ok', available: Number(batch.remaining), poolKey: batchId };
  }
  const source = rows.find(row => row.locationId === sourceLocationId && Number(row.quantity) > 0);
  if (!source) return { status: 'location' };
  return {
    status: 'ok',
    available: Number(source.quantity),
    poolKey: `${batchId}\0${source.locationId}`,
  };
}

/** True when requested stock is short of available, using the deduction's comparison. */
export function exceedsAvailableStock(requested, available) {
  return Number(requested) - Number(available) > STOCK_EPSILON;
}

/** Deduct a delivery from one positive balance and keep remaining in sync. */
export function deductDelivery(batchId, sourceLocationId, quantity) {
  const stock = availableDeliveryStock(batchId, sourceLocationId);
  if (stock.status !== 'ok') return stock.status;
  if (exceedsAvailableStock(quantity, stock.available)) return 'tooMuch';
  const batch = getById('batches', batchId);
  const rows = balancesFor(batchId);
  if (!rows.length) {
    update('batches', batchId, { remaining: Math.max(0, stock.available - quantity) },
      BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    return null;
  }
  upsertBalance(batch.operationId, batchId, sourceLocationId, Math.max(0, stock.available - quantity));
  syncRemaining(batchId);
  return null;
}

// ---------------------------------------------------------------------------
// #594 / OI-0290: Move all / Move part as one durable write
// ---------------------------------------------------------------------------

/** Error with a stable `code` the Move sheet maps to a message. */
function batchMoveError(code) {
  const error = new Error(`batch-move-${code}`);
  error.code = code;
  return error;
}

const sameFarmLocation = (operationId, locationId) =>
  Boolean(locationId) && getById('locations', locationId)?.operationId === operationId;

/**
 * Validate a Move all / Move part request against current balances.
 * Pure: reads state, writes nothing.
 * `mode` is 'all' or 'part'. Only 'part' reads `quantity`.
 * @returns {{error: string}|{kind: 'transfer'|'place'|'place-split', quantity: number, restQuantity?: number}}
 *   error codes: missing, location, rest, same, quantity, tooMuch, nothing
 */
export function planBatchMove({ operationId, batchId, mode, fromLocationId, toLocationId, restLocationId, quantity }) {
  const batch = getById('batches', batchId);
  if (!batch || batch.operationId !== operationId) return { error: 'missing' };
  const rows = balancesFor(batchId);
  const unplaced = rows.length === 0;
  const holding = unplaced
    ? Number(batch.remaining)
    : Number(rows.find(row => row.locationId === fromLocationId)?.quantity ?? 0);
  if (!(holding > 0)) return { error: 'nothing' };
  if (!sameFarmLocation(operationId, toLocationId)) return { error: 'location' };
  if (!unplaced) {
    if (!sameFarmLocation(operationId, fromLocationId)) return { error: 'location' };
    if (fromLocationId === toLocationId) return { error: 'same' };
  }
  let moved = holding;
  if (mode === 'part') {
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return { error: 'quantity' };
    if (quantity - holding > STOCK_EPSILON) return { error: 'tooMuch' };
    // Equal to the whole holding is Move all: no sliver left behind.
    if (holding - quantity > STOCK_EPSILON) moved = quantity;
  }
  if (!unplaced) return { kind: 'transfer', quantity: moved };
  if (moved === holding) return { kind: 'place', quantity: moved };
  // Never leave an unplaced remainder: the rest needs a place too.
  if (!sameFarmLocation(operationId, restLocationId)) return { error: 'rest' };
  if (restLocationId === toLocationId) return { error: 'same' };
  return { kind: 'place-split', quantity: moved, restQuantity: holding - moved };
}

/**
 * Apply a Move all / Move part. Synchronous. Throws an Error with `.code`
 * on a failed validation, so a durable wrapper rolls everything back.
 * @returns {string} id of the batch_moves row for the part that moved to `toLocationId`
 */
function writeBatchMove(args) {
  const plan = planBatchMove(args);
  if (plan.error) throw batchMoveError(plan.error);
  const { operationId, batchId, fromLocationId, toLocationId, restLocationId, movedAt, notes } = args;
  let move;
  if (plan.kind === 'transfer') {
    move = writeTransfer({ operationId, batchId, fromLocationId, toLocationId, quantity: plan.quantity, movedAt, notes });
  } else {
    if (plan.kind === 'place-split') {
      writeInitialPlacement({ operationId, batchId, locationId: restLocationId, quantity: plan.restQuantity, movedAt, notes });
    }
    move = writeInitialPlacement({ operationId, batchId, locationId: toLocationId, quantity: plan.quantity, movedAt, notes });
  }
  // A move never changes the batch total. Only repair real drift, not float dust.
  const batch = getById('batches', batchId);
  const sum = balancesFor(batchId).reduce((total, row) => total + Number(row.quantity || 0), 0);
  if (Math.abs(sum - Number(batch.remaining)) > STOCK_EPSILON) syncRemaining(batchId);
  return move.id;
}

/** Execution key for one Adjust save (one per sheet open, so a repeat tap replays). */
export const batchAdjustExecutionKey = (operationId) =>
  JSON.stringify([operationId, 'batch-adjust', crypto.randomUUID(), 1]);

/** Execution key for one Move save (one per sheet open, so a repeat tap replays). */
export const batchMoveExecutionKey = (operationId) =>
  JSON.stringify([operationId, 'batch-move', crypto.randomUUID(), 1]);

/**
 * Move all or part of one holding as ONE durable write: balances, move rows and
 * remaining commit together or not at all. The receipt's `savedRecordId` is the
 * batch_moves id. Throws (with `.code` for validation failures) and writes nothing.
 * @param {{operationId: string, batchId: string, mode: 'all'|'part', fromLocationId?: string,
 *   toLocationId: string, restLocationId?: string, quantity?: number, movedAt?: string, notes?: string|null}} args
 * @param {string} key  from batchMoveExecutionKey
 */
export function commitBatchMove(args, key) {
  return runDurableWrite(key, () => writeBatchMove(args));
}

// ---------------------------------------------------------------------------
// #604: first placement (Set location / create-or-edit batch) as one durable write
// ---------------------------------------------------------------------------

/**
 * Validate a first placement. Pure: reads state, writes nothing.
 * @returns {{error: string}|{ok: true}}
 *   error codes: missing, location, quantity, placed
 */
export function planInitialPlacement({ operationId, batchId, locationId, quantity }) {
  const batch = getById('batches', batchId);
  if (!batch || batch.operationId !== operationId) return { error: 'missing' };
  if (balancesFor(batchId).length) return { error: 'placed' };
  if (!sameFarmLocation(operationId, locationId)) return { error: 'location' };
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return { error: 'quantity' };
  return { ok: true };
}

/**
 * Place the first holding of a never-placed batch. Throws an Error with `.code`
 * on a failed validation so a durable wrapper rolls everything back. Exported for a caller that is
 * already inside its own durable write (OI-0344a: the harvest-batch save in batch-sheets.js).
 * @returns {string} id of the batch_moves row
 */
export function writeInitialPlacementCommit(args) {
  const plan = planInitialPlacement(args);
  if (plan.error) throw batchMoveError(plan.error);
  const { operationId, batchId, locationId, quantity, movedAt, notes } = args;
  const move = writeInitialPlacement({ operationId, batchId, locationId, quantity, movedAt, notes });
  // Placement of `remaining` should not rewrite the batch row. Only repair real drift.
  const batch = getById('batches', batchId);
  const sum = balancesFor(batchId).reduce((total, row) => total + Number(row.quantity || 0), 0);
  if (Math.abs(sum - Number(batch.remaining)) > STOCK_EPSILON) syncRemaining(batchId);
  return move.id;
}

/** Execution key for one Set-location / first-placement save (one per sheet open). */
export const batchPlaceExecutionKey = (operationId) =>
  JSON.stringify([operationId, 'batch-place', crypto.randomUUID(), 1]);

/**
 * First placement as ONE durable write: the balance row and the move (from null)
 * commit together or not at all. The receipt's `savedRecordId` is the batch_moves
 * id. Throws (with `.code` for validation failures) and writes nothing.
 * `placeInitialBalance` stays for fixtures and callers already inside a durable write.
 * @param {string} key  from batchPlaceExecutionKey
 */
export function commitInitialPlacement(args, key) {
  return runDurableWrite(key, () => writeInitialPlacementCommit(args));
}

export function deleteBatchWithLocations(batchId) {
  if (isCertificationCaptureReleased()) {
    update('batches', batchId, { archived: true }, BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    return;
  }
  const balanceIds = balancesFor(batchId).map(row => row.id);
  const moveIds = getAll('batchMoves').filter(row => row.batchId === batchId).map(row => row.id);
  for (const id of balanceIds) remove('batchLocationBalances', id, 'batch_location_balances');
  for (const id of moveIds) remove('batchMoves', id, 'batch_moves');
  remove('batches', batchId, 'batches');
}

/** Preflight an explicit return without repairing or relocating existing stock. */
export function validateDeliveryRestore(batchId, locationId, quantity) {
  const batch = getById('batches', batchId), rows = balancesFor(batchId);
  if (!batch) return 'missing';
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(Number(batch.remaining) + quantity)) return 'quantity';
  if (rows.length && Math.abs(rows.reduce((sum, row) => sum + Number(row.quantity), 0) - Number(batch.remaining)) > STOCK_EPSILON) return 'drift';
  if (rows.length && !locationId) return 'location';
  if (locationId && getById('locations', locationId)?.operationId !== batch.operationId) return 'location';
  if (!rows.length && locationId && Number(batch.remaining) > 0) return 'unlocated';
  return null;
}
export function restoreDelivery(batchId, locationId, quantity) {
  const error = validateDeliveryRestore(batchId, locationId, quantity);
  if (error) return error;
  const batch = getById('batches', batchId), rows = balancesFor(batchId);
  if (!rows.length && !locationId) return applyRemainingDelta(batchId, null, quantity);
  const current = rows.find(row => row.locationId === locationId);
  upsertBalance(batch.operationId, batchId, locationId, Number(current?.quantity ?? 0) + quantity);
  syncRemaining(batchId);
  return null;
}
