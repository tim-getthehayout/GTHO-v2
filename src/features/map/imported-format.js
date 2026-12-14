/**
 * @file MAP-4 popup lines and the matching connector display strings.
 * Store-free: the connector imports this, and it must not reach the browser
 * store. Strings come from t(); the English copy below is used only when no
 * locale is loaded (the connector process), and it matches en.json.
 */
import { t } from '../../i18n/i18n.js';
import { formatMeasure, formatPerArea, shortUnit } from '../../utils/units-core.js';

/** English templates, same text as en.json, for a process that has not loaded a locale. */
const EN = {
  'map.heat.popupNotEligible': 'Not a pasture or mixed-use paddock',
  'map.imported.popupNoData': 'Imported fertility: No data',
  'map.imported.heading': 'Imported fertility:',
  'map.imported.npkGroup': 'N {n} · P {p} · K {k} {unit}',
  'map.imported.lineLivestock': 'Livestock- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineResidual': 'Residual Feed (Est.)- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineTotal': 'Total- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineResidualDash': 'Residual Feed (Est.)- —',
  'locations.partial': ' (partial)',
  'map.imported.residualNotCounted': ' (residual not counted)',
  'map.imported.noAcreage': ' · No acreage',
  'map.imported.popupStored': 'Stored feed: {pct}% of intake',
  'map.baleFed.popupDays': 'Bale-grazed: {n} days',
  'map.baleFed.popupDaysOne': 'Bale-grazed: 1 day',
  'map.baleFed.feedCheckNeeded': 'Feed check needed',
};

function fill(template, replacements) {
  let result = String(template);
  if (replacements) {
    for (const [key, value] of Object.entries(replacements)) {
      result = result.replace(new RegExp(`\\{${key}\\}`, 'g'), String(value));
    }
  }
  return result;
}

/** t(), or the English template when the locale is not loaded. */
export function importedPhrase(key, replacements) {
  const translated = t(key, replacements);
  if (translated !== key) return translated;
  const template = EN[key];
  return template == null ? key : fill(template, replacements);
}

function hasAcres(row) {
  const ha = Number(row?.areaHectares);
  return !!(row?.hasArea && ha > 0);
}

function groupParts(nKg, pKg, kKg, { unitSystem, perArea, areaHectares }) {
  const ha = Number(areaHectares);
  const num = (kg) => (perArea
    ? formatPerArea(Number(kg) / ha, 'npk', { unitSystem, unitInHeader: true })
    : formatMeasure(kg, 'npk', { unitSystem, unitInHeader: true }));
  return {
    n: num(nKg),
    p: num(pKg),
    k: num(kKg),
    unit: shortUnit('npk', unitSystem, { perArea }),
  };
}

/** "N 57.5 · P 12.3 · K 39.9 lb/ac" (or lb / kg without area). Null when a nutrient is null. */
export function importedNpkGroupText(nKg, pKg, kKg, { unitSystem, hasArea, areaHectares } = {}) {
  if (nKg == null || pKg == null || kKg == null) return null;
  const perArea = !!(hasArea && Number(areaHectares) > 0);
  return importedPhrase('map.imported.npkGroup', groupParts(nKg, pKg, kKg, { unitSystem, perArea, areaHectares }));
}

function nutrientLine(key, nKg, pKg, kKg, row, unitSystem, suffix) {
  const perArea = hasAcres(row);
  const parts = groupParts(nKg, pKg, kKg, { unitSystem, perArea, areaHectares: row.areaHectares });
  return { text: importedPhrase(key, parts) + (suffix || '') };
}

function livestockLine(row, unitSystem) {
  const suffix = row.partial ? importedPhrase('locations.partial') : '';
  return nutrientLine('map.imported.lineLivestock', row.importedNKg, row.importedPKg, row.importedKKg, row, unitSystem, suffix);
}

function residualLine(row, unitSystem) {
  if (row.residualDash) return { text: importedPhrase('map.imported.lineResidualDash') };
  return nutrientLine('map.imported.lineResidual', row.residualNKg, row.residualPKg, row.residualKKg, row, unitSystem, '');
}

function totalLine(row, unitSystem) {
  let suffix = '';
  if (row.partial) suffix += importedPhrase('locations.partial');
  if (row.residualDash) suffix += importedPhrase('map.imported.residualNotCounted');
  if (!row.hasArea) suffix += importedPhrase('map.imported.noAcreage');
  return nutrientLine('map.imported.lineTotal', row.totalNKg, row.totalPKg, row.totalKKg, row, unitSystem, suffix);
}

/**
 * Popup lines under the paddock name: heading and the three breakdown lines,
 * then stored feed, bale days, and feed check when pending. Unknown stays
 * "Imported fertility: No data". Ineligible is one line.
 * @returns {Array<{ text: string }>}
 */
export function importedBreakdownLines(row, unitSystem = 'imperial') {
  if (!row?.eligible) return [{ text: importedPhrase('map.heat.popupNotEligible') }];
  const lines = [];
  if (row.unknown) {
    lines.push({ text: importedPhrase('map.imported.popupNoData') });
  } else {
    lines.push({ text: importedPhrase('map.imported.heading') });
    lines.push(livestockLine(row, unitSystem));
    lines.push(residualLine(row, unitSystem));
    lines.push(totalLine(row, unitSystem));
  }
  const pct = row.storedPctOfDmi == null || !Number.isFinite(Number(row.storedPctOfDmi))
    ? '\u2014'
    : String(Math.round(row.storedPctOfDmi));
  lines.push({ text: importedPhrase('map.imported.popupStored', { pct }) });
  const daysKey = row.baleDays === 1 ? 'map.baleFed.popupDaysOne' : 'map.baleFed.popupDays';
  lines.push({ text: importedPhrase(daysKey, { n: row.baleDays ?? 0 }) });
  if (row.feedCheckNeeded) lines.push({ text: importedPhrase('map.baleFed.feedCheckNeeded') });
  return lines;
}

/** Per-area group strings for the connector. Null without acreage or when the kg is null. */
export function importedPerAreaDisplays(row, unitSystem) {
  if (!hasAcres(row)) return { livestock: null, residual: null, total: null };
  const opts = { unitSystem, hasArea: true, areaHectares: row.areaHectares };
  return {
    livestock: importedNpkGroupText(row.importedNKg, row.importedPKg, row.importedKKg, opts),
    residual: row.residualDash ? null : importedNpkGroupText(row.residualNKg, row.residualPKg, row.residualKKg, opts),
    total: importedNpkGroupText(row.totalNKg, row.totalPKg, row.totalKKg, opts),
  };
}
