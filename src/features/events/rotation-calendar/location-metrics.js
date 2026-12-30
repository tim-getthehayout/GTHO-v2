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

import { eachDate, untimedClock } from '../../../calcs/primitives/time.js';
import {
  groupPresentOnDate, groupPresenceSpanOnDate, groupPresenceFractionOnDate, paddockWindowsWithHoursOnDate,
  deriveEventStartDate, deriveEventStartTime, crossEventKeepFn, resolveEventCloseTime, eventOpenOn,
} from '../../../calcs/primitives/windows.js';
import { stripShare } from '../../../calcs/primitives/area-share.js';
import { residualCredit } from '../../../calcs/primitives/hay-credit.js';
import { trampleCredit } from '../../../calcs/primitives/trample-credit.js';
import { orderHayKinds } from '../../../calcs/primitives/hay-npk-defaults.js';
import { t } from '../../../i18n/i18n.js';
import { eventDaySlices, animalUnits, animalUnitDays } from '../../../calcs/primitives/animal-days.js';
import { depositOfSlice } from '../../../calcs/primitives/npk-deposition.js';
import { storedShareOfDay } from '../../../calcs/primitives/stored-share.js';

// Moved to primitives/windows.js (ruling 11, event start); re-exported for existing callers.
export { groupPresentOnDate, groupPresenceSpanOnDate, groupPresenceFractionOnDate, deriveEventStartDate, deriveEventStartTime };
import { passMemo, ref, metricsPassActive } from '../../../calcs/metrics-memo.js';
import { daysBetweenInclusive, getLocalTodayStr } from '../../../utils/date-utils.js';
import { groupWindowsDailyDemand, dmiBasisNote } from '../../../calcs/window-helpers.js';
import { DEFAULT_UNTIMED_TIME } from '../../../calcs/partial-day-demand.js';
import { localInstantMs } from '../../../calcs/feed-pools.js';
import { openPaddockWindowsOnDate, baleGrazedDays } from '../../../calcs/location-type.js';
import {
  f1MeasuredHayOnEventDay,
  eventDmiAllocation,
  moveDayCarryKg,
  NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
} from '../../../calcs/f1-close-allocation.js';
import { periodContaining } from '../../../calcs/budget-period.js';
import { resolveFarmSeason } from '../../../calcs/farm-season.js';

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

/** OI-0278: canonical area in hectares; no / zero area → null. Per-area metrics are per ha. */
function areaHaOf(location) {
  const ha = Number(location?.areaHectares);
  if (!Number.isFinite(ha) || ha <= 0) return null;
  return ha;
}

// Brief §3.6 E @ 9af54f04 (Tim card t2166s8658): a missing start or stop time
// is DEFAULT_UNTIMED_TIME = '12:00' farm-local (defined in partial-day-demand.js).
export { DEFAULT_UNTIMED_TIME };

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

const HAY_KIND_LABEL_KEYS = {
  grass: 'hayNpk.kind.grass',
  mixed: 'hayNpk.kind.mixed',
  legume: 'hayNpk.kind.legume',
  peanut: 'hayNpk.kind.peanut',
  silage: 'hayNpk.kind.silage',
};

