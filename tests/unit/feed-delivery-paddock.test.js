/** @file Delivery paddock ("Delivered to") on the inline feed form: offered sets, reset, save path (brief OI0311 §6, §9.C). */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  offeredEditPaddocks, offeredAddPaddocks, commitEdit, openEditMode, openAddMode, closeForm,
  renderInlineFeedForm, getFormState,
} from '../../src/features/events/feed-entry-inline-form.js';
import { _reset, add, getAll, getById, setSyncAdapter } from '../../src/data/store.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as FeedEntryEntity from '../../src/entities/event-feed-entry.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as OperationEntity from '../../src/entities/operation.js';

const NY = 'America/New_York';
const OP = '00000000-0000-0000-0000-0000000011aa';
const EV = '00000000-0000-0000-0000-0000000011cc';
const NORTH = '00000000-0000-0000-0000-0000000011d1';
const SOUTH = '00000000-0000-0000-0000-0000000011d2';
const EAST = '00000000-0000-0000-0000-0000000011d3';
const WEST = '00000000-0000-0000-0000-0000000011d4';
const FARM = '00000000-0000-0000-0000-0000000011ab';
const BATCH = '00000000-0000-0000-0000-0000000011e1';
const ENTRY = '00000000-0000-0000-0000-0000000011f1';

const pw = (id, locationId, dateOpened, timeOpened, dateClosed = null, timeClosed = null) =>
  ({ id, eventId: EV, locationId, dateOpened, timeOpened, dateClosed, timeClosed });
const FC = [
  pw('w-n', NORTH, '2026-05-01', null),
  pw('w-s', SOUTH, '2026-05-05', '06:00', '2026-05-12', null),
  pw('w-e', EAST, '2026-05-12', null),
  pw('w-w', WEST, '2026-05-20', null),
];
const today = '2026-05-21';
const offered = (date, current = NORTH, windows = FC) =>
  offeredEditPaddocks({ eventId: EV, date, currentLocationId: current, paddockWindows: windows, tz: NY, todayStr: today });

describe('C1 offered set on the form date (farm zone, noon for untimed)', () => {
  it('pins', () => {
    expect(offered('2026-05-08')).toEqual([SOUTH, NORTH]);
    expect(offered('2026-05-12')).toEqual([EAST, SOUTH, NORTH]);
    expect(offered('2026-05-13')).toEqual([EAST, NORTH]);
    expect(offered('2026-05-04')).toEqual([NORTH]);
    expect(offered('2026-05-14', SOUTH)).toEqual([EAST, SOUTH, NORTH]);
  });
  it('C8: the same pins in UTC (explicit farm zone) regardless of the process zone', () => {
    for (const tz of ['UTC', NY]) {
      const o = (date) => offeredEditPaddocks({ eventId: EV, date, currentLocationId: NORTH, paddockWindows: FC, tz, todayStr: today });
      expect(o('2026-05-08')).toEqual([SOUTH, NORTH]);
      expect(o('2026-05-12')).toEqual([EAST, SOUTH, NORTH]);
      expect(o('2026-05-13')).toEqual([EAST, NORTH]);
    }
  });
  it('C8: DST days, a window opening at 00:30 local is open that day and not the day before', () => {
    for (const day of ['2026-03-08', '2026-11-01']) {
      const prev = day === '2026-03-08' ? '2026-03-07' : '2026-10-31';
      const w = [pw('w-n', NORTH, '2026-01-01', null), pw('w-d', SOUTH, day, '00:30')];
      const o = (date) => offeredEditPaddocks({ eventId: EV, date, currentLocationId: NORTH, paddockWindows: w, tz: NY, todayStr: '2026-12-01' });
      expect(o(day)).toEqual([SOUTH, NORTH]);
      expect(o(prev)).toEqual([NORTH]);
    }
  });
  it('C7: an untimed same-day open and close is not offered (0 h) unless it is the current paddock', () => {
    const w = [pw('w-n', NORTH, '2026-05-01', null), pw('w-x', EAST, '2026-05-09', null, '2026-05-09', null)];
    expect(offered('2026-05-09', NORTH, w)).toEqual([NORTH]);
    expect(offered('2026-05-09', EAST, w)).toEqual([EAST, NORTH]);
  });
  it('ignores other events', () => {
    const w = [...FC, { ...pw('w-o', WEST, '2026-05-01', null), eventId: 'other' }];
    expect(offered('2026-05-08', NORTH, w)).toEqual([SOUTH, NORTH]);
  });
});

describe('C6 add mode offers the paddocks open now', () => {
  it('most recently opened first, closed windows left out', () => {
    expect(offeredAddPaddocks({ eventId: EV, paddockWindows: FC })).toEqual([WEST, EAST, NORTH]);
    expect(offeredAddPaddocks({ eventId: EV, paddockWindows: [FC[0]] })).toEqual([NORTH]);
    expect(offeredAddPaddocks({ eventId: EV, paddockWindows: [FC[1]] })).toEqual([]);
  });
});

