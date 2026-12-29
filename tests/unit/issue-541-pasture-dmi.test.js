/**
 * @file #541 — pasture DMI double-count (Design brief 7073c03,
 * session_briefs/PASTURE_DMI_DOUBLE_COUNT_2026-12-02.md, LOCKED). One memoised
 * event-wide allocation (sweep-line: each pool's hay spread by need inside its
 * own span, summed per day; pasture(d) = max(0, need − hay); hay over need per
 * day, never netted) feeds Locations, the past block / sheet, Home, MAP-1,
 * DMI-8 Actual bars, OI-0280 and stored-feed-plan. R3 empty pool starts at its
 * first delivery; R4 allocate event-wide then slice; R5 open day from the open
 * time; Ch1 close day to the close time (untimed close = 0 h). Sx2 event-total
 * line on 2+ paddock events. Test names carry the brief §7 item numbers.
 */
process.env.TZ = 'America/New_York';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readMainCssSource } from '../helpers/main-css-source.js';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { _reset, add } from '../../src/data/store.js';
import { setLocale, t } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as GwEntity from '../../src/entities/event-group-window.js';
import {
  computeLocationMetrics, eventAllocationForMetrics, deriveEventStartDate,
  baseEventAllocationForMetrics, eventDayDemandRows,
} from '../../src/features/events/rotation-calendar/location-metrics.js';
import {
  pastWindowSpan, computePaddockWindowMetrics, computeEventTotalMetrics, headRangeInWindow, formatHeadRange,
} from '../../src/features/events/rotation-calendar/past-window.js';
import {
  renderPastBlock, formatEventTotalLine, formatPastureFeedDmiLine,
} from '../../src/features/events/rotation-calendar/past-block.js';
import { eventAllocationSlice } from '../../src/calcs/f1-close-allocation.js';
import { localInstantMs } from '../../src/calcs/feed-pools.js';
import { computeEventDmiActual } from '../../src/calcs/event-dmi-actual.js';
import { formatMeasure } from '../../src/utils/units-core.js';
import { renderCalendarGrid } from '../../src/features/events/rotation-calendar/calendar-grid.js';
import { resetCalendarState } from '../../src/features/events/calendar-state.js';
import {
  buildPastEventDetailModel, openPastEventDetailSheet, resetPastEventDetailSheet,
} from '../../src/features/events/rotation-calendar/past-event-detail-sheet.js';
import { resolveEventCloseTime } from '../../src/calcs/primitives/windows.js';

beforeAll(() => setLocale('en', enLocale));

const lb = (kg) => formatMeasure(kg, 'weight', { unitSystem: 'imperial' });
const TODAY = '2026-12-02';

// ── Anonymised prod fixture (brief §7: 5 windows, 2 pools) ──────────────────
const F = JSON.parse(readFileSync(resolve(process.cwd(), 'tests/fixtures/pasture-dmi-541-event.json'), 'utf8'));
const EV = F.event;
const LOCS = new Map(F.locations.map(l => [l.id, l]));
const byName = (n) => F.locations.find(l => l.name === n);
const pwOf = (n) => F.paddockWindows.find(pw => pw.locationId === byName(n).id);
const fctx = (extra = {}) => ({
  today: TODAY, events: [EV], paddockWindows: F.paddockWindows, groupWindows: F.groupWindows,
  memberships: F.memberships, animals: F.animals, animalClasses: F.animalClasses,
  animalWeightRecords: F.weightRecords, locations: F.locations, observations: [],
  feedEntries: F.feedEntries, feedChecks: F.feedChecks, feedCheckItems: F.feedCheckItems,
  batches: F.feedBatches, feedTypes: F.feedTypes, batchNutritionalProfiles: [], ...extra,
});
const windowMetrics = (name) => {
  const pw = pwOf(name);
  const span = pastWindowSpan(pw, EV, { today: TODAY });
  return computePaddockWindowMetrics(pw, byName(name), EV, span, fctx());
};
const NAMES = ['F-1', 'F-4', 'F-5', 'F-2', 'F-3'];

