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
