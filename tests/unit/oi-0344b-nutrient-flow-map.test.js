/**
 * Nutrient Flow popup, diverging shading, legend and crop eligibility.
 * Screen cases use the fake Leaflet and seeded store the map heat tests use.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as pathResolve } from 'node:path';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/map-heat.js';
import '../../src/calcs/bale-grazed.js';
import '../../src/calcs/imported-fertility.js';
import { _reset, add } from '../../src/data/store.js';
import { setLocale, t } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as GwEntity from '../../src/entities/event-group-window.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as FeedTypeEntity from '../../src/entities/feed-type.js';
import * as HarvestEventEntity from '../../src/entities/harvest-event.js';
import * as HarvestFieldEntity from '../../src/entities/harvest-event-field.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { setMapIntent } from '../../src/features/map/intent.js';
import { renderFarmMapScreen, unmountFarmMap } from '../../src/features/map/index.js';
import { setMapLayer, setCustomMapRange, clearMapHeatPrefs } from '../../src/features/map/heat-state.js';
import { IMPORTED_BIN_COLORS } from '../../src/calcs/imported-fertility.js';
import { NO_DATA_FILL } from '../../src/calcs/map-heat.js';
import { importedBreakdownLines, importedConnectorLines } from '../../src/features/map/imported-format.js';
import { importedStyle, importedPopupLines, importedLegendModel } from '../../src/features/map/imported-layer.js';
import { fertilizerHover } from '../../src/calcs/fertilizer-equivalents.js';
import { netScaleS } from '../../src/calcs/nutrient-flow.js';

beforeAll(() => setLocale('en', enLocale));

const CAPTION = 'Net nutrient balance: bought stored feed, fertilizer, own hay and spread manure moved in, minus hay harvested from the field. Green = net gain, red = net loss; darker = larger net.';

function row(over = {}) {
  return {
    eligible: true, unknown: false, hasArea: true, areaHectares: 4, partial: false,
    livestockBoughtNKg: 0, livestockBoughtPKg: 0, livestockBoughtKKg: 0,
    residualBoughtNKg: 0, residualBoughtPKg: 0, residualBoughtKKg: 0, residualDash: false,
    fertilizerNKg: 0, fertilizerPKg: 0, fertilizerKKg: 0, fertilizerPartial: false,
    transferredInNKg: 0, transferredInPKg: 0, transferredInKKg: 0, transferredInPartial: false,
    transferredOutNKg: 0, transferredOutPKg: 0, transferredOutKKg: 0, transferredOutPartial: false,
    netNKg: 0, netPKg: 0, netKKg: 0, netPartial: false,
    totalNKg: 0, totalPKg: 0, totalKKg: 0,
    storedPctOfDmi: 0, baleDays: 0, feedCheckNeeded: false,
    ...over,
  };
}

describe('B12 popup text', () => {
  it('shows the five components and a signed Net, and hides a zero component', () => {
    const lines = importedBreakdownLines(row({
      livestockBoughtNKg: 1, livestockBoughtPKg: 0.2, livestockBoughtKKg: 0.4,
      residualBoughtNKg: 0.5, residualBoughtPKg: 0.1, residualBoughtKKg: 0.2,
      fertilizerNKg: 3, fertilizerPKg: 1, fertilizerKKg: 2,
      transferredInNKg: 0.4, transferredInPKg: 0.1, transferredInKKg: 0.2,
      transferredOutNKg: 8, transferredOutPKg: 1, transferredOutKKg: 4,
      netNKg: -3, netPKg: 0.4, netKKg: -1,
    }), 'imperial');
    const texts = lines.map(l => l.text);
    expect(texts[0]).toBe('Net Nutrient Flow:');
    expect(texts[1]).toMatch(/^Livestock- N /);
    expect(texts[2]).toMatch(/^Residual Feed \(Est\.\)- N /);
    expect(texts[3]).toMatch(/^Fertilizer- N /);
    expect(texts[4]).toMatch(/^Transferred in- N /);
    expect(texts[5]).toMatch(/^Transferred out- N /);
    expect(texts[6]).toMatch(/^Net- N \u2212/);
    expect(texts[6]).toMatch(/P \+/);
    expect(texts.join('\n')).not.toMatch(/^Total-/m);
  });

  it('always shows Net, with +0.0 when the balance rounds to zero, and hides zero lines', () => {
    const texts = importedBreakdownLines(row(), 'imperial').map(l => l.text);
    expect(texts.some(line => line.startsWith('Livestock-'))).toBe(false);
    expect(texts.some(line => line.startsWith('Residual'))).toBe(false);
    expect(texts.some(line => line.startsWith('Fertilizer-'))).toBe(false);
    expect(texts.some(line => line.startsWith('Transferred'))).toBe(false);
    const net = texts.find(line => line.startsWith('Net-'));
    expect(net).toBe('Net- N +0.0 · P +0.0 · K +0.0 lb/ac');
  });

  it('marks partial lines, keeps the dash, and suffixes Net when there is no acreage', () => {
    const partial = importedBreakdownLines(row({
      transferredOutNKg: 0, transferredOutPKg: 0, transferredOutKKg: 0, transferredOutPartial: true,
      netPartial: true, hasArea: false,
    }), 'imperial').map(l => l.text);
    expect(partial.find(line => line.startsWith('Transferred out-'))).toMatch(/\(partial\)$/);
    expect(partial.find(line => line.startsWith('Net-'))).toMatch(/\(partial\).+No acreage$/);

    const dash = importedBreakdownLines(row({ residualDash: true, netNKg: 1, netPKg: 1, netKKg: 1 }), 'imperial');
    expect(dash.map(l => l.text).some(line => line === 'Residual Feed (Est.)- —')).toBe(true);
    expect(dash.find(l => l.text.startsWith('Net-')).text).toMatch(/\(residual not counted\)/);
  });

  it('keeps No data, ineligible and an empty range free of nutrient lines', () => {
    const none = importedBreakdownLines(row({ unknown: true }), 'imperial').map(l => l.text);
    expect(none).toContain('Net Nutrient Flow: No data');
    expect(none.join('\n')).not.toMatch(/Livestock-|Residual Feed|Net-|Total-/);
    expect(importedBreakdownLines(row({ eligible: false }), 'imperial').map(l => l.text))
      .toEqual(['Not a pasture or mixed-use paddock']);
    expect(importedStyle(row(), { emptyRange: true })).toMatchObject({ fill: false });
    expect(importedLegendModel({ emptyRange: true })).toEqual({ items: [], caption: '' });
    const hidden = importedConnectorLines(row(), 'imperial');
    expect(hidden.fertilizer).toMatch(/^Fertilizer- /);
    expect(hidden.total).toMatch(/^Total- /);
    expect(hidden.net).toMatch(/^Net- N \+/);
  });
});

describe('B13 oxide hovers', () => {
  it('puts the oxide hover on each nutrient line, and Net uses absolute P and K', () => {
    const sample = row({
      livestockBoughtNKg: 1, livestockBoughtPKg: 2, livestockBoughtKKg: 3,
      fertilizerNKg: 1, fertilizerPKg: 0.5, fertilizerKKg: 0.25,
      netNKg: -4, netPKg: -2, netKKg: -3,
    });
    const lines = importedPopupLines(sample, 'metric');
    const livestock = lines.find(l => l.text.startsWith('Livestock-'));
    const fert = lines.find(l => l.text.startsWith('Fertilizer-'));
    const net = lines.find(l => l.text.startsWith('Net-'));
    const hover = (p, k) => fertilizerHover(p / 4, k / 4, { unitSystem: 'metric', perArea: true });
    expect(livestock.title).toBe(hover(2, 3));
    expect(fert.title).toBe(hover(0.5, 0.25));
    expect(net.title).toBe(hover(2, 3));
    expect(livestock.title).toMatch(/P₂O₅/);
    expect(livestock.title).toMatch(/K₂O/);
    const dashed = importedPopupLines(row({ residualDash: true, residualBoughtPKg: null, residualBoughtKKg: null }), 'metric');
    expect(dashed.find(l => l.dash).title).toBeUndefined();
  });
});

describe('B14 shading', () => {
  const known = (shadeV, shadeT) => row({ status: 'known', shadeV, shadeT });
  const heatOf = (values) => {
    const byLocation = new Map();
    values.forEach((shadeV, i) => byLocation.set(String(i), { status: 'known', eligible: true, shadeV }));
    return { byLocation, knownCount: values.length, emptyRange: false };
  };

  it('paints gain green, loss red, and zero nearly transparent', () => {
    const heat = heatOf([10, -10]);
    const gain = importedStyle(known(10, 1), heat);
    const loss = importedStyle(known(-10, 1), heat);
    const zero = importedStyle(known(0, 0), heat);
    expect(gain).toEqual({ color: '#1B5E20', weight: 2, fillColor: '#2E7D32', fillOpacity: 0.75 });
    expect(loss).toEqual({ color: '#B71C1C', weight: 2, fillColor: '#C62828', fillOpacity: 0.75 });
    expect(zero).toMatchObject({ fillColor: 'transparent', fillOpacity: 0.05, color: '#9C9A94', weight: 2 });
    expect(IMPORTED_BIN_COLORS).not.toContain(gain.fillColor);
    expect(IMPORTED_BIN_COLORS).not.toContain(loss.fillColor);
  });

  it('keeps a small net in the low tier and keeps no-data and ineligible styles', () => {
    const faint = importedStyle(known(0.01, 0.0001), heatOf([0.01, 40, 100]));
    expect(faint).toEqual({ color: '#1B5E20', weight: 2, fillColor: '#C8E6C9', fillOpacity: 0.75 });
    expect(importedStyle(row({ status: 'unknown' }))).toMatchObject({ fillColor: NO_DATA_FILL, fillOpacity: 0.75 });
    expect(importedStyle(row({ status: 'noAcreage' }))).toMatchObject({ fillColor: NO_DATA_FILL, fillOpacity: 0.75 });
    expect(importedStyle(row({ eligible: false, status: 'ineligible' }))).toMatchObject({ fill: false });
  });

  it('does not let the largest paddock set the 95th-percentile scale, and a zero farm shows only 0', () => {
    const values = [1, 1, 1, 1, 1, 1, 1, 1, 1, 100];
    const S = netScaleS(values);
    expect(S).toBeLessThan(100);
    expect(S).toBeGreaterThan(1);
    const zeros = importedLegendModel({
      knownCount: 2,
      scaleS: 0,
      byLocation: new Map([['a', { status: 'known', shadeV: 0 }], ['b', { status: 'known', shadeV: 0 }]]),
    });
    expect(zeros.scaleS).toBe(0);
    expect(zeros.loss).toBe('0');
    expect(zeros.gain).toBe('0');
    expect(zeros.zero).toBe('0');
    expect(zeros.items).toEqual([]);
  });
});

describe('B15 legend and B19 i18n', () => {
  it('legend model is a tier strip with the new caption and no Most or Least', () => {
    const byLocation = new Map([
      ['a', { status: 'known', shadeV: 5 }],
      ['b', { status: 'known', shadeV: 10 }],
      ['c', { status: 'known', shadeV: 30 }],
    ]);
    const model = importedLegendModel({ knownCount: 3, scaleS: 999, byLocation }, 'imperial');
    expect(model.unit).toBe('Net Nutrient Flow (N + P + K, elemental) per acre (lb/ac)');
    expect(model.diverging).toBe(true);
    expect(model.tiers).toBeUndefined();
    expect(model.items).toEqual([]);
    expect(model.zero).toBe('0');
    expect(model.loss.startsWith('\u2212')).toBe(true);
    expect(model.gain.startsWith('+')).toBe(true);
    expect(model.scaleS).toBe(10);
    expect(model.caption).toBe(CAPTION);
    expect(importedLegendModel({ knownCount: 0, scaleS: 0 }).caption).not.toBe(CAPTION);
  });

  it('en.json and the English fallback use the Nutrient Flow sentences', () => {
    const spec = {
      lineFertilizer: 'Fertilizer- N {n} · P {p} · K {k} {unit}',
      lineTransferredIn: 'Transferred in- N {n} · P {p} · K {k} {unit}',
      lineTransferredOut: 'Transferred out- N {n} · P {p} · K {k} {unit}',
      lineNet: 'Net- N {n} · P {p} · K {k} {unit}',
      legendNetLoss: '\u2212{v}',
      legendNetGain: '+{v}',
      legendZero: '0',
      caption: CAPTION,
    };
    const block = enLocale.map.imported;
    for (const [key, text] of Object.entries(spec)) expect(block[key]).toBe(text);
    expect(block.legendUnit).toBe('Net Nutrient Flow (N + P + K, elemental) per acre ({unit})');
    const src = readFileSync(pathResolve('src/features/map/imported-format.js'), 'utf8');
    for (const text of Object.values(spec)) expect(src).toContain(text);
    expect(t('map.imported.lineNet', { n: '+0.0', p: '+0.0', k: '+0.0', unit: 'lb/ac' }))
      .toBe('Net- N +0.0 · P +0.0 · K +0.0 lb/ac');
  });
});

const OP = '00000000-0000-4000-8000-0000000344aa';
const FARM = '00000000-0000-4000-8000-0000000344bb';
const GROUP = '00000000-0000-4000-8000-0000000344cc';
const HAY = '00000000-0000-4000-8000-0000000344dd';
const uid = (n) => '00000000-0000-4000-8000-0000000344' + String(n).padStart(2, '0');
const square = (i) => ({
  type: 'Polygon',
  coordinates: [[[-80 + i * 0.01, 35], [-80 + i * 0.01 + 0.005, 35], [-80 + i * 0.01 + 0.005, 35.005], [-80 + i * 0.01, 35.005], [-80 + i * 0.01, 35]]],
});

function seed() {
  _reset();
  _resetMetricsMemo();
  clearMapHeatPrefs();
  setCustomMapRange('2026-10-01', '2026-12-20');
  const put = (key, mod, table, data) => add(key, mod.create(data), mod.validate, mod.toSupabaseShape, table);
  put('operations', OperationEntity, 'operations', { id: OP, name: 'Op', unitSystem: 'imperial' });
  put('farms', FarmEntity, 'farms', { id: FARM, operationId: OP, name: 'Farm' });
  put('farmSettings', FarmSettingEntity, 'farm_settings', { farmId: FARM, operationId: OP });
  put('groups', GroupEntity, 'groups', { id: GROUP, operationId: OP, name: 'Herd' });
  put('feedTypes', FeedTypeEntity, 'feed_types', {
    id: HAY, operationId: OP, name: 'Grass hay', category: 'hay', unit: 'bale', dmPct: 90,
  });
  const loc = (n, name, over = {}) => put('locations', LocationEntity, 'locations', {
    id: uid(n), operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4, geojson: square(n), ...over,
  });
  const graze = (n) => {
    put('events', EventEntity, 'events', { id: uid(30 + n), operationId: OP, farmId: FARM, dateOut: '2026-11-11' });
    put('eventPaddockWindows', PwEntity, 'event_paddock_windows', {
      id: uid(40 + n), operationId: OP, eventId: uid(30 + n), locationId: uid(n),
      dateOpened: '2026-11-01', dateClosed: '2026-11-11', areaPct: 100, noPasture: true,
    });
    put('eventGroupWindows', GwEntity, 'event_group_windows', {
      id: uid(50 + n), operationId: OP, eventId: uid(30 + n), groupId: GROUP,
      dateJoined: '2026-11-01', dateLeft: '2026-11-11', headCount: 10, avgWeightKg: 450,
    });
  };
  loc(1, 'Green pad'); graze(1);
  loc(2, 'Idle pad');
  loc(3, 'No acre pad', { areaHectares: null }); graze(3);
  loc(4, 'Hay field', { landUse: 'crop' });
  loc(5, 'Bare crop', { landUse: 'crop' });
  put('harvestEvents', HarvestEventEntity, 'harvest_events', { id: uid(70), operationId: OP, date: '2026-11-05' });
  put('harvestEventFields', HarvestFieldEntity, 'harvest_event_fields', {
    id: uid(71), operationId: OP, harvestEventId: uid(70), locationId: uid(4), feedTypeId: HAY,
    quantity: 100, weightPerUnitKg: 272.16, dmPct: 90,
  });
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
const textOf = (popup) => { const v = resolve(popup); return typeof v === 'string' ? v : (v?.textContent || ''); };
const byName = (name) => drawn.find(l => textOf(l.popup).includes(name));

describe('screen: Nutrient Flow layer', () => {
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

  it('shades a harvest red, a grazed paddock green, and a zero paddock nearly transparent', async () => {
    setMapLayer('imported');
    await mount();
    expect(byName('Hay field').style.color).toBe('#B71C1C');
    expect(byName('Hay field').style.fillOpacity).toBe(0.75);
    expect(byName('Hay field').style.fillColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(byName('Hay field').style.className).toBeUndefined();
    expect(parseInt(byName('Hay field').style.fillColor.slice(1, 3), 16)).toBeGreaterThan(parseInt(byName('Hay field').style.fillColor.slice(3, 5), 16));
    expect(byName('Green pad').style.color).toBe('#1B5E20');
    expect(byName('Green pad').style.fillOpacity).toBe(0.75);
    expect(byName('Green pad').style.fillColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(parseInt(byName('Green pad').style.fillColor.slice(3, 5), 16)).toBeGreaterThan(parseInt(byName('Green pad').style.fillColor.slice(1, 3), 16));
    expect(byName('Idle pad').style).toMatchObject({ fillColor: 'transparent', fillOpacity: 0.05, color: '#9C9A94' });
    expect(byName('No acre pad').style.fillColor).toBe(NO_DATA_FILL);
    expect(byName('Bare crop').style).toMatchObject({ fill: false });
    expect(IMPORTED_BIN_COLORS).not.toContain(byName('Hay field').style.fillColor);
    expect(textOf(byName('Hay field').popup)).toMatch(/Transferred out-/);
    expect(textOf(byName('Hay field').popup)).toMatch(/Net- N \u2212/);
    expect(textOf(byName('Idle pad').popup)).toMatch(/Net- N \+0\.0/);
    expect(textOf(byName('Green pad').popup)).toMatch(/Net- N \+/);
    expect(textOf(byName('No acre pad').popup)).toMatch(/No acreage/);
    expect(textOf(byName('Bare crop').popup)).toContain('Not a pasture or mixed-use paddock');
  });

  it('draws the diverging legend and leaves other layers calling a crop ineligible', async () => {
    const c = await mount();
    click(c, 'map-layer-imported');
    const legend = c.querySelector('[data-testid="map-heat-legend"]');
    expect(legend.querySelector('[data-testid="map-legend-high"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-low"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-item"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-diverging"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-bar"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-zero-chip"]')).not.toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-tiers"]')).toBeNull();
    expect(legend.querySelector('[data-testid="map-legend-caption"]').textContent).toBe(CAPTION);
    expect(legend.querySelector('[data-testid="map-legend-nodata"]')).not.toBeNull();
    expect(legend.querySelector('.farm-map-heat-unit').textContent).toBe('Net Nutrient Flow (N + P + K, elemental) per acre (lb/ac)');
    click(c, 'map-layer-heat');
    expect(textOf(byName('Hay field').popup)).toContain('Not a pasture or mixed-use paddock');
    expect(textOf(byName('Bare crop').popup)).toContain('Not a pasture or mixed-use paddock');
  });

  it('an empty range draws outlines and no nutrient lines', async () => {
    setCustomMapRange('2026-11-02', '2026-11-01');
    setMapLayer('imported');
    const c = await mount();
    expect(byName('Green pad').style).toMatchObject({ fill: false });
    expect(textOf(byName('Green pad').popup)).not.toMatch(/Net-|Livestock-|Transferred/);
    expect(c.querySelector('[data-testid="map-legend-diverging"]')).toBeNull();
  });
});
