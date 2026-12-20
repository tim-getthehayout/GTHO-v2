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
import { computeImportedFertilityMap } from '../../calcs/imported-fertility.js';
import { computeFarmNutrientBalance, stampStillInStorage } from '../../calcs/farm-nutrient-balance.js';
import { computeLocationMetrics } from '../events/rotation-calendar/location-metrics.js';
import { NO_DATA_FILL, NO_DATA_STROKE } from '../../calcs/map-heat.js';
import { fertilizerHover } from '../../calcs/fertilizer-equivalents.js';
import { importedBreakdownLines, stillInStorageSentence } from './imported-format.js';

/** Grey "No data" fill, unchanged for unknown and no-acreage paddocks. */
const FILL_OPACITY = 0.75;
const NET_GAIN = '#2E7D32';
const NET_LOSS = '#C62828';
const NNF_GAIN_LINE = '#1B5E20';
const NNF_LOSS_LINE = '#B71C1C';
/** Kept so older constant checks still import it. This layer no longer strokes with it. */
export const IMPORTED_STROKE = '#8C7444';
const OUTLINE_STYLE = { color: NO_DATA_STROKE, weight: 2, fill: false, fillOpacity: 0 };
/** A value within this of 1/3 or 2/3 stays in the lower tier. */
const TIER_EPS = 1e-9;
const NNF_TIER_DRAW = {
  1: { spacing: 12, line: 1.5, casing: 3.5, tintOpacity: 0.22 },
  2: { spacing: 8, line: 2, casing: 4, tintOpacity: 0.32 },
  3: { spacing: 5, line: 2.5, casing: 4.5, tintOpacity: 0.42 },
};
const NNF_FLAT_OPACITY = { 1: 0.35, 2: 0.55, 3: 0.75 };
const SVG_NS = 'http://www.w3.org/2000/svg';

/** |shadeV| of known paddocks, ascending. Map-only; scaleS / shadeT stay on the calc result. */
function knownShadeAbs(heat) {
  const byLocation = heat && heat.byLocation;
  if (!byLocation || typeof byLocation.values !== 'function') return [];
  const values = [];
  for (const row of byLocation.values()) {
    if (row && row.status === 'known' && Number.isFinite(Number(row.shadeV))) {
      values.push(Math.abs(Number(row.shadeV)));
    }
  }
  values.sort((a, b) => a - b);
  return values;
}

/**
 * Robust scale S: the second-largest |Net per ha| (n ≥ 2), that one value when n = 1,
 * 0 when none are known. If the second-largest is 0 and the largest is positive, S is the largest.
 * @param {object} heat MAP-4 map result ({ byLocation })
 * @returns {number}
 */
export function robustScaleS(heat) {
  const a = knownShadeAbs(heat);
  const n = a.length;
  if (n === 0) return 0;
  if (n === 1) return a[0];
  const second = a[n - 2];
  if (second === 0 && a[n - 1] > 0) return a[n - 1];
  return second;
}

/**
 * Discrete tier for one known paddock. { sign: 'zero', tier: 0 } when v is 0, not finite, or S is 0.
 * Otherwise sign is 'gain' or 'loss' and tier is 1, 2 or 3. |v| > S stays in tier 3.
 * @param {object} row
 * @param {object} heat
 * @returns {{ sign: 'gain'|'loss'|'zero', tier: number }}
 */
export function netTier(row, heat) {
  const v = Number(row && row.shadeV);
  const S = robustScaleS(heat);
  if (!Number.isFinite(v) || v === 0 || !(S > 0)) return { sign: 'zero', tier: 0 };
  const u = Math.abs(v) / S;
  let tier = 3;
  if (u <= (1 / 3) + TIER_EPS) tier = 1;
  else if (u <= (2 / 3) + TIER_EPS) tier = 2;
  return { sign: v > 0 ? 'gain' : 'loss', tier };
}

function nnfPatternSpecs() {
  const signs = {
    gain: { tint: NET_GAIN, line: NNF_GAIN_LINE, rotate: 45 },
    loss: { tint: NET_LOSS, line: NNF_LOSS_LINE, rotate: -45 },
  };
  const specs = [];
  for (const sign of ['gain', 'loss']) {
    for (const tier of [1, 2, 3]) {
      const draw = NNF_TIER_DRAW[tier];
      specs.push({
        id: `nnf-${sign}-${tier}`,
        sign,
        tier,
        spacing: draw.spacing,
        lineWidth: draw.line,
        casingWidth: draw.casing,
        tintOpacity: draw.tintOpacity,
        tint: signs[sign].tint,
        line: signs[sign].line,
        rotate: signs[sign].rotate,
      });
    }
  }
  return specs;
}

function svgNode(name, attrs) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

/** Six pattern elements (nnf-gain-1 … nnf-loss-3). Leaflet-free; index.js inserts the defs. */
export function createNnfPatternDefs() {
  const defs = svgNode('defs', { id: 'nnf-defs', class: 'nnf-defs' });
  for (const spec of nnfPatternSpecs()) {
    const pattern = svgNode('pattern', {
      id: spec.id,
      patternUnits: 'userSpaceOnUse',
      width: spec.spacing,
      height: spec.spacing,
      patternTransform: `rotate(${spec.rotate})`,
    });
    pattern.appendChild(svgNode('rect', {
      width: spec.spacing,
      height: spec.spacing,
      fill: spec.tint,
      'fill-opacity': spec.tintOpacity,
    }));
    for (const x of [0, spec.spacing]) {
      pattern.appendChild(svgNode('line', {
        x1: x, y1: 0, x2: x, y2: spec.spacing,
        stroke: '#FFFFFF',
        'stroke-width': spec.casingWidth,
        'stroke-opacity': '0.85',
      }));
      pattern.appendChild(svgNode('line', {
        x1: x, y1: 0, x2: x, y2: spec.spacing,
        stroke: spec.line,
        'stroke-width': spec.lineWidth,
        'stroke-opacity': '1',
      }));
    }
    defs.appendChild(pattern);
  }
  return defs;
}

