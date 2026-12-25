/** @file Feed-check residual, check-before-delivery order, and Deliver Feed on Edit event. */
import { describe, it, expect, beforeEach } from 'vitest';
import { _reset, add, getAll, getById, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import '../../src/calcs/core.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { isResidualRow } from '../../src/calcs/feed-residual.js';
import {
  compareFeedRecords, entryIsAfterCheck, feedRecordRank, poolDailyActual, poolHistory, poolKey, replayFeedPools,
} from '../../src/calcs/feed-pools.js';
import { f1HaySpans } from '../../src/calcs/f1-close-allocation.js';
import { residualCredit } from '../../src/calcs/primitives/hay-credit.js';
import { buildNutrientLedger } from '../../src/calcs/nutrient-flow.js';
import { computeFeedRunRate } from '../../src/calcs/feed-run-rate.js';
import { projectMeasuredRunout } from '../../src/calcs/event-dmi-actual.js';
import { localInstantMs } from '../../src/calcs/feed-pools.js';
import { rowInstant } from '../../src/utils/date-utils.js';
import { reportFeedEntryTotals } from '../../src/features/reports/index.js';
import { eventStoredFeedDm } from '../../src/features/dashboard/index.js';
import {
  deletePoolObservation, inventoryPoolSnapshot, unchangedPoolCheck, writePoolCheck,
} from '../../src/features/feed/pool-ledger.js';
import { renderPoolCheckForm } from '../../src/features/feed/pool-forms.js';
import { residualAlreadyLines } from '../../src/features/feed/residual-hint.js';
import { openDeliverFeedSheet } from '../../src/features/feed/delivery.js';
import { openEventDetailSheet } from '../../src/features/events/detail.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as FeedTypeEntity from '../../src/entities/feed-type.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as BalanceEntity from '../../src/entities/batch-location-balance.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import * as EntryEntity from '../../src/entities/event-feed-entry.js';
import * as CheckEntity from '../../src/entities/event-feed-check.js';
import * as ItemEntity from '../../src/entities/event-feed-check-item.js';

const OP = 'op-350';
const FARM = 'farm-350';
const EVT = 'evt-350';
const LOC = 'loc-350';
const BARN = 'barn-350';
const HAY = 'hay-350';
const STRAW = 'straw-350';
const BATCH = 'batch-350';
const STRAW_BATCH = 'batch-straw-350';

const snap = { unitSnapshot: 'bale', weightPerUnitKgSnapshot: 100, dmPctSnapshot: 100 };
const hayType = { id: HAY, name: 'Hay', category: 'hay', unit: 'bale', nPct: 2, pPct: 1, kPct: 3 };

function deliveryRow(over = {}) {
  return {
    id: 'del-350', eventId: EVT, locationId: LOC, feedTypeId: HAY, batchId: BATCH,
    kind: 'inventory_feeding', entryType: 'delivery', date: '2026-12-20', time: '07:00', quantity: 3,
    ...snap, ...over,
  };
}
function checkRow(id, time, over = {}) {
  return { id, eventId: EVT, date: '2026-12-20', time, isCloseReading: false, ...over };
}
function itemRow(checkId, qty, over = {}) {
  return { id: `item-${checkId}`, feedCheckId: checkId, locationId: LOC, feedTypeId: HAY, batchId: null, remainingQuantity: qty, ...snap, ...over };
}
function residualRow(over = {}) {
  return {
    id: 'res-350', eventId: EVT, locationId: LOC, feedTypeId: HAY, batchId: null,
    kind: 'pool_removal', entryType: 'removal', destinationType: 'event', destinationEventId: EVT,
    transferId: 'chk-350', date: '2026-12-20', time: '08:00', quantity: 2, ...snap, ...over,
  };
}
function poolInput(entries, checks, items) {
  return { eventId: EVT, entries, checks, items, batches: [], feedTypes: [{ id: HAY, unit: 'bale' }, { id: STRAW, unit: 'bale' }] };
}

function put(type, entity, data, table) {
  const row = entity.create({ operationId: OP, ...data });
  add(type, row, entity.validate, entity.toSupabaseShape, table);
  return row;
}

function seedWorld({ straw = false, closed = false } = {}) {
  put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem: 'metric' }, 'operations');
  put('farms', FarmEntity, { id: FARM, name: 'Farm' }, 'farms');
  put('farmSettings', FarmSettingEntity, { farmId: FARM }, 'farm_settings');
  put('locations', LocationEntity, { id: LOC, farmId: FARM, name: 'North', type: 'land', landUse: 'pasture' }, 'locations');
  put('locations', LocationEntity, { id: BARN, farmId: FARM, name: 'Barn', type: 'storage' }, 'locations');
  put('feedTypes', FeedTypeEntity, { id: HAY, name: 'Hay', category: 'hay', unit: 'bale' }, 'feed_types');
  put('feedTypes', FeedTypeEntity, { id: STRAW, name: 'Straw', category: 'hay', unit: 'bale' }, 'feed_types');
  const hay = put('batches', BatchEntity, { id: BATCH, feedTypeId: HAY, name: 'Hay 2026', unit: 'bale', quantity: 20, remaining: 20, weightPerUnitKg: 100, dmPct: 100 }, 'batches');
  put('batchLocationBalances', BalanceEntity, { batchId: BATCH, locationId: BARN, quantity: 20 }, 'batch_location_balances');
  put('events', EventEntity, { id: EVT, farmId: FARM, ...(closed ? { dateOut: '2026-12-20', timeOut: '18:00' } : {}) }, 'events');
  put('eventPaddockWindows', PaddockWindowEntity, { eventId: EVT, locationId: LOC, dateOpened: '2020-01-01' }, 'event_paddock_windows');
  put('eventFeedEntries', EntryEntity, {
    id: 'fed-hay', eventId: EVT, locationId: LOC, batchId: BATCH, date: '2020-06-01', time: '07:00', quantity: 3,
    ...inventoryPoolSnapshot(hay),
  }, 'event_feed_entries');
  if (straw) {
    const strawBatch = put('batches', BatchEntity, { id: STRAW_BATCH, feedTypeId: STRAW, name: 'Straw', unit: 'bale', quantity: 10, remaining: 10, weightPerUnitKg: 100, dmPct: 100 }, 'batches');
    put('eventFeedEntries', EntryEntity, {
      id: 'fed-straw', eventId: EVT, locationId: LOC, batchId: STRAW_BATCH, date: '2020-06-01', time: '07:00', quantity: 4,
      ...inventoryPoolSnapshot(strawBatch),
    }, 'event_feed_entries');
  }
  return hay;
}

