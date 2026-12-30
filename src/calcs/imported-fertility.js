/**
 * @file MAP-4 (OI-0306) — imported fertility by paddock (V2_CALCULATION_SPEC.md §4.13).
 * The fertility stored feed brought onto a paddock over a date range: Σ over days and
 * events of the manure N + P + K deposited on the paddock that day (the same slice and
 * strip share as the Locations NPK loop) × the stored-feed share of that day's intake
 * (npk.storedShare on the event-wide F1 allocation day record), ÷ the paddock's area.
 * Leftover hay at close readings is Residual. Total is Livestock plus Residual
 * (a skipped residual counts as 0 and never blanks). Net is the bought share of
 * Livestock and Residual, plus product fertilizer and own hay moved in, minus
 * hay harvested from the field. Net per area is the shaded value, on a diverging
 * red/green scale. Compute-on-read, pure (the caller passes the store rows in
 * ctx). No schema, migration or RLS.
 * Brief: session_briefs/OI-0306_IMPORTED_FERTILITY_MAP_2026-12-10.md.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { passMemo, ref, metricsPassActive } from './metrics-memo.js';
import { baleGrazedDays } from './location-type.js';
import { TOP10_COLORS } from './map-heat.js';
import { buildNutrientLedger, isNutrientFlowEligible, netScaleS } from './nutrient-flow.js';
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
import { trampleCredit } from './primitives/trample-credit.js';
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
    trampleNKg: zero,
    tramplePKg: zero,
    trampleKKg: zero,
    trampleNpkKg: zero,
    trampleNpkPerHa: eligible && ha != null ? 0 : null,
    trampleDash: false,
    tramplePartial: false,
    trampleSkipped: zero,
    trampleSkippedNoPreGraze: zero,
    trampleSkippedNoForageDensity: zero,
    trampleSkippedNoArea: zero,
    trampleSource: eligible ? 'none' : null,
    trampleDefaultKinds: eligible ? [] : null,
    totalNKg: zero,
    totalPKg: zero,
    totalKKg: zero,
    totalNpkKg: zero,
    totalNpkPerHa: eligible && ha != null ? 0 : null,
    manureNpkKg: zero,
    livestockBoughtNKg: zero,
    livestockBoughtPKg: zero,
    livestockBoughtKKg: zero,
    livestockBoughtNpkKg: zero,
    livestockBoughtNpkPerHa: eligible && ha != null ? 0 : null,
    residualBoughtNKg: zero,
    residualBoughtPKg: zero,
    residualBoughtKKg: zero,
    residualBoughtNpkKg: zero,
    residualBoughtNpkPerHa: eligible && ha != null ? 0 : null,
    fertilizerNKg: zero,
    fertilizerPKg: zero,
    fertilizerKKg: zero,
    fertilizerNpkKg: zero,
    fertilizerNpkPerHa: eligible && ha != null ? 0 : null,
    transferredInNKg: zero,
    transferredInPKg: zero,
    transferredInKKg: zero,
    transferredInNpkKg: zero,
    transferredInNpkPerHa: eligible && ha != null ? 0 : null,
    transferredOutNKg: zero,
    transferredOutPKg: zero,
    transferredOutKKg: zero,
    transferredOutNpkKg: zero,
    transferredOutNpkPerHa: eligible && ha != null ? 0 : null,
    ownHayInNKg: zero,
    ownHayInPKg: zero,
    ownHayInKKg: zero,
    ownHayInNpkKg: zero,
    ownHayInNpkPerHa: eligible && ha != null ? 0 : null,
    manureSpreadInNKg: zero,
    manureSpreadInPKg: zero,
    manureSpreadInKKg: zero,
    manureSpreadInNpkKg: zero,
    manureSpreadInNpkPerHa: eligible && ha != null ? 0 : null,
    manureHauledInNKg: zero,
    manureHauledInPKg: zero,
    manureHauledInKKg: zero,
    manureHauledInNpkKg: zero,
    manureHauledInNpkPerHa: eligible && ha != null ? 0 : null,
    manureSkipped: eligible ? 0 : null,
    netNKg: zero,
    netPKg: zero,
    netKKg: zero,
    netNpkKg: zero,
    netNpkPerHa: eligible && ha != null ? 0 : null,
    harvestSkipped: eligible ? 0 : null,
    fertilizerSkipped: eligible ? 0 : null,
    netPartial: eligible ? false : null,
    livestockLinePartial: false,
    fertilizerPartial: false,
    transferredOutPartial: false,
    transferredInPartial: false,
    shadeV: null,
    shadeT: null,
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
  const todayGiven = ctx.today || getLocalTodayStr();
  const ledger = ctx.ledger || buildNutrientLedger({ ...ctx, today: todayGiven });
  if (!isNutrientFlowEligible(location, ledger)) return emptyResult(location, false);
  const {
    windowStart, windowEnd, today = todayGiven,
    events = [], paddockWindows = [], groupWindows = [], memberships = [], animals = [],
    animalClasses = [], animalWeightRecords = [], calvingRecords = [], animalLactationPeriods = [],
    locations = [], feedEntries = [], feedChecks = [], feedCheckItems = [], batches = [], feedTypes = [],
    forageTypes = [],
    observations = [], batchNutritionalProfiles = [], linkEvents = null,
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
  let boughtN = 0, boughtP = 0, boughtK = 0;
  let ownN = 0, ownP = 0, ownK = 0;
  let knownSlices = 0, unknownSlices = 0;
  let pendingDays = 0;
  let compositionPartial = false;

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
      const dayShare = ledger.sharesFor(event, allocFor(event)).get(date) || { share: 0, partial: false };
      const own = dayShare.share;
      if (dayShare.partial && s > 0) compositionPartial = true;
      nKg += dn * s;
      pKg += dp * s;
      kKg += dk * s;
      boughtN += dn * s * (1 - own);
      boughtP += dp * s * (1 - own);
      boughtK += dk * s * (1 - own);
      ownN += dn * s * own;
      ownP += dp * s * own;
      ownK += dk * s * own;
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
    windowStart, windowEnd: through, events, feedChecks, feedCheckItems, feedEntries, batches, feedTypes, forageTypes, batchNutritionalProfiles,
  });
  const trample = trampleCredit(location.id, {
    location, windowStart, windowEnd: through, paddockWindows, observations, forageTypes,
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
  const trDash = (trample.counted || 0) === 0 && (trample.skipped || 0) > 0;
  const trPartial = (trample.counted || 0) > 0 && (trample.skipped || 0) > 0;
  const trN = trample.nKg;
  const trP = trample.pKg;
  const trK = trample.kKg;
  const trSum = trN + trP + trK;
  result.trampleNKg = trDash ? null : trN;
  result.tramplePKg = trDash ? null : trP;
  result.trampleKKg = trDash ? null : trK;
  result.trampleNpkKg = trDash ? null : trSum;
  result.trampleNpkPerHa = !trDash && ha != null ? trSum / ha : null;
  result.trampleDash = trDash;
  result.tramplePartial = trPartial;
  result.trampleSkipped = trample.skipped;
  result.trampleSkippedNoPreGraze = trample.skippedNoPreGraze;
  result.trampleSkippedNoForageDensity = trample.skippedNoForageDensity;
  result.trampleSkippedNoArea = trample.skippedNoArea;
  result.trampleSource = trample.source;
  result.trampleDefaultKinds = trample.defaultKinds;
  const resSplit = ledger.splitResidual(dash ? [] : (leftover.readings || []));
  const productFert = ledger.fertilizerByLocation.get(location.id) || { n: 0, p: 0, k: 0, skipped: 0 };
  const hauled = ledger.manureHauledByLocation?.get(location.id) || { n: 0, p: 0, k: 0, skipped: 0 };
  const spreadIn = ledger.manureSpreadByLocation?.get(location.id) || { n: 0, p: 0, k: 0, skipped: 0 };
  const fert = {
    n: productFert.n + hauled.n, p: productFert.p + hauled.p, k: productFert.k + hauled.k,
    skipped: productFert.skipped + hauled.skipped,
  };
  const harv = ledger.harvestByLocation.get(location.id) || { n: 0, p: 0, k: 0, skipped: 0 };
  const fertPartial = fert.skipped > 0;
  const harvPartial = harv.skipped > 0;
  const spreadPartial = spreadIn.skipped > 0;
  const resPartial = !!resSplit.partial;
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
    const rbN = dash ? 0 : resSplit.boughtN;
    const rbP = dash ? 0 : resSplit.boughtP;
    const rbK = dash ? 0 : resSplit.boughtK;
    const ownInN = ownN + (dash ? 0 : resSplit.ownN);
    const ownInP = ownP + (dash ? 0 : resSplit.ownP);
    const ownInK = ownK + (dash ? 0 : resSplit.ownK);
    const inN = ownInN + spreadIn.n;
    const inP = ownInP + spreadIn.p;
    const inK = ownInK + spreadIn.k;
    const netN = boughtN + rbN + fert.n + inN - harv.n + trN;
    const netP = boughtP + rbP + fert.p + inP - harv.p + trP;
    const netK = boughtK + rbK + fert.k + inK - harv.k + trK;
    const setTrio = (prefix, n, p, k, { nullable = false } = {}) => {
      const sum = n + p + k;
      result[prefix + 'NKg'] = nullable ? null : n;
      result[prefix + 'PKg'] = nullable ? null : p;
      result[prefix + 'KKg'] = nullable ? null : k;
      result[prefix + 'NpkKg'] = nullable ? null : sum;
      result[prefix + 'NpkPerHa'] = !nullable && ha != null ? sum / ha : null;
    };
    setTrio('livestockBought', boughtN, boughtP, boughtK);
    setTrio('residualBought', rbN, rbP, rbK, { nullable: dash });
    setTrio('fertilizer', fert.n, fert.p, fert.k);
    setTrio('ownHayIn', ownInN, ownInP, ownInK);
    setTrio('manureSpreadIn', spreadIn.n, spreadIn.p, spreadIn.k);
    setTrio('manureHauledIn', hauled.n, hauled.p, hauled.k);
    setTrio('transferredIn', inN, inP, inK);
    setTrio('transferredOut', harv.n, harv.p, harv.k);
    setTrio('net', netN, netP, netK);
    result.harvestSkipped = harv.skipped;
    result.fertilizerSkipped = fert.skipped;
    result.manureSkipped = (hauled.skipped || 0) + (spreadIn.skipped || 0);
    result.livestockLinePartial = !!(result.partial || compositionPartial);
    result.fertilizerPartial = fertPartial;
    result.transferredOutPartial = harvPartial;
    result.transferredInPartial = compositionPartial || resPartial || spreadPartial;
    result.netPartial = !!(result.partial || compositionPartial || resPartial || fertPartial || harvPartial || spreadPartial || trample.skipped > 0);
  } else {
    result.totalNKg = null;
    result.totalPKg = null;
    result.totalKKg = null;
    result.totalNpkKg = null;
    result.totalNpkPerHa = null;
    for (const prefix of ['livestockBought', 'residualBought', 'fertilizer', 'ownHayIn', 'manureSpreadIn', 'manureHauledIn', 'transferredIn', 'transferredOut', 'net']) {
      result[prefix + 'NKg'] = null;
      result[prefix + 'PKg'] = null;
      result[prefix + 'KKg'] = null;
      result[prefix + 'NpkKg'] = null;
      result[prefix + 'NpkPerHa'] = null;
    }
    result.harvestSkipped = null;
    result.fertilizerSkipped = null;
    result.manureSkipped = null;
    result.netPartial = null;
    result.livestockLinePartial = false;
    result.fertilizerPartial = false;
    result.transferredOutPartial = false;
    result.transferredInPartial = false;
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

/**
 * MAP-4 for the map. status: 'known' | 'unknown' (No data) | 'noAcreage' | 'ineligible'.
 * Shading is the signed Net per hectare. scaleS is the 95th percentile of |shadeV|
 * over eligible known paddocks. bins and cuts stay empty: the tan ramp is not used.
 */