function seed() {
  _reset();
  setSyncAdapter(null);
  add('operations', OperationEntity.create({ id: OP, name: 'Farm', timezone: NY }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  for (const [id, name] of [[NORTH, 'North'], [SOUTH, 'South'], [EAST, 'East'], [WEST, 'West']]) {
    add('locations', LocationEntity.create({ id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture' }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  }
  for (const w of FC) {
    add('eventPaddockWindows', PwEntity.create({ ...w, operationId: OP }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
  }
  add('batches', BatchEntity.create({ id: BATCH, operationId: OP, feedTypeId: '00000000-0000-0000-0000-0000000011bb', name: 'Hay', quantity: 100, remaining: 90, unit: 'bale', weightPerUnitKg: 20, dmPct: 85 }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  add('eventFeedEntries', FeedEntryEntity.create({ id: ENTRY, operationId: OP, eventId: EV, batchId: BATCH, locationId: NORTH, date: '2026-05-08', time: '08:00', quantity: 10 }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
}

describe('C2 to C4 the form and the save path', () => {
  const event = { id: EV, operationId: OP, dateIn: '2026-05-01', dateOut: null };
  beforeEach(() => { seed(); closeForm(); });
  afterEach(() => closeForm());

  it('C2: the select defaults to the current paddock and resets to it when the date drops the pick', () => {
    openEditMode(getById('eventFeedEntries', ENTRY));
    const box = document.createElement('div');
    document.body.appendChild(box);
    renderInlineFeedForm(box, { event, operationId: OP });
    const select = box.querySelector('[data-testid="feed-form-paddock"]');
    expect([...select.options].map(o => o.textContent)).toEqual(['South', 'North']);
    expect(select.value).toBe(NORTH);
    select.value = SOUTH;
    select.dispatchEvent(new Event('change'));
    expect(getFormState().locationId).toBe(SOUTH);
    const date = box.querySelector('input[type="date"]');
    date.value = '2026-05-13';
    date.dispatchEvent(new Event('change'));
    expect(getFormState().locationId).toBe(NORTH);
    const after = box.querySelector('[data-testid="feed-form-paddock"]');
    expect([...after.options].map(o => o.textContent)).toEqual(['East', 'North']);
    date.value = '2026-05-04';
    date.dispatchEvent(new Event('change'));
    expect(box.querySelector('[data-testid="feed-form-paddock"]')).toBeNull();
    expect(box.querySelector('[data-testid="feed-form-paddock-chip"]').textContent).toBe('\u2192 North');
    box.remove();
  });

  it('C3/C4: a paddock-only edit writes location_id only, stock untouched, no confirm', () => {
    const before = { batch: { ...getById('batches', BATCH) }, adj: getAll('batchAdjustments').length, moves: getAll('batchMoves').length };
    const confirmSpy = globalThis.confirm = (() => { throw new Error('no confirm expected'); });
    commitEdit({ entry: getById('eventFeedEntries', ENTRY), newDate: '2026-05-08', newQty: 10, newLocationId: SOUTH, offeredLocationIds: offered('2026-05-08') });
    const saved = getById('eventFeedEntries', ENTRY);
    expect(saved.locationId).toBe(SOUTH);
    expect([saved.date, saved.time, saved.quantity, saved.batchId, saved.sourceLocationId ?? null]).toEqual(['2026-05-08', '08:00', 10, BATCH, null]);
    expect(getById('batches', BATCH).remaining).toBe(before.batch.remaining);
    expect(getAll('batchAdjustments').length).toBe(before.adj);
    expect(getAll('batchMoves').length).toBe(before.moves);
    expect(confirmSpy).toBeTypeOf('function');
  });

  it('C3: a paddock not offered on the save-time date is refused and nothing is written', () => {
    expect(() => commitEdit({ entry: getById('eventFeedEntries', ENTRY), newDate: '2026-05-08', newQty: 10, newLocationId: WEST, offeredLocationIds: offered('2026-05-08') }))
      .toThrow('invalid-feeding-paddock');
    expect(getById('eventFeedEntries', ENTRY).locationId).toBe(NORTH);
  });

  it('C6: add mode shows a select of the open paddocks, defaults to the newest, ignores the date', () => {
    openAddMode(event);
    const box = document.createElement('div');
    document.body.appendChild(box);
    renderInlineFeedForm(box, { event, operationId: OP });
    const select = box.querySelector('[data-testid="feed-form-paddock"]');
    expect([...select.options].map(o => o.textContent)).toEqual(['West', 'East', 'North']);
    expect(getFormState().locationId).toBe(WEST);
    const date = box.querySelector('input[type="date"]');
    date.value = '2026-05-08';
    date.dispatchEvent(new Event('change'));
    expect([...box.querySelector('[data-testid="feed-form-paddock"]').options].map(o => o.textContent)).toEqual(['West', 'East', 'North']);
    box.remove();
  });
});
