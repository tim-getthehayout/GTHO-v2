/** @file Partial-day estimated demand (DMI-8 Step 0b) and TIM-3-family presence.
 *
 * Thin wrappers over primitives/time.js and primitives/windows.js (brief
 * §4): farm-local days divided by their own length (DST day = 1.0), elapsed
 * hours with no rounding, and DEFAULT_UNTIMED_TIME (noon) for every missing
 * start or stop. Open windows (no close date) run through the end of
 * throughDate.
 */

import {
  DEFAULT_UNTIMED_TIME, localInstantMs, localDayStartMs, localDayEndMs, localHoursInDay, presence, hoursOnDay,
} from './primitives/time.js';
import { resolveEventCloseMs } from './primitives/windows.js';

/**
 * Brief §3.6 E / CALC_PRIMITIVES S2 (Tim card t2166s8658): a missing start or
 * stop time is DEFAULT_UNTIMED_TIME (12:00 noon farm-local). Defined once in
 * primitives/time.js; re-exported here for existing callers.
 */
export { DEFAULT_UNTIMED_TIME, localDayStartMs, localDayEndMs, localHoursInDay };

function isStoredFeedDelivery(entry) {
  return !!entry && entry.entryType !== 'removal' && !!entry.date;
}

function presentOnDate(openDate, closeDate, date) {
  if ((openDate || '9999-12-31') > date) return false;
  if (closeDate && closeDate < date) return false;
  return true;
}

/**
 * First-day clock instant (ms) on `dateIn`.
 * Earliest stored-feed delivery on that date when one exists; otherwise
 * earliest presence open (paddock timeOpened, else group timeJoined).
 * Missing time → DEFAULT_UNTIMED_TIME (noon).
 */
export function firstDayClockMs(dateIn, { feedEntries = [], paddockWindows = [], groupWindows = [] } = {}) {
  const deliveries = (feedEntries || []).filter((e) => isStoredFeedDelivery(e) && e.date === dateIn);
  if (deliveries.length) {
    return Math.min(...deliveries.map((e) => localInstantMs(e.date, e.time)));
  }
  const pws = (paddockWindows || []).filter((pw) => presentOnDate(pw.dateOpened, pw.dateClosed, dateIn));
  if (pws.length) {
    return Math.min(...pws.map((pw) => (
      pw.dateOpened && pw.dateOpened < dateIn
        ? localDayStartMs(dateIn)
        : localInstantMs(pw.dateOpened || dateIn, pw.timeOpened)
    )));
  }
  const gws = (groupWindows || []).filter((gw) => presentOnDate(gw.dateJoined, gw.dateLeft, dateIn));
  if (gws.length) {
    return Math.min(...gws.map((gw) => (
      gw.dateJoined && gw.dateJoined < dateIn
        ? localDayStartMs(dateIn)
        : localInstantMs(gw.dateJoined || dateIn, gw.timeJoined)
    )));
  }
  return localDayStartMs(dateIn);
}

/**
 * Last-day close instant (ms) on `dateOut`.
 * Latest paddock timeClosed on that date, else latest group timeLeft, else
 * S6: event.timeOut, else group timeLeft, else paddock timeClosed, else noon.
 */
export function lastDayCloseMs(dateOut, { event = {}, paddockWindows = [], groupWindows = [] } = {}) {
  // S6: one close resolution (event → group → paddock → noon), shared with
  // resolveEventCloseTime.
  return resolveEventCloseMs(event?.id ?? null, dateOut, event?.timeOut ?? null, { paddockWindows, groupWindows });
}

function hoursFromToOnDay(date, startMs, endMs) {
  return hoursOnDay(date, startMs, endMs);
}

/**
 * Estimated-path demand fraction for a local calendar date (0–1).
 * Middle days are 1.0. First day uses the delivery/presence clock through
 * end of that day (or through close when dateIn === dateOut). Last day uses
 * midnight through the close instant.
 */
