/**
 * OI-0369: Pure paddock-window boundary timestamp derivation and instant matching.
 * Shared by client event writers and connector (gtho-mcp / gtho-onboarding) writes.
 * No store or DOM imports.
 */
import { localInstantMs } from './time.js';

/**
 * Derive the UTC ISO-8601 observed_at timestamp for an opening or closing
 * event observation from its linked paddock window in the farm time zone.
 * A blank time counts as 12:00 noon (DEFAULT_UNTIMED_TIME via localInstantMs).
 *
 * Accepts both camelCase (client store) and snake_case (Supabase/connector) rows.
 * Returns null if the required date boundary is missing or invalid.
 *
 * @param {object|null|undefined} pw
 * @param {'open'|'close'} type
 * @param {{ tz?: string }} [opts]
 * @returns {string|null}
 */
export function windowBoundaryIso(pw, type, { tz } = {}) {
  if (!pw) return null;
  const date = type === 'open'
    ? (pw.dateOpened ?? pw.date_opened ?? null)
    : type === 'close'
      ? (pw.dateClosed ?? pw.date_closed ?? null)
      : null;
  if (date == null || String(date).trim() === '') return null;
  const time = type === 'open'
    ? (pw.timeOpened ?? pw.time_opened ?? null)
    : (pw.timeClosed ?? pw.time_closed ?? null);
  const ms = localInstantMs(date, time, { tz });
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Parse a timestamp into epoch milliseconds, or NaN if absent/invalid.
 * @param {string|number|Date|null|undefined} value
 * @returns {number}
 */
export function parseInstantMs(value) {
  if (value == null || value === '') return NaN;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const ms = new Date(String(value)).getTime();
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * True when two timestamps represent the exact same instant (e.g. Z vs +00:00
 * or different offsets for the same moment).
 * @param {string|number|Date|null|undefined} a
 * @param {string|number|Date|null|undefined} b
 * @returns {boolean}
 */
export function instantsEqual(a, b) {
  const ma = parseInstantMs(a);
  const mb = parseInstantMs(b);
  return Number.isFinite(ma) && Number.isFinite(mb) && ma === mb;
}
