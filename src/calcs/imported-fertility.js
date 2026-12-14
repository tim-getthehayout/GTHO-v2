/**
 * @file MAP-4 (OI-0306) — imported fertility by paddock (V2_CALCULATION_SPEC.md §4.13).
 * The fertility stored feed brought onto a paddock over a date range: Σ over days and
 * events of the manure N + P + K deposited on the paddock that day (the same slice and
 * strip share as the Locations NPK loop) × the stored-feed share of that day's intake
 * (npk.storedShare on the event-wide F1 allocation day record), ÷ the paddock's area.
 * Leftover hay at close readings is Residual. Total is Livestock plus Residual
 * (a skipped residual counts as 0 and never blanks). Total per area is the
 * shaded value. Five relative quintile bins in the stored-feed tan. Compute-on-read,
 * pure (the caller passes the store rows in ctx). No schema, migration or RLS.
 * Brief: session_briefs/OI-0306_IMPORTED_FERTILITY_MAP_2026-12-10.md.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { passMemo, ref, metricsPassActive } from './metrics-memo.js';
import { baleGrazedDays } from './location-type.js';
import { quintileBins, quintileCuts, TOP10_COLORS } from './map-heat.js';
import {
  isManagementLocation, eventAllocationForMetrics,
} from '../features/events/rotation-calendar/location-metrics.js';
import {
  paddockWindowsWithHoursOnDate, crossEventKeepFn, resolveEventCloseTime, deriveEventStartDate, eventOpenOn,
} from './primitives/windows.js';
import { eventDaySlices } from './primitives/animal-days.js';
import { depositOfSlice } from './primitives/npk-deposition.js';
import { stripShareForLocation } from './primitives/area-share.js';
import { storedShareOfDay } from './primitives/stored-share.js';
import { residualCredit } from './primitives/hay-credit.js';
import { eachDate } from './primitives/time.js';

/**
 * Brief §5.1: five tan stops of the stored-feed ramp (TOP10_COLORS stops 9, 7, 5, 3, 1),
 * bin 0 (least) lightest → bin 4 (most) darkest. Shade only; the fill opacity stays the heat 0.75.
 */
export const IMPORTED_BIN_COLORS = [TOP10_COLORS[8], TOP10_COLORS[6], TOP10_COLORS[4], TOP10_COLORS[2], TOP10_COLORS[0]];

const isIso = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

function areaHa(location) {
  const ha = Number(location?.areaHectares);
  return Number.isFinite(ha) && ha > 0 ? ha : null;
}

function emptyResult(location, eligible) {
  const ha = areaHa(location);
  const zero = eligible ? 0 : null;
  return {
    locationId: location?.id ?? null,
    name: location?.name || '',
    eligible,
    importedNKg: zero,
    importedPKg: zero,
    importedKKg: zero,
    importedNpkKg: zero,
    importedNpkPerHa: eligible && ha != null ? 0 : null,
    storedPctOfDmi: null,
    storedFeedDmKg: zero,
    pastureDmKg: zero,
    baleDays: zero,
    leftoverNpkKg: zero,
    leftoverSkipped: zero,
    residualNKg: zero,
    residualPKg: zero,
    residualKKg: zero,
    residualNpkKg: zero,
    residualDash: false,
    residualSkipped: zero,
    residualSource: eligible ? 'none' : null,
    residualDefaultKinds: eligible ? [] : null,
    totalNKg: zero,
    totalPKg: zero,
    totalKKg: zero,
    totalNpkKg: zero,
    totalNpkPerHa: eligible && ha != null ? 0 : null,
    manureNpkKg: zero,
    partial: false,
    unknown: false,
    feedCheckNeeded: false,
    hasArea: ha != null,
    areaHectares: location?.areaHectares ?? null,
  };
}

/**
 * MAP-4 for one location over [windowStart, windowEnd] (clipped at today).
 * ctx: the store rows computeLocationMetrics takes (events, paddockWindows, groupWindows,
 * memberships, animals, animalClasses, animalWeightRecords, calvingRecords,
 * animalLactationPeriods, locations, feedEntries, feedChecks, feedCheckItems, batches,
 * feedTypes, forageTypes, batchNutritionalProfiles) plus windowStart, windowEnd, today.
 * @returns {object} brief §4.4 output (plus manureNpkKg and feedCheckNeeded)
 */
