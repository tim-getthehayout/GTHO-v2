/** @file Animal certification capture and treatment archive (held until schema 76 is released). */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, update } from '../../data/store.js';
import { isCertificationCaptureReleased, isCertificationRecordsReleased } from '../../data/schema-release.js';
import { renderAttachmentsSection } from '../cert/attachments-section.js';
import { farmZone } from '../../calcs/primitives/time.js';
import { getCurrentUserRole } from '../settings/member-management.js';
import * as TreatmentEntity from '../../entities/animal-treatment.js';
import {
  CERT_STANDARD_SHORT,
  ORIGIN_TYPES,
  SOURCE_PROGRAM_STATUSES,
  EXIT_TYPES,
  TREATMENT_CLASSES,
  getOperationStandards,
  hasAnyStandard,
  hasStandard,
  animalHasCertData,
  isTreatmentArchived,
  optNoticeDeadlineDate,
  dateInputToNoonUtc,
  noonUtcToDateInput,
  formatStandardsList,
  formatLabel,
  countActiveAttachments,
} from '../cert/certification-helpers.js';
import {
  warningBanner, enumSelect, triStateSelect, textInput, archivedBadge,
  readEnum, readTriState, readText,
} from '../cert/certification-fields.js';

const ORIGIN_KEYS = {
  born_on_farm: 'cert.originBorn',
  purchased: 'cert.originPurchased',
  unknown: 'cert.originUnknown',
};
const PROGRAM_KEYS = {
  aga_certified: 'cert.programAga',
  aga_stocker: 'cert.programAgaStocker',
  nop_certified: 'cert.programNop',
  opt_certified: 'cert.programOpt',
  none: 'cert.programNone',
  unknown: 'cert.programUnknown',
};
const EXIT_KEYS = {
  sold: 'cert.exitSold',
  harvested: 'cert.exitHarvested',
  died: 'cert.exitDied',
  other: 'cert.exitOther',
};
const CLASS_KEYS = {
  antibiotic: 'cert.classAntibiotic',
  hormone: 'cert.classHormone',
  synthetic_parasiticide: 'cert.classParasiticide',
  vaccine: 'cert.classVaccine',
  mineral_supplement: 'cert.classMineral',
  other: 'cert.classOther',
};

let showArchivedTreatments = false;

function optionPairs(map, keys) {
  return Object.keys(map).map((code) => [code, t(keys[code])]);
}

function field(label, control) {
  return el('div', { className: 'field' }, [el('label', { className: 'form-label' }, [label]), control]);
}

function preservedDisqualification(existingAnimal) {
  return {
    disqualifiedStandards: Array.isArray(existingAnimal?.disqualifiedStandards)
      ? existingAnimal.disqualifiedStandards.slice()
      : [],
    disqualifiedAt: existingAnimal?.disqualifiedAt ?? null,
    disqualificationReason: existingAnimal?.disqualificationReason ?? null,
    certifierNotifiedAt: existingAnimal?.certifierNotifiedAt ?? null,
  };
}

/**
 * Mount origin, exit, and disqualification fields when capture is released.
 * Returns null while held or when the animal has nothing to show, so Save stays synchronous.
 * @returns {Promise<void>|null}
 */
