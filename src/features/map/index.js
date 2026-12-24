/**
 * @file Farm map — view paddocks, draw a perimeter, import FieldMargin files.
 * OI-0263 Ex1+Lf-B: mounted as the Map view of Locations & Rotation; always shows
 * Back/Close; the canvas is its own stacking context so Leaflet never paints over
 * the app header or bottom nav.
 */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getById, getActiveFarmId, update } from '../../data/store.js';
import { paddockPopup, paddockHeatPopup } from './paddock-facts.js';
import { loadLeaflet } from './leaflet-loader.js';
import { mapIntent, setMapIntent } from './intent.js';
import { ringToGeojson, findLocationAtPoint, locationHasPerimeter } from '../../utils/geo.js';
import { applyLocationGeometry } from './apply-geometry.js';
import { openBoundaryImportPicker } from './import-sheet.js';
import { openLocationMapPicker } from './picker.js';
import { addPaddockLabel, addRankBadge } from './labels.js';
import { getMapLayer, setMapLayer, currentMapRange, setCustomMapRange, resetMapRange } from './heat-state.js';
import { computeHeatForMap, layerStyle, heatPopupLines } from './heat-layer.js';
import { createHeatControls } from './heat-controls.js';
import { computeBaleFedForMap, baleFedStyle, baleFedPopupLines, computeBaleNpkForMapPopup } from './bale-fed-layer.js';
import { computeImportedForMap, computeImportedAudsForMap, importedAudsLine, importedStyle, importedPopupLines } from './imported-layer.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { leaveMapView } from './map-view.js';
import * as TodoEntity from '../../entities/todo.js';

let mapInstance = null;
let mapResizeObserver = null;

/** OI-0263 Lf-B: remove the Leaflet instance when the Map view is left. */
export function unmountFarmMap() {
  if (mapResizeObserver) {
    try { mapResizeObserver.disconnect(); } catch { /* already detached */ }
    mapResizeObserver = null;
  }
  if (mapInstance) {
    try { mapInstance.remove(); } catch { /* detached container */ }
    mapInstance = null;
  }
}

function defaultCenter() {
  const farmId = getActiveFarmId();
  const farm = farmId ? getById('farms', farmId) : getAll('farms')[0];
  if (farm?.latitude != null && farm?.longitude != null) {
    return [Number(farm.latitude), Number(farm.longitude)];
  }
  const withCentroid = getAll('locations').find((l) => l.centroidLat != null && l.centroidLng != null);
  if (withCentroid) return [withCentroid.centroidLat, withCentroid.centroidLng];
  return [35.2271, -80.8431];
}

function layerBadge(layer) {
  if (layer === 'heat') return t('map.heat.pasture');
  if (layer === 'bale') return t('map.heat.baleShort');
  if (layer === 'bale_fed') return t('map.heat.baleFedShort');
  if (layer === 'imported') return t('map.controlsNutrientFlow');
  return t('map.heat.normal');
}