export function computeImportedFertility(location, ctx = {}) {
  if (!isManagementLocation(location, { includeArchived: false })) return emptyResult(location, false);
  const {
    windowStart, windowEnd, today = getLocalTodayStr(),
    events = [], paddockWindows = [], groupWindows = [], memberships = [], animals = [],
    animalClasses = [], animalWeightRecords = [], calvingRecords = [], animalLactationPeriods = [],
    locations = [], feedEntries = [], feedChecks = [], feedCheckItems = [], batches = [], feedTypes = [],
    forageTypes = [], batchNutritionalProfiles = [], linkEvents = null,
    // Optional cache shared by computeImportedFertilityMap across paddocks, so each
    // event's allocation is computed once per map call instead of once per paddock.
    importedAllocs = null,
  } = ctx;
  const result = emptyResult(location, true);
  if (!location?.id || !isIso(windowStart) || !isIso(windowEnd)) return result;
  const through = windowEnd > today ? today : windowEnd;
  const isMine = (pw) => pw.locationId === location.id;
  const locPws = (paddockWindows || []).filter(isMine);
  result.baleDays = baleGrazedDays(locPws, location.id, { windowStart, windowEnd, today }).size;
  if (through < windowStart) return result;

  const locationsById = new Map((locations || []).map(l => [l.id, l]));
  const eventsById = new Map((events || []).map(e => [e.id, e]));
  // Same class map the Locations loop uses (shared pass memo), so the rates and the
  // allocation read the same objects.
  const classMap = passMemo('lmClassMap', metricsPassActive() ? String(ref(animalClasses)) : null,
    () => (Array.isArray(animalClasses)
      ? Object.fromEntries((animalClasses || []).map(c => [c.id, c]))
      : (animalClasses || {})));
  const allocCtx = {
    today, paddockWindows, groupWindows, memberships, animals, animalClasses: classMap,
    animalWeightRecords, calvingRecords, animalLactationPeriods, locationsById, feedEntries, feedChecks,
    feedCheckItems, batches, feedTypes, events, linkEvents: linkEvents ?? events,
  };
  const allocs = importedAllocs instanceof Map ? importedAllocs : new Map();
  const allocFor = (event) => {
    if (!allocs.has(event.id)) allocs.set(event.id, eventAllocationForMetrics(event, allocCtx));
    return allocs.get(event.id);
  };
  const crossKeep = crossEventKeepFn({ events: linkEvents ?? events ?? [], paddockWindows, groupWindows, today });
  const sliceCtx = { groupWindows, paddockWindows, memberships, animals, animalClasses, animalWeightRecords };
  const rateCtx = { memberships, animals, animalClasses: classMap, animalWeightRecords };
  const touchedEventIds = [...new Set(locPws.map(pw => pw.eventId))];

  let nKg = 0, pKg = 0, kKg = 0, manure = 0;
  let knownSlices = 0, unknownSlices = 0;
  let pendingDays = 0;

  // Manure × s, day by day (brief §4.1). The manure slice is the Locations NPK loop's:
  // strips with hours on the day, the hour-then-area strip share, one window per
  // group per event-day, the cross-event keep and per-day class rates.
  for (const date of eachDate(windowStart, through)) {
    for (const eventId of touchedEventIds) {
      const event = eventsById.get(eventId);
      if (!event) continue;
      const eventStart = deriveEventStartDate(event.id, { paddockWindows, groupWindows, event }) || event.dateIn;
      if (!eventStart) continue;
      const decorated = { id: event.id, dateIn: eventStart, dateOut: event.dateOut ?? null };
      const isCloseDate = !!(event.dateOut && date === event.dateOut);
      if (!eventOpenOn(decorated, date) && !isCloseDate) continue;
      const closeTime = isCloseDate
        ? resolveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows })
        : undefined;
      const eventOpen = paddockWindowsWithHoursOnDate(paddockWindows, {
        eventId, date, dateOut: event.dateOut ?? null, closeTime: closeTime ?? null,
      });
      if (!eventOpen.some(isMine)) continue;
      const share = stripShareForLocation(eventOpen, location.id, locationsById, {
        date, dateOut: event.dateOut ?? null, closeTime: closeTime ?? null,
      });
      if (!(share > 0)) continue;
      const slices = eventDaySlices({ event, date, today, crossKeep, closeTime, ctx: sliceCtx });
      if (!slices.length) continue;
      let dn = 0, dp = 0, dk = 0, known = 0, unknown = 0;
      for (const slice of slices) {
        if (!slice.known) { unknown += 1; continue; }
        const r = depositOfSlice(slice, { date, ctx: rateCtx });
        dn += r.nKg * share;
        dp += r.pKg * share;
        dk += r.kKg * share;
        known += 1;
      }
      // s(E, L, d): flagged-only day and L one of the flagged windows → 1; else the
      // event-day stored share. A "no check yet" day counts as pending only while the
      // event is open (OI-0285 B, as Locations); on a closed event it is unknown.
      const raw = allocFor(event).byDate.get(date);
      const day = raw ? { ...raw, pendingCheck: !!raw.pendingCheck && !event.dateOut } : null;
      const isFlaggedWindow = !!raw?.noPastureOnly && (raw.flagged || []).some(isMine);
      const { s, state } = storedShareOfDay(day, { isFlaggedWindow });
      if (state === 'unknown') {
        // Zp: an unknown-hay day adds nothing and its known slices stop counting as known.
        unknownSlices += known + unknown;
        continue;
      }
      if (state === 'pending' && known > 0) pendingDays += 1;
      knownSlices += known;
      unknownSlices += unknown;
      manure += dn + dp + dk;
      nKg += dn * s;
      pKg += dp * s;
      kKg += dk * s;
    }
  }

  // Stored % of DMI (display only): the Locations paddock shares; flagged-only days
  // count the day's need as stored (100% stored feed, even with hay unknown).
  let storedDm = 0, pastureDm = 0;
  for (const eventId of touchedEventIds) {
    const event = eventsById.get(eventId);
    if (!event) continue;
    const alloc = allocFor(event);
    for (const date of alloc.dates) {
      if (date < windowStart || date > through) continue;
      const day = alloc.byDate.get(date);
      if (!day) continue;
      const pool = day.noPastureOnly ? (day.flagged || []) : (day.grazing || []);
      let share = 0;
      for (const pw of pool) if (isMine(pw)) share += day.shareByPw.get(pw.id) || 0;
      if (!(share > 0)) continue;
      if (!(day.need > 0) && !(day.hay > 0)) continue;
      if (day.noPastureOnly) { storedDm += day.need * share; continue; }
      if (day.kind === 'unknown' && !(day.pendingCheck && !event.dateOut)) continue;
      storedDm += day.hay * share;
      pastureDm += day.pasture * share;
    }
  }

  const leftover = residualCredit(location.id, {
    windowStart, windowEnd: through, events, feedChecks, feedCheckItems, batches, feedTypes, forageTypes, batchNutritionalProfiles,
  });

  const hasKnown = knownSlices > 0;
  const hasUnknown = unknownSlices > 0;
  const isKnown = hasKnown || !hasUnknown;
  const ha = areaHa(location);
  const npk = nKg + pKg + kKg;
  const dash = (leftover.counted || 0) === 0 && (leftover.skipped || 0) > 0;
  const resN = leftover.nKg;
  const resP = leftover.pKg;
  const resK = leftover.kKg;
  const resSum = resN + resP + resK;
  result.importedNKg = isKnown ? nKg : null;
  result.importedPKg = isKnown ? pKg : null;
  result.importedKKg = isKnown ? kKg : null;
  result.importedNpkKg = isKnown ? npk : null;
  result.importedNpkPerHa = isKnown && ha != null ? npk / ha : null;
  result.manureNpkKg = isKnown ? manure : null;
  result.partial = hasKnown && hasUnknown;
  result.unknown = !isKnown;
  result.feedCheckNeeded = pendingDays > 0;
  result.storedFeedDmKg = storedDm;
  result.pastureDmKg = pastureDm;
  result.storedPctOfDmi = storedDm + pastureDm > 0 ? (storedDm / (storedDm + pastureDm)) * 100 : null;
  result.leftoverNpkKg = resSum;
  result.leftoverSkipped = leftover.skipped;
  result.residualNKg = dash ? null : resN;
  result.residualPKg = dash ? null : resP;
  result.residualKKg = dash ? null : resK;
  result.residualNpkKg = dash ? null : resSum;
  result.residualDash = dash;
  result.residualSkipped = leftover.skipped;
  result.residualSource = leftover.source;
  result.residualDefaultKinds = leftover.defaultKinds;
  if (isKnown) {
    const tN = nKg + resN;
    const tP = pKg + resP;
    const tK = kKg + resK;
    const tSum = tN + tP + tK;
    result.totalNKg = tN;
    result.totalPKg = tP;
    result.totalKKg = tK;
    result.totalNpkKg = tSum;
    result.totalNpkPerHa = ha != null ? tSum / ha : null;
  } else {
    result.totalNKg = null;
    result.totalPKg = null;
    result.totalKKg = null;
    result.totalNpkKg = null;
    result.totalNpkPerHa = null;
  }
  return result;
}

