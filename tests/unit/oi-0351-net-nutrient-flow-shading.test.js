/**
 * @file Straight green/red fill shading for Net Nutrient Flow.
 * Synthetic heats only. The rename and the wrap rules stay pinned in
 * oi-0349-net-nutrient-flow-map-polish.test.js.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMainCssSource } from '../helpers/main-css-source.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import '../../src/calcs/imported-fertility.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { formatPerArea } from '../../src/utils/units-core.js';
import { robustScaleS, importedStyle, importedLegendModel } from '../../src/features/map/imported-layer.js';
import { createHeatControls } from '../../src/features/map/heat-controls.js';
import { NO_DATA_FILL, NO_DATA_STROKE } from '../../src/calcs/map-heat.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const CAPTION = 'Net nutrient balance: bought stored feed, fertilizer, own hay and spread manure moved in, minus hay harvested from the field. Green = net gain, red = net loss; darker = larger net.';
const NONE = 'No paddock has Net Nutrient Flow data in this range.';
const NORMALS = [5, 12, 25, 40, -8, -30];
const FIXTURE = {
  5: { fillColor: '#B5D9B6', color: '#1B5E20' },
  12: { fillColor: '#9AC79C', color: '#1B5E20' },
  25: { fillColor: '#68A46B', color: '#1B5E20' },
  40: { fillColor: '#2E7D32', color: '#1B5E20' },
  288.3: { fillColor: '#2E7D32', color: '#1B5E20' },
  '-8': { fillColor: '#F4ACB0', color: '#B71C1C' },
  '-30': { fillColor: '#D45153', color: '#B71C1C' },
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

function cssRule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp('(?:^|\\n)' + escaped + '\\s*\\{([^}]*)\\}'));
  if (!match) throw new Error('missing CSS rule ' + selector);
  return match[1];
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

describe('robust scale', () => {
  it('keeps the second-largest pins', () => {
    expect(robustScaleS(heatOf([]))).toBe(0);
    expect(robustScaleS(heatOf([7]))).toBe(7);
    expect(robustScaleS(heatOf([5, 10, 20, 40, 288.3]))).toBe(40);
    expect(robustScaleS(heatOf([1, 1, 1, 1, 1, 1, 1, 1, 1, 100]))).toBe(1);
    expect(robustScaleS(heatOf([0, 0, 5]))).toBe(5);
    expect(robustScaleS(heatOf([0, 0, 0]))).toBe(0);
  });
});

describe('straight fill ramp', () => {
  const heat = heatOf([...NORMALS, 288.3]);

  it('returns the fixture colours at opacity 0.75 with the sign border', () => {
    expect(robustScaleS(heat)).toBe(40);
    for (const shadeV of [5, 12, 25, 40, 288.3, -8, -30]) {
      const pin = FIXTURE[shadeV] || FIXTURE[String(shadeV)];
      expect(importedStyle(known(shadeV), heat)).toEqual({
        color: pin.color,
        weight: 2,
        fillColor: pin.fillColor,
        fillOpacity: 0.75,
      });
    }
  });

  it('stays near the light end just above zero, and clamps past S to the full end', () => {
    const wide = heatOf([1e-4, -1e-4, 20, 40]);
    expect(importedStyle(known(1e-4), wide).fillColor).toBe('#C8E6C9');
    expect(importedStyle(known(-1e-4), wide).fillColor).toBe('#FFCDD2');
    expect(importedStyle(known(1e-4), wide).fillOpacity).toBe(0.75);
    expect(importedStyle(known(-1e-4), wide).fillOpacity).toBe(0.75);
    expect(importedStyle(known(1000), heat)).toEqual({
      color: '#1B5E20', weight: 2, fillColor: '#2E7D32', fillOpacity: 0.75,
    });
    expect(importedStyle(known(-500), heatOf([...NORMALS, -500]))).toEqual({
      color: '#B71C1C', weight: 2, fillColor: '#C62828', fillOpacity: 0.75,
    });
  });

  it('keeps the normal paddocks identical when only the outlier changes', () => {
    const styles = (extra) => {
      const rows = heatOf([...NORMALS, extra]);
      return NORMALS.map((shadeV) => importedStyle(known(shadeV), rows));
    };
    const at288 = styles(288.3);
    expect(at288).toEqual(styles(40));
    expect(at288).toEqual(styles(1000));
    expect(new Set(at288.map((style) => style.fillColor)).size).toBe(NORMALS.length);
    expect(robustScaleS(heatOf([...NORMALS, 288.3]))).toBe(40);
    expect(robustScaleS(heatOf([...NORMALS, 1000]))).toBe(40);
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
    expect(importedStyle(known(5), heatOf([0, 0]))).toEqual({
      color: NO_DATA_STROKE, weight: 2, fillColor: 'transparent', fillOpacity: 0.05,
    });
  });
});

describe('legend model', () => {
  it('labels −S / 0 / +S from the robust scale in imperial and metric', () => {
    for (const unitSystem of ['imperial', 'metric']) {
      const model = importedLegendModel(heatOf([10, 30, 90]), unitSystem);
      const v = formatPerArea(30, 'npk', { unitSystem, unitInHeader: true });
      expect(model.diverging).toBe(true);
      expect(model.tiers).toBeUndefined();
      expect(model.items).toEqual([]);
      expect(model.high).toBe('');
      expect(model.low).toBe('');
      expect(model.scaleS).toBe(30);
      expect(model.loss).toBe('\u2212' + v);
      expect(model.gain).toBe('+' + v);
      expect(model.zero).toBe('0');
      expect(model.clamped).toBe(true);
      expect(model.clampNote).toBe('Paddocks beyond \u00b1' + v + ' use the end colour.');
      expect(model.caption).toBe(CAPTION);
      const unit = unitSystem === 'imperial' ? 'lb/ac' : 'kg/ha';
      expect(model.unit).toBe(`Net Nutrient Flow (N + P + K, elemental) per acre (${unit})`);
    }
    const imperial = formatPerArea(30, 'npk', { unitSystem: 'imperial', unitInHeader: true });
    const metric = formatPerArea(30, 'npk', { unitSystem: 'metric', unitInHeader: true });
    expect(imperial).not.toBe(metric);
  });

  it('omits the clamping note when nothing is beyond S, and reads 0 when S is 0', () => {
    const alone = importedLegendModel(heatOf([...NORMALS]), 'imperial');
    expect(alone.scaleS).toBe(30);
    expect(alone.clamped).toBe(true);
    const inside = importedLegendModel(heatOf([...NORMALS, 40]), 'imperial');
    expect(inside.scaleS).toBe(40);
    expect(inside.clamped).toBe(false);
    expect(inside.clampNote).toBe('');
    const tied = importedLegendModel(heatOf([10, 30, 30]), 'metric');
    expect(tied.clamped).toBe(false);
    expect(tied.clampNote).toBe('');
    const zeros = importedLegendModel(heatOf([0, 0]), 'metric');
    expect(zeros.scaleS).toBe(0);
    expect(zeros.loss).toBe('0');
    expect(zeros.gain).toBe('0');
    expect(zeros.zero).toBe('0');
    expect(zeros.clamped).toBe(false);
    expect(zeros.clampNote).toBe('');
    expect(zeros.caption).toBe(CAPTION);
    expect(zeros.tiers).toBeUndefined();
    const none = importedLegendModel(heatOf([]), 'imperial');
    expect(none.caption).toBe(NONE);
    expect(none.loss).toBe('0');
    expect(none.gain).toBe('0');
    expect(importedLegendModel({ emptyRange: true })).toEqual({ items: [], caption: '' });
  });
});

describe('legend DOM', () => {
  const range = { start: '2026-01-01', end: '2026-12-01', isDefault: true };

  it('draws the diverging bar, zero chip and clamping note only with an outlier', () => {
    const { root, update } = createHeatControls({ layer: 'imported', onLayer() {}, onRange() {}, onReset() {} });
    update({ layer: 'imported', range, heat: heatOf([...NORMALS, 288.3]), unitSystem: 'imperial' });
    const legend = root.querySelector('[data-testid="map-heat-legend"]');
    expect(legend.querySelector('[data-testid="map-legend-diverging"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-bar"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-tiers"]')).toBeNull();
    const zero = legend.querySelector('[data-testid="map-legend-zero"]');
    expect(zero.textContent).toBe('0');
    const chip = zero.querySelector('[data-testid="map-legend-zero-chip"]');
    expect(chip.textContent).toBe('');
    expect(chip.querySelector('i').className).toBe('farm-map-heat-chip farm-map-heat-chip-outline');
    const note = legend.querySelector('[data-testid="map-legend-clamp-note"]');
    expect(note.className).toContain('farm-map-heat-clamp-note');
    expect(note.textContent).toMatch(/^Paddocks beyond \u00b1/);
    expect(legend.querySelector('[data-testid="map-legend-caption"]').textContent).toBe(CAPTION);
    expect(legend.querySelector('[data-testid="map-legend-nodata"]')).not.toBeNull();
    expect(legend.firstElementChild.className).toContain('farm-map-heat-unit');

    update({ layer: 'imported', range, heat: heatOf([...NORMALS, 40]), unitSystem: 'metric' });
    expect(legend.querySelector('[data-testid="map-legend-diverging"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-zero-chip"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-clamp-note"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-loss"]').textContent.startsWith('\u2212')).toBe(true);
    expect(legend.querySelector('[data-testid="map-legend-gain"]').textContent.startsWith('+')).toBe(true);
  });

  it('leaves the other layers on their own legends', () => {
    const { root, update } = createHeatControls({ layer: 'heat', onLayer() {}, onRange() {}, onReset() {} });
    update({
      layer: 'heat', range, unitSystem: 'imperial',
      heat: { emptyRange: false, knownCount: 1, bins: [{ color: '#33691E', min: 1, max: 2 }] },
    });
    const legend = root.querySelector('[data-testid="map-heat-legend"]');
    expect(legend.querySelector('[data-testid="map-legend-diverging"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-zero-chip"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-clamp-note"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-tiers"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-item"]')).not.toBeNull();

    update({ layer: 'bale_fed', range, heat: { emptyRange: false } });
    expect(legend.querySelector('[data-testid="map-legend-diverging"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-tiers"]')).toBeNull();
    expect(legend.querySelectorAll('[data-testid="map-legend-item"]')).toHaveLength(2);
  });
});

describe('legend CSS', () => {
  const css = readMainCssSource();

  it('paints the bar with the ramp colours and keeps the wrap rules', () => {
    const bar = cssRule(css, '.farm-map-heat-diverging-bar');
    expect(bar).toMatch(/linear-gradient\(to right, #C62828, #FFCDD2, #F5F5F5, #C8E6C9, #2E7D32\)/);
    expect(bar).toMatch(/border:\s*1px solid rgba\(0,\s*0,\s*0,\s*0\.25\)/);
    expect(bar).not.toMatch(/transparent/);
    const grid = cssRule(css, '.farm-map-heat-diverging');
    expect(grid).toMatch(/"loss bar gain"\s+"zero zero zero"/);
    const zero = cssRule(css, '.farm-map-heat-diverging-zero');
    expect(zero).toMatch(/grid-area:\s*zero/);
    expect(zero).toMatch(/text-align:\s*center/);
    expect(zero).toMatch(/display:\s*inline-flex/);
    expect(zero).toMatch(/align-items:\s*center/);
    expect(zero).toMatch(/justify-content:\s*center/);
    expect(zero).toMatch(/gap:\s*4px/);
    const note = cssRule(css, '.farm-map-heat-clamp-note');
    expect(note).toMatch(/flex:\s*0\s+1\s+auto/);
    expect(note).toMatch(/min-width:\s*0/);
    expect(note).toMatch(/white-space:\s*normal/);
    expect(note).toMatch(/overflow-wrap:\s*break-word/);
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
    const unit = cssRule(css, '.farm-map-heat-unit');
    expect(unit).toMatch(/white-space:\s*normal/);
    expect(unit).toMatch(/min-width:\s*0/);
    expect(css).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-heat-legend \{[^}]*flex:\s*0\s+0\s+auto/);
    expect(css).not.toMatch(/\.nnf-/);
    expect(css).not.toMatch(/\.farm-map-heat-tier/);
  });
});

describe('dead code', () => {
  it('leaves no hatch, tier or shading-pattern code for this layer', () => {
    const feature = /nnf|Nnf|NNF|tierStrip|legendTier|netTier|map-legend-tiers/;
    const hits = [];
    for (const path of walk(join(root, 'src'))) {
      const rel = relative(root, path);
      readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
        if (feature.test(line)) hits.push(rel + ':' + (i + 1));
      });
    }
    expect(hits).toEqual([]);
    for (const rel of [
      'src/features/map/imported-layer.js',
      'src/features/map/heat-controls.js',
      'src/features/map/index.js',
      'src/features/map/imported-format.js',
    ]) {
      expect(read(rel)).not.toMatch(/hatch|pattern/);
    }
    expect(readMainCssSource()).not.toMatch(/\.nnf-|farm-map-heat-tier/);
    expect(read('src/ui/header.js')).toMatch(/pattern/);
    const layer = read('src/features/map/imported-layer.js');
    const styleFn = layer.slice(layer.indexOf('export function importedStyle'), layer.indexOf('/** Oxide-only hover'));
    expect(styleFn).not.toMatch(/shadeT|heat\.scaleS|row\.scaleS/);
    expect(read('src/features/map/index.js')).toMatch(/importedStyle\(row, heat \|\| \{\}\)/);
    expect(read('src/features/map/index.js')).not.toMatch(/mountNnfPatterns|createNnfPatternDefs/);
  });
});

describe('rename and connector pins', () => {
  it('keeps the Net Nutrient Flow name and the connector text', () => {
    expect(enLocale.map.heat.imported).toBe('Net Nutrient Flow');
    expect(enLocale.map.heat.importedShort).toBe('Net Nutrient Flow');
    expect(enLocale.map.imported.legendUnit).toBe('Net Nutrient Flow (N + P + K, elemental) per acre ({unit})');
    expect(enLocale.map.imported.noneKnown).toBe(NONE);
    expect(enLocale.map.imported.popupNoData).toBe('Net Nutrient Flow: No data');
    expect(enLocale.map.imported.heading).toBe('Net Nutrient Flow:');
    expect(getCalcByName('MAP-4').title).toBe('Net Nutrient Flow by Paddock');
    expect(getCalcByName('MAP-4').description.startsWith('Net Nutrient Flow net balance')).toBe(true);
    expect(read('src/features/connector/server/config.js')).toMatch(/export const TOOL_VERSION = '16'/);
    const named = read('src/features/connector/server/named-reads.js');
    expect(named).toContain('Nutrient Flow net balance');
    expect(named).not.toContain('Net Nutrient Flow');
  });
});
