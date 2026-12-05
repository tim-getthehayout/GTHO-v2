/**
 * @file Whether a group or paddock window stays within the parent event.
 *
 * Lifted from the inline checks in edit-group-window.js and edit-paddock-window.js
 * so the manual forms and the connector write path share one pure check. No store
 * import. Date comparison is the same string compare those forms already use
 * (YYYY-MM-DD; a date on the event close is allowed; an open-ended stay on a
 * closed event is rejected).
 */

export const GROUP_CANT_JOIN_AFTER_CLOSE = {
  key: 'event.groupCantJoinAfterClose',
  message: "Group can't join after the event closed",
  column: 'date_joined',
};

export const GROUP_CANT_STAY_AFTER_CLOSE = {
  key: 'event.groupCantStayAfterClose',
  message: "Group can't stay after the event closed",
  column: 'date_left',
};

export const PADDOCK_CANT_OPEN_AFTER_CLOSE = {
  key: 'event.paddockCantOpenAfterClose',
  message: "Paddock can't open after the event closed",
  column: 'date_opened',
};

export const PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE = {
  key: 'event.paddockCantStayOpenAfterClose',
  message: "Paddock can't stay open after the event closed",
  column: 'date_closed',
};

export const GROUP_CANT_JOIN_BEFORE_START = {
  key: 'event.groupCantJoinBeforeStart',
  message: "Group can't join before the event started",
  column: 'date_joined',
};

export const PADDOCK_CANT_OPEN_BEFORE_START = {
  key: 'event.paddockCantOpenBeforeStart',
  message: "Paddock can't open before the event started",
  column: 'date_opened',
};

export const PADDOCK_ALREADY_HAS_WINDOW_IN_RANGE = {
  key: 'event.paddockAlreadyHasWindowInRange',
  message: 'This paddock already has a window during that range',
  column: 'date_opened',
};

const OPEN_END = '9999-12-31';

function firstPresent(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    if (Object.hasOwn(obj, key) && obj[key] != null && obj[key] !== '') return obj[key];
  }
  return undefined;
}

function inferKind(window, kind) {
  if (kind === 'group' || kind === 'paddock') return kind;
  if (firstPresent(window, ['dateJoined', 'date_joined', 'groupId', 'group_id']) !== undefined
    || Object.hasOwn(window ?? {}, 'dateLeft') || Object.hasOwn(window ?? {}, 'date_left')) {
    return 'group';
  }
  return 'paddock';
}

/**
 * Earliest sibling opening date on an event, excluding one window id.
 * Returns null when there are no other child windows (no floor to respect).
 *
 * @param {{ groupWindows?: object[], paddockWindows?: object[], excludeWindowId?: string|null }} [opts]
 * @returns {string|null}
 */
export function eventStartFloorDate({ groupWindows = [], paddockWindows = [], excludeWindowId = null } = {}) {
  const dates = [];
  for (const w of groupWindows) {
    if (excludeWindowId && w?.id === excludeWindowId) continue;
    const d = firstPresent(w, ['dateJoined', 'date_joined']);
    if (d) dates.push(d);
  }
  for (const w of paddockWindows) {
    if (excludeWindowId && w?.id === excludeWindowId) continue;
    const d = firstPresent(w, ['dateOpened', 'date_opened']);
    if (d) dates.push(d);
  }
  if (!dates.length) return null;
  dates.sort();
  return dates[0];
}

/**
 * @param {object} event plain event ({ dateOut } or { date_out })
 * @param {object} window plain group or paddock window (camelCase or snake_case)
 * @param {{ kind?: 'group' | 'paddock' }} [opts]
 * @returns {{ ok: true } | { ok: false, key: string, message: string, column: string }}
 */
export function windowOutlivesEvent(event, window, opts = {}) {
  const dateOut = firstPresent(event, ['dateOut', 'date_out']);
  if (!dateOut) return { ok: true };

  const kind = inferKind(window, opts.kind);
  const start = kind === 'group'
    ? firstPresent(window, ['dateJoined', 'date_joined'])
    : firstPresent(window, ['dateOpened', 'date_opened']);
  const end = kind === 'group'
    ? firstPresent(window, ['dateLeft', 'date_left'])
    : firstPresent(window, ['dateClosed', 'date_closed']);

  if (start && start > dateOut) {
    return { ok: false, ...(kind === 'group' ? GROUP_CANT_JOIN_AFTER_CLOSE : PADDOCK_CANT_OPEN_AFTER_CLOSE) };
  }
  // A closed event cannot keep (or be given) an open-ended stay.
  if (!end) {
    return { ok: false, ...(kind === 'group' ? GROUP_CANT_STAY_AFTER_CLOSE : PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE) };
  }
  if (end > dateOut) {
    return { ok: false, ...(kind === 'group' ? GROUP_CANT_STAY_AFTER_CLOSE : PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE) };
  }
  return { ok: true };
}

/**
 * Form rule: a window cannot open or join before the event's start floor
 * (the earliest *other* child window). A null/empty floor means there is no
 * sibling to respect, so the check is skipped.
 *
 * @param {string|null|undefined} eventStartDate
 * @param {object} window
 * @param {{ kind?: 'group' | 'paddock' }} [opts]
 * @returns {{ ok: true } | { ok: false, key: string, message: string, column: string }}
 */
export function windowStartsBeforeEvent(eventStartDate, window, opts = {}) {
  if (!eventStartDate) return { ok: true };
  const kind = inferKind(window, opts.kind);
  const start = kind === 'group'
    ? firstPresent(window, ['dateJoined', 'date_joined'])
    : firstPresent(window, ['dateOpened', 'date_opened']);
  if (start && start < eventStartDate) {
    return { ok: false, ...(kind === 'group' ? GROUP_CANT_JOIN_BEFORE_START : PADDOCK_CANT_OPEN_BEFORE_START) };
  }
  return { ok: true };
}

/**
 * Same-event, same-paddock overlap. Matches the paddock-form check: open ends
 * are treated as far-future, and windows that only touch at an endpoint do
 * not overlap. No store import; callers pass the sibling rows.
 *
 * @param {object} proposed
 * @param {{ ignoreWindowIds?: string[], windows?: object[] }} [opts]
 * @returns {object[]} overlapping sibling rows
 */
export function findSamePaddockOverlaps(proposed, { ignoreWindowIds = [], windows = [] } = {}) {
  const eventId = firstPresent(proposed, ['eventId', 'event_id']);
  const locationId = firstPresent(proposed, ['locationId', 'location_id']);
  const start = firstPresent(proposed, ['dateOpened', 'date_opened']);
  if (!eventId || !locationId || !start) return [];
  const end = firstPresent(proposed, ['dateClosed', 'date_closed']) || OPEN_END;
  const ignore = new Set(ignoreWindowIds);
  const overlaps = [];
  for (const raw of windows) {
    if (raw?.id && ignore.has(raw.id)) continue;
    const otherEvent = firstPresent(raw, ['eventId', 'event_id']);
    const otherLoc = firstPresent(raw, ['locationId', 'location_id']);
    if (otherEvent !== eventId || otherLoc !== locationId) continue;
    const sibStart = firstPresent(raw, ['dateOpened', 'date_opened']);
    if (!sibStart) continue;
    const sibEnd = firstPresent(raw, ['dateClosed', 'date_closed']) || OPEN_END;
    if (start < sibEnd && end > sibStart) overlaps.push(raw);
  }
  return overlaps;
}
