/** @file #533 Part B — MAP-2 (CALC §4.13): bale days + hay DM/ha per location, wrapping the hay helpers. */
import { describe, it, expect } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/window-helpers.js';
import { computeBaleGrazed, computeBaleGrazedAll } from '../../src/calcs/bale-grazed.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import {
  TODAY, DAY_KG, loc, event, pw, gw, bales, check, ctxOf, closedBaleEvent, overlapCtx,
} from '../fixtures/bale-grazed-533.js';

const L1 = loc('L1');
const run = (location, spec, opts) => computeBaleGrazed(location, ctxOf({ locations: [location], ...spec }), opts);

describe('MAP-2 baleDays', () => {
  it('counts every day of a single flagged window (close day excluded)', () => {
    const r = run(L1, closedBaleEvent());
    expect(r.eligible).toBe(true);
    expect(r.baleDays).toBe(10); // Oct 1 … Oct 10
  });

  it('two flagged windows on the same paddock the same day count that day once', () => {
    const spec = {
      events: [event('ev1', '2026-10-11'), event('ev2', '2026-10-16')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11'), pw('p2', 'ev2', 'L1', '2026-10-06', '2026-10-16')],
      groupWindows: [],
    };
    expect(run(L1, spec).baleDays).toBe(15); // Oct 1 … Oct 15, not 10 + 10
  });

  it('clips to the metric window and to today', () => {
    const spec = closedBaleEvent();
    const clipped = computeBaleGrazed(L1, ctxOf({ locations: [L1], ...spec, windowStart: '2026-10-04', windowEnd: '2026-10-06' }));
    expect(clipped.baleDays).toBe(3);
    const toToday = computeBaleGrazed(L1, ctxOf({ locations: [L1], ...spec, today: '2026-10-05' }));
    expect(toToday.baleDays).toBe(5); // Oct 1 … today
  });

  it('an open flagged window counts through today', () => {
    const spec = { events: [event('ev1')], paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-20')], groupWindows: [] };
    expect(run(L1, spec).baleDays).toBe(12 + 24); // Oct 20–31 + Nov 1–24 (TODAY)
    expect(TODAY).toBe('2026-11-24');
  });

  it('a window opened and closed the same day counts none', () => {
    const spec = { events: [event('ev1', '2026-10-05')], paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-05', '2026-10-05')], groupWindows: [] };
    const r = run(L1, spec);
    expect(r.baleDays).toBe(0);
    expect(r.hayDmKg).toBe(0); // eligible with no bale days: a known 0 ...
    expect(r.hayDmPerHa).toBeNull(); // ... and no per-area figure
  });

  it('a paddock never flagged is 0 (not unknown); unflagged windows do not count', () => {
    expect(run(L1, {}).baleDays).toBe(0);
    const spec = { events: [event('ev1', '2026-10-11')], paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11', { noPasture: false })], groupWindows: [] };
    expect(run(L1, spec).baleDays).toBe(0);
  });

  it('"0 when none" is for eligible locations only: ineligible with no windows is null, not 0', () => {
    expect(run(L1, {}).baleDays).toBe(0);
    for (const over of [{ landUse: 'crop' }, { landUse: 'confinement' }, { type: 'storage' }, { archived: true }]) {
      expect(run(loc('L1', over), {}).baleDays).toBeNull();
    }
  });

  it('only pasture / mixed-use / unset land use are eligible; archived is skipped unless asked', () => {
    const spec = { events: [event('ev1', '2026-10-11')], paddockWindows: [pw('p1', 'ev1', 'LX', '2026-10-01', '2026-10-11')], groupWindows: [] };
    const days = (over, opts) => run(loc('LX', over), spec, opts);
    expect(days({ landUse: 'mixed_use' }).baleDays).toBe(10);
    expect(days({ landUse: undefined }).baleDays).toBe(10);
    for (const over of [{ landUse: 'crop' }, { landUse: 'confinement' }, { type: 'confinement' }, { type: 'storage' }, { archived: true }]) {
      const r = days(over);
      expect(r).toMatchObject({ eligible: false, baleDays: null, hayDays: 0, hayLeftOutDays: 0, hayDmKg: null, hayDmPerHa: null });
    }
    expect(days({ archived: true }, { includeArchived: true }).baleDays).toBe(10);
  });
});

describe('MAP-2 hay DM', () => {
  it('measured bale-grazing: DM eaten per hectare via the wrapped hay helpers', () => {
    const r = run(L1, closedBaleEvent());
    expect(r).toMatchObject({ baleDays: 10, hayDays: 10, hayLeftOutDays: 0, areaHectares: 4, feedCheckNeeded: false });
    // #541 sweep-line leaves ~1e-9 kg of float noise; the eaten total is 425 kg DM.
    expect(r.hayDmKg).toBeCloseTo(425, 6);
    expect(r.hayDmPerHa).toBeCloseTo(106.25, 6);
    expect(DAY_KG).toBeGreaterThan(0);
  });

  it('splits an event hay total across two flagged paddocks by effective-area share', () => {
    const L2 = loc('L2', { areaHectares: 12 });
    const spec = {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11'), pw('p2', 'ev1', 'L2', '2026-10-01', '2026-10-11')],
      groupWindows: [gw('g1w', 'ev1', '2026-10-01', '2026-10-11')],
      feedEntries: [bales('ev1', 'L1', '2026-10-01')],
      checks: [check('ev1', 'L1', '2026-10-11', 1, { close: true })],
    };
    const ctx = ctxOf({ locations: [L1, L2], ...spec });
    const all = computeBaleGrazedAll([L1, L2], ctx);
    const a = all.byLocation.get('L1');
    const b = all.byLocation.get('L2');
    expect(a.hayDmKg).toBeCloseTo(106.25, 6); // 4 / 16 of 425
    expect(b.hayDmKg).toBeCloseTo(318.75, 6); // 12 / 16 of 425
    expect(a.hayDmKg + b.hayDmKg).toBeCloseTo(425, 6);
    expect(a.hayDmPerHa).toBeCloseTo(b.hayDmPerHa, 6);
  });

  it('a measured "none eaten" is a known 0 and still counts as a hay day', () => {
    const base = closedBaleEvent({ left: 2 }); // both bales still there at close
    const r = run(L1, base);
    expect(r.hayDays).toBe(10);
    expect(r.hayLeftOutDays).toBe(0);
    expect(r.hayDmKg).toBe(0);
    expect(r.hayDmPerHa).toBe(0);
  });

  it('an unknown span (no bale weight / DM) is left out, never counted as 0', () => {
    const base = closedBaleEvent();
    base.feedEntries = [bales('ev1', 'L1', '2026-10-01', 2, { weightPerUnitKgSnapshot: null, dmPctSnapshot: null })];
    const r = run(L1, base);
    expect(r.baleDays).toBe(10);
    expect(r.hayDays).toBe(0);
    expect(r.hayLeftOutDays).toBe(10);
    expect(r.hayDmKg).toBeNull(); // baleDays > 0, hayDays 0: unknown ("—"), not 0
    expect(r.hayDmPerHa).toBeNull();
  });

  it('a mixed day (flagged paddock beside a grazing paddock) is left out of hay', () => {
    const L3 = loc('L3');
    const base = closedBaleEvent();
    base.paddockWindows = [...base.paddockWindows, pw('p3', 'ev1', 'L3', '2026-10-01', '2026-10-11', { noPasture: false })];
    const r = computeBaleGrazed(L1, ctxOf({ locations: [L1, L3], ...base }));
    expect(r.baleDays).toBe(10);
    expect(r.hayDays).toBe(0);
    expect(r.hayLeftOutDays).toBe(10);
    expect(r.hayDmKg).toBeNull();
    expect(r.hayDmPerHa).toBeNull();
  });

  it('no area on the location: hay DM is reported but DM/ha is null', () => {
    const r = run(loc('L1', { areaHectares: null }), closedBaleEvent());
    expect(r.hayDmKg).toBeCloseTo(425, 6);
    expect(r.hayDmPerHa).toBeNull();
  });

  it('an open event with bales out and no feed check raises feedCheckNeeded', () => {
    const spec = {
      events: [event('ev1')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-20')],
      groupWindows: [gw('g1w', 'ev1', '2026-10-20')],
      feedEntries: [bales('ev1', 'L1', '2026-10-20')],
    };
    const r = run(L1, spec);
    expect(r.feedCheckNeeded).toBe(true);
    expect(r.hayDays).toBe(0);
    expect(r.hayLeftOutDays).toBeGreaterThan(0);
  });
});

describe('MAP-2 overlapping flagged events (Design, Dec 1: each day in one set, unknown wins)', () => {
  const L1o = loc('L1');
  const runOverlap = (opts) => computeBaleGrazed(L1o, overlapCtx(opts));

  it('all known: both events\' hay is added; a shared day counts once and in hayDays only', () => {
    const r = runOverlap();
    expect(r.baleDays).toBe(15); // Oct 1 … Oct 15, distinct days
    expect(r.hayDays).toBe(15);
    expect(r.hayLeftOutDays).toBe(0);
    expect(r.baleDays).toBe(r.hayDays + r.hayLeftOutDays);
    expect(r.hayDmKg).toBeCloseTo(850, 6); // 425 + 425
    expect(r.hayDmPerHa).toBeCloseTo(212.5, 6);
  });

  it('mixed known / unknown: unknown wins on the shared days and none of that day\'s hay (even the known part) is added', () => {
    const r = runOverlap({ unknown: true });
    expect(r.baleDays).toBe(15);
    // Oct 1–5: ev1 alone (known). Oct 6–10: ev1 known + ev2 unknown → left out. Oct 11–15: ev2 unknown → left out.
    expect(r.hayDays).toBe(5);
    expect(r.hayLeftOutDays).toBe(10);
    expect(r.baleDays).toBe(r.hayDays + r.hayLeftOutDays);
    // #541: ev1's 425 kg is spread from the first delivery (Oct 1 08:00) to the
    // untimed close (Oct 11 00:00) — 9⅔ demand-days — so Oct 1–5 is 14/29 of the
    // total, not 5/10. Oct 6–10 is still left out (unknown wins).
    // Brief §3.6 E, card t2166s8658: the untimed close is noon (Oct 11 12:00),
    // so Oct 1–5 is 9/19 of ev1's demand-day span.
    expect(r.hayDmKg).toBeCloseTo(425 * 9 / 19, 6);
    expect(r.hayDmPerHa).toBeCloseTo((425 * 9 / 19) / 4, 6);
  });
});

describe('MAP-2 wiring', () => {
  it('registers as MAP-2 in the map category', () => {
    const f = getCalcByName('MAP-2');
    expect(f).toBeTruthy();
    expect(f.category).toBe('map');
  });

  it('computeLocationMetrics.baleDays is null for ineligible locations and 0 (not null) for an eligible one with none', () => {
    const ctx = ctxOf({ locations: [L1] });
    expect(computeLocationMetrics(L1, ctx).baleDays).toBe(0);
    for (const over of [{ landUse: 'crop' }, { landUse: 'confinement' }, { type: 'storage' }, { archived: true }]) {
      expect(computeLocationMetrics(loc('L1', over), ctx).baleDays).toBeNull();
    }
  });

  it('computeLocationMetrics gains baleDays and every pre-existing field is unchanged', () => {
    // Pinned from the unmodified location-metrics.js (origin/main 0da73cb, with #526's countedDays) on the same fixture.
    const L2 = loc('L2');
    const a = closedBaleEvent();
    const spec = {
      locations: [L1, L2],
      events: [...a.events, event('ev2', '2026-10-06')],
      paddockWindows: [...a.paddockWindows, pw('p-ev2', 'ev2', 'L2', '2026-10-01', '2026-10-06', { noPasture: false })],
      groupWindows: [...a.groupWindows, gw('gw-ev2', 'ev2', '2026-10-01', '2026-10-06')],
      feedEntries: a.feedEntries,
      checks: a.checks,
    };
    const ctx = ctxOf(spec);
    const m1 = computeLocationMetrics(L1, ctx);
    const m2 = computeLocationMetrics(L2, ctx);
    expect(m1.baleDays).toBe(10);
    expect(m2.baleDays).toBe(0);
    delete m1.baleDays;
    delete m2.baleDays;
    // #569: L1 is all-flagged and known, so stored equals the measured hay (~425 kg DM).
    // MAP-1 countedDays stays 0 (grazing days only). L2 (grazing, no hay) is unchanged.
    expect(m1.storedFeedDmiKg).toBeCloseTo(425, 6);
    expect(m1.eventStoredFeedDmiKg).toBeCloseTo(425, 6);
    const stored1 = m1.storedFeedDmiKg;
    const eventStored1 = m1.eventStoredFeedDmiKg;
    delete m1.storedFeedDmiKg;
    delete m1.eventStoredFeedDmiKg;
    expect(m1).toEqual({
      // Brief §3.6 E, card t2166s8658: untimed close day now half a day; §13.11: the closing count measures it.
      locationId: 'L1', locationName: 'L1', areaHectares: 4, hasArea: true, dmiKg: 0, dmiKnown: true, dmiPartial: false,
      dmiHayUnknown: false, dmiWeightUnknown: false, dmiFeedCheckNeeded: false,
      // OI-0343 D1: all-flagged (stored feed only) → s = 1, 0 forage AUDs, known even with the close day's hay unknown (was 100).
      auds: 0, audsKnown: true, audsPartial: false, audsExcludedAuDays: 0, audsHayNotCounted: false, audsFeedCheckNeeded: false,
      nKg: 12.952200000000001, pKg: 2.7097600000000006, kKg: 10.418959999999998, npkKnown: true, npkPartial: false,
      residualNpkSkippedNoPct: 0, residualNpkSkippedNoWeightDm: 0, residualNpkDefaultKinds: [],
      trampleNKg: 0, tramplePKg: 0, trampleKKg: 0,
      trampleNpkSkippedNoPreGraze: 0, trampleNpkSkippedNoForageDensity: 0, trampleNpkSkippedNoArea: 0, trampleNpkDefaultKinds: [], avgScore: null, scoreKnown: false,
      eventHayOverNeedKg: 0, stripPastureDmiKg: 0, stripDmiPartial: false,
      dmiBasisNote: null, eventCount: 1, countedDays: 0, dmiPerHa: 0, audsPerHa: 0, pastureAuds: 0, pastureAudsPerHa: 0, nPerHa: 3.2380500000000003, pPerHa: 0.6774400000000002,
      kPerHa: 2.6047399999999996,
    });
    expect(stored1).toBeCloseTo(eventStored1, 9);
    expect(m2).toEqual({
      // Brief §3.6 E, card t2166s8658: untimed close day counted (half) → countedDays 6.
      locationId: 'L2', locationName: 'L2', areaHectares: 4, hasArea: true, dmiKg: 567, dmiKnown: true, dmiPartial: false,
      dmiHayUnknown: false, dmiWeightUnknown: false, dmiFeedCheckNeeded: false, auds: 50, audsKnown: true,
      // OI-0343: no hay on L2, so its AUDs are unchanged; the new fields are added.
      audsPartial: false, audsExcludedAuDays: 0, audsHayNotCounted: false, audsFeedCheckNeeded: false,
      nKg: 3.2885999999999997, pKg: 0.92988, kKg: 3.08448, npkKnown: true, npkPartial: false,
      residualNpkSkippedNoPct: 0, residualNpkSkippedNoWeightDm: 0, residualNpkDefaultKinds: [],
      trampleNKg: 0, tramplePKg: 0, trampleKKg: 0,
      trampleNpkSkippedNoPreGraze: 0, trampleNpkSkippedNoForageDensity: 0, trampleNpkSkippedNoArea: 0, trampleNpkDefaultKinds: [], avgScore: null, scoreKnown: false,
      storedFeedDmiKg: 0, eventStoredFeedDmiKg: 0, eventHayOverNeedKg: 0, stripPastureDmiKg: 567, stripDmiPartial: false,
      dmiBasisNote: null, eventCount: 1, countedDays: 6, dmiPerHa: 141.75, audsPerHa: 12.5, pastureAuds: 50, pastureAudsPerHa: 12.5, nPerHa: 0.8221499999999999, pPerHa: 0.23247,
      kPerHa: 0.77112,
    });
  });
});
