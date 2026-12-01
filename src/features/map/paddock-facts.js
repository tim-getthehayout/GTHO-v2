/** @file Acreage and last closed grazing for a paddock. */

import { getAll } from '../../data/store.js';
import { lastClosedGraze as lastClosedGrazeFrom } from './grazing-evidence.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { display } from '../../utils/units.js';

export function lastClosedGraze(locationId, sourceWindows = getAll('eventPaddockWindows')) {
  return lastClosedGrazeFrom(locationId, sourceWindows);
}

export function paddockFacts(loc) {
  const unitSys = getUnitSystem();
  const area = loc?.areaHectares != null ? display(loc.areaHectares, 'area', unitSys, 1) : 'No acreage';
  const closed = lastClosedGraze(loc?.id);
  const grazed = closed
    ? `Last grazed ${closed.dateClosed}${closed.timeClosed ? ' ' + closed.timeClosed : ''}`
    : 'No closed grazing';
  return { area, grazed };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&', '<': '<', '>': '>' }[c]));
}

export function paddockPopup(loc) {
  const { area, grazed } = paddockFacts(loc);
  const title = loc.fieldCode ? `${loc.name} (${loc.fieldCode})` : loc.name;
  return `<div class="paddock-popup"><strong>${escapeHtml(title)}</strong><div>${escapeHtml(area)}</div><div>${escapeHtml(grazed)}</div></div>`;
}

/**
 * #526: the same popup plus the heat lines (value, counted days, rank) as a DOM node.
 * Text only, no innerHTML. `lines` come from `heatPopupLines`.
 * @param {object} loc
 * @param {string[]} lines
 * @returns {HTMLElement}
 */
export function paddockHeatPopup(loc, lines) {
  const { area, grazed } = paddockFacts(loc);
  const title = loc.fieldCode ? `${loc.name} (${loc.fieldCode})` : loc.name;
  const root = document.createElement('div');
  root.className = 'paddock-popup';
  root.setAttribute('data-testid', 'paddock-heat-popup');
  const strong = document.createElement('strong');
  strong.textContent = title;
  root.appendChild(strong);
  for (const text of [area, grazed, ...lines]) {
    const row = document.createElement('div');
    row.textContent = text;
    root.appendChild(row);
  }
  return root;
}