export function computeImportedFertilityMap(locations, ctx, win) {
  const today = win.today || getLocalTodayStr();
  const { windowStart, windowEnd } = win;
  const empty = !isIso(windowStart) || !isIso(windowEnd) || windowEnd < windowStart;
  const byLocation = new Map();
  const rows = [];
  const importedAllocs = new Map();
  const shared = { ...ctx, locations: ctx?.locations || locations, windowStart, windowEnd, today };
  const ledger = empty ? null : buildNutrientLedger(shared);
  for (const loc of locations || []) {
    const row = empty
      ? emptyResult(loc, isManagementLocation(loc))
      : computeImportedFertility(loc, { ...shared, importedAllocs, ledger });
    row.status = !row.eligible ? 'ineligible' : (row.unknown ? 'unknown' : (row.hasArea ? 'known' : 'noAcreage'));
    row.bin = null;
    byLocation.set(loc.id, row);
    rows.push(row);
  }
  const known = empty ? [] : rows.filter(r => r.status === 'known' && Number.isFinite(r.netNpkPerHa));
  const scaleS = netScaleS(known.map(r => r.netNpkPerHa));
  for (const row of known) {
    const v = row.netNpkPerHa;
    row.shadeV = v;
    row.shadeT = scaleS > 0 ? Math.min(1, Math.abs(v) / scaleS) : 0;
  }
  return {
    windowStart, windowEnd, today, emptyRange: empty, byLocation,
    bins: [], cuts: null, knownCount: known.length, scaleS,
  };
}

