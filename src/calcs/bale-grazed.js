/**
 * @file MAP-2 (#533) — bale-grazed days and hay per acre by paddock (V2_CALCULATION_SPEC.md §4.13).
 * A record of where and how long bales were fed, from the 100% stored feed flag
 * (`event_paddock_windows.no_pasture`). Wraps the existing helpers only: `baleGrazedDays` (the
 * `openPaddockWindowsOnDate` open rule), the #541 event-wide F1 allocation
 * (`eventAllocationForMetrics` / `eventDmiAllocation` with span-fallback) or
 * `f1MeasuredHayOnEventDay` for day kind, `stripShareForLocation`, `isManagementLocation`. It does NOT reimplement hay
 * allocation, does not loop overlapping eventSpans, and does not change MAP-1's formula. Compute-on-read, pure
 * (the caller passes the store rows in `ctx`). No schema, migration or RLS.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { openPaddockWindowsOnDate, baleGrazedDays } from './location-type.js';
import { f1MeasuredHayOnEventDay } from './f1-close-allocation.js';
import {
  isManagementLocation,
  deriveEventStartDate,
  deriveEventStartTime,
  eventAllocationForMetrics,
} from '../features/events/rotation-calendar/location-metrics.js';


const isFlagged = (pw) => !!pw?.noPasture;

/** #569: MAP-2 reads the same memoised event-wide allocation Locations uses
 * (`eventAllocationForMetrics` → `eventDmiAllocation` with span-fallback).
 * Callers take this paddock's / window's slice and never re-spread span hay.
 */

/** The empty result: an ineligible location, or no window. */
function emptyResult(location, eligible) {
  return {
    locationId: location?.id ?? null,
    eligible,
    baleDays: eligible ? 0 : null,
    hayDays: 0,
    hayLeftOutDays: 0,
    hayDmKg: eligible ? 0 : null,
    hayDmPerHa: null,
    areaHectares: location?.areaHectares ?? null,
    feedCheckNeeded: false,
  };
}

/**
 * MAP-2 for one location over [windowStart, windowEnd] (clipped at `today`).
 * @param {object} location
 * @param {object} ctx `{ windowStart, windowEnd, today, events, paddockWindows, groupWindows, memberships,
 *   animals, animalClasses, animalWeightRecords, locations, feedEntries, feedChecks, feedCheckItems,
 *   batches, feedTypes }`
 * @param {{ includeArchived?: boolean }} [opts]
 * @returns {{ locationId: string|null, eligible: boolean, baleDays: number|null, hayDays: number,
 *   hayLeftOutDays: number, hayDmKg: number|null, hayDmPerHa: number|null, areaHectares: number|null,
 *   feedCheckNeeded: boolean }}
 */
export function computeBaleGrazed(location, ctx = {}, { includeArchived = false } = {}) {
  if (!isManagementLocation(location, { includeArchived })) return emptyResult(location, false);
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
    feedEntries = [],
    feedChecks = [],
    feedCheckItems = [],
    batches = [],
    feedTypes = [],
  } = ctx;
  const result = emptyResult(location, true);
  if (!location?.id || !windowStart || !windowEnd) return result;

  const flaggedDays = baleGrazedDays(paddockWindows, location.id, { windowStart, windowEnd, today });
  result.baleDays = flaggedDays.size;
  if (!flaggedDays.size) return result;

  const locationsById = new Map((locations || []).map(l => [l.id, l]));
  const eventsById = new Map((events || []).map(e => [e.id, e]));
  const locPws = (paddockWindows || []).filter(pw => pw.locationId === location.id);

  // Events that have a flagged window on this paddock on a counted day.
  const eventIds = new Set();
  for (const d of flaggedDays) {
    for (const pw of openPaddockWindowsOnDate(locPws, { date: d })) if (isFlagged(pw)) eventIds.add(pw.eventId);
  }

  const allocCtx = {
    today, paddockWindows, groupWindows, memberships, animals, animalClasses, animalWeightRecords,
    locationsById, locations, feedEntries, feedChecks, feedCheckItems, batches, feedTypes,
  };

  // Each counted paddock-day lands in exactly one set (Design, Dec 1). Every flagged event on the day is a
  // contributor: a known contribution adds its hay to `dayHay`; any unknown contributor (or a mixed day, or no
  // usable demand) puts the day in `unknownDays`. Unknown wins: such a day adds none of its hay, even the
  // known part, so DM/ha is never silently low.
  const dayHay = new Map();
  const unknownDays = new Set();
  let feedCheckNeeded = false;

  for (const eventId of eventIds) {
    const event = eventsById.get(eventId) || { id: eventId };
    const alloc = eventAllocationForMetrics(event, allocCtx);
    const openDate = deriveEventStartDate(eventId, { paddockWindows, groupWindows, event }) || event?.dateIn || null;
    const openTime = deriveEventStartTime(eventId, openDate, { paddockWindows, groupWindows });
    const hayArgs = { eventId, openDate, openTime, feedEntries, feedChecks, feedCheckItems, batches, feedTypes };

    for (const d of flaggedDays) {
      const open = openPaddockWindowsOnDate(paddockWindows, { eventId, date: d });
      if (!open.some(pw => isFlagged(pw) && pw.locationId === location.id)) continue;
      // A mixed day (a flagged window open beside a grazing window of the same event) is left out.
      if (!open.every(isFlagged)) { unknownDays.add(d); continue; }
      const day = alloc.byDate.get(d);
      const hay = day
        ? { kind: day.kind, pendingCheck: day.pendingCheck }
        : f1MeasuredHayOnEventDay({ ...hayArgs, date: d });
      if (hay.kind === 'none') { dayHay.set(d, dayHay.get(d) || 0); continue; } // known none = 0
      if (hay.kind === 'unknown') {
        unknownDays.add(d);
        // OI-0285 B: feed is out on an open event and no check has been taken since.
        if (hay.pendingCheck && event && !event.dateOut) feedCheckNeeded = true;
        continue;
      }
      // No usable demand that day (the event-wide allocation has the date but
      // did not spread hay onto it) — leave the day out, never silently 0.
      if (!day || !(day.demand > 0)) { unknownDays.add(d); continue; }
      // Ruling 7 / B5: this paddock's strip share from the same allocation day (one share function).
      let share = 0;
      for (const pw of open) if (pw.locationId === location.id) share += day.shareByPw?.get(pw.id) || 0;
      dayHay.set(d, (dayHay.get(d) || 0) + day.hay * share);
    }
  }

  let hayDays = 0;
  let hayLeftOutDays = 0;
  let hayDmKg = 0;
  for (const d of flaggedDays) {
    if (unknownDays.has(d) || !dayHay.has(d)) { hayLeftOutDays += 1; continue; }
    hayDays += 1;
    hayDmKg += dayHay.get(d);
  }

  const area = Number(location.areaHectares);
  result.hayDays = hayDays;
  result.hayLeftOutDays = hayLeftOutDays;
  // baleDays > 0 with no known day: hay is unknown (null, "—"), not 0. baleDays 0 stays 0 (emptyResult).
  // tidyKg matches the #541 allocation (1e-9 kg) so a closed event's known total stays exact.
  const tidyKg = (x) => (Number.isFinite(x) ? Math.round(x * 1e9) / 1e9 : x);
  result.hayDmKg = hayDays > 0 ? tidyKg(hayDmKg) : null;
  result.hayDmPerHa = hayDays > 0 && Number.isFinite(area) && area > 0 ? tidyKg(hayDmKg / area) : null;
  result.feedCheckNeeded = feedCheckNeeded;
  return result;
}

