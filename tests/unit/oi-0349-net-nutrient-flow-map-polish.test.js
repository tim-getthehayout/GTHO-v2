/**
 * @file Net Nutrient Flow map polish: the rename and the legend wrap.
 * Shading, the diverging legend and the dead-code scan live in
 * oi-0351-net-nutrient-flow-shading.test.js.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMainCssSource } from '../helpers/main-css-source.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import '../../src/calcs/imported-fertility.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { robustScaleS } from '../../src/features/map/imported-layer.js';
import { importedPhrase, importedBreakdownLines } from '../../src/features/map/imported-format.js';
import { createHeatControls } from '../../src/features/map/heat-controls.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const CAPTION = 'Net nutrient balance: bought stored feed, fertilizer, own hay and spread manure moved in, minus hay harvested from the field. Green = net gain, red = net loss; darker = larger net.';
const NONE = 'No paddock has Net Nutrient Flow data in this range.';

beforeAll(() => setLocale('en', enLocale));
afterEach(() => setLocale('en', enLocale));

function heatOf(values) {
  const byLocation = new Map();
  values.forEach((shadeV, i) => {
    byLocation.set('L' + i, { status: 'known', eligible: true, shadeV });
  });
  return { byLocation, knownCount: values.length, emptyRange: false, scaleS: 999 };
}

function cssRule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp('(?:^|\\n)' + escaped + '\\s*\\{([^}]*)\\}'));
  if (!match) throw new Error('missing CSS rule ' + selector);
  return match[1];
}

describe('rename stays on the listed strings', () => {
  it('keeps the Net Nutrient Flow name and the signed legend keys', () => {
    expect(enLocale.map.heat.imported).toBe('Net Nutrient Flow');
    expect(enLocale.map.heat.importedShort).toBe('Net Nutrient Flow');
    expect(enLocale.map.imported.legendUnit).toBe('Net Nutrient Flow (N + P + K, elemental) per acre ({unit})');
    expect(enLocale.map.imported.noneKnown).toBe(NONE);
    expect(enLocale.map.imported.popupNoData).toBe('Net Nutrient Flow: No data');
    expect(enLocale.map.imported.heading).toBe('Net Nutrient Flow:');
    expect(enLocale.map.imported.caption).toBe(CAPTION);
    expect(enLocale.map.imported.legendNetLoss).toBe('\u2212{v}');
    expect(enLocale.map.imported.legendNetGain).toBe('+{v}');
    expect(enLocale.map.imported.legendZero).toBe('0');
    expect(enLocale.map.imported.legendClamped).toBe('Paddocks beyond \u00b1{v} use the end colour.');
    expect(enLocale.map.imported.legendTierLossHigh).toBeUndefined();
    expect(enLocale.map.imported.legendTierGainHigh).toBeUndefined();
    expect(getCalcByName('MAP-4').title).toBe('Net Nutrient Flow by Paddock');
    expect(getCalcByName('MAP-4').name).toBe('MAP-4');
  });

  it('English fallbacks match when the locale has no strings', () => {
    setLocale('xx', {});
    expect(importedPhrase('map.imported.popupNoData')).toBe('Net Nutrient Flow: No data');
    expect(importedPhrase('map.imported.heading')).toBe('Net Nutrient Flow:');
    expect(importedPhrase('map.imported.caption')).toBe(CAPTION);
    expect(importedPhrase('map.imported.legendNetLoss', { v: '3' })).toBe('\u22123');
    expect(importedPhrase('map.imported.legendClamped', { v: '40' })).toBe('Paddocks beyond \u00b140 use the end colour.');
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

describe('robust scale', () => {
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
});

describe('legend CSS wrap and connector pins', () => {
  const css = readMainCssSource();

  it('wraps the shared legend and the caption', () => {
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
    expect(css).not.toMatch(/\.nnf-/);
    expect(css).not.toMatch(/\.farm-map-heat-tier/);
    const phone = css.match(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-heat \{([^}]+)\}/);
    expect(phone[1]).toMatch(/overflow-x:\s*auto/);
    expect(phone[1]).toMatch(/flex-wrap:\s*nowrap/);
    expect(css).toMatch(/\.app-content:has\(\.loc-mgmt-map\) \.farm-map-heat-legend \{[^}]*flex:\s*0\s+0\s+auto/);
    expect(cssRule(css, '.farm-map-heat-swatch')).toMatch(/flex:\s*0\s+0\s+auto/);
  });

  it('leaves the connector description and tool version alone', () => {
    const config = read('src/features/connector/server/config.js');
    expect(config).toMatch(/export const TOOL_VERSION = '16'/);
    const named = read('src/features/connector/server/named-reads.js');
    expect(named).toContain('Nutrient Flow net balance');
    expect(named).not.toContain('Net Nutrient Flow');
  });
});
