/**
 * @file MAP-3 (#533 Part D) — bale-grazing NPK by paddock (V2_CALCULATION_SPEC.md §4.13).
 * N, P and K deposited on a paddock on its MAP-2 baleDays, plus leftover-hay NPK
 * from those events' close readings. Wraps the same primitives `computeLocationMetrics`
 * uses (NPK-1 per group-day, acre share of every open window, residual R1). Hay DM
 * and hay % never enter. No new rates, allocation or price. Compute-on-read, pure.
 * No schema, migration or RLS.
 */
import { registerCalc, getCalcByName } from '../utils/calc-registry.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { openPaddockWindowsOnDate, baleGrazedDays } from './location-type.js';
import {
  getLiveWindowHeadCount,
  getLiveWindowAvgWeight,
  groupDayExcretionRates,
} from './window-helpers.js';
import { DEFAULT_EXCRETION_RATES } from './excretion-defaults.js';
import {
  isManagementLocation,
  acreShareInPool,
  groupPresenceFractionOnDate,
  residualFeedNpkForLocation,
} from '../features/events/rotation-calendar/location-metrics.js';

const isFlagged = (pw) => !!pw?.noPasture;

function emptyResult(location, eligible) {
  const area = location?.areaHectares ?? null;
  return {
    locationId: location?.id ?? null,
    eligible,
    baleDays: eligible ? 0 : null,
    nKg: eligible ? 0 : null,
    pKg: eligible ? 0 : null,
    kKg: eligible ? 0 : null,
    nPerHa: null,
    pPerHa: null,
    kPerHa: null,
    npkPartial: false,
    residualNpkSkippedNoPct: eligible ? 0 : null,
    residualNpkSkippedNoWeightDm: eligible ? 0 : null,
    areaHectares: area,
  };
}

function classMapOf(animalClasses) {
  return Array.isArray(animalClasses)
    ? Object.fromEntries((animalClasses || []).map(c => [c.id, c]))
    : (animalClasses || {});
}

/**
 * Events that have at least one flagged window on this paddock (any date).
 * With `eventId`, that event only — and only if it is flagged here.
 */
function flaggedEventsForLocation(events, paddockWindows, locationId, eventId) {
  const flaggedIds = new Set(
    (paddockWindows || [])
      .filter(pw => pw.locationId === locationId && isFlagged(pw) && (!eventId || pw.eventId === eventId))
      .map(pw => pw.eventId),
  );
  return (events || []).filter(e => flaggedIds.has(e.id));
}

/**
 * MAP-3 for one location over [windowStart, windowEnd] (clipped at `today`).
 * With `eventId`, only that event's flagged days and leftover hay, still clipped
 * to the ctx window (event detail should pass the event's life as the window).
 * @returns {{ eligible: boolean, baleDays: number|null, nKg: number|null, pKg: number|null,
 *   kKg: number|null, nPerHa: number|null, pPerHa: number|null, kPerHa: number|null,
 *   npkPartial: boolean, residualNpkSkippedNoPct: number|null, residualNpkSkippedNoWeightDm: number|null,
 *   areaHectares: number|null }}
 */
