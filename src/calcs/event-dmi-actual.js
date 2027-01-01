/**
 * @file OI-0280 (#435) — per-event DMI target vs actual (hay eaten from feed
 * checks) for the Home event card. Pure compute-on-read, D0. Shipped without
 * the OI-0281 plan term (Design ruling, Sq2 path: no math rework later).
 *
 * Window (Wn3 + Ec1): with ≥ 2 feed checks, the span between the last two
 * checks; with one check, the event's opening anchor (Al1) → that check.
 * Per counted day the numbers are the Al1 allocation (OI-0258 / OI-0260, the
 * same event-wide allocation as the DMI-8 "Actual" bars, #541):
 *   hay = hayByDate, need = in-span need (OI-0238 partial days), pasture =
 *   pastureByDate = max(0, need − hay). Days are counted as the elapsed time of
 *   the measured spans, so per-day values divide totals by the same days.
 * Day kind (gap-context rule, t1384u): stored-only when every open window that
 * day is a confinement location or flagged 100% stored feed / bale grazing (no_pasture);
 * otherwise grazing. Land use does not decide.
 * Hidden (Nc2, remaining cases): no feed check yet, no stored feed on the
 * event, or no measured day in the window (e.g. a check missing its unit).
 */
import { registerCalc } from '../utils/calc-registry.js';
import { addPresenceDays, presenceDaysBetween, elapsedHours } from './primitives/time.js';
import { MIN_HOURS } from './feed-check-plausibility.js';
import {
  f1HaySpans, eventDmiAllocation, eventAllocationSlice, NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
} from './f1-close-allocation.js';
import { localInstantMs } from './feed-pools.js';
import { groupWindowsDailyDmiKg } from './window-helpers.js';
import { isConfinementLocation, openPaddockWindowsOnDate } from './location-type.js';
import { rowInstant, addDays } from '../utils/date-utils.js';
import { deriveEventStartDate, deriveEventStartTime } from '../features/events/rotation-calendar/location-metrics.js';
import { resolveEventCloseTime } from './primitives/windows.js';
// kg DM of a feed row (feed.dmKg); null when the conversion is unknown (DMI-8 Actual keeps null).
import { rowDmKg } from './primitives/feed-dm.js';

/** Dp3: amber when |hay − target| / target is MORE than 10 % (10 % exactly is not). */
export const DMI_ACTUAL_AMBER_RATIO = 0.10;

function locOf(locations, id) {
  if (!locations) return null;
  if (typeof locations.get === 'function') return locations.get(id);
  if (Array.isArray(locations)) return locations.find(l => l.id === id) || null;
  return locations[id] || null;
}

/** Gap-context rule: true when no open window on `date` can be grazed. */
export function isStoredOnlyEventDay({ paddockWindows, locations, eventId, date }) {
  const open = openPaddockWindowsOnDate(paddockWindows, { eventId, date });
  if (!open.length) return false;
  return open.every(pw => pw.noPasture || pw.no_pasture
    || isConfinementLocation(locOf(locations, pw.locationId)));
}

/**
 * @param {object} ctx - DMI-8 chart context shape (`buildDmi8ChartContext`):
 *   event (dateIn decorated), groupWindows, memberships, animals,
 *   animalWeightRecords, animalClasses, feedEntries, feedChecks, feedCheckItems,
 *   batches, feedTypes, paddockWindows, locations ({ [id]: { type, areaHa } }).
 * @param {{ today?: string }} [opts]
 * @returns {{ show: false, reason: 'no_check'|'no_stored_feed'|'no_measured_days'|'no_event' }
 *   | { show: true, kind: 'stored'|'grazing'|'mixed', targetKgPerDay: number,
 *       hayKgPerDay: number, hayPct: number|null, days: number,
 *       pastureKgPerDay: number, hayOverKgPerDay: number,
 *       storedGapKgPerDay: number|null, storedDays: number, grazingDays: number,
 *       amber: boolean, windowStart: string, windowEnd: string, checks: number }}
 */
