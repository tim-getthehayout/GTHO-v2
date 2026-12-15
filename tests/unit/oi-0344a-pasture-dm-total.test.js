/**
 * @file OI-0344a §13.10 (brief design-scratch/OI-0344_NET_NUTRIENT_FLOW_2026-12-14.md, rev 4): the paddock
 * "Total" line on the Pasture DM heat popup. Screen-level against the fake Leaflet and seeded store of
 * map-heat-526-screen.test.js. T23/T24/T26/T27 pin exact rows by patching MAP-1 rows after the real
 * computeMapHeat runs (the calc itself is not changed or replaced).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

const patch = vi.hoisted(() => ({ rows: {} }));
vi.mock('../../src/calcs/map-heat.js', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    computeMapHeat: (...args) => {
      const res = original.computeMapHeat(...args);
      for (const [locId, over] of Object.entries(patch.rows)) {
        const row = res.byLocation.get(locId);
        if (row) Object.assign(row, over);
      }
      return res;
    },
  };
});

import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as GwEntity from '../../src/entities/event-group-window.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { convert } from '../../src/utils/units.js';
import { setMapIntent } from '../../src/features/map/intent.js';
import { renderFarmMapScreen, unmountFarmMap } from '../../src/features/map/index.js';
import { setMapLayer, setCustomMapRange, clearMapHeatPrefs } from '../../src/features/map/heat-state.js';
import { roundPaddockTotal, heatTotalText } from '../../src/features/map/heat-layer.js';

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-0000003441aa';
const FARM = '00000000-0000-4000-8000-0000003441bb';
const id = (kind, i) => `00000000-0000-4000-8000-0000003441${kind}${String(i).padStart(2, '0')}`;
const iso = (offset) => {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const square = (i) => ({
  type: 'Polygon',
  coordinates: [[[-80 + i * 0.01, 35], [-80 + i * 0.01 + 0.005, 35], [-80 + i * 0.01 + 0.005, 35.005], [-80 + i * 0.01, 35.005], [-80 + i * 0.01, 35]]],
});

const KG_PER_LB = convert(1, 'weight', 'toMetric');
const HA_PER_AC = convert(1, 'area', 'toMetric');
// F-1-like: 2.72 ac; 6,483 lb/ac and a 17,633 lb paddock total.
const F1 = id('c', 1);
const F1_ROW = { eligible: true, status: 'known', reason: null, pastureDmPerHa: 6483 * KG_PER_LB / HA_PER_AC, pastureDmKg: 17633 * KG_PER_LB, countedDays: 20 };
const NOAC = id('c', 2); // pasture, no acreage, grazed (real calc: known total)
const NODATA = id('c', 3); // pasture, never grazed
const CROP = id('c', 4); // grazed crop: not eligible on Pasture DM
const OTHERS = [5, 6, 7].map(i => id('c', i));

function seed(unitSystem) {
  _reset();
  _resetMetricsMemo();
  clearMapHeatPrefs();
  patch.rows = {};
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }), FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  const mk = (locId, i, over = {}) => add('locations', LocationEntity.create({
    id: locId, operationId: OP, farmId: FARM, name: 'Pad ' + i, type: 'land', landUse: 'pasture',
    areaHectares: 4, geojson: square(i), ...over,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  const graze = (locId, i, head) => {
    add('groups', GroupEntity.create({ id: id('g', i), operationId: OP, name: 'G' + i }), GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
    add('events', EventEntity.create({ id: id('e', i), operationId: OP, farmId: FARM, dateOut: iso(-20) }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', PwEntity.create({ id: id('p', i), operationId: OP, eventId: id('e', i), locationId: locId, dateOpened: iso(-40), dateClosed: iso(-20), areaPct: 100 }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
    add('eventGroupWindows', GwEntity.create({ operationId: OP, eventId: id('e', i), groupId: id('g', i), dateJoined: iso(-40), dateLeft: iso(-20), headCount: head, avgWeightKg: 450 }), GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows');
  };
  mk(F1, 1, { name: 'F-1', areaHectares: 2.72 * HA_PER_AC });
  graze(F1, 1, 12);
  mk(NOAC, 2, { name: 'No acres', areaHectares: null });
  graze(NOAC, 2, 10);
  mk(NODATA, 3, { name: 'Never grazed' });
  mk(CROP, 4, { name: 'Crop field', landUse: 'crop' });
  graze(CROP, 4, 10);
  OTHERS.forEach((locId, k) => { mk(locId, 5 + k); graze(locId, 5 + k, 6 + k * 4); });
  patch.rows[F1] = F1_ROW;
}

let drawn;
let markers;
function installLeaflet() {
  drawn = [];
  markers = [];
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
    marker: (ll, o) => {
      const m = { ll, opts: o, popup: null, removed: false, addTo() { markers.push(m); return m; }, bindPopup(p) { m.popup = p; }, remove() { m.removed = true; } };
      return m;
    },
    circleMarker: () => ({ addTo() {} }),
    polyline: () => ({ addTo() { return this; }, remove() {} }),
    polygon: () => ({ addTo() { return this; }, remove() {} }),
  };
}

async function mountLayer(layer) {
  setMapLayer(layer);
  const c = document.createElement('div');
  document.body.appendChild(c);
  await renderFarmMapScreen(c);
  return c;
}
const popupEl = (p) => {
  const v = typeof p === 'function' ? p() : p;
  if (typeof v !== 'string') return v;
  const div = document.createElement('div');
  div.innerHTML = v;
  return div;
};
/** Popup rows by exact textContent, for the drawn paddock whose title is name. */
const linesFor = (name) => {
  const layer = drawn.find(l => popupEl(l.popup)?.querySelector('strong')?.textContent === name);
  return [...popupEl(layer.popup).children].slice(1).map(n => n.textContent);
};
const allPopupLines = () => [
  ...drawn.map(l => popupEl(l.popup)),
  ...markers.filter(m => !m.removed && m.popup).map(m => popupEl(m.popup)),
].filter(Boolean).flatMap(p => [...p.children].map(n => n.textContent));

