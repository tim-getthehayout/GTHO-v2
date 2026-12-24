/** @file #594 / OI-0290 — Feed batch Move all / Move part from the listing (slice 1a).
 *
 * Brief: session_briefs/FEED_BATCH_MOVE_2026-12-04.md (section 2.6 acceptance tests 1-12).
 * Real Feed screen in jsdom, synthetic ids only, no SQL, no migration. Test names
 * start with the acceptance number: "T1 ..." to "T12 ...".
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

const forced = vi.hoisted(() => ({ failMoveValidate: false }));
vi.mock('../../../../src/entities/batch-move.js', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    validate: (record) => (forced.failMoveValidate
      ? { valid: false, errors: ['forced failure'] }
      : original.validate(record)),
  };
});

import { _reset, add, getAll, getById, setSyncAdapter } from '../../../../src/data/store.js';
import { getDurableWriteReceipt } from '../../../../src/data/local-storage.js';
import { renderFeedScreen } from '../../../../src/features/feed/index.js';
import { openBatchDetails } from '../../../../src/features/feed/batch-detail.js';
import {
  placeInitialBalance, commitBatchMove, planBatchMove, batchMoveExecutionKey, balancesFor,
  availableDeliveryStock, deductDelivery, moveBatchQuantity,
} from '../../../../src/features/feed/batch-balances.js';
import { computeOnHandDm, locationMismatches } from '../../../../src/calcs/stored-forage-forecast.js';
import { onHandDmPrice } from '../../../../src/calcs/stored-forage-cost.js';
import { receiptsByDate } from '../../../../src/calcs/stored-forage-lock.js';
import { getLocalTodayStr } from '../../../../src/utils/date-utils.js';
import { setLocale, t } from '../../../../src/i18n/i18n.js';
import en from '../../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../../src/entities/operation.js';
import * as FarmEntity from '../../../../src/entities/farm.js';
import * as LocationEntity from '../../../../src/entities/location.js';
import * as FeedTypeEntity from '../../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../../src/entities/batch.js';

const OP = '00000000-0000-0000-0000-000005940001';
const OTHER_OP = '00000000-0000-0000-0000-000005940002';
const FARM = '00000000-0000-0000-0000-000005940003';
const BARN = '00000000-0000-0000-0000-000005940011';
const SHED = '00000000-0000-0000-0000-000005940012';
const LOFT = '00000000-0000-0000-0000-000005940013';
const FOREIGN = '00000000-0000-0000-0000-000005940014';
const FT = '00000000-0000-0000-0000-000005940021';
const BATCH = '00000000-0000-0000-0000-000005940031';
const BATCH_B = '00000000-0000-0000-0000-000005940032';
const BATCH_OLD = '00000000-0000-0000-0000-000005940033';

function addLocation(locId, name, operationId = OP) {
  add('locations', LocationEntity.create({
    id: locId, operationId, farmId: FARM, name, type: 'storage',
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
}

function addBatch(batchId, extra = {}) {
  add('batches', BatchEntity.create({
    id: batchId,
    operationId: OP,
    feedTypeId: FT,
    name: 'Hay lot',
    unit: 'bale',
    quantity: 10,
    remaining: 10,
    weightPerUnitKg: 500,
    dmPct: 80,
    costPerUnit: 60,
    purchaseDate: '2026-11-01',
    ...extra,
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
}

/** A placed batch: `holdings` is [[locationId, quantity], ...]. */
function addPlacedBatch(batchId, holdings, extra = {}) {
  const total = holdings.reduce((sum, [, q]) => sum + q, 0);
  addBatch(batchId, { quantity: total, remaining: total, ...extra });
  for (const [locationId, quantity] of holdings) {
    placeInitialBalance({ operationId: OP, batchId, locationId, quantity });
  }
}

