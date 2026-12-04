/**
 * @file #600 / OI-0292 slice 1 — task map Paddock / Select Location toggle,
 * Use current location, and durable pin persist. Brief
 * session_briefs/TASKS_ALL_AND_MAP_POINT_2026-12-04.md. Synthetic ids only.
 */
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { resetForms, seed, fill, OP, FARM } from '../../manual-entry-helpers.js';
import * as store from '../../../../src/data/store.js';
import { getDurableWriteReceipt } from '../../../../src/data/local-storage.js';
import * as Farm from '../../../../src/entities/farm.js';
import * as Location from '../../../../src/entities/location.js';
import * as Todo from '../../../../src/entities/todo.js';
import * as OperationMember from '../../../../src/entities/operation-member.js';
import { t } from '../../../../src/i18n/i18n.js';
import { renderTodoCard } from '../../../../src/features/todos/todo-card.js';
import { openTodoSheet } from '../../../../src/features/todos/todo-sheet.js';
import {
  openLocationMapPicker,
  closeMapPicker,
  pinHasCoords,
  initialTaskMapMode,
  locationIdAfterPinDrop,
  interpretCurrentLocationResult,
  TASK_MAP_MODE_PADDOCK,
  TASK_MAP_MODE_SELECT_LOCATION,
} from '../../../../src/features/map/picker.js';

const NORTH = 'loc-north';
const SOUTH = 'loc-south';
const TODO_WITH_PIN = 'todo-with-pin';
const INSIDE_NORTH = { lat: 35.225, lng: -80.845 };
const OUTSIDE = { lat: 35.30, lng: -80.90 };
const FARM_CENTER = [35.2271, -80.8431];

function square(lat0, lng0, d = 0.01) {
  return {
    type: 'Polygon',
    coordinates: [[
      [lng0, lat0],
      [lng0 + d, lat0],
      [lng0 + d, lat0 + d],
      [lng0, lat0 + d],
      [lng0, lat0],
    ]],
  };
}

let leaflet;
let geo;

function installLeaflet() {
  const drawn = [];
  const markers = [];
  const setViewCalls = [];
  const fitBoundsCalls = [];
  let mapClick = null;
  let lastMap = null;
  const L = {
    map: () => {
      const map = {
        setView(center, zoom) {
          setViewCalls.push({ center, zoom });
          map.center = center;
          map.zoom = zoom;
          return map;
        },
        fitBounds(bounds) { fitBoundsCalls.push(bounds); },
        on(ev, fn) { if (ev === 'click') mapClick = fn; },
        fireClick(lat, lng) { mapClick?.({ latlng: { lat, lng } }); },
        invalidateSize() {},
        remove() {},
      };
      lastMap = map;
      return map;
    },
    tileLayer: () => ({ addTo() { return this; } }),
    featureGroup: () => ({ getBounds: () => ({ pad: (n) => ({ padded: n }) }) }),
    geoJSON: (geojson, opts) => {
      const layer = {
        geojson,
        style: opts?.style,
        _clicks: [],
        on(ev, fn) { if (ev === 'click') layer._clicks.push(fn); return layer; },
        bindPopup(p) { layer.popup = p; return layer; },
        addTo() { drawn.push(layer); return layer; },
        setStyle(s) { layer.style = s; return layer; },
        fireClick(lat, lng) { for (const fn of layer._clicks) fn({ latlng: { lat, lng } }); },
      };
      return layer;
    },
    divIcon: (o) => o,
    marker: (ll, o) => {
      const m = {
        ll,
        opts: o,
        isPin: !o?.icon,
        setLatLng(next) { m.ll = Array.isArray(next) ? next : [next.lat, next.lng]; return m; },
        addTo() { markers.push(m); return m; },
        remove() { m.removed = true; const i = markers.indexOf(m); if (i >= 0) markers.splice(i, 1); },
      };
      return m;
    },
  };
  window.L = L;
  leaflet = {
    L, drawn, markers, setViewCalls, fitBoundsCalls,
    get map() { return lastMap; },
    pins() { return markers.filter((m) => m.isPin && !m.removed); },
  };
}