export function estimatedDemandFraction(date, {
  event = {},
  feedEntries = [],
  paddockWindows = [],
  groupWindows = [],
} = {}) {
  const dateIn = event.dateIn;
  const dateOut = event.dateOut || null;
  if (!date || !dateIn) return 1;
  const isFirst = date === dateIn;
  const isLast = !!dateOut && date === dateOut;
  if (!isFirst && !isLast) return 1;

  const dayHours = localHoursInDay(date);
  if (!(dayHours > 0)) return 1;

  const ctx = { event, feedEntries, paddockWindows, groupWindows };
  const startMs = isFirst ? firstDayClockMs(dateIn, ctx) : localDayStartMs(date);
  const endMs = isLast ? lastDayCloseMs(dateOut, ctx) : localDayEndMs(date);
  const hours = hoursFromToOnDay(date, startMs, endMs);
  const fraction = hours / dayHours;
  if (fraction <= 0) return 0;
  if (fraction >= 1) return 1;
  return fraction;
}

/**
 * Presence interval in epoch ms (same open / close rules as `presenceHours`,
 * no rounding). Null when there is no open date or no close.
 * @returns {{ startMs: number, endMs: number }|null}
 */
export function presenceSpanMs({
  dateOpened,
  timeOpened,
  dateClosed = null,
  timeClosed = null,
  throughDate = null,
} = {}) {
  if (!dateOpened) return null;
  const p = presence({
    open: { date: dateOpened, time: timeOpened },
    close: dateClosed ? { date: dateClosed, time: timeClosed } : null,
    through: throughDate,
  });
  if (!Number.isFinite(p.startMs) || !Number.isFinite(p.endMs)) return null;
  return { startMs: p.startMs, endMs: p.endMs };
}

/**
 * Presence duration in real elapsed hours (TIM-3; no rounding).
 * Open windows with no close date end at local end-of-day of `throughDate`.
 */
export function presenceHours(args = {}) {
  return presenceOf(args).hours;
}

/** Presence in days: each farm-local day's hours ÷ its own length (S3). */
export function presenceDays(args) {
  return presenceOf(args).days;
}

function presenceOf({ dateOpened, timeOpened, dateClosed = null, timeClosed = null, throughDate = null } = {}) {
  return presence({
    open: dateOpened ? { date: dateOpened, time: timeOpened } : null,
    close: dateClosed ? { date: dateClosed, time: timeClosed } : null,
    through: throughDate,
  });
}

/** `presenceHours` arguments for a group window (shared by days and span). */
function groupWindowPresenceArgs(gw, {
  eventStartDate,
  eventDateOut = null,
  eventTimeOut = null,
  throughDate,
} = {}) {
  const dateOpened = gw?.dateJoined || eventStartDate;
  const closedDate = gw?.dateLeft || eventDateOut || null;
  let closedTime = null;
  if (gw?.dateLeft) closedTime = gw.timeLeft;
  else if (eventDateOut && !gw?.dateLeft) closedTime = eventTimeOut;
  return {
    dateOpened,
    timeOpened: gw?.timeJoined,
    dateClosed: closedDate,
    timeClosed: closedTime,
    throughDate,
  };
}

/** NPK-1 days for a group window: presence, not TIM-1 inclusive days. */
export function groupWindowPresenceDays(gw, opts = {}) {
  return presenceDays(groupWindowPresenceArgs(gw, opts));
}

/** The same presence as an interval (ms), for overlap checks (OI-0305 B). */
export function groupWindowPresenceSpan(gw, opts = {}) {
  return presenceSpanMs(groupWindowPresenceArgs(gw, opts));
}

/** NPK-3 durationHours for a paddock window: TIM-3 presence, not days×24. */
export function paddockWindowPresenceHours(pw, {
  eventDateOut = null,
  eventTimeOut = null,
  throughDate,
} = {}) {
  const closedDate = pw?.dateClosed || eventDateOut || null;
  let closedTime = null;
  if (pw?.dateClosed) closedTime = pw.timeClosed;
  else if (eventDateOut && !pw?.dateClosed) closedTime = eventTimeOut;
  return presenceHours({
    dateOpened: pw?.dateOpened,
    timeOpened: pw?.timeOpened,
    dateClosed: closedDate,
    timeClosed: closedTime,
    throughDate,
  });
}
