/** @file #604 — durable first placement (Set location / create) and unique Move test ids.
 *
 * Issue #604 (no separate brief): Details "Set location" and the create/edit
 * first placement use commitInitialPlacement (one runDurableWrite). The listing
 * card Move button uses feed-batch-card-move-<id>, distinct from Details
 * feed-batch-move-<id>. Synthetic ids only, no SQL.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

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
import { openBatchSheet } from '../../../../src/features/feed/batch-sheets.js';
import {
  commitInitialPlacement, planInitialPlacement, batchPlaceExecutionKey, balancesFor,
  placeInitialBalance,
} from '../../../../src/features/feed/batch-balances.js';
import { getLocalTodayStr } from '../../../../src/utils/date-utils.js';
import { setLocale, t } from '../../../../src/i18n/i18n.js';
import en from '../../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../../src/entities/operation.js';
import * as FarmEntity from '../../../../src/entities/farm.js';
import * as LocationEntity from '../../../../src/entities/location.js';
import * as FeedTypeEntity from '../../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../../src/entities/batch.js';

const OP = '00000000-0000-0000-0000-000006040001';
const OTHER_OP = '00000000-0000-0000-0000-000006040002';
const FARM = '00000000-0000-0000-0000-000006040003';
const BARN = '00000000-0000-0000-0000-000006040011';
const SHED = '00000000-0000-0000-0000-000006040012';
const FOREIGN = '00000000-0000-0000-0000-000006040013';
const FT = '00000000-0000-0000-0000-000006040021';
const BATCH = '00000000-0000-0000-0000-000006040031';
const BATCH_B = '00000000-0000-0000-0000-000006040032';

const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
const snapshot = () => JSON.stringify({
  batches: getAll('batches'), balances: getAll('batchLocationBalances'), moves: getAll('batchMoves'),
});

function seedBase() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('locations', LocationEntity.create({
    id: BARN, operationId: OP, farmId: FARM, name: 'Hay Barn', type: 'storage',
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('locations', LocationEntity.create({
    id: SHED, operationId: OP, farmId: FARM, name: 'Shed', type: 'storage',
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('locations', LocationEntity.create({
    id: FOREIGN, operationId: OTHER_OP, farmId: FARM, name: 'Elsewhere', type: 'storage',
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('feedTypes', FeedTypeEntity.create({
    id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale',
  }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
}

function addUnplaced(batchId, extra = {}) {
  add('batches', BatchEntity.create({
    id: batchId,
    operationId: OP,
    feedTypeId: FT,
    name: 'Unplaced hay',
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

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderFeedScreen(container);
  return container;
}

describe('durable first placement and unique Move test ids (#604)', () => {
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
  afterEach(() => { forced.failMoveValidate = false; localStorage.clear(); });

  it('Set location on Details is one durable write: receipt is a batch_moves id and remaining is unchanged', async () => {
    addUnplaced(BATCH);
    const beforeBatch = JSON.stringify(getById('batches', BATCH));
    mount();
    openBatchDetails(BATCH, OP);
    document.querySelector(`#batch-detail-sheet-panel [data-testid="batch-location-item-${BARN}"]`).click();
    document.querySelector('[data-testid="batch-detail-set-location-save"]').click();
    await flush();

    // A successful write refreshes Details, so the Set location form (and its status) is gone.
    expect(document.querySelector('[data-testid="batch-detail-set-location-save"]')).toBeNull();
    expect(balancesFor(BATCH)).toHaveLength(1);
    expect(balancesFor(BATCH)[0]).toMatchObject({ locationId: BARN, quantity: 10 });
    const moves = getAll('batchMoves').filter(row => row.batchId === BATCH);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({
      fromLocationId: null, toLocationId: BARN, quantity: 10, movedAt: getLocalTodayStr(),
    });
    expect(JSON.stringify(getById('batches', BATCH))).toBe(beforeBatch);

    const receipts = JSON.parse(localStorage.getItem('gtho_v2_write_receipts') || '{}');
    const keys = Object.keys(receipts).filter(key => JSON.parse(key)[1] === 'batch-place');
    expect(keys).toHaveLength(1);
    expect(getById('batchMoves', receipts[keys[0]].savedRecordId)).toMatchObject({ batchId: BATCH, toLocationId: BARN });
  });

  it('forced throw mid-placement rolls back balances and moves; replay with the same key applies once', () => {
    addUnplaced(BATCH);
    const args = { operationId: OP, batchId: BATCH, locationId: BARN, quantity: 10 };
    const before = snapshot();

    forced.failMoveValidate = true;
    const failKey = batchPlaceExecutionKey(OP);
    expect(() => commitInitialPlacement(args, failKey)).toThrow('Validation failed');
    forced.failMoveValidate = false;
    expect(snapshot()).toBe(before);
    expect(balancesFor(BATCH)).toHaveLength(0);
    expect(getAll('batchMoves')).toHaveLength(0);
    expect(getDurableWriteReceipt(failKey)).toBeNull();
    expect(localStorage.getItem('gtho_v2_write_journal')).toBeNull();

    const queueBefore = JSON.parse(localStorage.getItem('_sync_queue') || '[]').length;
    const key = batchPlaceExecutionKey(OP);
    const receipt = commitInitialPlacement(args, key);
    expect(getById('batchMoves', receipt.savedRecordId)).toMatchObject({
      batchId: BATCH, fromLocationId: null, toLocationId: BARN, quantity: 10,
    });
    const queued = JSON.parse(localStorage.getItem('_sync_queue'));
    expect(queued.slice(queueBefore).map(entry => entry.table).sort())
      .toEqual(['batch_location_balances', 'batch_moves']);

    const afterFirst = snapshot();
    expect(commitInitialPlacement(args, key)).toEqual(receipt);
    expect(snapshot()).toBe(afterFirst);
    expect(JSON.parse(localStorage.getItem('_sync_queue'))).toHaveLength(queued.length);
    expect(getAll('batchMoves')).toHaveLength(1);
  });

  it('the Details sheet shows a failed Set location, saves nothing, and a repeat click after the fault works', async () => {
    addUnplaced(BATCH);
    mount();
    openBatchDetails(BATCH, OP);
    document.querySelector(`#batch-detail-sheet-panel [data-testid="batch-location-item-${BARN}"]`).click();
    const before = snapshot();
    forced.failMoveValidate = true;
    document.querySelector('[data-testid="batch-detail-set-location-save"]').click();
    expect(document.querySelector('[data-testid="batch-detail-set-location-status"]').textContent)
      .toBe(t('error.generic'));
    expect(snapshot()).toBe(before);
    forced.failMoveValidate = false;
    document.querySelector('[data-testid="batch-detail-set-location-save"]').click();
    await flush();
    expect(document.querySelector('[data-testid="batch-detail-set-location-save"]')).toBeNull();
    expect(balancesFor(BATCH)[0].locationId).toBe(BARN);
    expect(getAll('batchMoves')).toHaveLength(1);
  });

  it('create-batch first placement is durable and shares commitInitialPlacement', async () => {
    mount();
    document.querySelector('[data-testid="feed-add-batch-btn"]').click();
    document.querySelector('[data-testid="batch-sheet-name"]').value = 'May hay';
    document.querySelector('[data-testid="batch-sheet-quantity"]').value = '10';
    document.querySelector('[data-testid="batch-sheet-unit"]').value = 'bale';
    document.querySelector(`[data-testid="batch-location-item-${BARN}"]`).click();
    document.querySelector('[data-testid="batch-sheet-save"]').click();
    await flush();

    const batch = getAll('batches')[0];
    expect(batch.remaining).toBe(10);
    expect(balancesFor(batch.id)[0]).toMatchObject({ locationId: BARN, quantity: 10 });
    const receipts = JSON.parse(localStorage.getItem('gtho_v2_write_receipts') || '{}');
    const keys = Object.keys(receipts).filter(key => JSON.parse(key)[1] === 'batch-place');
    expect(keys).toHaveLength(1);
    expect(getById('batchMoves', receipts[keys[0]].savedRecordId)).toMatchObject({
      batchId: batch.id, fromLocationId: null, toLocationId: BARN, quantity: 10,
    });
  });

  it('create-batch rolls the placement back on a mid-write throw and leaves no balance or move', async () => {
    mount();
    document.querySelector('[data-testid="feed-add-batch-btn"]').click();
    document.querySelector('[data-testid="batch-sheet-name"]').value = 'May hay';
    document.querySelector('[data-testid="batch-sheet-quantity"]').value = '10';
    document.querySelector('[data-testid="batch-sheet-unit"]').value = 'bale';
    document.querySelector(`[data-testid="batch-location-item-${BARN}"]`).click();
    forced.failMoveValidate = true;
    document.querySelector('[data-testid="batch-sheet-save"]').click();
    // The batches row is written first (outside the placement write); the
    // placement itself rolls back, so nothing is left located.
    expect(getAll('batchLocationBalances')).toHaveLength(0);
    expect(getAll('batchMoves')).toHaveLength(0);
    expect(getAll('batches')).toHaveLength(1);
    expect(getAll('batches')[0].remaining).toBe(10);
    expect(document.querySelector('[data-testid="batch-sheet-status"]').textContent).not.toBe('');
    // The sheet stays open. A retry would add a second batch (create is outside
    // the placement write); Set location on the unplaced row is the recovery path.
  });

  it('create with quantity 0 saves the batch unplaced, shows no error, and a second Save does not duplicate', async () => {
    mount();
    document.querySelector('[data-testid="feed-add-batch-btn"]').click();
    document.querySelector('[data-testid="batch-sheet-name"]').value = 'Zero hay';
    document.querySelector('[data-testid="batch-sheet-quantity"]').value = '0';
    document.querySelector('[data-testid="batch-sheet-unit"]').value = 'bale';
    document.querySelector(`[data-testid="batch-location-item-${BARN}"]`).click();
    document.querySelector('[data-testid="batch-sheet-save"]').click();
    await flush();

    expect(document.querySelector('[data-testid="batch-sheet-status"]')?.textContent ?? '').toBe('');
    expect(getAll('batches')).toHaveLength(1);
    expect(getAll('batches')[0]).toMatchObject({ name: 'Zero hay', quantity: 0, remaining: 0 });
    expect(getAll('batchLocationBalances')).toHaveLength(0);
    expect(getAll('batchMoves')).toHaveLength(0);

    document.querySelector('[data-testid="batch-sheet-save"]')?.click();
    await flush();
    expect(getAll('batches')).toHaveLength(1);
    expect(getAll('batchLocationBalances')).toHaveLength(0);
  });

  it('create with a blank quantity saves the batch unplaced, shows no error, and a second Save does not duplicate', async () => {
    mount();
    document.querySelector('[data-testid="feed-add-batch-btn"]').click();
    document.querySelector('[data-testid="batch-sheet-name"]').value = 'Blank hay';
    document.querySelector('[data-testid="batch-sheet-quantity"]').value = '';
    document.querySelector('[data-testid="batch-sheet-unit"]').value = 'bale';
    document.querySelector(`[data-testid="batch-location-item-${BARN}"]`).click();
    document.querySelector('[data-testid="batch-sheet-save"]').click();
    await flush();

    expect(document.querySelector('[data-testid="batch-sheet-status"]')?.textContent ?? '').toBe('');
    expect(getAll('batches')).toHaveLength(1);
    expect(getAll('batches')[0]).toMatchObject({ name: 'Blank hay', quantity: 0, remaining: 0 });
    expect(getAll('batchLocationBalances')).toHaveLength(0);
    expect(getAll('batchMoves')).toHaveLength(0);

    document.querySelector('[data-testid="batch-sheet-save"]')?.click();
    await flush();
    expect(getAll('batches')).toHaveLength(1);
    expect(getAll('batchLocationBalances')).toHaveLength(0);
  });

  it('edit of an unplaced batch with 0 remaining and a location chosen skips placement and does not throw', async () => {
    addUnplaced(BATCH, { remaining: 0, quantity: 5, name: 'Empty hay' });
    mount();
    openBatchSheet(getById('batches', BATCH), OP);
    document.querySelector(`[data-testid="batch-location-item-${BARN}"]`).click();
    document.querySelector('[data-testid="batch-sheet-save"]').click();
    await flush();

    expect(document.querySelector('[data-testid="batch-sheet-status"]')?.textContent ?? '').toBe('');
    expect(getAll('batches')).toHaveLength(1);
    expect(getById('batches', BATCH)).toMatchObject({ remaining: 0, quantity: 5 });
    expect(getAll('batchLocationBalances')).toHaveLength(0);
    expect(getAll('batchMoves')).toHaveLength(0);
  });

  it('rejects a missing or foreign location, a non-positive quantity, and a batch that already has balances', () => {
    addUnplaced(BATCH);
    expect(planInitialPlacement({ operationId: OP, batchId: BATCH, locationId: null, quantity: 10 }))
      .toEqual({ error: 'location' });
    expect(planInitialPlacement({ operationId: OP, batchId: BATCH, locationId: FOREIGN, quantity: 10 }))
      .toEqual({ error: 'location' });
    expect(planInitialPlacement({ operationId: OP, batchId: BATCH, locationId: BARN, quantity: 0 }))
      .toEqual({ error: 'quantity' });
    expect(planInitialPlacement({ operationId: OP, batchId: BATCH, locationId: BARN, quantity: NaN }))
      .toEqual({ error: 'quantity' });
    placeInitialBalance({ operationId: OP, batchId: BATCH, locationId: BARN, quantity: 10 });
    expect(planInitialPlacement({ operationId: OP, batchId: BATCH, locationId: SHED, quantity: 10 }))
      .toEqual({ error: 'placed' });
    const before = snapshot();
    expect(() => commitInitialPlacement({
      operationId: OP, batchId: BATCH, locationId: SHED, quantity: 10,
    }, batchPlaceExecutionKey(OP))).toThrow('batch-move-placed');
    expect(snapshot()).toBe(before);
  });

  it('Set location with no location chosen shows the required message and writes nothing', () => {
    addUnplaced(BATCH);
    mount();
    openBatchDetails(BATCH, OP);
    const before = snapshot();
    document.querySelector('[data-testid="batch-detail-set-location-save"]').click();
    expect(document.querySelector('[data-testid="batch-detail-set-location-status"]').textContent)
      .toBe(t('feed.locationRequired'));
    expect(snapshot()).toBe(before);
  });

  it('the listing card and Details Move buttons use distinct test ids when both are in the DOM', () => {
    addUnplaced(BATCH);
    placeInitialBalance({ operationId: OP, batchId: BATCH, locationId: BARN, quantity: 10 });
    addUnplaced(BATCH_B, { name: 'Other', remaining: 0, quantity: 5 });
    mount();
    openBatchDetails(BATCH, OP);

    const cardId = `feed-batch-card-move-${BATCH}`;
    const detailId = `feed-batch-move-${BATCH}`;
    const card = document.querySelector(`[data-testid="feed-batch-${BATCH}"] [data-testid="${cardId}"]`);
    const detail = document.querySelector(`#batch-detail-sheet-panel [data-testid="${detailId}"]`);
    expect(card).not.toBeNull();
    expect(detail).not.toBeNull();
    expect(document.querySelectorAll(`[data-testid="${cardId}"]`)).toHaveLength(1);
    expect(document.querySelectorAll(`[data-testid="${detailId}"]`)).toHaveLength(1);
    // BATCH_B (remaining 0, unplaced) still has a card Move per #594; its id stays unique.
    const otherCardId = `feed-batch-card-move-${BATCH_B}`;
    expect(document.querySelector(`[data-testid="feed-batch-${BATCH_B}"] [data-testid="${otherCardId}"]`)).not.toBeNull();
    expect(document.querySelectorAll(`[data-testid="${otherCardId}"]`)).toHaveLength(1);
  });
});
