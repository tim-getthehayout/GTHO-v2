/**
 * @file #533 Part C (UX §23.8) — the map Bale-grazed layer: picker value `bale_fed`, MAP-2 over the shared
 * range, flat purple fill, outline-only elsewhere, legend, popup lines ("—" for null hay), per-device
 * persistence, MAP-1 / top 10 untouched. Fake Leaflet + a seeded store, as the #526 map tests do.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { readMainCssSource } from '../helpers/main-css-source.js';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import '../../src/calcs/map-heat.js';
import '../../src/calcs/bale-grazed.js';
import { _reset, add, update } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { setMapIntent } from '../../src/features/map/intent.js';
import { renderFarmMapScreen, unmountFarmMap } from '../../src/features/map/index.js';
import {
  getMapLayer, setMapLayer, setCustomMapRange, clearMapHeatPrefs, MAP_LAYERS, LAYER_KEY,
} from '../../src/features/map/heat-state.js';
import { NORMAL_STYLE } from '../../src/features/map/heat-layer.js';
import {
  baleFedStyle, baleFedPopupLines, baleFedLegendModel, hayFedValueText, BALE_FED_FILL, BALE_FED_STROKE,
} from '../../src/features/map/bale-fed-layer.js';
import { formatPerArea } from '../../src/utils/units.js';
import { computeBaleGrazed } from '../../src/calcs/bale-grazed.js';
import { loc, event, pw, gw, bales, check, ctxOf, closedBaleEvent, overlapCtx } from '../fixtures/bale-grazed-533.js';

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-0000000533aa';
const FARM = '00000000-0000-4000-8000-0000000533bb';
const iso = (offset) => {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const id = (kind, i) => `00000000-0000-4000-8000-0000000533${kind}${String(i).padStart(2, '0')}`;
const square = (i) => ({
  type: 'Polygon',
  coordinates: [[[-80 + i * 0.01, 35], [-80 + i * 0.01 + 0.005, 35], [-80 + i * 0.01 + 0.005, 35.005], [-80 + i * 0.01, 35.005], [-80 + i * 0.01, 35]]],
});

/** 0: flagged 10 days; 1: grazing only; 2: crop with a flagged window; 3: pasture, no windows. */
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
  const mk = (i, name, over = {}) => add('locations', LocationEntity.create({
    id: id('c', i), operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4, geojson: square(i), ...over,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  const window = (i, flagged) => {
    add('events', EventEntity.create({ id: id('e', i), operationId: OP, farmId: FARM, dateIn: iso(-30), dateOut: iso(-20) }),
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', PwEntity.create({
      id: id('p', i), operationId: OP, eventId: id('e', i), locationId: id('c', i), dateOpened: iso(-30), dateClosed: iso(-20), areaPct: 100, noPasture: flagged,
    }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
  };
  mk(0, 'Bale pad'); window(0, true);
  mk(1, 'Grass pad'); window(1, false);
  mk(2, 'Crop field', { landUse: 'crop' }); window(2, true);
  mk(3, 'Idle pad');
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
async function mount() {
  const c = document.createElement('div');
  document.body.appendChild(c);
  await renderFarmMapScreen(c);
  return c;
}
const click = (c, testid) => c.querySelector(`[data-testid="${testid}"]`).click();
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

describe('#533 C picker', () => {
  it('Bale-grazed follows the top 10 (Imported fertility, OI-0306, comes after it); the stored value is bale_fed and `bale` keeps meaning the top 10', async () => {
    const c = await mount();
    const buttons = [...c.querySelectorAll('button[data-testid^="map-layer-"]')].map(b => b.dataset.testid);
    expect(buttons).toEqual(['map-layer-normal', 'map-layer-heat', 'map-layer-bale', 'map-layer-bale_fed', 'map-layer-imported']);
    expect(c.querySelector('[data-testid="map-layer-bale_fed"] .farm-map-heat-btn-long').textContent).toBe('Bale-grazed');
    expect(c.querySelector('[data-testid="map-layer-bale"]').getAttribute('aria-label')).toBe('Bale-grazing top 10');
    expect(MAP_LAYERS).toEqual(['normal', 'heat', 'bale', 'bale_fed', 'imported']);
    click(c, 'map-layer-bale_fed');
    expect(localStorage.getItem(LAYER_KEY)).toBe('bale_fed');
    expect(getMapLayer()).toBe('bale_fed');
    expect(c.querySelector('[data-testid="map-layer-bale_fed"]').getAttribute('aria-pressed')).toBe('true');
    expect(c.querySelector('[data-testid="map-layer-bale"]').getAttribute('aria-pressed')).toBe('false');
  });

  it('the choice is remembered per device: a new mount opens on Bale-grazed', async () => {
    setMapLayer('bale_fed');
    const c = await mount();
    expect(c.querySelector('[data-testid="map-layer-bale_fed"]').getAttribute('aria-pressed')).toBe('true');
    expect(byName('Bale pad').style.fillColor).toBe(BALE_FED_FILL);
  });

  it('shows the shared date range on this layer', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="map-range"]').hidden).toBe(true);
    click(c, 'map-layer-bale_fed');
    expect(c.querySelector('[data-testid="map-range"]').hidden).toBe(false);
  });
});

describe('#533 C style', () => {
  it('fills only eligible paddocks with baleDays > 0: purple, dark outline, 0.75; all others outline only', async () => {
    const c = await mount();
    click(c, 'map-layer-bale_fed');
    expect(byName('Bale pad').style).toEqual({ color: '#3C3489', weight: 2, fillColor: '#534AB7', fillOpacity: 0.75 });
    for (const name of ['Grass pad', 'Idle pad', 'Crop field']) {
      const s = byName(name).style;
      expect(s).toEqual({ color: '#9C9A94', weight: 2, fill: false, fillOpacity: 0 });
    }
    expect(BALE_FED_FILL).toBe('#534AB7');
    expect(BALE_FED_STROKE).toBe('#3C3489');
  });

  it('name labels stay as on Normal (no rank badges)', async () => {
    const c = await mount();
    click(c, 'map-layer-bale_fed');
    const live = markers.filter(m => !m.removed);
    expect(live.length).toBeGreaterThan(0);
    expect(live.every(m => !m.opts.title)).toBe(true);
  });

  it('an empty range (start after end) shows the empty message and outlines everything', async () => {
    setCustomMapRange(iso(-1), iso(-10));
    const c = await mount();
    click(c, 'map-layer-bale_fed');
    expect(c.querySelector('[data-testid="map-heat-message"]').textContent).toMatch(/start date is after the end/i);
    for (const l of drawn) expect(l.style.fill).toBe(false);
    expect(c.querySelector('[data-testid="map-heat-legend"]').children).toHaveLength(0);
  });

  it('the range clips MAP-2: a window that ended before the range starts is not bale-grazed', async () => {
    setCustomMapRange(iso(-10), iso(0));
    const c = await mount();
    click(c, 'map-layer-bale_fed');
    expect(byName('Bale pad').style.fill).toBe(false);
  });
});

describe('#533 C phone label (Design 1: "Bale days", same mechanism as "Top 10 bale")', () => {
  it('Bale-grazed carries a long and a short label and keeps its full accessible name', async () => {
    const c = await mount();
    const b = c.querySelector('[data-testid="map-layer-bale_fed"]');
    expect(b.querySelector('.farm-map-heat-btn-long').textContent).toBe('Bale-grazed');
    expect(b.querySelector('.farm-map-heat-btn-short').textContent).toBe('Bale days');
    expect(b.getAttribute('aria-label')).toBe('Bale-grazed');
    const top = c.querySelector('[data-testid="map-layer-bale"]');
    expect(top.querySelector('.farm-map-heat-btn-short').textContent).toBe('Top 10 bale'); // #526 unchanged
  });

  it('CSS: the short label shows under 420 px (the same rule as Top 10 bale)', () => {
    const css = readMainCssSource();
    expect(css).toMatch(/\.farm-map-heat-btn-short\s*\{\s*display:\s*none;\s*\}/);
    const media = css.match(/@media \(max-width: 419px\)\s*\{[^}]*\.farm-map-heat-btn-long\s*\{\s*display:\s*none;\s*\}\s*\.farm-map-heat-btn-short\s*\{\s*display:\s*inline;\s*\}\s*\}/);
    expect(media, 'the 419px block that swaps long for short').toBeTruthy();
  });

  it('CSS: at narrow width the four buttons wrap to a second row; never truncate or scroll sideways', () => {
    const css = readMainCssSource();
    const blocks = [...css.matchAll(/@media \(max-width: 419px\)\s*\{([^}]*\{[^}]*\}[^}]*)\}/g)].map(m => m[1]);
    const wrap = blocks.find(b => /\.farm-map-heat-picker\s*\{[^}]*flex-wrap:\s*wrap/.test(b));
    expect(wrap, 'a 419px block that wraps the picker').toBeTruthy();
    expect(wrap).toMatch(/\.farm-map-heat-btn\s*\{[^}]*min-width:\s*max-content/); // the full label always fits its button
    const picker = css.match(/\.farm-map-heat-picker\s*\{[^}]*\}/)[0];
    expect(picker).not.toMatch(/overflow/);
    const btn = css.match(/\.farm-map-heat-btn\s*\{[^}]*\}/)[0];
    expect(btn).not.toMatch(/text-overflow|overflow:\s*hidden/);
  });
});