/**
 * MAP-2 over a set of locations (the map layer's call). Ineligible locations are left out of `byLocation`.
 * @param {object[]} locations
 * @param {object} ctx same as `computeBaleGrazed`
 * @returns {{ windowStart: string, windowEnd: string, today: string, byLocation: Map<string, object> }}
 */
export function computeBaleGrazedAll(locations = [], ctx = {}) {
  const today = ctx.today || getLocalTodayStr();
  const byLocation = new Map();
  for (const loc of locations || []) {
    if (!isManagementLocation(loc)) continue;
    byLocation.set(loc.id, computeBaleGrazed(loc, { ...ctx, today, locations: ctx.locations || locations }));
  }
  return { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today, byLocation };
}

registerCalc({
  name: 'MAP-2',
  title: 'Bale-Grazed Days and Hay per Acre by Paddock',
  category: 'map',
  description: 'Bale-grazed days and hay per acre by paddock for a date window: days with an open 100% stored feed window, and the stored-feed hay fed on those days',
  formula: 'baleDays = distinct farm-local days in [start, min(end, today)] with an open no_pasture window on the paddock (open inclusive, close exclusive); each counted day is in exactly one of hayDays / hayLeftOutDays (baleDays = hayDays + hayLeftOutDays), and unknown wins: a day is a hayDay only when every flagged event on it is known (flagged-only and measured, or a known none = 0), else the whole day is left out and adds none of its hay; hayDmKg = Σ over hayDays of each contributing event\'s per-day hay (the #541 event-wide F1 allocation, span-fallback) × the paddock\'s effective-area share among that event\'s open flagged windows; baleDays 0 → hayDmKg 0; baleDays > 0 with no hayDay → hayDmKg and hayDmPerHa Unknown (null); hayDmPerHa = hayDmKg ÷ area_hectares (Unknown when no hayDay or no area)',
  source: 'GTHO rule',
  ruling: 'session_briefs/ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md (Tim t1824s7244: Tr3 + Lb1); V2_CALCULATION_SPEC.md §4.13',
  specRef: 'V2_CALCULATION_SPEC.md §4.13',
  screens: ['map', 'locations'],
  connector: { tools: ['paddock_nutrient_deposition', 'paddock_fertility_response'] },
  notes: 'Wraps the #541 event-wide F1 allocation (span-fallback for no_pasture-only days) via the same eventAllocationForMetrics Locations uses (#569); no hay allocation of its own and no per-span eventSpans loop. Unknown hay, no-demand and mixed days are left out and counted in hayLeftOutDays, never 0. baleDays is always known (0 when none). Eligible = isManagementLocation.',
  inputs: [
    { name: 'locations', type: 'object[]', unit: 'locations' },
    { name: 'ctx', type: 'object', unit: 'store rows (events, windows, animals, weights, feed, batches)' },
    { name: 'windowStart / windowEnd / today', type: 'string', unit: 'YYYY-MM-DD, farm-local' },
  ],
  output: { type: 'object', shape: '{ byLocation: Map<id, { baleDays, hayDays, hayLeftOutDays, hayDmKg, hayDmPerHa, areaHectares, feedCheckNeeded }> }', unit: 'days; kg DM; kg DM/ha (canonical)' },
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
        feedChecks: [{ id: 'fc1', eventId: 'ev1', date: '2026-10-11', time: '00:00', isCloseReading: true }], // calc-gate: example-data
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
      byLocation: {
        L1: { eligible: true, baleDays: 10, hayDays: 10, hayLeftOutDays: 0, hayDmKg: 425, hayDmPerHa: 106.25 },
      },
    },
  },
  fn: computeBaleGrazedAll,
});