registerCalc({
  name: 'MAP-4',
  primitives: ['npk.deposition', 'npk.storedShare', 'npk.residualCredit', 'npk.trampleCredit', 'windows.span', 'animal.bwDays', 'area.share', 'time.calendar'],
  title: 'Net Nutrient Flow by Paddock',
  category: 'map',
  description: 'Net Nutrient Flow net balance of a paddock over a date range: bought stored-feed manure and leftover hay, plus fertilizer, own hay and spread manure moved in, minus hay harvested from the field, per area',
  formula: 'for each farm-local day d in [windowStart, min(windowEnd, today)] and each event E open on the paddock L: M = manure N + P + K on L that day (NPK-1 per present group slice × the hour-then-area strip share of all E\'s windows with hours that day, as the Locations NPK loop); s = npk.storedShare on E\'s F1 allocation day record (flagged-only day and L flagged → 1; else min(1, hay ÷ (hay + pasture)); open event with hay out and no check yet → 0; unknown hay → day unknown, adds nothing, partial); Livestock = Σ M × s; own share of that day is the demand-weighted own-DM share of the F1 hay spans (pool composition replay); Livestock bought = Σ M × s × (1 − own share) and Transferred in (livestock) = Σ M × s × own share; Residual = residualCredit (hay-kind default % when the batch and feed type have no test; a skipped reading adds 0); Residual is null when nothing was counted and at least one reading was skipped; a batch leftover is own when that batch has a harvest field row, a pool leftover uses the pool composition after the check; Residual bought + Transferred in (residual) = Residual; Total = Livestock + Residual (skipped residual counts as 0); Fertilizer = stamped product amendment_locations N/P/K plus hauled-in manure (typed batch with no confinement source, or a legacy manure amendment) with applied_at in the window; a null nutrient is skipped; Transferred in also adds manure spread from a confinement (capture batch or typed batch sourced from a confinement); Transferred out = harvest_event_fields of L whose harvest date is in the window (DM through feed.dmKg, percents through the batch / feed type / hay-kind chain); Net = Livestock bought + Residual bought + Fertilizer + Transferred in − Transferred out; shaded value = Net ÷ area_hectares; stored % of DMI = Σ stored DM ÷ Σ (stored + pasture DM) on L (flagged-only days count the need as stored); no known livestock slice and at least one unknown → Livestock, Total and Net null (No data) even if Residual, Fertilizer, manure or a harvest exists',
  source: 'GTHO rule',
  ruling: 'session_briefs/OI-0306_IMPORTED_FERTILITY_MAP_2026-12-10.md §4 (Tim t2135u, t2136u, t2138u); V2_CALCULATION_SPEC.md §4.13 MAP-4',
  specRef: 'V2_CALCULATION_SPEC.md §4.13',
  screens: ['map'],
  connector: { tools: ['paddock_imported_fertility'] },
  notes: 'Gradient view beside the unchanged binary Bale-grazed view (MAP-2). Same manure slice as Locations and MAP-3, same F1 allocation as MAP-1 and MAP-2; no new rates, allocation or price. Map shading: signed Net N+P+K per area, green #2E7D32 when positive, red #C62828 when negative, no colour at zero. Scale S is the 95th percentile of |Net per area| over known eligible paddocks (linear interpolation). Opacity 0.05 at t = 0 and 0.15 + 0.70 × t otherwise. A crop field is eligible on this layer when it has a harvest, product-fertilizer or manure row in the window.',
  inputs: [
    { name: 'locations', type: 'object[]', unit: 'locations' },
    { name: 'ctx', type: 'object', unit: 'store rows (events, windows, animals, weights, feed entries, checks, batches, profiles, forage types) + windowStart, windowEnd, today' },
  ],
  output: { type: 'object', shape: '{ byLocation: Map<id, { eligible, importedNKg, importedPKg, importedKKg, importedNpkKg, importedNpkPerHa, residualNKg, residualPKg, residualKKg, residualNpkKg, totalNKg, totalPKg, totalKKg, totalNpkKg, totalNpkPerHa, livestockBoughtNKg, residualBoughtNKg, fertilizerNKg, transferredInNKg, transferredOutNKg, netNKg, netPKg, netKKg, netNpkKg, netNpkPerHa, harvestSkipped, fertilizerSkipped, netPartial, storedPctOfDmi, storedFeedDmKg, pastureDmKg, baleDays, leftoverNpkKg, leftoverSkipped, residualSource, residualDefaultKinds, residualDash, partial, unknown, hasArea, areaHectares }> }', unit: 'kg elemental; kg/ha (canonical); %; kg DM; days' },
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
