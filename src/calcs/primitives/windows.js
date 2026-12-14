/**
 * @file Window selection and start/stop resolution (CALC_PRIMITIVES_FRAMEWORK
 * brief §4, S6, S7): the one event close resolution, the one "active on day"
 * test by instant, and the one-window-per-group rules (OI-0305 B within an
 * event, group overlap prevention across events, latest-joined wins).
 * Pure and store-free.
 */
import { logger } from '../../utils/logger.js';
import { passMemo, ref, metricsPassActive } from '../metrics-memo.js';
import { compareWindowInstants, rowInstant } from '../../utils/date-utils.js';
import {
  untimedClock, localInstantMs, localDayBounds, localDayStartMs, localDayEndMs, presence,
} from './time.js';

/**
 * S6 event close clock: event.timeOut, else the latest group timeLeft on
 * dateOut, else the latest paddock timeClosed on dateOut; null when untimed
 * (callers then use DEFAULT_UNTIMED_TIME).
 */
export function resolveEventCloseTime(eventId, dateOut, timeOut, { paddockWindows = [], groupWindows = [] } = {}) {
  if (!dateOut) return null;
  if (timeOut) return timeOut;
  let latest = null;
  for (const gw of groupWindows || []) {
    if ((eventId != null && gw.eventId !== eventId) || gw.dateLeft !== dateOut || !gw.timeLeft) continue;
    if (!latest || gw.timeLeft > latest) latest = gw.timeLeft;
  }
  if (latest) return latest;
  for (const pw of paddockWindows || []) {
    if ((eventId != null && pw.eventId !== eventId) || pw.dateClosed !== dateOut || !pw.timeClosed) continue;
    if (!latest || pw.timeClosed > latest) latest = pw.timeClosed;
  }
  return latest;
}

/** S6 event close instant (ms): the resolved close clock, else noon. */
export function resolveEventCloseMs(eventId, dateOut, timeOut, ctx = {}, { tz } = {}) {
  if (!dateOut) return null;
  return localInstantMs(dateOut, resolveEventCloseTime(eventId, dateOut, timeOut, ctx) || untimedClock(), { tz });
}

/** S7: a span is active on a farm-local day when it overlaps the day by more than 0 h. */
export function activeOnDay(span, date, { tz } = {}) {
  if (!span || !(span.endMs > span.startMs)) return false;
  const b = localDayBounds(date, { tz });
  return Math.min(b.endMs, span.endMs) > Math.max(b.startMs, span.startMs);
}

const warnedDuplicateGroupDays = new Set();

/** Clear the duplicate-group-day warning set (tests). */
export function resetWarnedDuplicateGroupDays() {
  warnedDuplicateGroupDays.clear();
}

/**
 * Preference order for two windows of the same group on one day (OI-0305 B):
 * positive when `a` is preferred over `b`. Latest-joined wins (dateJoined,
 * then timeJoined, then createdAt, then id).
 */
