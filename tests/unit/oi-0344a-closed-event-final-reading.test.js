/**
 * @file OI-0344a §13.11 — closed events: the closing count is the final reading (C1/C2),
 * and feed delivered with no closing count counts as eaten by the close (C3, Tim t2500u).
 * Open events are unchanged (C4). Calc-level, synthetic ids only, a seeded ctx like #541.
 * Fixture: 10 hd × 400 kg × 2.5 % = 100 kg DM / day on one 2 ha paddock; 1 bale = 100 kg DM.
 */
process.env.TZ = 'America/New_York';
import { describe, it, expect, afterEach } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/window-helpers.js';
import {
  computeLocationMetrics, eventAllocationForMetrics, PENDING_CHECK_AUD_RULE,
} from '../../src/features/events/rotation-calendar/location-metrics.js';
import { mapPastureForLocation } from '../../src/calcs/map-heat.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { f1HaySpans } from '../../src/calcs/f1-close-allocation.js';

afterEach(() => { _resetMetricsMemo(); });

const D = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05'];
const sLoc = { id: 'L1', name: 'S-1', type: 'land', landUse: 'pasture', areaHectares: 2 };
const sCls = { id: 'c1', species: 'beef_cattle', dmiPct: 2.5, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136 };
const sAnimals = Array.from({ length: 10 }, (_, i) => ({ id: 'a' + i, classId: 'c1', archived: false, status: 'active' }));
const hayA = { id: 'hayA', unit: 'bale', dmPct: 100 };
const hayB = { id: 'hayB', unit: 'bale', dmPct: 100 };
const fe = (id, ft, date, time, q, extra = {}) => ({
  id, eventId: 'S', locationId: 'L1', feedTypeId: ft, date, time, quantity: q,
  weightPerUnitKgSnapshot: 100, dmPctSnapshot: 100, kind: 'inventory_feeding', entryType: 'delivery', ...extra,
});
const ci = (chk, ft, q) => ({ id: chk + '-' + ft, feedCheckId: chk, locationId: 'L1', feedTypeId: ft, remainingQuantity: q, weightPerUnitKgSnapshot: 100, dmPctSnapshot: 100 });
const chk = (id, date, time, close = false, n = 1) => ({ id, eventId: 'S', date, time, isCloseReading: close, createdAt: '2026-12-14T10:00:0' + n + 'Z' });

/** §13.11 C6: a legacy Move-wizard carry: a delivery on the next stay N, sourceEventId = S, no kind, no transferId. */
const carry = (id, q, over = {}) => ({
  id, eventId: 'N', locationId: 'L2', feedTypeId: 'hayA', date: D[4], time: '14:00', quantity: q,
  weightPerUnitKgSnapshot: 100, dmPctSnapshot: 100, entryType: 'delivery', sourceEventId: 'S', ...over,
});

/** One event S: open D[0] 00:00, closed on D[4] at timeOut (null = untimed, counts as noon), or open. */
function seed({ feedEntries = [], feedChecks = [], feedCheckItems = [], timeOut = null, open = false, today = D[4] } = {}) {
  const dateOut = open ? null : D[4];
  const ev = { id: 'S', dateOut, timeOut: open ? null : timeOut };
  return {
    ev,
    ctx: {
      windowStart: D[0], windowEnd: D[4], today, events: [ev],
      paddockWindows: [{ id: 'spw', eventId: 'S', locationId: 'L1', dateOpened: D[0], timeOpened: '00:00', dateClosed: dateOut, timeClosed: open ? null : timeOut, areaPct: 100 }],
      groupWindows: [{ id: 'sgw', eventId: 'S', groupId: 'g1', dateJoined: D[0], timeJoined: '00:00', dateLeft: dateOut, timeLeft: open ? null : timeOut, headCount: 10, avgWeightKg: 400 }],
      memberships: sAnimals.map(a => ({ id: 'm' + a.id, animalId: a.id, groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null })),
      animals: sAnimals, animalClasses: [sCls],
      animalWeightRecords: sAnimals.map(a => ({ animalId: a.id, weightKg: 400, recordedAt: '2026-09-01' })),
      locations: [sLoc], observations: [], feedEntries, feedChecks, feedCheckItems,
      batches: [], feedTypes: [hayA, hayB], batchNutritionalProfiles: [],
    },
  };
}
const run = (spec) => {
  const { ev, ctx } = seed(spec);
  return { ev, ctx, alloc: eventAllocationForMetrics(ev, ctx), m: computeLocationMetrics(sLoc, ctx) };
};
const closeDay = (r) => r.alloc.byDate.get(D[4]);