function seedBase() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  addLocation(BARN, 'Hay Barn');
  addLocation(SHED, 'Shed');
  addLocation(LOFT, 'Loft');
  addLocation(FOREIGN, 'Elsewhere', OTHER_OP);
  add('feedTypes', FeedTypeEntity.create({
    id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale',
  }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
}

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderFeedScreen(container);
  return container;
}

const sheet = () => document.getElementById('batch-move-sheet-panel');
const q = (testId) => sheet().querySelector(`[data-testid="${testId}"]`);
const status = () => q('batch-move-status').textContent;
const cardMove = (batchId) => document.querySelector(`[data-testid="feed-batch-${batchId}"] [data-testid="feed-batch-card-move-${batchId}"]`);
const pickTo = (locId) => q('batch-move-to').querySelector(`[data-testid="batch-location-item-${locId}"]`).click();
const pickRest = (locId) => q('batch-move-rest').querySelector(`[data-testid="batch-location-item-${locId}"]`).click();
const setQty = (value) => { q('batch-move-quantity').value = String(value); };
const save = () => q('batch-move-save').click();
const balanceAt = (batchId, locId) => balancesFor(batchId).find(row => row.locationId === locId)?.quantity;
const transfers = (batchId) => getAll('batchMoves').filter(row => row.batchId === batchId && row.fromLocationId);
const snapshot = () => JSON.stringify({
  batches: getAll('batches'), balances: getAll('batchLocationBalances'), moves: getAll('batchMoves'),
});