export function compareGroupWindowDemandPreference(a, b) {
  const date = (a.dateJoined || '').localeCompare(b.dateJoined || '');
  if (date) return date;
  const time = (a.timeJoined || '').localeCompare(b.timeJoined || '');
  if (time) return time;
  const created = (a.createdAt || '').localeCompare(b.createdAt || '');
  if (created) return created;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

/** True when `gw` should replace `prior` for the same group on one day. */
function preferDemandWindow(prior, gw) {
  if (!prior) return true;
  return compareGroupWindowDemandPreference(gw, prior) > 0;
}

/**
 * OI-0305 B: the ONE "one window per group per event-day" rule. Of the group
 * windows that qualify on `dt` (the caller decides which qualify), a group
 * counts at most once: the latest-joined window is kept (see
 * `compareGroupWindowDemandPreference`) and a logger warning (console + log
 * buffer) gives the group name, window count and date (never ids), once per
 * group-day. Shared by the farm demand filter, the Locations NPK / AUD loop,
 * MAP-3 and (as `groupWindowKeepFractions`) the event-level NPK.
 * `groups` (optional) supplies names.
 * @returns {{ windows: object[], duplicates: number }}
 */
export function dedupeGroupWindowsForEventDay(candidates, dt, { groups } = {}) {
  const byGroup = new Map();
  const counts = new Map();
  for (const gw of candidates || []) {
    const key = gw.groupId ?? gw.id;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    const prior = byGroup.get(key);
    if (preferDemandWindow(prior, gw)) byGroup.set(key, gw);
  }
  let duplicates = 0;
  for (const [key, n] of counts) {
    if (n < 2) continue;
    duplicates += n - 1;
    const warnKey = `${key}|${dt}`;
    if (warnedDuplicateGroupDays.has(warnKey)) continue;
    warnedDuplicateGroupDays.add(warnKey);
    const groupList = Array.isArray(groups) ? groups : Object.values(groups || {});
    const name = groupList.find(g => g.id === key)?.name || 'A group';
    // Diagnostic only: the group name, count and date (no ids).
    logger.warn('demand', `${name} has ${n} open windows on ${dt}; counted once`, { windows: n, date: dt });
  }
  return { windows: [...byGroup.values()], duplicates };
}

/**
 * OI-0305 B, event-level form of the same rule (for totals that sum presence
 * time over a whole event rather than per day). For each group with 2+ windows
 * the preferred window (latest-joined first) counts in full and every lesser
 * window counts only for the time outside the windows already counted, so no
 * group-time is counted twice. A lone window, and sequential windows of one
 * group (left, rejoined later), keep a fraction of 1.
 * `spanOf(gw)` returns `{ startMs, endMs }` (or null → fraction 1).
 * @returns {Map<object, number>} gw → fraction of its presence to keep (0–1)
 */
export function groupWindowKeepFractions(windows, spanOf) {
  const fractions = new Map();
  const byGroup = new Map();
  for (const gw of windows || []) {
    fractions.set(gw, 1);
    const key = gw.groupId ?? gw.id;
    const list = byGroup.get(key) || [];
    list.push(gw);
    byGroup.set(key, list);
  }
  for (const list of byGroup.values()) {
    if (list.length < 2) continue;
    const ordered = list.slice().sort((a, b) => compareGroupWindowDemandPreference(b, a));
    const counted = [];
    for (const gw of ordered) {
      const span = spanOf(gw);
      if (!span || !(span.endMs > span.startMs)) continue;
      const clipped = counted
        .map(c => [Math.max(c.startMs, span.startMs), Math.min(c.endMs, span.endMs)])
        .filter(([a, b]) => b > a)
        .sort((x, y) => x[0] - y[0]);
      let overlap = 0;
      let curStart = null;
      let curEnd = null;
      for (const [a, b] of clipped) {
        if (curEnd == null || a > curEnd) {
          if (curEnd != null) overlap += curEnd - curStart;
          curStart = a;
          curEnd = b;
        } else if (b > curEnd) {
          curEnd = b;
        }
      }
      if (curEnd != null) overlap += curEnd - curStart;
      fractions.set(gw, Math.max(0, 1 - overlap / (span.endMs - span.startMs)));
      counted.push(span);
    }
  }
  return fractions;
}

/**
 * Group overlap prevention (b): the cross-event form of the one-window-per-group
 * rule, for loops that sum presence time per event (Locations NPK / AUD and
 * stored feed, event NPK, MAP-3). For a window on one day, every window of the
 * same group in ANOTHER event that joined strictly later (latest-joined wins;
 * date and time as compareWindowInstants, so same-start pairs are left as they
 * are) and is present that day counts first; this window keeps only the part of its own day span outside
 * those windows. So two overlapping events count the group once per instant,
 * the latest-joined event counts in full, and a same-day handoff (close at the
 * other's join) keeps both halves. Within one event the per-day dedupe
 * (`dedupeGroupWindowsForEventDay`) still applies first.
 * `spanOf(gw, date)` returns the window's `{ startMs, endMs }` on `date` with
 * its own event's close context, or null when it is not present.
 * @returns {(gw: object, date: string) => number} keep fraction 0–1
 */
export function crossEventGroupDayKeep({ groupWindows, spanOf } = {}) {
  const byGroup = new Map();
  for (const gw of groupWindows || []) {
    if (!gw?.groupId) continue;
    const list = byGroup.get(gw.groupId);
    if (list) list.push(gw);
    else byGroup.set(gw.groupId, [gw]);
  }
  const cache = new Map();
  return (gw, date) => {
    if (!gw?.groupId || !date || typeof spanOf !== 'function') return 1;
    const list = byGroup.get(gw.groupId);
    if (!list || list.length < 2) return 1;
    const key = (gw.id ?? '') + '|' + date;
    if (gw.id != null && cache.has(key)) return cache.get(key);
    let keep = 1;
    const own = spanOf(gw, date);
    if (own && own.endMs > own.startMs) {
      const clipped = [];
      for (const other of list) {
        if (other === gw || (gw.id != null && other.id === gw.id) || other.eventId === gw.eventId) continue;
        // Only a window that joined strictly later (date and time, untimed on one
        // date = same instant) clips this one: same-start pairs are out of scope.
        if (compareWindowInstants(other.dateJoined, other.timeJoined, gw.dateJoined, gw.timeJoined) <= 0) continue;
        const span = spanOf(other, date);
        if (!span) continue;
        const a = Math.max(span.startMs, own.startMs);
        const b = Math.min(span.endMs, own.endMs);
        if (b > a) clipped.push([a, b]);
      }
      if (clipped.length) {
        clipped.sort((x, y) => x[0] - y[0]);
        let covered = 0;
        let curStart = clipped[0][0];
        let curEnd = clipped[0][1];
        for (const [a, b] of clipped.slice(1)) {
          if (a > curEnd) { covered += curEnd - curStart; curStart = a; curEnd = b; } else if (b > curEnd) curEnd = b;
        }
        covered += curEnd - curStart;
        keep = Math.max(0, 1 - covered / (own.endMs - own.startMs));
      }
    }
    if (gw.id != null) cache.set(key, keep);
    return keep;
  };
}

/** A presence fraction cut by a cross-event keep fraction (4 decimals, as the presence fraction). */
export function applyGroupDayKeep(frac, keep) {
  if (!(keep < 1)) return frac;
  if (!(keep > 0) || !(frac > 0)) return 0;
  return Math.round(frac * keep * 10000) / 10000;
}

/**
 * S4 mid-event leave: windows that leave on `date` (not present by the date
 * rule) join the day's kept windows when no kept window of the same group
 * overlaps their span that day, so a split window (left 14:00, rejoined
 * 14:00) counts both halves while a duplicate row still counts once.
 * `spanOf(gw)` returns the window's { startMs, endMs } on the day or null.
 */
export function leaveDayKeepFractions(kept, leaving, spanOf) {
  const out = [...(kept || [])];
  for (const gw of leaving || []) {
    const span = spanOf(gw);
    if (!span || !(span.endMs > span.startMs)) continue;
    const key = gw.groupId ?? gw.id;
    const clash = out.some((k) => {
      if ((k.groupId ?? k.id) !== key) return false;
      const other = spanOf(k);
      return !!other && Math.min(other.endMs, span.endMs) > Math.max(other.startMs, span.startMs);
    });
    if (!clash) out.push(gw);
  }
  return out;
}

/**
 * Allocation instant of a feed row (Design ruling on the untimed-open blocker,
 * option b): feed delivered to an event on its open day before the open
 * instant is clamped to the open instant, so it is allocated in full from the
 * open and is never lost or carried to another event. Timed and untimed opens
 * alike (an untimed open is DEFAULT_UNTIMED_TIME). Presence is not changed:
 * this is for stored-feed allocation only. Returns a rowInstant stamp.
 */
export function feedAllocationStamp(row, openDate, openTime) {
  const stamp = rowInstant(row?.date, row?.time);
  if (!openDate || row?.date !== openDate) return stamp;
  const openStamp = rowInstant(openDate, openTime);
  return stamp < openStamp ? openStamp : stamp;
}

/**
 * The same clamp for a feed check (reading) on the open day before the open
 * instant: it is read at the open, so a delivery clamped to the open is not
 * counted again after a reading that already holds it. Returns
 * { stamp, ms } for the allocation anchors.
 */
export function feedReadingAllocationInstant(check, openDate, openTime) {
  const stamp = feedAllocationStamp(check, openDate, openTime);
  const raw = rowInstant(check?.date, check?.time);
  const ms = stamp === raw
    ? localInstantMs(check.date, check.time)
    : localInstantMs(openDate, openTime);
  return { stamp, ms };
}

/**
 * Presence days of one event (S3–S6): from its start { date, time } to the S6
 * close (event.timeOut, latest group timeLeft, latest paddock timeClosed,
 * noon), or to the end of 'through' while open. Calendar "Day N" labels do
 * not use this (TIM-1).
 */
export function eventPresenceDays(event, start, { paddockWindows = [], groupWindows = [], through = null, tz } = {}) {
  if (!event || !start?.date) return 0;
  const close = event.dateOut
    ? { date: event.dateOut, time: resolveEventCloseTime(event.id ?? null, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows }) }
    : null;
  return presence({ open: { date: start.date, time: start.time ?? null }, close, through: close ? null : through, tz }).days;
}

