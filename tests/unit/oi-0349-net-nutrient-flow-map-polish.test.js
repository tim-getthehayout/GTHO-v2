/**
 * @file Net Nutrient Flow map polish: rename, robust scale, tiered cased hatching,
 * tier legend and caption wrap. Synthetic heats only.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import '../../src/calcs/imported-fertility.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { formatPerArea } from '../../src/utils/units-core.js';
import {
  robustScaleS, netTier, importedStyle, importedLegendModel, createNnfPatternDefs,
} from '../../src/features/map/imported-layer.js';
import { importedPhrase, importedBreakdownLines } from '../../src/features/map/imported-format.js';
import { createHeatControls } from '../../src/features/map/heat-controls.js';
import { NO_DATA_FILL, NO_DATA_STROKE } from '../../src/calcs/map-heat.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const CAPTION = 'Net nutrient balance: bought stored feed, fertilizer, own hay and spread manure moved in, minus hay harvested from the field. Green lines rising to the right (/) = net gain; red lines falling to the right = net loss; closer lines = larger net.';
const NONE = 'No paddock has Net Nutrient Flow data in this range.';
const TIER_ORDER = ['loss-3', 'loss-2', 'loss-1', 'zero', 'gain-1', 'gain-2', 'gain-3'];
const DRAW = {
  1: { spacing: 12, line: 1.5, casing: 3.5, tint: 0.22 },
  2: { spacing: 8, line: 2, casing: 4, tint: 0.32 },
  3: { spacing: 5, line: 2.5, casing: 4.5, tint: 0.42 },
};

beforeAll(() => setLocale('en', enLocale));
afterEach(() => setLocale('en', enLocale));

function heatOf(values, extra = {}) {
  const byLocation = new Map();
  values.forEach((shadeV, i) => {
    byLocation.set('L' + i, { status: 'known', eligible: true, shadeV });
  });
  return { byLocation, knownCount: values.length, emptyRange: false, scaleS: 999, ...extra };
}

function known(shadeV) {
  return { status: 'known', eligible: true, shadeV };
}

/** S = 1 so |v| / S is the value itself and a boundary double compares exactly. */
function unitHeat() {
  return heatOf([1, 10]);
}

function labelsFor(S, unitSystem) {
  const fmt = (v) => formatPerArea(Math.abs(v), 'npk', { unitSystem, unitInHeader: true });
  const third = fmt(S / 3);
  const two = fmt((2 * S) / 3);
  const full = fmt(S);
  return [
    `\u2264 \u2212${full}`,
    `\u2212${two} \u2013 \u2212${third}`,
    `\u2212${third} \u2013 0`,
    '0',
    `0 \u2013 +${third}`,
    `+${third} \u2013 +${two}`,
    `\u2265 +${full}`,
  ];
}

function cssRule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp('(?:^|\\n)' + escaped + '\\s*\\{([^}]*)\\}'));
  if (!match) throw new Error('missing CSS rule ' + selector);
  return match[1];
}

