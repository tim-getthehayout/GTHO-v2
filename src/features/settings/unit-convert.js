/**
 * @file Store-free display ↔ stored conversion for unit-aware Settings fields (moved unchanged
 * from unit-descriptor.js so the guided-setup server save uses the same functions as the Settings
 * screen; #437 PR D §15 ruling 5). unit-descriptor.js re-exports both.
 */
import { convert } from '../../utils/units-core.js';

/** Convert stored metric → user-facing display value. Returns Number or null. */
export function toDisplayValue(storedValue, f, unitSystem) {
  if (storedValue == null) return null;
  if (f.measureType === null) return storedValue;
  if (unitSystem === 'metric') return storedValue;
  // imperial
  if (f.inverted) {
    // $/kg → $/lb: divide stored by factor.
    const factorKgToLbs = convert(1, 'weight', 'toImperial'); // 2.20462
    return storedValue / factorKgToLbs;
  }
  if (f.displayUnit === 'ft') {
    // cm → in → ft.
    return convert(storedValue, f.measureType, 'toImperial') / 12;
  }
  return convert(storedValue, f.measureType, 'toImperial');
}

/** Convert user-facing entered value → stored metric. Returns full JS float. */
export function toStoredValue(inputNumber, f, unitSystem) {
  if (inputNumber == null || isNaN(inputNumber)) return null;
  if (f.measureType === null) return inputNumber;
  if (unitSystem === 'metric') return inputNumber;
  // imperial
  if (f.inverted) {
    // $/lb entered → $/kg stored: multiply by factor.
    const factorKgToLbs = convert(1, 'weight', 'toImperial');
    return inputNumber * factorKgToLbs;
  }
  if (f.displayUnit === 'ft') {
    // ft entered → in → cm.
    return convert(inputNumber * 12, f.measureType, 'toMetric');
  }
  return convert(inputNumber, f.measureType, 'toMetric');
}

/**
 * Stored decimal places of the farm_settings columns whose type declares a scale. Only
 * bale_ring_residue_diameter_cm does: numeric(6,2), which migration 027 filled with
 * ROUND(ft * 30.48, 2) (365.76 = 12 ft). Every other settings column is unconstrained numeric, and
 * the Settings screen saves the full converted float (spec §Precision), so those keep it.
 */
export const STORED_DECIMALS = Object.freeze({ baleRingResidueDiameterCm: 2 });

/** A stored number rounded to the given decimals (half away from zero); unchanged when there is no scale. */
export function roundStored(value, decimals) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(decimals)) return value;
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON * Math.abs(value)) * factor) / factor;
}

const sameShown = (a, b, decimals) => (typeof a === 'number' && typeof b === 'number'
  ? a.toFixed(decimals) === b.toFixed(decimals)
  : a === b);

/**
 * Driver 0.4.3 (Design ruling on the units check): the stored value a settings measure should take.
 * "entered" is the value in the farm's units and "current" the stored value now.
 * - Unchanged: the entered value, converted and shown at the farm's display precision, equals the
 *   current value shown at that precision. Returns {unchanged: true, value: current}: the stored value
 *   is kept as it is, so a rounded display value (12 ft for 365.76 cm) never becomes a change.
 * - A real change: the converted value, rounded to the column's stored precision when it has one
 *   (13 ft gives 396.24). A column with no stored scale keeps the full converted float.
 * Clearing a value (null) is a change unless it is already null.
 * @returns {{unchanged: boolean, value: number|null}}
 */
export function storedSettingValue(entered, current, descriptor, unitSystem, { storedDecimals, displayDecimals } = {}) {
  const shownDecimals = displayDecimals ?? descriptor?.precision?.[unitSystem] ?? 1;
  if (entered === null) return { unchanged: (current ?? null) === null, value: null };
  const converted = toStoredValue(entered, descriptor, unitSystem);
  if (converted === null) return { unchanged: false, value: null };
  if (current !== null && current !== undefined && descriptor?.measureType) {
    const shownEntered = toDisplayValue(converted, descriptor, unitSystem);
    const shownCurrent = toDisplayValue(current, descriptor, unitSystem);
    if (sameShown(shownEntered, shownCurrent, shownDecimals)) return { unchanged: true, value: current };
  } else if (current !== null && current !== undefined && converted === current) {
    return { unchanged: true, value: current };
  }
  return { unchanged: false, value: roundStored(converted, storedDecimals) };
}
