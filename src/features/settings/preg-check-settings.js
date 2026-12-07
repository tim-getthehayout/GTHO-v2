/** @file Shared farm_settings preg-check threshold update + validation (Ps0). */
import { update } from '../../data/store.js';
import {
  validate as validateFarmSetting,
  toSupabaseShape as fsToSb,
} from '../../entities/farm-setting.js';

import {
  PREG_CHECK_SOFT_MAX_DAYS,
  PREG_CHECK_FIELD_KEYS,
  PREG_CHECK_SPECIES_SECTIONS,
  arePregCheckSettingsReleased,
  validatePregCheckThresholds,
  RETURN_TO_CYCLE_SOFT_MAX_DAYS,
  RETURN_TO_CYCLE_FIELD_KEYS,
  RETURN_TO_CYCLE_SPECIES_SECTIONS,
  areReturnToCycleSettingsReleased,
  validateReturnToCycleDays,
} from './preg-check-rules.js';

// Lists and validators live in the store-free preg-check-rules.js (shared with the guided-setup save).
export {
  PREG_CHECK_SOFT_MAX_DAYS,
  PREG_CHECK_FIELD_KEYS,
  PREG_CHECK_SPECIES_SECTIONS,
  arePregCheckSettingsReleased,
  validatePregCheckThresholds,
  RETURN_TO_CYCLE_SOFT_MAX_DAYS,
  RETURN_TO_CYCLE_FIELD_KEYS,
  RETURN_TO_CYCLE_SPECIES_SECTIONS,
  areReturnToCycleSettingsReleased,
  validateReturnToCycleDays,
};

/**
 * Ps0 / Ps-farm0: same write path as Farm settings.
 * @param {string} farmSettingsId
 * @param {Record<string, number>} changes validated threshold fields only
 */
export function updateFarmPregCheckSettings(farmSettingsId, changes) {
  if (!farmSettingsId) throw new Error('farmSettings id is required');
  if (!arePregCheckSettingsReleased()) {
    throw new Error('Preg-check settings require schema 47');
  }
  const check = validatePregCheckThresholds(changes);
  if (!check.valid) throw new Error(check.errors.join('; '));
  return update(
    'farmSettings',
    farmSettingsId,
    check.normalized,
    validateFarmSetting,
    fsToSb,
    'farm_settings',
  );
}


/**
 * Ps0 write path for return-to-cycle days (same farm_settings update helper).
 * @param {string} farmSettingsId
 * @param {Record<string, number>} changes validated fields only
 */
export function updateFarmReturnToCycleSettings(farmSettingsId, changes) {
  if (!farmSettingsId) throw new Error('farmSettings id is required');
  if (!areReturnToCycleSettingsReleased()) {
    throw new Error('Return-to-cycle settings require schema 48');
  }
  const check = validateReturnToCycleDays(changes);
  if (!check.valid) throw new Error(check.errors.join('; '));
  return update(
    'farmSettings',
    farmSettingsId,
    check.normalized,
    validateFarmSetting,
    fsToSb,
    'farm_settings',
  );
}