export function mountAnimalCertSection(slot, { existingAnimal, operationId, inputs }) {
  if (!isCertificationCaptureReleased()) return null;
  const operation = getAll('operations').find((row) => row.id === operationId) || getAll('operations')[0] || null;
  const standards = getOperationStandards(operation);
  if (!hasAnyStandard(standards) && !animalHasCertData(existingAnimal)) return null;

  return (async () => {
    if (!slot.isConnected) return;
    const role = await getCurrentUserRole(operationId);
    if (!slot.isConnected) return;
    const isAdmin = role === 'owner' || role === 'admin';
    const isBulk = existingAnimal?.isBulk === true;
    const headCount = existingAnimal?.bulkHeadCount ?? '';
    const showUsa = hasStandard(standards, 'aga') || existingAnimal?.bornRaisedUsa != null
      || existingAnimal?.agaAffidavitReceived != null
      || (typeof existingAnimal?.agaAffidavitRef === 'string' && existingAnimal.agaAffidavitRef.trim() !== '');
    const showAffidavit = showUsa;
    const showExit = existingAnimal?.active === false
      || existingAnimal?.exitType != null
      || (typeof existingAnimal?.exitDestination === 'string' && existingAnimal.exitDestination.trim() !== '');
    const showNotice = hasStandard(standards, 'opt') || hasStandard(standards, 'nop')
      || existingAnimal?.certifierNotifiedAt != null;

    const section = el('div', { 'data-testid': 'animal-cert-origin-section' });
    if (isBulk) {
      section.appendChild(el('p', { className: 'form-hint', 'data-testid': 'animal-cert-lot-hint' }, [
        t('cert.lotHint', { count: String(headCount) }),
      ]));
    }
    section.appendChild(el('div', { className: 'sec' }, [t('cert.originSection')]));

    const originSelect = enumSelect({
      testId: 'animal-origin-select',
      value: existingAnimal?.originType || '',
      blankLabel: t('cert.notRecorded'),
      options: optionPairs(ORIGIN_TYPES, ORIGIN_KEYS),
    });
    const sourceFarm = textInput({
      testId: 'animal-source-farm',
      value: existingAnimal?.sourceFarm || '',
      maxLength: 120,
    });
    const programSelect = enumSelect({
      testId: 'animal-source-program',
      value: existingAnimal?.sourceProgramStatus || '',
      blankLabel: t('cert.notRecorded'),
      options: optionPairs(SOURCE_PROGRAM_STATUSES, PROGRAM_KEYS),
    });
    const acquired = el('input', {
      type: 'date',
      className: 'auth-input',
      'data-testid': 'animal-acquired-date',
      value: existingAnimal?.acquiredDate || '',
    });
    section.appendChild(field(t('cert.origin'), originSelect));
    let usaSelect = null;
    if (showUsa) {
      usaSelect = triStateSelect({ testId: 'animal-born-usa', value: existingAnimal?.bornRaisedUsa });
      section.appendChild(field(t('cert.bornUsa'), usaSelect));
    }
    section.appendChild(field(t('cert.sourceFarm'), sourceFarm));
    section.appendChild(field(t('cert.sourceProgram'), programSelect));
    section.appendChild(field(t('cert.acquiredDate'), acquired));

    let affidavitSelect = null;
    let affidavitRef = null;
    if (showAffidavit) {
      affidavitSelect = triStateSelect({
        testId: 'animal-aga-affidavit',
        value: existingAnimal?.agaAffidavitReceived,
      });
      affidavitRef = textInput({
        testId: 'animal-aga-affidavit-ref',
        value: existingAnimal?.agaAffidavitRef || '',
        maxLength: 120,
      });
      section.appendChild(field(t('cert.agaAffidavit'), affidavitSelect));
      section.appendChild(field(t('cert.agaAffidavitRef'), affidavitRef));
    }

    let exitTypeSelect = null;
    let exitDestInput = null;
    if (showExit) {
      const exit = el('div', { 'data-testid': 'animal-cert-exit-section' });
      exitTypeSelect = enumSelect({
        testId: 'animal-exit-type',
        value: existingAnimal?.exitType || '',
        blankLabel: t('cert.notRecorded'),
        options: optionPairs(EXIT_TYPES, EXIT_KEYS),
      });
      exitDestInput = textInput({
        testId: 'animal-exit-destination',
        value: existingAnimal?.exitDestination || '',
        maxLength: 120,
        placeholder: t('cert.exitPlaceholder'),
      });
      exit.appendChild(field(t('cert.exitType'), exitTypeSelect));
      exit.appendChild(field(t('cert.exitDestination'), exitDestInput));
      section.appendChild(exit);
    }

    const disq = el('div', { 'data-testid': 'animal-cert-disqualification-section' });
    disq.appendChild(el('div', { className: 'sec' }, [t('cert.disqSection')]));
    if (isBulk) {
      disq.appendChild(el('p', { className: 'form-hint', 'data-testid': 'animal-disq-lot-hint' }, [
        t('cert.disqLotHint', { count: String(headCount) }),
      ]));
    }
    const warningHost = el('div');
    const tz = farmZone(operation).tz;

    let disqDate = null;
    let reasonInput = null;
    let certDate = null;
    const checks = {};

    function selectedCodes() {
      if (!isAdmin) return Array.isArray(existingAnimal?.disqualifiedStandards) ? existingAnimal.disqualifiedStandards : [];
      return ['aga', 'nop', 'opt'].filter((code) => checks[code]?.checked);
    }
    function notifiedValue() {
      if (!isAdmin) return existingAnimal?.certifierNotifiedAt ?? null;
      return certDate ? dateInputToNoonUtc(certDate.value) : (existingAnimal?.certifierNotifiedAt ?? null);
    }
    function disqualifiedWhen() {
      if (!isAdmin) return existingAnimal?.disqualifiedAt ?? null;
      return disqDate ? dateInputToNoonUtc(disqDate.value) : null;
    }
    function refreshWarning() {
      clear(warningHost);
      const when = disqualifiedWhen();
      if (!(hasStandard(standards, 'opt') && selectedCodes().includes('opt') && !notifiedValue())) return;
      let message = t('cert.optNotice');
      if (when) {
        const deadline = optNoticeDeadlineDate(when, tz);
        if (deadline) message += t('cert.optNoticeBy', { date: deadline });
      }
      warningHost.appendChild(warningBanner('animal-opt-notice-warning', message));
    }

    if (isAdmin) {
      for (const code of ['aga', 'nop', 'opt']) {
        const input = el('input', {
          type: 'checkbox',
          'data-testid': `animal-disqualified-${code}`,
        });
        input.checked = Array.isArray(existingAnimal?.disqualifiedStandards)
          && existingAnimal.disqualifiedStandards.includes(code);
        input.addEventListener('change', refreshWarning);
        checks[code] = input;
        disq.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' } }, [
          input,
          CERT_STANDARD_SHORT[code],
        ]));
      }
      disqDate = el('input', {
        type: 'date',
        className: 'auth-input',
        'data-testid': 'animal-disqualified-date',
        value: noonUtcToDateInput(existingAnimal?.disqualifiedAt),
      });
      disqDate.addEventListener('change', refreshWarning);
      reasonInput = el('textarea', {
        className: 'auth-input',
        maxlength: '500',
        rows: '2',
        'data-testid': 'animal-disqualification-reason',
      });
      reasonInput.value = existingAnimal?.disqualificationReason || '';
      disq.appendChild(field(t('cert.disqDate'), disqDate));
      disq.appendChild(field(t('cert.disqReason'), reasonInput));
      if (showNotice) {
        certDate = el('input', {
          type: 'date',
          className: 'auth-input',
          'data-testid': 'animal-certifier-notified',
          value: noonUtcToDateInput(existingAnimal?.certifierNotifiedAt),
        });
        certDate.addEventListener('change', refreshWarning);
        disq.appendChild(field(t('cert.certifierNotified'), certDate));
      }
    } else {
      const codes = formatStandardsList(existingAnimal?.disqualifiedStandards);
      const standardsText = Array.isArray(existingAnimal?.disqualifiedStandards) && existingAnimal.disqualifiedStandards.length
        ? codes
        : t('cert.disqNone');
      const dateText = noonUtcToDateInput(existingAnimal?.disqualifiedAt) || t('cert.notRecorded');
      const reasonText = (existingAnimal?.disqualificationReason || '').trim() || t('cert.notRecorded');
      const noticeText = noonUtcToDateInput(existingAnimal?.certifierNotifiedAt) || t('cert.notRecorded');
      disq.appendChild(el('div', { 'data-testid': 'animal-disqualification-readonly' }, [
        el('div', {}, [`${standardsText}`]),
        el('div', {}, [`${t('cert.disqDate')}: ${dateText}`]),
        el('div', {}, [`${t('cert.disqReason')}: ${reasonText}`]),
        el('div', {}, [`${t('cert.certifierNotified')}: ${noticeText}`]),
      ]));
      disq.appendChild(el('p', {
        className: 'form-hint',
        'data-testid': 'animal-disqualification-readonly-note',
      }, [t('cert.disqReadonly')]));
    }
    disq.appendChild(warningHost);
    refreshWarning();
    section.appendChild(disq);
    slot.appendChild(section);

    inputs.certRead = () => {
      const payload = {
        originType: readEnum(originSelect),
        sourceFarm: readText(sourceFarm),
        sourceProgramStatus: readEnum(programSelect),
        acquiredDate: acquired.value || null,
      };
      if (usaSelect) payload.bornRaisedUsa = readTriState(usaSelect);
      if (affidavitSelect) payload.agaAffidavitReceived = readTriState(affidavitSelect);
      if (affidavitRef) payload.agaAffidavitRef = readText(affidavitRef);
      if (exitTypeSelect) {
        payload.exitType = readEnum(exitTypeSelect);
        payload.exitDestination = readText(exitDestInput);
      }
      if (isAdmin) {
        payload.disqualifiedStandards = selectedCodes();
        payload.disqualifiedAt = disqDate ? dateInputToNoonUtc(disqDate.value) : null;
        payload.disqualificationReason = reasonInput ? readText(reasonInput) : null;
        payload.certifierNotifiedAt = notifiedValue();
      } else {
        Object.assign(payload, preservedDisqualification(existingAnimal));
      }
      return payload;
    };
  })();
}

