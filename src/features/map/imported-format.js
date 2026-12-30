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
  'map.imported.popupNoData': 'Net Nutrient Flow: No data',
  'map.imported.heading': 'Net Nutrient Flow:',
  'map.imported.npkGroup': 'N {n} · P {p} · K {k} {unit}',
  'map.imported.lineLivestock': 'Livestock- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineResidual': 'Residual Feed (Est.)- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineFertilizer': 'Fertilizer- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineTransferredIn': 'Transferred in- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineTransferredOut': 'Transferred out- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineNet': 'Net- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineTotal': 'Total- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineResidualDash': 'Residual Feed (Est.)- —',
  'map.imported.lineTrample': 'Trampled Forage (Est.)- N {n} · P {p} · K {k} {unit}',
  'map.imported.lineTrampleDash': 'Trampled Forage (Est.)- —',
  'map.imported.legendNetLoss': '−{v}',
  'map.imported.legendNetGain': '+{v}',
  'map.imported.legendZero': '0',
  'map.imported.legendClamped': 'Paddocks beyond ±{v} use the end colour.',
  'map.imported.caption': 'Net nutrient balance: bought stored feed, fertilizer, own hay and spread manure moved in, minus hay harvested from the field. Green = net gain, red = net loss; darker = larger net.',
  'map.imported.stillInStorage': 'Of which still in storage: N {n} · P {p} · K {k} {unit}',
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

function numOf(kg, { unitSystem, perArea, areaHectares }) {
  const ha = Number(areaHectares);
  return perArea
    ? formatPerArea(Number(kg) / ha, 'npk', { unitSystem, unitInHeader: true })
    : formatMeasure(kg, 'npk', { unitSystem, unitInHeader: true });
}

/** A displayed zero always takes "+", even when the raw kg is a tiny negative. */
function signedNumber(kg, fmt) {
  const text = fmt(Math.abs(Number(kg)));
  const numeric = text.replace(/,/g, '');
  if (/^-?0(?:\.0+)?$/.test(numeric)) return '+' + text.replace(/^-/, '');
  return (Number(kg) < 0 ? '\u2212' : '+') + text;
}

function nutrientLine(key, nKg, pKg, kKg, row, unitSystem, suffix, { signed = false } = {}) {
  const perArea = hasAcres(row);
  const opts = { unitSystem, perArea, areaHectares: row.areaHectares };
  const parts = signed
    ? {
      n: signedNumber(nKg, (kg) => numOf(kg, opts)),
      p: signedNumber(pKg, (kg) => numOf(kg, opts)),
      k: signedNumber(kKg, (kg) => numOf(kg, opts)),
      unit: shortUnit('npk', unitSystem, { perArea }),
    }
    : groupParts(nKg, pKg, kKg, opts);
  return { text: importedPhrase(key, parts) + (suffix || '') };
}

function isZeroLine(nKg, pKg, kKg) {
  return Number(nKg) === 0 && Number(pKg) === 0 && Number(kKg) === 0;
}

function livestockLine(row, unitSystem) {
  const n = row.livestockBoughtNKg ?? row.importedNKg;
  const p = row.livestockBoughtPKg ?? row.importedPKg;
  const k = row.livestockBoughtKKg ?? row.importedKKg;
  const partial = row.livestockLinePartial ?? row.partial;
  const suffix = partial ? importedPhrase('locations.partial') : '';
  return { key: 'livestock', ...nutrientLine('map.imported.lineLivestock', n, p, k, row, unitSystem, suffix), pKg: p, kKg: k, hide: isZeroLine(n, p, k) && !partial };
}

function residualLine(row, unitSystem) {
  if (row.residualDash) return { key: 'residual', text: importedPhrase('map.imported.lineResidualDash'), dash: true, hide: false };
  const n = row.residualBoughtNKg ?? row.residualNKg;
  const p = row.residualBoughtPKg ?? row.residualPKg;
  const k = row.residualBoughtKKg ?? row.residualKKg;
  return { key: 'residual', ...nutrientLine('map.imported.lineResidual', n, p, k, row, unitSystem, ''), pKg: p, kKg: k, hide: isZeroLine(n, p, k) };
}

