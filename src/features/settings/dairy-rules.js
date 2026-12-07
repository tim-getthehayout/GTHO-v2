/**
 * @file Store-free Dairy card rules (#449), moved from dairy-settings.js so the guided-setup server
 * save runs the Dairy card's own density check (#437 PR D §15 ruling 5).
 */
import { toDisplayValue, toStoredValue } from './unit-convert.js';

/** The milk-density field for the unit helpers (lb per gallon imperial, kg per L metric). */
export const DENSITY_FIELD = Object.freeze({ measureType: 'milkDensity' });

/**
 * The Dairy card's density check: the shown value must be greater than 0, and the stored factor
 * stays exact when the shown value (2 decimals) is unchanged (8.60 ↔ 1.0305073).
 * @param {number|string} shownRaw the value in the farm's units
 * @param {number} currentKgPerL the resolved stored density
 * @param {'metric'|'imperial'} unitSystem
 * @returns {{ valid: true, milkKgPerL: number } | { valid: false }}
 */
export function checkMilkDensity(shownRaw, currentKgPerL, unitSystem) {
  const shown = typeof shownRaw === 'number' ? shownRaw : parseFloat(shownRaw);
  if (!(shown > 0)) return { valid: false };
  const densityShown = toDisplayValue(currentKgPerL, DENSITY_FIELD, unitSystem);
  const milkKgPerL = shown.toFixed(2) === densityShown.toFixed(2)
    ? currentKgPerL
    : toStoredValue(shown, DENSITY_FIELD, unitSystem);
  return { valid: true, milkKgPerL };
}
