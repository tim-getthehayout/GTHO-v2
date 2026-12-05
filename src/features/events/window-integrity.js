/** @file Shared helpers for group- and paddock-window bounds when an event
 * close changes, and for same-day overlap warnings. */

import { getAll, getById, update, closeGroupWindow, beginBatch, endBatch } from '../../data/store.js';
import * as GroupWindowEntity from '../../entities/event-group-window.js';
import * as PaddockWindowEntity from '../../entities/event-paddock-window.js';
import { compareWindowInstants } from '../../utils/date-utils.js';
import { formatShortDate } from '../../utils/date-format.js';
import { t } from '../../i18n/i18n.js';
import {
  classifyGroupWindowsForClose,
  classifyPaddockWindowsForClose,
  windowCoversDay,
  overlappingDays,
  findGroupDayOverlapsFromWindows,
} from '../../calcs/window-close-rules.js';

export {
  classifyGroupWindowsForClose,
  classifyPaddockWindowsForClose,
  windowCoversDay,
  overlappingDays,
};

/**
 * Load and classify group windows for an event close.
 * @param {string} eventId
 * @param {string} closeDate
 * @param {string|null} closeTime
 * @param {object} [opts]
 * @param {string[]|null} [opts.scopedGroupWindowIds] when the event itself is not closing, only these windows
 * @param {boolean} [opts.eventClosing] when true, classify every window on the event
 */
export function classifyEventGroupWindowsForClose(eventId, closeDate, closeTime = null, opts = {}) {
  if (!eventId || !closeDate) {
    return { toClose: [], toClamp: [], toReview: [], unchanged: [] };
  }
  let windows = getAll('eventGroupWindows').filter((w) => w.eventId === eventId);
  if (!opts.eventClosing && Array.isArray(opts.scopedGroupWindowIds)) {
    const scoped = new Set(opts.scopedGroupWindowIds);
    windows = windows.filter((w) => scoped.has(w.id));
  }
  return classifyGroupWindowsForClose(windows, closeDate, closeTime);
}

export function isZeroLengthAt(gw, date, time = null) {
  if (!gw?.dateJoined || !gw?.dateLeft) return false;
  return compareWindowInstants(gw.dateJoined, gw.timeJoined, date, time) === 0
    && compareWindowInstants(gw.dateLeft, gw.timeLeft, date, time) === 0;
}

export function leftEqualsClose(gw, closeDate, closeTime = null) {
  if (!gw?.dateLeft || !closeDate) return false;
  return compareWindowInstants(gw.dateLeft, gw.timeLeft, closeDate, closeTime) === 0;
}

export function isZeroLengthPaddockAt(pw, date, time = null) {
  if (!pw?.dateOpened || !pw?.dateClosed) return false;
  return compareWindowInstants(pw.dateOpened, pw.timeOpened, date, time) === 0
    && compareWindowInstants(pw.dateClosed, pw.timeClosed, date, time) === 0;
}

export function closedEqualsClose(pw, closeDate, closeTime = null) {
  if (!pw?.dateClosed || !closeDate) return false;
  return compareWindowInstants(pw.dateClosed, pw.timeClosed, closeDate, closeTime) === 0;
}

/**
 * A later window of the same group on another event: join instant is on or
 * after this window's leave (or, if still open, after this window's join).
 */
export function findLaterGroupWindow(gw, allWindows = getAll('eventGroupWindows')) {
  const floorDate = gw.dateLeft || gw.dateJoined;
  const floorTime = gw.dateLeft ? gw.timeLeft : gw.timeJoined;
  return (allWindows || []).find((other) => {
    if (other.id === gw.id || other.groupId !== gw.groupId) return false;
    if (other.eventId === gw.eventId) return false;
    return compareWindowInstants(other.dateJoined, other.timeJoined, floorDate, floorTime) >= 0;
  }) || null;
}

/**
 * Plan window edits when a close is moved later (not cleared): windows that
 * ended exactly at the old close move to the new close, except zero-length
 * windows at the old close and windows whose group has a later window elsewhere.
 */
export function planMoveCloseLater(windows, oldDate, oldTime, newDate, newTime, allWindows) {
  const toExtend = [];
  const heldZeroLength = [];
  const heldLater = [];
  const unchanged = [];
  for (const gw of windows || []) {
    if (!leftEqualsClose(gw, oldDate, oldTime)) {
      unchanged.push(gw);
      continue;
    }
    if (isZeroLengthAt(gw, oldDate, oldTime)) {
      heldZeroLength.push(gw);
      continue;
    }
    if (findLaterGroupWindow(gw, allWindows)) {
      heldLater.push(gw);
      continue;
    }
    toExtend.push(gw);
  }
  return { toExtend, heldZeroLength, heldLater, unchanged };
}

