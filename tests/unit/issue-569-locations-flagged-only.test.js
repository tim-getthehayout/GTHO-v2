/** @file #569 — Locations counts hay on 100%-stored (flagged-only) paddocks.
 * Span-fallback + flagged-only-day share (MAP-2 stripShareForLocation). Pasture 0.
 * Unknown-hay flagged day adds nothing and marks partial. Mixed days stay Mx-a.
 * One shared event-wide allocation (eventAllocationForMetrics → eventDmiAllocation).
 * Brief: session_briefs/LOCATIONS_FLAGGED_ONLY_453_2026-12-02.md. Synthetic ids only.
 */
process.env.TZ = 'America/New_York';
import { describe, it, expect, afterEach } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/window-helpers.js';
import { computeBaleGrazed } from '../../src/calcs/bale-grazed.js';
import {
  eventDmiAllocation, NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK, NO_PASTURE_ONLY_DAY_HAY_ALWAYS,
} from '../../src/calcs/f1-close-allocation.js';
import { inMetricsPass, _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import {
  computeLocationMetrics,
  eventAllocationForMetrics,
  aggregatePeriodTotals,
  buildLocationMetricRows,
} from '../../src/features/events/rotation-calendar/location-metrics.js';
import {
  loc, event, pw, gw, bales, check, ctxOf, closedBaleEvent, DAY_KG,
} from '../fixtures/bale-grazed-533.js';
import { stripShareForLocation } from '../../src/calcs/primitives/area-share.js';

const L1 = loc('L1');
const L2 = loc('L2', { areaHectares: 12 });
const HAY_DM = 425; // 2 bales out, 1 left × 500 kg × 85% DM

afterEach(() => { _resetMetricsMemo(); });

function locCtx(spec, locations = [L1]) {
  return ctxOf({ locations, ...spec });
}

describe('#569 Locations flagged-only known hay', () => {
  it('all-flagged event with known hay: Locations stored equals the hay, pasture 0, not partial', () => {
    const ctx = locCtx(closedBaleEvent());
    const m = computeLocationMetrics(L1, ctx);
    expect(m.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
    expect(m.dmiKg).toBe(0);
    expect(m.stripPastureDmiKg).toBe(0);
    expect(m.dmiKnown).toBe(true);
    // Brief §3.6 E, card t2166s8658: the untimed close day now has a half-day
    // need, and its hay is unknown (close reading at 00:00), so it is partial.
    expect(m.dmiPartial).toBe(true);
    expect(m.dmiHayUnknown).toBe(true);
    // Need stays the herd's computed need: hay shortfall is not turned into pasture.
    expect(DAY_KG * 10).toBeGreaterThan(HAY_DM);
  });

  it('invariant: all-flagged known paddock Locations storedFeedDmiKg equals MAP-2 hayDmKg', () => {
    const ctx = locCtx(closedBaleEvent());
    const locations = computeLocationMetrics(L1, ctx);
    const map2 = computeBaleGrazed(L1, ctx);
    expect(map2.hayDmKg).toBeCloseTo(HAY_DM, 6);
    expect(locations.storedFeedDmiKg).toBeCloseTo(map2.hayDmKg, 9);
  });

  it('two flagged paddocks on the same event split stored hay by effective-area share', () => {
    const spec = {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [
        pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11'),
        pw('p2', 'ev1', 'L2', '2026-10-01', '2026-10-11'),
      ],
      groupWindows: [gw('g1w', 'ev1', '2026-10-01', '2026-10-11')],
      feedEntries: [bales('ev1', 'L1', '2026-10-01')],
      checks: [check('ev1', 'L1', '2026-10-11', 1, { close: true })],
    };
    const locationsById = new Map([['L1', L1], ['L2', L2]]);
    const open = spec.paddockWindows;
    const share1 = stripShareForLocation(open, 'L1', locationsById);
    const share2 = stripShareForLocation(open, 'L2', locationsById);
    expect(share1).toBeCloseTo(4 / 16, 9);
    expect(share2).toBeCloseTo(12 / 16, 9);

    const ctx = locCtx(spec, [L1, L2]);
    const a = computeLocationMetrics(L1, ctx);
    const b = computeLocationMetrics(L2, ctx);
    expect(a.storedFeedDmiKg).toBeCloseTo(HAY_DM * share1, 6);
    expect(b.storedFeedDmiKg).toBeCloseTo(HAY_DM * share2, 6);
    expect(a.storedFeedDmiKg + b.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
    expect(a.dmiKg).toBe(0);
    expect(b.dmiKg).toBe(0);
    const mapA = computeBaleGrazed(L1, ctx);
    const mapB = computeBaleGrazed(L2, ctx);
    expect(a.storedFeedDmiKg).toBeCloseTo(mapA.hayDmKg, 9);
    expect(b.storedFeedDmiKg).toBeCloseTo(mapB.hayDmKg, 9);
  });
});

describe('#569 unknown-hay flagged day', () => {
  it('adds nothing to stored or to strip pasture and marks the result partial', () => {
    const base = closedBaleEvent();
    base.feedEntries = [bales('ev1', 'L1', '2026-10-01', 2, { weightPerUnitKgSnapshot: null, dmPctSnapshot: null })];
    const ctx = locCtx(base);
    const m = computeLocationMetrics(L1, ctx);
    expect(m.storedFeedDmiKg).toBe(0);
    expect(m.stripPastureDmiKg).toBe(0);
    // Must not add the full need as strip pasture (the pre-#569 unknown branch).
    expect(m.stripPastureDmiKg).not.toBeCloseTo(DAY_KG * 10, 3);
    expect(m.dmiKg).toBeNull();
    expect(m.dmiHayUnknown).toBe(true);
    expect(m.dmiKnown).toBe(false);
  });
});

describe('#569 mixed events stay Mx-a', () => {
  it('hay stays with the grazing windows; the flagged paddock gets stored 0 and pasture 0', () => {
    const locG = loc('locG');
    const locN = loc('locN');
    const spec = {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [
        pw('pwG', 'ev1', 'locG', '2026-10-01', '2026-10-11', { noPasture: false }),
        pw('pwN', 'ev1', 'locN', '2026-10-01', '2026-10-11', { noPasture: true }),
      ],
      groupWindows: [gw('gw1', 'ev1', '2026-10-01', '2026-10-11')],
      feedEntries: [bales('ev1', 'locG', '2026-10-01')],
      checks: [check('ev1', 'locG', '2026-10-11', 1, { close: true })],
    };
    const ctx = locCtx(spec, [locG, locN]);
    const graze = computeLocationMetrics(locG, ctx);
    const flagged = computeLocationMetrics(locN, ctx);
    expect(graze.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
    expect(graze.dmiKg).not.toBeNull();
    expect(flagged.storedFeedDmiKg).toBe(0);
    expect(flagged.dmiKg).toBe(0);
    expect(flagged.stripPastureDmiKg).toBe(0);
    expect(flagged.dmiKnown).toBe(true);
    expect(flagged.dmiPartial).toBe(false);
  });
});

describe('#569 period totals strip', () => {
  it('sums the new stored figures across flagged paddocks', () => {
    const spec = {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [
        pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11'),
        pw('p2', 'ev1', 'L2', '2026-10-01', '2026-10-11'),
      ],
      groupWindows: [gw('g1w', 'ev1', '2026-10-01', '2026-10-11')],
      feedEntries: [bales('ev1', 'L1', '2026-10-01')],
      checks: [check('ev1', 'L1', '2026-10-11', 1, { close: true })],
    };
    const ctx = locCtx(spec, [L1, L2]);
    const rows = buildLocationMetricRows([L1, L2], ctx);
    const tot = aggregatePeriodTotals(rows);
    expect(rows[0].storedFeedDmiKg + rows[1].storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
    expect(tot.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
    expect(tot.pastureDmiKg).toBe(0);
  });
});

describe('#569 one shared allocation', () => {
  it('Locations and MAP-2 share one eventAllocationForMetrics result in a pass', () => {
    const ctx = locCtx(closedBaleEvent());
    inMetricsPass(() => {
      const ev = ctx.events[0];
      const first = eventAllocationForMetrics(ev, ctx);
      const map2 = computeBaleGrazed(L1, ctx);
      const second = eventAllocationForMetrics(ev, ctx);
      expect(second).toBe(first);
      expect(first.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
      expect(map2.hayDmKg).toBeCloseTo(first.storedFeedDmiKg, 9);
      const locM = computeLocationMetrics(L1, ctx);
      expect(locM.storedFeedDmiKg).toBeCloseTo(first.storedFeedDmiKg, 9);
    });
  });

  it('eventDmiAllocation memo key includes noPastureOnlyDayHay', () => {
    const ctx = locCtx(closedBaleEvent());
    const ev = ctx.events[0];
    const locs = new Map([['L1', L1]]);
    const demandByDate = new Map();
    for (let d = 1; d <= 10; d += 1) {
      demandByDate.set(`2026-10-${String(d).padStart(2, '0')}`, DAY_KG);
    }
    const base = {
      hayArgs: {
        eventId: ev.id,
        openDate: '2026-10-01',
        openTime: null,
        feedEntries: ctx.feedEntries,
        feedChecks: ctx.feedChecks,
        feedCheckItems: ctx.feedCheckItems,
        batches: ctx.batches,
        feedTypes: ctx.feedTypes,
      },
      dateOut: '2026-10-11',
      closeTime: null,
      through: null,
      demandByDate,
      paddockWindows: ctx.paddockWindows,
      locationsById: locs,
    };
    inMetricsPass(() => {
      const unset = eventDmiAllocation(base);
      const fallback = eventDmiAllocation({ ...base, noPastureOnlyDayHay: NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK });
      const always = eventDmiAllocation({ ...base, noPastureOnlyDayHay: NO_PASTURE_ONLY_DAY_HAY_ALWAYS });
      const fallbackAgain = eventDmiAllocation({ ...base, noPastureOnlyDayHay: NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK });
      expect(fallback).not.toBe(unset);
      expect(fallback).toBe(fallbackAgain);
      // The option is part of the memo key, so 'always' is a distinct entry
      // even when (all-flagged) it lands the same hay as span-fallback.
      expect(always).not.toBe(fallback);
      expect(always.storedFeedDmiKg).toBeCloseTo(fallback.storedFeedDmiKg, 9);
      // Unset (Mx-a default) leaves hay off no_pasture-only days; span-fallback assigns it.
      expect(unset.storedFeedDmiKg).toBe(0);
      expect(fallback.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
      const mid = fallback.byDate.get('2026-10-05');
      expect(mid.hay).toBeGreaterThan(0);
      expect(mid.pasture).toBe(0);
      expect(unset.byDate.get('2026-10-05').hay).toBe(0);
    });
  });
});

describe('#569 Ch1 untimed close day', () => {
  it('an untimed close day counts to DEFAULT_UNTIMED_TIME (noon, half day; brief §3.6 E, card t2166s8658, replacing #541 Ch1 0 h); a timed close counts to the close time', () => {
    const untimedCtx = locCtx(closedBaleEvent());
    const untimedAlloc = eventAllocationForMetrics(untimedCtx.events[0], untimedCtx);
    const untimedClose = untimedAlloc.byDate.get('2026-10-11');
    expect(untimedClose.frac).toBe(0.5);
    // Part B (ruling 2): demand is already the noon-cut day amount, so need = demand (no second 0.5).
    expect(untimedClose.need).toBeCloseTo(untimedClose.demand, 6);
    expect(untimedClose.hay).toBe(0);
    const untimed = computeLocationMetrics(L1, untimedCtx);
    expect(untimed.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
    expect(untimed.dmiKg).toBe(0);
    // MAP-1 countedDays stays grazing-only, so an all-flagged paddock remains 0.
    expect(untimed.countedDays).toBe(0);

    const timedSpec = closedBaleEvent();
    timedSpec.events = [{ ...timedSpec.events[0], timeOut: '12:00' }];
    timedSpec.checks = [check('ev1', 'L1', '2026-10-11', 1, { close: true })];
    timedSpec.checks[0].feedChecks[0].time = '12:00';
    const timedCtx = locCtx(timedSpec);
    const timedAlloc = eventAllocationForMetrics(timedCtx.events[0], timedCtx);
    const timedClose = timedAlloc.byDate.get('2026-10-11');
    expect(timedClose.frac).toBeCloseTo(0.5, 9);
    expect(timedClose.need).toBeGreaterThan(0);
    expect(timedClose.hay).toBeGreaterThan(0);
    expect(timedClose.pasture).toBe(0);
    const timed = computeLocationMetrics(L1, timedCtx);
    expect(timed.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
    expect(timed.dmiKg).toBe(0);
    expect(timed.countedDays).toBe(0);
  });
});
