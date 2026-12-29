import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { Sheet } from '../../../ui/sheet.js';
import { isCertificationCaptureReleased } from '../../../data/schema-release.js';
import { getAll } from '../../../data/store.js';
import { display } from '../../../utils/units.js';
import { openHeatSheet } from '../../health/heat.js';
import { openCalvingSheet } from '../../health/calving.js';
import { renderDryOffButton, renderLotLactationChip, renderLambingButton, renderLotWeanButton } from '../lactation-ui.js';
import { openCullSheet, buildCulledBanner } from '../cull-sheet.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { isCertificationRecordsReleased, isUnweanedAdgReleased } from '../../../data/schema-release.js';
import { isAnimalArchived } from '../../cert/certification-helpers.js';
import { renderAttachmentsSection } from '../../cert/attachments-section.js';
import { shapeBadge } from '../../cert/certification-fields.js';
import { mountAnimalCertSection, mountTreatmentHistory } from '../cert-capture.js';
import { animalSheet, setAnimalSheet } from '../state/animals-state.js';
import { deleteAnimalFromEdit, archiveAnimalFromEdit, restoreAnimalFromEdit } from '../detail/animal-removal.js';
import { saveAnimal } from './save-animal.js';
import { buildAnimalIdentityFields } from './animal-identity-fields.js';
import { buildAnimalWeightFields } from './animal-weight-fields.js';
import { buildAnimalDamFields } from './animal-dam-fields.js';
import { buildAnimalSireFields } from './animal-sire-fields.js';

// ─── Animal Sheet (Add/Edit) ────────────────────────────────────────────

function ensureAnimalSheetDOM() {
  if (document.getElementById('ae-sheet-wrap')) return;
  document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'ae-sheet-wrap', style: { zIndex: '210' } }, [
    el('div', { className: 'sheet-backdrop', onClick: () => animalSheet?.close() }),
    el('div', { className: 'sheet-panel', id: 'ae-sheet-panel', style: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' } }),
  ]));
}

