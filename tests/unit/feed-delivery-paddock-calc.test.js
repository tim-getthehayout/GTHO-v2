/** @file Delivery paddock edit: pool replay pins (C9) and the F1 before/after record (C10), brief OI0311 §8, §9.C. */
import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { replayFeedPools, poolKey } from '../../src/calcs/feed-pools.js';
import { eventDmiAllocation } from '../../src/calcs/f1-close-allocation.js';
import { getLiveRemainingForMove } from '../../src/calcs/feed-state.js';
import { _reset, add, setSyncAdapter } from '../../src/data/store.js';
import * as FeedEntryEntity from '../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../src/entities/event-feed-check-item.js';

const E = '00000000-0000-0000-0000-0000000c9001';
const OP = '00000000-0000-0000-0000-0000000c9002';
const NORTH = '00000000-0000-0000-0000-0000000c9011';
const SOUTH = '00000000-0000-0000-0000-0000000c9012';
const HAYT = '00000000-0000-0000-0000-0000000c9021';
const BATCH = '00000000-0000-0000-0000-0000000c9031';
const FEED_TYPES = [{ id: HAYT, unit: 'bale' }];
const SNAP = { feedTypeId: HAYT, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 20, dmPctSnapshot: 85 };

const delivery = (locationId, extra = {}) => ({
  id: 'd1', eventId: E, locationId, kind: 'inventory_feeding', batchId: BATCH,
  date: '2026-05-08', time: '08:00', quantity: 10, ...SNAP, ...extra,
});
const CHECK = { id: 'c1', eventId: E, date: '2026-05-10', time: '08:00' };
const ITEM = { id: 'i1', feedCheckId: 'c1', locationId: NORTH, batchId: null, remainingQuantity: 6, ...SNAP };
const input = (entry, { check = true } = {}) => ({
  eventId: E, feedTypes: FEED_TYPES, entries: [entry], checks: check ? [CHECK] : [], items: check ? [ITEM] : [],
});
const pools = (inp, through) => {
  const map = replayFeedPools(inp, { through });
  const at = (loc) => { const p = map.get(poolKey({ eventId: E, locationId: loc, feedTypeId: HAYT })); return p ? { q: p.q, m: p.m, d: p.d } : null; };
  const all = [...map.values()];
  return { north: at(NORTH), south: at(SOUTH), totalQ: all.reduce((s, p) => s + p.q, 0), totalD: all.reduce((s, p) => s + p.d, 0) };
};

