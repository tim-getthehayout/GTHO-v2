/** @file Partial-day estimated demand (DMI-8 Step 0b) and TIM-3-family presence.
 *
 * Demand fractions use the same localInstantMs / elapsed-hours family as DMI-5
 * (device-local days, DST-aware 23 h / 25 h). Presence hours are the
 * DST-aware equivalent of TIM-3 (0.25 h precision) for NPK-1 / NPK-3 callers.
 * Missing open time → local midnight. Missing close time → 23:59 (TIM-3).
 * Open windows (no close date) run through the end of `throughDate`.
 */

import { localInstantMs } from './feed-pools.js';

/**
 * Brief §3.6 E @ 9af54f04, Tim card t2166s8658 (1:04 PM ET Dec 10):
 * "Assume 12 noon when no time is entered, so the day counts as half".
 * Farm-local clock used for every missing start or stop time on the Ch1
 * presence paths (event open, group timeJoined / timeLeft, paddock open /
 * close, `deriveEventCloseTime`). Replaces the #541 Ch1 "untimed close = 0 h"
 * rule. Existing rows are computed on read; no data rewrite.
 */
export const DEFAULT_UNTIMED_TIME = '12:00';
import { passMemo, metricsPassActive } from './metrics-memo.js';

/** Local midnight of YYYY-MM-DD, in ms. */
export function localDayStartMs(date) {
  return passMemo('localDayStartMs', metricsPassActive() ? String(date) : null, () => {
    const [y, m, d] = String(date).split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  });
}

/** Local midnight of the following calendar day, in ms. */
export function localDayEndMs(date) {
  return passMemo('localDayEndMs', metricsPassActive() ? String(date) : null, () => {
    const [y, m, d] = String(date).split('-').map(Number);
    return new Date(y, m - 1, d + 1).getTime();
  });
}

/** Real hours in the local calendar day (24, or 23 / 25 across DST). */
export function localHoursInDay(date) {
  return (localDayEndMs(date) - localDayStartMs(date)) / 3600000;
}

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
 * Missing time → local midnight.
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
 * event.timeOut, else 23:59 (TIM-3 missing-close convention).
 */
export function lastDayCloseMs(dateOut, { event = {}, paddockWindows = [], groupWindows = [] } = {}) {
  const fromPaddocks = (paddockWindows || [])
    .filter((pw) => pw.dateClosed === dateOut)
    .map((pw) => localInstantMs(dateOut, pw.timeClosed || '23:59'));
  if (fromPaddocks.length) return Math.max(...fromPaddocks);
  const fromGroups = (groupWindows || [])
    .filter((gw) => gw.dateLeft === dateOut)
    .map((gw) => localInstantMs(dateOut, gw.timeLeft || '23:59'));
  if (fromGroups.length) return Math.max(...fromGroups);
  if (event?.timeOut) return localInstantMs(dateOut, event.timeOut);
  return localInstantMs(dateOut, '23:59');
}

function hoursFromToOnDay(date, startMs, endMs) {
  const dayStart = localDayStartMs(date);
  const dayEnd = localDayEndMs(date);
  const from = Math.max(dayStart, startMs);
  const to = Math.min(dayEnd, endMs);
  if (to <= from) return 0;
  return (to - from) / 3600000;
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
 * before the 0.25 h rounding). Null when there is no open date or no close.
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
  const startMs = localInstantMs(dateOpened, timeOpened);
  let endMs;
  if (dateClosed) {
    endMs = localInstantMs(dateClosed, timeClosed || '23:59');
  } else if (throughDate) {
    endMs = localDayEndMs(throughDate);
  } else {
    return null;
  }
  return { startMs, endMs };
}

/**
 * Presence duration in hours (TIM-3 family, DST-aware, 0.25 h precision).
 * Open windows with no close date end at local end-of-day of `throughDate`.
 */
export function presenceHours(args = {}) {
  const span = presenceSpanMs(args);
  if (!span) return 0;
  const hours = (span.endMs - span.startMs) / 3600000;
  if (!(hours > 0)) return 0;
  return Math.round(hours * 4) / 4;
}

/** Presence duration in days (presenceHours / 24) for NPK-1. */
export function presenceDays(args) {
  return presenceHours(args) / 24;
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