describe('#533 C legend', () => {
  it('two items (purple, outline) and the caption; no grey "no data" swatch', async () => {
    const c = await mount();
    click(c, 'map-layer-bale_fed');
    const legend = c.querySelector('[data-testid="map-heat-legend"]');
    expect(legend.hidden).toBe(false);
    const items = [...legend.querySelectorAll('[data-testid="map-legend-item"]')];
    expect(items.map(i => i.textContent)).toEqual(['Bale-grazed in this window', 'None in this window']);
    expect(items[0].querySelector('i').style.background).toMatch(/rgb\(83, 74, 183\)|#534ab7/i);
    expect(items[1].querySelector('i').className).toContain('farm-map-heat-chip-outline');
    expect(legend.querySelector('[data-testid="map-legend-caption"]').textContent).toBe('Where bales were fed (100% stored feed windows)');
    expect(legend.querySelector('[data-testid="map-legend-nodata"]')).toBeNull();
    expect(baleFedLegendModel({ emptyRange: true })).toEqual({ items: [], caption: '' });
  });
});

describe('#533 C popup', () => {
  it('eligible paddock: name, acres, "Bale-grazed: N days" and "Hay fed" (0 when nothing was fed); none: "0 days" and no hay line', async () => {
    const c = await mount();
    click(c, 'map-layer-bale_fed');
    const popup = text(byName('Bale pad').popup);
    expect(popup).toContain('Bale pad');
    expect(popup).toMatch(/Bale-grazed: 10 days/);
    expect(popup).toMatch(/Hay fed: 0 lb DM\/ac/);
    const none = text(byName('Grass pad').popup);
    expect(none).toContain('Bale-grazed: 0 days');
    expect(none).not.toContain('Hay fed');
  });

  it('an ineligible location keeps the Normal popup (a plain string, no bale lines)', async () => {
    const c = await mount();
    click(c, 'map-layer-bale_fed');
    const crop = byName('Crop field');
    expect(typeof crop.popup).toBe('string');
    expect(crop.popup).not.toContain('Bale-grazed');
  });

  it('units follow the farm setting and show one unit only: lb DM/ac (imperial) or kg DM/ha (metric)', () => {
    expect(hayFedValueText(106.25, 'metric')).toBe('106 kg DM/ha');
    const imperial = hayFedValueText(106.25, 'imperial');
    expect(imperial).toMatch(/^\d+ lb DM\/ac$/);
    expect(imperial).toBe(`${formatPerArea(106.25, 'weight', { unitSystem: 'imperial', decimals: 0, unitInHeader: true })} lb DM/ac`);
    expect(imperial).not.toMatch(/kg|ha/);
    expect(hayFedValueText(106.25, 'metric')).not.toMatch(/lb|ac/);
    expect(hayFedValueText(null, 'metric')).toBe('—');
  });

  it('the popup follows the operation\'s unit setting (a farm set to metric reads kg DM/ha)', async () => {
    const c = await mount();
    click(c, 'map-layer-bale_fed');
    expect(text(byName('Bale pad').popup)).toMatch(/Hay fed: 0 lb DM\/ac/);
    unmountFarmMap();
    document.body.innerHTML = '';
    installLeaflet();
    update('operations', OP, { unitSystem: 'metric' }, OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    const m = await mount();
    expect(m.querySelector('[data-testid="map-layer-bale_fed"]').getAttribute('aria-pressed')).toBe('true');
    const popup = text(byName('Bale pad').popup);
    expect(popup).toMatch(/Hay fed: 0 kg DM\/ha/);
    expect(popup).not.toMatch(/lb|\/ac/);
  });

  it('plural through i18n: "1 day", "N days", "0 days"', () => {
    const row = (n) => ({ eligible: true, baleDays: n, hayDays: 0, hayLeftOutDays: 0, hayDmPerHa: null, feedCheckNeeded: false });
    expect(baleFedPopupLines(row(1), 'metric')[0]).toBe('Bale-grazed: 1 day');
    expect(baleFedPopupLines(row(2), 'metric')[0]).toBe('Bale-grazed: 2 days');
    expect(baleFedPopupLines(row(10), 'metric')[0]).toBe('Bale-grazed: 10 days');
    expect(baleFedPopupLines(row(0), 'metric')).toEqual(['Bale-grazed: 0 days']);
    expect(enLocale.map.baleFed.popupDaysOne).toBe('Bale-grazed: 1 day');
    expect(enLocale.map.baleFed.popupDays).toBe('Bale-grazed: {n} days');
    expect(readFileSync('src/features/map/bale-fed-layer.js', 'utf8')).not.toMatch(/days?['"`]\s*\+|\+\s*['"`]\s*days?/); // no concatenation
  });

  it('empty range keeps the #526 message', async () => {
    setCustomMapRange(iso(-1), iso(-10));
    const c = await mount();
    click(c, 'map-layer-bale_fed');
    expect(c.querySelector('[data-testid="map-heat-message"]').textContent).toBe(enLocale.map.heat.emptyRange);
  });

  it('measured hay: "Hay fed: X"; no "(counted on …)" and no feed-check line', () => {
    const L1 = loc('L1');
    const row = computeBaleGrazed(L1, ctxOf({ locations: [L1], ...closedBaleEvent() }));
    expect(baleFedPopupLines(row, 'metric')).toEqual(['Bale-grazed: 10 days', 'Hay fed: 106 kg DM/ha']);
  });

  it('null hay shows "—": baleDays > 0 with no known hay day', () => {
    const L1 = loc('L1');
    const spec = closedBaleEvent();
    spec.feedEntries = [bales('ev1', 'L1', '2026-10-01', 2, { weightPerUnitKgSnapshot: null, dmPctSnapshot: null })];
    const row = computeBaleGrazed(L1, ctxOf({ locations: [L1], ...spec }));
    expect(row.hayDmPerHa).toBeNull();
    expect(baleFedPopupLines(row, 'metric')).toEqual(['Bale-grazed: 10 days', 'Hay fed: —']);
  });

  it('partial: "(counted on h of N days)" when some days are left out and some counted', () => {
    const L1 = loc('L1');
    const row = computeBaleGrazed(L1, overlapCtx({ unknown: true }));
    expect([row.hayDays, row.hayLeftOutDays, row.baleDays]).toEqual([5, 10, 15]);
    const lines = baleFedPopupLines(row, 'metric');
    // Noon default (Tim card t2166s8658, Design review comment 4335 on PR #707): the
    // untimed span gives 50, not 51, kg DM/ha.
    expect(lines[1]).toBe('Hay fed: 50 kg DM/ha (counted on 5 of 15 days)');
  });

  it('"Feed check needed" when an open event has bales out and no check', () => {
    const L1 = loc('L1');
    const spec = {
      events: [event('ev1')], paddockWindows: [pw('p1', 'ev1', 'L1', '2026-10-20')], groupWindows: [gw('w1', 'ev1', '2026-10-20')],
      feedEntries: [bales('ev1', 'L1', '2026-10-20')],
    };
    const row = computeBaleGrazed(L1, ctxOf({ locations: [L1], ...spec }));
    const lines = baleFedPopupLines(row, 'metric');
    expect(lines.at(-1)).toBe('Feed check needed');
    expect(lines).toContain('Hay fed: —');
  });

  it('no lines for an ineligible location', () => {
    expect(baleFedPopupLines(null)).toEqual([]);
    expect(baleFedPopupLines({ eligible: false, baleDays: null })).toEqual([]);
  });

  it('style helper: purple only when eligible and baleDays > 0', () => {
    expect(baleFedStyle({ eligible: true, baleDays: 1 }).fillColor).toBe('#534AB7');
    expect(baleFedStyle({ eligible: true, baleDays: 0 }).fill).toBe(false);
    expect(baleFedStyle({ eligible: false, baleDays: null }).fill).toBe(false);
    expect(baleFedStyle({ eligible: true, baleDays: 3 }, { emptyRange: true }).fill).toBe(false);
    expect(baleFedStyle(null).fill).toBe(false);
  });
});

describe('#533 C leaves #526 alone (Mg0)', () => {
  it('Normal keeps today\'s style; Pasture heat and the top 10 still paint with MAP-1', async () => {
    const c = await mount();
    for (const l of drawn) expect(l.style).toEqual(NORMAL_STYLE);
    click(c, 'map-layer-heat');
    expect(c.querySelector('[data-testid="map-layer-heat"]').getAttribute('aria-pressed')).toBe('true');
    expect(c.querySelector('[data-testid="map-legend-nodata"]')).not.toBeNull(); // heat still has its No data swatch
    click(c, 'map-layer-bale');
    expect(c.querySelector('[data-testid="map-layer-bale"]').getAttribute('aria-pressed')).toBe('true');
    expect(c.querySelector('[data-testid="map-legend-caption"]')).toBeNull();
  });

  it('the MAP-1 source files are not edited by Part C except the picker wiring', () => {
    const calc = readFileSync('src/calcs/map-heat.js', 'utf8');
    expect(calc).not.toMatch(/bale_fed|bale-grazed/i);
    const layer = readFileSync('src/features/map/heat-layer.js', 'utf8');
    expect(layer).not.toMatch(/bale_fed|baleDays/);
  });
});