export function computeEventDmiActual(ctx, { today } = {}) {
  const event = ctx?.event;
  if (!event?.id) return { show: false, reason: 'no_event' };
  const eventId = event.id;
  const sameEvent = row => !row?.eventId || row.eventId === eventId;
  const feedEntries = (ctx.feedEntries || []).filter(sameEvent);
  const feedChecks = (ctx.feedChecks || []).filter(sameEvent);
  const checkIds = new Set(feedChecks.map(c => c.id));
  const feedCheckItems = (ctx.feedCheckItems || []).filter(i => checkIds.has(i.feedCheckId));
  const paddockWindows = (ctx.paddockWindows || []).filter(sameEvent);
  const groupWindows = (ctx.groupWindows || []).filter(sameEvent);

  const checks = feedChecks
    .filter(c => c.date && (!today || c.date <= today))
    .sort((a, b) => rowInstant(a.date, a.time).localeCompare(rowInstant(b.date, b.time)));
  if (!checks.length) return { show: false, reason: 'no_check' };
  if (!feedEntries.length) return { show: false, reason: 'no_stored_feed' };

  const openDate = deriveEventStartDate(eventId, { paddockWindows, groupWindows, event }) || event.dateIn;
  if (!openDate) return { show: false, reason: 'no_event' };
  const hayArgs = {
    eventId,
    openDate,
    openTime: deriveEventStartTime(eventId, openDate, { paddockWindows, groupWindows }),
    feedEntries,
    feedChecks,
    feedCheckItems,
    batches: ctx.batches || {},
    feedTypes: ctx.feedTypes || {},
  };
  const spans = f1HaySpans(hayArgs);
  if (!spans.identities.size) return { show: false, reason: 'no_stored_feed' };

  const last = checks[checks.length - 1];
  const prev = checks.length >= 2 ? checks[checks.length - 2] : null;
  const fromStamp = prev ? rowInstant(prev.date, prev.time) : rowInstant(openDate, hayArgs.openTime);
  const toStamp = rowInstant(last.date, last.time);
  const windowSpans = (spans.eventSpans || []).filter(span => span.startStamp >= fromStamp
    && span.endStamp <= toStamp && span.endStamp > span.startStamp);
  const known = windowSpans.filter(span => !span.unknown && span.dm != null);
  if (!known.length && elapsedHours(prev ? localInstantMs(prev.date, prev.time) : localInstantMs(openDate, hayArgs.openTime), localInstantMs(last.date, last.time)) >= MIN_HOURS) return { show: false, reason: 'no_measured_days' };

  // Same daily need DMI-8 / Al1 use (OI-0279 per-class; last-day windows kept).
  const demandOpts = {
    groupWindows, memberships: ctx.memberships, animals: ctx.animals,
    animalClasses: ctx.animalClasses, animalWeightRecords: ctx.animalWeightRecords,
    calvingRecords: ctx.calvingRecords,
    animalLactationPeriods: ctx.animalLactationPeriods,
  };
  // Part B (rulings 2-3): the day amount, each group cut to the event open
  // instant → S6 close; no close-day dateLeft shift.
  const eadCloseTime = resolveEventCloseTime(eventId, event.dateOut ?? null, event.timeOut ?? null, { paddockWindows, groupWindows });
  const demandClip = {
    startMs: localInstantMs(openDate, hayArgs.openTime),
    endMs: event.dateOut ? localInstantMs(event.dateOut, eadCloseTime) : Infinity,
  };
  const demandEvent = { id: eventId, dateIn: openDate, dateOut: event.dateOut ?? null, timeOut: event.timeOut ?? null };
  const dailyDemand = dt => groupWindowsDailyDmiKg(dt, { ...demandOpts, event: demandEvent, paddockWindows, clip: demandClip });
  const dates = [];
  const demandEnd = event.dateOut && event.dateOut > last.date ? event.dateOut : last.date;
  for (let d = openDate, n = 0; d <= demandEnd && n < 800; d = addDays(d, 1), n += 1) dates.push(d);
  const demandByDate = new Map(dates.map(d => [d, dailyDemand(d)]));
  const locationsById = new Map(Object.entries(ctx.locations || {}).map(([id, loc]) => [
    id, { ...loc, areaHectares: loc.areaHectares ?? loc.areaHa },
  ]));

  // #541 R1/R2: slice the one event-wide allocation to the window (need, hay and
  // days counted once even where pool spans overlap; per-day floor, not netted).
  const alloc = eventDmiAllocation({
    hayArgs,
    dateOut: event.dateOut ?? null,
    closeTime: eadCloseTime,
    through: event.dateOut ? null : last.date,
    demandByDate,
    paddockWindows,
    locationsById,
    noPastureOnlyDayHay: NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
  });
  const latestFromMs = prev ? localInstantMs(prev.date, prev.time) : localInstantMs(openDate, hayArgs.openTime);
  const latestToMs = localInstantMs(last.date, last.time);
  let fromMs = latestFromMs;
  let toMs = latestToMs;
  let basis = 'latest_interval';
  let windowStart = prev ? prev.date : openDate;
  if (!(elapsedHours(latestFromMs, latestToMs) >= MIN_HOURS)) {
    const closeMs = event.dateOut ? localInstantMs(event.dateOut, eadCloseTime) : Infinity;
    fromMs = alloc.openMs;
    toMs = Math.min(latestToMs, closeMs);
    basis = 'event_average';
    windowStart = openDate;
    if (!(elapsedHours(fromMs, toMs) >= MIN_HOURS)) return { show: false, reason: 'interval_too_short', basis: null };
    const eventFrom = rowInstant(openDate, hayArgs.openTime);
    const eventTo = rowInstant(last.date, last.time);
    const eventSpans = (spans.eventSpans || []).filter(span => span.startStamp >= eventFrom
      && span.endStamp <= eventTo && span.endStamp > span.startStamp);
    const eventKnown = eventSpans.filter(span => !span.unknown && span.dm != null);
    if (!eventKnown.length) return { show: false, reason: 'no_measured_days', basis: null };
  }
  const slice = eventAllocationSlice(alloc, fromMs, toMs);

  let need = 0;
  let hay = 0;
  let pasture = 0;
  let hayOver = 0;
  let storedNeed = 0;
  let storedHay = 0;
  let storedDays = 0;
  let grazingDays = 0;
  let days = 0;
  for (const row of slice.rows) {
    // §8: hay-unknown days are left out (eventAllocationSlice skips them).
    if (!(row.need > 0) && !(row.hay > 0)) continue;
    const { date } = row;
    days += row.frac;
    need += row.need;
    hay += row.hay;
    if (isStoredOnlyEventDay({ paddockWindows, locations: ctx.locations, eventId, date })) {
      storedDays += row.frac;
      storedNeed += row.need;
      storedHay += row.hay;
    } else {
      grazingDays += row.frac;
      pasture += row.pasture;
      hayOver += row.hayOver;
    }
  }
  if (!(days > 0) || !(need > 0)) return { show: false, reason: 'no_measured_days' };

  const kind = storedDays > 0 && grazingDays > 0 ? 'mixed' : (storedDays > 0 ? 'stored' : 'grazing');
  const targetKgPerDay = need / days;
  const hayKgPerDay = hay / days;
  const ratio = need > 0 ? Math.abs(hay - need) / need : 0;
  return {
    show: true,
    kind,
    targetKgPerDay,
    hayKgPerDay,
    hayPct: need > 0 ? (hay / need) * 100 : null,
    days,
    pastureKgPerDay: grazingDays > 0 ? pasture / grazingDays : 0,
    hayOverKgPerDay: grazingDays > 0 ? hayOver / grazingDays : 0,
    // Stored-only days: + over target, − under target (DMI estimate miss).
    storedGapKgPerDay: storedDays > 0 ? (storedHay - storedNeed) / storedDays : null,
    storedDays,
    grazingDays,
    // Dp3: only all-stored-only windows go amber; exactly 10 % is not amber.
    amber: kind === 'stored' && ratio - DMI_ACTUAL_AMBER_RATIO > 1e-9,
    windowStart,
    windowEnd: last.date,
    basis,
    checks: checks.length,
  };
}