describe('rename stays on the listed strings', () => {
  it('R1–R9 and the new tier keys, with the old legend keys kept', () => {
    expect(enLocale.map.heat.imported).toBe('Net Nutrient Flow');
    expect(enLocale.map.heat.importedShort).toBe('Net Nutrient Flow');
    expect(enLocale.map.imported.legendUnit).toBe('Net Nutrient Flow (N + P + K, elemental) per acre ({unit})');
    expect(enLocale.map.imported.noneKnown).toBe(NONE);
    expect(enLocale.map.imported.popupNoData).toBe('Net Nutrient Flow: No data');
    expect(enLocale.map.imported.heading).toBe('Net Nutrient Flow:');
    expect(enLocale.map.imported.caption).toBe(CAPTION);
    expect(enLocale.map.imported.legendTierLossHigh).toBe('\u2264 \u2212{v}');
    expect(enLocale.map.imported.legendTierLossMid).toBe('\u2212{a} \u2013 \u2212{b}');
    expect(enLocale.map.imported.legendTierLossLow).toBe('\u2212{a} \u2013 0');
    expect(enLocale.map.imported.legendTierZero).toBe('0');
    expect(enLocale.map.imported.legendTierGainLow).toBe('0 \u2013 +{b}');
    expect(enLocale.map.imported.legendTierGainMid).toBe('+{a} \u2013 +{b}');
    expect(enLocale.map.imported.legendTierGainHigh).toBe('\u2265 +{v}');
    expect(enLocale.map.imported.legendNetLoss).toBe('\u2212{v}');
    expect(enLocale.map.imported.legendNetGain).toBe('+{v}');
    expect(enLocale.map.imported.legendZero).toBe('0');
    expect(getCalcByName('MAP-4').title).toBe('Net Nutrient Flow by Paddock');
    expect(getCalcByName('MAP-4').name).toBe('MAP-4');
  });

  it('English fallbacks match when the locale has no strings', () => {
    setLocale('xx', {});
    expect(importedPhrase('map.imported.popupNoData')).toBe('Net Nutrient Flow: No data');
    expect(importedPhrase('map.imported.heading')).toBe('Net Nutrient Flow:');
    expect(importedPhrase('map.imported.caption')).toBe(CAPTION);
    expect(importedPhrase('map.imported.legendTierLossMid', { a: '2', b: '1' })).toBe('\u22122 \u2013 \u22121');
    expect(importedPhrase('map.imported.legendTierGainMid', { a: '1', b: '2' })).toBe('+1 \u2013 +2');
    expect(importedPhrase('map.imported.legendNetLoss', { v: '3' })).toBe('\u22123');
    const none = importedBreakdownLines({ eligible: true, unknown: true });
    expect(none[0].text).toBe('Net Nutrient Flow: No data');
    const heading = importedBreakdownLines({
      eligible: true, unknown: false, hasArea: true, areaHectares: 4,
      livestockBoughtNKg: 0, livestockBoughtPKg: 0, livestockBoughtKKg: 0,
      residualBoughtNKg: 0, residualBoughtPKg: 0, residualBoughtKKg: 0,
      fertilizerNKg: 0, fertilizerPKg: 0, fertilizerKKg: 0,
      transferredInNKg: 0, transferredInPKg: 0, transferredInKKg: 0,
      transferredOutNKg: 0, transferredOutPKg: 0, transferredOutKKg: 0,
      netNKg: 1, netPKg: 1, netKKg: 1,
    });
    expect(heading[0].text).toBe('Net Nutrient Flow:');
  });

  it('picker button keeps the imported id and reads the new name', () => {
    const { root } = createHeatControls({ layer: 'normal', onLayer() {}, onRange() {}, onReset() {} });
    const button = root.querySelector('[data-testid="map-layer-imported"]');
    expect(button.getAttribute('aria-label')).toBe('Net Nutrient Flow');
    expect(button.querySelector('.farm-map-heat-btn-long').textContent).toBe('Net Nutrient Flow');
    expect(button.querySelector('.farm-map-heat-btn-short').textContent).toBe('Net Nutrient Flow');
    expect([...root.querySelectorAll('button[data-testid^="map-layer-"]')].map((b) => b.dataset.testid))
      .toEqual(['map-layer-normal', 'map-layer-heat', 'map-layer-bale', 'map-layer-bale_fed', 'map-layer-imported']);
  });
});

