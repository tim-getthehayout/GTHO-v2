/** @file Centered paddock name on a polygon. */

import { polygonCentroid } from '../../utils/geo.js';

function escapeHtml(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&', '<': '<', '>': '>' }[c]));
}

export function addPaddockLabel(L, map, loc) {
  let lat = loc.centroidLat;
  let lng = loc.centroidLng;
  if (lat == null || lng == null) {
    const c = polygonCentroid(loc.geojson);
    if (!c) return null;
    lat = c.lat;
    lng = c.lng;
  }
  const icon = L.divIcon({
    className: 'paddock-label',
    html: escapeHtml(loc.name),
    iconSize: [96, 18],
    iconAnchor: [48, 9],
  });
  return L.marker([lat, lng], { icon, interactive: false, keyboard: false }).addTo(map);
}

/**
 * #526 bale-grazing: a numbered badge (1–10) at the centroid, replacing the name label.
 * Tappable (opens the popup); the number is plain text in a DOM node (no innerHTML).
 * @param {object} L Leaflet
 * @param {object} map
 * @param {object} loc location
 * @param {number} rank 1–10
 * @param {string} fill badge colour (the paddock's tan)
 * @param {string} label accessible name
 * @param {HTMLElement|string} popup popup content
 */
export function addRankBadge(L, map, loc, rank, fill, label, popup) {
  let lat = loc.centroidLat;
  let lng = loc.centroidLng;
  if (lat == null || lng == null) {
    const c = polygonCentroid(loc.geojson);
    if (!c) return null;
    lat = c.lat;
    lng = c.lng;
  }
  const badge = document.createElement('span');
  badge.className = 'paddock-rank-badge';
  badge.style.background = fill;
  badge.textContent = String(rank);
  badge.setAttribute('aria-label', label);
  badge.setAttribute('data-testid', `map-rank-badge-${rank}`);
  const icon = L.divIcon({
    className: 'paddock-rank', html: badge, iconSize: [28, 28], iconAnchor: [14, 14],
  });
  const marker = L.marker([lat, lng], { icon, keyboard: true, title: label }).addTo(map);
  if (popup) marker.bindPopup(popup);
  return marker;
}
