/**
 * @file Location management metrics over a date window (compute-on-read).
 * LOCKED formula: S1+F1(DMI)+L1+H0+C1+Z1 with NPK Ns+R1+Kc.
 * W1 window, M0 columns, A1 totals+per-acre, N1 separate N/P/K, X1 pasture+mixed-use.
 * Unknowns are null (UI shows "—"), never silent 0. Never-present → known 0 (Z1).
 * OI-0250 Sb strip: aggregatePeriodTotals — En pasture/stored/total + Nk; Sz missing-DM=0.
 * OI-0249 Zp+Gg: season DMI/NPK sum known group-weight slices and mark partial;
 * dash only when nothing known remains. AUDs (Ua) and Score (Sc) unchanged.
 * Closed snapshots trusted as stored (Rt). OI-0285: F1 unmeasured-hay days use
 * the same Zp partial rule (add nothing; season = known sum, partial; dash only
 * when nothing known remains). OI-0285 B: on an OPEN event, days with feed held
 * and no feed check since count hay eaten 0 (pasture = full need) as KNOWN
 * estimates flagged dmiFeedCheckNeeded; a check or close replaces them on read.
 * OI-0276: R1 residual no longer blanks NPK.
 * OI-0258 Al1+Pd1+Mc1+Mx-a+Cv1+Sp-f(demand)+D0: hay known from opening
 * carryover + physical deliveries + close (no mid-check required); span hay
 * prorated by demand across grazing windows. Sp-w is not implemented.
 * OI-0256 Lv1+Mt1+Mx1: no_pasture → known Pasture 0 / 100% stored on that window;
 * omit no_pasture from pasture DMI+AUD inference; keep in NPK deposits.
 * #579 / OI-0287: Locations close-day AUD/NPK count midnight → the Ch1 close
 * instant (untimed = 0 h) over the Ch1 pool; a moved group's move day is one
 * pasture day (carry from the closing event's hay over need).
 */

import { untimedClock } from '../../../calcs/primitives/time.js';
import { eachDate } from '../../../calcs/primitives/time.js';
import { leaveDayKeepFractions } from '../../../calcs/primitives/windows.js';
import { getCalcByName } from '../../../utils/calc-registry.js';
import { passMemo, ref, metricsPassActive } from '../../../calcs/metrics-memo.js';
import { daysBetweenInclusive, getLocalTodayStr, addDays } from '../../../utils/date-utils.js';
import {
  getLiveWindowHeadCount,
  getLiveWindowAvgWeight,
  groupWindowsDailyDemand,
  groupDayExcretionRates,
  dmiBasisNote,
  eventOpenOn,
  dedupeGroupWindowsForEventDay,
  crossEventGroupDayKeep,
  applyGroupDayKeep,
} from '../../../calcs/window-helpers.js';
import {
  localDayStartMs,
  localDayEndMs,
  localHoursInDay,
  DEFAULT_UNTIMED_TIME,
} from '../../../calcs/partial-day-demand.js';
import { localInstantMs, feedSnapshot } from '../../../calcs/feed-pools.js';
import { openPaddockWindowsOnDate, baleGrazedDays } from '../../../calcs/location-type.js';
import {
  f1MeasuredHayOnEventDay,
  eventDmiAllocation,
  deriveEventCloseTime,
  eventWindowsOnDate,
  moveDayCarryKg,
  NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
} from '../../../calcs/f1-close-allocation.js';
import { periodContaining } from '../../../calcs/budget-period.js';
import { resolveFarmSeason } from '../../../calcs/farm-season.js';
import { DEFAULT_EXCRETION_RATES } from '../../../calcs/excretion-defaults.js';

const DEFAULT_EXC = DEFAULT_EXCRETION_RATES;

/** Derive event start from passed-in windows (store-free for unit tests). */
export function deriveEventStartDate(eventId, opts = {}) {
  const { paddockWindows = [], groupWindows = [], event = null } = opts;
  return passMemo('eventStartDate', metricsPassActive()
    ? `${eventId}|${ref(paddockWindows)}|${ref(groupWindows)}|${ref(event)}` : null,
  () => computeEventStartDate(eventId, { paddockWindows, groupWindows, event }));
}

function computeEventStartDate(eventId, { paddockWindows = [], groupWindows = [], event = null } = {}) {
  let earliest = null;
  for (const pw of paddockWindows) {
    if (pw.eventId !== eventId || !pw.dateOpened) continue;
    if (!earliest || pw.dateOpened < earliest) earliest = pw.dateOpened;
  }
  for (const gw of groupWindows) {
    if (gw.eventId !== eventId || !gw.dateJoined) continue;
    if (!earliest || gw.dateJoined < earliest) earliest = gw.dateJoined;
  }
  return earliest || event?.dateIn || null;
}

/** Earliest clock on `openDate` among windows that start that day; null → midnight. */
export function deriveEventStartTime(eventId, openDate, { paddockWindows = [], groupWindows = [] } = {}) {
  if (!eventId || !openDate) return null;
  let earliest = null;
  for (const pw of paddockWindows) {
    if (pw.eventId !== eventId || pw.dateOpened !== openDate || !pw.timeOpened) continue;
    if (!earliest || pw.timeOpened < earliest) earliest = pw.timeOpened;
  }
  for (const gw of groupWindows) {
    if (gw.eventId !== eventId || gw.dateJoined !== openDate || !gw.timeJoined) continue;
    if (!earliest || gw.timeJoined < earliest) earliest = gw.timeJoined;
  }
  return earliest;
}

/** X1: pasture + mixed-use land only. OI-0271: canonical stored value is 'mixed_use' (entity + DB CHECK). */
export function isManagementLocation(loc, { includeArchived = false } = {}) {
  if (!loc) return false;
  if (loc.archived && !includeArchived) return false;
  if (loc.type !== 'land') return false;
  const use = loc.landUse || 'pasture';
  return use === 'pasture' || use === 'mixed_use';
}

/** Filter locations to X1 set. */
export function filterManagementLocations(locations = [], opts = {}) {
  return (locations || []).filter(loc => isManagementLocation(loc, opts));
}

/**
 * OI-0251 Ap: farm setting `include_archived_locations_in_metrics` (default
 * true). Absent column / unset / pre-050 → true. Only an explicit false
 * excludes archived X1 locations from metrics (rows and lists never show them).
 */
export function includeArchivedInMetrics(farmSettings) {
  return farmSettings?.includeArchivedLocationsInMetrics !== false;
}

/** OI-0251 Ap: the X1 set metrics aggregate over (rows stay !archived). */
export function filterMetricLocations(locations = [], farmSettings = null) {
  return filterManagementLocations(locations, { includeArchived: includeArchivedInMetrics(farmSettings) });
}

/**
 * Default W1 window containing today: the farm season default (#402), or the
 * calendar year Jan 1 – Dec 31 when the farm has none (columns absent before
 * migration 049, or unset). Pass the farm_settings record.
 */
export function defaultMetricWindow(today = getLocalTodayStr(), farmSettings = null) {
  return periodContaining(today, resolveFarmSeason(farmSettings));
}

/** Inclusive YYYY-MM-DD day list from start to end. */
export function eachDateInclusive(start, end) {
  return eachDate(start, end);
}

function effectiveAreaHa(pw, locationsById) {
  const loc = locationsById.get(pw.locationId);
  const ha = Number(loc?.areaHectares);
  const pct = Number(pw.areaPct);
  const area = Number.isFinite(ha) && ha > 0 ? ha : 0;
  const frac = Number.isFinite(pct) && pct > 0 ? pct / 100 : 1;
  return area * frac;
}

/** OI-0278: canonical area in hectares; no / zero area → null. Per-area metrics are per ha. */
function areaHaOf(location) {
  const ha = Number(location?.areaHectares);
  if (!Number.isFinite(ha) || ha <= 0) return null;
  return ha;
}

function mapById(rows) {
  if (!rows) return {};
  if (!Array.isArray(rows)) return rows;
  return Object.fromEntries(rows.map(r => [r.id, r]));
}

