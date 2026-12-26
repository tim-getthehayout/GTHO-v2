/** @file OI-0256 — 100% stored feed (bale grazing) / event_paddock_windows.no_pasture helpers. */

import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getById } from '../../data/store.js';
import { isCertificationCaptureReleased } from '../../data/schema-release.js';
import { CONFINEMENT_REASONS, getOperationStandards, hasAnyStandard, windowHasConfinement } from '../cert/certification-helpers.js';
import { enumSelect, readEnum, readText, textInput } from '../cert/certification-fields.js';

const REASON_LABEL_KEYS = {
  inclement_weather: 'cert.reasonWeather',
  health_safety: 'cert.reasonHealth',
  birthing_weaning: 'cert.reasonBirthing',
  shearing_sorting_handling: 'cert.reasonHandling',
  pasture_protection: 'cert.reasonPasture',
  breeding: 'cert.reasonBreeding',
  night_confinement: 'cert.reasonNight',
  other: 'cert.reasonOther',
};

/**
 * Optional reason and note for a no-pasture or confinement window.
 * Hidden fields read back as null so a new window does not keep a stale reason.
 */
export function shouldOfferConfinementCapture(operationId, existing) {
  if (!isCertificationCaptureReleased()) return false;
  const operation = getAll('operations').find((row) => row.id === operationId) || getAll('operations')[0];
  return hasAnyStandard(getOperationStandards(operation)) || windowHasConfinement(existing);
}

export function confinementCaptureVisible(noPasture, locationIds, existing) {
  if (noPasture) return true;
  if ((locationIds || []).some((id) => getById('locations', id)?.type === 'confinement')) return true;
  return windowHasConfinement(existing);
}

export function renderConfinementReasonFields({ reason = null, note = null, visible = false, testIdPrefix = 'confinement' } = {}) {
  const reasonSelect = enumSelect({
    testId: `${testIdPrefix}-reason`,
    value: reason || '',
    blankLabel: t('cert.notRecorded'),
    options: Object.keys(CONFINEMENT_REASONS).map((code) => [code, t(REASON_LABEL_KEYS[code])]),
  });
  const noteInput = textInput({
    testId: `${testIdPrefix}-note`,
    value: note || '',
    maxLength: 500,
    placeholder: t('cert.confinementNote'),
  });
  const container = el('div', {
    'data-testid': `${testIdPrefix}-confinement-fields`,
    style: { display: visible ? '' : 'none' },
  }, [
    el('label', { className: 'form-label' }, [t('cert.confinementReason')]),
    reasonSelect,
    el('label', { className: 'form-label' }, [t('cert.confinementNote')]),
    noteInput,
  ]);
  return {
    container,
    reasonSelect,
    noteInput,
    setVisible(next) {
      container.style.display = next ? '' : 'none';
    },
    read() {
      if (container.style.display === 'none') return { confinementReason: null, confinementNote: null };
      return { confinementReason: readEnum(reasonSelect), confinementNote: readText(noteInput) };
    },
  };
}

/** True when this paddock window is flagged 100% stored feed (Lv1). */
export function isNoPasturePw(pw) {
  return !!pw?.noPasture;
}

/**
 * Sk1: skip open+close pasture residual when the window is no_pasture.
 * Callers still gate confinement separately via isConfinementLocation.
 */
export function skipsPastureResidual(pw) {
  return isNoPasturePw(pw);
}

/**
 * Lv1 checkbox wired to no_pasture. Reuses i18n event.storedFeedOnly.
 * @returns {{ container: HTMLElement, input: HTMLInputElement, isChecked: () => boolean }}
 */
export function renderStoredFeedOnlyCheckbox({ checked = false, testId = 'no-pasture-checkbox', onChange } = {}) {
  const input = el('input', {
    type: 'checkbox',
    style: { width: '18px', height: '18px', accentColor: 'var(--color-tan-base, #D4A76A)' },
    'data-testid': testId,
  });
  input.checked = !!checked;
  if (typeof onChange === 'function') {
    input.addEventListener('change', () => onChange(input.checked));
  }
  const container = el('div', {
    className: 'field',
    'data-testid': `${testId}-wrap`,
    style: { marginTop: 'var(--space-2)', marginBottom: 'var(--space-2)' },
  }, [
    el('label', {
      style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' },
    }, [input, (() => { const label = t('event.storedFeedOnly'); return label === 'event.storedFeedOnly' ? '100% stored feed (bale grazing)' : label; })()]),
  ]);
  return {
    container,
    input,
    isChecked: () => !!input.checked,
  };
}