beforeEach(() => {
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
  patch.rows = {};
});

describe('OI-0344a §13.10 Pasture DM popup total', () => {
  it('T23 F-1-like: "Pasture DM: 6,483 lb/ac", then "Total: 17,600 lb", then Counted days', async () => {
    seed('imperial');
    await mountLayer('heat');
    const lines = linesFor('F-1');
    const i = lines.indexOf('Pasture DM: 6,483 lb/ac');
    expect(i).toBeGreaterThan(-1);
    expect(lines[i + 1]).toBe('Total: 17,600 lb');
    expect(lines[i + 2]).toBe('Counted days: 20');
    expect(lines.filter(l => l.startsWith('Total:'))).toHaveLength(1);
  });

  it('T24 metric: "Total: 8,000 kg" under a kg/ha per-area line', async () => {
    seed('metric');
    await mountLayer('heat');
    const lines = linesFor('F-1');
    const i = lines.findIndex(l => l.startsWith('Pasture DM: '));
    expect(lines[i]).toMatch(/^Pasture DM: [\d,]+ kg\/ha$/);
    // 17,633 lb = 7,998.2 kg → nearest 100 → 8,000.
    expect(lines[i + 1]).toBe('Total: 8,000 kg');
    expect(lines[i + 2]).toBe('Counted days: 20');
  });

  it('T25 rounding edges (farm-unit values) and the thousands separator', () => {
    const shown = v => roundPaddockTotal(v).toLocaleString('en-US');
    expect(shown(999)).toBe('1,000');
    expect(shown(1049)).toBe('1,000');
    expect(shown(1050)).toBe('1,100');
    expect(shown(17633)).toBe('17,600');
    expect(shown(995)).toBe('1,000');
    expect(shown(994)).toBe('990');
    expect(shown(5)).toBe('10');
    expect(shown(4)).toBe('0');
    expect(shown(0)).toBe('0');
    // Through the popup text helper: separator pinned, unit from the farm system.
    expect(heatTotalText({ pastureDmKg: 17633 * KG_PER_LB }, 'imperial')).toBe('Total: 17,600 lb');
    expect(heatTotalText({ pastureDmKg: 1049 * KG_PER_LB }, 'imperial')).toBe('Total: 1,000 lb');
    expect(heatTotalText({ pastureDmKg: 1050 }, 'metric')).toBe('Total: 1,100 kg');
    expect(heatTotalText({ pastureDmKg: 999 }, 'metric')).toBe('Total: 1,000 kg');
  });

  it('T26 unknown: a "Pasture DM: No data" paddock shows "Total: —"', async () => {
    seed('imperial');
    await mountLayer('heat');
    const lines = linesFor('Never grazed');
    const i = lines.indexOf('Pasture DM: No data');
    expect(i).toBeGreaterThan(-1);
    expect(lines[i + 1]).toBe('Total: \u2014');
  });

  it('T27 no acreage: a known total still shows; an unknown one shows "Total: —"', async () => {
    seed('imperial');
    patch.rows[NOAC] = { pastureDmKg: 1234 * KG_PER_LB };
    await mountLayer('heat');
    let lines = linesFor('No acres');
    let i = lines.indexOf('Pasture DM: No acreage');
    expect(i).toBeGreaterThan(-1);
    expect(lines[i + 1]).toBe('Total: 1,200 lb');
    unmountFarmMap();
    document.body.innerHTML = '';
    installLeaflet();
    seed('imperial');
    patch.rows[NOAC] = { pastureDmKg: null };
    await mountLayer('heat');
    lines = linesFor('No acres');
    i = lines.indexOf('Pasture DM: No acreage');
    expect(lines[i + 1]).toBe('Total: \u2014');
  });

  it('T27 no acreage (real calc): the grazed no-acreage pasture keeps a known total', async () => {
    seed('imperial');
    await mountLayer('heat');
    const lines = linesFor('No acres');
    const i = lines.indexOf('Pasture DM: No acreage');
    expect(lines[i + 1]).toMatch(/^Total: [\d,]+ lb$/);
  });

  it.each(['normal', 'bale', 'bale_fed', 'imported'])('T28 the %s layer popups (and rank badges) have no "Total:" line', async (layer) => {
    seed('imperial');
    await mountLayer(layer);
    const lines = allPopupLines();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.some(l => l.startsWith('Total:'))).toBe(false);
    if (layer === 'bale') expect(markers.filter(m => !m.removed && m.popup).length).toBeGreaterThan(0);
  });

  it('T28 Pasture DM: an ineligible location and an empty range get no "Total:" line', async () => {
    seed('imperial');
    await mountLayer('heat');
    expect(linesFor('Crop field')).toContain('Not a pasture or mixed-use paddock');
    expect(linesFor('Crop field').some(l => l.startsWith('Total:'))).toBe(false);
    unmountFarmMap();
    document.body.innerHTML = '';
    installLeaflet();
    seed('imperial');
    setCustomMapRange(iso(5), iso(1));
    await mountLayer('heat');
    expect(allPopupLines().length).toBeGreaterThan(0);
    expect(allPopupLines().some(l => l.startsWith('Total:'))).toBe(false);
  });

  it('T29 i18n: map.heat.popupTotal is "Total: {value}"', () => {
    expect(enLocale.map.heat.popupTotal).toBe('Total: {value}');
  });
});