describe('feed batch Move all / Move part (#594 / OI-0290, slice 1a)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('gtho_feed_view', 'batch'); // these suites drive the By batch cards (the device default is now By location)
    setLocale('en', en);
    _reset();
    document.body.replaceChildren();
    setSyncAdapter(null);
    forced.failMoveValidate = false;
    seedBase();
  });
  afterEach(() => {
    forced.failMoveValidate = false;
  });

  it('T1 listing card shows Move for a non-archived batch, none when archived, and opens the sheet on Move all', () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    addPlacedBatch(BATCH_OLD, [[BARN, 5]], { archived: true });
    const container = mount();
    expect(cardMove(BATCH)).not.toBeNull();
    expect(cardMove(BATCH).textContent).toBe('Move');
    // Move sits before Adjust.
    const actions = [...document.querySelectorAll(`[data-testid="feed-batch-${BATCH}"] .batch-card-actions button`)];
    const order = actions.map(btn => btn.getAttribute('data-testid'));
    expect(order.indexOf(`feed-batch-card-move-${BATCH}`)).toBeLessThan(order.indexOf(`feed-batch-adjust-${BATCH}`));
    // Archived batch is hidden by default; once shown it has Restore but no Move.
    container.querySelector('[data-testid="feed-show-archived"]').click();
    expect(document.querySelector(`[data-testid="feed-batch-${BATCH_OLD}"]`)).not.toBeNull();
    expect(cardMove(BATCH_OLD)).toBeNull();

    cardMove(BATCH).click();
    expect(q('batch-move-mode-all').getAttribute('data-active')).toBe('true');
    expect(q('batch-move-mode-part').getAttribute('data-active')).toBe('false');
    expect(q('batch-move-quantity-wrap').style.display).toBe('none');
    // The card click does not also open Details.
    expect(document.getElementById('batch-detail-sheet-panel').childElementCount).toBe(0);
    q('batch-move-mode-part').click();
    expect(q('batch-move-quantity-wrap').style.display).toBe('');
    // A placed batch never asks where the rest is.
    expect(q('batch-move-rest-wrap')).toBeNull();
    expect(q('batch-move-quantity').getAttribute('step')).toBe('any');
    expect(q('batch-move-quantity').value).toBe('');
  });

  it('T2 Move all on a single holding moves the whole holding and keeps remaining', async () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    mount();
    cardMove(BATCH).click();
    expect(q('batch-move-from-fixed').textContent).toContain('Hay Barn');
    expect(q('batch-move-from')).toBeNull();
    pickTo(SHED);
    save();
    expect(status()).toBe('');
    expect(balanceAt(BATCH, BARN)).toBe(0);
    expect(balanceAt(BATCH, SHED)).toBe(10);
    expect(getById('batches', BATCH).remaining).toBe(10);
    const moved = transfers(BATCH);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ fromLocationId: BARN, toLocationId: SHED, quantity: 10, movedAt: getLocalTodayStr() });
    // The emptied pile stays as a zero row; the card shows only where the feed is.
    await flush();
    expect(document.querySelector(`[data-testid="feed-batch-locations-${BATCH}"]`).textContent).toBe('Shed');
  });

  it('T3 Move part moves q (fractions allowed), From and To adjust, remaining and the card stay right', async () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    commitBatchMove({ operationId: OP, batchId: BATCH, mode: 'part', fromLocationId: BARN, toLocationId: SHED, quantity: 4 }, batchMoveExecutionKey(OP));
    mount();
    cardMove(BATCH).click();
    q('batch-move-mode-part').click();
    q('batch-move-from').value = BARN;
    setQty('0.5');
    pickTo(SHED);
    q('batch-move-notes').value = 'Second pile';
    q('batch-move-date').value = '2026-11-20';
    save();
    expect(status()).toBe('');
    expect(balanceAt(BATCH, BARN)).toBe(5.5);
    expect(balanceAt(BATCH, SHED)).toBe(4.5);
    expect(getById('batches', BATCH).remaining).toBe(10);
    const last = transfers(BATCH).find(row => row.quantity === 0.5);
    expect(last).toMatchObject({ fromLocationId: BARN, toLocationId: SHED, movedAt: '2026-11-20', notes: 'Second pile' });
    await flush();
    const summary = document.querySelector(`[data-testid="feed-batch-locations-${BATCH}"]`).textContent;
    // One line per place since the By batch vertical list (brief OI0311 §4.2).
    expect(summary).toContain('Hay Barn · 5.5 Round bales');
    expect(summary).toContain('Shed · 4.5 Round bales');
  });

  it('T4 q equal to the holding is Move all; q above, zero, negative, blank and NaN are blocked with no writes', () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    mount();
    cardMove(BATCH).click();
    q('batch-move-mode-part').click();
    pickTo(SHED);

    const before = snapshot();
    setQty('10.5'); save();
    expect(status()).toBe(t('feed.moveTooMuch'));
    for (const bad of ['0', '-1', '']) {
      setQty(bad); save();
      expect(status()).toBe(t('feed.moveQuantityRequired'));
    }
    expect(snapshot()).toBe(before);
    expect(planBatchMove({ operationId: OP, batchId: BATCH, mode: 'part', fromLocationId: BARN, toLocationId: SHED, quantity: NaN }))
      .toEqual({ error: 'quantity' });
    expect(() => commitBatchMove({ operationId: OP, batchId: BATCH, mode: 'part', fromLocationId: BARN, toLocationId: SHED, quantity: NaN }, batchMoveExecutionKey(OP)))
      .toThrow('batch-move-quantity');
    expect(snapshot()).toBe(before);

    setQty('10'); save();
    expect(status()).toBe('');
    expect(balanceAt(BATCH, BARN)).toBe(0);
    expect(balanceAt(BATCH, SHED)).toBe(10);
    expect(transfers(BATCH)).toHaveLength(1);
    expect(transfers(BATCH)[0].quantity).toBe(10);
  });

  it('T4b q within float dust of the holding is Move all (no sliver left behind)', () => {
    addPlacedBatch(BATCH, [[BARN, 0.3]]);
    commitBatchMove({ operationId: OP, batchId: BATCH, mode: 'part', fromLocationId: BARN, toLocationId: SHED, quantity: 0.1 + 0.2 }, batchMoveExecutionKey(OP));
    expect(balanceAt(BATCH, BARN)).toBe(0);
    expect(balanceAt(BATCH, SHED)).toBe(0.3);
    expect(getById('batches', BATCH).remaining).toBe(0.3);
  });

  it('T5 several holdings: From is a choice and Move all moves only the selected holding', () => {
    addPlacedBatch(BATCH, [[BARN, 6], [SHED, 4]]);
    mount();
    cardMove(BATCH).click();
    expect(q('batch-move-from-fixed')).toBeNull();
    const options = [...q('batch-move-from').options].map(opt => opt.textContent);
    expect(options).toContain('Hay Barn (6 Round bales)');
    expect(options).toContain('Shed (4 Round bales)');
    q('batch-move-from').value = SHED;
    pickTo(LOFT);
    save();
    expect(status()).toBe('');
    expect(balanceAt(BATCH, SHED)).toBe(0);
    expect(balanceAt(BATCH, LOFT)).toBe(4);
    expect(balanceAt(BATCH, BARN)).toBe(6);
    expect(getById('batches', BATCH).remaining).toBe(10);
    expect(transfers(BATCH).map(row => row.quantity)).toEqual([4]);
  });

  it('T6 To equal to From is blocked and To is required', () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    mount();
    cardMove(BATCH).click();
    const before = snapshot();
    save();
    expect(status()).toBe(t('feed.locationRequired'));
    pickTo(BARN);
    save();
    expect(status()).toBe(t('feed.moveSameLocation'));
    expect(snapshot()).toBe(before);
    // Another farm's location is refused by the commit path as well.
    expect(planBatchMove({ operationId: OP, batchId: BATCH, mode: 'all', fromLocationId: BARN, toLocationId: FOREIGN }))
      .toEqual({ error: 'location' });
    expect(() => commitBatchMove({ operationId: OP, batchId: BATCH, mode: 'all', fromLocationId: BARN, toLocationId: FOREIGN }, batchMoveExecutionKey(OP)))
      .toThrow('batch-move-location');
    expect(snapshot()).toBe(before);
  });

  it('T7 never-placed batch: Move all sets the location; Move part also needs where the rest is', () => {
    addBatch(BATCH);
    addBatch(BATCH_B, { name: 'Other lot', quantity: 8, remaining: 8 });
    mount();

    // Move all = set location for `remaining`.
    cardMove(BATCH_B).click();
    expect(q('batch-move-from-fixed').textContent).toContain(t('feed.noLocation'));
    pickTo(SHED);
    save();
    expect(status()).toBe('');
    expect(balancesFor(BATCH_B)).toHaveLength(1);
    expect(balanceAt(BATCH_B, SHED)).toBe(8);
    expect(getAll('batchMoves').filter(row => row.batchId === BATCH_B)).toHaveLength(1);
    expect(getById('batches', BATCH_B).remaining).toBe(8);

    // Move part: rest is required, rest equal to To is refused.
    cardMove(BATCH).click();
    expect(q('batch-move-rest-wrap').style.display).toBe('none');
    q('batch-move-mode-part').click();
    expect(q('batch-move-rest-wrap').style.display).toBe('');
    expect(q('batch-move-rest-wrap').textContent).toContain(t('feed.moveRest'));
    setQty('3');
    pickTo(SHED);
    const before = snapshot();
    save();
    expect(status()).toBe(t('feed.locationRequired'));
    pickRest(SHED);
    save();
    expect(status()).toBe(t('feed.moveSameLocation'));
    expect(snapshot()).toBe(before);
    pickRest(BARN);
    save();
    expect(status()).toBe('');
    expect(balancesFor(BATCH)).toHaveLength(2);
    expect(balanceAt(BATCH, BARN)).toBe(7);
    expect(balanceAt(BATCH, SHED)).toBe(3);
    expect(getById('batches', BATCH).remaining).toBe(10);
    const placements = getAll('batchMoves').filter(row => row.batchId === BATCH);
    expect(placements).toHaveLength(2);
    expect(placements.every(row => row.fromLocationId === null)).toBe(true);
    expect(placements.map(row => row.quantity).sort((a, b) => a - b)).toEqual([3, 7]);
  });

  it('T7b never-placed Move part with q equal to remaining is one placement and needs no rest', () => {
    addBatch(BATCH);
    commitBatchMove({ operationId: OP, batchId: BATCH, mode: 'part', toLocationId: SHED, quantity: 10 }, batchMoveExecutionKey(OP));
    expect(balancesFor(BATCH)).toHaveLength(1);
    expect(balanceAt(BATCH, SHED)).toBe(10);
    expect(getAll('batchMoves').filter(row => row.batchId === BATCH)).toHaveLength(1);
  });

  it('T7c a batch with nothing left shows the message and cannot save', () => {
    addBatch(BATCH, { remaining: 0 });
    addPlacedBatch(BATCH_B, [[BARN, 3]]);
    commitBatchMove({ operationId: OP, batchId: BATCH_B, mode: 'all', fromLocationId: BARN, toLocationId: SHED }, batchMoveExecutionKey(OP));
    // BATCH_B: the BARN row is now 0, SHED holds 3. Moving from the empty BARN row has nothing to move.
    mount();
    cardMove(BATCH).click();
    expect(q('batch-move-nothing').textContent).toBe(t('feed.moveNothingToMove'));
    expect(q('batch-move-save').hasAttribute('disabled')).toBe(true);
    expect(planBatchMove({ operationId: OP, batchId: BATCH, mode: 'all', toLocationId: SHED })).toEqual({ error: 'nothing' });
    expect(planBatchMove({ operationId: OP, batchId: BATCH_B, mode: 'all', fromLocationId: BARN, toLocationId: LOFT })).toEqual({ error: 'nothing' });
  });

  it('T8 remaining equals the sum of balances and the batch row (totals, cost, DM, weight, budget flag) is untouched', () => {
    addPlacedBatch(BATCH, [[BARN, 10]], { includeInBudget: true, batchNumber: 'LOT-7', notes: 'n' });
    const before = JSON.stringify(getById('batches', BATCH));
    const steps = [
      { mode: 'part', fromLocationId: BARN, toLocationId: SHED, quantity: 2.25 },
      { mode: 'part', fromLocationId: SHED, toLocationId: LOFT, quantity: 0.75 },
      { mode: 'all', fromLocationId: BARN, toLocationId: LOFT },
      { mode: 'all', fromLocationId: SHED, toLocationId: BARN },
    ];
    for (const step of steps) {
      commitBatchMove({ operationId: OP, batchId: BATCH, ...step }, batchMoveExecutionKey(OP));
      const sum = balancesFor(BATCH).reduce((total, row) => total + row.quantity, 0);
      expect(getById('batches', BATCH).remaining).toBe(sum);
    }
    const after = getById('batches', BATCH);
    // No batches write at all: even updatedAt is unchanged.
    expect(JSON.stringify(after)).toBe(before);
    expect(after).toMatchObject({ quantity: 10, remaining: 10, costPerUnit: 60, dmPct: 80, weightPerUnitKg: 500, includeInBudget: true });
    expect(getAll('batchAdjustments')).toHaveLength(0);
    expect(getAll('eventFeedEntries')).toHaveLength(0);
  });

  it('T9 golden: FED-8 on-hand DM, FED-9 on-hand price and receipts are identical before and after moves', () => {
    addPlacedBatch(BATCH, [[BARN, 20]], { weightPerUnitKg: 500, dmPct: 80, costPerUnit: 60, purchaseDate: '2026-11-01' });
    addPlacedBatch(BATCH_B, [[SHED, 10]], { weightPerUnitKg: 500, dmPct: 90, costPerUnit: 90, purchaseDate: '2026-11-05' });
    const feedTypes = getAll('feedTypes');
    const lock = { lockDate: '2026-10-01', lockedAt: '2026-10-01T00:00:00.000Z' };
    const read = () => {
      const batches = getAll('batches');
      const onHand = computeOnHandDm({ batches, feedTypes });
      const price = onHandDmPrice({ batches, feedTypes });
      const receipts = [...receiptsByDate({ lock, batches, feedTypes, through: '2026-12-31' }).entries()];
      return { onHand: onHand.dmKg, price: price.perKgDm, unpriced: price.unpricedBatchIds, receipts,
        mismatches: locationMismatches({ batches, balances: getAll('batchLocationBalances') }),
        remainingTotal: batches.reduce((sum, b) => sum + b.remaining, 0) };
    };
    const golden = read();
    // Hand-computed: 20 x 400 + 10 x 450 = 12500 kg DM; (8000 x 0.15 + 4500 x 0.20) / 12500 = 0.168.
    expect(golden.onHand).toBe(12500);
    expect(golden.price).toBeCloseTo(0.168, 12);
    expect(golden.remainingTotal).toBe(30);
    expect(golden.unpriced).toEqual([]);
    expect(golden.receipts).toHaveLength(2);
    expect(golden.mismatches).toEqual([]);

    commitBatchMove({ operationId: OP, batchId: BATCH, mode: 'part', fromLocationId: BARN, toLocationId: LOFT, quantity: 7.5 }, batchMoveExecutionKey(OP));
    commitBatchMove({ operationId: OP, batchId: BATCH_B, mode: 'all', fromLocationId: SHED, toLocationId: BARN }, batchMoveExecutionKey(OP));
    const afterMoves = read();
    expect(afterMoves).toEqual(golden);
    expect(getAll('batches')).toHaveLength(2);
  });

  it('T10 a later delivery draws from the new pile; the emptied pile is refused', () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    commitBatchMove({ operationId: OP, batchId: BATCH, mode: 'part', fromLocationId: BARN, toLocationId: SHED, quantity: 4 }, batchMoveExecutionKey(OP));
    expect(availableDeliveryStock(BATCH, SHED)).toMatchObject({ status: 'ok', available: 4 });
    expect(availableDeliveryStock(BATCH, BARN)).toMatchObject({ status: 'ok', available: 6 });
    expect(deductDelivery(BATCH, SHED, 5)).toBe('tooMuch');
    expect(deductDelivery(BATCH, SHED, 1.5)).toBeNull();
    expect(balanceAt(BATCH, SHED)).toBe(2.5);
    expect(balanceAt(BATCH, BARN)).toBe(6);
    expect(getById('batches', BATCH).remaining).toBe(8.5);

    commitBatchMove({ operationId: OP, batchId: BATCH, mode: 'all', fromLocationId: BARN, toLocationId: LOFT }, batchMoveExecutionKey(OP));
    expect(availableDeliveryStock(BATCH, BARN)).toEqual({ status: 'location' });
    expect(deductDelivery(BATCH, BARN, 1)).toBe('location');
    expect(availableDeliveryStock(BATCH, LOFT)).toMatchObject({ status: 'ok', available: 6 });
  });

  it('T11 durable: one write, rollback on a throw mid-write, receipt id is a batch_moves id, replay applies once', () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    const args = { operationId: OP, batchId: BATCH, mode: 'part', fromLocationId: BARN, toLocationId: SHED, quantity: 4 };

    // Forced throw after the balances were already written inside the write.
    const before = snapshot();
    forced.failMoveValidate = true;
    const failKey = batchMoveExecutionKey(OP);
    expect(() => commitBatchMove(args, failKey)).toThrow('Validation failed');
    forced.failMoveValidate = false;
    expect(snapshot()).toBe(before);
    expect(balanceAt(BATCH, BARN)).toBe(10);
    expect(balanceAt(BATCH, SHED)).toBeUndefined();
    expect(getDurableWriteReceipt(failKey)).toBeNull();
    expect(localStorage.getItem('gtho_v2_write_journal')).toBeNull();

    // Success: the receipt names the batch_moves row, balances/moves/queue commit together.
    const queueBefore = JSON.parse(localStorage.getItem('_sync_queue') || '[]').length;
    const key = batchMoveExecutionKey(OP);
    const receipt = commitBatchMove(args, key);
    const moveRow = getById('batchMoves', receipt.savedRecordId);
    expect(moveRow).toMatchObject({ batchId: BATCH, fromLocationId: BARN, toLocationId: SHED, quantity: 4 });
    expect(getDurableWriteReceipt(key).savedRecordId).toBe(receipt.savedRecordId);
    const queued = JSON.parse(localStorage.getItem('_sync_queue'));
    const added = queued.slice(queueBefore);
    expect(added.map(entry => entry.table).sort()).toEqual(['batch_location_balances', 'batch_location_balances', 'batch_moves']);

    // Same key replays the receipt: nothing is applied or queued twice.
    const afterFirst = snapshot();
    expect(commitBatchMove(args, key)).toEqual(receipt);
    expect(snapshot()).toBe(afterFirst);
    expect(JSON.parse(localStorage.getItem('_sync_queue'))).toHaveLength(queued.length);
    expect(transfers(BATCH)).toHaveLength(1);
  });

  it('T11b the sheet shows a failed save, saves nothing, and a repeat Save after the fault works', () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    mount();
    cardMove(BATCH).click();
    pickTo(SHED);
    const before = snapshot();
    forced.failMoveValidate = true;
    save();
    expect(status()).toBe(t('error.generic'));
    expect(snapshot()).toBe(before);
    forced.failMoveValidate = false;
    save();
    expect(status()).toBe('');
    expect(balanceAt(BATCH, SHED)).toBe(10);
    expect(transfers(BATCH)).toHaveLength(1);
  });

  it('T12 the Details sheet Move opens the same sheet and shares the commit path', () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    mount();
    openBatchDetails(BATCH, OP);
    const detailMove = document.querySelector(`#batch-detail-sheet-panel [data-testid="feed-batch-move-${BATCH}"]`);
    expect(detailMove).not.toBeNull();
    detailMove.click();
    expect(sheet().querySelector('[data-testid="batch-move-mode"]')).not.toBeNull();
    q('batch-move-mode-part').click();
    setQty('2.5');
    pickTo(SHED);
    save();
    expect(status()).toBe('');
    expect(balanceAt(BATCH, BARN)).toBe(7.5);
    expect(balanceAt(BATCH, SHED)).toBe(2.5);
    // The durable receipt exists for this save (shared commitBatchMove path).
    const receipts = JSON.parse(localStorage.getItem('gtho_v2_write_receipts'));
    const keys = Object.keys(receipts).filter(key => JSON.parse(key)[1] === 'batch-move');
    expect(keys).toHaveLength(1);
    expect(getById('batchMoves', receipts[keys[0]].savedRecordId)).toMatchObject({ quantity: 2.5 });
  });

  it('keeps moveBatchQuantity (the error-string function) working for existing callers', () => {
    addPlacedBatch(BATCH, [[BARN, 10]]);
    expect(moveBatchQuantity({ operationId: OP, batchId: BATCH, fromLocationId: BARN, toLocationId: SHED, quantity: 4 })).toBeNull();
    expect(moveBatchQuantity({ operationId: OP, batchId: BATCH, fromLocationId: BARN, toLocationId: SHED, quantity: 99 })).toBe('tooMuch');
    expect(moveBatchQuantity({ operationId: OP, batchId: BATCH, fromLocationId: BARN, toLocationId: BARN, quantity: 1 })).toBe('same');
    expect(balanceAt(BATCH, BARN)).toBe(6);
    expect(balanceAt(BATCH, SHED)).toBe(4);
  });
});