describe('#541 fixture (anonymised event, Ch1) — brief §7 items 1–4, 10, 11, 14', () => {
  // Part B (group hours): the 04-25 and 04-29 untimed handoffs now count each window to noon,
  // so the event's pasture figures move (5,581.8 → 5,610.1 kg); stored feed stays 374.18 kg.
  it('1. paddocks sum to the event total ≈ 5,610.1 kg (12,368 lb), exactly the allocation', () => {
    const sum = NAMES.reduce((s, n) => s + windowMetrics(n).dmi, 0);
    const alloc = eventAllocationForMetrics(EV, fctx());
    expect(sum).toBeCloseTo(alloc.pastureDmiKg, 6);
    expect(sum).toBeCloseTo(5610.098, 2);
    expect(lb(sum)).toBe('12,368 lb');
  });

  it('part B (set 2, A3): the Locations allocation builds demandByDate from real demand rows (day amount, not full-day kg)', () => {
    const ctx = fctx();
    const alloc = baseEventAllocationForMetrics(EV, ctx);
    for (const d of ['2026-04-21', '2026-04-25', '2026-04-29']) {
      const rows = eventDayDemandRows(EV.id, d, ctx);
      const need = rows.reduce((s, r) => s + r.need, 0);
      const kg = rows.reduce((s, r) => s + r.kg, 0);
      expect(alloc.byDate.get(d).demand).toBeCloseTo(need, 6);
      expect(need).toBeLessThan(kg); // a full-day demandByDate would fail here
    }
  });

  it('2. F-1 is its area share ≈ 2,973.8 kg (6,556 lb), never ≈ the event total', () => {
    const m = windowMetrics('F-1');
    expect(m.dmi).toBeCloseTo(2973.84, 1);
    expect(lb(m.dmi)).toBe('6,556 lb');
  });

  it('3. F-4: window-scoped call and event-wide allocation both give 678.4 kg (1,496 lb)', () => {
    const w = windowMetrics('F-4').dmi;
    const wide = computeLocationMetrics(byName('F-4'), fctx({ windowStart: '2026-04-01', windowEnd: '2026-05-31' })).dmiKg;
    expect(w).toBeCloseTo(678.36, 1);
    expect(wide).toBeCloseTo(w, 9);
    expect(lb(w)).toBe('1,496 lb');
    // and every other paddock: window-scoped = event-wide slice
    for (const n of NAMES) {
      const ew = computeLocationMetrics(byName(n), fctx({ windowStart: '2026-04-01', windowEnd: '2026-05-31' })).dmiKg;
      expect(windowMetrics(n).dmi).toBeCloseTo(ew, 9);
    }
  });

  it('4. stored feed = 374.18 kg (825 lb): per-window split sums to it, eventStoredFeedDmiKg on every window, hayOver 0', () => {
    // Sub-move, ruling 6 (Apr 28): the split moves; the event total 374.18 kg does not.
    const split = { 'F-1': 204.82, 'F-4': 26.20, 'F-5': 8.74, 'F-2': 74.57, 'F-3': 59.85 };
    let sum = 0;
    for (const n of NAMES) {
      const raw = windowMetrics(n).raw;
      expect(raw.storedFeedDmiKg).toBeCloseTo(split[n], 2);
      expect(raw.eventStoredFeedDmiKg).toBeCloseTo(374.18, 2);
      expect(raw.eventHayOverNeedKg).toBeCloseTo(0, 9);
      sum += raw.storedFeedDmiKg;
    }
    expect(sum).toBeCloseTo(374.18, 2);
    expect(lb(sum)).toBe('825 lb');
  });

  it('per-paddock Ch1 values, sub-move by hours (F-1 2,973.84 · F-4 678.36 · F-5 315.29 · F-2 946.66 · F-3 695.94 kg; sum 5,610.10 unchanged)', () => {
    // Sub-move, ruling 6: the Apr 28 move day splits by hours (was 0 / 1 by date, #541 R6);
    // conservation: the five strips still sum to the event total.
    const want = { 'F-1': 2973.84, 'F-4': 678.36, 'F-5': 315.29, 'F-2': 946.66, 'F-3': 695.94 };
    for (const n of NAMES) expect(windowMetrics(n).dmi).toBeCloseTo(want[n], 1);
    expect(Object.values(want).reduce((s, v) => s + v, 0)).toBeCloseTo(5610.098, 1);
  });

  it('10. Ch1 close day: windows open at the 14:30 close get May 6 to 14:30 and countedDays +1; F-4/F-5 (closed Apr 28, untimed) +1 for their move-day hours (S4)', () => {
    expect(resolveEventCloseTime(EV.id, EV.dateOut, EV.timeOut, { paddockWindows: F.paddockWindows, groupWindows: F.groupWindows })).toBe('14:30');
    const alloc = eventAllocationForMetrics(EV, fctx());
    const may6 = alloc.byDate.get('2026-05-06');
    expect(may6.frac).toBeCloseTo(14.5 / 24, 4);
    expect(may6.kind).toBe('measured');
    expect(may6.hay).toBeCloseTo(0, 9); // the last span (May 5 11:53 → May 6 14:30) ate 0 kg
    expect(may6.pasture).toBeCloseTo(may6.need, 9);
    const counted = Object.fromEntries(NAMES.map(n => [n, windowMetrics(n).raw.countedDays]));
    // S4 supersedes #541 R6's day-granular sub-move: F-4 and F-5 have hours on Apr 28 (to noon), so +1 each.
    expect(counted).toEqual({ 'F-1': 16, 'F-4': 5, 'F-5': 4, 'F-2': 9, 'F-3': 8 });
    // R5: the open day counts from 15:10
    const apr21 = alloc.byDate.get('2026-04-21');
    expect(apr21.frac).toBeCloseTo((24 - (15 + 10 / 60)) / 24, 4);
  });

  it('11. DMI-8 Actual pasture bars for May 3–4 equal the allocation pasture(d); OI-0280 window counted once', () => {
    const dateIn = deriveEventStartDate(EV.id, { paddockWindows: F.paddockWindows, groupWindows: F.groupWindows, event: EV });
    const classes = Object.fromEntries(F.animalClasses.map(c => [c.id, c]));
    const dctx = (date) => ({
      event: { ...EV, dateIn }, date, groupWindows: F.groupWindows, memberships: F.memberships, animals: F.animals,
      animalWeightRecords: F.weightRecords, animalClasses: classes, paddockWindows: F.paddockWindows,
      locations: Object.fromEntries(F.locations.map(l => [l.id, { ...l, areaHa: l.areaHectares }])),
      // Synthetic pre-graze gate inputs (DMI-8 Step 1); the bars' amounts come from the allocation.
      forageTypes: Object.fromEntries(F.locations.map(l => [l.id, { dmKgPerCmPerHa: 100 }])),
      observations: F.paddockWindows.map(pw => ({ locationId: pw.locationId, type: 'open', source: 'event', sourceId: pw.id, forageHeightCm: 20, forageCoverPct: 100 })),
      feedEntries: F.feedEntries, feedChecks: F.feedChecks,
      feedCheckItems: F.feedCheckItems,
      batches: Object.fromEntries(F.feedBatches.map(b => [b.id, b])),
      feedTypes: Object.fromEntries(F.feedTypes.map(ft => [ft.id, ft])),
    });
    const alloc = eventAllocationForMetrics(EV, fctx());
    for (const date of ['2026-05-03', '2026-05-04']) {
      const bar = getCalcByName('DMI-8').fn(dctx(date));
      expect(bar.status).toBe('actual');
      expect(bar.pastureDmiKg).toBeCloseTo(alloc.byDate.get(date).pasture, 1);
      expect(bar.storedDmiKg).toBeCloseTo(alloc.byDate.get(date).hay, 1);
    }
    // OI-0280: need and days over the last two checks are the allocation slice (counted once).
    const home = computeEventDmiActual({ ...dctx('2026-05-06') }, { today: TODAY });
    expect(home.show).toBe(true);
    const checks = F.feedChecks.slice().sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
    const [prev, last] = checks.slice(-2);
    const slice = eventAllocationSlice(alloc, localInstantMs(prev.date, prev.time), localInstantMs(last.date, last.time));
    expect(home.days).toBeCloseTo(slice.days, 6);
    expect(home.targetKgPerDay * home.days).toBeCloseTo(slice.need, 1);
    expect(home.days).toBeLessThanOrEqual((localInstantMs(last.date, last.time) - localInstantMs(prev.date, prev.time)) / 86400000 + 1e-9);
  });

  it('14. Sx2 numbers: sums, recomputed %, event span days, event herd, summed areas', () => {
    const et = computeEventTotalMetrics(EV, { eventWindows: F.paddockWindows, locationsById: LOCS, ctx: fctx(), today: TODAY });
    const ws = NAMES.map(windowMetrics);
    expect(et.paddockCount).toBe(5);
    expect(et.pastureKg).toBeCloseTo(ws.reduce((s, w) => s + w.dmi, 0), 9);
    expect(lb(et.pastureKg)).toBe('12,368 lb');
    expect(et.storedKg).toBeCloseTo(374.18, 2);
    expect(et.totalKg).toBeCloseTo(et.pastureKg + et.storedKg, 9);
    expect(et.auds).toBeCloseTo(ws.reduce((s, w) => s + w.auds, 0), 9);
    const recomputed = (et.pastureKg / (et.pastureKg + et.storedKg)) * 100;
    const averaged = ws.reduce((s, w) => s + w.pasturePct, 0) / ws.length;
    expect(et.pasturePct).toBeCloseTo(recomputed, 9);
    expect(Math.abs(et.pasturePct - averaged)).toBeGreaterThan(0.1);
    expect(et.feedPct).toBeCloseTo(100 - recomputed, 9);
    expect(et.days).toBe(16); // Apr 21 → May 6, not 15+4+3+8+7
    const area = F.locations.reduce((s, l) => s + l.areaHectares, 0);
    expect(et.areaHa).toBeCloseTo(area, 9);
    expect(et.pastureKgPerHa).toBeCloseTo(et.pastureKg / area, 9);
    expect(et.audsPerHa).toBeCloseTo(et.auds / area, 9);
    // head = the event herd over the event span (not a sum of paddock heads)
    const hr = headRangeInWindow(et.span, { eventGroupWindows: F.groupWindows, groups: F.groups });
    const paddockHeads = NAMES.map(n => headRangeInWindow(pastWindowSpan(pwOf(n), EV, { today: TODAY }), { eventGroupWindows: F.groupWindows, groups: F.groups }).max);
    expect(hr.max).toBeLessThan(paddockHeads.reduce((s, h) => s + h, 0));
  });

  it('16. Locations columns stay paddock-only (F-1 column = F-1 share, not the event total)', () => {
    const m = computeLocationMetrics(byName('F-1'), fctx({ windowStart: '2026-01-01', windowEnd: '2026-12-31' }));
    expect(m.dmiKg).toBeCloseTo(2973.84, 1);
    expect(m.dmiPerHa).toBeCloseTo(2973.84 / byName('F-1').areaHectares, 0);
  });
});