function hatchedPath(sign, tier) {
  const color = sign === 'gain' ? NET_GAIN : NET_LOSS;
  return {
    color,
    weight: 2,
    fillColor: `url(#nnf-${sign}-${tier})`,
    fillOpacity: 1,
    className: 'nnf-hatch',
  };
}

function flatTierPath(sign, tier) {
  const color = sign === 'gain' ? NET_GAIN : NET_LOSS;
  return { color, weight: 2, fillColor: color, fillOpacity: NNF_FLAT_OPACITY[tier] };
}

/**
 * MAP-4 for the map: store rows at this store version, cached per window + day (as MAP-1 and MAP-2 are).
 * @param {object[]} locations the non-archived locations the map draws
 * @param {{ start: string, end: string }} range the shared map range
 */
export function computeImportedForMap(locations, range, today = getLocalTodayStr()) {
  return memoByStoreVersion('map-imported|' + range.start + '|' + range.end + '|' + today, () => inMetricsPass(() => {
    const ctx = homeDmiCtxFromStore();
    const full = { ...ctx, locations: getAll('locations') };
    const map = computeImportedFertilityMap(locations, full, {
      windowStart: range.start, windowEnd: range.end, today,
    });
    const balance = computeFarmNutrientBalance({
      ...full, windowStart: range.start, windowEnd: range.end, today,
    }, locations.length === (full.locations || []).filter((l) => !l.archived).length && locations.every((l) => !l.archived) ? map : null);
    stampStillInStorage(map.byLocation, balance, full.harvestEventFields);
    return map;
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
 * Leaflet path options for one paddock. Known non-zero → cased hatch for its tier
 * (or a flat fill when patterns cannot be created). Zero, No data, ineligible and an
 * empty range stay as they were.
 * @param {object} row
 * @param {object} [heat]
 * @param {{ patterns?: boolean }} [opts] patterns false → flat tier fill
 */
export function importedStyle(row, heat = {}, opts = {}) {
  if (heat.emptyRange || !row?.eligible) return { ...OUTLINE_STYLE };
  if (row.status !== 'known') {
    return { color: NO_DATA_STROKE, weight: 2, fillColor: NO_DATA_FILL, fillOpacity: FILL_OPACITY };
  }
  const tier = netTier(row, heat);
  if (tier.sign === 'zero') {
    return { color: NO_DATA_STROKE, weight: 2, fillColor: 'transparent', fillOpacity: 0.05 };
  }
  if (opts.patterns === false) return flatTierPath(tier.sign, tier.tier);
  return hatchedPath(tier.sign, tier.tier);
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
  return lines.map((line) => {
    if (line.pKg == null || line.kKg == null || line.dash) return line;
    let title = oxideHover(line.abs ? Math.abs(line.pKg) : line.pKg, line.abs ? Math.abs(line.kKg) : line.kKg, row, unitSystem);
    if (line.key === 'transferredOut') {
      const storage = stillInStorageSentence(row, unitSystem);
      if (storage) title = title ? `${title} ${storage}` : storage;
    }
    return title ? { ...line, title } : line;
  });
}

/**
 * Legend model: the unit line, a 7-swatch tier strip on the robust scale (only the zero
 * swatch when S is 0), the caption and the No data chip drawn by the controls.
 * @returns {{ unit?: string, tiers?: boolean, scaleS?: number, items: Array<{ tier: string, label: string, outline?: boolean }>, caption: string }}
 */
export function importedLegendModel(heat, unitSystem = getUnitSystem()) {
  if (!heat || heat.emptyRange) return { items: [], caption: '' };
  const unit = shortUnit('npk', unitSystem, { perArea: true });
  const num = (v) => formatPerArea(v, 'npk', { unitSystem, unitInHeader: true });
  const caption = heat.knownCount ? t('map.imported.caption') : t('map.imported.noneKnown');
  const S = robustScaleS(heat);
  const zeroItem = { tier: 'zero', label: t('map.imported.legendTierZero'), outline: true };
  const base = { unit: t('map.imported.legendUnit', { unit }), tiers: true, scaleS: S, caption };
  if (!(S > 0)) return { ...base, items: [zeroItem] };
  const third = S / 3;
  const twoThirds = (2 * S) / 3;
  const fmt = (v) => num(Math.abs(v));
  return {
    ...base,
    items: [
      { tier: 'loss-3', label: t('map.imported.legendTierLossHigh', { v: fmt(S) }) },
      { tier: 'loss-2', label: t('map.imported.legendTierLossMid', { a: fmt(twoThirds), b: fmt(third) }) },
      { tier: 'loss-1', label: t('map.imported.legendTierLossLow', { a: fmt(third) }) },
      zeroItem,
      { tier: 'gain-1', label: t('map.imported.legendTierGainLow', { b: fmt(third) }) },
      { tier: 'gain-2', label: t('map.imported.legendTierGainMid', { a: fmt(third), b: fmt(twoThirds) }) },
      { tier: 'gain-3', label: t('map.imported.legendTierGainHigh', { v: fmt(S) }) },
    ],
  };
}
