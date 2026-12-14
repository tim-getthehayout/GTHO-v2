/**
 * @file Paddock area and strip share (primitive ids area.effectiveHa, area.share).
 * One effective-area rule and one share rule for NPK, AUD, pasture DMI, F1
 * and MAP-2 / MAP-3. The hour-then-area day share itself is the 0309 B
 * windows function (paddockWindowDayShareOf); this module supplies its weight.
 * Pure and store-free.
 */
import { paddockWindowDayShareOf } from './windows.js';

/** A location's area in hectares: areaHectares, else the legacy areaHa; finite and > 0, else 0. */
export function locationAreaHa(loc) {
  const ha = Number(loc?.areaHectares ?? loc?.areaHa);
  return Number.isFinite(ha) && ha > 0 ? ha : 0;
}

function locationOf(locationsById, id) {
  if (!locationsById) return null;
  return locationsById instanceof Map ? locationsById.get(id) : locationsById[id];
}

/**
 * Effective area of one paddock window: location area × areaPct / 100. An
 * areaPct of 0, null, undefined or non-numeric counts as 100 % (0 % is not a
 * valid strip). locationsById is a Map or an id-keyed object.
 */
export function effectiveAreaHa(pw, locationsById) {
  const area = locationAreaHa(locationOf(locationsById, pw?.locationId));
  const pct = Number(pw?.areaPct);
  const frac = Number.isFinite(pct) && pct > 0 ? pct / 100 : 1;
  return area * frac;
}

/**
 * Share of the windows in pool that isMine picks.
 * With day ({ date, dateOut, closeTime }): the hour-then-area strip share of
 * that day (windows.paddockWindowDayShareOf weighted by effectiveAreaHa).
 * Without day: Σ effective area of mine ÷ Σ effective area of pool; when the
 * pool has no area, mine.length ÷ pool.length; an empty pool is 0.
 */
export function stripShare({ pool, isMine, locationsById, day = null } = {}) {
  const windows = pool || [];
  if (!windows.length) return 0;
  const weightOf = pw => effectiveAreaHa(pw, locationsById);
  if (day?.date) return paddockWindowDayShareOf(windows, isMine, day.date, weightOf, day);
  const sumW = windows.reduce((sum, pw) => sum + weightOf(pw), 0);
  const mine = windows.filter(isMine);
  const myW = mine.reduce((sum, pw) => sum + weightOf(pw), 0);
  if (sumW > 0) return myW / sumW;
  return mine.length / Math.max(1, windows.length);
}

/** stripShare for one location (isMine = pw.locationId === locationId). */
export function stripShareForLocation(pool, locationId, locationsById, day = null) {
  return stripShare({ pool, isMine: pw => pw.locationId === locationId, locationsById, day });
}

/**
 * The area an event's per-area figures divide by: each paddock of the event
 * once, at its FULL area (OI-0314, Tim card t2234s8900; a strip never shrinks
 * it). missing 'null': null when the event has no paddock window or any of its
 * paddocks has no area (event detail). missing 'skip': a paddock with no area
 * adds 0 (dashboard). Returns null when the total is not > 0.
 */
export function eventPaddockAreaHa(paddockWindows, locationsById, { missing = 'null' } = {}) {
  const windows = paddockWindows || [];
  if (!windows.length) return null;
  const byLocation = new Map();
  for (const pw of windows) {
    if (byLocation.has(pw.locationId)) continue;
    const ha = locationAreaHa(locationOf(locationsById, pw.locationId));
    if (!(ha > 0)) {
      if (missing === 'null') return null;
      byLocation.set(pw.locationId, 0);
      continue;
    }
    byLocation.set(pw.locationId, ha);
  }
  let total = 0;
  for (const ha of byLocation.values()) total += ha;
  return total > 0 ? total : null;
}