describe('robust scale and tiers', () => {
  it('S is the second-largest |shadeV|, with the n = 0, n = 1 and zero fallbacks', () => {
    expect(robustScaleS(heatOf([]))).toBe(0);
    expect(robustScaleS(heatOf([7]))).toBe(7);
    expect(robustScaleS(heatOf([5, 10, 20, 40, 288.3]))).toBe(40);
    expect(robustScaleS(heatOf([1, 1, 1, 1, 1, 1, 1, 1, 1, 100]))).toBe(1);
    expect(robustScaleS(heatOf([0, 0, 5]))).toBe(5);
    expect(robustScaleS(heatOf([0, 0, 0]))).toBe(0);
    const mixed = new Map([
      ['u', { status: 'unknown', shadeV: 500 }],
      ['n', { status: 'known', shadeV: Number.NaN }],
      ['a', { status: 'known', shadeV: 4 }],
      ['b', { status: 'known', shadeV: -9 }],
    ]);
    expect(robustScaleS({ byLocation: mixed })).toBe(4);
  });

  it('puts an exact 1/3 and 2/3, and a value inside the tolerance, in the lower tier', () => {
    const heat = unitHeat();
    expect(robustScaleS(heat)).toBe(1);
    const cases = [
      [1 / 3, 'gain', 1],
      [(1 / 3) + 5e-10, 'gain', 1],
      [(1 / 3) + 1e-9, 'gain', 1],
      [(1 / 3) + 1e-9 + 1e-8, 'gain', 2],
      [2 / 3, 'gain', 2],
      [(2 / 3) + 5e-10, 'gain', 2],
      [(2 / 3) + 1e-9, 'gain', 2],
      [(2 / 3) + 1e-9 + 1e-8, 'gain', 3],
      [5, 'gain', 3],
      [-5, 'loss', 3],
      [-((1 / 3) + 5e-10), 'loss', 1],
      [0, 'zero', 0],
      [Number.NaN, 'zero', 0],
      [Number.POSITIVE_INFINITY, 'zero', 0],
    ];
    for (const [shadeV, sign, tier] of cases) {
      expect(netTier(known(shadeV), heat)).toEqual({ sign, tier });
    }
    expect(netTier(known(5), heatOf([0, 0]))).toEqual({ sign: 'zero', tier: 0 });
  });

  it('keeps normal paddocks in the same tiers when only the outlier changes', () => {
    const normals = [5, 12, 25, 40, -8, -30];
    const tiers = (extra) => {
      const values = [...normals, extra];
      const heat = heatOf(values);
      return values.map((shadeV) => netTier(known(shadeV), heat));
    };
    const at288 = tiers(288.3);
    const at40 = tiers(40);
    const at1000 = tiers(1000);
    expect(at288.slice(0, normals.length)).toEqual(at40.slice(0, normals.length));
    expect(at288.slice(0, normals.length)).toEqual(at1000.slice(0, normals.length));
    expect(new Set(at288.slice(0, normals.length).map((row) => row.tier)).size).toBeGreaterThan(1);
    expect(at288[normals.length]).toEqual({ sign: 'gain', tier: 3 });
    expect(robustScaleS(heatOf([...normals, 288.3]))).toBe(40);
    expect(robustScaleS(heatOf([...normals, 1000]))).toBe(40);
  });
});