export function openAnimalSheet(existingAnimal, operationId, farmId) {
  ensureAnimalSheetDOM();
  if (!animalSheet) setAnimalSheet(new Sheet('ae-sheet-wrap'));
  const panel = document.getElementById('ae-sheet-panel');
  if (!panel) return;
  clear(panel);

  const { isEdit, unitSys, classes, previousGroupId, inputs, sexState, kind, kindButtons, setSyncKind, runSyncKind, tagRow, classFilterSlot, lotTotalEl, compositeBlock, groupPicker } =
    buildAnimalIdentityFields({ existingAnimal, operationId, panel });
  const { weightRecords, weightRow } = buildAnimalWeightFields({ existingAnimal, operationId, panel, isEdit, unitSys, inputs, lotTotalEl, groupPicker });
  const { allAnimals, damRow } = buildAnimalDamFields({ existingAnimal, operationId, panel, isEdit, classes, inputs, kind, classFilterSlot });
  const { sireRow } = buildAnimalSireFields({ existingAnimal, operationId, panel, inputs, allAnimals });

  // Notes
  inputs.notes = el('input', { type: 'text', value: existingAnimal?.notes || '' });
  panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Notes']), inputs.notes]));
  const certSlot = el('div', { 'data-testid': 'animal-cert-slot' });
  panel.appendChild(certSlot);
  inputs.certReady = mountAnimalCertSection(certSlot, { existingAnimal, operationId, inputs });
  if (isEdit && isCertificationRecordsReleased()) {
    const animalAttachments = renderAttachmentsSection({
      operationId,
      subjectType: 'animal',
      subjectId: existingAnimal.id,
      saved: true,
    });
    if (animalAttachments) panel.appendChild(animalAttachments);
  }

  // OI-0132 / SP-14: Birth date now lives in the Dam+Birth-date shared row
  // above. `inputs.birthDate` was created there; `inputs.name` is still stubbed
  // here because the Name field was dropped in a prior UI pass.
  inputs.name = { value: existingAnimal?.name || '' };

  // ── Weaning toggle (v1 gap fix) ──
  // OI-0099 Class A: wired into saveAnimal. Plus weanedDate field (locked behavior):
  //   off → weaned=false, weanedDate=null, date field disabled
  //   off → on flip → weaned=true, weanedDate defaults to today, date field enabled + editable
  //   farmer edits date while on → weanedDate takes the edited value (back-date support)
  //   on → off flip → weaned=false, weanedDate=null, date field disabled again
  if (isEdit && !existingAnimal.isBulk) {
    panel.appendChild(el('div', { className: 'div' }));
    const weanedCheck = el('input', { type: 'checkbox', style: { width: '18px', height: '18px', accentColor: 'var(--teal)', flexShrink: '0' } });
    if (existingAnimal.weaned) weanedCheck.checked = true;
    const todayStr = getLocalTodayStr();
    const weanedDateInput = el('input', {
      type: 'date',
      value: existingAnimal.weanedDate || '',
      'data-testid': 'edit-animal-weaned-date',
    });
    weanedDateInput.disabled = !weanedCheck.checked;
    weanedCheck.addEventListener('change', () => {
      if (weanedCheck.checked) {
        // Flip on — default to today if no prior date
        if (!weanedDateInput.value) weanedDateInput.value = todayStr;
        weanedDateInput.disabled = false;
      } else {
        // Flip off — clear
        weanedDateInput.value = '';
        weanedDateInput.disabled = true;
      }
    });
    panel.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0', cursor: 'pointer' } }, [
      weanedCheck,
      el('div', {}, [
        el('div', { style: { fontSize: '14px', fontWeight: '500' } }, ['Weaned']),
        el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, ['Uncheck to mark as unweaned and track in the Weaning report']),
      ]),
    ]));
    panel.appendChild(el('div', { className: 'field' }, [
      el('label', {}, ['Weaned date ', el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, ['editable to back-date'])]),
      weanedDateInput,
    ]));
    inputs.weaned = weanedCheck;
    inputs.weanedDate = weanedDateInput;

    // ── Calving history (females only, v1 gap fix) ──
    if (existingAnimal.sex === 'female') {
      panel.appendChild(el('div', { className: 'div' }));
      const calvingRecords = getAll('animalCalvingRecords').filter(r => r.damId === existingAnimal.id);
      panel.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' } }, [
        el('div', { className: 'sec', style: { margin: '0' } }, ['Calving history']),
        el('button', { className: 'btn btn-teal btn-xs', onClick: () => { animalSheet.close(); openCalvingSheet(existingAnimal, operationId); } }, ['+ Record calving']),
        renderDryOffButton(existingAnimal),
        renderLotLactationChip(existingAnimal),
        renderLambingButton(existingAnimal),
        renderLotWeanButton(existingAnimal),
      ].filter(Boolean)));
      if (calvingRecords.length) {
        for (const cr of calvingRecords.sort((a, b) => (b.calvedAt || '').localeCompare(a.calvedAt || ''))) {
          const calf = cr.calfId ? allAnimals.find(a => a.id === cr.calfId) : null;
          panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)', padding: '4px 0', borderBottom: '0.5px solid var(--border)' } }, [
            `${cr.calvedAt?.slice(0, 10) || '?'} \u00B7 ${cr.stillbirth ? 'Stillbirth' : (calf?.tagNum || calf?.name || 'Calf')} ${calf?.sex || ''}`,
          ]));
        }
      } else {
        panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, ['No calving records']));
      }

      // Confirmed bred toggle
      panel.appendChild(el('div', { className: 'div' }));
      const bredCheck = el('input', { type: 'checkbox', style: { width: '18px', height: '18px', accentColor: 'var(--teal)', flexShrink: '0' } });
      if (existingAnimal.confirmedBred) bredCheck.checked = true;
      panel.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0', cursor: 'pointer' } }, [
        bredCheck,
        el('div', {}, [
          el('div', { style: { fontSize: '14px', fontWeight: '500' } }, ['Confirmed bred']),
          el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, ['Pregnancy check / palpation confirmed']),
        ]),
      ]));
      inputs.confirmedBred = bredCheck;

      // OI-0232 (#387, Tim-locked Nov 18): confirmed-bred date sits under the
      // box and shows only while it is ticked (DB check: confirmed_bred OR
      // confirmed_bred_date IS NULL). Fresh tick → today; back-dating allowed;
      // untick → null. A legacy tick with no date shows empty and may save blank.
      const bredTodayStr = getLocalTodayStr();
      const bredDateInput = el('input', {
        type: 'date',
        value: existingAnimal.confirmedBred ? (existingAnimal.confirmedBredDate || '') : '',
        max: bredTodayStr,
        'data-testid': 'edit-animal-confirmed-bred-date',
      });
      if (existingAnimal.birthDate) bredDateInput.min = existingAnimal.birthDate;
      // Gets the auth-error look only while it holds an error, so the sheet's
      // first .auth-error stays the save status line.
      const bredDateError = el('div', {
        'data-testid': 'edit-animal-confirmed-bred-date-error',
      });
      const bredDateField = el('div', {
        className: 'field',
        'data-testid': 'edit-animal-confirmed-bred-date-field',
      }, [
        el('label', {}, [t('animal.confirmedBredDateLabel'), ' ',
          el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, [t('animal.confirmedBredDateHint')])]),
        bredDateInput,
        bredDateError,
      ]);
      bredDateField.hidden = !bredCheck.checked;
      bredCheck.addEventListener('change', () => {
        clear(bredDateError);
        if (bredCheck.checked) {
          if (!bredDateInput.value) bredDateInput.value = bredTodayStr;
          bredDateField.hidden = false;
        } else {
          bredDateInput.value = '';
          bredDateField.hidden = true;
        }
      });
      panel.appendChild(bredDateField);
      inputs.confirmedBredDate = bredDateInput;
      inputs.confirmedBredDateError = bredDateError;

      // Heat history
      panel.appendChild(el('div', { className: 'div' }));
      const heatRecords = getAll('animalHeatRecords').filter(r => r.animalId === existingAnimal.id);
      panel.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' } }, [
        el('div', { className: 'sec', style: { margin: '0' } }, ['Heat history']),
        el('button', { className: 'btn btn-teal btn-xs', onClick: () => { animalSheet.close(); openHeatSheet(existingAnimal, operationId); } }, ['+ Record heat']),
      ]));
      if (heatRecords.length) {
        for (const hr of heatRecords.sort((a, b) => (b.observedAt || '').localeCompare(a.observedAt || '')).slice(0, 5)) {
          panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)', padding: '4px 0', borderBottom: '0.5px solid var(--border)' } }, [
            `${hr.observedAt?.slice(0, 10) || '?'}${hr.notes ? ' \u00B7 ' + hr.notes : ''}`,
          ]));
        }
      } else {
        panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, ['No heat records']));
      }
    }

    // ── Weight history ──
    panel.appendChild(el('div', { className: 'div' }));
    panel.appendChild(el('div', { className: 'sec', style: { marginBottom: '6px' } }, ['Weight history']));
    const animalWeights = weightRecords.filter(w => w.animalId === existingAnimal.id).sort((a, b) => (b.recordedAt || b.date || '').localeCompare(a.recordedAt || a.date || ''));
    if (animalWeights.length) {
      const wHistEl = el('div', { style: { fontSize: '12px', color: 'var(--text2)', maxHeight: '120px', overflowY: 'auto' } });
      for (const w of animalWeights) {
        const when = (w.recordedAt || w.date || '').slice(0, 10) || '?';
        const whenCell = el('span', {}, [when]);
        if (isUnweanedAdgReleased() && w.source === 'adg_estimate') {
          whenCell.appendChild(document.createTextNode(' '));
          whenCell.appendChild(shapeBadge(`adg-weight-badge-${w.id}`, '\u2248', t('adg.badge')));
        }
        wHistEl.appendChild(el('div', { style: { display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '0.5px solid var(--border)' } }, [
          whenCell,
          el('span', { style: { fontWeight: '500' } }, [`${display(w.weightKg, 'weight', unitSys, 0)}${w.notes ? ' \u00B7 ' + w.notes : ''}`]),
        ]));
      }
      panel.appendChild(wHistEl);
    } else {
      panel.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, ['No weight records']));
    }

    // ── Treatment history ──
    panel.appendChild(el('div', { className: 'div' }));
    panel.appendChild(el('div', { className: 'sec', style: { marginBottom: '6px' } }, ['Treatment history']));
    mountTreatmentHistory(panel, existingAnimal);

  }

  // ── Cull section (individuals and composites) ──
  if (isEdit) {
    panel.appendChild(el('div', { style: { marginTop: '10px' } }));
    if (existingAnimal.active === false) {
      panel.appendChild(buildCulledBanner(existingAnimal, () => animalSheet.close()));
    } else {
      panel.appendChild(el('button', {
        className: 'btn btn-sm',
        style: { width: 'auto', background: 'var(--amber)', color: 'white' },
        'data-testid': 'open-cull-sheet',
        onClick: () => openCullSheet(existingAnimal, operationId, () => animalSheet.close()),
      }, [t('animal.cullAnimal')]));
    }
  }

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'animal-edit-status' });
  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '10px' } }, [
    el('button', { className: 'btn btn-green', onClick: () => saveAnimal(existingAnimal, sexState, inputs, operationId, farmId, previousGroupId, statusEl) }, ['Save']),
    isEdit && isCertificationCaptureReleased()
      ? (isAnimalArchived(existingAnimal)
        ? el('button', {
          className: 'btn btn-outline',
          style: { width: 'auto', padding: '12px 16px' },
          'data-testid': `animal-restore-${existingAnimal.id}`,
          onClick: () => restoreAnimalFromEdit(existingAnimal.id),
        }, [t('cert.restore')])
        : el('button', {
          className: 'btn btn-outline',
          style: { width: 'auto', padding: '12px 16px' },
          'data-testid': `animal-archive-${existingAnimal.id}`,
          onClick: () => archiveAnimalFromEdit(existingAnimal.id),
        }, [t('cert.archive')]))
      : (isEdit ? el('button', {
        className: 'btn btn-red',
        style: { width: 'auto', padding: '12px 16px' },
        'data-testid': 'animal-delete-btn',
        onClick: () => deleteAnimalFromEdit(existingAnimal.id, statusEl),
      }, ['Delete']) : null),
    el('button', { className: 'btn btn-outline', onClick: () => animalSheet.close() }, ['Cancel']),
  ].filter(Boolean)));

  inputs.kind = kind;
  setSyncKind(() => {
    const composite = kind.value === 'composite';
    tagRow.style.display = composite ? 'none' : '';
    compositeBlock.style.display = composite ? '' : 'none';
    damRow.style.display = composite ? 'none' : 'flex';
    sireRow.style.display = composite ? 'none' : '';
    if (!isEdit) weightRow.style.display = composite ? 'none' : '';
    for (const [key, btn] of Object.entries(kindButtons)) {
      btn.className = kind.value === key ? 'btn btn-teal btn-xs' : 'btn btn-outline btn-xs';
    }
  });
  runSyncKind();

  animalSheet.open();
}

// OI-0093: openAnimalMoveSheet removed along with the bulk action bar. Per-animal
// group changes now flow through Edit Animal → group picker. Group-level moves
// use the Move wizard (Events screen).