function residuals() {
  const entries = getAll('eventFeedEntries');
  const checks = getAll('eventFeedChecks');
  return entries.filter(row => isResidualRow(row, { checks, entries }));
}

beforeEach(() => {
  localStorage.clear();
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
});

describe('1. isResidualRow', () => {
  const checks = [checkRow('chk-350', '08:00')];
  const row = residualRow();

  it('accepts a residual row and rejects a paired carry, a storage return, and a legacy removal', () => {
    expect(isResidualRow(row, { checks, entries: [row] })).toBe(true);
    const carry = { id: 'carry', kind: 'pool_carry', transferId: 'chk-350', eventId: 'other', locationId: 'other-pad' };
    expect(isResidualRow(row, { checks, entries: [row, carry] })).toBe(false);
    expect(isResidualRow({
      ...row, id: 'back', destinationType: 'batch', destinationEventId: null, returnBatchId: BATCH, transferId: 'other',
    }, { checks, entries: [] })).toBe(false);
    expect(isResidualRow({
      id: 'legacy', eventId: EVT, kind: null, entryType: 'removal', batchId: BATCH, destinationType: 'event', destinationEventId: EVT,
    }, { checks, entries: [] })).toBe(false);
  });
});

describe('2-3. replay of a marked pool', () => {
  it('reads 0 after the check and residual row, so a later prefill is 0', () => {
    const entries = [deliveryRow(), residualRow()];
    const checks = [checkRow('chk-350', '08:00')];
    const items = [itemRow('chk-350', 0)];
    const pool = replayFeedPools(poolInput(entries, checks, items), { through: rowInstant('2026-12-21', '12:00') }).get(poolKey({ eventId: EVT, locationId: LOC, feedTypeId: HAY }));
    expect(pool.q).toBe(0);
  });

  it('keeps a same-timestamp delivery after the marked check', () => {
    const entries = [deliveryRow(), residualRow(), deliveryRow({ id: 'del-later', time: '08:00', quantity: 1 })];
    const checks = [checkRow('chk-350', '08:00')];
    const items = [itemRow('chk-350', 0)];
    const pool = replayFeedPools(poolInput(entries, checks, items), { through: rowInstant('2026-12-20', '08:00') }).get(poolKey({ eventId: EVT, locationId: LOC, feedTypeId: HAY }));
    expect(pool.q).toBe(1);
  });
});

