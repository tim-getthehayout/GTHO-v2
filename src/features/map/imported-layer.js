/**
 * @file OI-0306 (brief §3, §5, §6): the map "Imported fertility" layer, picker value 'imported'.
 * MAP-4 for the map range, the tan gradient style (five relative quintile bins, shade only, the
 * heat fill opacity), the legend model and the popup lines. Pure of Leaflet: index.js applies the
 * styles. It sits beside the binary Bale-grazed layer and never touches MAP-1, MAP-2 or MAP-3.
 */
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { formatMeasure, formatPerArea, shortUnit } from '../../utils/units.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { inMetricsPass, memoByStoreVersion } from '../../calcs/metrics-memo.js';
import { homeDmiCtxFromStore } from '../dashboard/home-dmi.js';
import { computeImportedFertilityMap, IMPORTED_BIN_COLORS } from '../../calcs/imported-fertility.js';
import { NO_DATA_FILL, NO_DATA_STROKE } from '../../calcs/map-heat.js';
import { fertilizerHover } from '../../calcs/fertilizer-equivalents.js';

/** Same fill opacity as the other heat layers (brief §5.1: shade, not opacity). */
const FILL_OPACITY = 0.75;
/** Outline of a tan-filled paddock: the darkest ramp stop (as the top 10). */
export const IMPORTED_STROKE = '#8C7444';
const OUTLINE_STYLE = { color: NO_DATA_STROKE, weight: 2, fill: false, fillOpacity: 0 };

/**
 * MAP-4 for the map: store rows at this store version, cached per window + day (as MAP-1 and MAP-2 are).
 * @param {object[]} locations the non-archived locations the map draws
 * @param {{ start: string, end: string }} range the shared map range
 */
export function computeImportedForMap(locations, range, today = getLocalTodayStr()) {
  return memoByStoreVersion('map-imported|' + range.start + '|' + range.end + '|' + today, () => inMetricsPass(() => {
    const ctx = homeDmiCtxFromStore();
    return computeImportedFertilityMap(locations, { ...ctx, locations: getAll('locations') }, {
      windowStart: range.start, windowEnd: range.end, today,
    });
  }));
}

/**
 * Leaflet path options for one paddock (brief §6 states): known → its tan bin; unknown or no
 * acreage → grey "No data"; ineligible or an empty range → outline only.
 */
export function importedStyle(row, heat = {}) {
  if (heat.emptyRange || !row?.eligible) return { ...OUTLINE_STYLE };
  if (row.status !== 'known' || row.bin == null) {
    return { color: NO_DATA_STROKE, weight: 2, fillColor: NO_DATA_FILL, fillOpacity: FILL_OPACITY };
  }
  return { color: IMPORTED_STROKE, weight: 2, fillColor: IMPORTED_BIN_COLORS[row.bin], fillOpacity: FILL_OPACITY };
}

const perArea = (v, unitSystem) => formatPerArea(v, 'npk', { unitSystem, unitInHeader: true }) + ' ' + shortUnit('npk', unitSystem, { perArea: true });
const total = (v, unitSystem) => formatMeasure(v, 'npk', { unitSystem, unitInHeader: true }) + ' ' + shortUnit('npk', unitSystem);

/** Line 2 hover: N / P / K per area (or totals without area) and the P₂O₅ / K₂O equivalents. */
export function importedValueHover(row, unitSystem = getUnitSystem()) {
  if (!row?.eligible || row.unknown || row.importedNKg == null) return null;
  const ha = Number(row.areaHectares);
  const hasArea = row.hasArea && ha > 0;
  const f = (kg) => (hasArea ? formatPerArea(kg / ha, 'npk', { unitSystem, unitInHeader: true }) : formatMeasure(kg, 'npk', { unitSystem, unitInHeader: true }));
  const unit = shortUnit('npk', unitSystem, { perArea: hasArea });
  const npk = t('map.imported.hoverNpk', { n: f(row.importedNKg), p: f(row.importedPKg), k: f(row.importedKKg), unit });
  const fert = hasArea
    ? fertilizerHover(row.importedPKg / ha, row.importedKKg / ha, { unitSystem, perArea: true })
    : fertilizerHover(row.importedPKg, row.importedKKg, { unitSystem });
  return [npk, fert].filter(Boolean).join('. ');
}