export function groupPresentOnDate(gw, date) {
  if (!gw || !date) return false;
  const open = gw.dateJoined || '9999-12-31';
  if (open > date) return false;
  if (gw.dateLeft && gw.dateLeft <= date) return false;
  return true;
}

// Brief §3.6 E @ 9af54f04 (Tim card t2166s8658): a missing start or stop time
// is DEFAULT_UNTIMED_TIME = '12:00' farm-local (defined in partial-day-demand.js).
export { DEFAULT_UNTIMED_TIME };

/**
 * TIM-3 presence span ({ startMs, endMs }) for a group window on one local
 * calendar day, or null when it is not present. Open through end-of-day of
 * `throughDate` when the window has no close. `groupPresenceFractionOnDate`
 * is this span divided by the day's hours.
 */
export function groupPresenceSpanOnDate(gw, date, {
  eventDateOut = null,
  eventTimeOut = null,
  throughDate = null,
  closeTime,
} = {}) {
  if (closeTime !== undefined && eventDateOut && date === eventDateOut) {
    if (!gw || !date) return null;
    const openDate = gw.dateJoined;
    if (!openDate || openDate > date) return null;
    if (gw.dateLeft && gw.dateLeft < date) return null;
    // Missing close time → DEFAULT_UNTIMED_TIME (noon, card t2166s8658).
    const closeClock = closeTime || untimedClock();
    const dayStart = localDayStartMs(date);
    const joinInstant = openDate < date
      ? dayStart
      : localInstantMs(openDate, gw.timeJoined || untimedClock());
    const from = Math.max(dayStart, joinInstant);
    const to = localInstantMs(date, closeClock);
    return to > from ? { startMs: from, endMs: to } : null;
  }
  // S4: a mid-event leave counts to its leave instant (the leave day is visited).
  if (!groupPresentOnDate(gw, date) && !(gw.dateLeft && gw.dateLeft === date)) return null;
  const openDate = gw.dateJoined;
  if (!openDate) return null;
  // Missing start / stop times → DEFAULT_UNTIMED_TIME (noon, card t2166s8658),
  // so an untimed join is half the open day and an untimed move day sums to 1.0.
  const openMs = openDate < date
    ? localDayStartMs(date)
    : localInstantMs(openDate, gw.timeJoined || untimedClock());
  let closeMs;
  if (gw.dateLeft) {
    closeMs = gw.dateLeft > date
      ? localDayEndMs(date)
      : localInstantMs(gw.dateLeft, gw.timeLeft || untimedClock());
  } else if (eventDateOut) {
    closeMs = eventDateOut > date
      ? localDayEndMs(date)
      : localInstantMs(eventDateOut, eventTimeOut || untimedClock());
  } else if (throughDate) {
    closeMs = throughDate > date ? localDayEndMs(date) : localDayEndMs(throughDate);
  } else {
    return null;
  }
  const from = Math.max(localDayStartMs(date), openMs);
  const to = Math.min(localDayEndMs(date), closeMs);
  return to > from ? { startMs: from, endMs: to } : null;
}

/**
 * TIM-3 presence fraction (0–1) for a group window on one local calendar day.
 * Open through end-of-day of `throughDate` when the window has no close.
 */
export function groupPresenceFractionOnDate(gw, date, opts = {}) {
  const span = groupPresenceSpanOnDate(gw, date, opts);
  if (!span) return 0;
  const hours = (span.endMs - span.startMs) / 3600000;
  const dayHours = localHoursInDay(date);
  if (!(dayHours > 0)) return 0;
  const frac = hours / dayHours;
  if (frac <= 0) return 0;
  if (frac >= 1) return 1;
  return Math.round(frac * 10000) / 10000;
}

/**
 * Group overlap prevention (b): a window's presence span on a day in its own
 * event's close context (the same presence rule as the NPK loops: present by
 * dates, or leaving on the event's close date; the close day uses the derived
 * close time). Null when its event is missing (deleted) or closed before the day.
 */
export function groupWindowDaySpanFn({ events = [], paddockWindows = [], groupWindows = [], today } = {}) {
  const eventsById = Array.isArray(events) ? new Map(events.map(e => [e.id, e])) : new Map(Object.entries(events || {}));
  const through = today || getLocalTodayStr();
  const closeTimes = new Map();
  return (gw, date) => {
    const event = eventsById.get(gw?.eventId);
    if (!event || !date) return null;
    if (event.dateOut && date > event.dateOut) return null;
    const isCloseDate = !!(event.dateOut && date === event.dateOut);
    if (!(groupPresentOnDate(gw, date) || gw.dateLeft === date)) return null;
    if (!isCloseDate) {
      return groupPresenceSpanOnDate(gw, date, { eventDateOut: event.dateOut ?? null, eventTimeOut: event.timeOut ?? null, throughDate: through });
    }
    if (!closeTimes.has(event.id)) {
      closeTimes.set(event.id, deriveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows }));
    }
    return groupPresenceSpanOnDate(gw, date, {
      eventDateOut: event.dateOut, eventTimeOut: event.timeOut ?? null, throughDate: through, closeTime: closeTimes.get(event.id),
    });
  };
}

/**
 * Group overlap prevention (b): the shared cross-event keep rule
 * (`crossEventGroupDayKeep`) over every group window of the farm, memoised
 * per render pass.
 */
export function crossEventKeepFn({ events = [], paddockWindows = [], groupWindows = [], today } = {}) {
  const key = metricsPassActive() ? ref(events) + '|' + ref(paddockWindows) + '|' + ref(groupWindows) + '|' + (today || '') : null;
  return passMemo('crossEventKeepFn', key, () => crossEventGroupDayKeep({
    groupWindows,
    spanOf: groupWindowDaySpanFn({ events, paddockWindows, groupWindows, today }),
  }));
}

/**
 * The group windows of one event counted on `date` by the NPK / AUD loops
 * (Locations, event NPK, MAP-3): OI-0305 B one window per group among those
 * present, plus (S4) windows leaving that day, which count to their leave
 * instant unless a kept window of the same group overlaps them. On the event
 * close date the leaving windows count to the event close as before.
 */
export function groupWindowsForEventDay(groupWindows, eventId, date, isCloseDate, opts = {}) {
  const mine = (groupWindows || []).filter(gw => gw.eventId === eventId);
  const kept = dedupeGroupWindowsForEventDay(mine.filter(gw => groupPresentOnDate(gw, date)), date).windows;
  const leaving = mine.filter(gw => gw.dateLeft === date && !groupPresentOnDate(gw, date));
  if (!leaving.length) return kept;
  if (isCloseDate) return dedupeGroupWindowsForEventDay([...kept, ...leaving], date).windows;
  const spanOf = gw => groupPresenceSpanOnDate(gw, date, {
    eventDateOut: opts.eventDateOut ?? null, eventTimeOut: opts.eventTimeOut ?? null, throughDate: opts.throughDate ?? null,
  });
  return leaveDayKeepFractions(kept, leaving, spanOf);
}

/**
 * Overlap clip of a paddock window against [windowStart, windowEnd].
 * Returns null when no overlap.
 */
export function clipWindowToRange(pw, event, windowStart, windowEnd, today, ctx = {}) {
  const eventStart = deriveEventStartDate(event.id, {
    paddockWindows: ctx.paddockWindows || [],
    groupWindows: ctx.groupWindows || [],
    event,
  }) || event.dateIn || pw.dateOpened;
  if (!eventStart) return null;
  const open = pw.dateOpened || eventStart;
  const close = pw.dateClosed || event.dateOut || today;
  const start = [open, windowStart].sort().pop();
  const end = [close, windowEnd].sort()[0];
  if (!start || !end || end < start) return null;
  return { start, end, days: daysBetweenInclusive(start, end) };
}

/** OI-0256 Lv1: window flagged 100% stored feed. */
export function isNoPasturePw(pw) {
  return !!pw?.noPasture;
}