// ── Synthetic one-paddock event: 10 hd × 400 kg × 2.5 % = 100 kg DM / day ──
const D = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05'];
const sLoc = { id: 'L1', name: 'S-1', type: 'land', landUse: 'pasture', areaHectares: 2 };
const sCls = { id: 'c1', species: 'beef_cattle', dmiPct: 2.5, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136 };
const sAnimals = Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, classId: 'c1', archived: false, status: 'active' }));
const hayA = { id: 'hayA', unit: 'bale', dmPct: 100 };
const hayB = { id: 'hayB', unit: 'bale', dmPct: 100 };
const fe = (id, ft, date, time, q) => ({ id, eventId: 'S', locationId: 'L1', feedTypeId: ft, date, time, quantity: q, weightPerUnitKgSnapshot: 100, dmPctSnapshot: 100, kind: 'inventory_feeding', entryType: 'delivery' });
const ci = (chk, ft, q) => ({ id: `${chk}-${ft}`, feedCheckId: chk, locationId: 'L1', feedTypeId: ft, remainingQuantity: q, weightPerUnitKgSnapshot: 100, dmPctSnapshot: 100 });
function sctx({ feedEntries = [], feedChecks = [], feedCheckItems = [], timeOpened = null, timeOut = null, windowStart = D[0], windowEnd = D[4] } = {}) {
  const ev = { id: 'S', dateOut: D[4], timeOut };
  return {
    ev,
    ctx: {
      windowStart, windowEnd, today: TODAY, events: [ev],
      paddockWindows: [{ id: 'spw', eventId: 'S', locationId: 'L1', dateOpened: D[0], timeOpened, dateClosed: D[4], areaPct: 100 }],
      groupWindows: [{ id: 'sgw', eventId: 'S', groupId: 'g1', dateJoined: D[0], timeJoined: timeOpened, dateLeft: D[4], headCount: 10, avgWeightKg: 400 }],
      memberships: sAnimals.map(a => ({ id: `m${a.id}`, animalId: a.id, groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null })),
      animals: sAnimals, animalClasses: [sCls],
      animalWeightRecords: sAnimals.map(a => ({ animalId: a.id, weightKg: 400, recordedAt: '2026-09-01' })),
      locations: [sLoc], observations: [], feedEntries, feedChecks, feedCheckItems,
      batches: [], feedTypes: [hayA, hayB], batchNutritionalProfiles: [],
    },
  };
}
// Pool A: one 100 kg bale at the open, read every midnight (10 kg/day eaten).
const POOL_A = {
  feedEntries: [fe('fa', 'hayA', D[0], '00:00', 1)],
  feedChecks: [1, 2, 3, 4].map(i => ({ id: `k${i}`, eventId: 'S', date: D[i], time: '00:00', isCloseReading: i === 4 })),
  feedCheckItems: [ci('k1', 'hayA', 0.9), ci('k2', 'hayA', 0.8), ci('k3', 'hayA', 0.7), ci('k4', 'hayA', 0.6)],
};

