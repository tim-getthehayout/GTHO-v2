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
import { computeLocationMetrics } from '../events/rotation-calendar/location-metrics.js';
import { NO_DATA_FILL, NO_DATA_STROKE } from '../../calcs/map-heat.js';
import { fertilizerHover } from '../../calcs/fertilizer-equivalents.js';
import { importedBreakdownLines } from './imported-format.js';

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
 * Nutrient Flow popup AUDs (Tim t2463u): the forage AUDs of each paddock over the same map range as
 * the NPK window, from computeLocationMetrics (the number Reports shows for that paddock and window).
 * Cached per store version + range + day so a repaint does not recompute per paddock.
 * @param {object[]} locations the paddocks to compute (the map passes the ones it draws)
 * @param {{ start: string, end: string }} range the shared map range
 * @returns {Map<string, { auds: number|null, audsKnown: boolean, audsPartial: boolean, audsHayNotCounted: boolean }>}
 */
export function computeImportedAudsForMap(locations, range, today = getLocalTodayStr()) {
  return memoByStoreVersion('map-imported-auds|' + range.start + '|' + range.end + '|' + today, () => inMetricsPass(() => {
    const ctx = { ...homeDmiCtxFromStore(), locations: getAll('locations') };
    const byLocation = new Map();
    for (const loc of locations || []) {
      const m = computeLocationMetrics(loc, { ...ctx, windowStart: range.start, windowEnd: range.end, today });
      byLocation.set(loc.id, {
        auds: m.auds ?? null, audsKnown: m.audsKnown !== false, audsPartial: !!m.audsPartial, audsHayNotCounted: !!m.audsHayNotCounted,
      });
    }
    return byLocation;
  }));
}

/**
 * The AUD text for the acreage line and its hover. Known: "42 AUDs" (whole number, thousands
 * separators), plus " (partial)" when some days were left out; unknown: "— AUDs"; a known zero is "0 AUDs".
 * @param {{ auds: number|null, audsKnown: boolean, audsPartial: boolean, audsHayNotCounted: boolean }|null|undefined} row
 * @returns {{ text: string, title: string }}
 */
export function importedAudsLine(row, unitSystem = getUnitSystem()) {
  const known = !!row && row.audsKnown !== false && row.auds != null;
  let text = t('map.imported.popupAudsUnknown');
  if (known) {
    const n = formatMeasure(row.auds, 'count', { unitSystem, decimals: 0, unitInHeader: true });
    text = t('map.imported.popupAuds', { n }) + (row.audsPartial ? t('locations.partial') : '');
  }
  const parts = [t('event.detailAudsDefinition')];
  if (known && row.audsPartial) parts.push(t('event.audsPartial'));
  if (row?.audsHayNotCounted) parts.push(t('event.dmiHayNotCounted'));
  return { text, title: parts.join(' ') };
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

/** Oxide-only hover for one N/P/K triple. Null when P or K is unknown. */
function oxideHover(pKg, kKg, row, unitSystem) {
  if (pKg == null || kKg == null) return null;
  const ha = Number(row.areaHectares);
  const perArea = row.hasArea && ha > 0;
  return perArea
    ? fertilizerHover(pKg / ha, kKg / ha, { unitSystem, perArea: true })
    : fertilizerHover(pKg, kKg, { unitSystem });
}

/** Livestock-line hover (P₂O₅ / K₂O only). Kept for callers that ask for the value hover. */
export function importedValueHover(row, unitSystem = getUnitSystem()) {
  if (!row?.eligible || row.unknown) return null;
  return oxideHover(row.importedPKg, row.importedKKg, row, unitSystem);
}

/**
 * The lines the Imported fertility popup adds under name and acres. Each nutrient
 * line is { text, title? }; title is that line's P₂O₅ / K₂O hover. An ineligible
 * location says so. Unknown stays one "No data" line.
 */
export function importedPopupLines(row, unitSystem = getUnitSystem()) {
  const lines = importedBreakdownLines(row, unitSystem);
  if (!row?.eligible || row.unknown) return lines;
  const titled = (line, pKg, kKg) => {
    const title = oxideHover(pKg, kKg, row, unitSystem);
    return title ? { ...line, title } : line;
  };
  lines[1] = titled(lines[1], row.importedPKg, row.importedKKg);
  if (!row.residualDash) lines[2] = titled(lines[2], row.residualPKg, row.residualKKg);
  lines[3] = titled(lines[3], row.totalPKg, row.totalKKg);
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