// Group presence per farm-local day (moved from location-metrics.js, ruling
// 11): one span function for demand, NPK and AUD.

/** Date-only presence: joined on or before the date and not left on or before it. */
export function groupPresentOnDate(gw, date) {
  if (!gw || !date) return false;
  const open = gw.dateJoined || '9999-12-31';
  if (open > date) return false;
  if (gw.dateLeft && gw.dateLeft <= date) return false;
  return true;
}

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
    // S6 (ruling 3): a window's own timed stop wins over the event close when
    // it is earlier; an untimed timeLeft on the close date stays the event
    // close (the better evidence), not noon.
    const closeMs = localInstantMs(date, closeClock);
    const ownMs = gw.dateLeft === date && gw.timeLeft ? localInstantMs(date, gw.timeLeft) : Infinity;
    const to = Math.min(closeMs, ownMs);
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
  const b = localDayBounds(date);
  const dayMs = b.endMs - b.startMs;
  if (!(dayMs > 0)) return 0;
  const frac = (span.endMs - span.startMs) / dayMs;
  if (frac <= 0) return 0;
  if (frac >= 1) return 1;
  return Math.round(frac * 10000) / 10000;
}

/**
 * Ruling 4: one window per group per instant for farm demand on dt, by hours
 * (groupWindowKeepFractions): the latest-joined window counts in full, an
 * overlapping lesser window only outside it, and a handoff (left 13:45,
 * rejoined 14:30, or left and rejoined at the same instant) keeps both.
 * The "counted once" warning fires for a true overlap only, once per group-day.
 * spanOf(gw) returns the window's { startMs, endMs } on dt, or null.
 * @returns {Map<object, number>} keep fraction (0-1) per window
 */