describe('#541 synthetic — brief §7 items 5–9 and the Ch1 untimed close', () => {
  it('5. two overlapping pools do not double-count demand: 400 − 60 = 340 kg; B (R3) only on days 3–4', () => {
    const { ev, ctx } = sctx({
      feedEntries: [...POOL_A.feedEntries, fe('fb', 'hayB', D[2], '06:00', 0.2)],
      feedChecks: POOL_A.feedChecks,
      feedCheckItems: [...POOL_A.feedCheckItems, ci('k4', 'hayB', 0)],
    });
    const m = computeLocationMetrics(sLoc, ctx);
    // Brief §3.6 E @ 9af54f04, card t2166s8658: untimed open → noon (half open day);
    // §13.11 (OI-0344a): the close day has a closing count, so it is measured and its
    // half-day pasture (50) counts: 290 → 340.
    expect(m.dmiKg).toBeCloseTo(340, 6);
    expect(m.storedFeedDmiKg).toBeCloseTo(60, 6);
    const alloc = eventAllocationForMetrics(ev, ctx);
    expect(alloc.dates).toEqual(D);
    expect(alloc.byDate.get(D[0]).hay).toBeCloseTo(10, 6);
    expect(alloc.byDate.get(D[1]).hay).toBeCloseTo(10, 6);
    expect(alloc.byDate.get(D[2]).hay + alloc.byDate.get(D[3]).hay).toBeCloseTo(40, 6);
    expect(alloc.byDate.get(D[2]).hay).toBeGreaterThan(10); // B's hay lands from its delivery on
    for (const d of D.slice(0, 4)) {
      const day = alloc.byDate.get(d);
      // Brief §3.6 E, card t2166s8658: untimed open → noon, so D[0] need is half.
      expect(day.need).toBeCloseTo(d === D[0] ? 50 : 100, 6);
      expect(day.pasture).toBeCloseTo(Math.max(0, day.need - day.hay), 9);
    }
  });

  it('6. per-day floor, no netting: a 160 kg day has pasture 0 and 60 kg over need; the next day is not reduced', () => {
    const { ev, ctx } = sctx({
      feedEntries: [...POOL_A.feedEntries, fe('fb', 'hayB', D[2], '06:00', 1.5)],
      feedChecks: POOL_A.feedChecks,
      feedCheckItems: [...POOL_A.feedCheckItems, ci('k3', 'hayB', 0), ci('k4', 'hayB', 0)],
    });
    const alloc = eventAllocationForMetrics(ev, ctx);
    const d3 = alloc.byDate.get(D[2]);
    expect(d3.hay).toBeCloseTo(160, 6);
    expect(d3.pasture).toBe(0);
    expect(d3.hayOver).toBeCloseTo(60, 6);
    expect(alloc.byDate.get(D[3]).pasture).toBeCloseTo(90, 6);
    expect(alloc.hayOverNeedKg).toBeCloseTo(60, 6);
    const m = computeLocationMetrics(sLoc, ctx);
    // Brief §3.6 E, card t2166s8658: untimed open → noon (open-day pasture 40).
    // §13.11: the closing-count close day is measured too (+50 pasture).
    expect(m.dmiKg).toBeCloseTo(40 + 90 + 0 + 90 + 50, 6);
    expect(m.eventHayOverNeedKg).toBeCloseTo(60, 6);
  });

  it('7. range edge (R4): in-range + out-of-range = full value; stored feed not re-spread', () => {
    const feed = {
      feedEntries: [...POOL_A.feedEntries, fe('fb', 'hayB', D[2], '06:00', 0.2)],
      feedChecks: POOL_A.feedChecks,
      feedCheckItems: [...POOL_A.feedCheckItems, ci('k4', 'hayB', 0)],
    };
    const full = computeLocationMetrics(sLoc, sctx(feed).ctx);
    const a = computeLocationMetrics(sLoc, sctx({ ...feed, windowEnd: D[2] }).ctx);
    const b = computeLocationMetrics(sLoc, sctx({ ...feed, windowStart: D[3] }).ctx);
    expect(a.dmiKg + b.dmiKg).toBeCloseTo(full.dmiKg, 9);
    expect(a.storedFeedDmiKg + b.storedFeedDmiKg).toBeCloseTo(full.storedFeedDmiKg, 9);
    expect(a.countedDays + b.countedDays).toBe(full.countedDays);
    // slice sums = event total (OI-0280 / any range)
    const { ev, ctx } = sctx(feed);
    const alloc = eventAllocationForMetrics(ev, ctx);
    const cut = localInstantMs(D[2], '13:00');
    const s1 = eventAllocationSlice(alloc, -Infinity, cut);
    const s2 = eventAllocationSlice(alloc, cut, Infinity);
    // §13.11: the untimed close day has need (noon, half day) and a closing count, so it is
    // measured and no day is left out of the slices.
    const unknownNeed = alloc.dates
      .map(d => alloc.byDate.get(d))
      .filter(day => day.kind === 'unknown')
      .reduce((sum, day) => sum + day.need, 0);
    expect(unknownNeed).toBe(0);
    expect(s1.need + s2.need).toBeCloseTo(alloc.needKg - unknownNeed, 9);
    expect(s1.hay + s2.hay).toBeCloseTo(alloc.storedFeedDmiKg, 9);
  });

  it('8. single-pool regression: one pool, no edges → need − hay, stored feed = measured hay', () => {
    const m = computeLocationMetrics(sLoc, sctx(POOL_A).ctx);
    // Brief §3.6 E, card t2166s8658: untimed open → noon; §13.11: the close day is measured.
    expect(m.dmiKg).toBeCloseTo(40 + 3 * 90 + 50, 6);
    expect(m.storedFeedDmiKg).toBeCloseTo(40, 6);
    // §13.11: the untimed close day (noon, half) has a closing count → measured, not partial.
    expect(m.dmiPartial).toBe(false);
  });

  it('9. R5 open day (no-hay path): opened at 15:10 counts (24 − 15h10m)/24 of the open day; untimed close → noon half (brief §3.6 E, card t2166s8658)', () => {
    const m = computeLocationMetrics(sLoc, sctx({ timeOpened: '15:10' }).ctx);
    expect(m.dmiKg).toBeCloseTo(100 * (24 - (15 + 10 / 60)) / 24 + 3 * 100 + 50, 6);
  });

  it('Brief §3.6 E (card t2166s8658): an untimed close counts to noon (half day, +1 countedDays), replacing #541 Ch1 0 h; a timed close counts to the close time', () => {
    const untimed = computeLocationMetrics(sLoc, sctx().ctx);
    expect(untimed.dmiKg).toBeCloseTo(400, 6);
    expect(untimed.countedDays).toBe(5);
    const timed = computeLocationMetrics(sLoc, sctx({ timeOut: '12:00' }).ctx);
    // Brief §3.6 E, card t2166s8658: untimed open → noon, so the timed noon close gives 4 days.
    expect(timed.dmiKg).toBeCloseTo(400, 6);
    expect(timed.countedDays).toBe(5);
  });
});

