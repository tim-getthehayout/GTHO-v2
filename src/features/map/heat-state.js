/**
 * @file #526 L1 + W1: the map layer and date range.
 * Layer: 'normal' (default) | 'heat' | 'bale' (the top 10) | 'bale_fed' (#533 Bale-grazed) | 'imported'
 * (Net Nutrient Flow). The layer and From are remembered per device (localStorage).
 * To is the date picked in this tab (sessionStorage), otherwise today. A To left in
 * localStorage by an older build is ignored. A new tab, reopening the browser, and
 * the login screen all start To at today. A To picked in this tab stays for the tab,
 * including reloads. "Last 12 months" clears the saved From and the session To.
 * No `user_preferences` column; nothing syncs.
 */
import { defaultMapWindow } from '../../calcs/map-heat.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { readSessionEnd, writeSessionEnd, clearSessionEnd } from '../../utils/session-range.js';

export const MAP_LAYERS = ['normal', 'heat', 'bale', 'bale_fed', 'imported'];
export const LAYER_KEY = 'gtho_v2_map_layer';
export const RANGE_KEY = 'gtho_v2_map_range';
/** This tab's map To. Not the localStorage end, which an older build wrote and we never read. */
export const SESSION_END_KEY = 'gtho_v2_map_range_end';

const isIso = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

export function getMapLayer() {
  try {
    const v = globalThis.localStorage?.getItem(LAYER_KEY);
    return MAP_LAYERS.includes(v) ? v : 'normal';
  } catch { return 'normal'; /* storage unavailable */ }
}

export function setMapLayer(layer) {
  try {
    if (MAP_LAYERS.includes(layer) && layer !== 'normal') globalThis.localStorage?.setItem(LAYER_KEY, layer);
    else globalThis.localStorage?.removeItem(LAYER_KEY);
  } catch { /* storage unavailable: the choice lasts for this screen only */ }
}

/**
 * The stored { start, end } blob, or null when none (or malformed).
 * currentMapRange reads start (From) only. end is kept so an older build's write
 * still parses, and it is never the map To. An inverted pair is still returned.
 */
export function getCustomMapRange() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(RANGE_KEY) ?? 'null');
    if (saved && isIso(saved.start) && isIso(saved.end)) return { start: saved.start, end: saved.end };
  } catch { /* storage unavailable or malformed → default */ }
  return null;
}

/** Save From on the device and To for this tab. end is still written beside From, and never read back. */
export function setCustomMapRange(start, end) {
  if (!isIso(start) || !isIso(end)) return;
  try {
    globalThis.localStorage?.setItem(RANGE_KEY, JSON.stringify({ start, end }));
  } catch { /* storage unavailable */ }
  writeSessionEnd(SESSION_END_KEY, end);
}

/** "Last 12 months": drop the saved From and this tab's To. */
export function resetMapRange() {
  try { globalThis.localStorage?.removeItem(RANGE_KEY); } catch { /* storage unavailable */ }
  clearSessionEnd(SESSION_END_KEY);
}

/**
 * The window the heat layers use now.
 * To is this tab's pick, otherwise `today`. From is the saved start, otherwise
 * today minus 12 months. isDefault when neither a saved From nor a session To exists.
 */
export function currentMapRange(today = getLocalTodayStr()) {
  const saved = getCustomMapRange();
  const sessionEnd = readSessionEnd(SESSION_END_KEY);
  const start = saved?.start || defaultMapWindow(today).start;
  const end = sessionEnd || today;
  return { start, end, isDefault: !saved?.start && !sessionEnd };
}

/** The login screen was shown in this tab. The next map read uses today until a To is picked again. */
export function clearSessionMapEnd() {
  clearSessionEnd(SESSION_END_KEY);
}

/** Test helper. */
export function clearMapHeatPrefs() {
  try {
    globalThis.localStorage?.removeItem(LAYER_KEY);
    globalThis.localStorage?.removeItem(RANGE_KEY);
  } catch { /* storage unavailable */ }
  clearSessionEnd(SESSION_END_KEY);
}
