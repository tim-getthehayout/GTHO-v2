/**
 * @file Nutrient Flow popup AUDs (Tim t2463u; brief design-scratch/NUTRIENT_FLOW_POPUP_AUDS_2026-12-14.md §5, A1–A9).
 * Screen-level: fake Leaflet and a seeded store, as map-4-imported-screen.test.js. The AUDs on the acreage line
 * are computeLocationMetrics(location, same window).auds, so every expectation is built from that reference.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readMainCssSource } from '../helpers/main-css-source.js';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/map-heat.js';
import '../../src/calcs/bale-grazed.js';
import '../../src/calcs/imported-fertility.js';
import { _reset, add, getAll } from '../../src/data/store.js';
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
import * as BatchEntity from '../../src/entities/batch.js';
import * as FeedEntryEntity from '../../src/entities/event-feed-entry.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { homeDmiCtxFromStore } from '../../src/features/dashboard/home-dmi.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import { setUnitSystem } from '../../src/utils/preferences.js';
import { TOOL_VERSION } from '../../src/features/connector/server/config.js';
import { setMapIntent } from '../../src/features/map/intent.js';
import { renderFarmMapScreen, unmountFarmMap } from '../../src/features/map/index.js';
import { setMapLayer, setCustomMapRange, currentMapRange, clearMapHeatPrefs } from '../../src/features/map/heat-state.js';

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-000000075a01';
const FARM = '00000000-0000-4000-8000-000000075a02';
const GROUP = '00000000-0000-4000-8000-000000075a03';
const FT = '00000000-0000-4000-8000-000000075a04';
const BATCH = '00000000-0000-4000-8000-000000075a05';
const BATCH_NO_WEIGHT = '00000000-0000-4000-8000-000000075a06';
const iso = (offset) => {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
const id = (kind, i) => '00000000-0000-4000-8000-000000075' + kind + String(i).padStart(2, '0');
const square = (i) => ({
  type: 'Polygon',
  coordinates: [[[-80 + i * 0.01, 35], [-80 + i * 0.01 + 0.005, 35], [-80 + i * 0.01 + 0.005, 35.005], [-80 + i * 0.01, 35.005], [-80 + i * 0.01, 35]]],
});

const FULL = 0; const PARTIAL = 1; const UNKNOWN = 2; const ZERO = 3; const STORED = 4; const NOACRE = 5; const CROP = 6;
const NAMES = ['Full pad', 'Partial pad', 'Unknown pad', 'Zero pad', 'Stored pad', 'Noacre pad', 'Crop pad'];
// 4 ha is 9.9 acres. 100 head x 450 kg is 99.2 AU, so 14 grazed days are 1,388.9 AUDs (a fraction above .5, over 1,000).
const ACRES = '9.9 acres';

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
  add('feedTypes', FeedTypeEntity.create({ id: FT, operationId: OP, name: 'Round bale', category: 'other', unit: 'bale' }),
    FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({
    id: BATCH, operationId: OP, feedTypeId: FT, name: 'Hay batch', quantity: 20, remaining: 20, unit: 'bale', weightPerUnitKg: 500, dmPct: 90,
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  // §13.11: hay with no check on a closed stay counts as eaten, so the unknown-hay stays use a batch with no weight / DM.
  add('batches', BatchEntity.create({
    id: BATCH_NO_WEIGHT, operationId: OP, feedTypeId: FT, name: 'Unweighed hay', quantity: 20, remaining: 20, unit: 'bale',
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  const mk = (i, over = {}) => add('locations', LocationEntity.create({
    id: id('c', i), operationId: OP, farmId: FARM, name: NAMES[i], type: 'land', landUse: 'pasture', areaHectares: 4, geojson: square(i), ...over,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  /** A closed graze event on location i from offset open to offset close; opts.noPasture marks a flagged-only stay. */
  const graze = (i, open, close, { head = 100, noPasture = false, hayOn = null } = {}) => {
    add('events', EventEntity.create({ id: id('e', i), operationId: OP, farmId: FARM, dateIn: iso(open), dateOut: iso(close) }),
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', PwEntity.create({
      id: id('p', i), operationId: OP, eventId: id('e', i), locationId: id('c', i), dateOpened: iso(open), dateClosed: iso(close), areaPct: 100, noPasture,
    }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
    add('eventGroupWindows', GwEntity.create({
      id: id('g', i), operationId: OP, eventId: id('e', i), groupId: GROUP, dateJoined: iso(open), dateLeft: iso(close), headCount: head, avgWeightKg: 450,
    }), GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows');
    // Hay with no bale weight or DM: that day's stored share cannot be known, so its AU-days are left out.
    if (hayOn != null) {
      add('eventFeedEntries', FeedEntryEntity.create({
        operationId: OP, eventId: id('e', i), batchId: BATCH_NO_WEIGHT, locationId: id('c', i), date: iso(hayOn), time: '00:00', quantity: 2,
      }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
    }
  };
  mk(FULL); graze(FULL, -60, -46);
  mk(PARTIAL); graze(PARTIAL, -30, -28, { head: 10, hayOn: -29 });
  mk(UNKNOWN); graze(UNKNOWN, -20, -19, { head: 10, hayOn: -20 });
  mk(ZERO);
  mk(STORED); graze(STORED, -15, -12, { head: 10, noPasture: true });
  mk(NOACRE, { areaHectares: null }); graze(NOACRE, -10, -7, { head: 40 });
  mk(CROP, { landUse: 'crop' }); graze(CROP, -6, -3, { head: 10 });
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
const resolve = (popup) => (typeof popup === 'function' ? popup() : popup);
const popupOf = (i) => resolve(drawn.find(l => resolve(l.popup).textContent.includes(NAMES[i])).popup);
const acreage = (i) => popupOf(i).querySelector('[data-testid="map-popup-acreage"]');
/** The reference: the Locations loop over the map's own window. */
function reference(i, range = currentMapRange()) {
  const loc = getAll('locations').find(l => l.id === id('c', i));
  return computeLocationMetrics(loc, {
    ...homeDmiCtxFromStore(), locations: getAll('locations'), windowStart: range.start, windowEnd: range.end, today: getLocalTodayStr(),
  });
}
const whole = (n) => Math.round(n).toLocaleString('en-US');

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

describe('Nutrient Flow popup AUDs: the acreage line', () => {
  it('A1 format: "<acres> · <n> AUDs", whole number with a thousands separator, rounded half up', async () => {
    setMapLayer('imported');
    await mount();
    const ref = reference(FULL);
    expect(ref.auds).toBeGreaterThanOrEqual(1000);
    expect(ref.auds % 1).toBeGreaterThanOrEqual(0.5);
    expect(acreage(FULL).textContent).toBe(ACRES + ' · ' + whole(ref.auds) + ' AUDs');
    expect(acreage(FULL).textContent).toMatch(/^9\.9 acres · 1,\d{3} AUDs$/);
    expect(whole(ref.auds)).toBe(String(Math.floor(ref.auds) + 1).replace(/^(\d)(\d{3})$/, '$1,$2'));
  });

  it('A1 metric: " ha · "', async () => {
    setUnitSystem('metric');
    setMapLayer('imported');
    await mount();
    expect(acreage(FULL).textContent).toMatch(/^4(\.0)? ha · 1,\d{3} AUDs$/);
    expect(acreage(FULL).textContent.endsWith(' · ' + whole(reference(FULL).auds) + ' AUDs')).toBe(true);
  });

  it('A2 partial: unknown-hay days left out show "(partial)"; a fully known paddock has none', async () => {
    setMapLayer('imported');
    await mount();
    const ref = reference(PARTIAL);
    expect([ref.audsKnown, ref.audsPartial]).toEqual([true, true]);
    expect(acreage(PARTIAL).textContent).toBe(ACRES + ' · ' + whole(ref.auds) + ' AUDs (partial)');
    expect(acreage(PARTIAL).textContent.endsWith(' AUDs' + t('locations.partial'))).toBe(true);
    expect(acreage(FULL).textContent).not.toContain('(partial)');
  });

  it('A3 unknown: every AU-day left out shows "— AUDs", not "0 AUDs"', async () => {
    setMapLayer('imported');
    await mount();
    const ref = reference(UNKNOWN);
    expect([ref.audsKnown, ref.auds]).toEqual([false, null]);
    expect(acreage(UNKNOWN).textContent).toBe(ACRES + ' · \u2014 AUDs');
    expect(acreage(UNKNOWN).textContent).not.toContain('0 AUDs');
  });

  it('A4 zero: a paddock never grazed, and a flagged-only (100% stored feed) stay, each show "0 AUDs"', async () => {
    setMapLayer('imported');
    await mount();
    for (const i of [ZERO, STORED]) {
      const ref = reference(i);
      expect([ref.auds, ref.audsKnown, ref.audsPartial]).toEqual([0, true, false]);
      expect(acreage(i).textContent).toBe(ACRES + ' · 0 AUDs');
    }
  });

  it('A5 no acreage: "No acreage · <n> AUDs", and the Total line still ends " · No acreage"', async () => {
    setMapLayer('imported');
    await mount();
    const ref = reference(NOACRE);
    expect(ref.auds).toBeGreaterThan(0);
    expect(acreage(NOACRE).textContent).toBe('No acreage · ' + whole(ref.auds) + ' AUDs');
    const lines = [...popupOf(NOACRE).querySelectorAll('div')].map(d => d.textContent);
    const total = lines.find(l => l.startsWith('Net-'));
    expect(total.endsWith(' · No acreage')).toBe(true);
    // An ineligible paddock keeps its "Not a pasture" line and also gets the AUDs on the acreage line.
    expect(popupOf(CROP).textContent).toContain('Not a pasture or mixed-use paddock');
    expect(acreage(CROP).textContent).toBe(ACRES + ' · ' + whole(reference(CROP).auds) + ' AUDs');
  });

  it('A6 period = the NPK window: a custom range follows computeLocationMetrics for that range, not the 12-month default', async () => {
    const defaultText = (() => whole(reference(FULL).auds))();
    setCustomMapRange(iso(-70), iso(-55));
    setMapLayer('imported');
    await mount();
    const range = currentMapRange();
    expect(range.isDefault).toBe(false);
    const custom = reference(FULL, range);
    expect(whole(custom.auds)).not.toBe(defaultText);
    expect(acreage(FULL).textContent).toBe(ACRES + ' · ' + whole(custom.auds) + ' AUDs');
    // Paddocks grazed after the custom range are a known 0 for it.
    expect(acreage(PARTIAL).textContent).toBe(ACRES + ' · 0 AUDs');
  });

  it('A6 default range: the last 12 months through today', async () => {
    setMapLayer('imported');
    await mount();
    expect(currentMapRange().isDefault).toBe(true);
    expect(acreage(FULL).textContent).toBe(ACRES + ' · ' + whole(reference(FULL, currentMapRange()).auds) + ' AUDs');
  });

  it('A7 scope: Normal, Pasture heat, Bale-grazing top 10 and Bale-grazed popups keep the plain acreage line', async () => {
    for (const layer of ['normal', 'heat', 'bale', 'bale_fed']) {
      drawn = [];
      document.body.innerHTML = '';
      setMapLayer(layer);
      await mount();
      // Normal is an HTML string; the heat popups are DOM nodes.
      const txt = drawn.map(l => { const v = resolve(l.popup); return typeof v === 'string' ? v : v.textContent; }).join('\n');
      expect(txt).toContain(NAMES[FULL]);
      expect(txt).not.toContain('AUDs');
      for (const l of drawn) {
        const v = resolve(l.popup);
        if (typeof v === 'string') expect(v).not.toContain('map-popup-acreage');
        else expect(v.querySelector('[data-testid="map-popup-acreage"]')).toBeNull();
      }
      unmountFarmMap();
    }
  });

  it('A7 empty range: Nutrient Flow keeps the plain acreage line (no AUDs)', async () => {
    setCustomMapRange(iso(-1), iso(-30));
    setMapLayer('imported');
    await mount();
    const node = popupOf(FULL);
    expect(node.textContent).not.toContain('AUDs');
    expect(node.querySelector('[data-testid="map-popup-acreage"]')).toBeNull();
    expect([...node.querySelectorAll('div')][0].textContent).toBe(ACRES);
  });

  it('A8 hover: the definition sentence; partial adds the partial reason; known paddocks have no reason', async () => {
    setMapLayer('imported');
    await mount();
    const def = t('event.detailAudsDefinition');
    expect(acreage(FULL).title).toBe(def);
    expect(acreage(PARTIAL).title.startsWith(def)).toBe(true);
    expect(acreage(PARTIAL).title).toContain(t('event.audsPartial'));
    expect(acreage(PARTIAL).title).not.toContain('..');
    expect(acreage(UNKNOWN).title.startsWith(def)).toBe(true);
    // Design ruling 4: each part is a full sentence ending in exactly one period, joined by a single space.
    expect(acreage(PARTIAL).title).toBe(
      'Animal-unit days supported by pasture forage; stored-feed share excluded. Partial: some days had stored feed that could not be measured, so those AU-days are not counted.',
    );
    expect(acreage(PARTIAL).title).not.toContain('..');
    for (const i of [FULL, PARTIAL, UNKNOWN]) {
      for (const part of [t('event.detailAudsDefinition'), t('event.audsPartial'), t('event.dmiHayNotCounted')]) {
        expect(part).toMatch(/[^.\s]\.$/);
      }
      expect(acreage(i).title).not.toMatch(/\.\.| {2}/);
    }
  });

  it('A8 i18n: the three new keys exist in en.json and the partial suffix reuses locations.partial', () => {
    expect(enLocale.map.imported.popupAuds).toBe('{n} AUDs');
    expect(enLocale.map.imported.popupAudsUnknown).toBe('\u2014 AUDs');
    expect(enLocale.map.imported.popupAreaAuds).toBe('{area} \u00b7 {auds}');
    expect(enLocale.locations.partial).toBe(' (partial)');
  });

  it('A9 connector display file still has no AUDs, and TOOL_VERSION is 9', () => {
    const src = readFileSync(join(process.cwd(), 'src/features/map/imported-format.js'), 'utf8');
    expect(src).not.toMatch(/AUD/);
    expect(TOOL_VERSION).toBe('16');
  });
});

describe('Nutrient Flow label width (Design ruling 2): the picker wraps instead of clipping a label', () => {
  const css = () => readMainCssSource();
  const rule = (sel) => {
    const start = css().indexOf('\n' + sel + ' {');
    if (start < 0) throw new Error('no rule ' + sel);
    return css().slice(start, css().indexOf('}', start) + 1);
  };

  it('at every width a layer button keeps its full label width and the picker wraps to a second row', () => {
    expect(rule('.farm-map-heat-picker')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule('.farm-map-heat-btn')).toMatch(/min-width:\s*max-content/);
    expect(rule('.farm-map-heat-btn')).not.toMatch(/min-width:\s*0/);
  });

  it('no truncation styling on the layer buttons or the picker: no ellipsis, no hidden overflow', () => {
    const btn = rule('.farm-map-heat-btn');
    expect(btn).not.toMatch(/text-overflow|overflow:\s*hidden/);
    expect(rule('.farm-map-heat-picker')).not.toMatch(/overflow/);
  });

  it('the short label under 420 px is the full name "Nutrient Flow", not an abbreviation', async () => {
    setMapLayer('imported');
    const c = await mount();
    const b = c.querySelector('[data-testid="map-layer-imported"]');
    expect(b.querySelector('.farm-map-heat-btn-short').textContent).toBe('Net Nutrient Flow');
    expect(b.querySelector('.farm-map-heat-btn-long').textContent).toBe('Net Nutrient Flow');
  });
});