function treatmentStamp(row) {
  return row?.treatedAt || row?.date || '';
}

/**
 * Treatment history rows. Archive and Show archived appear only once capture is released.
 */
export function mountTreatmentHistory(panel, animal) {
  const host = el('div', { 'data-testid': 'animal-treatment-history' });
  panel.appendChild(host);

  const draw = () => {
    clear(host);
    const released = isCertificationCaptureReleased();
    if (released) {
      host.appendChild(el('label', {
        style: { display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0 8px', fontSize: '13px' },
      }, [
        el('input', {
          type: 'checkbox',
          'data-testid': 'animal-treatments-show-archived',
          checked: showArchivedTreatments,
          onChange: (event) => {
            showArchivedTreatments = !!event.target.checked;
            draw();
          },
        }),
        t('cert.showArchived'),
      ]));
    }
    const rows = getAll('animalTreatments')
      .filter((row) => row.animalId === animal.id)
      .filter((row) => released && showArchivedTreatments ? true : !isTreatmentArchived(row))
      .sort((a, b) => treatmentStamp(b).localeCompare(treatmentStamp(a)));
    if (!rows.length) {
      host.appendChild(el('div', { style: { fontSize: '13px', color: 'var(--text2)' } }, ['No treatments recorded']));
      return;
    }
    const types = getAll('treatmentTypes');
    for (const tr of rows.slice(0, 10)) {
      const type = tr.treatmentTypeId ? types.find((item) => item.id === tr.treatmentTypeId) : null;
      const archived = isTreatmentArchived(tr);
      const meta = [treatmentStamp(tr).slice(0, 10), tr.product ? tr.product + (tr.dose ? ' @ ' + tr.dose : '') : null];
      if (released && tr.treatmentClass) meta.push(formatLabel(TREATMENT_CLASSES, tr.treatmentClass));
      host.appendChild(el('div', {
        'data-testid': `treatment-history-${tr.id}`,
        style: { display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '8px 0', borderBottom: '0.5px solid var(--border)' },
      }, [
        el('span', { style: { fontSize: '16px', flexShrink: '0' } }, ['\uD83D\uDC89']),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { style: { fontSize: '13px', fontWeight: '600' } }, [
            type?.name || 'Treatment',
            archived ? ' ' : '',
            archived ? archivedBadge(`treatment-archived-badge-${tr.id}`) : null,
          ].filter((node) => node !== '')),
          el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, [
            meta.filter(Boolean).join(' \u00B7 '),
          ]),
          isCertificationRecordsReleased() ? el('button', {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            style: { minHeight: '44px' },
            'data-testid': `treatment-attachments-${tr.id}`,
            onClick: (event) => {
              const slot = event.currentTarget.nextElementSibling;
              if (!slot) return;
              const open = slot.childNodes.length > 0;
              clear(slot);
              if (open) return;
              const section = renderAttachmentsSection({
                operationId: animal.operationId,
                subjectType: 'treatment',
                subjectId: tr.id,
                saved: true,
              });
              if (section) slot.appendChild(section);
            },
          }, [t('cert.treatmentAttachments', {
            count: String(countActiveAttachments(getAll('certificationAttachments'), 'treatment', tr.id)),
          })]) : null,
          isCertificationRecordsReleased() ? el('div', { 'data-testid': `treatment-attachments-slot-${tr.id}` }) : null,
        ]),
        released ? el('button', {
          type: 'button',
          className: 'btn btn-outline btn-xs',
          'data-testid': archived ? `treatment-restore-${tr.id}` : `treatment-archive-${tr.id}`,
          onClick: () => {
            update(
              'animalTreatments',
              tr.id,
              { archivedAt: archived ? null : new Date().toISOString() },
              TreatmentEntity.validate,
              TreatmentEntity.toSupabaseShape,
              'animal_treatments',
            );
            draw();
          },
        }, [archived ? t('cert.restore') : t('cert.archive')]) : null,
      ].filter(Boolean)));
    }
  };
  draw();
}

export function treatmentClassOptions() {
  return optionPairs(TREATMENT_CLASSES, CLASS_KEYS);
}