export function computeBaleNpk(location, ctx = {}, { eventId = null } = {}) {
  if (!isManagementLocation(location, { includeArchived: false })) return emptyResult(location, false);
  const {
    windowStart,
    windowEnd,
    today = getLocalTodayStr(),
    events = [],
    paddockWindows = [],
    groupWindows = [],
    memberships = [],
    animals = [],
    animalClasses = [],
    animalWeightRecords = [],
    locations = [],
    feedChecks = [],
    feedCheckItems = [],
    batches = [],
    feedTypes = [],
    batchNutritionalProfiles = [],
  } = ctx;
  const result = emptyResult(location, true);
  if (!location?.id || !windowStart || !windowEnd) return result;

  const locPws = (paddockWindows || []).filter(pw => pw.locationId === location.id);
  const dayPws = eventId ? locPws.filter(pw => pw.eventId === eventId) : locPws;
  const flaggedDays = baleGrazedDays(dayPws, location.id, { windowStart, windowEnd, today });
  result.baleDays = flaggedDays.size;
  if (!flaggedDays.size) return result;

  const locationsById = new Map((locations || []).map(l => [l.id, l]));
  const eventsById = new Map((events || []).map(e => [e.id, e]));
  const classMap = classMapOf(animalClasses);
  const npk1 = getCalcByName('NPK-1');
  const through = windowEnd > today ? today : windowEnd;

  let nKg = 0;
  let pKg = 0;
  let kKg = 0;
  let npkKnownSlices = 0;
  let npkUnknownSlices = 0;

  for (const date of flaggedDays) {
    const openHere = openPaddockWindowsOnDate(dayPws, { date });
    const eventIdsToday = new Set();
    for (const pw of openHere) if (isFlagged(pw)) eventIdsToday.add(pw.eventId);

    for (const evId of eventIdsToday) {
      const event = eventsById.get(evId);
      if (!event) continue;
      const eventOpen = openPaddockWindowsOnDate(paddockWindows, { eventId: evId, date });
      if (!eventOpen.some(pw => isFlagged(pw) && pw.locationId === location.id)) continue;
      const npkShare = acreShareInPool(eventOpen, location.id, locationsById);
      if (!(npkShare > 0)) continue;

      const evGws = (groupWindows || []).filter(gw => gw.eventId === evId);
      for (const gw of evGws) {
        const frac = groupPresenceFractionOnDate(gw, date, {
          eventDateOut: event.dateOut,
          eventTimeOut: event.timeOut,
          throughDate: today,
        });
        if (!(frac > 0)) continue;
        const now = gw.dateLeft || event.dateOut || today;
        const liveHead = getLiveWindowHeadCount(gw, { memberships, animals, now });
        if (!(liveHead > 0)) continue;
        const liveAvg = getLiveWindowAvgWeight(gw, {
          memberships, animals, animalClasses, animalWeightRecords, now,
        });
        const exc = groupDayExcretionRates(
          gw, date, { memberships, animals, animalClasses: classMap, animalWeightRecords }, DEFAULT_EXCRETION_RATES,
        );
        if (npk1 && liveAvg > 0) {
          const r = npk1.fn({
            headCount: liveHead,
            avgWeightKg: liveAvg,
            days: frac,
            excretionNRate: exc.n,
            excretionPRate: exc.p,
            excretionKRate: exc.k,
          });
          nKg += (r.nKg ?? 0) * npkShare;
          pKg += (r.pKg ?? 0) * npkShare;
          kKg += (r.kKg ?? 0) * npkShare;
          npkKnownSlices += 1;
        } else if (liveHead > 0 && !(liveAvg > 0)) {
          npkUnknownSlices += 1;
        }
      }
    }
  }

  const residualEvents = flaggedEventsForLocation(events, paddockWindows, location.id, eventId);
  const residual = residualFeedNpkForLocation(location.id, {
    windowStart,
    windowEnd: through,
    events: residualEvents,
    feedChecks,
    feedCheckItems,
    batches,
    feedTypes,
    batchNutritionalProfiles,
  });
  nKg += residual.nKg;
  pKg += residual.pKg;
  kKg += residual.kKg;

  // Zp, same rule as Locations: known slices sum and npkPartial when some are
  // unknown; "—" only when no slice was known and at least one was unknown.
  // Known none (no group on the counted days) is 0, not null. OI-0276 skipped
  // leftover hay adds 0 and never blanks a known total.
  const npkHasKnown = npkKnownSlices > 0;
  const npkHasUnknown = npkUnknownSlices > 0;
  const npkPartial = npkHasKnown && npkHasUnknown;
  const npkKnown = npkHasKnown || !npkHasUnknown;
  result.nKg = npkKnown ? nKg : null;
  result.pKg = npkKnown ? pKg : null;
  result.kKg = npkKnown ? kKg : null;
  result.npkPartial = npkPartial;
  result.residualNpkSkippedNoPct = residual.skippedNoPct;
  result.residualNpkSkippedNoWeightDm = residual.skippedNoWeightDm;
  const area = Number(location.areaHectares);
  const hasArea = Number.isFinite(area) && area > 0;
  result.nPerHa = hasArea && npkKnown ? nKg / area : null;
  result.pPerHa = hasArea && npkKnown ? pKg / area : null;
  result.kPerHa = hasArea && npkKnown ? kKg / area : null;
  return result;
}

export function computeBaleNpkAll(locations = [], ctx = {}) {
  const today = ctx.today || getLocalTodayStr();
  const byLocation = new Map();
  for (const loc of locations || []) {
    if (!isManagementLocation(loc)) continue;
    byLocation.set(loc.id, computeBaleNpk(loc, { ...ctx, today, locations: ctx.locations || locations }));
  }
  return { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today, byLocation };
}

registerCalc({
  name: 'MAP-3',
  category: 'map',
  description: 'N, P and K deposited on a paddock on its bale-grazed days, plus leftover-hay NPK from those events\' close readings',
  formula: 'counted days = MAP-2 baleGrazedDays (optional eventId restricts to that event); Source 1 manure = Σ over those days, each flagged event, each present group: NPK-1(head, live avg weight, TIM-3 fraction, group-day class rates) × acre share of all open windows of that event (Mx1); unknown-weight slices are Zp partial, not 0; Source 2 = residualFeedNpkForLocation over events with a flagged window on the paddock (only when baleDays > 0); nKg = Source 1 + Source 2; hay DM × hay % is not a source; baleDays 0 → nKg=pKg=kKg=0 and per-area null; no known slice and at least one unknown → null; per-area = kg ÷ area_hectares (null without area)',
  source: 'session_briefs/ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md Part D (Tim t1871s7479, Np0); V2_CALCULATION_SPEC.md §4.13 MAP-3',
  notes: 'Wraps the Locations NPK primitives; no new rates, allocation or price. Mixed days count by area share. MAP-1, MAP-2 and computeLocationMetrics are unchanged.',
  inputs: [
    { name: 'locations', type: 'object[]', unit: 'locations' },
    { name: 'ctx', type: 'object', unit: 'store rows (events, windows, animals, weights, feed checks, batches, profiles)' },
    { name: 'eventId', type: 'string|null', unit: 'optional; event view' },
  ],
  output: { type: 'object', shape: '{ byLocation: Map<id, { baleDays, nKg, pKg, kKg, nPerHa, pPerHa, kPerHa, npkPartial, residualNpkSkippedNoPct, residualNpkSkippedNoWeightDm, areaHectares }> }', unit: 'days; kg elemental; kg/ha (canonical)' },
  fn: computeBaleNpkAll,
});