/** OI-0256 Mx1: windows that participate in pasture DMI + AUD inference. */
export function pastureInferenceWindows(eventOpen = []) {
  return (eventOpen || []).filter((pw) => !isNoPasturePw(pw));
}

/** Acre share within an explicit window pool (Mx1 pasture vs all-open NPK). */
export function acreShareInPool(pool, locationId, locationsById) {
  return acreShareForLocation(pool || [], locationId, locationsById);
}

/** Effective-area weight for one paddock window. */
export function paddockWindowAreaWeight(pw, locationsById) {
  return effectiveAreaHa(pw, locationsById);
}

function acreShareForLocation(eventOpen, locationId, locationsById) {
  if (!eventOpen.length) return 0;
  const weights = eventOpen.map(pw => effectiveAreaHa(pw, locationsById));
  const sumW = weights.reduce((s, a) => s + a, 0);
  const mine = eventOpen.filter(pw => pw.locationId === locationId);
  const myW = mine.reduce((s, pw) => s + effectiveAreaHa(pw, locationsById), 0);
  if (sumW > 0) return myW / sumW;
  return mine.length / Math.max(1, eventOpen.length);
}

/**
 * Resolve N/P/K percents for a residual batch: latest nutritional profile, else feed type.
 * Returns { n, p, k } with nulls when missing.
 */