describe('4. residual quantity is not eaten', () => {
  function spans(marked) {
    const checks = [checkRow('chk-a', '08:00'), checkRow('chk-b', '12:00', { date: '2026-12-21' })];
    const items = [itemRow('chk-a', marked ? 0 : 2), itemRow('chk-b', 0)];
    const entries = [deliveryRow(), ...(marked ? [residualRow({ transferId: 'chk-a' })] : [])];
    return {
      daily20: poolDailyActual(poolInput(entries, checks, items), '2026-12-20').get(poolKey({ eventId: EVT, locationId: LOC, feedTypeId: HAY })),
      f1: f1HaySpans({
        eventId: EVT, openDate: '2026-12-20', openTime: '06:00',
        feedEntries: entries, feedChecks: checks, feedCheckItems: items, feedTypes: [{ id: HAY, unit: 'bale' }],
      }).poolSpans.find(span => span.startTime === '08:00'),
    };
  }

  it('drops the interval by the residual quantity', () => {
    const unmarked = spans(false);
    const marked = spans(true);
    expect(unmarked.f1.dm).toBe(200);
    expect(marked.f1.dm).toBe(0);
    expect(unmarked.daily20).toBeGreaterThan(0);
    expect(marked.daily20).toBe(0);
  });
});

describe('5. residualCredit', () => {
  const events = [{ id: EVT }];
  const checks = [checkRow('chk-350', '08:00')];
  const row = residualRow();
  function credit(over = {}) {
    return residualCredit(LOC, {
      windowStart: '2026-12-01', windowEnd: '2026-12-31', events, feedChecks: checks, feedEntries: [row],
      feedTypes: { [HAY]: hayType }, ...over,
    });
  }

  it('credits an open event from the check date, and honors window, events, and skip rules', () => {
    const open = credit();
    expect(open.counted).toBe(1);
    expect(open.nKg).toBeCloseTo(4);
    expect(open.readings[0].residualEntryId).toBe(row.id);
    expect(open.readings[0].checkId).toBe('chk-350');
    expect(open.readings[0].batchId).toBeNull();
    expect(credit({ windowStart: '2026-12-21' }).counted).toBe(0);
    expect(credit({ events: [{ id: 'other' }] }).counted).toBe(0);
    expect(credit({ events: [] }).counted).toBe(0);
    const mineral = { id: 'min', name: 'Mineral', category: 'supplement', unit: 'bag' };
    const skipped = credit({
      feedTypes: { min: mineral },
      feedEntries: [residualRow({ feedTypeId: 'min', unitSnapshot: 'bag' })],
    });
    expect(skipped.counted).toBe(0);
    expect(skipped.skippedNoPct).toBe(1);
    expect(skipped.nKg).toBe(0);
    const missing = credit({ feedEntries: [residualRow({ weightPerUnitKgSnapshot: null })] });
    expect(missing.skippedNoWeightDm).toBe(1);
    expect(missing.nKg).toBe(0);
  });
});

describe('6. splitResidual uses the composition before the residual row', () => {
  it('keeps own hay on the residual row', () => {
    const delivery = deliveryRow({ quantity: 2, time: '07:00' });
    const check = checkRow('chk-350', '08:00');
    const residual = residualRow({ quantity: 1 });
    const ledger = buildNutrientLedger({
      windowStart: '2026-12-01', windowEnd: '2026-12-31', today: '2026-12-20',
      harvestEvents: [{ id: 'harvest-1', date: '2026-12-01' }],
      harvestEventFields: [{ id: 'field-1', harvestEventId: 'harvest-1', batchId: BATCH, locationId: 'field-350' }],
      batches: [{ id: BATCH, feedTypeId: HAY, unit: 'bale', weightPerUnitKg: 100, dmPct: 100 }],
      feedTypes: [hayType],
      feedEntries: [delivery, residual],
      feedChecks: [check],
      feedCheckItems: [itemRow('chk-350', 0)],
      events: [{ id: EVT }],
    });
    const comp = ledger.compositionBeforeResidual(EVT, residual.id);
    expect(comp.own).toBeGreaterThan(0);
    expect(comp.bought).toBe(0);
    const split = ledger.splitResidual([{ residualEntryId: residual.id, eventId: EVT, nKg: 4, pKg: 1, kKg: 2, locationId: LOC, feedTypeId: HAY }]);
    expect(split.ownN).toBeCloseTo(4);
    expect(split.boughtN).toBeCloseTo(0);
  });
});

