/**
 * @file Per-tab date remembered in sessionStorage.
 * One tab's session: it survives a reload and in-app navigation, and it ends
 * when the tab closes. A new tab is a new session. A duplicated tab copies
 * sessionStorage. Callers pass the key. Storage failures stay quiet.
 */

/** This tab's map To. Not the localStorage end, which an older build wrote and we never read. */
export const MAP_RANGE_END_KEY = 'gtho_v2_map_range_end';

const isIso = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

/** The stored YYYY-MM-DD, or null when missing, malformed, or storage is blocked. */
export function readSessionEnd(key) {
  try {
    const value = globalThis.sessionStorage?.getItem(key);
    return isIso(value) ? value : null;
  } catch {
    return null;
  }
}

/** Remember an end date for this tab. A non-date is ignored. */
export function writeSessionEnd(key, end) {
  try {
    if (isIso(end)) globalThis.sessionStorage?.setItem(key, end);
  } catch { /* storage unavailable */ }
}

/** Drop this tab's end date. */
export function clearSessionEnd(key) {
  try {
    globalThis.sessionStorage?.removeItem(key);
  } catch { /* storage unavailable */ }
}