export function groupDayKeepByHours(candidates, dt, spanOf, { groups } = {}) {
  const keep = groupWindowKeepFractions(candidates, spanOf);
  const overlapped = new Map();
  for (const [gw, f] of keep) {
    if (!(f < 1)) continue;
    const key = gw.groupId ?? gw.id;
    overlapped.set(key, (overlapped.get(key) ?? 1) + 1);
  }
  for (const [key, n] of overlapped) {
    const warnKey = key + '|' + dt;
    if (warnedDuplicateGroupDays.has(warnKey)) continue;
    warnedDuplicateGroupDays.add(warnKey);
    const groupList = Array.isArray(groups) ? groups : Object.values(groups || {});
    const name = groupList.find(g => g.id === key)?.name || 'A group';
    logger.warn('demand', name + ' has ' + n + ' open windows on ' + dt + '; counted once', { windows: n, date: dt });
  }
  return keep;
}


// Paddock windows per farm-local day (part B rulings 6, 7, 15): one span
// function for the strip split, NPK / AUD and pasture DMI.

/**
 * Presence span ({ startMs, endMs }) of a paddock window on one local day, or
 * null when it is not there for more than 0 h. Missing open / close times are
 * DEFAULT_UNTIMED_TIME (noon, card t2166s8658), so an untimed sub-move splits
 * the day 0.5 / 0.5 and an untimed same-day open and close is 0 h. On the event
 * close date (dateOut, closeTime) the span ends at the event close, and an
 * untimed close on that date is the event close (as ruling 3 for groups).
 */
