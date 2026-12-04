/** @file Full-screen map overlay for picking a paddock or dropping a todo pin. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getById, update } from '../../data/store.js';
import { getActiveFarmId } from '../../data/store.js';
import { loadLeaflet } from './leaflet-loader.js';
import { findLocationAtPoint, locationHasPerimeter } from '../../utils/geo.js';
import { addPaddockLabel } from './labels.js';
import { paddockPopup } from './paddock-facts.js';
import * as TodoEntity from '../../entities/todo.js';

const OVERLAY_ID = 'map-picker-overlay';

export const TASK_MAP_MODE_PADDOCK = 'paddock';
export const TASK_MAP_MODE_SELECT_LOCATION = 'selectLocation';

export function pinHasCoords(pin) {
  if (pin == null) return false;
  const lat = pin.lat;
  const lng = pin.lng;
  if (lat == null || lng == null || lat === '' || lng === '') return false;
  return Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
}

/** Task picker: open in Select Location when a point already exists; otherwise Paddock. */
export function initialTaskMapMode(pin) {
  return pinHasCoords(pin) ? TASK_MAP_MODE_SELECT_LOCATION : TASK_MAP_MODE_PADDOCK;
}

/** A pin inside a paddock attaches (or replaces) that paddock; a pin outside keeps the previous one. */
export function locationIdAfterPinDrop(hitLocationId, previousLocationId) {
  return hitLocationId || previousLocationId || null;
}

/**
 * Interpret a Use current location attempt.
 * Missing geolocation → map.noGps; permission/timeout/other error → map.gpsDenied;
 * accuracy > 50 m still succeeds, with an approximate hint.
 */
export function interpretCurrentLocationResult({ hasGeolocation, error, coords } = {}) {
  if (!hasGeolocation) {
    return { ok: false, hintKey: 'map.noGps', pin: null, approximate: false, meters: null };
  }
  if (error) {
    return { ok: false, hintKey: 'map.gpsDenied', pin: null, approximate: false, meters: null };
  }
  const lat = coords?.latitude;
  const lng = coords?.longitude;
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    return { ok: false, hintKey: 'map.gpsDenied', pin: null, approximate: false, meters: null };
  }
  const accuracy = coords.accuracy;
  const approximate = typeof accuracy === 'number' && accuracy > 50;
  return {
    ok: true,
    pin: { lat: Number(lat), lng: Number(lng) },
    approximate,
    meters: approximate ? Math.round(accuracy) : null,
    hintKey: approximate ? 'todos.gpsApproximate' : null,
  };
}

function defaultCenter() {
  const farmId = getActiveFarmId();
  const farm = farmId ? getById('farms', farmId) : getAll('farms')[0];
  if (farm?.latitude != null && farm?.longitude != null) {
    return [farm.latitude, farm.longitude];
  }
  const withCentroid = getAll('locations').find((l) => l.centroidLat != null && l.centroidLng != null);
  if (withCentroid) return [withCentroid.centroidLat, withCentroid.centroidLng];
  return [35.2271, -80.8431];
}

function polygonStyle(on, blocked) {
  if (blocked) {
    return { color: '#868e96', weight: 2, fillOpacity: 0.2, fillColor: '#adb5bd' };
  }
  if (on) {
    return { color: '#f5c518', weight: 3, fillOpacity: 0.45, fillColor: '#f5c518' };
  }
  return { color: '#2f9e44', weight: 2, fillOpacity: 0.28, fillColor: '#69db7c' };
}

function paintLocations(L, map, locations, styleFor, onPick) {
  const layers = [];
  for (const loc of locations) {
    if (!loc.geojson) continue;
    const layer = L.geoJSON(loc.geojson, { style: () => styleFor(loc.id) });
    layer.on('click', (e) => onPick(loc.id, e));
    layer.bindPopup(paddockPopup(loc));
    layer.addTo(map);
    addPaddockLabel(L, map, loc);
    layers.push({ id: loc.id, layer });
  }
  return {
    restyle() {
      for (const { id, layer } of layers) layer.setStyle(styleFor(id));
    },
  };
}