function finitePct(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function resolveResidualNpkPercents({ batchId, feedTypeId, batchNutritionalProfiles = [], feedTypes = {} } = {}) {
  const types = mapById(feedTypes);
  let n = null;
  let p = null;
  let k = null;
  if (batchId) {
    const latest = (batchNutritionalProfiles || [])
      .filter(pr => pr.batchId === batchId)
      .slice()
      .sort((a, b) => String(b.testedAt || '').localeCompare(String(a.testedAt || '')))[0];
    if (latest) {
      n = finitePct(latest.nPct);
      p = finitePct(latest.pPct);
      k = finitePct(latest.kPct);
    }
  }
  const ftId = feedTypeId || null;
  const ft = ftId ? types[ftId] : null;
  if (n == null) n = finitePct(ft?.nPct);
  if (p == null) p = finitePct(ft?.pPct);
  if (k == null) k = finitePct(ft?.kPct);
  return { n, p, k };
}

/**
 * Measured hay status for one event on one date (F1).
 * @returns {{ kind: 'none' } | { kind: 'measured', dmKg: number } | { kind: 'unknown', pendingCheck: boolean }}
 */
export function measuredHayOnEventDay({
  eventId,
  date,
  feedEntries = [],
  feedChecks = [],
  feedCheckItems = [],
  batches = {},
  feedTypes = {},
  openDate = null,
  openTime = null,
  paddockWindows = [],
  groupWindows = [],
  event = null,
} = {}) {
  const start = openDate
    || deriveEventStartDate(eventId, { paddockWindows, groupWindows, event });
  const startTime = openTime !== null && openTime !== undefined
    ? openTime
    : deriveEventStartTime(eventId, start, { paddockWindows, groupWindows });
  let inferred = start;
  if (!inferred) {
    const dates = [
      ...(feedEntries || []).filter(row => row.eventId === eventId).map(row => row.date),
      ...(feedChecks || []).filter(row => row.eventId === eventId).map(row => row.date),
    ].filter(Boolean).sort();
    inferred = dates[0] || null;
  }
  if (!inferred) return { kind: 'none' };
  return f1MeasuredHayOnEventDay({
    eventId,
    date,
    openDate: inferred,
    openTime: startTime,
    feedEntries,
    feedChecks,
    feedCheckItems,
    batches,
    feedTypes,
  });
}

/** OI-0276: subtle hover notes when leftover hay is not counted in NPK (no "partial"). */
export const RESIDUAL_NPK_NOTE_NO_PCT = 'Leftover hay not counted — feed type has no NPK %';
export const RESIDUAL_NPK_NOTE_NO_WEIGHT_DM = 'Leftover hay not counted — feed has no weight or DM %';

/**
 * #459: earliest recorded group-window start (YYYY-MM-DD), or null if none.
 */
export function earliestGroupWindowDate(groupWindows = []) {
  let min = null;
  for (const gw of groupWindows || []) {
    const raw = gw?.dateJoined || gw?.date_joined;
    if (!raw) continue;
    const iso = String(raw).slice(0, 10);
    if (!min || iso < min) min = iso;
  }
  return min;
}

/** True when the selected period starts before the first recorded group window. */
export function periodStartsBeforeFirstGroupWindow(periodStart, earliestWindowDate) {
  if (!periodStart || !earliestWindowDate) return false;
  return String(periodStart).slice(0, 10) < String(earliestWindowDate).slice(0, 10);
}


/** OI-0276: hover note for a metrics row / totals with skipped residual hay, else null. */
export function residualNpkNote(metrics) {
  if (!metrics) return null;
  const notes = [];
  if (metrics.residualNpkSkippedNoPct) notes.push(RESIDUAL_NPK_NOTE_NO_PCT);
  if (metrics.residualNpkSkippedNoWeightDm) notes.push(RESIDUAL_NPK_NOTE_NO_WEIGHT_DM);
  return notes.length ? notes.join('; ') : null;
}

/**
 * Residual-feed NPK (R1) left on `locationId` from close readings in the window.
 * OI-0276 (amends R1): a positive residual with no N/P/K %, or no weight / DM,
 * contributes 0 and is reported as skipped — it never nulls the totals.
 * `known` stays true; `skippedNoPct` / `skippedNoWeightDm` count the skips.
 */
export function residualFeedNpkForLocation(locationId, {
  windowStart,
  windowEnd,
  events = [],
  feedChecks = [],
  feedCheckItems = [],
  batches = {},
  feedTypes = {},
  batchNutritionalProfiles = [],
} = {}) {
  const batchMap = mapById(batches);
  const typeMap = mapById(feedTypes);
  let nKg = 0;
  let pKg = 0;
  let kKg = 0;
  let skippedNoPct = 0;
  let skippedNoWeightDm = 0;

  for (const check of feedChecks || []) {
    if (!check?.isCloseReading) continue;
    if (!check.date || check.date < windowStart || check.date > windowEnd) continue;
    const event = (events || []).find(e => e.id === check.eventId);
    if (!event?.dateOut) continue;
    // Residual only counts when the close reading is in-window for a closed event.
    const items = (feedCheckItems || []).filter(i => i.feedCheckId === check.id && i.locationId === locationId);
    for (const item of items) {
      const qty = Number(item.remainingQuantity);
      if (!(Number.isFinite(qty)) || qty <= 0) continue;
      const batch = item.batchId ? batchMap[item.batchId] : null;
      const snap = feedSnapshot(item, batchMap);
      const weight = Number(snap.weight);
      const dmPct = Number(snap.dmPct);
      if (!(Number.isFinite(weight) && weight > 0) || !(Number.isFinite(dmPct) && dmPct > 0)) {
        skippedNoWeightDm += 1; // OI-0276: adds 0
        continue;
      }
      const dmMass = qty * weight * dmPct / 100;
      const feedTypeId = snap.feedTypeId || item.feedTypeId || batch?.feedTypeId || null;
      const pct = resolveResidualNpkPercents({
        batchId: item.batchId,
        feedTypeId,
        batchNutritionalProfiles,
        feedTypes: typeMap,
      });
      if (pct.n == null || pct.p == null || pct.k == null) {
        skippedNoPct += 1; // OI-0276: adds 0
        continue;
      }
      nKg += dmMass * pct.n / 100;
      pKg += dmMass * pct.p / 100;
      kKg += dmMass * pct.k / 100;
    }
  }

  return { nKg, pKg, kKg, known: true, skippedNoPct, skippedNoWeightDm };
}

/**
 * Compute management metrics for one location over [windowStart, windowEnd].
 */
/**
 * #579: known-weight demand rows for one event on one date. Close-day
 * (`isClose`) extends windows leaving that day the same way the allocation
 * does, then keeps head > 0, known weight and kg > 0. Group id is
 * `row.groupWindow.groupId`.
 */
export function eventDayDemandRows(eventId, date, ctx = {}, { isClose = false } = {}) {
  return eventDayDemandRowsFn(eventId, ctx)(date, { isClose });
}

/** Per-event factory: hoists start date, event group windows, and class map. */
function eventDayDemandRowsFn(eventId, ctx = {}) {
  if (!eventId) return () => [];
  const {
    paddockWindows = [], groupWindows = [], memberships = [], animals = [],
    animalClasses = [], animalWeightRecords = [], calvingRecords = EMPTY_CALVING_RECORDS,
    animalLactationPeriods = EMPTY_LACTATION_PERIODS,
  } = ctx;
  const event = ctx.event?.id === eventId
    ? ctx.event
    : (ctx.events || ctx.linkEvents || []).find(e => e.id === eventId);
  if (!event) return () => [];
  const openDate = deriveEventStartDate(eventId, { paddockWindows, groupWindows, event }) || event.dateIn || null;
  const dateOut = event.dateOut ?? null;
  const evGws = (groupWindows || []).filter(gw => gw.eventId === eventId);
  const classes = Array.isArray(animalClasses)
    ? Object.fromEntries(animalClasses.map(c => [c.id, c]))
    : (animalClasses || {});
  return (date, { isClose = false } = {}) => {
    if (!date) return [];
    const gws = isClose
      ? evGws.map(gw => (gw.dateLeft === date ? { ...gw, dateLeft: addDays(date, 1) } : gw))
      : evGws;
    const decorated = { id: eventId, dateIn: openDate, dateOut: isClose ? addDays(date, 1) : dateOut };
    const rows = [];
    for (const row of groupWindowsDailyDemand(date, {
      groupWindows: gws, memberships, animals, animalClasses: classes, animalWeightRecords,
      calvingRecords,
      animalLactationPeriods,
      events: [decorated], groups: [],
    })) {
      if (row.eventId !== eventId || !(row.head > 0)) continue;
      if (!(Number.isFinite(row.avgWeightKg) && row.avgWeightKg > 0)) continue;
      if (!(row.kg > 0)) continue;
      rows.push(row);
    }
    return rows;
  };
}

function eventDayDemandShare(event, date, groupId, ctx, { isClose = false } = {}) {
  if (!event || !groupId) return 0;
  const rows = eventDayDemandRowsFn(event.id, { ...ctx, event })(date, { isClose });
  let total = 0;
  let mine = 0;
  for (const row of rows) {
    total += row.kg;
    if (row.groupWindow?.groupId === groupId) mine += row.kg;
  }
  return total > 0 ? mine / total : 0;
}


/** Stable empty default so omitted ctx.calvingRecords does not bust pass-memo identity. */
const EMPTY_CALVING_RECORDS = Object.freeze([]);
const EMPTY_LACTATION_PERIODS = Object.freeze([]);

function baseAllocKey(event, ctx) {
  const {
    today = getLocalTodayStr(), paddockWindows = [], groupWindows = [], memberships = [], animals = [],
    animalClasses = [], animalWeightRecords = [], calvingRecords = EMPTY_CALVING_RECORDS, animalLactationPeriods = EMPTY_LACTATION_PERIODS, locationsById = null, locations = [],
    feedEntries = [], feedChecks = [], feedCheckItems = [], batches = [], feedTypes = [],
  } = ctx;
  return [
    ref(event), today, ref(ctx.events), ref(ctx.linkEvents), ref(paddockWindows), ref(groupWindows), ref(memberships), ref(animals),
    ref(animalClasses), ref(animalWeightRecords), ref(calvingRecords), ref(animalLactationPeriods), ref(locationsById || locations), ref(feedEntries),
    ref(feedChecks), ref(feedCheckItems), ref(batches), ref(feedTypes),
    NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
  ].join('|');
}

/**
 * #541 R1: the one event-wide pasture / hay allocation (unadjusted for a
 * move-day carry). Demand is the event's own known-weight daily need
 * (OI-0279, one window per group per day); on the close date (Ch1) the
 * windows leaving then still count, cut to the close time by the allocation.
 * Memoised per render pass. Exported for tests (#579).
 */
export function baseEventAllocationForMetrics(event, ctx = {}) {
  const key = metricsPassActive() ? baseAllocKey(event, ctx) : null;
  return passMemo('baseEventAllocationForMetrics', key, () => {
    const {
      today = getLocalTodayStr(), paddockWindows = [], groupWindows = [],
      locationsById = null, locations = [],
      feedEntries = [], feedChecks = [], feedCheckItems = [], batches = [], feedTypes = [],
    } = ctx;
    const eventId = event.id;
    const openDate = deriveEventStartDate(eventId, { paddockWindows, groupWindows, event }) || event.dateIn || null;
    const openTime = deriveEventStartTime(eventId, openDate, { paddockWindows, groupWindows });
    const dateOut = event.dateOut ?? null;
    const closeTime = deriveEventCloseTime(eventId, dateOut, event.timeOut ?? null, { paddockWindows, groupWindows });
    const demandByDate = new Map();
    const lastDate = dateOut || today;
    if (openDate && lastDate >= openDate) {
      const rowsOnDate = eventDayDemandRowsFn(eventId, { ...ctx, event });
      // Group overlap prevention (b): a group also in another overlapping event
      // counts here only for the hours that event does not count (latest-joined wins).
      const keepFor = crossEventKeepFn({ events: ctx.linkEvents ?? ctx.events ?? [], paddockWindows, groupWindows, today });
      for (const date of eachDateInclusive(openDate, lastDate)) {
        const isClose = !!(dateOut && date === dateOut);
        let kg = 0;
        for (const row of rowsOnDate(date, { isClose })) {
          kg += row.kg * keepFor(row.groupWindow, date);
        }
        demandByDate.set(date, kg);
      }
    }
    const locs = locationsById || new Map((locations || []).map(l => [l.id, l]));
    return eventDmiAllocation({
      hayArgs: { eventId, openDate, openTime, feedEntries, feedChecks, feedCheckItems, batches, feedTypes },
      dateOut,
      closeTime,
      through: dateOut ? null : today,
      demandByDate,
      paddockWindows,
      locationsById: locs,
      noPastureOnlyDayHay: NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
    });
  });
}

/** Pass-memoised index of move-day leaving (on a closing event's dateOut) and joining windows. */
function moveDayLinkIndex(events, groupWindows) {
  const key = metricsPassActive() ? `${ref(events)}|${ref(groupWindows)}` : null;
  return passMemo('moveDayLinkIndex', key, () => {
    const eventsById = new Map((events || []).map(e => [e.id, e]));
    const leaving = new Map();
    const joining = new Map();
    const push = (map, key, row) => {
      const list = map.get(key);
      if (list) list.push(row);
      else map.set(key, [row]);
    };
    for (const gw of groupWindows || []) {
      if (!gw?.groupId) continue;
      if (gw.dateJoined) {
        push(joining, `${gw.groupId}|${gw.dateJoined}`, {
          eventId: gw.eventId, groupId: gw.groupId, date: gw.dateJoined, window: gw,
        });
      }
      if (!gw.dateLeft) continue;
      const ev = eventsById.get(gw.eventId);
      if (!ev || ev.dateOut !== gw.dateLeft) continue;
      push(leaving, `${gw.groupId}|${gw.dateLeft}`, {
        eventId: gw.eventId, groupId: gw.groupId, date: gw.dateLeft, window: gw,
      });
    }
    return { leaving, joining };
  });
}

function moveDayLinksForEvent(event, ctx) {
  const events = ctx.linkEvents ?? ctx.events ?? [];
  const groupWindows = ctx.groupWindows || [];
  const eventsById = new Map(events.map(e => [e.id, e]));
  const index = moveDayLinkIndex(events, groupWindows);
  const outgoing = [];
  const incoming = [];
  const seenOut = new Set();
  const seenIn = new Set();
  if (event.dateOut) {
    for (const gw of groupWindows) {
      if (gw.eventId !== event.id || gw.dateLeft !== event.dateOut || !gw.groupId) continue;
      const key = `${gw.groupId}|${gw.dateLeft}`;
      for (const dest of index.joining.get(key) || []) {
        if (dest.eventId === event.id || !eventsById.has(dest.eventId)) continue;
        const id = `${event.id}|${dest.eventId}|${gw.groupId}|${gw.dateLeft}`;
        if (seenOut.has(id)) continue;
        seenOut.add(id);
        outgoing.push({
          fromEventId: event.id, toEventId: dest.eventId, groupId: gw.groupId, date: gw.dateLeft,
        });
      }
    }
  }
  for (const gw of groupWindows) {
    if (gw.eventId !== event.id || !gw.dateJoined || !gw.groupId) continue;
    const key = `${gw.groupId}|${gw.dateJoined}`;
    for (const src of index.leaving.get(key) || []) {
      if (src.eventId === event.id || !eventsById.has(src.eventId)) continue;
      const id = `${src.eventId}|${event.id}|${gw.groupId}|${gw.dateJoined}`;
      if (seenIn.has(id)) continue;
      seenIn.add(id);
      incoming.push({
        fromEventId: src.eventId, toEventId: event.id, groupId: gw.groupId, date: gw.dateJoined,
      });
    }
  }
  return { outgoing, incoming };
}

/**
 * #541 R1 + #579 R2: the Locations / Period totals / past-block / Home /
 * MAP-1 allocation. When a group leaves this event at its close on D and
 * joins another event on D (or the reverse), pasture on the destination and
 * hay over need on the source are adjusted by the moved group's carry. The
 * cached base allocation is never mutated.
 */
export function eventAllocationForMetrics(event, ctx = {}) {
  const linkEvents = ctx.linkEvents ?? ctx.events;
  const key = metricsPassActive()
    ? `${baseAllocKey(event, ctx)}|${ref(linkEvents)}`
    : null;
  return passMemo('eventAllocationForMetrics', key, () => {
    const base = baseEventAllocationForMetrics(event, ctx);
    const { outgoing, incoming } = moveDayLinksForEvent(event, { ...ctx, linkEvents });
    if (!outgoing.length && !incoming.length) return base;

    const otherAlloc = (id) => {
      const other = (linkEvents || []).find(e => e.id === id);
      return other ? baseEventAllocationForMetrics(other, ctx) : null;
    };
    const isCloseOf = (ev, date) => !!(ev?.dateOut && ev.dateOut === date);
    // CALC_PRIMITIVES §4 (#579): the carry comes from the leaving and joining
    // fractions of the move day; an untimed move day splits 0.5 / 0.5 (S4), so
    // the old "carry = 0 when the close is untimed" gate is gone.

    const pastureAdj = new Map();
    const hayOverAdj = new Map();
    const addAdj = (map, date, amt) => {
      if (amt > 0) map.set(date, (map.get(date) || 0) + amt);
    };

    for (const link of outgoing) {
      const fromDay = base.byDate.get(link.date);
      const toAlloc = otherAlloc(link.toEventId);
      const toDay = toAlloc?.byDate.get(link.date);
      const toEvent = (linkEvents || []).find(e => e.id === link.toEventId);
      const carry = moveDayCarryKg({
        fromDay,
        toDay,
        fromShare: eventDayDemandShare(event, link.date, link.groupId, ctx, { isClose: true }),
        toShare: eventDayDemandShare(toEvent, link.date, link.groupId, ctx, { isClose: isCloseOf(toEvent, link.date) }),
        toEventOpen: !toEvent?.dateOut,
      });
      addAdj(hayOverAdj, link.date, carry);
    }
    for (const link of incoming) {
      const toDay = base.byDate.get(link.date);
      const fromAlloc = otherAlloc(link.fromEventId);
      const fromDay = fromAlloc?.byDate.get(link.date);
      const fromEvent = (linkEvents || []).find(e => e.id === link.fromEventId);
      const carry = moveDayCarryKg({
        fromDay,
        toDay,
        fromShare: eventDayDemandShare(fromEvent, link.date, link.groupId, ctx, { isClose: true }),
        toShare: eventDayDemandShare(event, link.date, link.groupId, ctx, { isClose: isCloseOf(event, link.date) }),
        toEventOpen: !event.dateOut,
      });
      addAdj(pastureAdj, link.date, carry);
    }

    let any = false;
    for (const date of new Set([...pastureAdj.keys(), ...hayOverAdj.keys()])) {
      if ((pastureAdj.get(date) || 0) > 0 || (hayOverAdj.get(date) || 0) > 0) any = true;
    }
    if (!any) return base;

    const byDate = new Map(base.byDate);
    let pastureDmiKg = base.pastureDmiKg;
    let hayOverNeedKg = base.hayOverNeedKg;
    for (const date of new Set([...pastureAdj.keys(), ...hayOverAdj.keys()])) {
      const day = base.byDate.get(date);
      if (!day) continue;
      const pAdj = pastureAdj.get(date) || 0;
      const hAdj = hayOverAdj.get(date) || 0;
      if (!(pAdj > 0) && !(hAdj > 0)) continue;
      const copy = { ...day };
      if (pAdj > 0) {
        copy.pasture = Math.max(0, day.pasture - pAdj);
        if (day.kind !== 'unknown') pastureDmiKg -= pAdj;
      }
      if (hAdj > 0) {
        copy.hayOver = Math.max(0, day.hayOver - hAdj);
        hayOverNeedKg -= hAdj;
      }
      byDate.set(date, copy);
    }
    if (pastureDmiKg < 0) pastureDmiKg = 0;
    if (hayOverNeedKg < 0) hayOverNeedKg = 0;
    return { ...base, byDate, pastureDmiKg, hayOverNeedKg };
  });
}

export function computeLocationMetrics(location, ctx) {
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
    calvingRecords = EMPTY_CALVING_RECORDS,
    animalLactationPeriods = EMPTY_LACTATION_PERIODS,
    locations = [],
    observations = [],
    feedEntries = [],
    feedChecks = [],
    feedCheckItems = [],
    batches = [],
    feedTypes = [],
    batchNutritionalProfiles = [],
    // OI-0264 Mw1: restrict this location's contribution to one paddock window
    // (past-block label). Full paddockWindows still drive acre shares + Al1.
    onlyPaddockWindowId = null,
    // #579: full event list for move-day links when `events` is narrowed
    // (past blocks pass events: [event] and linkEvents: the original list).
    linkEvents = null,
  } = ctx;

  const empty = {
    locationId: location?.id,
    locationName: location?.name || '',
    areaHectares: location?.areaHectares ?? null,
    hasArea: areaHaOf(location) != null,
    dmiKg: null,
    dmiKnown: false,
    auds: 0,
    audsKnown: true,
    nKg: 0,
    pKg: 0,
    kKg: 0,
    npkKnown: true,
    residualNpkSkippedNoPct: 0,
    residualNpkSkippedNoWeightDm: 0,
    avgScore: null,
    scoreKnown: false,
    dmiPartial: false,
    dmiHayUnknown: false,
    dmiWeightUnknown: false,
    dmiFeedCheckNeeded: false,
    npkPartial: false,
    // OI-0250 strip fields (Sz): stored missing-DM → 0; strip pasture ignores F1 sticky
    storedFeedDmiKg: 0,
    // #466 Dl1: display-only extras (event's stored feed eaten in the window, hay over need).
    eventStoredFeedDmiKg: 0,
    eventHayOverNeedKg: 0,
    stripPastureDmiKg: null,
    stripDmiPartial: false,
    dmiBasisNote: null,
    eventCount: 0,
    // #533 (additive): days with a 100% stored feed window in the window. 0 when none, for an eligible
    // (pasture / mixed-use, not archived) location only; null (shows "—") for an ineligible one.
    baleDays: isManagementLocation(location) ? 0 : null,
    // #526 MAP-1: distinct farm-local days that count in dmiKg (popup + N1 no-data rule).
    countedDays: 0,
    // OI-0278: per-area metrics are canonical per hectare; display converts.
    dmiPerHa: null,
    audsPerHa: null,
    nPerHa: null,
    pPerHa: null,
    kPerHa: null,
  };

  if (!location?.id || !windowStart || !windowEnd) return empty;

  const locationsById = new Map((locations || []).map(l => [l.id, l]));
  const isMine = (pw) => pw.locationId === location.id
    && (!onlyPaddockWindowId || pw.id === onlyPaddockWindowId);
  const locPws = (paddockWindows || []).filter(isMine);
  // Acre share of "mine" in a pool; identical to the location share unless scoped to one window.
  const scopedShare = (pool) => {
    if (!pool.length) return 0;
    const sumW = pool.reduce((sum, pw) => sum + effectiveAreaHa(pw, locationsById), 0);
    const mine = pool.filter(isMine);
    const myW = mine.reduce((sum, pw) => sum + effectiveAreaHa(pw, locationsById), 0);
    if (sumW > 0) return myW / sumW;
    return mine.length / Math.max(1, pool.length);
  };
  const shareInPool = (pool) => (onlyPaddockWindowId
    ? scopedShare(pool)
    : acreShareForLocation(pool, location.id, locationsById));
  const aniAu = getCalcByName('ANI-AU');
  const aniAud = getCalcByName('ANI-AUD');
  const npk1 = getCalcByName('NPK-1');

  let auds = 0;
  let nKg = 0;
  let pKg = 0;
  let kKg = 0;
  let eventIds = new Set();
  let npkKnownSlices = 0;
  let npkUnknownSlices = 0;
  let dmiKg = 0;
  let dmiDays = 0;
  let dmiKnownSlices = 0;
  let dmiUnknownSlices = 0;
  // OI-0285: F1 hay-unknown location-days add nothing to the column (Zp, like
  // weights). Their known-weight slices stop counting as known for that day.
  let dmiHayUnknownDays = 0;
  let dmiHayVoidedKnownSlices = 0;
  const hayUnknownEventDates = new Set(); // #526: `${eventId}|${date}` voided days (not counted)
  // OI-0285 B (Tim t1475u): open event, hay held with no feed check since →
  // hay eaten 0, pasture = full need; KNOWN days, flagged "Feed check needed".
  let dmiFeedCheckNeededDays = 0;
  const knownSlicesByEventDate = new Map(); // eventId → date → known slice count
  let storedFeedDmiKg = 0; // OI-0250 Sz strip
  // #466 Dl1 (display only, no calc input): the events' stored feed eaten across all
  // their grazing windows in these dates, and hay beyond need (11-18 rule floor; not netted).
  let eventStoredFeedDmiKg = 0;
  let eventHayOverNeedKg = 0;
  let stripPastureDmiKg = 0;
  let anyDemandDay = false;
  const demandRowsUsed = []; // OI-0279 basis note

  // L1: one class map and one demand event list per render pass (same inputs →
  // same objects), so the group-day demand memo is shared across location rows.
  const classMap = passMemo('lmClassMap', metricsPassActive() ? String(ref(animalClasses)) : null,
    () => (Array.isArray(animalClasses)
      ? Object.fromEntries((animalClasses || []).map(c => [c.id, c]))
      : (animalClasses || {})));
  const eventsForDemand = passMemo('lmEventsForDemand', metricsPassActive()
    // Keyed by the event objects, not the list: every past block of one event
    // (Mw1 passes a fresh [event]) shares one demand per day.
    ? `${(events || []).map(ref).join(',')}|${ref(paddockWindows)}|${ref(groupWindows)}` : null,
  () => (events || []).map(event => ({
    id: event.id,
    dateIn: event.dateIn
      || deriveEventStartDate(event.id, { paddockWindows, groupWindows, event }),
    dateOut: event.dateOut ?? null,
  })).filter(e => e.dateIn));
  const eventsById = new Map((events || []).map(e => [e.id, e]));
  const demandOpts = {
    groupWindows,
    memberships,
    animals,
    animalClasses: classMap,
    animalWeightRecords,
    calvingRecords,
    animalLactationPeriods,
    events: eventsForDemand,
    groups: [],
  };

  const through = windowEnd > today ? today : windowEnd;
  // Group overlap prevention (b): one window per group per instant across events.
  const crossKeep = crossEventKeepFn({ events: linkEvents ?? events ?? [], paddockWindows, groupWindows, today });
  for (const date of eachDateInclusive(windowStart, through)) {
    const openHere = openPaddockWindowsOnDate(locPws, { date });
    if (openHere.length) anyDemandDay = true;

    // --- AUDs + excretion NPK (Kc) via S1 day×acres among open paddocks ---
    const eventIdsToday = new Set([
      ...openHere.map(pw => pw.eventId),
      // Also walk events whose group is present even if this loc's pw list was empty that day
    ]);
    // Prefer events that touch this location historically (any pw), open today farm-wide
    for (const pw of locPws) eventIdsToday.add(pw.eventId);

    for (const eventId of eventIdsToday) {
      const event = eventsById.get(eventId);
      if (!event) continue;
      const eventStart = deriveEventStartDate(event.id, { paddockWindows, groupWindows, event }) || event.dateIn;
      if (!eventStart) continue;
      const decorated = { id: event.id, dateIn: eventStart, dateOut: event.dateOut ?? null };
      const isCloseDate = !!(event.dateOut && date === event.dateOut);
      // #579 R1.1: the close date is present; the fraction decides how much counts.
      if (!eventOpenOn(decorated, date) && !isCloseDate) continue;

      const closeTime = isCloseDate
        ? deriveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows })
        : undefined;
      // #579 R1.3: Ch1 pool on the close date (windows open that day plus those
      // closing at or after the close time). Other dates stay date-exclusive.
      const eventOpen = isCloseDate
        ? eventWindowsOnDate(paddockWindows, { eventId, date, dateOut: event.dateOut, closeTime })
        : openPaddockWindowsOnDate(paddockWindows, { eventId, date });
      const openMine = eventOpen.filter(isMine);
      if (!openMine.length) continue;

      eventIds.add(eventId);
      // OI-0256 Mx1: NPK keeps all open windows; on mixed events AUDs omit no_pasture
      // (infer from other open windows). Solo no_pasture still keeps its own AUDs.
      const pasturePool = pastureInferenceWindows(eventOpen);
      const mineNoPastureOnly = openMine.every(isNoPasturePw);
      let audShare;
      if (mineNoPastureOnly && pasturePool.length === 0) {
        audShare = shareInPool(eventOpen);
      } else if (mineNoPastureOnly) {
        audShare = 0;
      } else {
        audShare = shareInPool(pasturePool.length ? pasturePool : eventOpen);
      }
      const npkShare = shareInPool(eventOpen);
      if (!(audShare > 0) && !(npkShare > 0)) continue;

      // #579 R1.4: on the close date, windows leaving that day still count
      // midnight → the event close instant (same as DMI).
      // OI-0305 B: one window per group per event-day (shared rule), so a
      // duplicated group-window row never double counts AUDs or NPK.
      const gws = groupWindowsForEventDay(groupWindows, eventId, date, isCloseDate, {
        eventDateOut: event.dateOut ?? null, eventTimeOut: event.timeOut ?? null, throughDate: today,
      });
      for (const gw of gws) {
        const now = gw.dateLeft || event.dateOut || today;
        const liveHead = getLiveWindowHeadCount(gw, { memberships, animals, now });
        if (!(liveHead > 0)) continue;
        // Group overlap prevention (b): cross-event keep (latest-joined wins).
        const frac = applyGroupDayKeep(groupPresenceFractionOnDate(gw, date, {
          eventDateOut: event.dateOut,
          eventTimeOut: event.timeOut,
          throughDate: today,
          ...(isCloseDate ? { closeTime } : {}),
        }), crossKeep(gw, date));
        if (!(frac > 0)) continue;

        const liveAvg = getLiveWindowAvgWeight(gw, {
          memberships, animals, animalClasses, animalWeightRecords, now,
        });

        const au = aniAu
          ? aniAu.fn({ headCount: liveHead, avgWeightKg: liveAvg || 0 })
          : (liveHead * (liveAvg || 0)) / 453.6;
        const dayAuds = aniAud ? aniAud.fn({ au, days: frac }) : au * frac;
        if (audShare > 0) auds += dayAuds * audShare;

        // OI-0279: class rates from the group's member mix that day.
        const exc = groupDayExcretionRates(gw, date, { memberships, animals, animalClasses: classMap, animalWeightRecords }, DEFAULT_EXC);
        // OI-0249 Gg: keep known-weight groups; count missing-weight as unknown slices (Zp).
        // OI-0256 Mx1: no_pasture window still participates in NPK deposits.
        if (npkShare > 0 && npk1 && liveAvg > 0) {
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
        } else if (npkShare > 0 && liveHead > 0 && !(liveAvg > 0)) {
          npkUnknownSlices += 1;
        }
      }
    }

    // --- Implied pasture DMI (F1 / OI-0258; peer-scoped unknown weights) ---
    if (!openHere.length) continue;

    const rows = groupWindowsDailyDemand(date, demandOpts);
    if (!rows.length) continue;

    const openEventIds = new Set(openHere.map(pw => pw.eventId));
    const relevantRows = rows.filter(r => openEventIds.has(r.eventId));
    if (!relevantRows.length) continue;

    // OI-0249 Gg: skip only the missing-weight group; keep other groups that day.
    const knownRows = [];
    for (const row of relevantRows) {
      if (!(row.head > 0)) continue;
      if (Number.isFinite(row.avgWeightKg) && row.avgWeightKg > 0) {
        knownRows.push(row);
        dmiKnownSlices += 1;
        if (!knownSlicesByEventDate.has(row.eventId)) knownSlicesByEventDate.set(row.eventId, new Map());
        const byDay = knownSlicesByEventDate.get(row.eventId);
        byDay.set(date, (byDay.get(date) || 0) + 1);
      } else {
        dmiUnknownSlices += 1;
      }
    }

    for (const r of knownRows) {
      if (!(r.kg > 0)) continue;
      demandRowsUsed.push(r);
    }
  }

  // #541 R1/R4: every event touching this location reads the ONE event-wide
  // allocation (eventDmiAllocation: sweep-line, per-day floor, Ch1 close day,
  // R5 open day) and takes this location's / window's share of the days in
  // [windowStart, through] — never re-spreading span hay over its own dates.
  // OI-0285: an unknown hay day adds nothing to the column (dmiKg /
  // storedFeedDmiKg / dmiDays) and marks it partial (Zp); the Sz strip still
  // uses stored 0 those days. OI-0285 B: an open event's "no check yet" day is
  // known (hay 0 on that pool, pasture = need − known hay), flagged.
  const countedDates = new Set(); // #526 MAP-1
  const touchedEventIds = new Set(locPws.map(pw => pw.eventId));
  for (const eventId of touchedEventIds) {
    const event = eventsById.get(eventId);
    if (!event) continue;
    const alloc = eventAllocationForMetrics(event, {
      today, paddockWindows, groupWindows, memberships, animals, animalClasses: classMap,
      animalWeightRecords, calvingRecords, animalLactationPeriods, locationsById, feedEntries, feedChecks, feedCheckItems, batches, feedTypes,
      events, linkEvents: linkEvents ?? events,
    });
    if (!alloc.dates.length) continue;
    let touched = false;
    for (const date of alloc.dates) {
      if (date < windowStart || date > through) continue;
      const day = alloc.byDate.get(date);
      // Grazing / mixed days: share among grazing windows (Mx-a). Flagged-only
      // days: share among flagged windows (MAP-2 acreShareAmong / #569).
      const sharePool = day.noPastureOnly ? (day.flagged || []) : day.grazing;
      let share = 0;
      for (const pw of sharePool) if (isMine(pw)) share += day.shareByPw.get(pw.id) || 0;
      if (!(share > 0)) continue;
      // Ch1: an untimed close day is 0 hours — nothing to count or void.
      if (!(day.need > 0) && !(day.hay > 0)) continue;
      touched = true;
      anyDemandDay = true;
      if (day.kind === 'unknown' && !(day.pendingCheck && !event.dateOut)) {
        hayUnknownEventDates.add(`${eventId}|${date}`);
        dmiHayUnknownDays += 1;
        dmiHayVoidedKnownSlices += knownSlicesByEventDate.get(eventId)?.get(date) || 0;
        // #569 / Mt1: an unknown-hay flagged-only day adds nothing to stored
        // or to strip pasture (the grazing unknown path would add full need).
        if (!day.noPastureOnly) stripPastureDmiKg += day.need * share;
        continue;
      }
      if (day.kind === 'unknown') dmiFeedCheckNeededDays += 1;
      const pasture = day.pasture * share;
      dmiKg += pasture;
      stripPastureDmiKg += pasture;
      storedFeedDmiKg += day.hay * share;
      if (day.need > 0) {
        dmiDays += 1;
        // MAP-1 countedDays is grazing days only (no_pasture excluded).
        if (!day.noPastureOnly) countedDates.add(date);
      }
    }
    // #466 Dl1 / #541 R4: event-wide constants (the event's measured hay once).
    if (touched) {
      eventStoredFeedDmiKg += alloc.storedFeedDmiKg;
      eventHayOverNeedKg += alloc.hayOverNeedKg;
    }
  }

  // R1: residual-feed NPK on this location (close readings), does not change DMI/AUDs
  const residual = residualFeedNpkForLocation(location.id, {
    windowStart,
    windowEnd: through,
    events,
    feedChecks,
    feedCheckItems,
    batches,
    feedTypes,
    batchNutritionalProfiles,
  });
  // OI-0276: always add what is known; skipped residual (no % / weight / DM)
  // adds 0 and never blanks manure NPK. R1 season-sticky unknown retired.
  nKg += residual.nKg;
  pKg += residual.pKg;
  kKg += residual.kKg;

  // Avg pasture score from observations in window (forageQuality 1–100)
  const scores = (observations || [])
    .filter(o => o.locationId === location.id
      && o.forageQuality != null
      && Number.isFinite(Number(o.forageQuality))
      && (!o.observedAt || (o.observedAt.slice(0, 10) >= windowStart && o.observedAt.slice(0, 10) <= windowEnd)))
    .map(o => Number(o.forageQuality));
  const scorePool = scores.length
    ? scores
    : (observations || [])
      .filter(o => o.locationId === location.id && o.forageQuality != null && Number.isFinite(Number(o.forageQuality)))
      .map(o => Number(o.forageQuality));
  const avgScore = scorePool.length
    ? scorePool.reduce((s, v) => s + v, 0) / scorePool.length
    : null;

  // #526 MAP-1: a day counts when an event had need that day, this location was grazing
  // it (open land window, no_pasture excluded; Ch1 close day included), and the day was
  // not voided as hay-unknown (collected from the allocation above).
  const countedDays = countedDates.size;

  const ha = areaHaOf(location);
  // Zp (weights): sum known slices; dash only when nothing known remains; never-present = 0.
  // OI-0285: F1 hay-unknown days follow the same Zp rule (no longer season-sticky):
  // they add nothing, the season is the known sum marked partial, and it is —
  // only when every DMI day is hay- or weight-unknown. OI-0276: R1 residual
  // unknown no longer blanks NPK (skipped residual adds 0, hover note only).
  const dmiHasKnown = dmiKnownSlices > 0;
  const dmiHasUnknown = dmiUnknownSlices > 0;
  const colKnownSlices = Math.max(0, dmiKnownSlices - dmiHayVoidedKnownSlices);
  const colHasKnown = colKnownSlices > 0;
  const colHasUnknown = dmiHasUnknown || dmiHayUnknownDays > 0;
  const dmiPartial = colHasKnown && colHasUnknown;
  const dmiUnknown = colHasUnknown && !colHasKnown;
  const dmiHayPartial = dmiHayUnknownDays > 0;
  const finalDmi = dmiUnknown ? null : dmiKg;
  const dmiKnown = !dmiUnknown && (colHasKnown || dmiDays > 0 || !anyDemandDay || finalDmi === 0);
  const npkHasKnown = npkKnownSlices > 0;
  const npkHasUnknown = npkUnknownSlices > 0;
  const npkPartial = npkHasKnown && npkHasUnknown;
  const npkKnown = npkHasKnown || !npkHasUnknown;
  // OI-0250 strip: Sz does not sticky-null on missing-DM; Pp partial = weight unknowns only.
  const stripDmiPartial = dmiHasKnown && dmiHasUnknown;
  const stripPastureUnknown = dmiHasUnknown && !dmiHasKnown;
  const finalStripPasture = stripPastureUnknown ? null : stripPastureDmiKg;

  return {
    locationId: location.id,
    locationName: location.name || '',
    areaHectares: location.areaHectares ?? null,
    hasArea: ha != null,
    dmiKg: finalDmi,
    dmiKnown: dmiKnown || finalDmi === 0,
    dmiPartial,
    // OI-0285: some DMI days were hay-unknown (hover note reason; no new marker).
    dmiHayUnknown: dmiHayPartial,
    // OI-0285: some DMI slices had no weight (OI-0249) — names the weight reason.
    dmiWeightUnknown: dmiHasUnknown,
    // OI-0285 B: some counted days are hay-0 estimates on an open event with no
    // feed check since the feed went out (~ marker + "Feed check needed").
    dmiFeedCheckNeeded: finalDmi != null && dmiFeedCheckNeededDays > 0,
    auds,
    audsKnown: true,
    nKg: npkKnown ? nKg : null,
    pKg: npkKnown ? pKg : null,
    kKg: npkKnown ? kKg : null,
    npkKnown,
    npkPartial,
    residualNpkSkippedNoPct: residual.skippedNoPct,
    residualNpkSkippedNoWeightDm: residual.skippedNoWeightDm,
    avgScore,
    scoreKnown: avgScore != null,
    storedFeedDmiKg,
    eventStoredFeedDmiKg,
    eventHayOverNeedKg,
    stripPastureDmiKg: finalStripPasture,
    stripDmiPartial,
    dmiBasisNote: dmiBasisNote(demandRowsUsed),
    eventCount: eventIds.size,
    baleDays: isManagementLocation(location) ? baleGrazedDays(locPws, location.id, { windowStart, windowEnd, today }).size : null,
    countedDays,
    dmiPerHa: ha != null && finalDmi != null ? finalDmi / ha : null,
    audsPerHa: ha != null ? auds / ha : null,
    nPerHa: ha != null && npkKnown ? nKg / ha : null,
    pPerHa: ha != null && npkKnown ? pKg / ha : null,
    kPerHa: ha != null && npkKnown ? kKg / ha : null,
  };
}