describe('C9 pool replay pins after a paddock edit (hay bale 20 kg, 85% DM)', () => {
  const before = (opts) => input(delivery(NORTH), opts);
  const after = (opts) => input(delivery(SOUTH), opts);

  it('through 2026-05-11 (after the North reading): the reading anchors North, South gains the delivery', () => {
    const b = pools(before(), '2026-05-11');
    expect(b.north).toEqual({ q: 6, m: 120, d: 102 });
    expect(b.south).toBeNull();
    expect([b.totalQ, b.totalD]).toEqual([6, 102]);
    const a = pools(after(), '2026-05-11');
    expect(a.north).toEqual({ q: 6, m: 120, d: 102 });
    expect(a.south).toEqual({ q: 10, m: 200, d: 170 });
    expect([a.totalQ, a.totalD]).toEqual([16, 272]);
  });

  it('through 2026-05-09 (before the reading): the quantity just moves, the event total is 10 bales / 170 kg DM both ways (rule 1)', () => {
    const b = pools(before(), '2026-05-09');
    expect(b.north).toEqual({ q: 10, m: 200, d: 170 });
    expect(b.south).toBeNull();
    const a = pools(after(), '2026-05-09');
    expect(a.south).toEqual({ q: 10, m: 200, d: 170 });
    expect(a.north).toEqual({ q: 0, m: 0, d: 0 });
    expect([b.totalQ, b.totalD]).toEqual([10, 170]);
    expect([a.totalQ, a.totalD]).toEqual([10, 170]);
  });

  it('no readings anywhere: the event totals are equal before and after', () => {
    for (const through of ['2026-05-09', '2026-05-11']) {
      const b = pools(before({ check: false }), through);
      const a = pools(after({ check: false }), through);
      expect([a.totalQ, a.totalD]).toEqual([b.totalQ, b.totalD]);
      expect([b.totalQ, b.totalD]).toEqual([10, 170]);
    }
  });

  it('getLiveRemainingForMove: North 6 before the edit; North 6 and South 10 after', () => {
    const seed = (locationId) => {
      _reset();
      setSyncAdapter(null);
      add('eventFeedEntries', FeedEntryEntity.create({ id: '00000000-0000-0000-0000-0000000c9041', operationId: OP, eventId: E, batchId: BATCH, locationId, date: '2026-05-08', time: '08:00', quantity: 10, kind: 'inventory_feeding', ...SNAP }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
      add('eventFeedChecks', FeedCheckEntity.create({ id: '00000000-0000-0000-0000-0000000c9051', operationId: OP, eventId: E, date: '2026-05-10', time: '08:00' }), FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
      add('eventFeedCheckItems', FeedCheckItemEntity.create({ id: '00000000-0000-0000-0000-0000000c9061', operationId: OP, feedCheckId: '00000000-0000-0000-0000-0000000c9051', locationId: NORTH, feedTypeId: HAYT, batchId: null, remainingQuantity: 6, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 20, dmPctSnapshot: 85 }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
    };
    seed(NORTH);
    expect(getLiveRemainingForMove(E)).toEqual({ [HAYT + '|' + NORTH]: 6 });
    seed(SOUTH);
    expect(getLiveRemainingForMove(E)).toEqual({ [HAYT + '|' + NORTH]: 6, [HAYT + '|' + SOUTH]: 10 });
  });
});

// ---- C10: the F1 allocation on the same fixture ----
const pwin = (id, locationId, dateOpened, timeOpened = null, dateClosed = null, timeClosed = null) => ({
  id, eventId: E, locationId, dateOpened, timeOpened, dateClosed, timeClosed,
});
const WINDOWS = [pwin('w-n', NORTH, '2026-05-01'), pwin('w-s', SOUTH, '2026-05-05', '06:00', '2026-05-12')];
const LOCS = new Map([[NORTH, { id: NORTH, areaHectares: 4 }], [SOUTH, { id: SOUTH, areaHectares: 2 }]]);
const DEMAND = new Map();
for (let d = 1; d <= 11; d += 1) DEMAND.set('2026-05-' + String(d).padStart(2, '0'), 100);

function allocate(entry, { check = true, through }) {
  const inp = input(entry, { check });
  const alloc = eventDmiAllocation({
    hayArgs: { eventId: E, openDate: '2026-05-01', openTime: null, feedEntries: inp.entries, feedChecks: inp.checks, feedCheckItems: inp.items, batches: [], feedTypes: FEED_TYPES },
    dateOut: null, closeTime: null, through, demandByDate: new Map(DEMAND), paddockWindows: WINDOWS, locationsById: LOCS,
  });
  const perPaddock = { [NORTH]: 0, [SOUTH]: 0 };
  for (const date of alloc.dates) {
    const day = alloc.byDate.get(date);
    for (const pw of day.grazing) perPaddock[pw.locationId] += day.hay * (day.shareByPw.get(pw.id) || 0);
  }
  const r = (x) => Math.round(x * 1e6) / 1e6;
  return { storedFeedDmiKg: r(alloc.storedFeedDmiKg), north: r(perPaddock[NORTH]), south: r(perPaddock[SOUTH]) };
}

describe('C10 F1 allocation before and after the paddock edit', () => {
  const run = (check) => ({
    before: allocate(delivery(NORTH), { check, through: '2026-05-11' }),
    after: allocate(delivery(SOUTH), { check, through: '2026-05-11' }),
  });

  it('rule 2 (reading on North only): F1 stored feed drops from 68 kg DM to 0 until a reading is recorded on South', () => {
    const { before, after } = run(true);
    // Before: 10 bales in, 6 left at the 05-10 reading: 4 bales x 17 kg DM = 68 kg eaten, split by area (North 4 ha : South 2 ha) while both are open.
    expect(before).toEqual({ storedFeedDmiKg: 68, north: 45.333333, south: 22.666667 });
    // After: South has no reading (unknown span); North's reading finds 0 before it, so the pool clamps at 0 (Math.max(0, ...) in intervalIntake).
    expect(after).toEqual({ storedFeedDmiKg: 0, north: 0, south: 0 });
    if (process.env.C10_RECORD) writeFileSync(process.env.C10_RECORD, JSON.stringify({ 'reading on North 05-10, through 05-11': { before, after } }, null, 2));
  });

  it('rule 1 (no readings anywhere): the event stored-feed DM is the same before and after', () => {
    const { before, after } = run(false);
    expect(after.storedFeedDmiKg).toBe(before.storedFeedDmiKg);
    expect(before).toEqual({ storedFeedDmiKg: 0, north: 0, south: 0 });
  });
});