/**
 * The lines the Imported fertility popup adds under name and acres (brief §6). Each line is
 * { text, title? }; title is the hover. An ineligible location says so.
 */
export function importedPopupLines(row, unitSystem = getUnitSystem()) {
  if (!row?.eligible) return [{ text: t('map.heat.popupNotEligible') }];
  const lines = [];
  if (row.unknown) {
    lines.push({ text: t('map.imported.popupNoData') });
  } else if (!row.hasArea) {
    lines.push({ text: t('map.imported.popupNoAcreage', { value: total(row.importedNpkKg ?? 0, unitSystem) }), title: importedValueHover(row, unitSystem) });
  } else {
    const value = row.importedNpkPerHa > 0 ? perArea(row.importedNpkPerHa, unitSystem) : '0';
    lines.push({
      text: t('map.imported.popupValue', { value }) + (row.partial ? t('locations.partial') : ''),
      title: importedValueHover(row, unitSystem),
    });
  }
  const pct = row.storedPctOfDmi == null || !Number.isFinite(Number(row.storedPctOfDmi)) ? '\u2014' : String(Math.round(row.storedPctOfDmi));
  lines.push({ text: t('map.imported.popupStored', { pct }) });
  lines.push({ text: t(row.baleDays === 1 ? 'map.baleFed.popupDaysOne' : 'map.baleFed.popupDays', { n: row.baleDays ?? 0 }) });
  const leftoverDash = !(row.leftoverNpkKg > 0) && row.leftoverSkipped > 0;
  const leftover = leftoverDash ? '\u2014' : (row.hasArea ? perArea((row.leftoverNpkKg || 0) / Number(row.areaHectares), unitSystem) : total(row.leftoverNpkKg || 0, unitSystem));
  lines.push({ text: t('map.imported.popupLeftover', { value: leftover }) });
  if (row.feedCheckNeeded) lines.push({ text: t('map.baleFed.feedCheckNeeded') });
  return lines;
}

/**
 * Legend model (brief §6): the unit line, five tan swatches darkest → lightest with their bin
 * ranges ("over c4", "c3 – c4", …, "under c1" from the quintile cuts; one swatch per value with
 * fewer than five known paddocks), "Most" / "Least" at the ends, and the caption.
 * @returns {{ unit?: string, items: Array<{ color: string, label: string }>, high?: string, low?: string, caption: string }}
 */
export function importedLegendModel(heat, unitSystem = getUnitSystem()) {
  if (!heat || heat.emptyRange) return { items: [], caption: '' };
  const unit = shortUnit('npk', unitSystem, { perArea: true });
  const num = (v) => formatPerArea(v, 'npk', { unitSystem, unitInHeader: true });
  const caption = heat.knownCount ? t('map.imported.caption') : t('map.imported.noneKnown');
  const bins = [...(heat.bins || [])].sort((a, b) => b.index - a.index);
  const cuts = heat.cuts;
  const items = bins.map((b) => {
    let label;
    if (!cuts) label = b.min === b.max ? num(b.min) : num(b.min) + '\u2013' + num(b.max);
    else if (b.index === 4) label = t('map.imported.legendOver', { v: num(cuts[3]) });
    // Design ruling R7: a value at the first cut is in the lightest bin, so "up to c1"; plain 0 when c1 is 0.
    else if (b.index === 0) label = cuts[0] === 0 ? num(0) : t('map.imported.legendUpTo', { v: num(cuts[0]) });
    else label = num(cuts[b.index - 1]) + ' \u2013 ' + num(cuts[b.index]);
    return { color: IMPORTED_BIN_COLORS[b.index], label };
  });
  return {
    unit: t('map.imported.legendUnit', { unit }),
    items,
    high: items.length ? t('map.heat.legendHigh') : '',
    low: items.length ? t('map.heat.legendLow') : '',
    caption,
  };
}
