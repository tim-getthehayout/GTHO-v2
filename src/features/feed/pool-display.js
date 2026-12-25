/** Farmer-facing pool amounts. Stored units stay canonical; this module only formats. */
import { poolDisplayMode } from '../../calcs/feed-pools.js';
import { formatMeasure } from '../../utils/units.js';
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
  if (residualUnit) return { dataUnit: residualUnit, label: feedUnitLabel(residualUnit, null, { form: 'singular' }) };
  const mode = poolDisplayMode(pool);
  if (storedUnit) {
    if (mode.massBased && foldFeedUnit(storedUnit) === 'kg') return { dataUnit: 'kg', label: weightUnitWord() };
    return { dataUnit: storedUnit, label: feedUnitLabel(storedUnit, null, { form: 'singular' }) };
  }
  return { dataUnit: mode.unit || '', label: unitLabelForMode(mode) };
}
