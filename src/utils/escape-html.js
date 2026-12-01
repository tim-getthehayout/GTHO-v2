/** @file HTML escaping for the few places that must build an HTML string (Leaflet popups and divIcon html). */

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Escape text so it renders as text inside HTML: `& < > " '` become entities.
 * `null` and `undefined` become an empty string. Prefer the `el()` builder (no innerHTML) wherever a DOM node works.
 * @param {unknown} s
 * @returns {string}
 */
export function escapeHtml(s) {
  if (s == null) return '';
  return String(s).replace(/[&<>"']/g, (c) => ENTITIES[c]);
}
