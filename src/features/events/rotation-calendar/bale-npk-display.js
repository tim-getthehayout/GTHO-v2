/**
 * @file Shared MAP-3 display helpers for the map popup, Bale days hover,
 * List summary and event detail block (UX §19.10 / §23.8 / §17.15).
 * Numbers go through formatMeasure / formatPerArea (family `npk`) only.
 */
import { t } from '../../../i18n/i18n.js';
import { formatMeasure, formatPerArea, shortUnit } from '../../../utils/units.js';
import { fertilizerHover } from '../../../calcs/fertilizer-equivalents.js';
import { residualNpkNote } from './location-metrics.js';
import { orderHayKinds } from '../../../calcs/primitives/hay-npk-defaults.js';

export function npkIsNull(row) {
  return !row || (row.nKg == null && row.pKg == null && row.kKg == null);
}

export function formatNpkNumber(value, unitSystem, { perArea = false } = {}) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return perArea
    ? formatPerArea(value, 'npk', { unitSystem, unitInHeader: true })
    : formatMeasure(value, 'npk', { unitSystem, unitInHeader: true });
}

export function npkUnitLabel(unitSystem, { perArea = false } = {}) {
  return shortUnit('npk', unitSystem, { perArea });
}

/** { n, p, k, unit, isNull } for an i18n triplet. */
export function npkTriplet(row, unitSystem, { perArea = false } = {}) {
  const unit = npkUnitLabel(unitSystem, { perArea });
  if (npkIsNull(row)) return { n: '—', p: '—', k: '—', unit, isNull: true };
  const nVal = perArea ? row.nPerHa : row.nKg;
  const pVal = perArea ? row.pPerHa : row.pKg;
  const kVal = perArea ? row.kPerHa : row.kKg;
  if (perArea && (nVal == null && pVal == null && kVal == null) && !npkIsNull(row)) {
    // No area: show totals in the mass unit instead of per-area.
    return npkTriplet(row, unitSystem, { perArea: false });
  }
  return {
    n: formatNpkNumber(nVal, unitSystem, { perArea }),
    p: formatNpkNumber(pVal, unitSystem, { perArea }),
    k: formatNpkNumber(kVal, unitSystem, { perArea }),
    unit,
    isNull: false,
  };
}

/**
 * OI-0314: the Locations-list per-acre parenthetical, " (6.0 lb/ac)" / " (6.7 kg/ha)".
 * Single source for the Locations N / P / K cells and the event detail NPK footer.
 * Input is canonical metric kg per hectare; null / non-finite gives "" (totals only).
 * @param {number|null|undefined} perHa
 * @param {'metric'|'imperial'} [unitSystem]
 * @param {string} [family]
 * @returns {string}
 */
export function perAreaParenthetical(perHa, unitSystem, family = 'npk') {
  if (perHa == null || !Number.isFinite(Number(perHa))) return '';
  return ` (${formatPerArea(perHa, family, { unitSystem })})`;
}

/**
 * OI-0314: the Locations list drops its per-acre parentheticals below 900px;
 * the event detail NPK footer follows the same rule.
 */
export function isPhoneViewport() {
  return typeof window !== 'undefined' && window.innerWidth < 900;
}

export function partialSuffix(row) {
  return row?.npkPartial ? t('locations.partial') : '';
}

export function baleDaysNpkHoverSentence(row, unitSystem) {
  if (!(row?.baleDays > 0)) return '';
  const trip = npkTriplet(row, unitSystem, { perArea: false });
  return t('locations.baleDays.npkHover', trip) + partialSuffix(row);
}

export function baleFedNpkPopupLine(row, unitSystem) {
  if (!(row?.baleDays > 0)) return null;
  const hasArea = Number(row.areaHectares) > 0 && row.nPerHa != null;
  const trip = npkTriplet(row, unitSystem, { perArea: hasArea || npkIsNull(row) });
  // When MAP-3 is null, still show the per-area unit in the template ("—" values).
  if (npkIsNull(row)) {
    trip.unit = npkUnitLabel(unitSystem, { perArea: Number(row.areaHectares) > 0 });
  }
  return t('map.baleFed.popupNpk', trip) + partialSuffix(row);
}