/**
 * #655 (OI-0295 R7): when the hay runs out at the MEASURED rate, for a
 * stored-only event whose checks run more than 10 % off target. Pure,
 * compute-on-read, D0. Does not touch `projectEventFeedDays`, FOR-4, the DMI-8
 * walk or the connector outlook (calculated days stay as they are).
 *
 * Rate = the OI-0280 `hayKgPerDay`. Residual = the latest check's remaining DM
 * (same snapshots DMI-8 / Al1 use). Walk forward from that check's date and
 * time, eating at the rate continuously (real elapsed time) and adding each
 * LATER same-event delivery at its own date and time; a delivery is never
 * treated as already on hand at the check. Run-out = the instant the residual
 * reaches 0 after the last delivery (an empty gap before a late delivery does
 * not count as hay on hand, so the run-out lands later than counting that
 * delivery at the check).
 *
 * @param {ReturnType<typeof computeEventDmiActual>} actual - the OI-0280 result
 * @param {object} ctx - DMI-8 chart context shape (same as computeEventDmiActual)
 * @param {{ now?: number|Date }} [opts] - clock (ms or Date); default Date.now()
 * @returns {{ show: false, reason: string }
 *   | { show: true, runOutAt: Date, alreadyPast: boolean, hayKgPerDay: number,
 *       targetKgPerDay: number, overPct: number }}  overPct is signed (+ over, - under target)
 */
