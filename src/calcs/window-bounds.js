/**
 * @file Whether a group or paddock window stays within the parent event's close date.
 *
 * Lifted from the inline checks in edit-group-window.js and edit-paddock-window.js
 * so the manual forms and the connector write path share one pure check. No store
 * import. Date comparison is the same string compare those forms already use
 * (YYYY-MM-DD; a date on the event close is allowed; a still-open window on a
 * closed event is not rejected here).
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
  if (end && end > dateOut) {
    return { ok: false, ...(kind === 'group' ? GROUP_CANT_STAY_AFTER_CLOSE : PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE) };
  }
  return { ok: true };
}