export async function renderFarmMapScreen(container) {
  clear(container);
  const intent = mapIntent || { mode: 'view' };
  const viewing = intent.mode === 'view';
  const wrap = el('div', {
    className: viewing ? 'farm-map-screen' : 'farm-map-screen farm-map-screen--editing',
    'data-testid': 'farm-map-screen',
  });
  const toolbar = el('div', { className: 'farm-map-toolbar' });
  const hint = el('div', { className: 'farm-map-hint' });
  const canvas = el('div', { className: 'farm-map-canvas', id: 'farm-map-canvas' });
  // Fresh view entry starts collapsed. In-memory only: a new render resets it, and a resize
  // must not keep the controls hidden, so the collapsed state is a class, not the hidden attribute.
  let controlsCollapsed = viewing;
  let activeLayer = viewing ? getMapLayer() : 'normal';
  // OI-0263 Ex1: always-visible Back/Close (PWA standalone has no browser back).
  const toggleLabel = el('span', { className: 'farm-map-controls-toggle-label' });
  const toggle = el('button', {
    type: 'button',
    className: 'farm-map-controls-toggle',
    'data-testid': 'map-controls-toggle',
    'aria-expanded': 'false',
    'aria-controls': 'farm-map-controls-panel',
    onClick: () => {
      controlsCollapsed = !controlsCollapsed;
      syncControlsToggle();
      requestAnimationFrame(() => {
        if (mapInstance && canvas.isConnected) mapInstance.invalidateSize();
      });
    },
  }, [
    toggleLabel,
    el('span', { className: 'farm-map-controls-chevron', 'aria-hidden': 'true' }),
  ]);
  const header = el('div', { className: 'farm-map-header', 'data-testid': 'farm-map-header' }, [
    el('button', {
      type: 'button',
      className: 'btn btn-outline btn-sm farm-map-back',
      'data-testid': 'farm-map-back',
      'aria-label': 'Close map and go back',
      onClick: () => leaveMapView(),
    }, ['\u2190 Back']),
    el('h1', { className: 'screen-heading farm-map-title' }, [t('map.title')]),
  ]);
  header.appendChild(toggle);
  const panel = el('div', {
    className: 'farm-map-controls-panel',
    id: 'farm-map-controls-panel',
    'data-testid': 'map-controls-panel',
  });
  panel.appendChild(toolbar);
  panel.appendChild(hint);

  function syncControlsToggle() {
    panel.classList.toggle('farm-map-controls-collapsed', controlsCollapsed);
    toggle.setAttribute('aria-expanded', controlsCollapsed ? 'false' : 'true');
    // Badge stays in both states so the line still names the view after a layer tap.
    toggleLabel.textContent = t('map.controls') + ' \u00B7 ' + layerBadge(activeLayer);
  }
  syncControlsToggle();

  wrap.appendChild(header);
  wrap.appendChild(panel);
  wrap.appendChild(canvas);
  container.appendChild(wrap);

  const L = await loadLeaflet();
  // The view may have been switched away while Leaflet loaded.
  if (!canvas.isConnected) return;
  unmountFarmMap();
  const map = L.map(canvas, { zoomControl: true }).setView(defaultCenter(), 15);
  mapInstance = map;
  // Leaflet's keyboard handler focuses the map container on mousedown without preventScroll.
  // When the expanded controls push the map down a scrolling page, that focus scrolls the page
  // between mousedown and mouseup, so the click lands beside the paddock: no popup, and the
  // view-mode map click tucks the drawer away. Keep the focus, but do not scroll the page.
  const focusMapContainer = canvas.focus.bind(canvas);
  canvas.focus = (options) => focusMapContainer({ ...options, preventScroll: true });
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles © Esri',
    maxZoom: 19,
  }).addTo(map);

  const locations = getAll('locations').filter((l) => !l.archived);
  const drawn = locations.filter(locationHasPerimeter);
  const locLayers = L.featureGroup();
  locLayers.addTo(map);
  let nameMarkers = [];
  // #526 L1: the picker is for the plain view; draw / pin modes stay Normal.
  const heatEnabled = intent.mode === 'view';
  let heatControls = null;

  /** Paint every paddock for the active layer (Normal = today's style, untouched). */
  function paintLocations() {
    locLayers.clearLayers();
    for (const m of nameMarkers) m.remove();
    nameMarkers = [];
    const range = currentMapRange();
    // #533 Part C: the Bale-grazed layer reads MAP-2; the other heat layers read MAP-1 (unchanged).
    const baleFed = activeLayer === 'bale_fed';
    // OI-0306: the Imported fertility layer reads MAP-4 (its own calc; MAP-1/2/3 untouched).
    const imported = activeLayer === 'imported';
    let heat = null;
    if (baleFed) heat = computeBaleFedForMap(locations, range);
    else if (imported) heat = computeImportedForMap(locations, range);
    else if (activeLayer !== 'normal') heat = computeHeatForMap(locations, range);
    const unitSystem = getUnitSystem();
    // Nutrient Flow popup: the period's AUDs on the acreage line (none for an empty range).
    const audsByLoc = imported && !heat.emptyRange ? computeImportedAudsForMap(drawn, range) : null;
    for (const loc of drawn) {
      const row = heat ? heat.byLocation.get(loc.id) || null : null;
      let style;
      if (baleFed) style = baleFedStyle(row, heat);
      else if (imported) style = importedStyle(row, heat || {});
      else style = layerStyle(activeLayer, row, heat || {});
      const layer = L.geoJSON(loc.geojson, { style });
      // An ineligible location on the Bale-grazed layer keeps the Normal popup (UX §23.8).
      let popup = paddockPopup(loc);
      if (heat && imported) {
        popup = paddockHeatPopup(
          loc,
          heat.emptyRange ? [] : importedPopupLines(row, unitSystem),
          audsByLoc ? importedAudsLine(audsByLoc.get(loc.id), unitSystem) : null,
        );
      } else if (heat && !(baleFed && !row?.eligible)) {
        popup = paddockHeatPopup(loc, baleFed ? baleFedPopupLines(row, unitSystem) : heatPopupLines(activeLayer, row, unitSystem, heat));
      }
      // MAP-3 is computed when the popup opens, not for every paddock on every paint.
      if (baleFed && row?.eligible && !(heat?.emptyRange) && row.baleDays > 0) {
        layer.bindPopup(() => paddockHeatPopup(loc, baleFedPopupLines(
          row, unitSystem, computeBaleNpkForMapPopup(loc, range),
        )));
      } else {
        layer.bindPopup(popup);
      }
      layer.addTo(locLayers);
      if (heat && activeLayer === 'bale' && !heat.emptyRange && row?.rank) {
        const badge = addRankBadge(L, map, loc, row.rank, row.rankColor,
          t('map.heat.rankBadge', { n: row.rank, name: loc.name }), paddockHeatPopup(loc, heatPopupLines(activeLayer, row, unitSystem, heat)));
        if (badge) nameMarkers.push(badge);
      } else {
        const label = addPaddockLabel(L, map, loc);
        if (label) nameMarkers.push(label);
      }
    }
    if (heatControls) heatControls.update({ layer: activeLayer, range, heat, unitSystem });
    // The collapsed toggle names the active layer.
    syncControlsToggle();
  }

  if (heatEnabled) {
    heatControls = createHeatControls({
      layer: activeLayer,
      onLayer: (next) => { activeLayer = next; setMapLayer(next); paintLocations(); },
      onRange: (start, end) => { if (start && end) { setCustomMapRange(start, end); paintLocations(); } },
      onReset: () => { resetMapRange(); paintLocations(); },
    });
    // Inside the controls panel, so the narrow-phone drawer can tuck it away with the toolbar and hint.
    panel.appendChild(heatControls.root);
  }
  paintLocations();
  if (drawn.length) {
    try { map.fitBounds(locLayers.getBounds().pad(0.12)); } catch { /* no valid bounds (degenerate geometry): keep the default view */ }
  }

  const draft = { ring: [], polyline: null, preview: null, marker: null, pin: null };

  function setHint(text) {
    hint.textContent = text;
  }

  function renderToolbar() {
    clear(toolbar);
    const actions = el('div', { className: 'farm-map-actions' });
    actions.appendChild(el('button', { className: 'btn btn-outline btn-sm', onClick: () => openBoundaryImportPicker() }, [t('map.import')]));
    actions.appendChild(el('button', { className: 'btn btn-outline btn-sm', onClick: locateMe }, [t('map.whereIAm')]));
    if (intent.mode === 'draw') {
      actions.appendChild(el('button', { className: 'btn btn-outline btn-sm', onClick: undoVertex }, [t('map.undo')]));
      actions.appendChild(el('button', { className: 'btn btn-green btn-sm', onClick: saveRing }, [t('map.savePerimeter')]));
    } else if (intent.mode === 'pin') {
      actions.appendChild(el('button', { className: 'btn btn-green btn-sm', onClick: savePin }, [t('map.savePin')]));
    } else {
      actions.appendChild(el('button', {
        className: 'btn btn-outline btn-sm',
        onClick: () => {
          setMapIntent({ mode: 'draw', locationId: intent.locationId || null });
          renderFarmMapScreen(container);
        },
      }, [t('map.draw')]));
    }
    toolbar.appendChild(actions);
  }

  function redrawDraft() {
    if (draft.polyline) draft.polyline.remove();
    if (draft.preview) draft.preview.remove();
    if (draft.ring.length) {
      draft.polyline = L.polyline(draft.ring.map(([lng, lat]) => [lat, lng]), { color: '#f5c518', weight: 3 }).addTo(map);
    }
    if (draft.ring.length >= 3) {
      draft.preview = L.polygon(draft.ring.map(([lng, lat]) => [lat, lng]), {
        color: '#f5c518', weight: 2, fillColor: '#f5c518', fillOpacity: 0.25,
      }).addTo(map);
    }
  }

  function undoVertex() {
    draft.ring.pop();
    redrawDraft();
  }

  function saveRing() {
    if (draft.ring.length < 3) {
      setHint(t('map.needThreeCorners'));
      return;
    }
    const geojson = ringToGeojson(draft.ring);
    let locationId = intent.locationId;
    if (!locationId) {
      const names = locations.map((l) => l.name).join('\n');
      const typed = window.prompt(`Save this perimeter onto which location?\n\n${names}`, locations[0]?.name || '');
      const match = locations.find((l) => l.name.toLowerCase() === String(typed || '').trim().toLowerCase());
      if (!match) {
        setHint(t('map.unknownLocation'));
        return;
      }
      locationId = match.id;
    }
    applyLocationGeometry(locationId, geojson, 'drawn');
    setMapIntent({ mode: 'view' });
    renderFarmMapScreen(container);
  }

  function savePin() {
    if (!draft.pin || !intent.todoId) {
      setHint(t('map.tapToPin'));
      return;
    }
    update('todos', intent.todoId, {
      pointLat: draft.pin.lat,
      pointLng: draft.pin.lng,
      locationId: draft.pin.locationId || getById('todos', intent.todoId)?.locationId || null,
    }, TodoEntity.validate, TodoEntity.toSupabaseShape, 'todos');
    setMapIntent({ mode: 'view' });
    renderFarmMapScreen(container);
  }

  function locateMe() {
    if (!navigator.geolocation) {
      setHint(t('map.noGps'));
      return;
    }
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude, longitude } = pos.coords;
      map.setView([latitude, longitude], 17);
      L.circleMarker([latitude, longitude], { radius: 8, color: '#1c7ed6', fillColor: '#4dabf7', fillOpacity: 1 }).addTo(map);
      const here = findLocationAtPoint(locations, latitude, longitude);
      setHint(here ? t('map.youAreIn').replace('{name}', here.name) : t('map.youAreOutside'));
    }, () => setHint(t('map.gpsDenied')), { enableHighAccuracy: true, timeout: 12000 });
  }

  if (intent.mode === 'draw') {
    setHint(t('map.drawHint'));
    map.on('click', (e) => {
      draft.ring.push([e.latlng.lng, e.latlng.lat]);
      redrawDraft();
    });
  } else if (intent.mode === 'pin') {
    setHint(t('map.pinHint'));
    map.on('click', (e) => {
      draft.pin = {
        lat: e.latlng.lat,
        lng: e.latlng.lng,
        locationId: findLocationAtPoint(locations, e.latlng.lat, e.latlng.lng)?.id || null,
      };
      if (draft.marker) draft.marker.setLatLng(e.latlng);
      else draft.marker = L.marker(e.latlng).addTo(map);
    });
  } else {
    setHint(t('map.viewHint'));
    // Tapping the map tucks an open controls drawer away. View mode only: draw / pin clicks place corners or the pin.
    map.on('click', () => {
      if (!controlsCollapsed) {
        controlsCollapsed = true;
        syncControlsToggle();
        requestAnimationFrame(() => {
          if (mapInstance && canvas.isConnected) mapInstance.invalidateSize();
        });
      }
    });
  }

  renderToolbar();
  const invalidate = () => { if (mapInstance && canvas.isConnected) map.invalidateSize(); };
  requestAnimationFrame(invalidate);
  const ResizeObs = typeof globalThis !== 'undefined' ? globalThis.ResizeObserver : undefined;
  if (typeof ResizeObs === 'function') {
    mapResizeObserver = new ResizeObs(() => invalidate());
    mapResizeObserver.observe(canvas);
  }
  window.addEventListener('gtho-boundaries-imported', function onImported() {
    window.removeEventListener('gtho-boundaries-imported', onImported);
    if (container.isConnected) renderFarmMapScreen(container);
  });
}


export { openLocationMapPicker, openBoundaryImportPicker };
