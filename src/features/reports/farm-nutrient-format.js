/**
 * @file Farm nutrient balance display strings. Store-free: the connector
 * imports this. English below is used only when no locale is loaded, and it
 * matches en.json.
 */
import { t } from '../../i18n/i18n.js';
import { formatMeasure, shortUnit } from '../../utils/units-core.js';

const EN = {
  'reports.farmHeading': 'Hay from your own fields',
  'reports.farmHarvested': 'Harvested in this window (removed from fields)',
  'reports.farmStorageStart': 'In storage at window start (harvested earlier)',
  'reports.farmFed': 'Fed to livestock in this window',
  'reports.farmAdjusted': 'Adjusted or written off',
  'reports.farmStorageEnd': 'In storage at window end (harvested, not yet fed)',
  'reports.farmCheck': 'Check: {left} = {right}',
  'reports.farmReceived': 'Received by paddocks from own hay (transferred in)',
  'reports.farmNotReturned': 'Not returned to paddocks (fed minus received)',
  'reports.farmStorageNote': 'Hay still in the barn counts as removed from the field when it is harvested and reaches a paddock when it is fed.',
  'reports.farmNotCounted': 'Animals and hay sold are not counted',
  'reports.farmEmpty': 'No hay harvested from your own fields yet.',
  'reports.farmSetCapture': '{name}: Set Capture % on {name} to estimate captured manure.',
  'reports.farmConfinementRow': '{name}: captured {captured} · spread {spread} · captured, not yet spread {stockpile} · not captured {notCaptured}',
  'reports.farmSourceUnknownOne': '{n} harvest batch has no source field and counts as bought feed.',
  'reports.farmSourceUnknownMany': '{n} harvest batches have no source field and count as bought feed.',
  'reports.farmTrio': 'N {n} · P {p} · K {k} {unit}',
  'locations.partial': ' (partial)',
  'amendment.exceedsCapture': ' Spread exceeds recorded capture',
  'map.imported.stillInStorage': 'Of which still in storage: N {n} · P {p} · K {k} {unit}',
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

export function farmPhrase(key, replacements) {
  const translated = t(key, replacements);
  if (translated !== key) return translated;
  const template = EN[key];
  return template == null ? key : fill(template, replacements);
}

function num(kg, unitSystem) {
  return formatMeasure(Number(kg), 'npk', { unitSystem, unitInHeader: true, decimals: 1 });
}

function signedNum(kg, unitSystem) {
  const text = formatMeasure(Math.abs(Number(kg)), 'npk', { unitSystem, unitInHeader: true, decimals: 1 });
  const numeric = text.replace(/,/g, '');
  if (/^-?0(?:\.0+)?$/.test(numeric)) return `+${text.replace(/^-/, '')}`;
  return (Number(kg) < 0 ? '\u2212' : '+') + text;
}

function trio(bag, unitSystem, signed = false) {
  const pick = signed ? signedNum : num;
  return farmPhrase('reports.farmTrio', {
    n: pick(bag?.n, unitSystem),
    p: pick(bag?.p, unitSystem),
    k: pick(bag?.k, unitSystem),
    unit: shortUnit('npk', unitSystem),
  });
}

function labeled(key, bag, unitSystem, signed = false) {
  return `${farmPhrase(key)} ${trio(bag, unitSystem, signed)}`;
}

function allZero(bag) {
  return Number(bag?.n) === 0 && Number(bag?.p) === 0 && Number(bag?.k) === 0;
}

/** The farm totals block, matching the report. `adjusted` is null when it is all zero. */
export function farmBalanceDisplay(balance, unitSystem = 'imperial') {
  const partial = balance?.partial ? farmPhrase('locations.partial') : '';
  return {
    heading: farmPhrase('reports.farmHeading') + partial,
    harvested: labeled('reports.farmHarvested', balance?.harvested, unitSystem),
    storage_start: labeled('reports.farmStorageStart', balance?.storageStart, unitSystem),
    fed: labeled('reports.farmFed', balance?.fed, unitSystem),
    adjusted: allZero(balance?.adjusted) ? null : labeled('reports.farmAdjusted', balance?.adjusted, unitSystem),
    storage_end: labeled('reports.farmStorageEnd', balance?.storageEnd, unitSystem),
    check: farmPhrase('reports.farmCheck', {
      left: trio(balance?.checkLeft, unitSystem),
      right: trio(balance?.checkRight, unitSystem),
    }) + partial,
    received: labeled('reports.farmReceived', balance?.receivedFromOwnHay, unitSystem),
    not_returned: labeled('reports.farmNotReturned', balance?.notReturned, unitSystem, true),
    storage_note: farmPhrase('reports.farmStorageNote'),
    not_counted: farmPhrase('reports.farmNotCounted'),
    empty_note: balance?.empty ? farmPhrase('reports.farmEmpty') : '',
  };
}

export function confinementLine(row, unitSystem = 'imperial') {
  if (!row?.estimated) return farmPhrase('reports.farmSetCapture', { name: row?.name || '' });
  let text = farmPhrase('reports.farmConfinementRow', {
    name: row.name || '',
    captured: trio(row.captured, unitSystem),
    spread: trio(row.spread, unitSystem),
    stockpile: trio(row.stockpile, unitSystem),
    notCaptured: trio(row.notCaptured, unitSystem),
  });
  if (row.exceedsCapture) text += farmPhrase('amendment.exceedsCapture');
  if (row.partial) text += farmPhrase('locations.partial');
  return text;
}

export function sourceUnknownIntro(count) {
  const key = count === 1 ? 'reports.farmSourceUnknownOne' : 'reports.farmSourceUnknownMany';
  return farmPhrase(key, { n: String(count) });
}

export function storageTotalsLine(bag, unitSystem = 'imperial') {
  return farmPhrase('map.imported.stillInStorage', {
    n: num(bag?.n, unitSystem),
    p: num(bag?.p, unitSystem),
    k: num(bag?.k, unitSystem),
    unit: shortUnit('npk', unitSystem),
  });
}
