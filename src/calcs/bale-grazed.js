/**
 * @file MAP-2 (#533) — bale-grazed days and hay per acre by paddock (V2_CALCULATION_SPEC.md §4.14).
 * A record of where and how long bales were fed, from the 100% stored feed flag
 * (`event_paddock_windows.no_pasture`). Wraps the existing helpers only: `baleGrazedDays` (the
 * `openPaddockWindowsOnDate` open rule), `f1HaySpans` / `f1MeasuredHayOnEventDay` (F1 / Al1 hay),
 * `prorateSpanHayByDemand` (Sp-f, Mx-a with the span-fallback option for no_pasture-only days),
 * `acreShareAmong`, `groupWindowsDailyDemand`, `isManagementLocation`. It does NOT reimplement hay
 * allocation and does not touch MAP-1 or `computeLocationMetrics` results. Compute-on-read, pure
 * (the caller passes the store rows in `ctx`). No schema, migration or RLS.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { openPaddockWindowsOnDate, baleGrazedDays } from './location-type.js';
import { groupWindowsDailyDemand } from './window-helpers.js';
import {
  f1HaySpans,
  f1MeasuredHayOnEventDay,
  prorateSpanHayByDemand,
  acreShareAmong,
  NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
} from './f1-close-allocation.js';
import {
  isManagementLocation,
  deriveEventStartDate,
  deriveEventStartTime,
  eachDateInclusive,
} from '../features/events/rotation-calendar/location-metrics.js';

const isFlagged = (pw) => !!pw?.noPasture;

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

  const through = windowEnd > today ? today : windowEnd;
  const metricDates = eachDateInclusive(windowStart, through);
  const locationsById = new Map((locations || []).map(l => [l.id, l]));
  const eventsById = new Map((events || []).map(e => [e.id, e]));
  const locPws = (paddockWindows || []).filter(pw => pw.locationId === location.id);

  // The same group-day demand inputs `computeLocationMetrics` builds, so the demand behind each day's hay
  // share is the one the Locations DMI column uses.
  const classMap = Array.isArray(animalClasses)
    ? Object.fromEntries((animalClasses || []).map(c => [c.id, c]))
    : (animalClasses || {});
  const eventsForDemand = (events || []).map(event => ({
    id: event.id,
    dateIn: event.dateIn || deriveEventStartDate(event.id, { paddockWindows, groupWindows, event }),
    dateOut: event.dateOut ?? null,
  })).filter(e => e.dateIn);
  const demandOpts = {
    groupWindows, memberships, animals, animalClasses: classMap, animalWeightRecords, events: eventsForDemand, groups: [],
  };

  // Events that have a flagged window on this paddock on a counted day.
  const eventIds = new Set();
  for (const d of flaggedDays) {
    for (const pw of openPaddockWindowsOnDate(locPws, { date: d })) if (isFlagged(pw)) eventIds.add(pw.eventId);
  }

  // Per-day demand for each of those events, on the days this paddock had any open window (as the Locations
  // column does), from known-weight groups only.
  const demandByEvent = new Map([...eventIds].map(id => [id, new Map()]));
  for (const d of metricDates) {
    if (!openPaddockWindowsOnDate(locPws, { date: d }).length) continue;
    for (const row of groupWindowsDailyDemand(d, demandOpts)) {
      const byDate = demandByEvent.get(row.eventId);
      if (!byDate) continue;
      if (!(row.head > 0) || !(Number.isFinite(row.avgWeightKg) && row.avgWeightKg > 0) || !(row.kg > 0)) continue;
      byDate.set(d, (byDate.get(d) || 0) + row.kg);
    }
  }

  const hayDaysSet = new Set();
  const leftOutDaysSet = new Set();
  let hayDmKg = 0;
  let feedCheckNeeded = false;

  for (const eventId of eventIds) {
    const event = eventsById.get(eventId) || null;
    const openDate = deriveEventStartDate(eventId, { paddockWindows, groupWindows, event }) || event?.dateIn || null;
    const openTime = deriveEventStartTime(eventId, openDate, { paddockWindows, groupWindows });
    const hayArgs = { eventId, openDate, openTime, feedEntries, feedChecks, feedCheckItems, batches, feedTypes };
    const spans = f1HaySpans(hayArgs);
    const demandByDate = demandByEvent.get(eventId) || new Map();

    // The event's per-day hay (kg DM) from the existing Sp-f / Mx-a allocation, default span-fallback.
    const hayByDate = new Map();
    for (const span of spans.eventSpans) {
      if (span.unknown || span.dm == null) continue;
      const alloc = prorateSpanHayByDemand({
        hayDm: span.dm,
        spanStartMs: span.startMs,
        spanEndMs: span.endMs,
        dates: metricDates,
        eventId,
        paddockWindows,
        demandByDate,
        locationsById,
        noPastureOnlyDayHay: NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
      });
      for (const [date, hay] of alloc.hayByDate) hayByDate.set(date, (hayByDate.get(date) || 0) + hay);
    }

    for (const d of flaggedDays) {
      const open = openPaddockWindowsOnDate(paddockWindows, { eventId, date: d });
      if (!open.some(pw => isFlagged(pw) && pw.locationId === location.id)) continue;
      // A mixed day (a flagged window open beside a grazing window of the same event) is left out.
      if (!open.every(isFlagged)) { leftOutDaysSet.add(d); continue; }
      const hay = f1MeasuredHayOnEventDay({ ...hayArgs, date: d });
      if (hay.kind === 'none') { hayDaysSet.add(d); continue; } // known none = 0
      if (hay.kind === 'unknown') {
        leftOutDaysSet.add(d);
        // OI-0285 B: feed is out on an open event and no check has been taken since.
        if (hay.pendingCheck && event && !event.dateOut) feedCheckNeeded = true;
        continue;
      }
      if (!hayByDate.has(d)) { leftOutDaysSet.add(d); continue; } // no usable demand that day
      hayDmKg += hayByDate.get(d) * acreShareAmong(open, location.id, locationsById);
      hayDaysSet.add(d);
    }
  }

  const area = Number(location.areaHectares);
  result.hayDays = hayDaysSet.size;
  result.hayLeftOutDays = leftOutDaysSet.size;
  result.hayDmKg = hayDmKg;
  result.hayDmPerHa = hayDaysSet.size > 0 && Number.isFinite(area) && area > 0 ? hayDmKg / area : null;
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
  category: 'map',
  description: 'Bale-grazed days and hay per acre by paddock for a date window: days with an open 100% stored feed window, and the stored-feed hay fed on those days',
  formula: 'baleDays = distinct farm-local days in [start, min(end, today)] with an open no_pasture window on the paddock (open inclusive, close exclusive); hayDmKg = Σ over flagged-only measured days of the event\'s per-day hay (F1 / Al1 / Sp-f) × the paddock\'s effective-area share among that event\'s open flagged windows; hayDmPerHa = hayDmKg ÷ area_hectares (Unknown when no day contributed or no area)',
  source: 'session_briefs/ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md (Tim t1824s7244: Tr3 + Lb1); V2_CALCULATION_SPEC.md §4.14',
  notes: 'Wraps the existing hay helpers; no hay allocation of its own. Unknown hay, no-demand and mixed days are left out and counted in hayLeftOutDays, never 0. baleDays is always known (0 when none). Eligible = isManagementLocation. MAP-1 and computeLocationMetrics are unchanged.',
  inputs: [
    { name: 'locations', type: 'object[]', unit: 'locations' },
    { name: 'ctx', type: 'object', unit: 'store rows (events, windows, animals, weights, feed, batches)' },
    { name: 'windowStart / windowEnd / today', type: 'string', unit: 'YYYY-MM-DD, farm-local' },
  ],
  output: { type: 'object', shape: '{ byLocation: Map<id, { baleDays, hayDays, hayLeftOutDays, hayDmKg, hayDmPerHa, areaHectares, feedCheckNeeded }> }', unit: 'days; kg DM; kg DM/ha (canonical)' },
  fn: computeBaleGrazedAll,
});