/**
 * Apply a close classification in one notification batch: open windows with
 * join ≤ C close at C (live head/weight stamped); closed windows with left > C
 * and join ≤ C have left clamped to C (head/weight unchanged); joined-after
 * windows become zero-length at C when acceptZeroLength is true. Unchanged
 * windows are not written. Optional paddockClamps are written in the same
 * batch (date_closed/time_closed set to C).
 *
 * @returns {string[]} ids that were written
 */
export function applyGroupWindowClosePlan(plan, closeDate, closeTime = null, { acceptZeroLength = false, paddockClamps = [] } = {}) {
  const written = [];
  beginBatch();
  try {
    for (const gw of plan.toClose || []) {
      closeGroupWindow(gw.groupId, gw.eventId, closeDate, closeTime);
      written.push(gw.id);
    }
    for (const gw of plan.toClamp || []) {
      update(
        'eventGroupWindows', gw.id,
        { dateLeft: closeDate, timeLeft: closeTime },
        GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows',
      );
      written.push(gw.id);
    }
    if (acceptZeroLength) {
      for (const gw of plan.toReview || []) {
        update(
          'eventGroupWindows', gw.id,
          {
            dateJoined: closeDate,
            timeJoined: closeTime,
            dateLeft: closeDate,
            timeLeft: closeTime,
          },
          GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows',
        );
        written.push(gw.id);
      }
    }
    for (const pw of paddockClamps || []) {
      update(
        'eventPaddockWindows', pw.id,
        { dateClosed: closeDate, timeClosed: closeTime },
        PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows',
      );
      written.push(pw.id);
    }
  } finally {
    endBatch();
  }
  return written;
}

/**
 * Apply a move-close-later plan: extend matching windows to the new close.
 */
export function applyMoveCloseLaterPlan(plan, newDate, newTime = null) {
  const written = [];
  beginBatch();
  try {
    for (const gw of plan.toExtend || []) {
      update(
        'eventGroupWindows', gw.id,
        { dateLeft: newDate, timeLeft: newTime },
        GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows',
      );
      written.push(gw.id);
    }
  } finally {
    endBatch();
  }
  return written;
}

/**
 * Windows of the same group (other than ignored ids) that would share a day
 * with the proposed window.
 */
export function findGroupDayOverlaps(proposed, { ignoreWindowIds = [], windows = null, todayStr = null } = {}) {
  const all = windows || getAll('eventGroupWindows');
  return findGroupDayOverlapsFromWindows(proposed, { ignoreWindowIds, windows: all }).map((overlap) => {
    const event = getById('events', overlap.eventId);
    return {
      window: overlap.window,
      event,
      eventLabel: eventDisplayName(overlap.eventId),
      start: overlap.start,
      end: overlap.end || todayStr,
    };
  });
}

/**
 * Short date, with time when present (HH:mm). Used by the overlap warning
 * (dates) and the joined-after review (dates and times).
 */
export function formatWindowInstant(date, time = null) {
  const dateLabel = formatShortDate(date);
  const timeLabel = time ? String(time).slice(0, 5) : '';
  if (!dateLabel) return timeLabel;
  return timeLabel ? `${dateLabel} ${timeLabel}` : dateLabel;
}

/** Paddock-name label for an event; never an id. Live windows first, names deduped. */
export function eventDisplayName(eventId) {
  const windows = getAll('eventPaddockWindows')
    .filter((w) => w.eventId === eventId)
    .sort((a, b) => {
      const aOpen = a.dateClosed ? 1 : 0;
      const bOpen = b.dateClosed ? 1 : 0;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return (a.dateOpened || '').localeCompare(b.dateOpened || '')
        || (a.timeOpened || '').localeCompare(b.timeOpened || '');
    });
  const seen = new Set();
  const names = [];
  for (const w of windows) {
    const name = getById('locations', w.locationId)?.name;
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  if (names.length) return names.join(', ');
  return t('event.unnamedEvent');
}

/**
 * Non-blocking overlap copy. X and Y are short dates.
 * When eventLabel is provided, the other event is named.
 */
export function overlapWarningText({ start, end, eventLabel = '' } = {}) {
  const startLabel = formatShortDate(start);
  const endLabel = formatShortDate(end);
  if (eventLabel) {
    return t('event.groupOverlapWarningNamed', { start: startLabel, end: endLabel, event: eventLabel });
  }
  return t('event.groupOverlapWarning', { start: startLabel, end: endLabel });
}

/**
 * Arrival is earlier than departure under the missing-time date-only rule.
 */
export function arrivalEarlierThanDeparture(arrivalDate, arrivalTime, departureDate, departureTime) {
  if (!arrivalDate || !departureDate) return false;
  return compareWindowInstants(arrivalDate, arrivalTime, departureDate, departureTime) < 0;
}

/**
 * Fill or clear a warning node. Does not block save.
 * @returns {boolean} whether a warning is showing
 */
export function renderOverlapWarning(el, text) {
  if (!el) return false;
  el.textContent = text || '';
  el.hidden = !text;
  return Boolean(text);
}
