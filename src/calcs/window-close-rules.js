/**
 * @file Store-free close and overlap rules for group and paddock windows.
 *
 * These are the pure cores of window-integrity.js (classify*ForClose,
 * findGroupDayOverlaps) and window-close-guard.js (checkWindowCloses). The
 * form wrappers still load rows from the store and call these functions, so
 * form behaviour is unchanged. The connector write path calls them with
 * plain objects (camelCase or snake_case) so an events.date_out update cannot
 * close an event that still has open or outliving windows.
 */

import { compareWindowInstants } from '../utils/date-utils.js';
import * as GroupWindowEntity from '../entities/event-group-window.js';
import * as PaddockWindowEntity from '../entities/event-paddock-window.js';

export const CANNOT_CLOSE_WITH_OPEN_WINDOWS = {
  key: 'event.cannotCloseWithOpenWindows',
  message: 'This event still has open windows. Close or end them before setting a close date.',
  column: 'date_out',
};

export const CANNOT_CLOSE_WINDOWS_OUTLIVE = {
  key: 'event.cannotCloseWindowsOutlive',
  message: 'Some windows would last past the event close date.',
  column: 'date_out',
};

export const WINDOW_CLOSE_CONFLICT = {
  key: 'event.windowCloseConflict',
  message: 'Cannot close — some windows opened after the chosen close date. Edit those windows or pick a later date.',
  column: 'date_out',
};

function pick(row, camel, snake) {
  if (!row || typeof row !== 'object') return undefined;
  if (Object.hasOwn(row, camel)) return row[camel];
  if (Object.hasOwn(row, snake)) return row[snake];
  return undefined;
}

export function asGroupWindow(w) {
  if (!w) return w;
  return {
    ...w,
    id: w.id,
    eventId: pick(w, 'eventId', 'event_id') ?? w.eventId,
    groupId: pick(w, 'groupId', 'group_id') ?? w.groupId,
    dateJoined: pick(w, 'dateJoined', 'date_joined') ?? w.dateJoined,
    timeJoined: pick(w, 'timeJoined', 'time_joined') ?? w.timeJoined ?? null,
    dateLeft: pick(w, 'dateLeft', 'date_left') ?? w.dateLeft ?? null,
    timeLeft: pick(w, 'timeLeft', 'time_left') ?? w.timeLeft ?? null,
    headCount: pick(w, 'headCount', 'head_count') ?? w.headCount,
    avgWeightKg: pick(w, 'avgWeightKg', 'avg_weight_kg') ?? w.avgWeightKg,
  };
}

export function asPaddockWindow(w) {
  if (!w) return w;
  return {
    ...w,
    id: w.id,
    eventId: pick(w, 'eventId', 'event_id') ?? w.eventId,
    locationId: pick(w, 'locationId', 'location_id') ?? w.locationId,
    dateOpened: pick(w, 'dateOpened', 'date_opened') ?? w.dateOpened,
    timeOpened: pick(w, 'timeOpened', 'time_opened') ?? w.timeOpened ?? null,
    dateClosed: pick(w, 'dateClosed', 'date_closed') ?? w.dateClosed ?? null,
    timeClosed: pick(w, 'timeClosed', 'time_closed') ?? w.timeClosed ?? null,
  };
}

/**
 * Classify every group window on an event against a close instant C.
 * @param {object[]} windows
 * @param {string} closeDate
 * @param {string|null} closeTime
 * @returns {{ toClose: object[], toClamp: object[], toReview: object[], unchanged: object[] }}
 */
