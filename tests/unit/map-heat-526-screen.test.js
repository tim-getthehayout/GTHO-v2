/**
 * @file #526 map screen — layer picker, date range, legend, styles, rank badges, popups and
 * per-device persistence, against a fake Leaflet (window.L) and a seeded store.
 */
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
import * as GroupEntity from '../../src/entities/group.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as GwEntity from '../../src/entities/event-group-window.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import { setMapIntent } from '../../src/features/map/intent.js';
import { renderFarmMapScreen, unmountFarmMap } from '../../src/features/map/index.js';
import {
  getMapLayer, setMapLayer, currentMapRange, setCustomMapRange, resetMapRange, clearMapHeatPrefs, LAYER_KEY, RANGE_KEY,
  SESSION_END_KEY,
} from '../../src/features/map/heat-state.js';
import { defaultMapWindow, HEAT_BIN_COLORS, TOP10_COLORS, NO_DATA_FILL } from '../../src/calcs/map-heat.js';
import { NORMAL_STYLE } from '../../src/features/map/heat-layer.js';
import { readMainCssSource } from '../helpers/main-css-source.js';

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-0000000526aa';
const FARM = '00000000-0000-4000-8000-0000000526bb';
const iso = (offset) => {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const id = (kind, i) => `00000000-0000-4000-8000-0000000526${kind}${String(i).padStart(2, '0')}`;
const square = (i) => ({
  type: 'Polygon',
  coordinates: [[[-80 + i * 0.01, 35], [-80 + i * 0.01 + 0.005, 35], [-80 + i * 0.01 + 0.005, 35.005], [-80 + i * 0.01, 35.005], [-80 + i * 0.01, 35]]],
});

/** 12 grazed pastures (head 5, 8, 11 …), one never grazed, one crop with a boundary and a graze. */
const GRAZED = 12;
function seed() {
  _reset();
  _resetMetricsMemo();
  clearMapHeatPrefs();
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  const mk = (i, over = {}) => add('locations', LocationEntity.create({
    id: id('c', i), operationId: OP, farmId: FARM, name: `Pad ${String(i).padStart(2, '0')}`, type: 'land',
    landUse: 'pasture', areaHectares: 4, geojson: square(i), ...over,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  const graze = (i, head) => {
    add('groups', GroupEntity.create({ id: id('g', i), operationId: OP, name: `G${i}` }),
      GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
    add('events', EventEntity.create({ id: id('e', i), operationId: OP, farmId: FARM, dateOut: iso(-20) }),
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', PwEntity.create({
      id: id('p', i), operationId: OP, eventId: id('e', i), locationId: id('c', i), dateOpened: iso(-40), dateClosed: iso(-20), areaPct: 100,
    }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
    add('eventGroupWindows', GwEntity.create({
      operationId: OP, eventId: id('e', i), groupId: id('g', i), dateJoined: iso(-40), dateLeft: iso(-20), headCount: head, avgWeightKg: 450,
    }), GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows');
  };
  for (let i = 0; i < GRAZED; i += 1) { mk(i); graze(i, 5 + i * 3); }
  mk(20); // pasture, boundary, never grazed → No data
  mk(30, { landUse: 'crop', name: 'Crop field' });
  graze(30, 10);
}

/** Minimal Leaflet: records style options, popups and markers. */
let drawn;
let markers;
function installLeaflet() {
  drawn = [];
  markers = [];
  const group = () => ({ addTo() { return this; }, clearLayers() { drawn.length = 0; }, getBounds: () => ({ pad: () => ({}) }) });
  const L = {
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
  window.L = L;
}

async function mount() {
  const c = document.createElement('div');
  document.body.appendChild(c);
  await renderFarmMapScreen(c);
  return c;
}
const byName = (name) => drawn.find(l => l.popup?.textContent?.includes(name));
const liveMarkers = () => markers.filter(m => !m.removed);
const click = (c, testid) => c.querySelector(`[data-testid="${testid}"]`).click();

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

describe('#526 map layer picker', () => {
  it('has the L1 views (three at #526; #533 adds Bale-grazed as a fourth; OI-0306 adds Imported fertility as a fifth); Normal is the default and keeps today\'s style and popup', async () => {
    const c = await mount();
    const buttons = [...c.querySelectorAll('button[data-testid^="map-layer-"]')].map(b => b.dataset.testid);
    expect(buttons).toEqual(['map-layer-normal', 'map-layer-heat', 'map-layer-bale', 'map-layer-bale_fed', 'map-layer-imported']); // #533 UX §23.8, OI-0306 §5
    expect(c.querySelector('[data-testid="map-layer-normal"]').getAttribute('aria-pressed')).toBe('true');
    expect(drawn).toHaveLength(GRAZED + 2);
    for (const l of drawn) expect(l.style).toEqual(NORMAL_STYLE);
    expect(NORMAL_STYLE).toEqual({ color: '#2f9e44', weight: 2, fillOpacity: 0.28, fillColor: '#69db7c' });
    expect(typeof drawn[0].popup).toBe('string'); // the plain popup is untouched
    expect(c.querySelector('[data-testid="map-range"]').hidden).toBe(true);
    expect(c.querySelector('[data-testid="map-heat-legend"]').hidden).toBe(true);
    expect(liveMarkers().every(m => !m.opts.title)).toBe(true); // name labels only
  });

  it('draw and pin modes show no picker and stay Normal', async () => {
    setMapIntent({ mode: 'draw' });
    const c = await mount();
    expect(c.querySelector('[data-testid="map-heat-controls"]')).toBeNull();
    for (const l of drawn) expect(l.style).toEqual(NORMAL_STYLE);
  });
});

describe('#529 paddock names render as text (Normal popup and name label)', () => {
  const EVIL = '<img src=x onerror=alert(1)>';
  const asHtml = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d; };

  it('a hostile paddock name and field code never become elements in the popup or the label', async () => {
    add('locations', LocationEntity.create({
      id: id('c', 40), operationId: OP, farmId: FARM, name: EVIL, fieldCode: '"><svg onload=alert(2)>', type: 'land',
      landUse: 'pasture', areaHectares: 4, geojson: square(40),
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    const c = await mount();
    expect(c.querySelector('[data-testid="map-layer-normal"]').getAttribute('aria-pressed')).toBe('true');
    const layer = drawn.find(l => typeof l.popup === 'string' && l.popup.includes('&lt;img'));
    expect(layer, 'popup for the hostile paddock').toBeTruthy();
    expect(layer.popup).not.toContain('<img');
    expect(layer.popup).not.toContain('<svg');
    const popup = asHtml(layer.popup);
    expect(popup.querySelector('img, svg')).toBeNull();
    expect(popup.querySelector('strong').textContent).toBe(`${EVIL} ("><svg onload=alert(2)>)`);
    const label = markers.map(m => m.opts?.icon).find(i => i?.className === 'paddock-label' && i.html.includes('&lt;img'));
    expect(label, 'name label for the hostile paddock').toBeTruthy();
    expect(label.html).toBe('&lt;img src=x onerror=alert(1)&gt;');
    const labelNode = asHtml(label.html);
    expect(labelNode.querySelector('img')).toBeNull();
    expect(labelNode.textContent).toBe(EVIL);
  });
});

describe('#526 phone label (Design ruling 9)', () => {
  it('the bale-grazing option carries both labels and a full accessible name', async () => {
    const c = await mount();
    const b = c.querySelector('[data-testid="map-layer-bale"]');
    expect(b.querySelector('.farm-map-heat-btn-long').textContent).toBe('Bale-grazing top 10');
    expect(b.querySelector('.farm-map-heat-btn-short').textContent).toBe('Top 10 bale');
    expect(b.getAttribute('aria-label')).toBe('Bale-grazing top 10');
  });

  it('CSS shows only the short label under 420 px wide', () => {
    const css = readMainCssSource();
    expect(css).toMatch(/\.farm-map-heat-btn-short\s*\{\s*display:\s*none;\s*\}/);
    const m = css.match(/@media \(max-width: 419px\)\s*\{([^}]*\{[^}]*\}[^}]*\{[^}]*\}[^}]*)\}/);
    expect(m, 'missing 419px media block').toBeTruthy();
    expect(m[1]).toMatch(/\.farm-map-heat-btn-long\s*\{\s*display:\s*none;/);
    expect(m[1]).toMatch(/\.farm-map-heat-btn-short\s*\{\s*display:\s*inline;/);
  });
});

describe('#526 Pasture heat', () => {
  it('paints five green quintile bins over known eligible paddocks, grey for No data, outline for crop', async () => {
    const c = await mount();
    click(c, 'map-layer-heat');
    expect(c.querySelector('[data-testid="map-layer-heat"]').getAttribute('aria-pressed')).toBe('true');
    const known = drawn.filter(l => HEAT_BIN_COLORS.includes(l.style.fillColor));
    expect(known).toHaveLength(GRAZED);
    expect(new Set(known.map(l => l.style.fillColor))).toEqual(new Set(HEAT_BIN_COLORS));
    // Lowest value (fewest head) is the lightest green, highest the darkest.
    expect(byName('Pad 00').style.fillColor).toBe(HEAT_BIN_COLORS[0]);
    expect(byName('Pad 11').style.fillColor).toBe(HEAT_BIN_COLORS[4]);
    expect(byName('Pad 20').style.fillColor).toBe(NO_DATA_FILL);
    expect(byName('Crop field').style.fill).toBe(false); // outline only
    expect(byName('Crop field').style.fillOpacity).toBe(0);
  });

  it('legend lists each bin range in lb DM/ac and a No data chip', async () => {
    const c = await mount();
    click(c, 'map-layer-heat');
    const legend = c.querySelector('[data-testid="map-heat-legend"]');
    expect(legend.hidden).toBe(false);
    expect(legend.textContent).toContain('Pasture DM per acre (lb/ac)');
    expect(c.querySelectorAll('[data-testid="map-legend-item"]')).toHaveLength(5);
    expect(c.querySelector('[data-testid="map-legend-nodata"]').textContent).toBe('No data');
    expect(legend.textContent).toMatch(/\d[\d,]*–\d[\d,]*/);
  });

  it('metric farms read kg/ha', async () => {
    _reset(); seed();
    const { setUnitSystem } = await import('../../src/utils/preferences.js');
    setUnitSystem('metric');
    const c = await mount();
    click(c, 'map-layer-heat');
    expect(c.querySelector('[data-testid="map-heat-legend"]').textContent).toContain('kg/ha');
  });

  it('popup adds the value, acres and counted days (and No data when there are none)', async () => {
    const c = await mount();
    click(c, 'map-layer-heat');
    const p = byName('Pad 05').popup;
    expect(p.textContent).toMatch(/Pasture DM: [\d,]+(\.\d)? lb\/ac/);
    expect(p.textContent).toMatch(/Counted days: \d+/);
    expect(p.textContent).toMatch(/\d/); // acres line from paddockFacts
    expect(p.textContent).not.toContain('Rank');
    const nd = byName('Pad 20').popup.textContent;
    expect(nd).toContain('Pasture DM: No data');
    expect(nd).toContain('Counted days: 0');
  });
});

describe('#526 Bale-grazing top 10', () => {
  it('tan fills #1 darkest to #10 lightest, numbered badges 1–10, everyone else outline only', async () => {
    const c = await mount();
    click(c, 'map-layer-bale');
    const filled = drawn.filter(l => TOP10_COLORS.includes(l.style.fillColor));
    expect(filled).toHaveLength(10);
    expect(byName('Pad 00').style.fillColor).toBe('#8C7444');
    expect(byName('Pad 09').style.fillColor).toBe('#F2E8D2');
    expect(byName('Pad 10').style.fill).toBe(false);
    expect(byName('Pad 11').style.fill).toBe(false);
    expect(byName('Crop field').style.fill).toBe(false);
    expect(byName('Pad 20').style.fillColor).toBe(NO_DATA_FILL); // N1: grey and not ranked
    const badges = liveMarkers().filter(m => m.opts.title);
    expect(badges.map(m => m.opts.title)).toHaveLength(10);
    const nums = badges.map(m => m.opts.icon.html.textContent).sort((a, b) => a - b);
    expect(nums).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    // The numbered badge replaces the name label on those ten.
    expect(liveMarkers().filter(m => !m.opts.title)).toHaveLength(drawn.length - 10);
    // Badges stay tappable: they open the popup.
    expect(badges.every(m => m.popup)).toBe(true);
  });

  it('popup shows the rank, or a dash when not in the top 10', async () => {
    const c = await mount();
    click(c, 'map-layer-bale');
    expect(byName('Pad 00').popup.textContent).toContain('Rank: 1');
    expect(byName('Pad 11').popup.textContent).toContain('Rank: —');
    expect(c.querySelector('[data-testid="map-heat-legend"]').textContent).toContain('1 · top candidate');
  });

  it('legend ends at 10 when ten are ranked', async () => {
    const c = await mount();
    click(c, 'map-layer-bale');
    const items = [...c.querySelectorAll('[data-testid="map-legend-item"]')];
    expect(items).toHaveLength(10);
    expect(items.at(-1).textContent).toBe('10');
  });

  it('switching back to Normal removes the badges and restores the style', async () => {
    const c = await mount();
    click(c, 'map-layer-bale');
    click(c, 'map-layer-normal');
    expect(liveMarkers().filter(m => m.opts.title)).toHaveLength(0);
    for (const l of drawn) expect(l.style).toEqual(NORMAL_STYLE);
  });
});

describe('#526 date range (W1 + pick)', () => {
  it('defaults to the last 12 months ending today; Reset is disabled until it is customised', async () => {
    const c = await mount();
    click(c, 'map-layer-heat');
    const today = getLocalTodayStr();
    const win = defaultMapWindow(today);
    expect(c.querySelector('[data-testid="map-range-start"]').value).toBe(win.start);
    expect(c.querySelector('[data-testid="map-range-end"]').value).toBe(today);
    expect(c.querySelector('[data-testid="map-range-reset"]').disabled).toBe(true);
  });

  it('a picked range recolours, remembers From on the device, and Reset returns to the default', async () => {
    let c = await mount();
    click(c, 'map-layer-heat');
    const start = c.querySelector('[data-testid="map-range-start"]');
    start.value = iso(-30);
    start.dispatchEvent(new Event('change'));
    // From stays on the device. To for this session is the end input (today).
    expect(JSON.parse(localStorage.getItem(RANGE_KEY)).start).toBe(iso(-30));
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBe(getLocalTodayStr());
    expect(currentMapRange().isDefault).toBe(false);
    // Noon default (Tim card t2166s8658, Design review comment 4335 on PR #707): the
    // untimed day now counts, so 10 → 11.
    expect(byName('Pad 05').popup.textContent).toContain('Counted days: 11');
    expect(c.querySelector('[data-testid="map-range-reset"]').disabled).toBe(false);
    // A To left in localStorage is not what a new session restores.
    localStorage.setItem(RANGE_KEY, JSON.stringify({ start: iso(-30), end: '2026-12-10' }));
    sessionStorage.removeItem(SESSION_END_KEY);
    unmountFarmMap();
    c.remove();
    drawn.length = 0;
    c = await mount();
    click(c, 'map-layer-heat');
    expect(c.querySelector('[data-testid="map-range-start"]').value).toBe(iso(-30));
    expect(c.querySelector('[data-testid="map-range-end"]').value).toBe(getLocalTodayStr());
    click(c, 'map-range-reset');
    expect(localStorage.getItem(RANGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBeNull();
    expect(c.querySelector('[data-testid="map-range-start"]').value).toBe(defaultMapWindow(getLocalTodayStr()).start);
    expect(c.querySelector('[data-testid="map-range-end"]').value).toBe(getLocalTodayStr());
    // Same noon default in the default range (Tim card t2166s8658): 20 → 21.
    expect(byName('Pad 05').popup.textContent).toContain('Counted days: 21');
  });

  it('start after end shows a short message, paints no heat and does not throw', async () => {
    const c = await mount();
    click(c, 'map-layer-heat');
    const start = c.querySelector('[data-testid="map-range-start"]');
    start.value = iso(5);
    start.dispatchEvent(new Event('change'));
    expect(c.querySelector('[data-testid="map-heat-message"]').textContent).toMatch(/start date is after the end date/);
    expect(drawn.every(l => l.style.fill === false)).toBe(true);
    expect(c.querySelectorAll('[data-testid="map-legend-item"]')).toHaveLength(0);
  });

  it('the Normal layer ignores the range', async () => {
    setCustomMapRange(iso(5), iso(1));
    const c = await mount();
    for (const l of drawn) expect(l.style).toEqual(NORMAL_STYLE);
    expect(c.querySelector('[data-testid="map-heat-message"]').textContent).toBe('');
  });
});

describe('#526 per-device persistence', () => {
  it('remembers the last layer across a new mount, and Normal clears the key', async () => {
    let c = await mount();
    click(c, 'map-layer-bale');
    expect(localStorage.getItem(LAYER_KEY)).toBe('bale');
    unmountFarmMap();
    c.remove();
    markers.length = 0;
    drawn.length = 0;
    c = await mount();
    expect(c.querySelector('[data-testid="map-layer-bale"]').getAttribute('aria-pressed')).toBe('true');
    expect(liveMarkers().filter(m => m.opts.title)).toHaveLength(10);
    click(c, 'map-layer-normal');
    expect(localStorage.getItem(LAYER_KEY)).toBeNull();
  });

  it('heat-state ignores junk in storage', () => {
    localStorage.setItem(LAYER_KEY, 'sideways');
    localStorage.setItem(RANGE_KEY, '{"start":"nope"}');
    expect(getMapLayer()).toBe('normal');
    expect(currentMapRange(getLocalTodayStr()).isDefault).toBe(true);
    setMapLayer('heat');
    expect(getMapLayer()).toBe('heat');
    setCustomMapRange('2026-01-01', '2026-02-01');
    // Same session: the To just picked is the end. A new session ignores the saved end.
    expect(currentMapRange()).toEqual({ start: '2026-01-01', end: '2026-02-01', isDefault: false });
    sessionStorage.removeItem(SESSION_END_KEY);
    expect(currentMapRange()).toEqual({ start: '2026-01-01', end: getLocalTodayStr(), isDefault: false });
    resetMapRange();
    expect(currentMapRange().isDefault).toBe(true);
    expect(currentMapRange().end).toBe(getLocalTodayStr());
  });
});