describe('7. move-out after a mid-stay residual does not double count', () => {
  it('credits only the earlier residual row when the close reading is 0', () => {
    const mid = checkRow('chk-mid', '08:00', { date: '2026-12-10' });
    const close = checkRow('chk-close', '16:00', { date: '2026-12-20', isCloseReading: true });
    const residual = residualRow({ date: '2026-12-10', time: '08:00', transferId: 'chk-mid' });
    const credit = residualCredit(LOC, {
      windowStart: '2026-12-01', windowEnd: '2026-12-31',
      events: [{ id: EVT, dateOut: '2026-12-20' }],
      feedChecks: [mid, close],
      feedCheckItems: [itemRow('chk-mid', 0), itemRow('chk-close', 0)],
      feedEntries: [residual],
      feedTypes: { [HAY]: hayType },
    });
    expect(credit.counted).toBe(1);
    expect(credit.nKg).toBeCloseTo(4);
    expect(credit.readings[0].residualEntryId).toBe(residual.id);
  });

  it('shows the non-blocking hint for hay already marked residual', () => {
    seedWorld();
    writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-02', time: '08:00',
      readings: [{ locationId: LOC, feedTypeId: HAY, remainingQuantity: 2, unit: 'bale', residual: true }],
    });
    const row = residuals()[0];
    const lines = residualAlreadyLines(EVT, LOC, HAY);
    document.body.append(...lines);
    const hint = document.querySelector(`[data-testid="residual-already-${HAY}-${LOC}-${row.id}"]`);
    expect(hint.textContent).toBe('2 Round bales was already marked residual on Jun 2, 20. Count only hay still to feed or leave now.');
  });
});