function trampleLine(row, unitSystem) {
  if (row.trampleDash) return { key: 'trample', text: importedPhrase('map.imported.lineTrampleDash'), dash: true, hide: false };
  const n = row.trampleNKg ?? 0;
  const p = row.tramplePKg ?? 0;
  const k = row.trampleKKg ?? 0;
  const suffix = row.tramplePartial ? importedPhrase('locations.partial') : '';
  return { key: 'trample', ...nutrientLine('map.imported.lineTrample', n, p, k, row, unitSystem, suffix), pKg: p, kKg: k, hide: isZeroLine(n, p, k) && !row.tramplePartial };
}

function fertilizerLine(row, unitSystem) {
  const n = row.fertilizerNKg ?? 0;
  const p = row.fertilizerPKg ?? 0;
  const k = row.fertilizerKKg ?? 0;
  const suffix = row.fertilizerPartial ? importedPhrase('locations.partial') : '';
  return { key: 'fertilizer', ...nutrientLine('map.imported.lineFertilizer', n, p, k, row, unitSystem, suffix), pKg: p, kKg: k, hide: isZeroLine(n, p, k) && !row.fertilizerPartial };
}

function transferredInLine(row, unitSystem) {
  const n = row.transferredInNKg ?? 0;
  const p = row.transferredInPKg ?? 0;
  const k = row.transferredInKKg ?? 0;
  const suffix = row.transferredInPartial ? importedPhrase('locations.partial') : '';
  return { key: 'transferredIn', ...nutrientLine('map.imported.lineTransferredIn', n, p, k, row, unitSystem, suffix), pKg: p, kKg: k, hide: isZeroLine(n, p, k) && !row.transferredInPartial };
}

/**
 * Storage sentence for a hay field. The map hover hides a zero share. The
 * report passes hideZero false and a row with hasArea false so the totals show.
 */
export function stillInStorageSentence(row, unitSystem = 'imperial', { hideZero = true } = {}) {
  const n = Number(row?.stillInStorageNKg);
  const p = Number(row?.stillInStoragePKg);
  const k = Number(row?.stillInStorageKKg);
  if (![n, p, k].every((value) => Number.isFinite(value))) return null;
  if (hideZero && n === 0 && p === 0 && k === 0) return null;
  const perArea = hasAcres(row);
  return importedPhrase('map.imported.stillInStorage', groupParts(n, p, k, {
    unitSystem, perArea, areaHectares: row.areaHectares,
  }));
}

function transferredOutLine(row, unitSystem) {
  const n = row.transferredOutNKg ?? 0;
  const p = row.transferredOutPKg ?? 0;
  const k = row.transferredOutKKg ?? 0;
  const suffix = row.transferredOutPartial ? importedPhrase('locations.partial') : '';
  return { key: 'transferredOut', ...nutrientLine('map.imported.lineTransferredOut', n, p, k, row, unitSystem, suffix), pKg: p, kKg: k, hide: isZeroLine(n, p, k) && !row.transferredOutPartial };
}

function netLine(row, unitSystem) {
  const n = row.netNKg ?? row.totalNKg;
  const p = row.netPKg ?? row.totalPKg;
  const k = row.netKKg ?? row.totalKKg;
  let suffix = '';
  if (row.netPartial ?? row.partial) suffix += importedPhrase('locations.partial');
  if (row.residualDash) suffix += importedPhrase('map.imported.residualNotCounted');
  if (!row.hasArea) suffix += importedPhrase('map.imported.noAcreage');
  return { key: 'net', ...nutrientLine('map.imported.lineNet', n, p, k, row, unitSystem, suffix, { signed: true }), pKg: p, kKg: k, abs: true, hide: false };
}

function totalLine(row, unitSystem) {
  let suffix = '';
  if (row.partial) suffix += importedPhrase('locations.partial');
  if (row.residualDash) suffix += importedPhrase('map.imported.residualNotCounted');
  if (!row.hasArea) suffix += importedPhrase('map.imported.noAcreage');
  return { key: 'total', ...nutrientLine('map.imported.lineTotal', row.totalNKg, row.totalPKg, row.totalKKg, row, unitSystem, suffix), pKg: row.totalPKg, kKg: row.totalKKg, hide: false };
}

function componentLines(row, unitSystem) {
  return {
    livestock: livestockLine(row, unitSystem),
    residual: residualLine(row, unitSystem),
    trample: trampleLine(row, unitSystem),
    fertilizer: fertilizerLine(row, unitSystem),
    transferredIn: transferredInLine(row, unitSystem),
    transferredOut: transferredOutLine(row, unitSystem),
    net: netLine(row, unitSystem),
    total: totalLine(row, unitSystem),
  };
}

