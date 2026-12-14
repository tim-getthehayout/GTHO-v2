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
  applyGroupDayKeep,
} from './window-helpers.js';
import { DEFAULT_EXCRETION_RATES } from './excretion-defaults.js';
import {
  isManagementLocation,
  acreShareInPool,
  crossEventKeepFn,
  groupWindowsForEventDay,
  residualFeedNpkForLocation,
} from '../features/events/rotation-calendar/location-metrics.js';
import { deriveEventCloseTime } from './f1-close-allocation.js';
import { groupPresenceFractionOnDate, paddockWindowsWithHoursOnDate, paddockWindowSpanOnDate } from './primitives/windows.js';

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

  // Brief §3.6 E: MAP-3 uses the Locations close-day rule too. The event close
  // date is visited (even though baleGrazedDays is close-exclusive) and uses the
  // Ch1 pool and the derived close time, so an untimed close follows
  // DEFAULT_UNTIMED_TIME (12:00 noon, Tim card t2166s8658). `baleDays` itself
  // is unchanged.
  const npkDays = new Set(flaggedDays);
  for (const pw of dayPws) {
    if (!isFlagged(pw) || !pw.dateClosed) continue;
    const ev = eventsById.get(pw.eventId);
    if (ev?.dateOut && ev.dateOut === pw.dateClosed && pw.dateClosed >= windowStart && pw.dateClosed <= through) {
      npkDays.add(pw.dateClosed);
    } else if (pw.dateClosed >= windowStart && pw.dateClosed <= through && paddockWindowSpanOnDate(pw, pw.dateClosed)) {
      // Part B (set 2, B2): a mid-event (sub-move) close day adds its hours to
      // the NPK amount; it is not a bale day (baleGrazedDays stays close-exclusive).
      npkDays.add(pw.dateClosed);
    }
  }

  // Group overlap prevention (b): one window per group per instant across events.
  const crossKeep = crossEventKeepFn({ events: events || [], paddockWindows, groupWindows, today });
  for (const date of npkDays) {
    const openHere = openPaddockWindowsOnDate(dayPws, { date });
    const eventIdsToday = new Set();
    for (const pw of openHere) if (isFlagged(pw)) eventIdsToday.add(pw.eventId);
    // Close-day candidates: flagged windows of this location closing on the event close date.
    for (const pw of dayPws) {
      const ev = eventsById.get(pw.eventId);
      if (isFlagged(pw) && pw.dateClosed === date && ev && (ev.dateOut === date || paddockWindowSpanOnDate(pw, date))) eventIdsToday.add(pw.eventId);
    }

    for (const evId of eventIdsToday) {
      const event = eventsById.get(evId);
      if (!event) continue;
      const isCloseDate = !!(event.dateOut && date === event.dateOut);
      const closeTime = isCloseDate
        ? deriveEventCloseTime(evId, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows })
        : undefined;
      // Part B (set 2 wiring): amount site, strips with hours on the day.
      const eventOpen = paddockWindowsWithHoursOnDate(paddockWindows, {
        eventId: evId, date, dateOut: event.dateOut ?? null, closeTime: closeTime ?? null,
      });
      if (!eventOpen.some(pw => isFlagged(pw) && pw.locationId === location.id)) continue;
      // Ruling 7: the hour-then-area strip share, as Locations.
      const npkShare = acreShareInPool(eventOpen, location.id, locationsById, { date, dateOut: event.dateOut ?? null, closeTime: closeTime ?? null });
      if (!(npkShare > 0)) continue;

      // OI-0305 B: one window per group per event-day (same rule as Locations).
      // Dedupe before the presence fraction, the same order as Locations and
      // event NPK (Design #707 review at 9cb6e520, item a).
      const dayGws = groupWindowsForEventDay(groupWindows, evId, date, isCloseDate, {
        eventDateOut: event.dateOut ?? null, eventTimeOut: event.timeOut ?? null, throughDate: today,
      });
      for (const gw of dayGws) {
        const frac = applyGroupDayKeep(groupPresenceFractionOnDate(gw, date, {
          eventDateOut: event.dateOut,
          eventTimeOut: event.timeOut,
          throughDate: today,
          ...(isCloseDate ? { closeTime } : {}),
        }), crossKeep(gw, date));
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
  title: 'Bale-Grazing NPK by Paddock',
  category: 'map',
  description: 'N, P and K deposited on a paddock on its bale-grazed days, plus leftover-hay NPK from those events\' close readings',
  formula: 'counted days = MAP-2 baleGrazedDays (optional eventId restricts to that event); Source 1 manure = Σ over those days, each flagged event, each present group: NPK-1(head, live avg weight, TIM-3 fraction, group-day class rates) × acre share of all open windows of that event (Mx1); unknown-weight slices are Zp partial, not 0; Source 2 = residualFeedNpkForLocation over events with a flagged window on the paddock (only when baleDays > 0); nKg = Source 1 + Source 2; hay DM × hay % is not a source; baleDays 0 → nKg=pKg=kKg=0 and per-area null; no known slice and at least one unknown → null; per-area = kg ÷ area_hectares (null without area)',
  source: 'GTHO rule',
  ruling: 'session_briefs/ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md Part D (Tim t1871s7479, Np0); V2_CALCULATION_SPEC.md §4.13 MAP-3',
  specRef: 'V2_CALCULATION_SPEC.md §4.13',
  screens: ['map', 'locations', 'calendar', 'event'],
  connector: { planned: 'OI-0297 P2' },
  notes: 'Wraps the Locations NPK primitives; no new rates, allocation or price. Mixed days count by area share. MAP-1, MAP-2 and computeLocationMetrics are unchanged.',
  inputs: [
    { name: 'locations', type: 'object[]', unit: 'locations' },
    { name: 'ctx', type: 'object', unit: 'store rows (events, windows, animals, weights, feed checks, batches, profiles)' },
    { name: 'eventId', type: 'string|null', unit: 'optional; event view' },
  ],
  output: { type: 'object', shape: '{ byLocation: Map<id, { baleDays, nKg, pKg, kKg, nPerHa, pPerHa, kPerHa, npkPartial, residualNpkSkippedNoPct, residualNpkSkippedNoWeightDm, areaHectares }> }', unit: 'days; kg elemental; kg/ha (canonical)' },
  example: {
    inputs: {
      locations: [{ id: 'L1', name: 'L1', type: 'land', landUse: 'pasture', areaHectares: 4 }],
      ctx: {
        events: [{ id: 'ev1', dateOut: '2026-10-11' }],
        paddockWindows: [
          {
            id: 'pw-ev1',
            eventId: 'ev1',
            locationId: 'L1',
            dateOpened: '2026-10-01',
            dateClosed: '2026-10-11',
            areaPct: 100,
            noPasture: true,
          },
        ],
        groupWindows: [
          {
            id: 'gw-ev1',
            eventId: 'ev1',
            groupId: 'g1',
            animalClassId: 'ac1',
            dateJoined: '2026-10-01',
            dateLeft: '2026-10-11',
            headCount: 10,
            avgWeightKg: 453.6,
          },
        ],
        memberships: [
          { id: 'm-g1-0', animalId: 'g1-0', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-1', animalId: 'g1-1', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-2', animalId: 'g1-2', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-3', animalId: 'g1-3', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-4', animalId: 'g1-4', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-5', animalId: 'g1-5', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-6', animalId: 'g1-6', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-7', animalId: 'g1-7', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-8', animalId: 'g1-8', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
          { id: 'm-g1-9', animalId: 'g1-9', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null },
        ],
        animals: [
          { id: 'g1-0', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-1', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-2', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-3', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-4', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-5', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-6', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-7', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-8', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-9', classId: 'ac1', archived: false, status: 'active' },
        ],
        animalClasses: [
          {
            id: 'ac1',
            species: 'beef_cattle',
            dmiPct: 2.5,
            excretionNRate: 0.15,
            excretionPRate: 0.04,
            excretionKRate: 0.14,
          },
        ],
        animalWeightRecords: [
          { animalId: 'g1-0', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-1', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-2', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-3', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-4', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-5', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-6', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-7', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-8', weightKg: 453.6, recordedAt: '2026-09-01' },
          { animalId: 'g1-9', weightKg: 453.6, recordedAt: '2026-09-01' },
        ],
        locations: [{ id: 'L1', name: 'L1', type: 'land', landUse: 'pasture', areaHectares: 4 }],
        observations: [],
        feedEntries: [
          {
            id: 'fe1',
            eventId: 'ev1',
            locationId: 'L1',
            date: '2026-10-01',
            time: '08:00',
            quantity: 2,
            weightPerUnitKgSnapshot: 500,
            dmPctSnapshot: 85,
            kind: 'inventory_feeding',
            feedTypeId: 'hay',
          },
        ],
        feedChecks: [{ id: 'fc1', eventId: 'ev1', date: '2026-10-11', time: '00:00', isCloseReading: true }],
        feedCheckItems: [
          {
            id: 'fci1',
            feedCheckId: 'fc1',
            locationId: 'L1',
            feedTypeId: 'hay',
            remainingQuantity: 1,
            weightPerUnitKgSnapshot: 500,
            dmPctSnapshot: 85,
          },
        ],
        batches: [],
        feedTypes: [{ id: 'hay', unit: 'bale', nPct: 1.5, pPct: 0.2, kPct: 1, dmPct: 85 }],
        batchNutritionalProfiles: [],
        windowStart: '2026-10-01',
        windowEnd: '2027-09-30',
        today: '2026-11-24',
      },
    },
    output: {
      byLocation: { L1: { baleDays: 10, nKg: 13.18, pKg: 2.66, kKg: 10.6, nPerHa: 3.29, npkPartial: false } },
    },
  },
  fn: computeBaleNpkAll,
});