describe('8. edit, unmark, redate and delete a marked check', () => {
  it('shows the checkbox and hint, and hides them on a close reading', () => {
    seedWorld();
    const panel = document.createElement('div');
    document.body.append(panel);
    const event = getById('events', EVT);
    renderPoolCheckForm(panel, event, OP, {});
    const box = document.querySelector(`[data-testid="pool-residual-${HAY}-${LOC}"]`);
    expect(box).toBeTruthy();
    expect(box.checked).toBe(false);
    expect(panel.textContent).toContain('Mark as residual');
    expect(panel.textContent).toContain('Hay marked residual is left on this paddock and taken off the next feed check.');
    // Layout regression: the checkbox label is on its own line below the inline unit <span>, so it cannot overlap "bale"/"kg".
    const boxLabel = box.closest('label');
    expect(boxLabel.previousElementSibling.tagName).toBe('SPAN');
    expect(boxLabel.style.display).toBe('flex');
    expect(boxLabel.style.gap).toBe('var(--space-2)');
    expect(boxLabel.style.marginTop).toBe('var(--space-3)');
    const closeId = writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-03', time: '09:00', isCloseReading: true,
      readings: [{ locationId: LOC, feedTypeId: HAY, remainingQuantity: 1, unit: 'bale' }],
    });
    panel.replaceChildren();
    renderPoolCheckForm(panel, event, OP, { check: getById('eventFeedChecks', closeId) });
    expect(document.querySelector(`[data-testid="pool-residual-${HAY}-${LOC}"]`)).toBeNull();
  });

  it('writes the check, a 0 item and one residual row, then keeps them in sync', () => {
    seedWorld({ straw: true });
    const checkId = writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-02', time: '08:00', notes: 'kept',
      readings: [
        { locationId: LOC, feedTypeId: HAY, remainingQuantity: 2, unit: 'bale', residual: true },
        { locationId: LOC, feedTypeId: STRAW, remainingQuantity: 1, unit: 'bale', residual: true },
      ],
    });
    const items = getAll('eventFeedCheckItems').filter(row => row.feedCheckId === checkId);
    expect(items.every(row => row.remainingQuantity === 0)).toBe(true);
    const rows = residuals();
    expect(rows).toHaveLength(2);
    const hay = rows.find(row => row.feedTypeId === HAY);
    expect(hay).toMatchObject({
      kind: 'pool_removal', entryType: 'removal', eventId: EVT, locationId: LOC, batchId: null,
      quantity: 2, date: '2020-06-02', time: '08:00', destinationType: 'event', destinationEventId: EVT,
      transferId: checkId, returnBatchId: null, returnStorageLocationId: null, sourceEventId: null, sourceLocationId: null,
      unitSnapshot: 'bale', weightPerUnitKgSnapshot: 100, dmPctSnapshot: 100,
    });
    expect(unchangedPoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-02', time: '08:00', notes: 'kept', checkId,
      readings: [
        { locationId: LOC, feedTypeId: HAY, remainingQuantity: 2, unit: 'bale', residual: true },
        { locationId: LOC, feedTypeId: STRAW, remainingQuantity: 1, unit: 'bale', residual: true },
      ],
    })).toBe(true);
    const before = JSON.stringify(getAll('eventFeedEntries'));
    expect(writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-02', time: '08:00', notes: 'kept', checkId,
      readings: [
        { locationId: LOC, feedTypeId: HAY, remainingQuantity: 2, unit: 'bale', residual: true },
        { locationId: LOC, feedTypeId: STRAW, remainingQuantity: 1, unit: 'bale', residual: true },
      ],
    })).toBe(checkId);
    expect(JSON.stringify(getAll('eventFeedEntries'))).toBe(before);

    writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-02', time: '08:00', notes: 'kept', checkId,
      readings: [
        { locationId: LOC, feedTypeId: HAY, remainingQuantity: 1, unit: 'bale', residual: true },
        { locationId: LOC, feedTypeId: STRAW, remainingQuantity: 1, unit: 'bale', residual: true },
      ],
    });
    expect(residuals().find(row => row.feedTypeId === HAY).quantity).toBe(1);
    expect(getAll('eventFeedCheckItems').find(row => row.feedCheckId === checkId && row.feedTypeId === HAY).remainingQuantity).toBe(0);

    writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-04', time: '10:00', notes: 'kept', checkId,
      readings: [{ locationId: LOC, feedTypeId: HAY, remainingQuantity: 1, unit: 'bale', residual: true }],
    });
    expect(residuals().map(row => row.date).sort()).toEqual(['2020-06-04', '2020-06-04']);
    expect(residuals().every(row => row.time === '10:00')).toBe(true);

    writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-04', time: '10:00', notes: 'kept', checkId,
      readings: [
        { locationId: LOC, feedTypeId: HAY, remainingQuantity: 1, unit: 'bale', residual: false },
        { locationId: LOC, feedTypeId: STRAW, remainingQuantity: 1, unit: 'bale', residual: true },
      ],
    });
    expect(residuals().map(row => row.feedTypeId)).toEqual([STRAW]);
    expect(getAll('eventFeedCheckItems').find(row => row.feedCheckId === checkId && row.feedTypeId === HAY).remainingQuantity).toBe(1);

    deletePoolObservation({ operationId: OP, checkId, feedTypeId: STRAW, locationId: LOC }, JSON.stringify([OP, 'del-straw', 'k', 1]));
    expect(residuals()).toHaveLength(0);
    expect(getAll('eventFeedCheckItems').some(row => row.feedCheckId === checkId && row.feedTypeId === STRAW)).toBe(false);
    // The unmarked reading left 1 bale. Remove it so the fresh marked check sees the delivery.
    deletePoolObservation({ operationId: OP, checkId, feedTypeId: HAY, locationId: LOC }, JSON.stringify([OP, 'del-hay', 'k', 1]));

    const panel = document.createElement('div');
    document.body.append(panel);
    const markedId = writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-05', time: '08:00',
      readings: [{ locationId: LOC, feedTypeId: HAY, remainingQuantity: 2, unit: 'bale', residual: true }],
    });
    renderPoolCheckForm(panel, getById('events', EVT), OP, { check: getById('eventFeedChecks', markedId), item: getAll('eventFeedCheckItems').find(row => row.feedCheckId === markedId) });
    expect(document.querySelector(`[data-testid="pool-remaining-${HAY}-${LOC}"]`).value).toBe('2');
    expect(document.querySelector(`[data-testid="pool-residual-${HAY}-${LOC}"]`).checked).toBe(true);

    openEventDetailSheet(getById('events', EVT), OP, FARM);
    const detail = document.getElementById('event-detail-sheet-panel').textContent;
    expect(detail).toContain('Left as residual');
    expect(detail).toContain('2 Round bales');
    const desc = [...document.getElementById('event-detail-sheet-panel').querySelectorAll('div')].find(node => node.childNodes.length === 1 && node.childNodes[0].nodeType === 3 && node.textContent.includes('Left as residual'));
    expect(desc.textContent).toBe('2 Round bales Hay → North · Left as residual');
    const row = desc.parentElement.parentElement;
    expect([...row.querySelectorAll('button')].map(btn => btn.textContent)).toEqual([]);
  });

  it('refuses a 0 residual and a reading above the pool, and ignores the flag on a close reading', () => {
    seedWorld();
    expect(() => writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-02', time: '08:00',
      readings: [{ locationId: LOC, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale', residual: true }],
    })).toThrow('Remaining must be more than 0 to mark it residual.');
    expect(() => writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-02', time: '08:00',
      readings: [{ locationId: LOC, feedTypeId: HAY, remainingQuantity: 9, unit: 'bale', residual: true }],
    })).toThrow('Pool quantity exceeds available feed.');
    const closeId = writePoolCheck({
      operationId: OP, eventId: EVT, date: '2020-06-02', time: '08:00', isCloseReading: true,
      readings: [{ locationId: LOC, feedTypeId: HAY, remainingQuantity: 2, unit: 'bale', residual: true }],
    });
    expect(residuals()).toHaveLength(0);
    expect(getAll('eventFeedCheckItems').find(row => row.feedCheckId === closeId).remainingQuantity).toBe(2);
  });
});

