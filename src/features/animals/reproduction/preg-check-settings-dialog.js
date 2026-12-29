import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import {
  updateFarmPregCheckSettings,
  validatePregCheckThresholds,
  PREG_CHECK_SPECIES_SECTIONS,
  areReturnToCycleSettingsReleased,
  updateFarmReturnToCycleSettings,
  validateReturnToCycleDays,
  RETURN_TO_CYCLE_SPECIES_SECTIONS,
} from '../../settings/preg-check-settings.js';

/**
 * OI-0099: Inline "Add AI bull" sub-dialog. Opens a modal overlay from within
 * the Edit Animal sire picker. Captures name (required), tag (optional),
 * breed (optional). On save: creates an `ai_bulls` row via the standard 5-param
 * add() flow, then invokes `onSelected(newBull.id)` so the caller can set
 * `sireAiBullId` on the current animal without closing the Edit Animal dialog.
 */
/**
 * Pb0: Preg check settings dialog — per-species thresholds; Ps0 shared write path.
 * Gc0 AND shown read-only. Pg0 caller hides the button until schema 47 released.
 */
export function openPregCheckSettingsDialog(farmSettingsRow, onSaved) {
  const overlay = el('div', {
    'data-testid': 'preg-check-settings-overlay',
    style: {
      position: 'fixed', top: '0', left: '0', right: '0', bottom: '0',
      background: 'rgba(0,0,0,0.5)', zIndex: '320',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    },
  });
  const card = el('div', {
    className: 'card',
    style: { padding: 'var(--space-5)', maxWidth: '420px', width: '92%', maxHeight: '90vh', overflowY: 'auto' },
  });
  card.appendChild(el('div', {
    style: { fontSize: '16px', fontWeight: '600', marginBottom: 'var(--space-3)' },
  }, [t('animal.pregCheckSettings') || 'Preg check settings']));
  card.appendChild(el('div', {
    style: { fontSize: '12px', color: 'var(--text2)', marginBottom: 'var(--space-3)' },
  }, [t('animal.pregCheckCombineAnd') || 'Combine rule: AND (farm-wide)']));

  const inputs = {};
  for (const section of PREG_CHECK_SPECIES_SECTIONS) {
    card.appendChild(el('div', {
      style: { fontSize: '13px', fontWeight: '600', margin: '10px 0 6px' },
    }, [section.label]));
    for (const [key, label] of [
      [section.exposureKey, t('settings.pregCheckMinDaysSinceExposure') || 'Min days since exposure'],
      [section.postKey, t('settings.pregCheckMinDaysPostPartum') || 'Min days post-partum'],
    ]) {
      const defaults = {
        pregCheckMinDaysSinceExposureCattle: 35,
        pregCheckMinDaysPostCalvingCattle: 45,
        pregCheckMinDaysSinceExposureSheep: 25,
        pregCheckMinDaysPostCalvingSheep: 30,
        pregCheckMinDaysSinceExposureGoat: 25,
        pregCheckMinDaysPostCalvingGoat: 30,
      };
      const current = farmSettingsRow?.[key];
      const value = Number.isFinite(current) ? String(current) : String(defaults[key]);
      const input = el('input', {
        type: 'number', min: '0', max: '365', step: '1',
        className: 'auth-input',
        value,
        'data-testid': `preg-check-settings-${key}`,
        style: { width: '100%', boxSizing: 'border-box' },
      });
      inputs[key] = input;
      card.appendChild(el('div', { className: 'field', style: { marginBottom: '6px' } }, [
        el('label', { className: 'form-label' }, [label]),
        input,
      ]));
    }
  }

  const rtcInputs = {};
  if (areReturnToCycleSettingsReleased()) {
    card.appendChild(el('div', {
      style: { fontSize: '13px', fontWeight: '600', margin: '16px 0 6px' },
    }, [t('settings.returnToCycleSection') || 'Return to cycle (due band)']));
    card.appendChild(el('div', {
      style: { fontSize: '12px', color: 'var(--text2)', marginBottom: 'var(--space-2)' },
    }, [t('settings.returnToCycleDays') || 'Return-to-cycle days']));
    for (const section of RETURN_TO_CYCLE_SPECIES_SECTIONS) {
      const current = farmSettingsRow?.[section.key];
      const value = Number.isFinite(current) ? String(current) : String(section.defaultDays);
      const input = el('input', {
        type: 'number', min: '0', max: '365', step: '1',
        className: 'auth-input',
        value,
        'data-testid': `return-to-cycle-settings-${section.key}`,
        style: { width: '100%', boxSizing: 'border-box' },
      });
      rtcInputs[section.key] = input;
      card.appendChild(el('div', { className: 'field', style: { marginBottom: '6px' } }, [
        el('label', { className: 'form-label' }, [`${section.label}: ${t('settings.returnToCycleDays') || 'Return-to-cycle days'}`]),
        input,
      ]));
    }
  }

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'preg-check-settings-status' });
  card.appendChild(statusEl);
  card.appendChild(el('div', { className: 'btn-row', style: { marginTop: '10px' } }, [
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'preg-check-settings-save',
      onClick: () => {
        clear(statusEl);
        const values = {};
        for (const key of Object.keys(inputs)) values[key] = inputs[key].value;
        const check = validatePregCheckThresholds(values);
        if (!check.valid) {
          statusEl.appendChild(el('span', {}, [check.errors.join('; ')]));
          return;
        }
        let rtcNormalized = null;
        if (areReturnToCycleSettingsReleased()) {
          const rtcValues = {};
          for (const key of Object.keys(rtcInputs)) rtcValues[key] = rtcInputs[key].value;
          const rtcCheck = validateReturnToCycleDays(rtcValues);
          if (!rtcCheck.valid) {
            statusEl.appendChild(el('span', {}, [rtcCheck.errors.join('; ')]));
            return;
          }
          rtcNormalized = rtcCheck.normalized;
        }
        try {
          updateFarmPregCheckSettings(farmSettingsRow.id, check.normalized);
          if (rtcNormalized) {
            updateFarmReturnToCycleSettings(farmSettingsRow.id, rtcNormalized);
          }
          overlay.remove();
          if (onSaved) onSaved();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('action.save') || 'Save']),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'preg-check-settings-cancel',
      onClick: () => overlay.remove(),
    }, [t('action.cancel') || 'Cancel']),
  ]));
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}