function seedFarmAndPaddocks() {
  store.update('farms', FARM, { latitude: FARM_CENTER[0], longitude: FARM_CENTER[1] }, Farm.validate, Farm.toSupabaseShape, 'farms');
  seed('locations', Location, {
    id: NORTH, farmId: FARM, name: 'North', type: 'land', landUse: 'pasture',
    geojson: square(35.22, -80.85, 0.01),
  });
  seed('locations', Location, {
    id: SOUTH, farmId: FARM, name: 'South', type: 'land', landUse: 'pasture',
    geojson: square(35.20, -80.85, 0.01),
  });
}

function installGeo(impl) {
  geo = { getCurrentPosition: impl || vi.fn() };
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geo });
}

function clearGeo() {
  try { delete navigator.geolocation; } catch { /* ignore */ }
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: undefined });
}

async function openTaskPicker(opts = {}) {
  await openLocationMapPicker({
    allowModeToggle: true,
    title: 'Pick a task location',
    ...opts,
  });
  return document.querySelector('[data-testid="map-picker"]');
}

const q = (root, id) => (root || document).querySelector(`[data-testid="${id}"]`);
const sheet = () => q(document, 'todo-sheet');

beforeEach(() => {
  resetForms();
  seedFarmAndPaddocks();
  installLeaflet();
  installGeo();
  vi.stubGlobal('requestAnimationFrame', (cb) => { cb(); return 1; });
});
afterEach(() => {
  closeMapPicker();
  delete window.L;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('helpers', () => {
  it('pinHasCoords rejects null, missing, and blank values', () => {
    expect(pinHasCoords(null)).toBe(false);
    expect(pinHasCoords({ lat: null, lng: null })).toBe(false);
    expect(pinHasCoords({ lat: '', lng: '' })).toBe(false);
    expect(pinHasCoords({ lat: 35.2, lng: -80.8 })).toBe(true);
  });

  it('initialTaskMapMode opens Select Location only when a point exists', () => {
    expect(initialTaskMapMode(null)).toBe(TASK_MAP_MODE_PADDOCK);
    expect(initialTaskMapMode({ lat: INSIDE_NORTH.lat, lng: INSIDE_NORTH.lng })).toBe(TASK_MAP_MODE_SELECT_LOCATION);
  });

  it('locationIdAfterPinDrop attaches a hit paddock and otherwise keeps the previous one', () => {
    expect(locationIdAfterPinDrop(NORTH, SOUTH)).toBe(NORTH);
    expect(locationIdAfterPinDrop(null, SOUTH)).toBe(SOUTH);
    expect(locationIdAfterPinDrop(null, null)).toBe(null);
  });

  it('interpretCurrentLocationResult maps missing API, errors, and accuracy', () => {
    expect(interpretCurrentLocationResult({ hasGeolocation: false }).hintKey).toBe('map.noGps');
    expect(interpretCurrentLocationResult({ hasGeolocation: true, error: { code: 1 } }).hintKey).toBe('map.gpsDenied');
    const approx = interpretCurrentLocationResult({
      hasGeolocation: true,
      coords: { latitude: 35.2, longitude: -80.8, accuracy: 80 },
    });
    expect(approx).toMatchObject({ ok: true, approximate: true, meters: 80, hintKey: 'todos.gpsApproximate' });
    const tight = interpretCurrentLocationResult({
      hasGeolocation: true,
      coords: { latitude: 35.2, longitude: -80.8, accuracy: 10 },
    });
    expect(tight).toMatchObject({ ok: true, approximate: false, hintKey: null });
  });
});

describe('#600 slice 1 task map picker', () => {
  it('1. new task opens in Paddock, fits farm paddocks, and does not request GPS', async () => {
    const overlay = await openTaskPicker({ selectedId: null, pin: null });
    expect(q(overlay, 'map-mode-paddock').getAttribute('aria-pressed')).toBe('true');
    expect(q(overlay, 'map-mode-select-location').getAttribute('aria-pressed')).toBe('false');
    expect(q(overlay, 'map-use-current-location')).toBeNull();
    expect(leaflet.fitBoundsCalls.length).toBe(1);
    expect(leaflet.setViewCalls[0].center).toEqual(FARM_CENTER);
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('2. toggle to Select Location keeps a selected paddock and has no pin until a tap', async () => {
    const overlay = await openTaskPicker({ selectedId: NORTH, pin: null });
    q(overlay, 'map-mode-select-location').click();
    expect(q(overlay, 'map-mode-select-location').getAttribute('aria-pressed')).toBe('true');
    expect(q(overlay, 'map-use-current-location')).toBeTruthy();
    expect(leaflet.pins()).toHaveLength(0);
    let confirmed = null;
    closeMapPicker();
    const overlay2 = await openTaskPicker({
      selectedId: NORTH,
      pin: null,
      onConfirm: (draft) => { confirmed = draft; },
    });
    q(overlay2, 'map-mode-select-location').click();
    // Confirm is disabled with no pin and... wait, selected paddock should enable it.
    q(overlay2, 'map-picker-confirm').click();
    expect(confirmed).toEqual({ locationId: NORTH, pin: null });
    expect(leaflet.pins()).toHaveLength(0);
  });

  it('3. a tap inside a paddock sets the pin and attaches it; a tap outside keeps the paddock', async () => {
    let confirmed = null;
    const overlay = await openTaskPicker({
      selectedId: SOUTH,
      pin: null,
      onConfirm: (draft) => { confirmed = draft; },
    });
    q(overlay, 'map-mode-select-location').click();
    leaflet.map.fireClick(INSIDE_NORTH.lat, INSIDE_NORTH.lng);
    expect(leaflet.pins()).toHaveLength(1);
    q(overlay, 'map-picker-confirm').click();
    expect(confirmed).toEqual({ locationId: NORTH, pin: { lat: INSIDE_NORTH.lat, lng: INSIDE_NORTH.lng } });

    confirmed = null;
    const overlay2 = await openTaskPicker({
      selectedId: SOUTH,
      pin: null,
      onConfirm: (draft) => { confirmed = draft; },
    });
    q(overlay2, 'map-mode-select-location').click();
    leaflet.map.fireClick(OUTSIDE.lat, OUTSIDE.lng);
    q(overlay2, 'map-picker-confirm').click();
    expect(confirmed).toEqual({ locationId: SOUTH, pin: { lat: OUTSIDE.lat, lng: OUTSIDE.lng } });
  });

  it('4. toggle back to Paddock keeps the pin; a paddock tap changes locationId and does not move it', async () => {
    let confirmed = null;
    const overlay = await openTaskPicker({
      selectedId: NORTH,
      pin: null,
      onConfirm: (draft) => { confirmed = draft; },
    });
    q(overlay, 'map-mode-select-location').click();
    leaflet.map.fireClick(INSIDE_NORTH.lat, INSIDE_NORTH.lng);
    const pinLl = leaflet.pins()[0].ll.slice();
    q(overlay, 'map-mode-paddock').click();
    expect(q(overlay, 'map-mode-paddock').getAttribute('aria-pressed')).toBe('true');
    expect(leaflet.pins()).toHaveLength(1);
    expect(q(overlay, 'map-use-current-location')).toBeNull();
    // South layer is the second painted paddock (labels also add markers; find by geojson click).
    const southLayer = leaflet.drawn.find((layer) => JSON.stringify(layer.geojson) === JSON.stringify(square(35.20, -80.85, 0.01)));
    expect(southLayer).toBeTruthy();
    southLayer.fireClick(35.205, -80.845);
    expect(leaflet.pins()[0].ll).toEqual(pinLl);
    q(overlay, 'map-picker-confirm').click();
    expect(confirmed).toEqual({
      locationId: SOUTH,
      pin: { lat: INSIDE_NORTH.lat, lng: INSIDE_NORTH.lng },
    });
  });

  it('5. Clear pin clears only the pin; Location = none on the sheet clears only location_id', async () => {
    let confirmed = null;
    const overlay = await openTaskPicker({
      selectedId: NORTH,
      pin: { lat: INSIDE_NORTH.lat, lng: INSIDE_NORTH.lng },
      onConfirm: (draft) => { confirmed = draft; },
    });
    expect(q(overlay, 'map-mode-select-location').getAttribute('aria-pressed')).toBe('true');
    q(overlay, 'map-clear-pin').click();
    expect(leaflet.pins()).toHaveLength(0);
    q(overlay, 'map-picker-confirm').click();
    expect(confirmed).toEqual({ locationId: NORTH, pin: null });

    seed('todos', Todo, {
      id: TODO_WITH_PIN, title: 'Fix fence', locationId: NORTH,
      pointLat: INSIDE_NORTH.lat, pointLng: INSIDE_NORTH.lng,
    });
    openTodoSheet(store.getById('todos', TODO_WITH_PIN));
    const root = sheet();
    expect(q(root, 'todo-pin-cue').hidden).toBe(false);
    fill(root, '[data-testid="todo-location-select"]', '', 'change');
    expect(q(root, 'todo-location-select').value).toBe('');
    expect(q(root, 'todo-pin-cue').hidden).toBe(false);
    q(root, 'todo-save-btn').click();
    const saved = store.getById('todos', TODO_WITH_PIN);
    expect(saved.locationId).toBeNull();
    expect(saved.pointLat).toBe(INSIDE_NORTH.lat);
    expect(saved.pointLng).toBe(INSIDE_NORTH.lng);
  });

  it('6. Use current location is only in Select Location; success sets the pin and was not the open default', async () => {
    geo.getCurrentPosition = vi.fn((ok) => ok({
      coords: { latitude: INSIDE_NORTH.lat, longitude: INSIDE_NORTH.lng, accuracy: 12 },
    }));
    const overlay = await openTaskPicker({ selectedId: SOUTH, pin: null });
    expect(q(overlay, 'map-use-current-location')).toBeNull();
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    q(overlay, 'map-mode-select-location').click();
    expect(q(overlay, 'map-use-current-location')).toBeTruthy();
    const viewsBefore = leaflet.setViewCalls.length;
    q(overlay, 'map-use-current-location').click();
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(geo.getCurrentPosition.mock.calls[0][2]).toEqual({ enableHighAccuracy: true, timeout: 12000 });
    expect(leaflet.pins()).toHaveLength(1);
    expect(leaflet.setViewCalls.length).toBe(viewsBefore + 1);
    let confirmed = null;
    // reopen to capture confirm after GPS in this same overlay
    q(overlay, 'map-picker-confirm').click();
    // previous open had no onConfirm; reopen a dedicated one
    const overlay2 = await openTaskPicker({
      selectedId: SOUTH,
      pin: null,
      onConfirm: (draft) => { confirmed = draft; },
    });
    q(overlay2, 'map-mode-select-location').click();
    q(overlay2, 'map-use-current-location').click();
    q(overlay2, 'map-picker-confirm').click();
    expect(confirmed).toEqual({
      locationId: NORTH,
      pin: { lat: INSIDE_NORTH.lat, lng: INSIDE_NORTH.lng },
    });
  });

  it('7. missing geolocation, denial, and timeout show the documented hint, no pin, no view change', async () => {
    clearGeo();
    const overlay = await openTaskPicker({ selectedId: NORTH, pin: null });
    q(overlay, 'map-mode-select-location').click();
    const viewsBefore = leaflet.setViewCalls.length;
    q(overlay, 'map-use-current-location').click();
    expect(q(overlay, 'map-picker-hint').textContent).toBe("This device can't share its location.");
    expect(leaflet.pins()).toHaveLength(0);
    expect(leaflet.setViewCalls.length).toBe(viewsBefore);

    closeMapPicker();
    installLeaflet();
    installGeo(vi.fn((_ok, err) => err({ code: 1, message: 'denied' })));
    const overlay2 = await openTaskPicker({ selectedId: NORTH, pin: null });
    q(overlay2, 'map-mode-select-location').click();
    const views2 = leaflet.setViewCalls.length;
    q(overlay2, 'map-use-current-location').click();
    expect(q(overlay2, 'map-picker-hint').textContent).toBe("Couldn't get your location. Check that location access is allowed.");
    expect(leaflet.pins()).toHaveLength(0);
    expect(leaflet.setViewCalls.length).toBe(views2);

    closeMapPicker();
    installLeaflet();
    installGeo(vi.fn((_ok, err) => err({ code: 3, message: 'timeout' })));
    const overlay3 = await openTaskPicker({ selectedId: NORTH, pin: null });
    q(overlay3, 'map-mode-select-location').click();
    const views3 = leaflet.setViewCalls.length;
    q(overlay3, 'map-use-current-location').click();
    expect(q(overlay3, 'map-picker-hint').textContent).toBe("Couldn't get your location. Check that location access is allowed.");
    expect(leaflet.pins()).toHaveLength(0);
    expect(leaflet.setViewCalls.length).toBe(views3);
  });

  it('8. accuracy 80 m sets the pin and the approximate hint; 10 m sets the pin without it', async () => {
    installGeo(vi.fn((ok) => ok({
      coords: { latitude: OUTSIDE.lat, longitude: OUTSIDE.lng, accuracy: 80 },
    })));
    const overlay = await openTaskPicker({ selectedId: NORTH, pin: null });
    q(overlay, 'map-mode-select-location').click();
    q(overlay, 'map-use-current-location').click();
    expect(leaflet.pins()).toHaveLength(1);
    expect(q(overlay, 'map-picker-hint').textContent).toBe(
      'Location is approximate (±80 m). You can tap the map to adjust.',
    );

    closeMapPicker();
    installLeaflet();
    installGeo(vi.fn((ok) => ok({
      coords: { latitude: OUTSIDE.lat, longitude: OUTSIDE.lng, accuracy: 10 },
    })));
    const overlay2 = await openTaskPicker({ selectedId: NORTH, pin: null });
    q(overlay2, 'map-mode-select-location').click();
    q(overlay2, 'map-use-current-location').click();
    expect(leaflet.pins()).toHaveLength(1);
    expect(q(overlay2, 'map-picker-hint').textContent).not.toContain('approximate');
  });

  it('9. sheet Save writes point and location in one runDurableWrite; the picker itself does not write', async () => {
    openTodoSheet();
    const root = sheet();
    fill(root, '[data-testid="todo-title-input"]', 'Fix the fence post');
    const addSpy = vi.spyOn(store, 'add');
    const updateSpy = vi.spyOn(store, 'update');
    const durableSpy = vi.spyOn(store, 'runDurableWrite');
    q(root, 'map-pick-button').click();
    // openLocationMapPicker is async; wait a tick for the overlay
    await Promise.resolve();
    await Promise.resolve();
    const overlay = q(document, 'map-picker');
    expect(overlay).toBeTruthy();
    q(overlay, 'map-mode-select-location').click();
    leaflet.map.fireClick(INSIDE_NORTH.lat, INSIDE_NORTH.lng);
    q(overlay, 'map-picker-confirm').click();
    expect(addSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(durableSpy).not.toHaveBeenCalled();
    expect(q(root, 'todo-location-select').value).toBe(NORTH);
    expect(q(root, 'todo-pin-cue').hidden).toBe(false);
    q(root, 'todo-save-btn').click();
    expect(durableSpy).toHaveBeenCalledTimes(1);
    const todos = store.getAll('todos');
    expect(todos).toHaveLength(1);
    expect(todos[0]).toMatchObject({
      title: 'Fix the fence post',
      locationId: NORTH,
      pointLat: INSIDE_NORTH.lat,
      pointLng: INSIDE_NORTH.lng,
    });
  });

  it('10. event / feed / amendment pickers open without the task toggle or GPS button', async () => {
    await openLocationMapPicker({
      selectedId: NORTH,
      title: 'Pick a paddock',
      onSelect: () => {},
    });
    const overlay = q(document, 'map-picker');
    expect(q(overlay, 'map-mode-paddock')).toBeNull();
    expect(q(overlay, 'map-mode-select-location')).toBeNull();
    expect(q(overlay, 'map-use-current-location')).toBeNull();
    expect(overlay.textContent).toContain('Use paddock');
  });

  it('11. card detail shows Point on map when a pin is set, plus the paddock name when location_id is set', () => {
    const withBoth = Todo.create({
      id: 'todo-card-both', operationId: OP, title: 'Both', locationId: NORTH,
      pointLat: INSIDE_NORTH.lat, pointLng: INSIDE_NORTH.lng,
    });
    const card = renderTodoCard(withBoth, false);
    expect(card.textContent).toContain('North');
    expect(card.textContent).toContain('Point on map');
    const pinOnly = Todo.create({
      id: 'todo-card-pin', operationId: OP, title: 'Pin only',
      pointLat: INSIDE_NORTH.lat, pointLng: INSIDE_NORTH.lng,
    });
    const pinCard = renderTodoCard(pinOnly, false);
    expect(pinCard.textContent).toContain('Point on map');
    expect(pinCard.textContent).not.toContain('North');
    const compact = renderTodoCard(withBoth, true);
    expect(compact.textContent).not.toContain('Point on map');
    expect(compact.textContent).not.toContain('North');
  });

  it('12. editing a task that already has a point opens the picker in Select Location with that pin', async () => {
    seed('todos', Todo, {
      id: TODO_WITH_PIN, title: 'Fix fence', locationId: NORTH,
      pointLat: INSIDE_NORTH.lat, pointLng: INSIDE_NORTH.lng,
    });
    openTodoSheet(store.getById('todos', TODO_WITH_PIN));
    const root = sheet();
    expect(q(root, 'todo-pin-cue').hidden).toBe(false);
    q(root, 'map-pick-button').click();
    await Promise.resolve();
    await Promise.resolve();
    const overlay = q(document, 'map-picker');
    expect(q(overlay, 'map-mode-select-location').getAttribute('aria-pressed')).toBe('true');
    expect(q(overlay, 'map-use-current-location')).toBeTruthy();
    expect(leaflet.pins()).toHaveLength(1);
    expect(leaflet.pins()[0].ll).toEqual([INSIDE_NORTH.lat, INSIDE_NORTH.lng]);
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('two successive edits of the same task (separate sheet opens) both persist', () => {
    seed('todos', Todo, { id: TODO_WITH_PIN, title: 'Title A', locationId: NORTH });
    const keys = [];
    const durableSpy = vi.spyOn(store, 'runDurableWrite');

    openTodoSheet(store.getById('todos', TODO_WITH_PIN));
    fill(sheet(), '[data-testid="todo-title-input"]', 'Title B');
    q(sheet(), 'todo-save-btn').click();
    expect(store.getById('todos', TODO_WITH_PIN).title).toBe('Title B');
    expect(durableSpy).toHaveBeenCalledTimes(1);
    keys.push(durableSpy.mock.calls[0][0]);

    openTodoSheet(store.getById('todos', TODO_WITH_PIN));
    fill(sheet(), '[data-testid="todo-title-input"]', 'Title C');
    q(sheet(), 'todo-save-btn').click();
    expect(store.getById('todos', TODO_WITH_PIN).title).toBe('Title C');
    expect(store.getAll('todos')).toHaveLength(1);
    expect(durableSpy).toHaveBeenCalledTimes(2);
    keys.push(durableSpy.mock.calls[1][0]);
    expect(keys[0]).not.toEqual(keys[1]);
    const parsed = keys.map((key) => JSON.parse(key));
    expect(parsed[0]).toEqual([OP, 'todo-save', parsed[0][2], 1]);
    expect(parsed[1]).toEqual([OP, 'todo-save', parsed[1][2], 1]);
    expect(typeof parsed[0][2]).toBe('string');
    expect(parsed[0][2].length).toBeGreaterThan(0);
  });

  it('a throw inside the durable write rolls back the todo and its assignments and shows the translated error', () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    seed('operationMembers', OperationMember, {
      id: 'member-alex', userId, displayName: 'Alex', email: 'alex@example.test', role: 'team_member',
    });
    seed('todos', Todo, { id: TODO_WITH_PIN, title: 'Title A', locationId: NORTH });

    openTodoSheet(store.getById('todos', TODO_WITH_PIN));
    const root = sheet();
    fill(root, '[data-testid="todo-title-input"]', 'Title B');
    q(root, `todo-assignee-${userId}`).click();

    const origAdd = store.add;
    vi.spyOn(store, 'add').mockImplementation((...args) => {
      if (args[0] === 'todoAssignments') throw new Error('forced-write-failure');
      return origAdd(...args);
    });

    q(root, 'todo-save-btn').click();
    expect(q(root, 'todo-error').textContent).toBe(t('error.generic'));
    expect(store.getById('todos', TODO_WITH_PIN).title).toBe('Title A');
    expect(store.getAll('todoAssignments')).toHaveLength(0);
    expect(store.getAll('todos')).toHaveLength(1);
  });

  it('same-key replay from one sheet open creates no duplicate', () => {
    const durableSpy = vi.spyOn(store, 'runDurableWrite');
    openTodoSheet();
    const root = sheet();
    fill(root, '[data-testid="todo-title-input"]', 'Fix the fence post');
    q(root, 'todo-save-btn').click();
    expect(durableSpy).toHaveBeenCalledTimes(1);
    const key = durableSpy.mock.calls[0][0];
    const receipt = durableSpy.mock.results[0].value;
    expect(store.getAll('todos')).toHaveLength(1);
    const createdId = store.getAll('todos')[0].id;

    const replay = store.runDurableWrite(key, () => {
      throw new Error('replay must not run the write again');
    });
    expect(replay).toEqual(receipt);
    expect(getDurableWriteReceipt(key).savedRecordId).toBe(createdId);
    expect(store.getAll('todos')).toHaveLength(1);
    expect(store.getAll('todos')[0]).toMatchObject({ id: createdId, title: 'Fix the fence post' });
  });
});