describe('9. reports totals skip residual rows', () => {
  const delivered = { ...deliveryRow({ quantity: 4 }), kind: 'inventory_feeding' };
  const removal = residualRow({ quantity: 1 });

  it('subtracts a non-residual removal and keeps a residual row in the delivered total', () => {
    expect(reportFeedEntryTotals([delivered, removal], []).totalDmKg).toBe(300);
    expect(reportFeedEntryTotals([delivered, removal], [], [checkRow('chk-350', '08:00')]).totalDmKg).toBe(400);
  });
});

describe('10. FED-8 residual includes residual rows of a closed event', () => {
  it('adds the residual dry matter and the bale count', () => {
    const event = { id: EVT, dateIn: '2026-12-15', dateOut: '2026-12-18' };
    const mid = checkRow('chk-mid', '09:00', { date: '2026-12-17' });
    const close = checkRow('chk-close', '12:00', { date: '2026-12-18', isCloseReading: true });
    const result = computeFeedRunRate({
      today: '2026-12-20', days: 7, events: [event],
      entries: [deliveryRow({ date: '2026-12-16', time: '08:00', quantity: 2 }), residualRow({ date: '2026-12-17', time: '09:00', quantity: 1, transferId: 'chk-mid' })],
      checks: [mid, close],
      items: [itemRow('chk-mid', 0), itemRow('chk-close', 0)],
      batches: [{ id: BATCH, feedTypeId: HAY, unit: 'bale', weightPerUnitKg: 100, dmPct: 100, costPerUnit: 56 }],
      feedTypes: [{ id: HAY, unit: 'bale' }],
    });
    expect(result.residual.dmKg).toBeCloseTo(100);
    expect(result.residual.units.bale).toBe(1);
    expect(result.residual.knownPools).toBeGreaterThan(0);
    expect(result.byEvent[0].residual.dmKg).toBeCloseTo(100);
  });
});

describe('11-12. order at one stamp', () => {
  const stamp = '2026-12-20T08:00:00';
  const check = { stamp, order: 1, residual: false, createdAt: 'b', id: 'check' };
  const residual = { stamp, order: 0, residual: true, createdAt: 'a', id: 'residual' };
  const delivery = { stamp, order: 0, residual: false, createdAt: 'a', id: 'delivery' };

  it('ranks a check, then a residual row, then a delivery, and keeps different seconds in time order', () => {
    expect(feedRecordRank(check)).toBe(0);
    expect(feedRecordRank(residual)).toBe(1);
    expect(feedRecordRank(delivery)).toBe(2);
    expect([delivery, residual, check].sort(compareFeedRecords).map(row => row.id)).toEqual(['check', 'residual', 'delivery']);
    expect(entryIsAfterCheck(stamp, stamp)).toBe(true);
    expect(compareFeedRecords(
      { stamp: '2026-12-20T08:00:01', order: 0, residual: false, createdAt: '', id: 'second' },
      { stamp: '2026-12-20T08:00:02', order: 1, residual: false, createdAt: '', id: 'check' },
    )).toBeLessThan(0);
  });

  it('orders pool history check, residual, delivery at the same stamp', () => {
    const records = poolHistory(poolInput(
      [deliveryRow({ time: '08:00', quantity: 1, id: 'del-same' }), residualRow()],
      [checkRow('chk-350', '08:00')],
      [itemRow('chk-350', 0)],
    )).records.filter(row => row.stamp === rowInstant('2026-12-20', '08:00'));
    expect(records.map(row => row.order === 1 ? 'check' : row.residual ? 'residual' : 'delivery')).toEqual(['check', 'residual', 'delivery']);
  });
});