export function classifyGroupWindowsForClose(windows, closeDate, closeTime = null) {
  const toClose = [];
  const toClamp = [];
  const toReview = [];
  const unchanged = [];
  for (const raw of windows || []) {
    const gw = asGroupWindow(raw);
    const joinedAfter = compareWindowInstants(gw.dateJoined, gw.timeJoined, closeDate, closeTime) > 0;
    if (joinedAfter) {
      toReview.push(gw);
      continue;
    }
    if (!gw.dateLeft) {
      toClose.push(gw);
      continue;
    }
    const leftAfter = compareWindowInstants(gw.dateLeft, gw.timeLeft, closeDate, closeTime) > 0;
    if (leftAfter) toClamp.push(gw);
    else unchanged.push(gw);
  }
  return { toClose, toClamp, toReview, unchanged };
}

/**
 * Classify every paddock window on an event against a close instant C.
 * @param {object[]} windows
 * @param {string} closeDate
 * @param {string|null} closeTime
 * @returns {{ toClose: object[], toClamp: object[], toConflict: object[], unchanged: object[] }}
 */
export function classifyPaddockWindowsForClose(windows, closeDate, closeTime = null) {
  const toClose = [];
  const toClamp = [];
  const toConflict = [];
  const unchanged = [];
  for (const raw of windows || []) {
    const pw = asPaddockWindow(raw);
    const openedAfter = compareWindowInstants(pw.dateOpened, pw.timeOpened, closeDate, closeTime) > 0;
    if (openedAfter) {
      toConflict.push(pw);
      continue;
    }
    if (!pw.dateClosed) {
      toClose.push(pw);
      continue;
    }
    const closedAfter = compareWindowInstants(pw.dateClosed, pw.timeClosed, closeDate, closeTime) > 0;
    if (closedAfter) toClamp.push(pw);
    else unchanged.push(pw);
  }
  return { toClose, toClamp, toConflict, unchanged };
}

/** Half-open day coverage: dateJoined ≤ d < dateLeft (open left covers onward). */
export function windowCoversDay(window, day) {
  const gw = asGroupWindow(window);
  if (!gw?.dateJoined || !day) return false;
  if (gw.dateJoined > day) return false;
  if (gw.dateLeft && gw.dateLeft <= day) return false;
  return true;
}

/**
 * Overlap of two half-open date ranges. end is exclusive, or null if open-ended.
 * @returns {{ start: string, end: string|null }|null}
 */
export function overlappingDays(a, b) {
  const left = asGroupWindow(a);
  const right = asGroupWindow(b);
  if (!left?.dateJoined || !right?.dateJoined) return null;
  const start = left.dateJoined >= right.dateJoined ? left.dateJoined : right.dateJoined;
  const endA = left.dateLeft || null;
  const endB = right.dateLeft || null;
  if (endA && start >= endA) return null;
  if (endB && start >= endB) return null;
  const end = endA && endB ? (endA < endB ? endA : endB) : (endA || endB);
  return { start, end };
}

/**
 * Store-free overlap finder. Callers that need event labels load them themselves.
 * @returns {{ window: object, eventId: string, start: string, end: string|null }[]}
 */
export function findGroupDayOverlapsFromWindows(proposed, { ignoreWindowIds = [], windows = [] } = {}) {
  const target = asGroupWindow(proposed);
  if (!target?.groupId || !target?.dateJoined) return [];
  const ignore = new Set(ignoreWindowIds);
  const overlaps = [];
  for (const raw of windows) {
    const other = asGroupWindow(raw);
    if (other.groupId !== target.groupId) continue;
    if (other.id && ignore.has(other.id)) continue;
    const range = overlappingDays(target, other);
    if (!range) continue;
    overlaps.push({
      window: other,
      eventId: other.eventId,
      start: range.start,
      end: range.end,
    });
  }
  return overlaps;
}

/**
 * Store-free dry-run of checkWindowCloses. groupWindows / paddockWindows are
 * the event's child rows; open-group filtering and paddock opened-after
 * checks match window-close-guard.js.
 */