export function projectMeasuredRunout(actual, ctx, { now = Date.now() } = {}) {
  if (!actual?.show) return { show: false, reason: actual?.reason || 'no_actual' };
  if (actual.kind !== 'stored') return { show: false, reason: 'not_stored_only' };
  if (!actual.amber) return { show: false, reason: 'within_band' };
  const rate = actual.hayKgPerDay;
  const target = actual.targetKgPerDay;
  if (!Number.isFinite(rate) || !(rate > 0) || !(target > 0)) return { show: false, reason: 'no_rate' };

  const eventId = ctx?.event?.id;
  const sameEvent = row => !row?.eventId || row.eventId === eventId;
  const checks = (ctx.feedChecks || []).filter(sameEvent)
    .filter(c => c.date && c.date <= actual.windowEnd)
    .sort((a, b) => rowInstant(a.date, a.time).localeCompare(rowInstant(b.date, b.time)));
  const last = checks[checks.length - 1];
  if (!last) return { show: false, reason: 'no_check' };

  let residual = 0;
  for (const item of (ctx.feedCheckItems || []).filter(i => i.feedCheckId === last.id)) {
    const dm = rowDmKg(item, ctx.batches || {});
    if (dm == null) return { show: false, reason: 'unknown_residual' };
    residual += dm;
  }

  const checkStamp = rowInstant(last.date, last.time);
  const later = (ctx.feedEntries || []).filter(sameEvent)
    .filter(e => e.date && rowInstant(e.date, e.time) >= checkStamp)
    .map(e => ({ ms: localInstantMs(e.date, e.time), dm: rowDmKg(e, ctx.batches || {}, { sign: e.entryType === 'removal' ? -1 : 1 }) }))
    .filter(e => e.dm != null)
    .sort((a, b) => a.ms - b.ms);

  // Per-day rate over presence days (each farm-local day at its own length).
  let t = localInstantMs(last.date, last.time);
  residual = Math.max(0, residual);
  for (const d of later) {
    // Hay eaten continuously; if the residual empties before this delivery the
    // herd waits (nothing to eat) and the delivery restocks it, so the run-out
    // is the LAST instant the hay reaches 0 (a late delivery pushes it later).
    const emptyAt = addPresenceDays(t, residual / rate);
    residual = emptyAt <= d.ms ? 0 : residual - rate * presenceDaysBetween(t, d.ms);
    t = d.ms;
    residual = Math.max(0, residual + d.dm);
  }
  const runOutMs = addPresenceDays(t, residual / rate);

  const nowMs = now instanceof Date ? now.getTime() : now;
  return {
    show: true,
    runOutAt: new Date(runOutMs),
    alreadyPast: runOutMs < nowMs,
    hayKgPerDay: rate,
    targetKgPerDay: target,
    overPct: ((rate - target) / target) * 100,
  };
}