describe('#541 Sx2 — event-total line (brief §7 items 13, 15, 17, 18)', () => {
  const base = {
    leftPx: 0, widthPx: 120, groups: [{ id: 'g', name: 'Herd' }], auds: 10, days: 5,
    pasturePct: 90, feedPct: 10, dmi: 500, headCount: 40, isActive: false, isStripGraze: false, strips: [],
    eventId: 'E', onClickBlock: () => {},
  };
  const total = { label: 'Event total · 5 paddocks', pasturePct: 93.7, feedPct: 6.3, dmi: 5581.838, headLabel: '30 hd', unitSystem: 'imperial' };

  it('13. the paddock line is unchanged and the event-total line sits directly below it, labelled from i18n', () => {
    expect(t('event.eventTotalNPaddocks', { n: 5 })).toBe('Event total · 5 paddocks');
    setLocale('en', { ...enLocale, event: { ...enLocale.event, eventTotalNPaddocks: 'EVT {n}' } });
    try {
      expect(t('event.eventTotalNPaddocks', { n: 3 })).toBe('EVT 3');
    } finally { setLocale('en', enLocale); }
    const node = renderPastBlock({ ...base, eventTotal: total });
    const without = renderPastBlock(base);
    expect(node.querySelector('.past-block__line2').textContent).toBe(without.querySelector('.past-block__line2').textContent);
    const line = node.querySelector('[data-testid="past-block-event-total"]');
    expect(line.previousElementSibling.className).toBe('past-block__line2');
    expect(line.textContent).toBe('Event total · 5 paddocks · Pasture 94% · Feed 6% · 12,306 lb pasture DMI · 30 hd');
    expect(line.textContent).toBe(`Event total · 5 paddocks · ${formatPastureFeedDmiLine({ ...total, headCount: 0 })}`);
    expect(formatEventTotalLine({ ...total, unitSystem: 'metric' })).toBe('Event total · 5 paddocks · Pasture 94% · Feed 6% · 5,582 kg pasture DMI · 30 hd');
  });

  it('15. a single-paddock event has no event-total metrics (so no line)', () => {
    const one = computeEventTotalMetrics(EV, { eventWindows: [pwOf('F-1')], locationsById: LOCS, ctx: fctx(), today: TODAY });
    expect(one).toBeNull();
    expect(renderPastBlock(base).querySelector('[data-testid="past-block-event-total"]')).toBeNull();
  });

  it('17. the event-total line wraps (no nowrap / ellipsis) and the block trims padding to fit it', () => {
    const css = readMainCssSource();
    const rule = css.match(/\.past-block__event-total\s*\{([^}]*)\}/)[1];
    expect(rule).toMatch(/white-space:\s*normal/);
    expect(rule).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule).not.toMatch(/text-overflow|nowrap/);
    expect(css).toMatch(/\.past-block--has-event-total \.past-block__content\s*\{/);
    const node = renderPastBlock({ ...base, eventTotal: total });
    expect(node.classList.contains('past-block--has-event-total')).toBe(true);
    expect(node.querySelector('[data-testid="past-block-event-total"]').title).toContain('Event total · 5 paddocks');
  });

  it('18. a linked secondary row stays "↳ linked to …" with no paddock DMI line and no event-total line', () => {
    const node = renderPastBlock({ ...base, eventTotal: total, isLinkedSecondary: true, linkedPrimaryName: 'F-1' });
    expect(node.querySelector('.past-block__line2').textContent).toBe('↳ linked to F-1');
    expect(node.querySelector('[data-testid="past-block-event-total"]')).toBeNull();
    expect(node.textContent).not.toMatch(/pasture DMI/);
  });
});

