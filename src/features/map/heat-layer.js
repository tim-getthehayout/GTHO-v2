/**
 * @file #526 map heat layers — MAP-1 for the map window, per-layer Leaflet styles, legend rows
 * and popup lines. Pure of Leaflet: `index.js` applies the styles and draws the badges.
 */
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { formatPerArea, shortUnit } from '../../utils/units.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { inMetricsPass, memoByStoreVersion } from '../../calcs/metrics-memo.js';
import { homeDmiCtxFromStore } from '../dashboard/home-dmi.js';
import {
  computeMapHeat, HEAT_BIN_COLORS, NO_DATA_FILL, NO_DATA_STROKE,
} from '../../calcs/map-heat.js';

/** Normal layer: today's hard-coded paddock style, unchanged. */
export const NORMAL_STYLE = { color: '#2f9e44', weight: 2, fillOpacity: 0.28, fillColor: '#69db7c' };
const OUTLINE_STYLE = { color: NO_DATA_STROKE, weight: 2, fill: false, fillOpacity: 0 };
const HEAT_FILL_OPACITY = 0.75;

/**
 * MAP-1 for the map: store rows at this store version, cached per window + day.
 * @param {object[]} locations the non-archived locations the map draws
 * @param {{ start: string, end: string }} range
 */
export function computeHeatForMap(locations, range, today = getLocalTodayStr()) {
  return memoByStoreVersion(`map-heat|${range.start}|${range.end}|${today}`, () => inMetricsPass(() => {
    const ctx = homeDmiCtxFromStore();
    return computeMapHeat(locations, { ...ctx, locations: getAll('locations') }, {
      windowStart: range.start, windowEnd: range.end, today,
    });
  }));
}

/**
 * Leaflet path options for one paddock on a layer.
 * @param {'normal'|'heat'|'bale'} layer
 * @param {object|null} row MAP-1 row for the location (null on Normal)
 * @param {{ emptyRange?: boolean }} [heat]
 */
export function layerStyle(layer, row, heat = {}) {
  if (layer === 'normal' || !row) return { ...NORMAL_STYLE };
  if (heat.emptyRange || !row.eligible) return { ...OUTLINE_STYLE };
  if (row.status !== 'known') {
    return { color: NO_DATA_STROKE, weight: 2, fillColor: NO_DATA_FILL, fillOpacity: HEAT_FILL_OPACITY };
  }
  if (layer === 'heat') {
    return { color: '#3B6D11', weight: 2, fillColor: HEAT_BIN_COLORS[row.bin], fillOpacity: HEAT_FILL_OPACITY };
  }
  if (row.rank) {
    return { color: '#8C7444', weight: 2, fillColor: row.rankColor, fillOpacity: HEAT_FILL_OPACITY };
  }
  return { ...OUTLINE_STYLE };
}

/** Popup value line for an eligible paddock: the number, "No data" or "No acreage". */
export function heatValueText(row, unitSystem = getUnitSystem()) {
  if (!row?.eligible) return t('map.heat.popupNotEligible');
  if (row.status === 'known') {
    return t('map.heat.popupValue', { value: formatPerArea(row.pastureDmPerHa, 'weight', { unitSystem, decimals: 0 }) });
  }
  return row.reason === 'noAcreage' ? t('map.heat.popupNoAcreage') : t('map.heat.popupNoData');
}

/** The lines a heat popup adds under name, acres and last grazed. */
export function heatPopupLines(layer, row, unitSystem = getUnitSystem()) {
  if (layer === 'normal' || !row) return [];
  const lines = [heatValueText(row, unitSystem)];
  if (row.eligible) lines.push(t('map.heat.popupDays', { n: row.countedDays ?? 0 }));
  if (layer === 'bale' && row.eligible) {
    lines.push(row.rank ? t('map.heat.popupRank', { rank: row.rank }) : t('map.heat.popupNoRank'));
  }
  return lines;
}

/**
 * Legend model for a heat layer. Pasture heat: unit + one swatch per bin with its range.
 * Bale-grazing: a short tan ramp from "1 · top candidate" to the last rank.
 * @returns {{ unit?: string, items: Array<{ color: string, label: string }> }}
 */
export function legendModel(layer, heat, unitSystem = getUnitSystem()) {
  if (!heat || heat.emptyRange) return { items: [] };
  if (layer === 'heat') {
    const unit = shortUnit('weight', unitSystem, { perArea: true });
    const num = (v) => formatPerArea(v, 'weight', { unitSystem, decimals: 0, unitInHeader: true });
    const items = heat.bins.map(b => ({
      color: b.color,
      label: b.min === b.max ? num(b.min) : `${num(b.min)}–${num(b.max)}`,
    }));
    return { unit, items };
  }
  if (layer === 'bale') {
    const n = heat.ranked.length;
    const items = heat.ranked.map((r, i) => ({
      color: r.rankColor,
      label: i === 0 ? t('map.heat.legendTop') : (i === n - 1 ? String(n) : ''),
    }));
    return { items };
  }
  return { items: [] };
}