/** Every component string, including lines the popup hides. The connector uses this. */
export function importedConnectorLines(row, unitSystem = 'imperial') {
  const lines = componentLines(row, unitSystem);
  return {
    livestock: lines.livestock.text,
    residual: lines.residual.text,
    trample: lines.trample.text,
    fertilizer: lines.fertilizer.text,
    transferredIn: lines.transferredIn.text,
    transferredOut: lines.transferredOut.text,
    net: lines.net.text,
    total: lines.total.text,
  };
}

/**
 * Popup lines under the paddock name: heading, then the bought Livestock and
 * Residual lines, Fertilizer, Transferred in, Transferred out and signed Net.
 * A component line whose three nutrients are 0, and that is not partial and
 * not a dash, is hidden. Net is always shown. Unknown stays
 * "Nutrient Flow: No data". Ineligible is one line.
 * @returns {Array<{ text: string, key?: string, pKg?: number, kKg?: number, abs?: boolean }>}
 */
export function importedBreakdownLines(row, unitSystem = 'imperial') {
  if (!row?.eligible) return [{ text: importedPhrase('map.heat.popupNotEligible') }];
  const lines = [];
  if (row.unknown) {
    lines.push({ text: importedPhrase('map.imported.popupNoData') });
  } else {
    lines.push({ text: importedPhrase('map.imported.heading') });
    for (const line of Object.values(componentLines(row, unitSystem))) {
      if (line.key === 'total' || line.hide) continue;
      lines.push(line);
    }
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
function signedGroupText(nKg, pKg, kKg, { unitSystem, hasArea, areaHectares } = {}) {
  if (nKg == null || pKg == null || kKg == null) return null;
  const perArea = !!(hasArea && Number(areaHectares) > 0);
  const opts = { unitSystem, perArea, areaHectares };
  return importedPhrase('map.imported.npkGroup', {
    n: signedNumber(nKg, (kg) => numOf(kg, opts)),
    p: signedNumber(pKg, (kg) => numOf(kg, opts)),
    k: signedNumber(kKg, (kg) => numOf(kg, opts)),
    unit: shortUnit('npk', unitSystem, { perArea }),
  });
}

/** Popup component lines as totals (not per area), for the farm report paddock rows. */
export function importedTotalComponentLines(row, unitSystem = 'imperial') {
  if (!row?.eligible) return [{ text: importedPhrase('map.heat.popupNotEligible') }];
  if (row.unknown) return [{ text: importedPhrase('map.imported.popupNoData') }];
  // Totals on purpose (report rows): show total kg without the popup's 'No acreage' suffix.
  const noAcreage = importedPhrase('map.imported.noAcreage');
  return importedBreakdownLines({ ...row, hasArea: false }, unitSystem)
    .filter((line) => line.key)
    .map((line) => (line.text.endsWith(noAcreage) ? { ...line, text: line.text.slice(0, -noAcreage.length) } : line));
}

export function importedPerAreaDisplays(row, unitSystem) {
  if (!hasAcres(row)) return { livestock: null, residual: null, trample: null, total: null, fertilizer: null, transferredIn: null, transferredOut: null, net: null };
  const opts = { unitSystem, hasArea: true, areaHectares: row.areaHectares };
  return {
    livestock: importedNpkGroupText(row.importedNKg, row.importedPKg, row.importedKKg, opts),
    residual: row.residualDash ? null : importedNpkGroupText(row.residualNKg, row.residualPKg, row.residualKKg, opts),
    trample: row.trampleDash ? null : importedNpkGroupText(row.trampleNKg ?? 0, row.tramplePKg ?? 0, row.trampleKKg ?? 0, opts),
    total: importedNpkGroupText(row.totalNKg, row.totalPKg, row.totalKKg, opts),
    fertilizer: importedNpkGroupText(row.fertilizerNKg ?? 0, row.fertilizerPKg ?? 0, row.fertilizerKKg ?? 0, opts),
    transferredIn: importedNpkGroupText(row.transferredInNKg ?? 0, row.transferredInPKg ?? 0, row.transferredInKKg ?? 0, opts),
    transferredOut: importedNpkGroupText(row.transferredOutNKg ?? 0, row.transferredOutPKg ?? 0, row.transferredOutKKg ?? 0, opts),
    net: signedGroupText(row.netNKg ?? row.totalNKg, row.netPKg ?? row.totalPKg, row.netKKg ?? row.totalKKg, opts),
  };
}