describe('OI-0344a §13.11 closed events', () => {
  it('T30 G-3 shape: untimed close, untimed check, untimed closing count (0 left), then a 2:52 PM check (0.5 left)', () => {
    const feedEntries = [fe('f1', 'hayA', D[0], '00:00', 4)];
    const mk = (laterTime) => run({
      feedEntries,
      feedChecks: [chk('c1', D[4], null, false, 1), chk('c2', D[4], null, true, 2), chk('c3', D[4], laterTime, false, 3)],
      feedCheckItems: [ci('c1', 'hayA', 0.5), ci('c2', 'hayA', 0), ci('c3', 'hayA', 0.5)],
    });
    for (const r of [mk('14:52'), mk(null)]) {
      expect(closeDay(r).kind).toBe('measured');
      expect(closeDay(r).pendingCheck).toBe(false);
      expect(r.m.dmiPartial).toBe(false);
      // The earlier untimed check (0.5 left at noon) still counts: 3.5 bales eaten from the open to noon.
      expect(r.alloc.storedFeedDmiKg).toBeCloseTo(350, 6);
      expect(r.m.dmiKg).toBeCloseTo(100, 6); // 450 kg need − 350 kg hay
    }
  });

  it('T31 E stay: 2:00 PM close, 0.88 bale in, one 9:20 AM check (0.68 left), no closing count: all eaten', () => {
    const r = run({
      timeOut: '14:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 0.88)],
      feedChecks: [chk('c1', D[4], '09:20')],
      feedCheckItems: [ci('c1', 'hayA', 0.68)],
    });
    expect(closeDay(r).kind).toBe('measured');
    expect(r.m.dmiPartial).toBe(false);
    // 20 kg before the check plus the 68 kg left at it, eaten by the close: the whole 0.88 bale.
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(88, 6);
    // The 68 kg lands between 9:20 AM and 2:00 PM on the close day (more than that stretch's need).
    expect(closeDay(r).hay).toBeGreaterThan(68);
    expect(closeDay(r).hayOver).toBeGreaterThan(0);
  });

  it('T32 open event unchanged: feed out, no check since → pending days left out and partial (C4)', () => {
    const r = run({
      open: true,
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 3)],
      feedChecks: [chk('c1', D[1], '00:00')],
      feedCheckItems: [ci('c1', 'hayA', 2)],
    });
    expect(r.alloc.byDate.get(D[0]).kind).toBe('measured');
    expect(r.alloc.byDate.get(D[3]).kind).toBe('unknown');
    expect(r.alloc.byDate.get(D[3]).pendingCheck).toBe(true);
    expect(r.m.dmiFeedCheckNeeded).toBe(true); // an open event waits for its next feed check
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(100, 6); // only the span to the last check
    expect(PENDING_CHECK_AUD_RULE).toBe('exclude');
  });

  it('T33 timed close regression: a closing count at the close time stays measured with the same hay', () => {
    const r = run({
      timeOut: '18:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 3)],
      feedChecks: [chk('c1', D[4], '18:00', true)],
      feedCheckItems: [ci('c1', 'hayA', 0.5)],
    });
    expect(closeDay(r).kind).toBe('measured');
    expect(r.m.dmiPartial).toBe(false);
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(250, 6);
  });

  it('T34 closed, delivery with no later check: fully consumed, measured, not partial', () => {
    const r = run({ timeOut: '12:00', feedEntries: [fe('f1', 'hayA', D[1], '08:00', 2)] });
    for (const d of D) expect(r.alloc.byDate.get(d).kind).not.toBe('unknown');
    expect(closeDay(r).kind).toBe('measured');
    expect(r.m.dmiPartial).toBe(false);
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(200, 6);
  });

  it('T34b a closing count with no items for a pool is not a closing count for it (that pool follows C3)', () => {
    const r = run({
      timeOut: '12:00',
      feedEntries: [fe('f1', 'hayA', D[1], '08:00', 2), fe('f2', 'hayB', D[0], '00:00', 1)],
      feedChecks: [chk('c1', D[4], '10:00', true)],
      feedCheckItems: [ci('c1', 'hayB', 0.5)],
    });
    expect(closeDay(r).kind).toBe('measured');
    expect(r.m.dmiPartial).toBe(false);
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(200 + 50, 6); // A all eaten; B: 1 bale − 0.5 left
  });

  it('T35 timed close, untimed closing count, 6:18 PM check after it in check order: close day measured', () => {
    const r = run({
      timeOut: '18:21',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 3)],
      feedChecks: [chk('c1', D[4], null, true, 1), chk('c2', D[4], '18:18', false, 2)],
      feedCheckItems: [ci('c1', 'hayA', 0.4), ci('c2', 'hayA', 0.5)],
    });
    expect(closeDay(r).kind).toBe('measured');
    expect(r.m.dmiPartial).toBe(false);
    // The closing count is the last reading of the day: open → 6:18 PM check (0.5 left) = 250 kg.
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(250, 6);
  });

  it('T36 hard unknown: a close day unknown because the DM is missing stays unknown (not pending)', () => {
    const r = run({
      timeOut: '12:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 2, { dmPctSnapshot: 150 })],
      feedChecks: [chk('c1', D[4], '10:00', true)],
      feedCheckItems: [{ ...ci('c1', 'hayA', 0.5), dmPctSnapshot: 150 }],
    });
    expect(closeDay(r).kind).toBe('unknown');
    expect(closeDay(r).pendingCheck).toBe(false);
    expect(r.m.dmiHayUnknown).toBe(true);
  });

  it('T37 Pasture DM and its heat value count the relieved close day, and "partial" goes (T30 fixture)', () => {
    const feedEntries = [fe('f1', 'hayA', D[0], '00:00', 4)];
    const spec = {
      feedEntries,
      feedChecks: [chk('c1', D[4], null, false, 1), chk('c2', D[4], null, true, 2), chk('c3', D[4], '14:52', false, 3)],
      feedCheckItems: [ci('c1', 'hayA', 0.5), ci('c2', 'hayA', 0), ci('c3', 'hayA', 0.5)],
    };
    const { ctx } = seed(spec);
    const heat = mapPastureForLocation(sLoc, ctx, { windowStart: D[0], windowEnd: D[4], today: D[4] });
    expect(heat.partial).toBe(false);
    expect(heat.status).not.toBe('unknown');
    // 450 kg need − 350 kg hay = 100 kg pasture over the 4.5 counted days (D[4] included).
    expect(heat.pastureDmKg).toBeCloseTo(100, 6);
    expect(heat.countedDays).toBeGreaterThan(4);
  });

  it('T38 closing count with leftover and no later check: the leftover stays leftover (C3 does not apply)', () => {
    const r = run({
      timeOut: '14:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 3)],
      feedChecks: [chk('c1', D[4], '10:00', true)],
      feedCheckItems: [ci('c1', 'hayA', 0.6)],
    });
    expect(closeDay(r).kind).toBe('measured');
    expect(r.m.dmiPartial).toBe(false);
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(240, 6); // 3 bales − 0.6 left, not all 3
  });

  it('T38b C1: readings after a timed closing count (and after the close date) are left out', () => {
    const r = run({
      timeOut: '14:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 3)],
      feedChecks: [chk('c1', D[4], '10:00', true, 1), chk('c2', D[4], '11:00', false, 2), { ...chk('c3', '2026-10-06', '09:00', false, 3) }],
      feedCheckItems: [ci('c1', 'hayA', 0.5), ci('c2', 'hayA', 0), ci('c3', 'hayA', 0)],
    });
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(250, 6); // the 0.5 bale at the closing count stays leftover
    expect(closeDay(r).kind).toBe('measured');
  });

  it('T38c C1: readings before the closing count stay (they shape the daily split)', () => {
    const r = run({
      timeOut: '12:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 3)],
      feedChecks: [chk('c1', D[1], '00:00', false, 1), chk('c2', D[4], '10:00', true, 2)],
      feedCheckItems: [ci('c1', 'hayA', 2.9), ci('c2', 'hayA', 0.5)],
    });
    // 10 kg eaten on day 1, then 240 kg over the remaining 3.4 days of need.
    expect(r.alloc.byDate.get(D[0]).hay).toBeCloseTo(10, 6);
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(250, 6);
  });

  // ── Rev 6 C6: hay recorded as carried to the next stay counts as moved, not eaten ──
  it('T39 C3 with a carry: the 0.68 bale moved to the next stay is not eaten; only the 0.20 bale is', () => {
    const r = run({
      timeOut: '14:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 0.88), carry('k1', 0.68)],
      feedChecks: [chk('c1', D[4], '09:20')],
      feedCheckItems: [ci('c1', 'hayA', 0.68)],
    });
    expect(closeDay(r).kind).toBe('measured');
    expect(r.m.dmiPartial).toBe(false);
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(20, 6);
    // No surplus: the carried amount is not part of the close day's hay (no #579 pass-on).
    expect(closeDay(r).hayOver).toBe(0);
  });

  it('T40 C1 with a carry: taken from the span nearest the close, and spilling back to the earlier span without going below 0', () => {
    // 4 bales in; D3 noon check 0.5 left; closing count on D4 at 10:00 with 0 left (the 0.5 bale is the last span).
    const spec = {
      timeOut: '12:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 4)],
      feedChecks: [chk('c1', D[3], '12:00', false, 1), chk('c2', D[4], '10:00', true, 2)],
      feedCheckItems: [ci('c1', 'hayA', 0.5), ci('c2', 'hayA', 0)],
    };
    const none = run(spec);
    expect(none.alloc.storedFeedDmiKg).toBeCloseTo(400, 6);
    const moved = run({ ...spec, feedEntries: [...spec.feedEntries, carry('k1', 0.5, { time: '10:00' })] });
    expect(moved.alloc.storedFeedDmiKg).toBeCloseTo(350, 6); // 0.5 bale moved, not eaten
    expect(moved.alloc.byDate.get(D[0]).hay).toBeCloseTo(100, 6); // the earlier span keeps all its hay
    // More carried than the last span holds: the rest comes off the span before it, never below 0.
    const spill = run({ ...spec, feedEntries: [...spec.feedEntries, carry('k1', 0.8, { time: '10:00' })] });
    expect(spill.alloc.storedFeedDmiKg).toBeCloseTo(320, 6);
  });

  it('T41 the next stay keeps the carried amount as opening carryover, counted once', () => {
    const spans = f1HaySpans({
      eventId: 'N', openDate: D[4], openTime: '14:00',
      feedEntries: [carry('k1', 0.68)], feedChecks: [], feedCheckItems: [], batches: [], feedTypes: [hayA, hayB],
    });
    const open = [...spans.opening.values()];
    expect(open).toHaveLength(1);
    expect(open[0].dm).toBeCloseTo(68, 6);
  });

  it('T42 no carry recorded: C3 is unchanged (the 0.68 bale is eaten); a carry from another stay is not this stay\'s', () => {
    const spec = {
      timeOut: '14:00',
      feedChecks: [chk('c1', D[4], '09:20')],
      feedCheckItems: [ci('c1', 'hayA', 0.68)],
    };
    expect(run({ ...spec, feedEntries: [fe('f1', 'hayA', D[0], '00:00', 0.88)] }).alloc.storedFeedDmiKg).toBeCloseTo(88, 6);
    expect(run({ ...spec, feedEntries: [fe('f1', 'hayA', D[0], '00:00', 0.88), carry('k1', 0.68, { sourceEventId: 'OTHER' })] }).alloc.storedFeedDmiKg).toBeCloseTo(88, 6);
  });

  it('T43 a pool_removal / pool_carry pair is already netted: it is not subtracted a second time', () => {
    const r = run({
      timeOut: '14:00',
      feedEntries: [
        fe('f1', 'hayA', D[0], '00:00', 1),
        fe('rm', 'hayA', D[4], '14:00', 0.3, { kind: 'pool_removal', entryType: 'removal', transferId: 't1' }),
        carry('pc', 0.3, { kind: 'pool_carry', transferId: 't1' }),
      ],
      feedChecks: [chk('c1', D[4], '14:00', true)],
      feedCheckItems: [ci('c1', 'hayA', 0.2)],
    });
    // OI-0350 S3: at equal stamp (14:00), closing check c1 (0.2) precedes rm (0.3), so span eats 1 − 0.2 = 0.8 bale (80 kg) and carry is not subtracted.
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(80, 6);
  });

  // -- Rev 7 C6.6: an unmatched legacy carry is split across the old stay's pools of that feed type --
  const at = (row, loc) => ({ ...row, locationId: loc });
  const spanArgs = { eventId: 'S', openDate: D[0], openTime: '00:00', dateOut: D[4], closeTime: '12:00', batches: [], feedTypes: [hayA, hayB] };
  const poolEaten = (spans, loc) => spans.poolSpans.filter(sp => sp.key.includes(loc)).reduce((sum, sp) => sum + sp.dm, 0);

  it('T44 attribution (C6.1 step 1): the carry goes to the pool at its own location only', () => {
    const entries = [fe('f1', 'hayA', D[0], '00:00', 2), at(fe('f2', 'hayA', D[0], '00:00', 1), 'L9')];
    const r = run({ timeOut: '12:00', feedEntries: [...entries, carry('k1', 1, { locationId: 'L9' })] });
    expect(r.alloc.storedFeedDmiKg).toBeCloseTo(200, 6); // L9's bale moved; L1's two bales eaten
  });

  it('T44a unmatched carry split by final reading (C1): A 0.6 and B 0.2 left, 0.4 carried -> A 0.3, B 0.1', () => {
    const spans = f1HaySpans({
      ...spanArgs,
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 2), at(fe('f2', 'hayA', D[0], '00:00', 1), 'L9'), carry('k1', 0.4, { locationId: 'LX' })],
      feedChecks: [chk('c1', D[4], '10:00', true)],
      feedCheckItems: [ci('c1', 'hayA', 0.6), at(ci('c1', 'hayA', 0.2), 'L9')],
    });
    expect(spans.unattributedCarries).toHaveLength(0);
    expect(poolEaten(spans, 'L1')).toBeCloseTo(200 - 60 - 30, 6);
    expect(poolEaten(spans, 'L9')).toBeCloseTo(100 - 20 - 10, 6);
    // The next stay keeps the carried 0.4 bale as opening carryover, counted once.
    const next = f1HaySpans({ eventId: 'N', openDate: D[4], openTime: '14:00', feedEntries: [carry('k1', 0.4, { locationId: 'LX' })], feedChecks: [], feedCheckItems: [], batches: [], feedTypes: [hayA, hayB] });
    expect([...next.opening.values()].reduce((sum, o) => sum + o.dm, 0)).toBeCloseTo(40, 6);
  });

  it('T44a-order: the split does not depend on the order of the pools or of two unmatched carries', () => {
    const base = [fe('f1', 'hayA', D[0], '00:00', 2), at(fe('f2', 'hayA', D[0], '00:00', 1), 'L9')];
    const checks = { feedChecks: [chk('c1', D[4], '10:00', true)], feedCheckItems: [ci('c1', 'hayA', 0.6), at(ci('c1', 'hayA', 0.2), 'L9')] };
    const carries = [carry('k1', 0.3, { locationId: 'LX' }), carry('k2', 0.1, { locationId: 'LY' })];
    const one = f1HaySpans({ ...spanArgs, ...checks, feedEntries: [...base, ...carries] });
    const two = f1HaySpans({ ...spanArgs, ...checks, feedEntries: [...base.slice().reverse(), ...carries.slice().reverse()] });
    for (const spans of [one, two]) {
      expect(poolEaten(spans, 'L1')).toBeCloseTo(110, 6);
      expect(poolEaten(spans, 'L9')).toBeCloseTo(70, 6);
    }
  });

  it('T44a-clamp: a share bigger than a pool ate is clamped at 0 and not passed on to the other pool', () => {
    // A: 0.6 in, 0.6 left (ate 0). B: 1 in, 0.2 left (ate 0.8). Carry 0.4 -> A 0.3 (clamped: A ate 0), B 0.1.
    const spans = f1HaySpans({
      ...spanArgs,
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 0.6), at(fe('f2', 'hayA', D[0], '00:00', 1), 'L9'), carry('k1', 0.4, { locationId: 'LX' })],
      feedChecks: [chk('c1', D[4], '10:00', true)],
      feedCheckItems: [ci('c1', 'hayA', 0.6), at(ci('c1', 'hayA', 0.2), 'L9')],
    });
    expect(poolEaten(spans, 'L1')).toBe(0);
    expect(poolEaten(spans, 'L9')).toBeCloseTo(70, 6);
  });

  it('T44b zero fallback under C3: both final readings 0, split by eaten-before-carry 0.9 : 0.3', () => {
    const spans = f1HaySpans({
      ...spanArgs, closeTime: '14:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 0.9), at(fe('f2', 'hayA', D[0], '00:00', 0.3), 'L9'), carry('k1', 0.6, { locationId: 'LX' })],
      feedChecks: [], feedCheckItems: [],
    });
    expect(poolEaten(spans, 'L1')).toBeCloseTo(45, 6);
    expect(poolEaten(spans, 'L9')).toBeCloseTo(15, 6);
  });

  it('T44c nothing to split by: both pools delivered 0 and carried nothing in -> nothing subtracted, eaten 0', () => {
    const spans = f1HaySpans({
      ...spanArgs, closeTime: '14:00',
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 0), at(fe('f2', 'hayA', D[0], '00:00', 0), 'L9'), carry('k1', 0.6, { locationId: 'LX' })],
      feedChecks: [], feedCheckItems: [],
    });
    expect(spans.poolSpans.every(sp => sp.dm >= 0)).toBe(true);
    expect(spans.poolSpans.reduce((sum, sp) => sum + sp.dm, 0)).toBe(0);
    expect(spans.unattributedCarries).toHaveLength(1);
  });

  it('T45 open events ignore a carry (C6 is closed events only)', () => {
    const spec = {
      open: true,
      feedEntries: [fe('f1', 'hayA', D[0], '00:00', 3)],
      feedChecks: [chk('c1', D[1], '00:00')],
      feedCheckItems: [ci('c1', 'hayA', 2)],
    };
    const plain = run(spec);
    const withCarry = run({ ...spec, feedEntries: [...spec.feedEntries, carry('k1', 0.5)] });
    expect(withCarry.alloc.storedFeedDmiKg).toBeCloseTo(plain.alloc.storedFeedDmiKg, 9);
  });
});