describe('13-14. section 4.4 numbers', () => {
  const key = poolKey({ eventId: EVT, locationId: LOC, feedTypeId: HAY });
  const entries = [deliveryRow({ quantity: 3, time: '07:00' }), deliveryRow({ id: 'del-8', quantity: 1, time: '08:00' })];
  const checks = [checkRow('chk-8', '08:00'), checkRow('chk-12', '12:00', { date: '2026-12-21' })];
  const items = [itemRow('chk-8', 2), itemRow('chk-12', 1)];

  it('puts the same-stamp delivery in the interval that starts at the check', () => {
    const input = poolInput(entries, checks, items);
    expect(replayFeedPools(input, { through: rowInstant('2026-12-20', '08:00') }).get(key).q).toBe(3);
    // The last check's own date is not a measured day. Dec 20 takes the interval
    // (2 bales, 200 kg DM) plus the hours before the first check at that rate.
    expect(poolDailyActual(input, '2026-12-20').get(key)).toBeCloseTo(200 * 24 / 28);
    expect(poolDailyActual(input, '2026-12-21').has(key)).toBe(false);
  });

  it('counts 2 bales from 08:00 to 12:00 and keeps a delivery at a synthetic close', () => {
    const sameDay = f1HaySpans({
      eventId: EVT, openDate: '2026-12-20', openTime: '06:00',
      feedEntries: [deliveryRow({ time: '07:00', quantity: 3 }), deliveryRow({ id: 'del-8', time: '08:00', quantity: 1 })],
      feedChecks: [checkRow('chk-8', '08:00'), checkRow('chk-12', '12:00')],
      feedCheckItems: [itemRow('chk-8', 2), itemRow('chk-12', 1)],
      feedTypes: [{ id: HAY, unit: 'bale' }],
    }).poolSpans;
    expect(sameDay.find(span => span.startTime === '08:00' && span.endTime === '12:00').dm).toBe(200);
    const closed = f1HaySpans({
      eventId: EVT, openDate: '2026-12-20', openTime: '06:00', dateOut: '2026-12-20', closeTime: '12:00',
      feedEntries: [deliveryRow({ time: '07:00', quantity: 3 }), deliveryRow({ id: 'del-close', time: '12:00', quantity: 1 })],
      feedChecks: [], feedCheckItems: [], feedTypes: [{ id: HAY, unit: 'bale' }],
    }).poolSpans;
    expect(closed).toHaveLength(1);
    expect(closed[0].dm).toBe(400);
  });
});

describe('15. stored walk adds a same-stamp delivery after the day check', () => {
  it('includes that delivery in remaining stored dry matter', () => {
    const dmi8 = getCalcByName('DMI-8');
    const ctx = {
      event: { id: EVT, dateIn: '2026-12-19', dateOut: null },
      date: '2026-12-20',
      groupWindows: [{ eventId: EVT, headCount: 1, avgWeightKg: 400, animalClassId: null, dateJoined: '2026-12-19', dateLeft: null }],
      memberships: null, animals: [], animalWeightRecords: [],
      paddockWindows: [{ id: 'pw', eventId: EVT, locationId: LOC, dateOpened: '2026-12-19', dateClosed: null }],
      observations: [], forageTypes: {}, animalClasses: {},
      locations: { [LOC]: { type: 'confinement', areaHa: 1 } },
      batches: {}, feedTypes: { [HAY]: { id: HAY, unit: 'bale' } },
      feedChecks: [checkRow('chk-350', '08:00')],
      feedCheckItems: [itemRow('chk-350', 0)],
      feedEntries: [],
    };
    const without = dmi8.fn(ctx);
    const withDelivery = dmi8.fn({ ...ctx, feedEntries: [deliveryRow({ time: '08:00', quantity: 1, date: '2026-12-20' })] });
    expect(without.remainingStoredDmKg).toBe(0);
    expect(withDelivery.remainingStoredDmKg).toBeGreaterThan(0);
    expect(withDelivery.remainingStoredDmKg).toBeLessThanOrEqual(100);
  });
});

describe('16. event stored feed and measured run-out include a same-stamp delivery', () => {
  it('adds the delivery on top of the check', () => {
    put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem: 'metric' }, 'operations');
    put('batches', BatchEntity, { id: BATCH, feedTypeId: HAY, name: 'Hay', unit: 'bale', quantity: 10, remaining: 10, weightPerUnitKg: 10, dmPct: 100 }, 'batches');
    put('events', EventEntity, { id: EVT, farmId: FARM }, 'events');
    put('eventFeedChecks', CheckEntity, { id: 'chk-store', eventId: EVT, date: '2026-12-20', time: '08:00' }, 'event_feed_checks');
    put('eventFeedCheckItems', ItemEntity, { feedCheckId: 'chk-store', batchId: BATCH, locationId: LOC, remainingQuantity: 1 }, 'event_feed_check_items');
    expect(eventStoredFeedDm(EVT).remainingStoredDmKg).toBe(10);
    put('eventFeedEntries', EntryEntity, {
      eventId: EVT, batchId: BATCH, locationId: LOC, date: '2026-12-20', time: '08:00', quantity: 1,
    }, 'event_feed_entries');
    expect(eventStoredFeedDm(EVT).remainingStoredDmKg).toBe(20);

    const actual = { show: true, kind: 'stored', amber: true, hayKgPerDay: 10, targetKgPerDay: 5, windowEnd: '2026-12-31' };
    const ctx = {
      event: { id: EVT },
      feedChecks: [checkRow('chk-store', '08:00')],
      feedCheckItems: [{ feedCheckId: 'chk-store', batchId: BATCH, remainingQuantity: 1 }],
      batches: { [BATCH]: { weightPerUnitKg: 10, dmPct: 100 } },
      feedEntries: [],
    };
    const checkMs = localInstantMs('2026-12-20', '08:00');
    const without = projectMeasuredRunout(actual, ctx, { now: checkMs });
    const withDelivery = projectMeasuredRunout(actual, {
      ...ctx,
      feedEntries: [{ eventId: EVT, batchId: BATCH, date: '2026-12-20', time: '08:00', quantity: 1, entryType: 'delivery' }],
    }, { now: checkMs });
    const day = 24 * 60 * 60 * 1000;
    expect(without.runOutAt.getTime() - checkMs).toBeCloseTo(day, -3);
    expect(withDelivery.runOutAt.getTime() - checkMs).toBeCloseTo(2 * day, -3);
  });
});