export function paddockWindowSpanOnDate(pw, date, { dateOut = null, closeTime = null } = {}) {
  if (!pw || !date || !pw.dateOpened || pw.dateOpened > date) return null;
  if (pw.dateClosed && pw.dateClosed < date) return null;
  const dayStart = localDayStartMs(date);
  const dayEnd = localDayEndMs(date);
  const startMs = pw.dateOpened < date ? dayStart : localInstantMs(date, pw.timeOpened || untimedClock());
  const isClose = !!(dateOut && date === dateOut);
  let endMs = dayEnd;
  if (pw.dateClosed === date) {
    const clock = pw.timeClosed || (isClose ? (closeTime || untimedClock()) : untimedClock());
    endMs = localInstantMs(date, clock);
  }
  if (isClose) endMs = Math.min(endMs, localInstantMs(date, closeTime || untimedClock()));
  const from = Math.max(dayStart, startMs);
  const to = Math.min(dayEnd, endMs);
  return to > from ? { startMs: from, endMs: to } : null;
}

/**
 * Paddock windows of an event with more than 0 h on date (ruling 6 spans), for
 * the sites that compute an AMOUNT (hay, pasture DMI, NPK, AUD). Day counts and
 * "is this window open" tests keep openPaddockWindowsOnDate (date meaning,
 * close exclusive), so MAP-2 / MAP-3 bale days do not move (Tim t1824s7244,
 * t1871s7479). A window that closes before it opens on a day has 0 h and is
 * left out; on the event close date windows end at the event close.
 */
export function paddockWindowsWithHoursOnDate(paddockWindows = [], { eventId = null, date, dateOut = null, closeTime = null } = {}) {
  return (paddockWindows || []).filter(pw => (!eventId || pw.eventId === eventId)
    && (wholeDayOpen(pw, date, dateOut) || !!paddockWindowSpanOnDate(pw, date, { dateOut, closeTime })));
}

// Fast path: open before date and not closing on it (and not the event close
// date) means the whole day, with no instant arithmetic.
function wholeDayOpen(pw, date, dateOut) {
  return !!(pw && pw.dateOpened && pw.dateOpened < date && (!pw.dateClosed || pw.dateClosed > date)
    && !(dateOut && dateOut === date));
}

/**
 * Ruling 6: each window's fraction of the day (0-1): its hours on the day
 * divided by the day's length, and inside hours where strips overlap, split by
 * the existing area share (weightOf). The fractions sum to the share of the day
 * covered by any window of the pool (the event's present fraction when the pool
 * is the event's strips). Untimed: 0.5 / 0.5.
 * @returns {Map<object, number>} fraction per window (windows with 0 h omitted)
 */
export function paddockWindowDayFractions(pool, date, weightOf, opts = {}) {
  const items = [];
  for (const pw of pool || []) {
    const span = paddockWindowSpanOnDate(pw, date, opts);
    if (!span) continue;
    const w = Number(weightOf ? weightOf(pw) : 1);
    items.push({ pw, span, w: Number.isFinite(w) && w > 0 ? w : 0 });
  }
  const out = new Map();
  if (!items.length) return out;
  const day = localDayBounds(date);
  const dayMs = day.endMs - day.startMs;
  if (!(dayMs > 0)) return out;
  const cuts = [...new Set(items.flatMap(i => [i.span.startMs, i.span.endMs]))].sort((a, b) => a - b);
  for (let k = 0; k < cuts.length - 1; k += 1) {
    const a = cuts[k];
    const b = cuts[k + 1];
    const live = items.filter(i => i.span.startMs <= a && i.span.endMs >= b);
    if (!live.length) continue;
    const sumW = live.reduce((s, i) => s + i.w, 0);
    for (const i of live) {
      const share = sumW > 0 ? i.w / sumW : 1 / live.length;
      out.set(i.pw, (out.get(i.pw) || 0) + share * (b - a) / dayMs);
    }
  }
  return out;
}

/**
 * The one strip share for NPK, AUD and pasture DMI (rulings 7, B5).
 * Approximation: a group that joins or leaves on a sub-move day is spread over
 * the strip hours of the event-present interval (not weighted by its own hours).
 * The strip split as shares of the day's amount (sum 1 over the pool): the
 * paddockWindowDayFractions normalised. A day where no window has hours falls
 * back to the area share, so a total is never dropped.
 * @returns {Map<object, number>} share per window
 */
