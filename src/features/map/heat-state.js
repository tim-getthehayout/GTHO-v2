/**
 * @file #526 L1 + W1: the map layer and date range, remembered per device (localStorage).
 * Layer: 'normal' (default) | 'heat' | 'bale' (the top 10) | 'bale_fed' (#533 Bale-grazed) | 'imported' (OI-0306
 * Imported fertility). Range: a custom { start, end } or null = the
 * last 12 months ending today. No `user_preferences` column; nothing syncs.
 */
import { defaultMapWindow } from '../../calcs/map-heat.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';

export const MAP_LAYERS = ['normal', 'heat', 'bale', 'bale_fed', 'imported'];
export const LAYER_KEY = 'gtho_v2_map_layer';
export const RANGE_KEY = 'gtho_v2_map_range';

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

/** The stored custom range, or null when none (or malformed). A start after the end is kept: the screen says "empty range". */
export function getCustomMapRange() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(RANGE_KEY) ?? 'null');
    if (saved && isIso(saved.start) && isIso(saved.end)) return { start: saved.start, end: saved.end };
  } catch { /* storage unavailable or malformed → default */ }
  return null;
}

export function setCustomMapRange(start, end) {
  try {
    if (isIso(start) && isIso(end)) globalThis.localStorage?.setItem(RANGE_KEY, JSON.stringify({ start, end }));
  } catch { /* storage unavailable */ }
}

/** Reset: back to the last 12 months ending today. */
export function resetMapRange() {
  try { globalThis.localStorage?.removeItem(RANGE_KEY); } catch { /* storage unavailable */ }
}

/** The window the heat layers use now: the custom range, else last 12 months ending today. */
export function currentMapRange(today = getLocalTodayStr()) {
  const custom = getCustomMapRange();
  const win = custom || defaultMapWindow(today);
  return { start: win.start, end: win.end, isDefault: !custom };
}

/** Test helper. */
export function clearMapHeatPrefs() {
  try {
    globalThis.localStorage?.removeItem(LAYER_KEY);
    globalThis.localStorage?.removeItem(RANGE_KEY);
  } catch { /* storage unavailable */ }
}
