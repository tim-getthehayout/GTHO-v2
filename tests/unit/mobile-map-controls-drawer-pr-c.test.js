/** @file PR C: mobile (< 480px) collapsible Farm Map controls drawer — toggle, panel, labels, editing modes, CSS scope. */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import '../../src/calcs/map-heat.js';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import { setMapIntent } from '../../src/features/map/intent.js';
import { renderFarmMapScreen, unmountFarmMap } from '../../src/features/map/index.js';
import { clearMapHeatPrefs, setMapLayer } from '../../src/features/map/heat-state.js';
import { readMainCssSource } from '../helpers/main-css-source.js';

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-0000000c0aa0';
const FARM = '00000000-0000-4000-8000-0000000c0bb0';
const square = (i) => ({
  type: 'Polygon',
  coordinates: [[[-80 + i * 0.01, 35], [-80 + i * 0.01 + 0.005, 35], [-80 + i * 0.01 + 0.005, 35.005], [-80 + i * 0.01, 35.005], [-80 + i * 0.01, 35]]],
});

function seed() {
  _reset();
  clearMapHeatPrefs();
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  for (let i = 0; i < 3; i += 1) {
    add('locations', LocationEntity.create({
      id: '00000000-0000-4000-8000-0000000c0c0' + i, operationId: OP, farmId: FARM, name: 'Pad ' + i, type: 'land',
      landUse: 'pasture', areaHectares: 4, geojson: square(i),
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  }
}

let mapHandlers;
function installLeaflet() {
  mapHandlers = {};
  const group = () => ({ addTo() { return this; }, clearLayers() {}, getBounds: () => ({ pad: () => ({}) }) });
  window.L = {
    map: () => ({
      setView() { return this; }, fitBounds() {}, remove() {}, invalidateSize() {},
      on(name, fn) { (mapHandlers[name] ||= []).push(fn); },
    }),
    tileLayer: () => ({ addTo() {} }),
    featureGroup: group,
    geoJSON: (geojson, opts) => {
      const layer = { geojson, style: opts.style, bindPopup() { return layer; }, addTo() { return layer; } };
      return layer;
    },
    divIcon: (o) => o,
    marker: () => ({ addTo() { return this; }, bindPopup() {}, remove() {}, setLatLng() {} }),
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
const q = (c, testid) => c.querySelector('[data-testid="' + testid + '"]');
const toggle = (c) => q(c, 'map-controls-toggle');
const panel = (c) => q(c, 'map-controls-panel');
const collapsed = (c) => panel(c).classList.contains('farm-map-controls-collapsed');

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
  setMapIntent({ mode: 'view' });
});

describe('PR C mobile Map controls drawer', () => {
  it('renders the toggle in the map header with aria-controls and aria-expanded=false, and starts collapsed', async () => {
    const c = await mount();
    const t = toggle(c);
    expect(t).toBeTruthy();
    expect(t.tagName).toBe('BUTTON');
    expect(t.getAttribute('type')).toBe('button');
    expect(t.classList.contains('farm-map-controls-toggle')).toBe(true);
    expect(t.closest('.farm-map-header')).toBeTruthy();
    expect(t.getAttribute('aria-controls')).toBe('farm-map-controls-panel');
    expect(t.getAttribute('aria-expanded')).toBe('false');
    expect(t.querySelector('.farm-map-controls-chevron')?.getAttribute('aria-hidden')).toBe('true');
    const p = panel(c);
    expect(p.id).toBe('farm-map-controls-panel');
    expect(p.classList.contains('farm-map-controls-panel')).toBe(true);
    expect(collapsed(c)).toBe(true);
    expect(p.hasAttribute('hidden')).toBe(false);
    expect(p.querySelector('.farm-map-toolbar')).toBeTruthy();
    expect(p.querySelector('.farm-map-hint')).toBeTruthy();
    expect(p.querySelector('.farm-map-heat')).toBeTruthy();
    expect(c.querySelector('.farm-map-screen').classList.contains('farm-map-screen--editing')).toBe(false);
    // Panel sits between the header and the canvas.
    const kids = [...c.querySelector('.farm-map-screen').children].map((e) => e.className);
    expect(kids[0]).toContain('farm-map-header');
    expect(kids[1]).toContain('farm-map-controls-panel');
    expect(kids[2]).toContain('farm-map-canvas');
  });

  it('expands and collapses on toggle taps and keeps aria-expanded in sync', async () => {
    const c = await mount();
    toggle(c).click();
    expect(toggle(c).getAttribute('aria-expanded')).toBe('true');
    expect(collapsed(c)).toBe(false);
    toggle(c).click();
    expect(toggle(c).getAttribute('aria-expanded')).toBe('false');
    expect(collapsed(c)).toBe(true);
  });

  it('names the active layer on the toggle for all 5 layers, and a layer tap does not collapse or close the panel', async () => {
    const expected = {
      normal: 'Controls \u00B7 Normal',
      heat: 'Controls \u00B7 Pasture heat',
      bale: 'Controls \u00B7 Top 10 bale',
      bale_fed: 'Controls \u00B7 Bale days',
      imported: 'Controls \u00B7 Nutrient Flow',
    };
    const c = await mount();
    expect(toggle(c).textContent.trim()).toBe(expected.normal);
    toggle(c).click();
    for (const layer of ['heat', 'bale', 'bale_fed', 'imported', 'normal']) {
      q(c, 'map-layer-' + layer).click();
      expect(toggle(c).textContent.trim(), layer).toBe(expected[layer]);
      expect(toggle(c).getAttribute('aria-expanded'), layer).toBe('true');
      expect(collapsed(c), layer).toBe(false);
    }
    // Date inputs and the reset button do not close it either.
    q(c, 'map-layer-heat').click();
    q(c, 'map-range-reset').click();
    q(c, 'map-range-start').dispatchEvent(new Event('change'));
    expect(collapsed(c)).toBe(false);
  });

  it('shows the saved layer badge on a fresh collapsed entry', async () => {
    setMapLayer('imported');
    const c = await mount();
    expect(toggle(c).textContent.trim()).toBe('Controls \u00B7 Nutrient Flow');
    expect(collapsed(c)).toBe(true);
  });

  it('a fresh view entry starts collapsed again after expanding', async () => {
    const c = await mount();
    toggle(c).click();
    expect(collapsed(c)).toBe(false);
    await renderFarmMapScreen(c);
    expect(collapsed(c)).toBe(true);
    expect(toggle(c).getAttribute('aria-expanded')).toBe('false');
  });

  it('tapping the map collapses an open panel in view mode', async () => {
    const c = await mount();
    toggle(c).click();
    expect(collapsed(c)).toBe(false);
    for (const fn of mapHandlers.click || []) fn({ latlng: { lat: 35, lng: -80 } });
    expect(collapsed(c)).toBe(true);
    expect(toggle(c).getAttribute('aria-expanded')).toBe('false');
  });

  it('draw mode keeps the controls expanded, marks the screen as editing, and shows Undo and Save perimeter', async () => {
    setMapIntent({ mode: 'draw', locationId: null });
    const c = await mount();
    expect(c.querySelector('.farm-map-screen').classList.contains('farm-map-screen--editing')).toBe(true);
    expect(collapsed(c)).toBe(false);
    expect(toggle(c).getAttribute('aria-expanded')).toBe('true');
    const labels = [...panel(c).querySelectorAll('.farm-map-toolbar button')].map((b) => b.textContent);
    expect(labels).toContain('Undo');
    expect(labels).toContain('Save perimeter');
    expect(panel(c).querySelector('.farm-map-hint').textContent.length).toBeGreaterThan(0);
    // Map clicks place corners in draw mode; they never collapse the controls.
    for (const fn of mapHandlers.click || []) fn({ latlng: { lat: 35, lng: -80 } });
    expect(collapsed(c)).toBe(false);
  });

  it('pin mode keeps the controls expanded, marks the screen as editing, and shows Save pin', async () => {
    setMapIntent({ mode: 'pin', todoId: '00000000-0000-4000-8000-0000000c0dd0' });
    const c = await mount();
    expect(c.querySelector('.farm-map-screen').classList.contains('farm-map-screen--editing')).toBe(true);
    expect(collapsed(c)).toBe(false);
    const labels = [...panel(c).querySelectorAll('.farm-map-toolbar button')].map((b) => b.textContent);
    expect(labels).toContain('Save pin');
    for (const fn of mapHandlers.click || []) fn({ latlng: { lat: 35, lng: -80 } });
    expect(collapsed(c)).toBe(false);
  });
});

describe('PR C drawer CSS', () => {
  const css = readMainCssSource();
  function blocks(header) {
    const out = [];
    let from = 0;
    for (;;) {
      const start = css.indexOf(header, from);
      if (start < 0) return out;
      const open = css.indexOf('{', start);
      let depth = 0;
      for (let i = open; i < css.length; i += 1) {
        if (css[i] === '{') depth += 1;
        else if (css[i] === '}') { depth -= 1; if (depth === 0) { out.push(css.slice(start, i + 1)); from = i; break; } }
      }
    }
  }

  it('keeps the panel invisible to layout and the toggle hidden by default', () => {
    expect(css).toMatch(/\.farm-map-controls-panel\s*\{\s*display:\s*contents;\s*\}/);
    expect(css).toMatch(/\.farm-map-controls-toggle\s*\{\s*display:\s*none;\s*\}/);
  });

  it('enables the drawer only on narrow portrait phones in view mode, and hides a collapsed panel there', () => {
    const drawer = blocks('@media (max-width: 479px) and (min-height: 501px)').find((b) => b.includes('farm-map-controls'));
    expect(drawer).toBeTruthy();
    expect(drawer).toMatch(/\.farm-map-screen:not\(\.farm-map-screen--editing\) \.farm-map-controls-toggle\s*\{[^}]*display:\s*inline-flex/);
    expect(drawer).toMatch(/\.farm-map-screen:not\(\.farm-map-screen--editing\) \.farm-map-controls-panel\.farm-map-controls-collapsed\s*\{[^}]*display:\s*none/);
    expect(drawer).toMatch(/farm-map-controls-collapsed\) \.farm-map-canvas\s*\{[^}]*min-height:\s*260px/);
  });

  it('does not change the phone landscape rules or the mobile shell', () => {
    const land = blocks('@media (orientation: landscape) and (max-height: 500px)').join('\n');
    expect(land).not.toContain('farm-map-controls');
    expect(css).toMatch(/\.bottom-nav\s*\{[^}]*position:\s*relative/);
  });

  it('focuses the map container without scrolling the page', async () => {
    const calls = [];
    const original = HTMLElement.prototype.focus;
    // Installed before the map renders, because the map keeps a bound copy of the native focus.
    HTMLElement.prototype.focus = function (options) { calls.push([this.id, options]); };
    let c;
    try {
      c = await mount();
      const canvas = c.querySelector('.farm-map-canvas');
      calls.length = 0;
      canvas.focus();
      canvas.focus({ preventScroll: false });
    } finally {
      HTMLElement.prototype.focus = original;
    }
    expect(calls).toEqual([['farm-map-canvas', { preventScroll: true }], ['farm-map-canvas', { preventScroll: true }]]);
  });

  it('keeps the 16px mobile input floor as the last rule', () => {
    const tail = css.slice(css.lastIndexOf('@media'));
    expect(tail).toContain('font-size: 16px !important');
    expect(css.trimEnd().endsWith('}')).toBe(true);
    expect(css.lastIndexOf('farm-map-controls')).toBeLessThan(css.lastIndexOf('@media'));
  });
});
