import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll } from '../../../data/store.js';
import { display } from '../../../utils/units.js';
import { openHeatSheet } from '../../health/heat.js';
import { openCalvingSheet } from '../../health/calving.js';
import { renderDryOffButton, renderLotLactationChip, renderLambingButton, renderLotWeanButton } from '../lactation-ui.js';
import { getLocalTodayStr } from '../../../utils/date-utils.js';
import { isUnweanedAdgReleased } from '../../../data/schema-release.js';
import { shapeBadge } from '../../cert/certification-fields.js';
import { mountTreatmentHistory } from '../cert-capture.js';
import { animalSheet } from '../state/animals-state.js';

export function buildAnimalDetailSections({ existingAnimal, operationId, panel, isEdit, unitSys, inputs, weightRecords, allAnimals }) {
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
}
