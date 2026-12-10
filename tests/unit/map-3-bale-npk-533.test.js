/** @file #533 Part D MAP-3 — bale-grazing NPK (CALC §4.13). Fixtures are synthetic. */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import '../../src/calcs/core.js';
import { computeBaleNpk, computeBaleNpkAll } from '../../src/calcs/bale-npk.js';
import { computeBaleGrazed } from '../../src/calcs/bale-grazed.js';
import { computeMapHeat } from '../../src/calcs/map-heat.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import {
  TODAY, WINDOW, loc, event, pw, gw, check, ctxOf, closedBaleEvent,
} from '../fixtures/bale-grazed-533.js';

const L1 = loc('L1');
beforeAll(() => setLocale('en', enLocale));

function run(location, spec, opts = {}) {
  return computeBaleNpk(location, ctxOf({ locations: [location, ...(spec.locations || [])].filter((l, i, a) => a.findIndex(x => x.id === l.id) === i), ...spec }), opts);
}

function allFlaggedNoClose() {
  const base = closedBaleEvent();
  base.checks = [];
  return base;
}

describe('MAP-3 eligibility and baleDays 0', () => {
  it('ineligible locations are eligible:false with every field null', () => {
    for (const over of [
      { landUse: 'crop' }, { landUse: 'confinement' }, { landUse: 'storage' }, { archived: true },
    ]) {
      const r = run(loc('X', over), closedBaleEvent());
      expect(r.eligible).toBe(false);
      expect(r.baleDays).toBeNull();
      expect(r.nKg).toBeNull();
      expect(r.pKg).toBeNull();
      expect(r.kKg).toBeNull();
      expect(r.nPerHa).toBeNull();
    }
  });

  it('baleDays 0 gives 0 totals, null per-area, not partial', () => {
    const r = run(L1, {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11', { noPasture: false })],
      groupWindows: [gw('g1w', 'ev1', '2026-10-01', '2026-10-11')],
    });
    expect(r.eligible).toBe(true);
    expect(r.baleDays).toBe(0);
    expect(r.nKg).toBe(0);
    expect(r.pKg).toBe(0);
    expect(r.kKg).toBe(0);
    expect(r.nPerHa).toBeNull();
    expect(r.pPerHa).toBeNull();
    expect(r.kPerHa).toBeNull();
    expect(r.npkPartial).toBe(false);
  });

  it('no area: totals known, per-area null', () => {
    const r = run(loc('L1', { areaHectares: null }), allFlaggedNoClose());
    expect(r.baleDays).toBe(10);
    expect(r.nKg).toBeGreaterThan(0);
    expect(r.nPerHa).toBeNull();
  });
});

describe('MAP-3 invariants', () => {
  it('invariant 1: all open days flagged, no close readings — equals Locations N / P / K', () => {
    const spec = allFlaggedNoClose();
    const ctx = ctxOf({ locations: [L1], ...spec });
    const m = computeLocationMetrics(L1, ctx);
    const r = computeBaleNpk(L1, ctx);
    expect(r.baleDays).toBe(10);
    expect(r.nKg).toBeCloseTo(m.nKg, 9);
    expect(r.pKg).toBeCloseTo(m.pKg, 9);
    expect(r.kKg).toBeCloseTo(m.kKg, 9);
    expect(r.nPerHa).toBeCloseTo(m.nPerHa, 9);
    expect(r.npkPartial).toBe(false);
  });

  it('invariant 1 still holds when the close reading is present (residual included both sides)', () => {
    const spec = closedBaleEvent();
    const ctx = ctxOf({ locations: [L1], ...spec });
    const m = computeLocationMetrics(L1, ctx);
    const r = computeBaleNpk(L1, ctx);
    expect(r.nKg).toBeCloseTo(m.nKg, 9);
    expect(r.pKg).toBeCloseTo(m.pKg, 9);
    expect(r.kKg).toBeCloseTo(m.kKg, 9);
  });

  it('invariant 2: mixed flagged and unflagged days — manure is a subset of Locations', () => {
    const a = allFlaggedNoClose();
    const spec = {
      locations: [L1],
      events: [...a.events, event('ev2', '2026-10-21')],
      paddockWindows: [
        ...a.paddockWindows,
        pw('p-ev2', 'ev2', 'L1', '2026-10-12', '2026-10-21', { noPasture: false }),
      ],
      groupWindows: [...a.groupWindows, gw('gw-ev2', 'ev2', '2026-10-12', '2026-10-21')],
    };
    const ctx = ctxOf(spec);
    const m = computeLocationMetrics(L1, ctx);
    const r = computeBaleNpk(L1, ctx);
    expect(r.baleDays).toBe(10);
    expect(r.nKg).toBeLessThan(m.nKg);
    expect(r.pKg).toBeLessThan(m.pKg);
    expect(r.kKg).toBeLessThan(m.kKg);
    expect(r.nKg).toBeGreaterThan(0);
  });

  it('invariant 3: eventId results sum to the unfiltered result; an unflagged event adds nothing', () => {
    const ev1 = allFlaggedNoClose();
    const spec = {
      events: [...ev1.events, event('ev2', '2026-10-21'), event('ev3', '2026-10-26')],
      paddockWindows: [
        ...ev1.paddockWindows,
        pw('p2', 'ev2', 'L1', '2026-10-12', '2026-10-21'),
        pw('p3', 'ev3', 'L1', '2026-10-21', '2026-10-26', { noPasture: false }),
      ],
      groupWindows: [
        ...ev1.groupWindows,
        gw('g2', 'ev2', '2026-10-12', '2026-10-21'),
        gw('g3', 'ev3', '2026-10-21', '2026-10-26'),
      ],
    };
    const ctx = ctxOf({ locations: [L1], ...spec });
    const all = computeBaleNpk(L1, ctx);
    const a = computeBaleNpk(L1, ctx, { eventId: 'ev1' });
    const b = computeBaleNpk(L1, ctx, { eventId: 'ev2' });
    const c = computeBaleNpk(L1, ctx, { eventId: 'ev3' });
    expect(c.baleDays).toBe(0);
    expect(c.nKg).toBe(0);
    expect(a.baleDays + b.baleDays).toBe(all.baleDays);
    expect(a.nKg + b.nKg).toBeCloseTo(all.nKg, 9);
    expect(a.pKg + b.pKg).toBeCloseTo(all.pKg, 9);
    expect(a.kKg + b.kKg).toBeCloseTo(all.kKg, 9);
  });
});