/**
 * Build metric rows for all X1 locations.
 */
export function buildLocationMetricRows(locations, ctx) {
  // OI-0251 Ap: same X1 set as the calendar Period totals (archived included
  // unless the farm setting is explicitly off; ctx.farmSettings absent → on).
  return filterMetricLocations(locations, ctx?.farmSettings).map(loc => computeLocationMetrics(loc, {
    ...ctx,
    locations,
  }));
}

/**
 * OI-0250 period-totals strip: sum Af visible location rows.
 * En pasture/stored/total; Nk separate N/P/K; Sz stored always numeric;
 * Pp partial only from unknown-weight (non-DM) slices.
 * #451: `history` (winterHistoryTotals) adds the winter hay history's pasture
 * (11-18 rule) and hay eaten; it has no location, so it is added once here.
 */
export function aggregatePeriodTotals(rows = [], { history = null } = {}) {
  let pastureSum = 0;
  let storedSum = 0;
  let nSum = 0;
  let pSum = 0;
  let kSum = 0;
  let pastureKnown = false;
  let pastureNullLoc = false;
  let pasturePartial = false;
  let npkKnown = false;
  let npkNullLoc = false;
  let npkPartial = false;
  let residualNpkSkippedNoPct = 0;
  let residualNpkSkippedNoWeightDm = 0;
  const basisNotes = new Set();

  for (const r of rows || []) {
    if (r?.dmiBasisNote) basisNotes.add(r.dmiBasisNote);
    residualNpkSkippedNoPct += Number(r?.residualNpkSkippedNoPct) || 0;
    residualNpkSkippedNoWeightDm += Number(r?.residualNpkSkippedNoWeightDm) || 0;
    const stored = Number(r?.storedFeedDmiKg);
    storedSum += Number.isFinite(stored) ? stored : 0;

    if (r?.stripPastureDmiKg != null && Number.isFinite(Number(r.stripPastureDmiKg))) {
      pastureSum += Number(r.stripPastureDmiKg);
      pastureKnown = true;
    } else if (r && r.stripPastureDmiKg == null) {
      pastureNullLoc = true;
    }
    if (r?.stripDmiPartial) pasturePartial = true;

    if (r?.npkKnown && r?.nKg != null && Number.isFinite(Number(r.nKg))) {
      nSum += Number(r.nKg);
      pSum += Number.isFinite(Number(r.pKg)) ? Number(r.pKg) : 0;
      kSum += Number.isFinite(Number(r.kKg)) ? Number(r.kKg) : 0;
      npkKnown = true;
    } else if (r && r.npkKnown === false) {
      npkNullLoc = true;
    }
    if (r?.npkPartial) npkPartial = true;
  }

  // #451: winter history (no paddocks) counts in the strip totals.
  const historyCounts = !!history && (history.needKg > 0 || history.hayKg > 0);
  if (historyCounts) {
    pastureSum += Number(history.pastureKg) || 0;
    storedSum += Number(history.hayKg) || 0;
    pastureKnown = true;
  }

  // Idle never-present locs contribute stripPastureDmiKg/NPK 0 (Z1), which must not
  // poison farm Period totals when every grazed loc is unknown (F1-null): show — not 0.
  const pastureIdlePoison = pastureSum === 0 && pastureNullLoc;
  const pastureDmiKg = pastureKnown && !pastureIdlePoison ? pastureSum : null;
  const totalDmiKg = pastureDmiKg != null ? pastureDmiKg + storedSum : null;
  const dmiPartial = Boolean(pastureKnown && !pastureIdlePoison && (pasturePartial || pastureNullLoc));
  const npkIdlePoison = nSum === 0 && pSum === 0 && kSum === 0 && npkNullLoc;
  const nKg = npkKnown && !npkIdlePoison ? nSum : null;
  const pKg = npkKnown && !npkIdlePoison ? pSum : null;
  const kKg = npkKnown && !npkIdlePoison ? kSum : null;

  return {
    pastureDmiKg,
    storedFeedDmiKg: storedSum,
    totalDmiKg,
    dmiPartial,
    nKg,
    pKg,
    kKg,
    npkKnown,
    npkPartial: Boolean(npkKnown && !npkIdlePoison && (npkPartial || npkNullLoc)),
    residualNpkSkippedNoPct,
    residualNpkSkippedNoWeightDm,
    // OI-0279: per-location fallback notes (a group may appear at several locations).
    dmiBasisNote: basisNotes.size ? [...basisNotes].join('; ') : null,
    // #451: the history share of the totals (display held for Q-D; not rendered).
    winterHistory: historyCounts ? history : null,
  };
}

/** Format helper: null/unknown → em dash. */
export function formatMetricValue(value, { digits = 0, suffix = '' } = {}) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  const text = digits === 0 ? String(Math.round(n)) : n.toFixed(digits);
  return suffix ? `${text}${suffix}` : text;
}

