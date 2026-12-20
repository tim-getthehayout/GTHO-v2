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
import { computeImportedForMap, computeImportedAudsForMap, importedAudsLine, importedStyle, importedPopupLines, createNnfPatternDefs } from './imported-layer.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { leaveMapView } from './map-view.js';
import * as TodoEntity from '../../entities/todo.js';

let mapInstance = null;
let mapResizeObserver = null;

/**
 * Put the six hatch patterns in the overlay SVG, or in a hidden svg on the map
 * container when that overlay does not exist yet. False → the caller uses flat fills.
 */
function mountNnfPatterns(container) {
  try {
    if (!container || typeof document === 'undefined' || typeof document.createElementNS !== 'function') return false;
    const ns = 'http://www.w3.org/2000/svg';
    const overlay = container.querySelector('.leaflet-overlay-pane svg');
    const hidden = container.querySelector('svg.nnf-pattern-host');
    let svg = overlay || hidden;
    if (!svg) {
      svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('class', 'nnf-pattern-host');
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.position = 'absolute';
      svg.style.width = '0';
      svg.style.height = '0';
      svg.style.overflow = 'hidden';
      container.appendChild(svg);
    } else if (overlay && hidden) {
      hidden.remove();
    }
    const prev = svg.querySelector('#nnf-defs');
    if (prev) prev.remove();
    const defs = createNnfPatternDefs();
    svg.insertBefore(defs, svg.firstChild);
    return svg.querySelectorAll('pattern').length === 6;
  } catch {
    return false;
  }
}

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

export async function renderFarmMapScreen(container) {
  clear(container);
  const intent = mapIntent || { mode: 'view' };
  const wrap = el('div', { className: 'farm-map-screen', 'data-testid': 'farm-map-screen' });
  const toolbar = el('div', { className: 'farm-map-toolbar' });
  const hint = el('div', { className: 'farm-map-hint' });
  const canvas = el('div', { className: 'farm-map-canvas', id: 'farm-map-canvas' });
  // OI-0263 Ex1: always-visible Back/Close (PWA standalone has no browser back).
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
  wrap.appendChild(header);
  wrap.appendChild(toolbar);
  wrap.appendChild(hint);
  wrap.appendChild(canvas);
  container.appendChild(wrap);

  const L = await loadLeaflet();
  // The view may have been switched away while Leaflet loaded.
  if (!canvas.isConnected) return;
  unmountFarmMap();
  const map = L.map(canvas, { zoomControl: true }).setView(defaultCenter(), 15);
  mapInstance = map;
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
  let activeLayer = heatEnabled ? getMapLayer() : 'normal';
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
    const patternsOk = imported ? mountNnfPatterns(canvas) : false;
    for (const loc of drawn) {
      const row = heat ? heat.byLocation.get(loc.id) || null : null;
      let style;
      if (baleFed) style = baleFedStyle(row, heat);
      else if (imported) style = importedStyle(row, heat || {}, { patterns: patternsOk });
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
  }

  if (heatEnabled) {
    heatControls = createHeatControls({
      layer: activeLayer,
      onLayer: (next) => { activeLayer = next; setMapLayer(next); paintLocations(); },
      onRange: (start, end) => { if (start && end) { setCustomMapRange(start, end); paintLocations(); } },
      onReset: () => { resetMapRange(); paintLocations(); },
    });
    wrap.insertBefore(heatControls.root, canvas);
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