export function checkWindowClosesFromWindows(eventId, outDate, outTime = null, opts = {}) {
  if (!eventId || !outDate) return [];
  const conflicts = [];
  const includePaddockWindows = opts.includePaddockWindows !== false;
  const scopedIds = Array.isArray(opts.scopedGroupWindowIds)
    ? new Set(opts.scopedGroupWindowIds)
    : null;

  const openGWs = (opts.groupWindows || []).map(asGroupWindow).filter((w) => w.eventId === eventId && !w.dateLeft);
  const gwTargets = scopedIds ? openGWs.filter((w) => scopedIds.has(w.id)) : openGWs;
  for (const gw of gwTargets) {
    const proposed = {
      ...gw,
      dateLeft: outDate,
      timeLeft: outTime,
      headCount: typeof gw.headCount === 'number' && gw.headCount >= 0 ? Number(gw.headCount) : 0,
      avgWeightKg: typeof gw.avgWeightKg === 'number' && gw.avgWeightKg > 0 ? Number(gw.avgWeightKg) : 1,
    };
    if (proposed.headCount != null) proposed.headCount = Number(proposed.headCount);
    if (proposed.avgWeightKg != null) proposed.avgWeightKg = Number(proposed.avgWeightKg);
    const v = GroupWindowEntity.validate(proposed);
    if (!v.valid) {
      conflicts.push({
        kind: 'group',
        windowId: gw.id,
        eventId,
        groupId: gw.groupId,
        openDate: gw.dateJoined,
        outDate,
        entityError: v.errors.join(', '),
      });
    }
  }

  if (includePaddockWindows) {
    const paddockWindows = (opts.paddockWindows || []).map(asPaddockWindow).filter((w) => w.eventId === eventId);
    for (const pw of paddockWindows) {
      const openedAfter = compareWindowInstants(pw.dateOpened, pw.timeOpened, outDate, outTime) > 0;
      if (openedAfter) {
        conflicts.push({
          kind: 'paddock',
          windowId: pw.id,
          eventId,
          locationId: pw.locationId,
          openDate: pw.dateOpened,
          outDate,
          entityError: 'dateClosed must be on or after dateOpened',
        });
        continue;
      }
      if (pw.dateClosed) continue;
      const proposed = { ...pw, dateClosed: outDate, timeClosed: outTime };
      const v = PaddockWindowEntity.validate(proposed);
      if (!v.valid) {
        conflicts.push({
          kind: 'paddock',
          windowId: pw.id,
          eventId,
          locationId: pw.locationId,
          openDate: pw.dateOpened,
          outDate,
          entityError: v.errors.join(', '),
        });
      }
    }
  }

  return conflicts;
}

/**
 * Whether setting event.date_out / time_out is allowed given current child windows.
 * @returns {{ ok: true } | { ok: false, key: string, message: string, column: string }}
 */
export function eventCloseValidation(event, { groupWindows = [], paddockWindows = [] } = {}) {
  const dateOut = pick(event, 'dateOut', 'date_out');
  const timeOut = pick(event, 'timeOut', 'time_out') ?? null;
  if (!dateOut) return { ok: true };
  const eventId = pick(event, 'id', 'id');
  const groups = (groupWindows || []).map(asGroupWindow);
  const paddocks = (paddockWindows || []).map(asPaddockWindow);
  const g = classifyGroupWindowsForClose(groups, dateOut, timeOut);
  const p = classifyPaddockWindowsForClose(paddocks, dateOut, timeOut);
  if (g.toClose.length || p.toClose.length) return { ok: false, ...CANNOT_CLOSE_WITH_OPEN_WINDOWS };
  const closeConflicts = checkWindowClosesFromWindows(eventId, dateOut, timeOut, {
    groupWindows: groups,
    paddockWindows: paddocks,
  });
  if (g.toReview.length || p.toConflict.length || closeConflicts.length) {
    return { ok: false, ...WINDOW_CLOSE_CONFLICT };
  }
  if (g.toClamp.length || p.toClamp.length) return { ok: false, ...CANNOT_CLOSE_WINDOWS_OUTLIVE };
  return { ok: true };
}