describe('MAP-3 mixed days, rates, fractions, Zp', () => {
  it('a mixed day (flagged beside grazing of the same event) counts by area share for NPK, and MAP-2 still leaves the hay out', () => {
    const L2 = loc('L2', { areaHectares: 4 });
    const spec = {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [
        pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11'),
        pw('p2', 'ev1', 'L2', '2026-10-01', '2026-10-11', { noPasture: false }),
      ],
      groupWindows: [gw('g1w', 'ev1', '2026-10-01', '2026-10-11')],
    };
    const ctx = ctxOf({ locations: [L1, L2], ...spec });
    const r = computeBaleNpk(L1, ctx);
    const full = computeBaleNpk(L1, ctxOf({
      locations: [L1],
      events: spec.events,
      paddockWindows: [spec.paddockWindows[0]],
      groupWindows: spec.groupWindows,
    }));
    expect(r.baleDays).toBe(10);
    expect(r.nKg).toBeCloseTo(full.nKg / 2, 9); // 4 / 8 of the event
    const hay = computeBaleGrazed(L1, ctx);
    expect(hay.hayLeftOutDays).toBe(10);
    expect(hay.hayDays).toBe(0);
  });

  it('open and close days use the TIM-3 presence fraction (not a full day)', () => {
    const spec = {
      events: [event('ev1', '2026-10-03')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-03')],
      groupWindows: [{
        id: 'g1w', eventId: 'ev1', groupId: 'g1', animalClassId: 'ac1',
        dateJoined: '2026-10-01', timeJoined: '12:00',
        dateLeft: '2026-10-03', timeLeft: '12:00',
        headCount: 10, avgWeightKg: 453.6,
      }],
    };
    const full = run(L1, {
      events: [event('ev1', '2026-10-04')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-04')],
      groupWindows: [gw('g1w', 'ev1', '2026-10-01', '2026-10-04')],
    });
    const r = run(L1, spec);
    // 2 bale days (open exclusive close): Oct 1 (half) + Oct 2 (full) = 1.5 vs 3 full days
    expect(r.baleDays).toBe(2);
    expect(r.nKg).toBeGreaterThan(0);
    expect(r.nKg).toBeLessThan(full.nKg);
  });

  it('Zp: one known and one unknown-weight group is the known sum and npkPartial', () => {
    const known = gw('g1w', 'ev1', '2026-10-01', '2026-10-11');
    const unknown = {
      ...gw('g2w', 'ev1', '2026-10-01', '2026-10-11'),
      groupId: 'g2', animalClassId: 'ac1', headCount: 5, avgWeightKg: null,
    };
    const membershipsUnknown = Array.from({ length: 5 }, (_, i) => ({
      id: `mu${i}`, animalId: `u${i}`, groupId: 'g2', dateJoined: '2026-01-01', dateLeft: null,
    }));
    const animalsUnknown = Array.from({ length: 5 }, (_, i) => ({ id: `u${i}`, classId: 'ac1', archived: false, status: 'active' }));
    const base = allFlaggedNoClose();
    const ctx = ctxOf({
      locations: [L1],
      events: base.events,
      paddockWindows: base.paddockWindows,
      groupWindows: [known, unknown],
    });
    ctx.memberships = [...ctx.memberships, ...membershipsUnknown];
    ctx.animals = [...ctx.animals, ...animalsUnknown];
    // no weight records for u*
    const onlyKnown = computeBaleNpk(L1, ctxOf({ locations: [L1], ...allFlaggedNoClose() }));
    const r = computeBaleNpk(L1, ctx);
    expect(r.npkPartial).toBe(true);
    expect(r.nKg).toBeCloseTo(onlyKnown.nKg, 9);
  });

  it('Zp: none known and one unknown gives null; no group present gives 0', () => {
    const unknown = { ...gw('g1w', 'ev1', '2026-10-01', '2026-10-11'), avgWeightKg: null };
    const ctxUnknown = ctxOf({
      locations: [L1],
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11')],
      groupWindows: [unknown],
    });
    ctxUnknown.animalWeightRecords = [];
    const r = computeBaleNpk(L1, ctxUnknown);
    expect(r.nKg).toBeNull();
    expect(r.pKg).toBeNull();
    expect(r.kKg).toBeNull();
    expect(r.npkPartial).toBe(false);
    expect(r.nPerHa).toBeNull();

    const none = run(L1, {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11')],
      groupWindows: [],
    });
    expect(none.nKg).toBe(0);
    expect(none.pKg).toBe(0);
    expect(none.kKg).toBe(0);
    expect(none.npkPartial).toBe(false);
  });
});

describe('MAP-3 leftover hay (R1) and hay DM is not a source', () => {
  it('a close reading on a flagged paddock adds residual NPK', () => {
    const noClose = run(L1, allFlaggedNoClose());
    const withClose = run(L1, closedBaleEvent());
    expect(withClose.nKg).toBeGreaterThan(noClose.nKg);
    expect(withClose.residualNpkSkippedNoPct).toBe(0);
  });

  it('a close reading with no % or no weight / DM adds 0 and sets the skip counter', () => {
    const spec = closedBaleEvent();
    spec.checks = [check('ev1', 'L1', '2026-10-11', 1, { close: true })];
    spec.checks[0].feedCheckItems[0].weightPerUnitKgSnapshot = null;
    spec.checks[0].feedCheckItems[0].dmPctSnapshot = null;
    const r = run(L1, spec);
    const noClose = run(L1, allFlaggedNoClose());
    expect(r.nKg).toBeCloseTo(noClose.nKg, 9);
    expect(r.residualNpkSkippedNoWeightDm).toBe(1);
  });

  it('a close reading on an event with no flagged window on this paddock adds nothing', () => {
    const L2 = loc('L2');
    const a = allFlaggedNoClose();
    const spec = {
      locations: [L1, L2],
      events: [...a.events, event('ev2', '2026-10-06')],
      paddockWindows: [
        ...a.paddockWindows,
        pw('p-ev2', 'ev2', 'L2', '2026-10-01', '2026-10-06', { noPasture: false }),
      ],
      groupWindows: [...a.groupWindows, gw('gw-ev2', 'ev2', '2026-10-01', '2026-10-06')],
      checks: [check('ev2', 'L2', '2026-10-06', 1, { close: true })],
    };
    const r = computeBaleNpk(L1, ctxOf(spec));
    const noRes = computeBaleNpk(L1, ctxOf({ locations: [L1, L2], ...a }));
    expect(r.nKg).toBeCloseTo(noRes.nKg, 9);
  });

  it('baleDays 0 adds no leftover figure, even with a close reading', () => {
    const r = run(L1, {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11', { noPasture: false })],
      groupWindows: [gw('g1w', 'ev1', '2026-10-01', '2026-10-11')],
      checks: [check('ev1', 'L1', '2026-10-11', 1, { close: true })],
    });
    expect(r.baleDays).toBe(0);
    expect(r.nKg).toBe(0);
    expect(r.residualNpkSkippedNoPct).toBe(0);
  });

  it('hay DM fed (Np0) changes no NPK number', () => {
    const base = allFlaggedNoClose();
    const withoutHay = run(L1, { ...base, feedEntries: [] });
    const withHay = run(L1, base);
    expect(withHay.nKg).toBeCloseTo(withoutHay.nKg, 9);
    expect(withHay.pKg).toBeCloseTo(withoutHay.pKg, 9);
    expect(withHay.kKg).toBeCloseTo(withoutHay.kKg, 9);
  });
});

describe('MAP-3 regression: MAP-1, MAP-2 and computeLocationMetrics unchanged', () => {
  it('pins metrics, MAP-2 and MAP-1 on a fixture with flagged windows and close readings', () => {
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
    expect(m1.baleDays).toBe(10);
    expect(m1.nKg).toBeCloseTo(12.952200000000001, 9);
    const map2 = computeBaleGrazed(L1, ctx);
    expect(map2.baleDays).toBe(10);
    expect(map2.hayDays).toBe(10);
    expect(map2.hayDmKg).toBeCloseTo(425, 6);
    const heat = computeMapHeat([L1, L2], ctx, { start: WINDOW.windowStart, end: WINDOW.windowEnd });
    expect(heat).toBeTruthy();
    expect(computeLocationMetrics(L2, ctx).countedDays).toBe(6); // + untimed close day (noon, brief §3.6 E, card t2166s8658)
  });
});

import { baleFedPopupLines } from '../../src/features/map/bale-fed-layer.js';
import {
  baleDaysNpkHoverSentence, baleSummaryText, baleFedNpkPopupLine, npkIsNull,
} from '../../src/features/events/rotation-calendar/bale-npk-display.js';

describe('MAP-3 display: popup, hover, summary', () => {
  it('popup NPK line sits under hay, omitted at 0 bale days, "—" and (partial) rules', () => {
    const L1 = loc('L1');
    const row = computeBaleGrazed(L1, ctxOf({ locations: [L1], ...allFlaggedNoClose() }));
    const npk = computeBaleNpk(L1, ctxOf({ locations: [L1], ...allFlaggedNoClose() }));
    const lines = baleFedPopupLines(row, 'metric', npk);
    expect(lines[0]).toMatch(/Bale-grazed: 10 days/);
    expect(lines[1]).toMatch(/^Hay fed:/);
    expect(lines[2]).toMatch(/^NPK deposited \(elemental\): N .+ \/ P .+ \/ K .+ kg\/ha$/);
    expect(lines[2]).not.toMatch(/partial/);

    const zero = computeBaleGrazed(L1, ctxOf({
      locations: [L1],
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11', { noPasture: false })],
      groupWindows: [gw('g1w', 'ev1', '2026-10-01', '2026-10-11')],
    }));
    const zeroNpk = computeBaleNpk(L1, ctxOf({
      locations: [L1],
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11', { noPasture: false })],
      groupWindows: [gw('g1w', 'ev1', '2026-10-01', '2026-10-11')],
    }));
    expect(baleFedPopupLines(zero, 'metric', zeroNpk)).toEqual(['Bale-grazed: 10 days'.replace('10', '0')]);
    expect(baleFedNpkPopupLine(zeroNpk, 'metric')).toBeNull();

    const dashed = { ...npk, nKg: null, pKg: null, kKg: null, nPerHa: null, pPerHa: null, kPerHa: null };
    expect(baleFedNpkPopupLine(dashed, 'metric')).toMatch(/N — \/ P — \/ K —/);
    expect(baleFedNpkPopupLine({ ...npk, npkPartial: true }, 'metric')).toMatch(/\(partial\)/);
  });

  it('Bale days hover sentence only when baleDays > 0', () => {
    const L1 = loc('L1');
    const npk = computeBaleNpk(L1, ctxOf({ locations: [L1], ...allFlaggedNoClose() }));
    expect(baleDaysNpkHoverSentence(npk, 'metric')).toMatch(/^NPK deposited on those days \(elemental\):/);
    expect(baleDaysNpkHoverSentence({ ...npk, baleDays: 0 }, 'metric')).toBe('');
  });

  it('summary: plural, "NPK —" when none known, (partial) when any row is partial', () => {
    const known = { baleDays: 10, baleNpk: { nKg: 1, pKg: 0.2, kKg: 0.5, npkPartial: false } };
    const known2 = { baleDays: 5, baleNpk: { nKg: 1, pKg: 0.2, kKg: 0.5, npkPartial: true } };
    const none = { baleDays: 3, baleNpk: { nKg: null, pKg: null, kKg: null, npkPartial: false } };
    expect(baleSummaryText([known], 'metric')).toMatch(/1 paddock · 10 bale days · NPK \(elemental\)/);
    expect(baleSummaryText([known, known2], 'metric')).toMatch(/2 paddocks · 15 bale days/);
    expect(baleSummaryText([known, known2], 'metric')).toMatch(/\(partial\)/);
    expect(baleSummaryText([none], 'metric')).toBe(
      'Bale-grazed in this window: 1 paddock · 3 bale days · NPK —',
    );
    const mixed = baleSummaryText([known, none], 'metric');
    expect(mixed).toMatch(/2 paddocks · 13 bale days/);
    expect(mixed).toMatch(/\(partial\)/);
    expect(mixed).not.toMatch(/NPK —/);
  });
});