describe('hatched paths and pattern defs', () => {
  const heat = unitHeat();

  it('returns a cased-hatch url with fillOpacity 1 for each sign and tier', () => {
    const samples = [
      [0.2, 'gain', 1, '#2E7D32'],
      [0.5, 'gain', 2, '#2E7D32'],
      [0.9, 'gain', 3, '#2E7D32'],
      [-0.2, 'loss', 1, '#C62828'],
      [-0.5, 'loss', 2, '#C62828'],
      [-2, 'loss', 3, '#C62828'],
    ];
    for (const [shadeV, sign, tier, color] of samples) {
      const style = importedStyle(known(shadeV), heat);
      expect(style).toEqual({
        color,
        weight: 2,
        fillColor: `url(#nnf-${sign}-${tier})`,
        fillOpacity: 1,
        className: 'nnf-hatch',
      });
    }
  });

  it('falls back to flat fills at 0.35 / 0.55 / 0.75 when patterns cannot be created', () => {
    expect(importedStyle(known(0.2), heat, { patterns: false })).toEqual({
      color: '#2E7D32', weight: 2, fillColor: '#2E7D32', fillOpacity: 0.35,
    });
    expect(importedStyle(known(0.5), heat, { patterns: false }).fillOpacity).toBe(0.55);
    expect(importedStyle(known(-2), heat, { patterns: false })).toMatchObject({
      color: '#C62828', fillColor: '#C62828', fillOpacity: 0.75,
    });
    expect(importedStyle(known(0.2), heat, { patterns: false }).className).toBeUndefined();
  });

  it('leaves zero, No data, ineligible and empty-range styles unchanged', () => {
    expect(importedStyle(known(0), heat)).toEqual({
      color: NO_DATA_STROKE, weight: 2, fillColor: 'transparent', fillOpacity: 0.05,
    });
    const noData = { color: NO_DATA_STROKE, weight: 2, fillColor: NO_DATA_FILL, fillOpacity: 0.75 };
    expect(importedStyle({ status: 'unknown', eligible: true }, heat)).toEqual(noData);
    expect(importedStyle({ status: 'noAcreage', eligible: true }, heat)).toEqual(noData);
    const outline = { color: NO_DATA_STROKE, weight: 2, fill: false, fillOpacity: 0 };
    expect(importedStyle({ eligible: false, status: 'ineligible', shadeV: 10 }, heat)).toEqual(outline);
    expect(importedStyle(known(10), { emptyRange: true, byLocation: new Map() })).toEqual(outline);
    expect(NO_DATA_FILL).toBe('#EEEDE9');
    expect(NO_DATA_STROKE).toBe('#9C9A94');
  });

  it('builds six patterns: gain "/", loss backslash, casing before the line', () => {
    const defs = createNnfPatternDefs();
    const patterns = [...defs.querySelectorAll('pattern')];
    expect(patterns.map((p) => p.getAttribute('id'))).toEqual([
      'nnf-gain-1', 'nnf-gain-2', 'nnf-gain-3', 'nnf-loss-1', 'nnf-loss-2', 'nnf-loss-3',
    ]);
    for (const pattern of patterns) {
      const [, sign, tierText] = pattern.id.split('-');
      const tier = Number(tierText);
      const spec = DRAW[tier];
      expect(pattern.getAttribute('patternUnits')).toBe('userSpaceOnUse');
      expect(pattern.getAttribute('width')).toBe(String(spec.spacing));
      expect(pattern.getAttribute('height')).toBe(String(spec.spacing));
      expect(pattern.getAttribute('patternTransform')).toBe(sign === 'gain' ? 'rotate(45)' : 'rotate(-45)');
      const children = [...pattern.children];
      expect(children[0].localName).toBe('rect');
      expect(children[0].getAttribute('fill')).toBe(sign === 'gain' ? '#2E7D32' : '#C62828');
      expect(children[0].getAttribute('fill-opacity')).toBe(String(spec.tint));
      const lines = children.filter((node) => node.localName === 'line');
      expect(lines).toHaveLength(4);
      for (let i = 0; i < lines.length; i += 2) {
        const casing = lines[i];
        const line = lines[i + 1];
        expect(children.indexOf(line)).toBe(children.indexOf(casing) + 1);
        expect(casing.getAttribute('stroke')).toBe('#FFFFFF');
        expect(casing.getAttribute('stroke-opacity')).toBe('0.85');
        expect(casing.getAttribute('stroke-width')).toBe(String(spec.casing));
        expect(line.getAttribute('stroke')).toBe(sign === 'gain' ? '#1B5E20' : '#B71C1C');
        expect(line.getAttribute('stroke-opacity')).toBe('1');
        expect(line.getAttribute('stroke-width')).toBe(String(spec.line));
        const x = i === 0 ? '0' : String(spec.spacing);
        expect(casing.getAttribute('x1')).toBe(x);
        expect(line.getAttribute('x1')).toBe(x);
        expect(line.getAttribute('x2')).toBe(x);
      }
    }
  });

  it('mounts the patterns before styling and stays free of Leaflet', () => {
    const indexSrc = read('src/features/map/index.js');
    const mountAt = indexSrc.indexOf('const patternsOk = imported ? mountNnfPatterns(canvas) : false;');
    const styleAt = indexSrc.indexOf('importedStyle(row, heat || {}, { patterns: patternsOk })');
    expect(mountAt).toBeGreaterThan(-1);
    expect(styleAt).toBeGreaterThan(mountAt);
    const layerSrc = read('src/features/map/imported-layer.js');
    expect(layerSrc).not.toMatch(/from\s+['"][^'"]*leaflet/);
    expect(layerSrc).not.toMatch(/\bL\.geoJSON\b/);
  });
});

describe('legend model and DOM', () => {
  it('labels seven swatches in imperial and metric and ignores the calc scale', () => {
    for (const unitSystem of ['imperial', 'metric']) {
      const heat = heatOf([10, 30, 90]);
      const model = importedLegendModel(heat, unitSystem);
      expect(model.scaleS).toBe(30);
      expect(model.tiers).toBe(true);
      expect(model.diverging).toBeUndefined();
      expect(model.loss).toBeUndefined();
      expect(model.gain).toBeUndefined();
      expect(model.caption).toBe(CAPTION);
      expect(model.items.map((item) => item.tier)).toEqual(TIER_ORDER);
      expect(model.items.map((item) => item.label)).toEqual(labelsFor(30, unitSystem));
      const unit = unitSystem === 'imperial' ? 'lb/ac' : 'kg/ha';
      expect(model.unit).toBe(`Net Nutrient Flow (N + P + K, elemental) per acre (${unit})`);
    }
    expect(labelsFor(30, 'imperial')).not.toEqual(labelsFor(30, 'metric'));
  });

  it('shows only the zero swatch when S is 0, and noneKnown when nothing is known', () => {
    const zeros = importedLegendModel(heatOf([0, 0]), 'metric');
    expect(zeros.scaleS).toBe(0);
    expect(zeros.items).toEqual([{ tier: 'zero', label: '0', outline: true }]);
    expect(zeros.caption).toBe(CAPTION);
    const none = importedLegendModel(heatOf([]), 'imperial');
    expect(none.caption).toBe(NONE);
    expect(none.items.map((item) => item.tier)).toEqual(['zero']);
  });

  it('draws the tier strip on this layer and leaves the other layers on their own legends', () => {
    const { root, update } = createHeatControls({ layer: 'imported', onLayer() {}, onRange() {}, onReset() {} });
    const range = { start: '2026-01-01', end: '2026-12-01', isDefault: true };
    update({ layer: 'imported', range, heat: heatOf([10, 30, 90]), unitSystem: 'imperial' });
    const legend = root.querySelector('[data-testid="map-heat-legend"]');
    expect(legend.querySelector('[data-testid="map-legend-diverging"]')).toBeNull();
    const strip = legend.querySelector('[data-testid="map-legend-tiers"]');
    expect(strip.className).toContain('farm-map-heat-tiers');
    const tiers = [...strip.querySelectorAll('[data-testid="map-legend-tier"]')];
    expect(tiers.map((node) => node.getAttribute('data-tier'))).toEqual(TIER_ORDER);
    expect(tiers.map((node) => node.querySelector('.farm-map-heat-tier-label').textContent)).toEqual(labelsFor(30, 'imperial'));
    expect(tiers.find((node) => node.getAttribute('data-tier') === 'zero').querySelector('i').className)
      .toContain('farm-map-heat-chip-outline');
    expect(tiers.find((node) => node.getAttribute('data-tier') === 'gain-1').querySelector('i').className)
      .toContain('nnf-legend-gain-1');
    expect(legend.querySelector('[data-testid="map-legend-nodata"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-caption"]').textContent).toBe(CAPTION);

    update({
      layer: 'heat', range, unitSystem: 'imperial',
      heat: { emptyRange: false, knownCount: 1, bins: [{ color: '#33691E', min: 1, max: 2 }] },
    });
    expect(legend.querySelector('[data-testid="map-legend-tiers"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-item"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-diverging"]')).toBeNull();

    update({
      layer: 'bale_fed', range,
      heat: { emptyRange: false },
    });
    expect(legend.querySelector('[data-testid="map-legend-tiers"]')).toBeNull();
    expect(legend.querySelectorAll('[data-testid="map-legend-item"]')).toHaveLength(2);
  });
});

describe('legend CSS wrap and connector pins', () => {
  const css = read('src/styles/main.css');

  it('wraps the shared legend and keeps hatch clicks on the whole tile', () => {
    const legend = cssRule(css, '.farm-map-heat-legend');
    expect(legend).toMatch(/flex-wrap:\s*wrap/);
    expect(legend).not.toMatch(/nowrap/);
    expect(legend).toMatch(/overflow-x:\s*visible/);
    expect(legend).toMatch(/white-space:\s*normal/);
    expect(legend).toMatch(/row-gap:\s*4px/);
    expect(legend).toMatch(/max-width:\s*100%/);
    expect(legend).toMatch(/min-width:\s*0/);
    const caption = cssRule(css, '.farm-map-heat-caption');
    expect(caption).toMatch(/flex:\s*1\s+1\s+260px/);
    expect(caption).toMatch(/min-width:\s*0/);
    expect(caption).toMatch(/white-space:\s*normal/);
    expect(caption).toMatch(/overflow-wrap:\s*break-word/);
    expect(caption).not.toMatch(/anywhere/);
    const unit = cssRule(css, '.farm-map-heat-unit');
    expect(unit).toMatch(/white-space:\s*normal/);
    expect(unit).toMatch(/min-width:\s*0/);
    const tiers = cssRule(css, '.farm-map-heat-tiers');
    expect(tiers).toMatch(/display:\s*inline-flex/);
    expect(tiers).toMatch(/flex-wrap:\s*wrap/);
    expect(tiers).not.toMatch(/nowrap/);
    expect(cssRule(css, '.farm-map-heat-tier')).toMatch(/flex-direction:\s*column/);
    expect(cssRule(css, '.farm-map-heat-tier-chip')).toMatch(/width:\s*22px/);
    expect(cssRule(css, '.farm-map-heat-tier-chip')).toMatch(/height:\s*14px/);
    expect(cssRule(css, '.nnf-hatch')).toMatch(/pointer-events:\s*all/);
    expect(cssRule(css, '.nnf-legend-gain-1')).toMatch(/-45deg/);
    expect(cssRule(css, '.nnf-legend-loss-1')).toMatch(/repeating-linear-gradient\(45deg/);
    expect(cssRule(css, '.nnf-legend-loss-1')).not.toMatch(/-45deg/);
    expect(cssRule(css, '.nnf-legend-gain-1')).toMatch(/rgba\(255,\s*255,\s*255,\s*0\.85\)/);
    expect(cssRule(css, '.nnf-legend-loss-3')).toMatch(/rgba\(255,\s*255,\s*255,\s*0\.85\)/);
    const phone = css.match(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-heat \{([^}]+)\}/);
    expect(phone[1]).toMatch(/overflow-x:\s*auto/);
    expect(phone[1]).toMatch(/flex-wrap:\s*nowrap/);
    expect(css).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-heat-legend \{[^}]*min-width:\s*0/);
    expect(cssRule(css, '.farm-map-heat-swatch')).toMatch(/flex:\s*0\s+0\s+auto/);
  });

  it('leaves the connector description and tool version alone', () => {
    const config = read('src/features/connector/server/config.js');
    expect(config).toMatch(/export const TOOL_VERSION = '8'/);
    const named = read('src/features/connector/server/named-reads.js');
    expect(named).toContain('Nutrient Flow net balance');
    expect(named).not.toContain('Net Nutrient Flow');
  });
});