/** Hover note for a metrics row or totals: skip notes first, then a default-percent note. */
export function residualNpkNote(metrics) {
  if (!metrics) return null;
  const notes = [];
  if (metrics.residualNpkSkippedNoPct) notes.push(RESIDUAL_NPK_NOTE_NO_PCT);
  if (metrics.residualNpkSkippedNoWeightDm) notes.push(RESIDUAL_NPK_NOTE_NO_WEIGHT_DM);
  const kinds = orderHayKinds(metrics.residualNpkDefaultKinds || []);
  if (kinds.length) {
    const kind = kinds.map(id => t(HAY_KIND_LABEL_KEYS[id])).join(', ');
    notes.push(t('locations.residualDefaultNpk', { kind }));
  }
  if (metrics.trampleNpkSkippedNoPreGraze) notes.push(`${metrics.trampleNpkSkippedNoPreGraze} trampled skipped — no pre-graze height`);
  if (metrics.trampleNpkSkippedNoForageDensity) notes.push(`${metrics.trampleNpkSkippedNoForageDensity} trampled skipped — no forage density`);
  if (metrics.trampleNpkSkippedNoArea) notes.push(`${metrics.trampleNpkSkippedNoArea} trampled skipped — no paddock area`);
  const trKinds = orderHayKinds(metrics.trampleNpkDefaultKinds || []);
  if (trKinds.length) {
    const kind = trKinds.map(id => t(HAY_KIND_LABEL_KEYS[id])).join(', ');
    notes.push(t('locations.trampleDefaultNpk', { kind }));
  }
  return notes.length ? notes.join('; ') : null;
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
  // One class object per class-list identity inside a metrics pass (same pattern
  // as lmClassMap). classesKey is by identity, so a fresh object each call never
  // hits the group-day memo. Outside a pass the key is null and a new object is
  // built, as before.
  const classes = Array.isArray(animalClasses)
    ? passMemo('eventDayDemandClassMap', metricsPassActive() ? String(ref(animalClasses)) : null,
      () => Object.fromEntries(animalClasses.map(c => [c.id, c])))
    : (animalClasses || {});
  // Part B (rulings 2-3): each group's day amount inside the event open
  // instant → S6 close (no close-day dateLeft shift, no second event fraction).
  const openTime = openDate ? deriveEventStartTime(eventId, openDate, { paddockWindows, groupWindows }) : null;
  const closeTime = resolveEventCloseTime(eventId, dateOut, event.timeOut ?? null, { paddockWindows, groupWindows });
  const decorated = { id: eventId, dateIn: openDate, dateOut, timeOut: event.timeOut ?? null };
  const events = [decorated];
  const clip = openDate ? {
    startMs: localInstantMs(openDate, openTime || untimedClock()),
    endMs: dateOut ? localInstantMs(dateOut, closeTime || untimedClock()) : Infinity,
  } : null;
  // isClose is kept in the signature for callers; the close day needs no special case now.
  return (date) => {
    if (!date || !openDate) return [];
    const rows = [];
    for (const row of groupWindowsDailyDemand(date, {
      groupWindows: evGws, memberships, animals, animalClasses: classes, animalWeightRecords,
      calvingRecords,
      animalLactationPeriods,
      events, groups: [], paddockWindows, clip,
    })) {
      if (row.eventId !== eventId || !(row.head > 0)) continue;
      if (!(Number.isFinite(row.avgWeightKg) && row.avgWeightKg > 0)) continue;
      if (!(row.need > 0)) continue;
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
    total += row.need;
    if (row.groupWindow?.groupId === groupId) mine += row.need;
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
    const closeTime = resolveEventCloseTime(eventId, dateOut, event.timeOut ?? null, { paddockWindows, groupWindows });
    const demandByDate = new Map();
    const lastDate = dateOut || today;
    if (openDate && lastDate >= openDate) {
      const rowsOnDate = eventDayDemandRowsFn(eventId, { ...ctx, event });
      // Group overlap prevention (b): a group also in another overlapping event
      // counts here only for the hours that event does not count (latest-joined wins).
      const keepFor = crossEventKeepFn({ events: ctx.linkEvents ?? ctx.events ?? [], paddockWindows, groupWindows, today });
      for (const date of eachDate(openDate, lastDate)) {
        const isClose = !!(dateOut && date === dateOut);
        let kg = 0;
        for (const row of rowsOnDate(date, { isClose })) {
          kg += row.need * keepFor(row.groupWindow, date);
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

/**
 * OI-0343 §3.5 (Design default D3; Tim §11 Q1 may flip it): how an open event's
 * "no feed check yet" day (OI-0285 B) counts in AUDs.
 * 'exclude' (★A): those AU-days are left out and the figure is marked partial.
 * 'estimate' (B): counted as no stored feed (s = 0), shown "~" + "Feed check needed", as DMI.
 */
export const PENDING_CHECK_AUD_RULE = 'exclude';

/**
 * OI-0343: the stored-feed share s of one event-day for AUDs, from the same F1
 * allocation day record MAP-4 reads (storedShareOfDay, primitive npk.storedShare).
 * A "no check yet" day is pending only while the event is open (as Locations DMI
 * and MAP-4). s is null when the day's AU-days are left out: unknown hay, no
 * day record, or pending under the 'exclude' rule.
 * @param {object|null|undefined} raw - allocation day record for the date
 * @param {{ event: object, isMine: (pw: object) => boolean, rule?: 'exclude'|'estimate' }} opts
 * @returns {{ s: number|null, pending: boolean }}
 */
export function audStoredShare(raw, { event, isMine, rule = PENDING_CHECK_AUD_RULE }) {
  const day = raw ? { ...raw, pendingCheck: !!raw.pendingCheck && !event?.dateOut } : null;
  const isFlaggedWindow = !!raw?.noPastureOnly && (raw.flagged || []).some(isMine);
  const { s, state } = storedShareOfDay(day, { isFlaggedWindow });
  if (state === 'pending') return { s: rule === 'estimate' ? 0 : null, pending: true };
  return { s: state === 'unknown' ? null : s, pending: false };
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
    forageTypes = [],
    batchNutritionalProfiles = [],
    // OI-0264 Mw1: restrict this location's contribution to one paddock window
    // (past-block label). Full paddockWindows still drive acre shares + Al1.
    onlyPaddockWindowId = null,
    // #579: full event list for move-day links when `events` is narrowed
    // (past blocks pass events: [event] and linkEvents: the original list).
    linkEvents = null,
    // OI-0343: test seam for the pending-check rule (default the shipped constant).
    pendingCheckAudRule = PENDING_CHECK_AUD_RULE,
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
    // OI-0343: forage AUDs; unknown-hay (and pending) days are left out and mark it partial.
    audsPartial: false,
    audsExcludedAuDays: 0,
    audsHayNotCounted: false,
    audsFeedCheckNeeded: false,
    nKg: 0,
    pKg: 0,
    kKg: 0,
    npkKnown: true,
    residualNpkSkippedNoPct: 0,
    residualNpkSkippedNoWeightDm: 0,
    residualNpkDefaultKinds: [],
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
    // OI-0300 phase A (additive): presence AU-days on pasture days only (not reduced by 1 - s).
    pastureAuds: 0,
    pastureAudsPerHa: null,
    nPerHa: null,
    pPerHa: null,
    kPerHa: null,
  };

  if (!location?.id || !windowStart || !windowEnd) return empty;

  const locationsById = new Map((locations || []).map(l => [l.id, l]));
  const isMine = (pw) => pw.locationId === location.id
    && (!onlyPaddockWindowId || pw.id === onlyPaddockWindowId);
  const locPws = (paddockWindows || []).filter(isMine);
  // Strip share of "mine" in a pool (identical to the location share unless scoped to one window).
  const shareInPool = (pool, day = null) => stripShare({ pool, isMine, locationsById, day });

  let auds = 0;
  // OI-0343 §3.4: AU-days left out (unknown hay / pending), and slice-days with AU > 0
  // that counted (a known zero too) or were left out (Zp, as DMI).
  let audsExcludedAuDays = 0;
  let audKnownSlices = 0;
  let audExcludedSlices = 0;
  let audPendingExcluded = false;
  let audPendingEstimated = false;
  // OI-0300 phase A (additive): presence AU-days on pasture days (same share & unknown rules as DMI).
  let pastureAuds = 0;
  let pastureAudsKnownSlices = 0;
  let pastureAudsUnknownSlices = 0;
  let pastureAudsHayUnknownDays = 0;
  const slicesByEventDate = new Map();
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
  // Rates read the member mix with the pass class map (same memo key as the demand rows).
  const npkRateCtx = { memberships, animals, animalClasses: classMap, animalWeightRecords };
  // The ONE event-wide F1 allocation per event (DMI below, and the AUD stored share).
  const allocCtx = {
    today, paddockWindows, groupWindows, memberships, animals, animalClasses: classMap,
    animalWeightRecords, calvingRecords, animalLactationPeriods, locationsById, feedEntries, feedChecks, feedCheckItems, batches, feedTypes,
    events, linkEvents: linkEvents ?? events,
  };
  const allocByEvent = new Map();
  const allocOf = (event) => {
    if (!allocByEvent.has(event.id)) allocByEvent.set(event.id, eventAllocationForMetrics(event, allocCtx));
    return allocByEvent.get(event.id);
  };
  for (const date of eachDate(windowStart, through)) {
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
        ? resolveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows })
        : undefined;
      // #579 R1.3: Ch1 pool on the close date (windows open that day plus those
      // closing at or after the close time). Other dates stay date-exclusive.
      // Part B (ruling 6, set 2 wiring): NPK / AUD amounts use every strip with
      // hours on the day; on the close date strips end at the event close.
      const eventOpen = paddockWindowsWithHoursOnDate(paddockWindows, {
        eventId, date, dateOut: event.dateOut ?? null, closeTime: closeTime ?? null,
      });
      const openMine = eventOpen.filter(isMine);
      if (!openMine.length) continue;

      eventIds.add(eventId);
      // OI-0256 Mx1: NPK keeps all open windows; on mixed events AUDs omit no_pasture
      // (infer from other open windows). OI-0343 D1: a solo no_pasture stay keeps the
      // day's share but its stored share is 1, so it adds 0 forage AUDs.
      const pasturePool = pastureInferenceWindows(eventOpen);
      const mineNoPastureOnly = openMine.every(isNoPasturePw);
      // Ruling 7: NPK, AUD and pasture DMI use the same hour-then-area strip share.
      const dayShare = { date, dateOut: event.dateOut ?? null, closeTime: closeTime ?? null };
      let audShare;
      if (mineNoPastureOnly && pasturePool.length === 0) {
        audShare = shareInPool(eventOpen, dayShare);
      } else if (mineNoPastureOnly) {
        audShare = 0;
      } else {
        audShare = shareInPool(pasturePool.length ? pasturePool : eventOpen, dayShare);
      }
      const npkShare = shareInPool(eventOpen, dayShare);
      if (!(audShare > 0) && !(npkShare > 0)) continue;

      // #579 R1.4: on the close date, windows leaving that day still count
      // midnight → the event close instant (same as DMI).
      // OI-0305 B: one window per group per event-day (shared rule), so a
      // duplicated group-window row never double counts AUDs or NPK.
      const slices = eventDaySlices({
        event, date, today, crossKeep, closeTime,
        ctx: { groupWindows, paddockWindows, memberships, animals, animalClasses, animalWeightRecords },
      });
      slicesByEventDate.set(`${eventId}|${date}`, slices);
      // OI-0343 (Tim t2396s9529): forage AUDs = AU × presence × (1 − s) × paddock share,
      // s = the event-day stored share (one value for every slice of the event-day).
      const audDay = audShare > 0
        ? audStoredShare(allocOf(event).byDate.get(date), { event, isMine, rule: pendingCheckAudRule })
        : null;
      for (const slice of slices) {
        const au = animalUnits(slice.headCount, slice.avgWeightKg);
        if (audDay && audDay.s == null) {
          // §3.4: left out; the AU-days are counted for the hover and mark the figure partial.
          const present = animalUnitDays(au, slice.frac) * audShare;
          if (present > 0) {
            audsExcludedAuDays += present;
            audExcludedSlices += 1;
            if (audDay.pending) audPendingExcluded = true;
          }
        } else if (audDay) {
          auds += animalUnitDays(au, slice.frac, audDay.s) * audShare;
          if (au > 0) {
            audKnownSlices += 1;
            if (audDay.pending) audPendingEstimated = true;
          }
        }
        // OI-0249 Gg: keep known-weight groups; count missing-weight as unknown slices (Zp).
        // OI-0256 Mx1: no_pasture window still participates in NPK deposits.
        // OI-0279: class rates from the group's member mix that day.
        if (!(npkShare > 0)) continue;
        if (!slice.known) { npkUnknownSlices += 1; continue; }
        const r = depositOfSlice(slice, { date, ctx: npkRateCtx });
        nKg += r.nKg * npkShare;
        pKg += r.pKg * npkShare;
        kKg += r.kKg * npkShare;
        npkKnownSlices += 1;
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
    const alloc = allocOf(event);
    if (!alloc.dates.length) continue;
    let touched = false;
    for (const date of alloc.dates) {
      if (date < windowStart || date > through) continue;
      const day = alloc.byDate.get(date);
      // Grazing / mixed days: share among grazing windows (Mx-a). Flagged-only
      // days: share among flagged windows (MAP-2 stripShareForLocation / #569).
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
        if (!day.noPastureOnly) {
          stripPastureDmiKg += day.need * share;
          pastureAudsHayUnknownDays += 1;
        }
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
      // OI-0300 phase A: presence AU-days on pasture days only (no 1 - s factor),
      // using the same hour-then-area share (day.shareByPw) and Zp unknown rules as DMI.
      if (!day.noPastureOnly) {
        let daySlices = slicesByEventDate.get(`${eventId}|${date}`);
        if (!daySlices) {
          const isCloseDate = !!(event.dateOut && date === event.dateOut);
          const closeTime = isCloseDate
            ? resolveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows })
            : undefined;
          daySlices = eventDaySlices({
            event, date, today, crossKeep, closeTime,
            ctx: { groupWindows, paddockWindows, memberships, animals, animalClasses, animalWeightRecords },
          });
        }
        for (const slice of daySlices) {
          if (!(slice.headCount > 0)) continue;
          if (!slice.known) { pastureAudsUnknownSlices += 1; continue; }
          const au = animalUnits(slice.headCount, slice.avgWeightKg);
          pastureAuds += animalUnitDays(au, slice.frac) * share;
          if (au > 0) pastureAudsKnownSlices += 1;
        }
      }
    }
    // #466 Dl1 / #541 R4: event-wide constants (the event's measured hay once).
    if (touched) {
      eventStoredFeedDmiKg += alloc.storedFeedDmiKg;
      eventHayOverNeedKg += alloc.hayOverNeedKg;
    }
  }

  // R1: residual-feed NPK on this location (close readings), does not change DMI/AUDs
  const residual = residualCredit(location.id, {
    windowStart,
    windowEnd: through,
    events,
    feedChecks,
    feedCheckItems,
    feedEntries,
    batches,
    feedTypes,
    forageTypes,
    batchNutritionalProfiles,
  });
  // Trampled standing pasture NPK returned to soil on closed grazing windows.
  const trample = trampleCredit(location.id, {
    location,
    windowStart,
    windowEnd: through,
    paddockWindows,
    observations,
    forageTypes,
  });
  // OI-0276: always add what is known; skipped residual/trample
  // adds 0 and never blanks manure NPK. R1 season-sticky unknown retired.
  nKg += residual.nKg + trample.nKg;
  pKg += residual.pKg + trample.pKg;
  kKg += residual.kKg + trample.kKg;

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
  // OI-0343 §3.4 (Zp): the known sum marked partial; — only when every AU-day was left out.
  const audsKnown = !(audExcludedSlices > 0 && audKnownSlices === 0);
  const audsPartial = audExcludedSlices > 0 && audKnownSlices > 0;
  const finalAuds = audsKnown ? auds : null;
  const pastureAudsHasKnown = pastureAudsKnownSlices > 0;
  const pastureAudsHasUnknown = pastureAudsUnknownSlices > 0 || pastureAudsHayUnknownDays > 0;
  const pastureAudsUnknown = pastureAudsHasUnknown && !pastureAudsHasKnown;
  const finalPastureAuds = pastureAudsUnknown ? null : pastureAuds;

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
    auds: finalAuds,
    audsKnown,
    audsPartial,
    audsExcludedAuDays,
    // OI-0343 §3.5: a pending day was left out ("Hay not counted yet: do a feed check."),
    // or ('estimate' rule) counted as no stored feed ("~" + "Feed check needed").
    audsHayNotCounted: audPendingExcluded,
    audsFeedCheckNeeded: finalAuds != null && audPendingEstimated,
    nKg: npkKnown ? nKg : null,
    pKg: npkKnown ? pKg : null,
    kKg: npkKnown ? kKg : null,
    npkKnown,
    npkPartial,
    residualNpkSkippedNoPct: residual.skippedNoPct,
    residualNpkSkippedNoWeightDm: residual.skippedNoWeightDm,
    residualNpkDefaultKinds: residual.defaultKinds || [],
    trampleNKg: trample.nKg,
    tramplePKg: trample.pKg,
    trampleKKg: trample.kKg,
    trampleNpkSkippedNoPreGraze: trample.skippedNoPreGraze,
    trampleNpkSkippedNoForageDensity: trample.skippedNoForageDensity,
    trampleNpkSkippedNoArea: trample.skippedNoArea,
    trampleNpkDefaultKinds: trample.defaultKinds || [],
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
    audsPerHa: ha != null && finalAuds != null ? finalAuds / ha : null,
    pastureAuds: finalPastureAuds,
    pastureAudsPerHa: ha != null && finalPastureAuds != null ? finalPastureAuds / ha : null,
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
  const residualKindIds = [];
  let trampleNpkSkippedNoPreGraze = 0;
  let trampleNpkSkippedNoForageDensity = 0;
  let trampleNpkSkippedNoArea = 0;
  const trampleKindIds = [];
  const basisNotes = new Set();

  for (const r of rows || []) {
    if (r?.dmiBasisNote) basisNotes.add(r.dmiBasisNote);
    residualNpkSkippedNoPct += Number(r?.residualNpkSkippedNoPct) || 0;
    residualNpkSkippedNoWeightDm += Number(r?.residualNpkSkippedNoWeightDm) || 0;
    if (r?.residualNpkDefaultKinds) residualKindIds.push(...r.residualNpkDefaultKinds);
    trampleNpkSkippedNoPreGraze += Number(r?.trampleNpkSkippedNoPreGraze) || 0;
    trampleNpkSkippedNoForageDensity += Number(r?.trampleNpkSkippedNoForageDensity) || 0;
    trampleNpkSkippedNoArea += Number(r?.trampleNpkSkippedNoArea) || 0;
    if (r?.trampleNpkDefaultKinds) trampleKindIds.push(...r.trampleNpkDefaultKinds);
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
    residualNpkDefaultKinds: orderHayKinds(residualKindIds),
    trampleNpkSkippedNoPreGraze,
    trampleNpkSkippedNoForageDensity,
    trampleNpkSkippedNoArea,
    trampleNpkDefaultKinds: orderHayKinds(trampleKindIds),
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