registerCalc({
  name: 'DMI-10',
  title: 'Event DMI Actual and Measured Run-out',
  category: 'dmi',
  formula: 'actual_dm_kg_per_day = measured_consumed_dm_kg / measured_stored_only_days; runout_days = remaining_dm_kg / actual_dm_kg_per_day',
  description: 'Measured stored-feed consumption on stored-only event days and the measured-rate run-out projection.',
  inputs: [
    { name: 'ctx', type: 'object', unit: 'event feed rows' },
    { name: 'today', type: 'date', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', unit: 'kg DM/day + days' },
  source: 'GTHO rule',
  ruling: 'OI-0280 / #655 Part 2 — measured consumption on stored-only event days and measured-rate run-out line.',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  screens: ['Dashboard — Event detail', 'Events — Active events'],
  primitives: ['time.presence', 'windows.span', 'feed.dmKg'],
  example: { inputs: {"ctx": {"event": {"id": "ev", "dateIn": "2026-11-01", "dateOut": null}, "groupWindows": [{"id": "gw", "eventId": "ev", "groupId": "g1", "dateJoined": "2026-11-01", "timeJoined": "00:00", "dateLeft": null, "headCount": 10, "avgWeightKg": 453.6}], "memberships": [{"id": "ma0", "animalId": "a0", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma1", "animalId": "a1", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma2", "animalId": "a2", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma3", "animalId": "a3", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma4", "animalId": "a4", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma5", "animalId": "a5", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma6", "animalId": "a6", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma7", "animalId": "a7", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma8", "animalId": "a8", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma9", "animalId": "a9", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}], "animals": [{"id": "a0", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a1", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a2", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a3", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a4", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a5", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a6", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a7", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a8", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a9", "classId": "ac1", "archived": false, "status": "active"}], "animalClasses": {"ac1": {"id": "ac1", "species": "beef_cattle", "dmiPct": 2.5}}, "animalWeightRecords": [{"animalId": "a0", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a1", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a2", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a3", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a4", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a5", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a6", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a7", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a8", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a9", "weightKg": 453.6, "recordedAt": "2026-09-01"}], "feedEntries": [{"id": "fe", "eventId": "ev", "locationId": "C", "date": "2026-11-01", "time": "00:00", "quantity": 4, "weightPerUnitKgSnapshot": 500, "dmPctSnapshot": 85, "kind": "inventory_feeding", "feedTypeId": "hay"}], "feedChecks": [{"id": "fc0", "eventId": "ev", "date": "2026-11-05", "time": "00:00", "isCloseReading": false}], "feedCheckItems": [{"id": "fci0", "feedCheckId": "fc0", "locationId": "C", "feedTypeId": "hay", "remainingQuantity": 3, "weightPerUnitKgSnapshot": 500, "dmPctSnapshot": 85}], "paddockWindows": [{"id": "pw", "eventId": "ev", "locationId": "C", "dateOpened": "2026-11-01", "timeOpened": "00:00", "dateClosed": null, "areaPct": 100}], "locations": {"L": {"id": "L", "type": "land", "landUse": "pasture", "areaHa": 4}, "C": {"id": "C", "type": "confinement", "areaHa": 0.1}}, "batches": {}, "feedTypes": {"hay": {"id": "hay", "name": "Hay"}}}, "today": "2026-11-08"}, output: { show: true, kind: 'stored', targetKgPerDay: 113.4, hayKgPerDay: 106.25, days: 4, windowStart: '2026-11-01', windowEnd: '2026-11-05', checks: 1 } },
  connector: { tools: ['herd_intake'] },
  fn: ({ ctx, today }) => computeEventDmiActual(ctx, { today }),
});
