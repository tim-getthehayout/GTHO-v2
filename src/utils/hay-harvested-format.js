/**
 * @file Shared pure display formatters for OI-0299 (Hay harvested per field).
 * Used by both Reports -> Hay harvested and connector hay_harvested_by_field
 * so UI and tool display strings stay byte-identical.
 * Applies Tim's OI-0223 plural unit wording (t2640s10404): plural when the
 * displayed number is not exactly 1 ("1 lb" / "14,400 lbs", "1 Round bale" /
 * "120 Round bales", "kg" stays "kg", per-area keeps "lb/ac" / "kg/ha").
 */
import { formatMeasure, formatPerArea } from './units-core.js';
import { feedQuantityLabel } from './feed-units.js';

/**
 * Format a weight (kg) in the farm's unit system with OI-0223 plural lb/lbs.
 * @param {number|null|undefined} kg
 * @param {'metric'|'imperial'} [unitSystem]
 * @returns {string}
 */
export function formatHayWeight(kg, unitSystem) {
  if (kg == null || kg === '' || !Number.isFinite(Number(kg))) return '—';
  const text = formatMeasure(kg, 'weight', { unitSystem });
  if (unitSystem !== 'metric' && text.endsWith(' lb')) {
    const numPart = text.slice(0, -3);
    const parsed = Number(numPart.replace(/,/g, '').trim());
    if (Number.isFinite(parsed) && Math.abs(parsed) !== 1) {
      return `${numPart} lbs`;
    }
  }
  return text;
}

/**
 * Format DM per area (kg/ha) in the farm's unit system ("lb/ac" or "kg/ha").
 * @param {number|null|undefined} kgPerHa
 * @param {'metric'|'imperial'} [unitSystem]
 * @returns {string|null}
 */
export function formatHayPerArea(kgPerHa, unitSystem) {
  if (kgPerHa == null || kgPerHa === '' || !Number.isFinite(Number(kgPerHa))) return null;
  return formatPerArea(kgPerHa, 'weight', { unitSystem });
}

/**
 * Format a single as-harvested quantity + unit ("120 Round bales", "1 Round bale", "1 lb", "2 lbs", "50 kg").
 * @param {number|null|undefined} quantity
 * @param {string|null|undefined} unit
 * @returns {string}
 */
export function formatHayQuantity(quantity, unit) {
  if (quantity == null || !Number.isFinite(Number(quantity))) return '—';
  const n = Number(quantity);
  const numText = Number.isInteger(n)
    ? n.toLocaleString('en-US')
    : n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return feedQuantityLabel(numText, unit);
}

/**
 * Format an as_harvested array [{ unit, quantity }] into a comma-separated string.
 * @param {Array<{ unit: string, quantity: number }>} items
 * @returns {string}
 */
export function formatAsHarvestedList(items) {
  if (!Array.isArray(items) || !items.length) return '—';
  return items.map((item) => formatHayQuantity(item.quantity, item.unit)).join(', ');
}
