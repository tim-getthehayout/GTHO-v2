import { unitsFor } from '../../data/unit-references.js';
/** @file Treatment recording sheet — v1 parity. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { getAll, add } from '../../data/store.js';
import * as TreatmentEntity from '../../entities/animal-treatment.js';
import { reviewSave, inputField } from '../assistant/entry-review.js';
import { bindEntryFields } from '../assistant/entry-fields.js';
import { TREATMENT_ENTRY_FIELDS } from './treatment-entry-fields.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { animalDisplayName } from '../animals/animal-label.js';
import { isCertificationCaptureReleased } from '../../data/schema-release.js';
import {
  TREATMENT_CLASSES, getOperationStandards, hasAnyStandard, hasStandard,
} from '../cert/certification-helpers.js';
import { enumSelect, readEnum, readText, textInput, warningBanner } from '../cert/certification-fields.js';

const CLASS_LABEL_KEYS = {
  antibiotic: 'cert.classAntibiotic',
  hormone: 'cert.classHormone',
  synthetic_parasiticide: 'cert.classParasiticide',
  vaccine: 'cert.classVaccine',
  mineral_supplement: 'cert.classMineral',
  other: 'cert.classOther',
};

let treatmentSheet = null;

const SHEET_SHELL = {
  wrapId: 'treatment-sheet-wrap',
  panelId: 'treatment-sheet-panel',
  zIndex: '210',
  panelStyle: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' },
  onBackdropClick: () => treatmentSheet?.close(),
};

export function openTreatmentSheet(animal, operationId, options = {}) {
  if (animal?.isBulk) return;
  ensureSheetDOM(SHEET_SHELL);
  if (!treatmentSheet) treatmentSheet = new Sheet('treatment-sheet-wrap');
  const panel = document.getElementById('treatment-sheet-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  const todayStr = getLocalTodayStr();
  const nowTime = new Date().toTimeString().slice(0, 5);
  const displayName = animalDisplayName(animal);
  const treatmentTypes = getAll('treatmentTypes').filter(tt => !tt.archived);

  panel.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } }, [
    el('div', { style: { fontSize: '16px', fontWeight: '600' } }, ['Log treatment']),
    el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, [displayName]),
  ]));

  const dateInput = el('input', { type: 'date', value: todayStr });
  const timeInput = el('input', { type: 'time', value: nowTime });
  panel.appendChild(el('div', { className: 'two', style: { marginBottom: '10px' } }, [
    el('div', { className: 'field' }, [el('label', {}, ['Date']), dateInput]),
    el('div', { className: 'field' }, [el('label', {}, ['Time ', el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, ['optional'])]), timeInput]),
  ]));

  // Treatment type picker
  const typeSelect = el('select', { style: { width: '100%', padding: '9px 10px', border: '0.5px solid var(--border2)', borderRadius: 'var(--radius)', fontSize: '13px', background: 'var(--bg)', fontFamily: 'inherit' } }, [
    el('option', { value: '' }, ['\u2014 select \u2014']),
    ...treatmentTypes.map(tt => el('option', { value: tt.id }, [tt.name])),
  ]);
  panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Treatment type']), typeSelect]));

  // Product/drug + dose
  const productInput = el('input', { type: 'text', placeholder: 'e.g. Draxxin' });
  const doseInput = el('input', { type: 'number', min: '0', step: 'any', placeholder: 'Dose amount' });
  const doseUnit = el('select', {}, [el('option', { value: '' }, ['—']), ...unitsFor('doseUnits', operationId).map(unit => el('option', { value: unit.id }, [unit.name || unit.label || unit.abbreviation || unit.id]))]);
  panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Dose unit (optional)']),doseUnit]));
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, ['Product / drug ', el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, ['optional'])]), productInput]),
    el('div', { className: 'field' }, [el('label', {}, ['Dose ', el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, ['optional'])]), doseInput]),
  ]));

  // Withdrawal date
  const withdrawalInput = el('input', { type: 'date' });
  panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Withdrawal date ', el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, ['optional'])]), withdrawalInput]));

  // Notes
  const notesInput = el('textarea', { rows: '2', placeholder: 'Additional notes…', style: { width: '100%', padding: '8px', border: '0.5px solid var(--border2)', borderRadius: 'var(--radius)', fontSize: '14px', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'inherit', resize: 'vertical' } });
  panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Notes ', el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, ['optional'])]), notesInput]));

  let classSelect = null;
  let receiptInput = null;
  if (isCertificationCaptureReleased()) {
    const standards = getOperationStandards(getAll('operations').find((row) => row.id === operationId));
    if (hasAnyStandard(standards)) {
      classSelect = enumSelect({
        testId: 'treatment-class-select',
        value: '',
        blankLabel: t('cert.notClassified'),
        options: Object.keys(TREATMENT_CLASSES).map((code) => [code, t(CLASS_LABEL_KEYS[code])]),
      });
      receiptInput = textInput({
        testId: 'treatment-receipt-ref-input',
        value: '',
        maxLength: 120,
        placeholder: t('cert.receiptPlaceholder'),
      });
      const warnSlot = el('div', { 'data-testid': 'treatment-cert-warning-slot' });
      const refreshWarning = () => {
        clear(warnSlot);
        if (hasStandard(standards, 'aga') && classSelect.value === 'antibiotic') {
          warnSlot.appendChild(warningBanner('treatment-aga-antibiotic-warning', t('cert.agaAntibiotic')));
        }
      };
      classSelect.addEventListener('change', refreshWarning);
      panel.appendChild(el('div', { className: 'field' }, [el('label', {}, [t('cert.treatmentClass')]), classSelect]));
      panel.appendChild(el('div', { className: 'field' }, [el('label', {}, [t('cert.receiptRef')]), receiptInput]));
      panel.appendChild(warnSlot);
    }
  }

  const statusEl = el('div', { className: 'auth-error' });
  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '16px' } }, [
    el('button', { className: 'btn btn-green', onClick: reviewSave(options.review, () => {
      clear(statusEl);
      if (!typeSelect.value) { statusEl.appendChild(el('span', {}, ['Select a treatment type'])); return; }
      try {
        const record = TreatmentEntity.create({
          operationId,
          animalId: animal.id,
          treatmentTypeId: typeSelect.value,
          treatedAt: new Date(`${dateInput.value}T${timeInput.value || '12:00'}`).toISOString(),
          product: productInput.value.trim() || null,
          doseAmount: doseInput.value === '' ? null : Number(doseInput.value),
          doseUnitId: doseUnit.value || null,
          withdrawalDate: withdrawalInput.value || null,
          notes: notesInput.value.trim() || null,
          ...(classSelect ? { treatmentClass: readEnum(classSelect), receiptRef: readText(receiptInput) } : {}),
        });
        add('animalTreatments', record, TreatmentEntity.validate, TreatmentEntity.toSupabaseShape, 'animal_treatments');
        if (!options.review) treatmentSheet.close();
      } catch (err) { statusEl.appendChild(el('span', {}, [err.message])); }
    }) }, ['Save']),
    el('button', { className: 'btn btn-outline', onClick: () => treatmentSheet.close() }, ['Cancel']),
  ]));

  options.review?.bind({ ui: 'Treatment sheet', close: () => treatmentSheet.close(), entityType: 'animalTreatments', status: statusEl, fields: bindEntryFields(TREATMENT_ENTRY_FIELDS, { date: inputField(dateInput), time: inputField(timeInput), treatmentTypeId: inputField(typeSelect), product: inputField(productInput), doseAmount: inputField(doseInput), doseUnitId: inputField(doseUnit), withdrawalDate: inputField(withdrawalInput), notes: inputField(notesInput) }) });
  treatmentSheet.open();
}

export function renderTreatmentSheetMarkup() {
  return el('div');
}
