/** Farmer-facing pool amounts. Stored units stay canonical; this module only formats. */
import { poolDisplayMode } from '../../calcs/feed-pools.js';
import { convert, formatMeasure } from '../../utils/units.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { feedUnitLabel, feedQuantityLabel, foldFeedUnit } from '../../utils/feed-units.js';

function finiteQty(quantity) {
  return typeof quantity === 'number' && Number.isFinite(quantity);
}

/** Farm weight word (`lb` or `kg`) from the operation unit system. */
export function weightUnitWord() {
  const sample = formatMeasure(1, 'weight', { decimals: 0 });
  const parts = String(sample).trim().split(' ');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

/** Singular label for a `{ massBased, unit }` mode. Empty when nothing is derivable. */
export function unitLabelForMode(mode) {
  if (!mode) return '';
  if (mode.massBased) return weightUnitWord();
  if (!mode.unit) return '';
  return feedUnitLabel(mode.unit, null, { form: 'singular' });
}

/** Canonical stored unit (`bale`, `kg`, …) or `''` when none can be derived. */
export function poolCanonicalUnit(pool) {
  return poolDisplayMode(pool).unit || '';
}

export function poolUnitLabel(pool) {
  return unitLabelForMode(poolDisplayMode(pool));
}

/** Quantity text. Mass mode uses the farm weight unit. No unit prints the bare number. */
export function poolAmountText(quantity, mode) {
  if (mode?.massBased) return finiteQty(quantity) ? formatMeasure(quantity, 'weight') : String(quantity ?? '?');
  if (mode?.unit) return feedQuantityLabel(quantity ?? '?', mode.unit);
  return String(quantity ?? '?');
}

/** Started-line text for a close, sub-move, or wizard group. `unit` stays canonical. */
export function groupAmountText(group, batchUnit = null) {
  const unit = group?.unit || batchUnit || null;
  return poolAmountText(group?.total, { massBased: !!group?.massBased, unit });
}

/**
 * Remaining-unit span. `dataUnit` is canonical (`bale`, `kg`, or `''`), never a display label.
 * A residual unit, then a stored snapshot, then the pool's display mode.
 */
export function readingSpan(pool, { residualUnit = null, storedUnit = null } = {}) {
  const mode = poolDisplayMode(pool);
  if (residualUnit) {
    if (mode.massBased && foldFeedUnit(residualUnit) === 'kg') return { dataUnit: residualUnit, label: weightUnitWord() };
    return { dataUnit: residualUnit, label: feedUnitLabel(residualUnit, null, { form: 'singular' }) };
  }
  if (storedUnit) {
    if (mode.massBased && foldFeedUnit(storedUnit) === 'kg') return { dataUnit: 'kg', label: weightUnitWord() };
    return { dataUnit: storedUnit, label: feedUnitLabel(storedUnit, null, { form: 'singular' }) };
  }
  return { dataUnit: mode.unit || '', label: unitLabelForMode(mode) };
}

function imperialMass(massBased) {
  return !!massBased && getUnitSystem() === 'imperial';
}

/** Plain input text for a canonical quantity. Mass mode uses the farm weight unit and the same rounding as formatMeasure. */
export function poolInputDisplayValue(canonical, massBased) {
  if (canonical === '' || canonical == null) return '';
  const n = Number(canonical);
  if (!Number.isFinite(n)) return String(canonical);
  if (!massBased) return String(canonical);
  const shown = imperialMass(true) ? convert(n, 'weight', 'toImperial') : n;
  const dp = Math.abs(shown) > 0 && Math.abs(shown) < 10 ? 1 : 0;
  return shown.toFixed(dp);
}

/** Show a canonical quantity in the input and remember it so an unedited save keeps the exact stored kg. */
export function bindPoolMassInput(input, canonical, massBased) {
  const display = poolInputDisplayValue(canonical, massBased);
  input.value = display;
  if (massBased && canonical !== '' && canonical != null && Number.isFinite(Number(canonical))) {
    input.dataset.canonicalKg = String(Number(canonical));
    input.dataset.displayValue = display;
  } else {
    delete input.dataset.canonicalKg;
    delete input.dataset.displayValue;
  }
}

export function clearPoolMassInput(input) {
  input.value = '';
  delete input.dataset.canonicalKg;
  delete input.dataset.displayValue;
}

/** Read an editable pool input back as the canonical quantity. Unedited mass prefill returns the exact stored kg. */
export function poolInputCanonicalValue(input, massBased) {
  const raw = String(input?.value ?? '').trim();
  if (raw === '') return NaN;
  const typed = Number(raw);
  if (!Number.isFinite(typed)) return NaN;
  if (!massBased) return typed;
  const display = input.dataset.displayValue;
  if (display != null && display !== '' && input.dataset.canonicalKg != null && input.dataset.canonicalKg !== '') {
    if (raw === display || typed === Number(display)) return Number(input.dataset.canonicalKg);
  }
  return imperialMass(true) ? convert(typed, 'weight', 'toMetric') : typed;
}
