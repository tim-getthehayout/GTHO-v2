/** @file Acreage and last closed grazing for a paddock. */

import { getAll } from '../../data/store.js';
import { lastClosedGraze as lastClosedGrazeFrom } from './grazing-evidence.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { display } from '../../utils/units.js';
import { escapeHtml } from '../../utils/escape-html.js';
import { t } from '../../i18n/i18n.js';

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

export function paddockPopup(loc) {
  const { area, grazed } = paddockFacts(loc);
  const title = loc.fieldCode ? `${loc.name} (${loc.fieldCode})` : loc.name;
  return `<div class="paddock-popup"><strong>${escapeHtml(title)}</strong><div>${escapeHtml(area)}</div><div>${escapeHtml(grazed)}</div></div>`;
}

/**
 * #526: the same popup plus the heat lines (value, counted days, rank) as a DOM node.
 * Text only, no innerHTML. Lines come from heatPopupLines; a line may also be
 * { text, title } (OI-0306: the title is the line's hover).
 * Nutrient Flow only: an optional third argument { text, title } puts the period's AUDs on the
 * acreage line ("1.5 acres · 42 AUDs"). Without it the output is unchanged for every other layer.
 * @param {object} loc
 * @param {Array<string|{ text: string, title?: string|null }>} lines
 * @param {{ text: string, title?: string|null }|null} [audsLine] the formatted AUD text and its hover
 * @returns {HTMLElement}
 */
export function paddockHeatPopup(loc, lines, audsLine = null) {
  const { area, grazed } = paddockFacts(loc);
  const title = loc.fieldCode ? `${loc.name} (${loc.fieldCode})` : loc.name;
  const root = document.createElement('div');
  root.className = 'paddock-popup';
  root.setAttribute('data-testid', 'paddock-heat-popup');
  const strong = document.createElement('strong');
  strong.textContent = title;
  root.appendChild(strong);
  const areaLine = audsLine
    ? { text: t('map.imported.popupAreaAuds', { area, auds: audsLine.text }), title: audsLine.title, testid: 'map-popup-acreage' }
    : area;
  for (const line of [areaLine, grazed, ...lines]) {
    const row = document.createElement('div');
    row.textContent = typeof line === 'string' ? line : line.text;
    if (line && typeof line === 'object' && line.title) row.title = line.title;
    if (line && typeof line === 'object' && line.testid) row.setAttribute('data-testid', line.testid);
    root.appendChild(row);
  }
  return root;
}
