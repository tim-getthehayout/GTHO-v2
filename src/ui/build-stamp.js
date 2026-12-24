/* global __BUILD_STAMP__ */
/** @file Visible build stamp shared by the header and the login overlay. */

/**
 * The same label the authenticated header shows.
 * Format is `bYYYY-MM-DD.HHMM-<shortsha>` when Vite baked a real stamp.
 * `dev` (and a missing define) falls back to `<meta name="app-version">`, then `dev`.
 * @returns {string}
 */
export function buildStampLabel() {
  return (typeof __BUILD_STAMP__ !== 'undefined' && __BUILD_STAMP__ !== 'dev')
    ? __BUILD_STAMP__
    : (typeof document !== 'undefined' ? document.querySelector('meta[name="app-version"]')?.content || 'dev' : 'dev');
}

/**
 * Narrow-header tail of a baked stamp.
 * `b2026-12-24.1551-e1550ae` becomes `1551-e1550ae`.
 * Anything else (`dev`, `0.1.0`, null) is returned unchanged.
 * @param {string} full
 * @returns {string}
 */
export function buildStampShortLabel(full) {
  if (typeof full !== 'string') return full;
  const match = full.match(/^b\d{4}-\d{2}-\d{2}\.(\d{4}-[0-9a-f]+)$/);
  return match ? match[1] : full;
}
