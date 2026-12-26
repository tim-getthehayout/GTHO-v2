/** @file Settings card for operation certification standards. Held until schema 76 is released. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, update } from '../../data/store.js';
import { isCertificationCaptureReleased } from '../../data/schema-release.js';
import * as OperationEntity from '../../entities/operation.js';
import { getCurrentUserRole } from './member-management.js';
import {
  CERT_STANDARDS, getOperationStandards, shouldWarnOptWithoutNop,
} from '../cert/certification-helpers.js';
import { warningBanner } from '../cert/certification-fields.js';

const LABEL_KEYS = {
  aga: 'cert.standardAga',
  nop: 'cert.standardNop',
  opt: 'cert.standardOpt',
};

function selectedCodes(boxes) {
  return CERT_STANDARDS.filter((code) => boxes[code]?.checked);
}

function paint(section, operation, role) {
  clear(section);
  section.appendChild(el('h3', { className: 'settings-section-title' }, [t('cert.settingsTitle')]));
  const standards = getOperationStandards(operation);
  const admin = role === 'owner' || role === 'admin';
  if (!admin) {
    const names = standards.map((code) => t(LABEL_KEYS[code]));
    section.appendChild(el('p', { 'data-testid': 'settings-cert-standards-readonly' }, [
      names.length ? names.join(', ') : t('cert.noneNeutral'),
    ]));
    section.appendChild(el('p', { className: 'form-hint' }, [t('cert.adminOnlyStandards')]));
    return;
  }

  section.appendChild(el('p', { className: 'form-hint' }, [t('cert.settingsHelper')]));
  const boxes = {};
  for (const code of CERT_STANDARDS) {
    const input = el('input', {
      type: 'checkbox',
      'data-testid': `settings-cert-${code}`,
    });
    input.checked = standards.includes(code);
    boxes[code] = input;
    section.appendChild(el('label', { className: 'form-label' }, [
      input,
      ` ${t(LABEL_KEYS[code])}`,
    ]));
  }
  const warningSlot = el('div', { 'data-testid': 'settings-cert-warning-slot' });
  section.appendChild(warningSlot);
  const status = el('div', { className: 'auth-error', 'data-testid': 'settings-cert-status' });
  section.appendChild(status);

  const refreshWarning = () => {
    clear(warningSlot);
    if (shouldWarnOptWithoutNop(selectedCodes(boxes))) {
      warningSlot.appendChild(warningBanner('cert-opt-without-nop-warning', t('cert.optWithoutNop')));
    }
  };
  for (const code of CERT_STANDARDS) {
    boxes[code].addEventListener('change', refreshWarning);
  }
  refreshWarning();

  section.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    'data-testid': 'settings-cert-save',
    onClick: () => {
      clear(status);
      const next = selectedCodes(boxes);
      update(
        'operations',
        operation.id,
        { certificationStandards: next },
        OperationEntity.validate,
        OperationEntity.toSupabaseShape,
        'operations',
      );
      status.appendChild(el('span', {}, [t('action.save')]));
    },
  }, [t('action.save')]));
}

export function renderCertificationStandardsCard(operationId) {
  if (!isCertificationCaptureReleased()) return null;
  const operation = getAll('operations').find((row) => row.id === operationId) || getAll('operations')[0];
  if (!operation) return null;
  const section = el('div', { className: 'card settings-card', 'data-testid': 'settings-cert-standards' }, [
    el('h3', { className: 'settings-section-title' }, [t('cert.settingsTitle')]),
    el('p', { className: 'form-hint' }, [t('members.loading')]),
  ]);
  getCurrentUserRole(operationId).then((role) => {
    if (!section.isConnected) return;
    paint(section, getAll('operations').find((row) => row.id === operation.id) || operation, role);
  });
  return section;
}
