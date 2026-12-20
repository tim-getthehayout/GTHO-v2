/**
 * @file OI-0306 (brief session_briefs/OI-0306_IMPORTED_FERTILITY_MAP_2026-12-10.md §5, §6): the map
 * Imported fertility view on the screen. Picker (fifth view, after Bale-grazed), the tan quintile fill,
 * grey No data, outline for ineligible, the legend and the popup. Fake Leaflet + a seeded store, as
 * the #533 map tests do. Bale-grazed (MAP-2) and the #526 views are not changed.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/map-heat.js';
import '../../src/calcs/bale-grazed.js';
import '../../src/calcs/imported-fertility.js';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as GwEntity from '../../src/entities/event-group-window.js';
import * as GroupEntity from '../../src/entities/group.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { setMapIntent } from '../../src/features/map/intent.js';
import { renderFarmMapScreen, unmountFarmMap } from '../../src/features/map/index.js';
import { getMapLayer, setMapLayer, clearMapHeatPrefs, LAYER_KEY } from '../../src/features/map/heat-state.js';
import { BALE_FED_FILL } from '../../src/features/map/bale-fed-layer.js';
import { NO_DATA_FILL } from '../../src/calcs/map-heat.js';

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-0000000306aa';
const FARM = '00000000-0000-4000-8000-0000000306bb';
const GROUP = '00000000-0000-4000-8000-0000000306cc';
const iso = (offset) => {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
const id = (kind, i) => '00000000-0000-4000-8000-0000000306' + kind + String(i).padStart(2, '0');
const square = (i) => ({
  type: 'Polygon',
  coordinates: [[[-80 + i * 0.01, 35], [-80 + i * 0.01 + 0.005, 35], [-80 + i * 0.01 + 0.005, 35.005], [-80 + i * 0.01, 35.005], [-80 + i * 0.01, 35]]],
});

/** Bale pads 0–5 flagged for i + 1 days; 6 crop with a flagged window; 7 pasture, never grazed; 8 no acreage, flagged. */
function seed() {
  _reset();
  _resetMetricsMemo();
  clearMapHeatPrefs();
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  add('groups', GroupEntity.create({ id: GROUP, operationId: OP, farmId: FARM, name: 'Herd' }), GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  const mk = (i, name, over = {}) => add('locations', LocationEntity.create({
    id: id('c', i), operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4, geojson: square(i), ...over,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  const graze = (i, days) => {
    const open = iso(-40);
    const close = iso(-40 + days);
    add('events', EventEntity.create({ id: id('e', i), operationId: OP, farmId: FARM, dateIn: open, dateOut: close }),
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', PwEntity.create({
      id: id('p', i), operationId: OP, eventId: id('e', i), locationId: id('c', i), dateOpened: open, dateClosed: close, areaPct: 100, noPasture: true,
    }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
    add('eventGroupWindows', GwEntity.create({
      id: id('g', i), operationId: OP, eventId: id('e', i), groupId: GROUP, dateJoined: open, dateLeft: close, headCount: 10, avgWeightKg: 450,
    }), GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows');
  };
  for (let i = 0; i < 6; i++) { mk(i, 'Pad ' + i); graze(i, i + 1); }
  mk(6, 'Crop field', { landUse: 'crop' }); graze(6, 3);
  mk(7, 'Idle pad');
  mk(8, 'No acre pad', { areaHectares: null }); graze(8, 3);
}

let drawn;
function installLeaflet() {
  drawn = [];
  const group = () => ({ addTo() { return this; }, clearLayers() { drawn.length = 0; }, getBounds: () => ({ pad: () => ({}) }) });
  window.L = {
    map: () => ({ setView() { return this; }, fitBounds() {}, on() {}, remove() {}, invalidateSize() {} }),
    tileLayer: () => ({ addTo() {} }),
    featureGroup: group,
    geoJSON: (geojson, opts) => {
      const layer = { geojson, style: opts.style, popup: null, bindPopup(p) { this.popup = p; }, addTo() { drawn.push(layer); return layer; } };
      return layer;
    },
    divIcon: (o) => o,
    marker: () => { const m = { addTo() { return m; }, bindPopup() {}, remove() {} }; return m; },
    circleMarker: () => ({ addTo() {} }),
    polyline: () => ({ addTo() { return this; }, remove() {} }),
    polygon: () => ({ addTo() { return this; }, remove() {} }),
  };
}
async function mount() {
  const c = document.createElement('div');
  document.body.appendChild(c);
  await renderFarmMapScreen(c);
  return c;
}
const click = (c, testid) => c.querySelector('[data-testid="' + testid + '"]').click();
const resolve = (popup) => (typeof popup === 'function' ? popup() : popup);
const text = (popup) => { const v = resolve(popup); return typeof v === 'string' ? v : (v?.textContent || ''); };
const byName = (name) => drawn.find(l => text(l.popup).includes(name));

beforeEach(() => {
  seed();
  installLeaflet();
  setMapIntent({ mode: 'view' });
  vi.stubGlobal('requestAnimationFrame', (cb) => { cb(); return 1; });
});
afterEach(() => {
  unmountFarmMap();
  delete window.L;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  clearMapHeatPrefs();
});

describe('OI-0306 picker', () => {
  it('Net Nutrient Flow (was Imported fertility) is the fifth view, after Bale-grazed; long and short labels; remembered per device', async () => {
    const c = await mount();
    const buttons = [...c.querySelectorAll('button[data-testid^="map-layer-"]')].map(b => b.dataset.testid);
    expect(buttons).toEqual(['map-layer-normal', 'map-layer-heat', 'map-layer-bale', 'map-layer-bale_fed', 'map-layer-imported']);
    const b = c.querySelector('[data-testid="map-layer-imported"]');
    expect(b.querySelector('.farm-map-heat-btn-long').textContent).toBe('Net Nutrient Flow');
    expect(b.querySelector('.farm-map-heat-btn-short').textContent).toBe('Net Nutrient Flow');
    expect(b.getAttribute('aria-label')).toBe('Net Nutrient Flow');
    click(c, 'map-layer-imported');
    expect(localStorage.getItem(LAYER_KEY)).toBe('imported');
    expect(getMapLayer()).toBe('imported');
    expect(c.querySelector('[data-testid="map-range"]').hidden).toBe(false);
  });
});

describe('OI-0306 paint', () => {
  it('green Net fill for known paddocks, nearly transparent for a known 0, grey for no acreage, outline for crop', async () => {
    setMapLayer('imported');
    await mount();
    const fill = (name) => byName(name).style.fillColor;
    expect(fill('Pad 5')).toMatch(/^#[0-9A-F]{6}$/);
    expect(byName('Pad 5').style.fillOpacity).toBe(0.75);
    expect(byName('Pad 5').style.color).toBe('#1B5E20');
    expect(byName('Pad 5').style.weight).toBe(2);
    expect(byName('Pad 5').style.className).toBeUndefined();
    expect(parseInt(fill('Pad 5').slice(1, 3), 16)).toBeLessThan(parseInt(fill('Pad 1').slice(1, 3), 16));
    expect(byName('Idle pad').style.fillOpacity).toBe(0.05);
    expect(byName('Idle pad').style.fillColor).toBe('transparent');
    expect(fill('No acre pad')).toBe(NO_DATA_FILL);
    expect(byName('Crop field').style).toMatchObject({ fill: false });
  });

  it('Bale-grazed still paints its flat purple (MAP-2 unchanged)', async () => {
    setMapLayer('bale_fed');
    await mount();
    expect(byName('Pad 5').style.fillColor).toBe(BALE_FED_FILL);
  });
});

describe('OI-0306 legend and popup', () => {
  it('unit line, diverging bar, signed ends, 0, No data and the caption', async () => {
    const c = await mount();
    click(c, 'map-layer-imported');
    const legend = c.querySelector('[data-testid="map-heat-legend"]');
    expect(legend.hidden).toBe(false);
    expect(legend.querySelector('.farm-map-heat-unit').textContent).toBe('Net Nutrient Flow (N + P + K, elemental) per acre (lb/ac)');
    expect(legend.querySelector('[data-testid="map-legend-high"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-low"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-diverging"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-bar"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-zero-chip"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-tiers"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-nodata"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-caption"]').textContent)
      .toBe('Net nutrient balance: bought stored feed, fertilizer, own hay and spread manure moved in, minus hay harvested from the field. Green = net gain, red = net loss; darker = larger net.');
  });

  it('popup: name, acres, imported value with its hover, stored %, bale days, leftover; crop says not eligible', async () => {
    setMapLayer('imported');
    await mount();
    const node = resolve(byName('Pad 5').popup);
    const t = node.textContent;
    expect(t).toContain('Pad 5');
    expect(t).toContain('Net Nutrient Flow:');
    expect(t).toMatch(/Livestock- N [\d.,]+ · P [\d.,]+ · K [\d.,]+ lb\/ac/);
    expect(t).toContain('Stored feed: 100% of intake');
    expect(t).toContain('Bale-grazed: 6 days');
    expect(t).not.toMatch(/Leftover hay NPK|not in the shading/);
    const livestock = [...node.querySelectorAll('div')].find(d => d.textContent.startsWith('Livestock-'));
    expect(livestock.title).toMatch(/P₂O₅/);
    expect(livestock.title).not.toMatch(/N [\d.,]+ \/ P/);
    expect(text(byName('Crop field').popup)).toContain('Not a pasture or mixed-use paddock');
    expect(text(byName('No acre pad').popup)).toMatch(/Net- N \+[\d.,]+ · P \+[\d.,]+ · K \+[\d.,]+ lb · No acreage/);
  });
});