/** MAP-4 for a set of locations (the registered fn): { byLocation }. Ineligible ones come back as such. */
export function computeImportedFertilityAll(locations = [], ctx = {}) {
  const today = ctx.today || getLocalTodayStr();
  const byLocation = new Map();
  for (const loc of locations || []) {
    byLocation.set(loc.id, computeImportedFertility(loc, { ...ctx, today, locations: ctx.locations || locations }));
  }
  return { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today, byLocation };
}

const byValueThenName = (a, b) => (a.totalNpkPerHa - b.totalNpkPerHa)
  || String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' })
  || String(a.locationId).localeCompare(String(b.locationId));

/**
 * MAP-4 for the map: every row, its status and its tan bin (brief §5.2 A: relative
 * quintiles over the known eligible paddocks, quintileBins unchanged; fewer than five
 * known → one bin per paddock). status: 'known' | 'unknown' (No data) | 'noAcreage'.
 * @returns {{ windowStart, windowEnd, today, emptyRange: boolean, byLocation: Map, bins: object[],
 *   cuts: number[]|null, knownCount: number }}
 */
export function computeImportedFertilityMap(locations, ctx, win) {
  const today = win.today || getLocalTodayStr();
  const { windowStart, windowEnd } = win;
  const empty = !isIso(windowStart) || !isIso(windowEnd) || windowEnd < windowStart;
  const byLocation = new Map();
  const rows = [];
  const importedAllocs = new Map();
  for (const loc of locations || []) {
    const row = empty
      ? emptyResult(loc, isManagementLocation(loc))
      : computeImportedFertility(loc, { ...ctx, locations: ctx?.locations || locations, windowStart, windowEnd, today, importedAllocs });
    row.status = !row.eligible ? 'ineligible' : (row.unknown ? 'unknown' : (row.hasArea ? 'known' : 'noAcreage'));
    row.bin = null;
    byLocation.set(loc.id, row);
    rows.push(row);
  }
  const known = empty ? [] : rows.filter(r => r.status === 'known');
  const sorted = [...known].sort(byValueThenName);
  const values = sorted.map(r => r.totalNpkPerHa);
  const binOf = quintileBins(values);
  const bins = [];
  sorted.forEach((r, i) => {
    r.bin = binOf[i];
    let b = bins[r.bin];
    if (!b) { b = { index: r.bin, color: IMPORTED_BIN_COLORS[r.bin], min: r.totalNpkPerHa, max: r.totalNpkPerHa, count: 0 }; bins[r.bin] = b; }
    b.min = Math.min(b.min, r.totalNpkPerHa);
    b.max = Math.max(b.max, r.totalNpkPerHa);
    b.count += 1;
  });
  return {
    windowStart, windowEnd, today, emptyRange: empty, byLocation,
    bins: bins.filter(Boolean), cuts: values.length >= 5 ? quintileCuts(values) : null, knownCount: known.length,
  };
}