export function closeMapPicker() {
  document.getElementById(OVERLAY_ID)?.remove();
}

export async function openLocationMapPicker(opts = {}) {
  closeMapPicker();
  const mode = opts.mode || 'pick';
  const multi = mode === 'multi';
  const allowModeToggle = opts.allowModeToggle === true;
  const filter = opts.filter || ((l) => !l.archived && l.type === 'land');
  let selectedId = opts.selectedId || null;
  const selectedIds = new Set(opts.selectedIds || []);
  const blockedIds = new Set(multi ? (opts.blockedIds || []) : []);
  let pin = pinHasCoords(opts.pin) ? { lat: Number(opts.pin.lat), lng: Number(opts.pin.lng) } : null;
  let uiMode = allowModeToggle ? initialTaskMapMode(pin) : null;
  let marker = null;
  let map = null;
  let Lref = null;
  let locations = [];
  let painted = null;

  const overlay = el('div', { id: OVERLAY_ID, className: 'map-picker-overlay', 'data-testid': 'map-picker' });
  const toolbar = el('div', { className: 'farm-map-toolbar' });
  const canvas = el('div', { className: 'farm-map-canvas', id: 'map-picker-canvas' });
  const hint = el('div', { className: 'farm-map-hint', 'data-testid': 'map-picker-hint' });
  overlay.appendChild(toolbar);
  overlay.appendChild(hint);
  overlay.appendChild(canvas);
  document.body.appendChild(overlay);

  function isSelectLocation() {
    return allowModeToggle ? uiMode === TASK_MAP_MODE_SELECT_LOCATION : mode === 'pin';
  }

  function isPaddockPick() {
    return allowModeToggle ? uiMode === TASK_MAP_MODE_PADDOCK : mode === 'pick';
  }

  function modeHint() {
    if (allowModeToggle) {
      return isSelectLocation()
        ? 'Tap the map to drop a pin. If you tap inside a paddock it will also attach that location.'
        : 'Tap a paddock outline to select it.';
    }
    return mode === 'pin'
      ? 'Tap the map to drop a pin. If you tap inside a paddock it will also attach that location.'
      : (multi ? t('event.locationPicker.mapHint') : 'Tap a paddock outline to select it.');
  }

  function setUiMode(next) {
    if (!allowModeToggle || uiMode === next) return;
    uiMode = next;
    hint.textContent = modeHint();
    painted?.restyle();
    renderToolbar();
  }

  function placePin(lat, lng, hitLocationId, { fly = false, hintText } = {}) {
    selectedId = locationIdAfterPinDrop(hitLocationId, selectedId);
    pin = { lat, lng };
    if (map && Lref) {
      if (marker) marker.setLatLng([lat, lng]);
      else marker = Lref.marker([lat, lng]).addTo(map);
      if (fly) map.setView([lat, lng], 17);
      painted?.restyle();
    }
    hint.textContent = hintText ?? (selectedId
      ? `Pin dropped in ${getById('locations', selectedId)?.name || 'paddock'}`
      : 'Pin dropped (no paddock under this point)');
    renderToolbar();
  }

  function clearPin() {
    pin = null;
    if (marker) {
      marker.remove();
      marker = null;
    }
    hint.textContent = modeHint();
    renderToolbar();
  }

  function useCurrentLocation() {
    const hasGeolocation = typeof navigator !== 'undefined' && Boolean(navigator.geolocation);
    if (!hasGeolocation) {
      const result = interpretCurrentLocationResult({ hasGeolocation: false });
      hint.textContent = t(result.hintKey);
      return;
    }
    navigator.geolocation.getCurrentPosition((pos) => {
      const result = interpretCurrentLocationResult({ hasGeolocation: true, coords: pos.coords });
      if (!result.ok) {
        hint.textContent = t(result.hintKey);
        return;
      }
      const hit = findLocationAtPoint(locations, result.pin.lat, result.pin.lng);
      const approxHint = result.approximate
        ? t('todos.gpsApproximate', { meters: result.meters })
        : undefined;
      placePin(result.pin.lat, result.pin.lng, hit?.id || null, { fly: true, hintText: approxHint });
    }, () => {
      hint.textContent = t('map.gpsDenied');
    }, { enableHighAccuracy: true, timeout: 12000 });
  }

  function confirmTaskDraft() {
    opts.onConfirm?.({
      locationId: selectedId || null,
      pin: pinHasCoords(pin) ? { lat: pin.lat, lng: pin.lng } : null,
    });
    closeMapPicker();
  }

  function renderToolbar() {
    clear(toolbar);
    const defaultTitle = mode === 'pin' ? 'Drop a pin' : (multi ? 'Pick paddocks' : 'Pick a paddock');
    const titleRow = el('div', { className: 'farm-map-title-row' });
    titleRow.appendChild(el('div', { className: 'farm-map-title' }, [opts.title || defaultTitle]));
    if (allowModeToggle) {
      const modes = el('div', { className: 'map-mode-toggle', role: 'group', 'aria-label': 'Map mode' });
      modes.appendChild(el('button', {
        type: 'button',
        className: `fp${uiMode === TASK_MAP_MODE_PADDOCK ? ' active' : ''}`,
        'data-testid': 'map-mode-paddock',
        'aria-pressed': String(uiMode === TASK_MAP_MODE_PADDOCK),
        onClick: () => setUiMode(TASK_MAP_MODE_PADDOCK),
      }, [t('todos.mapModePaddock')]));
      modes.appendChild(el('button', {
        type: 'button',
        className: `fp${uiMode === TASK_MAP_MODE_SELECT_LOCATION ? ' active' : ''}`,
        'data-testid': 'map-mode-select-location',
        'aria-pressed': String(uiMode === TASK_MAP_MODE_SELECT_LOCATION),
        onClick: () => setUiMode(TASK_MAP_MODE_SELECT_LOCATION),
      }, [t('todos.mapModeSelectLocation')]));
      titleRow.appendChild(modes);
    }
    toolbar.appendChild(titleRow);
    const actions = el('div', { className: 'farm-map-actions' });
    if (allowModeToggle && isSelectLocation()) {
      actions.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        'data-testid': 'map-use-current-location',
        onClick: useCurrentLocation,
      }, [t('todos.useCurrentLocation')]));
      if (pinHasCoords(pin)) {
        actions.appendChild(el('button', {
          type: 'button',
          className: 'btn btn-outline btn-sm',
          'data-testid': 'map-clear-pin',
          onClick: clearPin,
        }, [t('todos.clearPin')]));
      }
    }
    actions.appendChild(el('button', { className: 'btn btn-outline btn-sm', onClick: closeMapPicker }, ['Cancel']));
    if (multi) {
      const count = selectedIds.size;
      actions.appendChild(el('button', {
        className: 'btn btn-green btn-sm',
        disabled: count === 0,
        'data-testid': 'map-picker-use',
        onClick: () => {
          if (!selectedIds.size) return;
          opts.onSelect?.([...selectedIds]);
          closeMapPicker();
        },
      }, [count === 1
        ? t('event.locationPicker.usePaddock')
        : t('event.locationPicker.usePaddocks', { count })]));
    } else if (allowModeToggle) {
      const canConfirm = Boolean(selectedId || pinHasCoords(pin));
      actions.appendChild(el('button', {
        className: 'btn btn-green btn-sm',
        disabled: !canConfirm,
        'data-testid': 'map-picker-confirm',
        onClick: () => {
          if (!canConfirm) return;
          confirmTaskDraft();
        },
      }, [isSelectLocation() ? 'Use point' : 'Use paddock']));
    } else if (mode === 'pick') {
      actions.appendChild(el('button', {
        className: 'btn btn-green btn-sm',
        disabled: !selectedId,
        onClick: () => {
          if (!selectedId) return;
          opts.onSelect?.(selectedId);
          closeMapPicker();
        },
      }, ['Use paddock']));
    } else {
      actions.appendChild(el('button', {
        className: 'btn btn-green btn-sm',
        disabled: !pin,
        onClick: () => {
          if (!pin) return;
          if (opts.todoId) {
            update('todos', opts.todoId, {
              pointLat: pin.lat,
              pointLng: pin.lng,
              locationId: selectedId || getById('todos', opts.todoId)?.locationId || null,
            }, TodoEntity.validate, TodoEntity.toSupabaseShape, 'todos');
          }
          opts.onPin?.(pin);
          closeMapPicker();
        },
      }, ['Save pin']));
    }
    toolbar.appendChild(actions);
  }

  hint.textContent = modeHint();
  renderToolbar();

  const L = await loadLeaflet();
  Lref = L;
  map = L.map(canvas, { zoomControl: true }).setView(defaultCenter(), 15);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles © Esri',
    maxZoom: 19,
  }).addTo(map);

  locations = getAll('locations').filter(filter);
  const drawn = locations.filter(locationHasPerimeter);
  function styleFor(id) {
    return polygonStyle(multi ? selectedIds.has(id) : id === selectedId, blockedIds.has(id));
  }
  painted = paintLocations(L, map, drawn, styleFor, (id, e) => {
    if (multi) {
      if (blockedIds.has(id)) {
        const reason = opts.blockedReasons?.[id];
        if (reason) hint.textContent = reason;
        return;
      }
      if (selectedIds.has(id)) selectedIds.delete(id);
      else selectedIds.add(id);
      painted.restyle();
      hint.textContent = getById('locations', id)?.name || t('event.locationPicker.mapHint');
      renderToolbar();
      return;
    }
    if (allowModeToggle && isSelectLocation()) {
      const latlng = e?.latlng;
      if (latlng) placePin(latlng.lat, latlng.lng, id);
      else {
        selectedId = id;
        painted.restyle();
        renderToolbar();
      }
      return;
    }
    selectedId = id;
    if (isPaddockPick()) {
      painted.restyle();
      hint.textContent = getById('locations', id)?.name || 'Selected';
      renderToolbar();
    }
  });

  if (drawn.length) {
    const group = L.featureGroup(drawn.map((loc) => L.geoJSON(loc.geojson)));
    try { map.fitBounds(group.getBounds().pad(0.15)); } catch { /* no valid bounds (degenerate geometry): keep the default view */ }
  }

  if (pinHasCoords(pin)) {
    marker = L.marker([pin.lat, pin.lng]).addTo(map);
  } else if (!allowModeToggle && mode === 'pin') {
    const existing = opts.todoId ? getById('todos', opts.todoId) : null;
    if (existing?.pointLat != null && existing?.pointLng != null) {
      pin = { lat: existing.pointLat, lng: existing.pointLng };
      selectedId = existing.locationId || selectedId || null;
      marker = L.marker([pin.lat, pin.lng]).addTo(map);
    }
  }

  if (allowModeToggle || mode === 'pin') {
    map.on('click', (e) => {
      if (allowModeToggle && !isSelectLocation()) return;
      if (!allowModeToggle && mode !== 'pin') return;
      const hit = findLocationAtPoint(locations, e.latlng.lat, e.latlng.lng);
      placePin(e.latlng.lat, e.latlng.lng, hit?.id || null);
    });
  }

  requestAnimationFrame(() => map.invalidateSize());
}

export function mapPickButton(selectEl, extra = {}) {
  return el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    'data-testid': extra.testId || 'map-pick-button',
    onClick: () => openLocationMapPicker({
      selectedId: selectEl?.value || extra.selectedId || null,
      title: extra.title || 'Pick a paddock',
      onSelect: (id) => {
        if (selectEl) {
          selectEl.value = id;
          selectEl.dispatchEvent(new Event('change'));
        }
        extra.onSelect?.(id);
      },
    }),
  }, ['Map']);
}