// Grid + sheet wiring on a 2-paddock event 8..2 days ago (relative dates), and a 1-paddock event.
const OP = '00000000-0000-4000-8000-000000054100';
const FARM = '00000000-0000-4000-8000-000000054101';
const LA = '00000000-0000-4000-8000-000000054102';
const LB = '00000000-0000-4000-8000-000000054103';
const LC = '00000000-0000-4000-8000-000000054104';
const E2 = '00000000-0000-4000-8000-000000054105';
const E1 = '00000000-0000-4000-8000-000000054106';
const PA = '00000000-0000-4000-8000-000000054107';
const PB = '00000000-0000-4000-8000-000000054108';
const PC = '00000000-0000-4000-8000-000000054109';
const G = '00000000-0000-4000-8000-00000005410a';
const iso = (offset) => {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
function seed() {
  _reset();
  localStorage.clear();
  resetCalendarState();
  window.history.replaceState(null, '', '#/events');
  document.body.innerHTML = '';
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  for (const [id, name, ha] of [[LA, 'P-A', 2], [LB, 'P-B', 1], [LC, 'P-C', 3]]) {
    add('locations', LocationEntity.create({ id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: ha }),
      LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  }
  add('groups', GroupEntity.create({ id: G, operationId: OP, name: 'Herd' }), GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  add('events', EventEntity.create({ id: E2, operationId: OP, farmId: FARM, dateOut: iso(-2) }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('events', EventEntity.create({ id: E1, operationId: OP, farmId: FARM, dateOut: iso(-12) }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  for (const [id, ev, loc, o, c] of [[PA, E2, LA, -8, -2], [PB, E2, LB, -5, -2], [PC, E1, LC, -16, -12]]) {
    add('eventPaddockWindows', PwEntity.create({ id, operationId: OP, eventId: ev, locationId: loc, dateOpened: iso(o), dateClosed: iso(c), areaPct: 100 }),
      PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
  }
  for (const [ev, j, l] of [[E2, -8, -2], [E1, -16, -12]]) {
    add('eventGroupWindows', GwEntity.create({ operationId: OP, eventId: ev, groupId: G, dateJoined: iso(j), dateLeft: iso(l), headCount: 20, avgWeightKg: 400 }),
      GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows');
  }
}

describe('#541 Sx2 wiring — calendar block and past event sheet (13, 14, 15)', () => {
  afterEach(() => { resetPastEventDetailSheet(); resetSheetScrollLock(); document.body.innerHTML = ''; });

  it('13/14. calendar: both blocks of the 2-paddock event carry the same event line = sum of the paddock lines; 1-paddock block has none', () => {
    seed();
    const c = document.createElement('div');
    document.body.appendChild(c);
    renderCalendarGrid(c);
    const bA = c.querySelector(`[data-testid="past-block"][data-paddock-window-id="${PA}"]`);
    const bB = c.querySelector(`[data-testid="past-block"][data-paddock-window-id="${PB}"]`);
    const bC = c.querySelector(`[data-testid="past-block"][data-paddock-window-id="${PC}"]`);
    expect(bA && bB && bC).toBeTruthy();
    const lineA = bA.querySelector('[data-testid="past-block-event-total"]').textContent;
    expect(lineA).toMatch(/^Event total · 2 paddocks · Pasture 100% · Feed 0% · [\d,]+ lb pasture DMI · 20 hd$/);
    expect(bB.querySelector('[data-testid="past-block-event-total"]').textContent).toBe(lineA);
    expect(bC.querySelector('[data-testid="past-block-event-total"]')).toBeNull();
    const n = (s) => Number(s.match(/([\d,]+) lb pasture DMI/)[1].replace(/,/g, ''));
    const a = n(bA.querySelector('.past-block__line2').textContent);
    const b = n(bB.querySelector('.past-block__line2').textContent);
    expect(Math.abs(n(lineA) - (a + b))).toBeLessThanOrEqual(1); // additive (rounding only)
  });

  it('13/14. sheet: paddock section unchanged, then "Event total · 2 paddocks" rows (sums, event span days, summed area)', () => {
    seed();
    const m = buildPastEventDetailModel({ eventId: E2, paddockWindowId: PA });
    const mB = buildPastEventDetailModel({ eventId: E2, paddockWindowId: PB });
    const e = m.eventTotalStats;
    expect(e.paddockCount).toBe(2);
    expect(e.pastureKg).toBeCloseTo(m.dmiStats.pastureKg + mB.dmiStats.pastureKg, 9);
    expect(e.totalKg).toBeCloseTo(m.dmiStats.totalKg + mB.dmiStats.totalKg, 9);
    expect(e.auds).toBeCloseTo(m.dmiStats.auds + mB.dmiStats.auds, 9);
    expect(e.days).toBe(7); // event span, not 7 + 4
    expect(e.areaHa).toBeCloseTo(3, 9);
    expect(e.pastureKgPerHa).toBeCloseTo(e.pastureKg / 3, 9);
    expect(e.headLabel).toBe('20 hd');
    openPastEventDetailSheet({ eventId: E2, paddockWindowId: PA });
    const heading = document.querySelector('[data-testid="past-event-detail-event-total-heading"]');
    expect(heading.textContent).toBe('Event total · 2 paddocks');
    expect(document.querySelector('[data-testid="past-event-detail-dmi-scope-note"]').textContent).toBe('This paddock only (1 of 2 paddocks)');
    expect(document.querySelector('[data-testid="past-event-detail-dmi-days-value"]').textContent).toBe('7');
    expect(document.querySelector('[data-testid="past-event-detail-event-total-days-value"]').textContent).toBe('7');
    expect(document.querySelector('[data-testid="past-event-detail-event-total-pasture-value"]').textContent).toMatch(/lb DM · 100%$/);
    // rows wrap on a phone-width sheet (17)
    expect(document.querySelector('[data-testid="past-event-detail-event-total-total"]').style.flexWrap).toBe('wrap');
    const mB2 = buildPastEventDetailModel({ eventId: E2, paddockWindowId: PB });
    expect(document.querySelector('[data-testid="past-event-detail-event-total-pasture-value"]')).toBeTruthy();
    expect(mB2.dmiStats.days).toBe(4);
  });

  it('15. sheet: a single-paddock event has no event-total section', () => {
    seed();
    expect(buildPastEventDetailModel({ eventId: E1, paddockWindowId: PC }).eventTotalStats).toBeNull();
    openPastEventDetailSheet({ eventId: E1, paddockWindowId: PC });
    expect(document.querySelector('[data-testid="past-event-detail-event-total-heading"]')).toBeNull();
  });
});

describe('part B set 2: DMI-8 Actual on the #541 fixture (A2 and A3)', () => {
  const dateIn = deriveEventStartDate(EV.id, { paddockWindows: F.paddockWindows, groupWindows: F.groupWindows, event: EV });
  const classes = Object.fromEntries(F.animalClasses.map(c => [c.id, c]));
  const dctx = (date, feedEntries = F.feedEntries) => ({
    event: { ...EV, dateIn }, date, groupWindows: F.groupWindows, memberships: F.memberships, animals: F.animals,
    animalWeightRecords: F.weightRecords, animalClasses: classes, paddockWindows: F.paddockWindows,
    locations: Object.fromEntries(F.locations.map(l => [l.id, { ...l, areaHa: l.areaHectares }])),
    forageTypes: Object.fromEntries(F.locations.map(l => [l.id, { dmKgPerCmPerHa: 100 }])),
    observations: F.paddockWindows.map(pw => ({ locationId: pw.locationId, type: 'open', source: 'event', sourceId: pw.id, forageHeightCm: 20, forageCoverPct: 100 })),
    feedEntries, feedChecks: F.feedChecks, feedCheckItems: F.feedCheckItems,
    batches: Object.fromEntries(F.feedBatches.map(b => [b.id, b])),
    feedTypes: Object.fromEntries(F.feedTypes.map(ft => [ft.id, ft])),
  });
  const fctx = () => ({
    today: TODAY, events: [EV], paddockWindows: F.paddockWindows, groupWindows: F.groupWindows,
    memberships: F.memberships, animals: F.animals, animalClasses: F.animalClasses,
    animalWeightRecords: F.weightRecords, locations: F.locations, observations: [],
    feedEntries: F.feedEntries, feedChecks: F.feedChecks, feedCheckItems: F.feedCheckItems,
    batches: F.feedBatches, feedTypes: F.feedTypes, batchNutritionalProfiles: [],
  });
  const rowsOn = (d) => eventDayDemandRows(EV.id, d, fctx());
  const sum = (rows, k) => rows.reduce((s, r) => s + r[k], 0);
  const dayAmount = bar => bar.storedDmiKg + bar.pastureDmiKg + (bar.deficitKg || 0);
  // The 04-21 delivery moved to 01:00, before the 15:10 event open.
  const earlyFeed = () => F.feedEntries.map(e => (e.date === dateIn ? { ...e, time: '01:00' } : e));

  it('A2: DMI-8 Actual starts the first day at the event open instant (15:10), not the delivery clock (15:40)', () => {
    const dmi8 = getCalcByName('DMI-8');
    expect(F.feedEntries.some(e => e.date === dateIn && e.time === '15:40')).toBe(true);
    const actual = dmi8.fn(dctx(dateIn));
    expect(actual.status).toBe('actual');
    // 15:10 → midnight = 8 h 50 m = 0.3681 of the day, of the 430.256 kg full-day rate.
    expect(dayAmount(actual)).toBeCloseTo(158.358141, 5);
    expect(dayAmount(actual)).toBeCloseTo(sum(rowsOn(dateIn), 'need'), 5);
    // Moving the delivery clock does not move the Actual first day.
    expect(dayAmount(dmi8.fn(dctx(dateIn, earlyFeed())))).toBeCloseTo(dayAmount(actual), 9);
    // Known difference (ruling 12): the estimate starts at the delivery clock.
    // §13.11: a closed event with no checks counts its delivery as eaten (measured), so the
    // estimate path is read on the still-open event.
    const openCtx = { ...dctx(dateIn), event: { ...EV, dateIn, dateOut: null, timeOut: null } };
    const est = dmi8.fn({ ...openCtx, feedChecks: [], feedCheckItems: [] });
    expect(est.status).toBe('estimated');
    expect(est.totalDmiKg).toBeCloseTo(149.394472, 5);          // 15:40 → midnight
    const estEarly = dmi8.fn({ ...openCtx, feedEntries: earlyFeed(), feedChecks: [], feedCheckItems: [] });
    expect(estEarly.totalDmiKg).not.toBeCloseTo(est.totalDmiKg, 3); // the estimate follows the delivery clock
  });

  it('A3: DMI-8 Actual builds its demand from real demand rows (day amount, not full-day kg)', () => {
    const dmi8 = getCalcByName('DMI-8');
    for (const d of ['2026-04-25', '2026-04-29', '2026-05-06']) {
      const bar = dmi8.fn(dctx(d));
      const need = sum(rowsOn(d), 'need');
      const kg = sum(rowsOn(d), 'kg');
      expect(bar.status).toBe('actual');
      expect(need).toBeLessThan(kg);                 // a full-day demand would fail below
      expect(dayAmount(bar)).toBeCloseTo(need, 5);   // stored + pasture + deficit = the day's real need
    }
    const open = dmi8.fn(dctx(dateIn));
    expect(dayAmount(open)).toBeCloseTo(sum(rowsOn(dateIn), 'need'), 5);
    expect(dayAmount(dmi8.fn(dctx('2026-04-25')))).toBeCloseTo(423.244593, 5);
  });
});