registerCalc({
  name: 'MAP-4',
  primitives: ['npk.deposition', 'npk.storedShare', 'npk.residualCredit', 'windows.span', 'animal.bwDays', 'area.share', 'time.calendar'],
  title: 'Imported Fertility by Paddock',
  category: 'map',
  description: 'Fertility brought onto a paddock with stored feed over a date range: manure N + P + K × the stored-feed share of intake, plus leftover-hay NPK, added up day by day, per area',
  formula: 'for each farm-local day d in [windowStart, min(windowEnd, today)] and each event E open on the paddock L: M = manure N + P + K on L that day (NPK-1 per present group slice × the hour-then-area strip share of all E\'s windows with hours that day, as the Locations NPK loop); s = npk.storedShare on E\'s F1 allocation day record (flagged-only day and L flagged → 1; else min(1, hay ÷ (hay + pasture)); open event with hay out and no check yet → 0; unknown hay → day unknown, adds nothing, partial); Livestock = Σ M × s; Residual = residualCredit over every event on the paddock (hay-kind default % when the batch and feed type have no test; a skipped reading adds 0); Residual is null when nothing was counted and at least one reading was skipped; Total = Livestock + Residual (skipped residual counts as 0); shaded value = Total ÷ area_hectares; stored % of DMI = Σ stored DM ÷ Σ (stored + pasture DM) on L (flagged-only days count the need as stored); no known livestock slice and at least one unknown → Livestock and Total null (No data) even if Residual exists',
  source: 'GTHO rule',
  ruling: 'session_briefs/OI-0306_IMPORTED_FERTILITY_MAP_2026-12-10.md §4 (Tim t2135u, t2136u, t2138u); V2_CALCULATION_SPEC.md §4.13 MAP-4',
  specRef: 'V2_CALCULATION_SPEC.md §4.13',
  screens: ['map'],
  connector: { tools: ['paddock_imported_fertility'] },
  notes: 'Gradient view beside the unchanged binary Bale-grazed view (MAP-2). Same manure slice as Locations and MAP-3, same F1 allocation as MAP-1 and MAP-2; no new rates, allocation or price. Map shading: five relative quintile bins of Total (Livestock + Residual) per area, in the stored-feed tan (darker = more).',
  inputs: [
    { name: 'locations', type: 'object[]', unit: 'locations' },
    { name: 'ctx', type: 'object', unit: 'store rows (events, windows, animals, weights, feed entries, checks, batches, profiles, forage types) + windowStart, windowEnd, today' },
  ],
  output: { type: 'object', shape: '{ byLocation: Map<id, { eligible, importedNKg, importedPKg, importedKKg, importedNpkKg, importedNpkPerHa, residualNKg, residualPKg, residualKKg, residualNpkKg, totalNKg, totalPKg, totalKKg, totalNpkKg, totalNpkPerHa, storedPctOfDmi, storedFeedDmKg, pastureDmKg, baleDays, leftoverNpkKg, leftoverSkipped, residualSource, residualDefaultKinds, residualDash, partial, unknown, hasArea, areaHectares }> }', unit: 'kg elemental; kg/ha (canonical); %; kg DM; days' },
  example: {
    inputs: {
      locations: [{ id: 'L1', name: 'L1', type: 'land', landUse: 'pasture', areaHectares: 4 }],
      ctx: {
        events: [{ id: 'ev1', dateOut: '2026-10-11' }],
        paddockWindows: [{ id: 'pw-ev1', eventId: 'ev1', locationId: 'L1', dateOpened: '2026-10-01', dateClosed: '2026-10-11', areaPct: 100, noPasture: true }],
        groupWindows: [{ id: 'gw-ev1', eventId: 'ev1', groupId: 'g1', dateJoined: '2026-10-01', dateLeft: '2026-10-11', headCount: 2, avgWeightKg: 453.6 }],
        memberships: [
          { id: 'm-g1-0', animalId: 'g1-0', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-1', animalId: 'g1-1', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
        ],
        animals: [
          { id: 'g1-0', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-1', classId: 'ac1', archived: false, status: 'active' },
        ],
        animalClasses: [{ id: 'ac1', species: 'beef_cattle', dmiPct: 2.5, excretionNRate: 0.15, excretionPRate: 0.04, excretionKRate: 0.14 }],
        animalWeightRecords: [
          { animalId: 'g1-0', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-1', weightKg: 453.6, recordedAt: '2026-09-01' },
        ],
        locations: [{ id: 'L1', name: 'L1', type: 'land', landUse: 'pasture', areaHectares: 4 }],
        feedEntries: [],
        feedChecks: [],
        feedCheckItems: [],
        batches: [],
        feedTypes: [],
        batchNutritionalProfiles: [],
        windowStart: '2026-10-01',
        windowEnd: '2026-11-24',
        today: '2026-11-24',
      },
    },
    output: {
      byLocation: { L1: { importedNKg: 1.36, importedNpkKg: 2.99, importedNpkPerHa: 0.75, storedPctOfDmi: 100, baleDays: 10, partial: false } },
    },
  },
  fn: computeImportedFertilityAll,
});