export function baleSummaryText(rows, unitSystem) {
  const count = rows.length;
  const days = rows.reduce((sum, r) => sum + (Number(r.baleDays) || 0), 0);
  const paddocks = t(count === 1 ? 'locations.paddocksOne' : 'locations.paddocks');
  const known = rows.filter(r => !npkIsNull(r.baleNpk || r));
  const anyPartial = rows.some(r => (r.baleNpk || r).npkPartial)
    || (known.length > 0 && rows.some(r => npkIsNull(r.baleNpk || r)));
  const base = { count, paddocks, days };
  if (!known.length) return t('locations.baleSummaryNoNpk', base);
  const nKg = known.reduce((sum, r) => sum + Number((r.baleNpk || r).nKg || 0), 0);
  const pKg = known.reduce((sum, r) => sum + Number((r.baleNpk || r).pKg || 0), 0);
  const kKg = known.reduce((sum, r) => sum + Number((r.baleNpk || r).kKg || 0), 0);
  const trip = npkTriplet({ nKg, pKg, kKg }, unitSystem, { perArea: false });
  return t('locations.baleSummary', { ...base, ...trip }) + (anyPartial ? partialSuffix({ npkPartial: true }) : '');
}

export function baleNpkHoverNotes(row, unitSystem, { perArea = false } = {}) {
  if (npkIsNull(row)) return null;
  const p = perArea ? row.pPerHa : row.pKg;
  const k = perArea ? row.kPerHa : row.kKg;
  const fert = fertilizerHover(p, k, { unitSystem, perArea });
  const residual = residualNpkNote(row);
  return [fert, residual].filter(Boolean).join('. ') || null;
}

function defaultKindsOf(rows) {
  return orderHayKinds((rows || []).flatMap(r => r.residualNpkDefaultKinds || []));
}

/** Design #5293: event-detail totals keep trample skip counts and default kinds for the hover note. */
function trampleNoteFields(rows) {
  const list = rows || [];
  return {
    trampleNpkSkippedNoPreGraze: list.reduce((s, r) => s + (r.trampleNpkSkippedNoPreGraze || 0), 0),
    trampleNpkSkippedNoForageDensity: list.reduce((s, r) => s + (r.trampleNpkSkippedNoForageDensity || 0), 0),
    trampleNpkSkippedNoArea: list.reduce((s, r) => s + (r.trampleNpkSkippedNoArea || 0), 0),
    trampleNpkDefaultKinds: orderHayKinds(list.flatMap(r => r.trampleNpkDefaultKinds || [])),
  };
}

export function sumBaleNpkRows(rows) {
  const known = rows.filter(r => !npkIsNull(r));
  if (!known.length && rows.some(r => npkIsNull(r))) {
    return {
      nKg: null, pKg: null, kKg: null, npkPartial: false,
      baleDays: rows.reduce((s, r) => s + (r.baleDays || 0), 0),
      residualNpkDefaultKinds: defaultKindsOf(rows),
      ...trampleNoteFields(rows),
    };
  }
  return {
    nKg: known.reduce((s, r) => s + Number(r.nKg || 0), 0),
    pKg: known.reduce((s, r) => s + Number(r.pKg || 0), 0),
    kKg: known.reduce((s, r) => s + Number(r.kKg || 0), 0),
    npkPartial: rows.some(r => r.npkPartial) || (known.length && rows.some(r => npkIsNull(r))),
    baleDays: rows.reduce((s, r) => s + (r.baleDays || 0), 0),
    residualNpkSkippedNoPct: rows.reduce((s, r) => s + (r.residualNpkSkippedNoPct || 0), 0),
    residualNpkSkippedNoWeightDm: rows.reduce((s, r) => s + (r.residualNpkSkippedNoWeightDm || 0), 0),
    residualNpkDefaultKinds: defaultKindsOf(rows),
    ...trampleNoteFields(rows),
  };
}