describe('17-18. Edit event opens Deliver Feed', () => {
  function feedWorld() {
    seedWorld();
  }
  function signature() {
    const panel = document.getElementById('deliver-feed-sheet-panel');
    return {
      buttons: [...panel.querySelectorAll('button')].map(node => node.textContent.trim()),
      labels: [...panel.querySelectorAll('label')].map(node => node.textContent.trim()),
      testids: [...panel.querySelectorAll('[data-testid]')].map(node => node.getAttribute('data-testid')),
      hasTitle: panel.textContent.includes('Log feeding'),
    };
  }
  const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
  function bump(times) {
    const plus = [...document.getElementById('deliver-feed-sheet-panel').querySelectorAll('.qty-btn')].find(btn => btn.textContent === '+');
    for (let i = 0; i < times; i += 1) plus.click();
  }

  it('opens the same Log feeding sheet as the dashboard, and only while the event is open', () => {
    feedWorld();
    openEventDetailSheet(getById('events', EVT), OP, FARM);
    const addFeed = document.querySelector('[data-testid="detail-add-feed"]');
    expect(addFeed.textContent).toBe('+ Add feed');
    addFeed.click();
    expect(document.getElementById('deliver-feed-sheet-wrap')).toBeTruthy();
    const fromEdit = signature();
    expect(fromEdit.hasTitle).toBe(true);
    expect(fromEdit.buttons).toContain('Save feeding');
    expect(fromEdit.buttons).toContain('Cancel');
    document.getElementById('deliver-feed-sheet-wrap').remove();
    openDeliverFeedSheet(getById('events', EVT), OP);
    expect(signature()).toEqual(fromEdit);

    _reset();
    document.body.replaceChildren();
    setSyncAdapter(null);
    seedWorld({ closed: true });
    openEventDetailSheet(getById('events', EVT), OP, FARM);
    expect(document.querySelector('[data-testid="detail-add-feed"]')).toBeNull();
  });

  it('calls onSaved once after a save and not after cancel', async () => {
    feedWorld();
    const saved = [];
    openDeliverFeedSheet(getById('events', EVT), OP, { onSaved: ids => saved.push(ids) });
    document.getElementById('deliver-feed-sheet-panel').querySelector('.btn-outline').click();
    expect(saved).toEqual([]);

    openEventDetailSheet(getById('events', EVT), OP, FARM);
    document.querySelector('[data-testid="detail-add-feed"]').click();
    document.querySelector(`[data-testid="feed-delivery-row-${BARN}-${BATCH}"]`).click();
    bump(2);
    document.getElementById('deliver-feed-sheet-panel').querySelector('.btn-green').click();
    await flush();
    const entries = getAll('eventFeedEntries').filter(row => row.kind === 'inventory_feeding' && row.date !== '2020-06-01');
    expect(entries).toHaveLength(1);
    expect(document.getElementById('event-detail-sheet-panel').textContent).toContain('Hay 2026');
    expect(document.getElementById('event-detail-sheet-wrap')).toBeTruthy();

    document.body.replaceChildren();
    const direct = [];
    openDeliverFeedSheet(getById('events', EVT), OP, { onSaved: ids => direct.push(ids) });
    document.querySelector(`[data-testid="feed-delivery-row-${BARN}-${BATCH}"]`).click();
    bump(2);
    document.getElementById('deliver-feed-sheet-panel').querySelector('.btn-green').click();
    await flush();
    expect(direct).toHaveLength(1);
    expect(direct[0]).toHaveLength(1);
    expect(getById('eventFeedEntries', direct[0][0]).quantity).toBe(1);

    document.body.replaceChildren();
    expect(() => {
      openDeliverFeedSheet(getById('events', EVT), OP);
      document.querySelector(`[data-testid="feed-delivery-row-${BARN}-${BATCH}"]`).click();
      bump(2);
      document.getElementById('deliver-feed-sheet-panel').querySelector('.btn-green').click();
    }).not.toThrow();
  });
});