export function paddockWindowDayShares(pool, date, weightOf, opts = {}) {
  const list = pool || [];
  // Fast path (no sub-move that day): every strip is there all day, so the
  // split is the plain area share.
  const allDay = list.length > 0 && list.every(pw => wholeDayOpen(pw, date, opts.dateOut ?? null));
  const fr = allDay ? new Map() : paddockWindowDayFractions(list, date, weightOf, opts);
  let total = 0;
  for (const v of fr.values()) total += v;
  const out = new Map();
  if (total > 0) {
    for (const pw of list) out.set(pw, (fr.get(pw) || 0) / total);
    return out;
  }
  const weights = list.map(pw => {
    const w = Number(weightOf ? weightOf(pw) : 1);
    return Number.isFinite(w) && w > 0 ? w : 0;
  });
  const sumW = weights.reduce((s, w) => s + w, 0);
  list.forEach((pw, i) => out.set(pw, sumW > 0 ? weights[i] / sumW : 1 / Math.max(1, list.length)));
  return out;
}

/** Share of the pool's day amount that belongs to the windows matching isMine. */
export function paddockWindowDayShareOf(pool, isMine, date, weightOf, opts = {}) {
  if (!pool || !pool.length) return 0;
  let share = 0;
  for (const [pw, s] of paddockWindowDayShares(pool, date, weightOf, opts)) if (isMine(pw)) share += s;
  return share;
}

// ---------------------------------------------------------------------------
// Event start and per-day window selection (moved from location-metrics.js
// and window-helpers.js by the NPK and feed primitives work; same names,
// signatures and memo keys).
// ---------------------------------------------------------------------------

/** Derive event start from passed-in windows (store-free). Same passMemo key as before the move. */
export function deriveEventStartDate(eventId, opts = {}) {
  const { paddockWindows = [], groupWindows = [], event = null } = opts;
  return passMemo('eventStartDate', metricsPassActive()
    ? eventId + '|' + ref(paddockWindows) + '|' + ref(groupWindows) + '|' + ref(event) : null,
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

/** Earliest clock on openDate among windows that start that day; null → midnight. */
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

/** An event is open on dt when dateIn ≤ dt and it has no dateOut or dt < dateOut (date-only, half-open). */
export function eventOpenOn(event, dt) {
  return !!event?.dateIn && event.dateIn <= dt && (!event.dateOut || dt < event.dateOut);
}

/**
 * Group overlap prevention (b): a window's presence span on a day in its own
 * event's close context (present by dates, or leaving on the event's close
 * date; the close day uses the resolved close time). Null when its event is
 * missing (deleted) or closed before the day. "today" is a parameter.
 */
export function groupWindowDaySpanFn({ events = [], paddockWindows = [], groupWindows = [], today } = {}) {
  const eventsById = Array.isArray(events) ? new Map(events.map(e => [e.id, e])) : new Map(Object.entries(events || {}));
  const through = today || null;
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
      closeTimes.set(event.id, resolveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows }));
    }
    return groupPresenceSpanOnDate(gw, date, {
      eventDateOut: event.dateOut, eventTimeOut: event.timeOut ?? null, throughDate: through, closeTime: closeTimes.get(event.id),
    });
  };
}

/**
 * Group overlap prevention (b): the shared cross-event keep rule
 * (crossEventGroupDayKeep) over every group window of the farm, memoised per
 * render pass and per today. Build it once per pass, never per slice.
 */
export function crossEventKeepFn({ events = [], paddockWindows = [], groupWindows = [], today } = {}) {
  const key = metricsPassActive() ? ref(events) + '|' + ref(paddockWindows) + '|' + ref(groupWindows) + '|' + (today || '') : null;
  return passMemo('crossEventKeepFn', key, () => crossEventGroupDayKeep({
    groupWindows,
    spanOf: groupWindowDaySpanFn({ events, paddockWindows, groupWindows, today }),
  }));
}

/**
 * The group windows of one event counted on date by the NPK / AUD loops:
 * one window per group among those present, plus (S4) windows leaving that
 * day, which count to their leave instant unless a kept window of the same
 * group overlaps them. On the event close date the leaving windows count to
 * the event close.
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
