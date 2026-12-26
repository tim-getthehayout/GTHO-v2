/** @file Calving recording sheet — CP-37. Reusable per V2_UX_FLOWS.md §14.7. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { getAll, getById, add, update, maybeSplitForGroup, runDurableWrite } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { convert, unitLabel } from '../../utils/units.js';
import * as CalvingEntity from '../../entities/animal-calving-record.js';
import * as AnimalEntity from '../../entities/animal.js';
import * as WeightRecordEntity from '../../entities/animal-weight-record.js';
import * as MembershipEntity from '../../entities/animal-group-membership.js';
import { reviewSave, inputField } from '../assistant/entry-review.js';
import { bindEntryFields } from '../assistant/entry-fields.js';
import { CALVING_ENTRY_FIELDS } from './calving-entry-fields.js';
import { isCalendarDate, optionalFormNumber } from '../../utils/form-values.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { animalDisplayName, aiBullDisplayName } from '../animals/animal-label.js';
import { isAnimalArchived } from '../cert/certification-helpers.js';
import { deriveBullExposureIntervals } from '../../calcs/bull-exposure.js';
import {
  newbornClassesFor, isAllowedNewbornClass, newbornNoun, damGroupDefault, defaultSireForCalving,
} from './calving-defaults.js';

let calvingSheet = null;

const SHEET_SHELL = {
  wrapId: 'calving-sheet-wrap',
  panelId: 'calving-sheet-panel',
  zIndex: '210',
  panelStyle: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' },
  onBackdropClick: () => calvingSheet?.close(),
};

export function openCalvingSheet(dam, operationId, options = {}) {
  if (dam?.isBulk) return;
  ensureSheetDOM(SHEET_SHELL);
  if (!calvingSheet) calvingSheet = new Sheet('calving-sheet-wrap');
  const panel = document.getElementById('calving-sheet-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  // Tw0 (R11): each offspring is its own durable write, so the key and `committed` re-arm per save.
  const newExecutionKey = () => JSON.stringify([operationId, 'calving', crypto.randomUUID(), 1]);
  let executionKey = newExecutionKey();
  let committed = false;
  let savedCount = 0;
  let reassignAsked = false;
  const rejected = { calfClassId: null, calfGroupId: null, sire: null };
  const todayStr = getLocalTodayStr();
  const unitSys = getUnitSystem();
  const displayName = animalDisplayName(dam);
  const allClasses = getAll('animalClasses');
  const classes = allClasses.filter(c => !c.archived);
  const groups = getAll('groups').filter(g => !g.archivedAt);
  const cls = dam.classId ? getById('animalClasses', dam.classId) : null;
  const isDairy = cls?.species === 'dairy_cattle';
  // Cl0 / Pk0 (R1-R4, R6): newborn classes of the dam's species, default the oldest.
  const newborn = newbornClassesFor(dam, allClasses);
  const noun = newbornNoun(newborn.species);
  const nounText = t(`health.calvingNewborn.${noun}`);
  const nounTitle = t(`health.calvingNewbornTitle.${noun}`);

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('health.calvingTitle')]));
  panel.appendChild(el('p', { className: 'form-hint', style: { marginBottom: 'var(--space-3)' } }, [displayName]));

  // Date
  panel.appendChild(el('label', { className: 'form-label' }, [t('health.calvingDate')]));
  const dateInput = el('input', { type: 'date', className: 'auth-input', value: todayStr, 'data-testid': 'calving-sheet-date' });
  panel.appendChild(dateInput);

  // Stillbirth
  const stillbirthCheck = el('input', { type: 'checkbox', 'data-testid': 'calving-sheet-stillbirth' });
  panel.appendChild(el('label', {
    className: 'form-label',
    style: { display: 'flex', alignItems: 'center', gap: 'var(--space-3)', cursor: 'pointer', marginTop: 'var(--space-3)' },
  }, [stillbirthCheck, t('health.calvingStillbirth')]));

  // Calf details
  panel.appendChild(el('label', { className: 'form-label' }, [t('health.calvingCalfTag')]));
  const calfTagInput = el('input', { type: 'text', className: 'auth-input', value: '', 'data-testid': 'calving-sheet-calf-tag' });
  panel.appendChild(calfTagInput);

  // Calf sex
  panel.appendChild(el('label', { className: 'form-label' }, [t('health.calvingCalfSex')]));
  const calfSexState = { value: 'female' };
  const sexRow = el('div', { className: 'btn-row', 'data-testid': 'calving-sheet-calf-sex' });
  const renderSex = () => {
    clear(sexRow);
    sexRow.appendChild(el('button', {
      className: `btn btn-sm ${calfSexState.value === 'female' ? 'btn-green' : 'btn-outline'}`,
      onClick: () => { calfSexState.value = 'female'; renderSex(); },
    }, [t('animal.sexFemale')]));
    sexRow.appendChild(el('button', {
      className: `btn btn-sm ${calfSexState.value === 'male' ? 'btn-green' : 'btn-outline'}`,
      onClick: () => { calfSexState.value = 'male'; renderSex(); },
    }, [t('animal.sexMale')]));
  };
  renderSex();
  panel.appendChild(sexRow);

  // Calf weight
  const wLabel = `${t('health.calvingCalfWeight')} (${unitLabel('weight', unitSys)})`;
  panel.appendChild(el('label', { className: 'form-label' }, [wLabel]));
  const calfWeightInput = el('input', { type: 'number', className: 'auth-input settings-input', value: '', 'data-testid': 'calving-sheet-calf-weight' });
  panel.appendChild(calfWeightInput);

  // Calf class (Pk0: only newborn classes of the dam's species; R7 hint when there is none)
  panel.appendChild(el('label', { className: 'form-label' }, [t('health.calvingCalfClass')]));
  const calfClassSelect = el('select', { className: 'auth-select', 'data-testid': 'calving-sheet-calf-class' }, [
    el('option', { value: '' }, ['—']),
    ...newborn.classes.map(c => el('option', { value: c.id }, [newborn.speciesKnown ? c.name : `${c.name} (${t(`animal.species.${c.species}`)})`])),
  ]);
  calfClassSelect.value = newborn.defaultId || '';
  panel.appendChild(calfClassSelect);
  if (newborn.speciesKnown && !newborn.classes.length) {
    panel.appendChild(el('div', { className: 'form-hint', 'data-testid': 'calving-sheet-class-hint' }, [
      t('health.calvingNoNewbornClass', { newborn: nounTitle, species: t(`health.calvingSpeciesPlural.${newborn.species}`) }),
    ]));
  }

  // Calf group (Gm0 / R5: the dam's one open group, else blank; banner names the group)
  const groupDefault = damGroupDefault(dam.id, getAll('animalGroupMemberships'), getAll('groups'));
  panel.appendChild(el('label', { className: 'form-label' }, [t('health.calvingCalfGroup')]));
  const calfGroupSelect = el('select', { className: 'auth-select', 'data-testid': 'calving-sheet-calf-group' }, [
    el('option', { value: '' }, [t('animal.noGroup')]),
    ...groups.map(g => el('option', { value: g.id }, [g.name])),
  ]);
  calfGroupSelect.value = groupDefault.groupId || '';
  panel.appendChild(calfGroupSelect);
  const groupBanner = el('div', { className: 'form-hint', 'data-testid': 'calving-sheet-group-banner' });
  panel.appendChild(groupBanner);
  if (groupDefault.reason === 'several') {
    panel.appendChild(el('div', { className: 'form-hint', 'data-testid': 'calving-sheet-group-hint' }, [t('health.calvingGroupSeveral')]));
  }
  const syncGroupBanner = () => {
    const group = calfGroupSelect.value ? groups.find(g => g.id === calfGroupSelect.value) : null;
    groupBanner.hidden = !group || stillbirthCheck.checked;
    groupBanner.textContent = group ? t('health.calvingGroupBanner', { newborn: nounTitle, group: group.name }) : '';
  };
  calfGroupSelect.addEventListener('change', syncGroupBanner);
  stillbirthCheck.addEventListener('change', syncGroupBanner);
  syncGroupBanner();

  // Sire (Sr0 / R13): default from the dam's latest eligible breeding record, else the single counted
  // exposed bull; never the dam's own sire. Always editable; recomputed on a date change until edited.
  const aiBulls = getAll('aiBulls').filter(b => b.operationId === operationId || !b.operationId);
  const allSireBulls = getAll('animals').filter(a => a.operationId === operationId && a.sex === 'male' && a.isBulk !== true);
  const sire = { kind: 'bull', sireAnimalId: null, sireAiBullId: null, edited: false };
  const sireBulls = () => {
    const listed = allSireBulls.filter(a => a.active !== false && !isAnimalArchived(a));
    if (sire.sireAnimalId && !listed.some(b => b.id === sire.sireAnimalId)) {
      const extra = allSireBulls.find(b => b.id === sire.sireAnimalId);
      if (extra) listed.push(extra);
    }
    return listed;
  };
  const sireBullLabel = (b) => {
    const name = animalDisplayName(b);
    return b.active === false ? t('health.calvingSireInactive', { name }) : name;
  };
  const exposureIntervals = deriveBullExposureIntervals({
    animals: getAll('animals'), animalClasses: allClasses,
    memberships: getAll('animalGroupMemberships'), eventGroupWindows: getAll('eventGroupWindows'), cattleOnly: false,
  });
  const computeSireDefault = () => defaultSireForCalving({
    dam: getById('animals', dam.id) || dam, damClass: cls, calvingDate: dateInput.value,
    breedingRecords: getAll('animalBreedingRecords'), calvingRecords: getAll('animalCalvingRecords'),
    intervals: exposureIntervals, farmSettings: getAll('farmSettings')[0] || null,
  });
  panel.appendChild(el('label', { className: 'form-label' }, [t('health.calvingSire')]));
  const sireKindRow = el('div', { className: 'btn-row', 'data-testid': 'calving-sheet-sire-kind' });
  const sireBullSelect = el('select', { className: 'auth-select', 'data-testid': 'calving-sheet-sire-bull' }, [
    el('option', { value: '' }, [t('health.calvingSireNone')]),
  ]);
  const sireAiSelect = el('select', { className: 'auth-select', 'data-testid': 'calving-sheet-sire-ai' }, [
    el('option', { value: '' }, [t('health.calvingSireNone')]),
    ...aiBulls.map(b => el('option', { value: b.id }, [aiBullDisplayName(b)])),
  ]);
  const renderSire = () => {
    clear(sireKindRow);
    for (const kind of ['bull', 'ai']) {
      sireKindRow.appendChild(el('button', {
        type: 'button', 'data-testid': `calving-sheet-sire-kind-${kind}`,
        className: `btn btn-sm ${sire.kind === kind ? 'btn-green' : 'btn-outline'}`,
        onClick: () => { sire.kind = kind; renderSire(); },
      }, [t(kind === 'bull' ? 'health.calvingSireBull' : 'health.calvingSireAi')]));
    }
    sireBullSelect.hidden = sire.kind !== 'bull';
    sireAiSelect.hidden = sire.kind !== 'ai';
    const bulls = sireBulls();
    clear(sireBullSelect);
    sireBullSelect.appendChild(el('option', { value: '' }, [t('health.calvingSireNone')]));
    for (const b of bulls) sireBullSelect.appendChild(el('option', { value: b.id }, [sireBullLabel(b)]));
    sireBullSelect.value = sire.sireAnimalId || '';
    sireAiSelect.value = sire.sireAiBullId || '';
  };
  const applySire = ({ sireAnimalId, sireAiBullId }) => {
    sire.sireAnimalId = sireAnimalId || null;
    sire.sireAiBullId = sireAnimalId ? null : (sireAiBullId || null);
    sire.kind = sire.sireAiBullId ? 'ai' : 'bull';
    renderSire();
  };
  sireBullSelect.addEventListener('change', () => { sire.edited = true; applySire({ sireAnimalId: sireBullSelect.value }); });
  sireAiSelect.addEventListener('change', () => { sire.edited = true; applySire({ sireAiBullId: sireAiSelect.value }); });
  dateInput.addEventListener('change', () => { if (!sire.edited) applySire(computeSireDefault()); });
  applySire(computeSireDefault());
  panel.appendChild(sireKindRow);
  panel.appendChild(sireBullSelect);
  panel.appendChild(sireAiSelect);

  // Dried off date (dairy only)
  if (isDairy) {
    panel.appendChild(el('label', { className: 'form-label' }, [t('health.calvingDriedOff')]));
    const driedInput = el('input', { type: 'date', className: 'auth-input', value: '', 'data-testid': 'calving-sheet-dried-off' });
    panel.appendChild(driedInput);
  }

  // Notes
  panel.appendChild(el('label', { className: 'form-label' }, [t('health.calvingNotes')]));
  const notesInput = el('textarea', {
    className: 'auth-input', value: '', 'data-testid': 'calving-sheet-notes',
    style: { minHeight: '40px', resize: 'vertical' },
  });
  panel.appendChild(notesInput);

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'calving-sheet-status' });
  panel.appendChild(statusEl);

  // Tw0 (R11): after a Save the sheet stays open to add another offspring (normal sheet only).
  const savedEl = el('div', { 'data-testid': 'calving-sheet-saved', hidden: true });
  panel.appendChild(savedEl);
  const resetForAnother = () => {
    executionKey = newExecutionKey();
    committed = false;
    calfTagInput.value = '';
    calfWeightInput.value = '';
    notesInput.value = '';
    stillbirthCheck.checked = false;
    calfSexState.value = 'female';
    renderSex();
    syncGroupBanner();
    savedEl.hidden = true;
    clear(savedEl);
  };
  const showSaved = (tag) => {
    clear(savedEl);
    savedEl.appendChild(el('div', { className: 'form-hint', 'data-testid': 'calving-sheet-saved-count' }, [
      t('health.calvingSavedCount', { tag: tag || t('health.calvingUntagged', { newborn: nounText }), n: savedCount }),
    ]));
    savedEl.appendChild(el('div', { className: 'btn-row' }, [
      el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'calving-sheet-add-another', onClick: resetForAnother },
        [t('health.calvingAddAnother', { newborn: nounText })]),
      el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'calving-sheet-done', onClick: () => calvingSheet.close() },
        [t('health.calvingDone')]),
    ]));
    savedEl.hidden = false;
  };

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', {
      className: 'btn btn-green', 'data-testid': 'calving-sheet-save',
      onClick: reviewSave(options.review, () => {
        clear(statusEl);
        try {
          if (committed) return;
          if (!isCalendarDate(dateInput.value)) throw new Error(t('manualEntry.invalidDate'));
          const weight = optionalFormNumber(calfWeightInput.value);
          if (weight !== null && weight <= 0) throw new Error(t('manualEntry.invalidNumber'));
          if (getById('animals', dam.id)?.operationId !== operationId) throw new Error(t('manualEntry.invalidReference'));
          // R9: an off-species or non-newborn class (or any id the review set that is not listed) is rejected.
          if (rejected.calfClassId || !isAllowedNewbornClass(dam, calfClassSelect.value, allClasses)) throw new Error(t('manualEntry.invalidReference'));
          if (rejected.calfGroupId) throw new Error(t('manualEntry.invalidReference'));
          if (!stillbirthCheck.checked && calfGroupSelect.value && !getById('groups', calfGroupSelect.value)) throw new Error(t('manualEntry.invalidReference'));
          if (rejected.sire) throw new Error(t('manualEntry.invalidReference'));
          if (sire.sireAnimalId && getById('animals', sire.sireAnimalId)?.operationId !== operationId) throw new Error(t('manualEntry.invalidReference'));
          if (sire.sireAiBullId && !getById('aiBulls', sire.sireAiBullId)) throw new Error(t('manualEntry.invalidReference'));
          const savedTag = calfTagInput.value.trim();
          const driedOff = panel.querySelector('[data-testid="calving-sheet-dried-off"]')?.value;
          if (driedOff && !isCalendarDate(driedOff)) throw new Error(t('manualEntry.invalidDate'));
          const write = () => {
            const calvedAt = new Date(dateInput.value + 'T12:00:00Z').toISOString();
            let calfId = null;

            // Create calf animal (unless stillbirth with no tag)
            if (!stillbirthCheck.checked || calfTagInput.value.trim()) {
              const calf = AnimalEntity.create({
                operationId,
                tagNum: calfTagInput.value.trim() || null,
                sex: calfSexState.value,
                classId: calfClassSelect.value || null,
                birthDate: dateInput.value,
                damId: dam.id,
                // Sr0: the selected sire, never the dam's own sire (the grandsire copy is gone).
                sireAnimalId: sire.sireAnimalId,
                sireAiBullId: sire.sireAiBullId,
                ...(stillbirthCheck.checked ? { active: false, cullDate: dateInput.value, cullReason: 'Died (natural)', cullNotes: ['Stillborn', notesInput.value.trim()].filter(Boolean).join(' — ') } : {}),
              });
              add('animals', calf, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
              calfId = calf.id;

              // Record birth weight if provided
              let calfWeightKg = weight;
              if (calfWeightKg > 0) {
                if (unitSys === 'imperial') calfWeightKg = convert(calfWeightKg, 'weight', 'toMetric');
                const wr = WeightRecordEntity.create({
                  operationId, animalId: calf.id,
                  recordedAt: calvedAt, weightKg: calfWeightKg, source: 'calving',
                });
                add('animalWeightRecords', wr, WeightRecordEntity.validate,
                  WeightRecordEntity.toSupabaseShape, 'animal_weight_records');
              }

              // Assign calf to group
              if (!stillbirthCheck.checked && calfGroupSelect.value) {
                const membership = MembershipEntity.create({
                  operationId, animalId: calf.id,
                  groupId: calfGroupSelect.value,
                  dateJoined: dateInput.value, reason: 'calving',
                });
                add('animalGroupMemberships', membership, MembershipEntity.validate,
                  MembershipEntity.toSupabaseShape, 'animal_group_memberships');

                // OI-0094 entry #5: split the group's open event window so calcs reflect the new calf.
                // OI-0137: changeDate must be today, never the (possibly backdated) calving date —
                // a backdated date makes maybeSplitForGroup compute 0 head against the still-open
                // window and silently delegate to closeGroupWindow with date_left < date_joined.
                maybeSplitForGroup(calfGroupSelect.value, getLocalTodayStr());
              }
            }

            // Create calving record
            const driedOffEl = panel.querySelector('[data-testid="calving-sheet-dried-off"]');
            const calvingRecord = CalvingEntity.create({
              operationId,
              damId: dam.id,
              calfId,
              calvedAt,
              sireAnimalId: sire.sireAnimalId,
              sireAiBullId: sire.sireAiBullId,
              stillbirth: stillbirthCheck.checked,
              driedOffDate: driedOffEl?.value || null,
              notes: notesInput.value.trim() || null,
            });
            add('animalCalvingRecords', calvingRecord, CalvingEntity.validate,
              CalvingEntity.toSupabaseShape, 'animal_calving_records');
            // Required even for stillbirths and when the optional class prompt is declined.
            update('animals', dam.id, { confirmedBred: false, confirmedBredDate: null },
              AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');

            return calvingRecord.id;
          };
          // Reviewed entry already has the host's durable transaction.
          if (options.review) write();
          else {
            runDurableWrite(executionKey, write);
            committed = true;
            savedCount += 1;
            showSaved(savedTag);
          }

          // A27: Class reassignment prompt (non-blocking), asked once per sheet session (R11).
          if (cls && cls.role === 'heifer' && !reassignAsked) {
            reassignAsked = true;
            const cowClasses = classes.filter(c => c.role === 'cow' && c.species === cls.species);
            if (cowClasses.length && window.confirm(t('health.calvingReassignPrompt'))) {
              update('animals', dam.id, { classId: cowClasses[0].id },
                AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
            }
          }
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      }),
    }, [t('action.save')]),
    el('button', { className: 'btn btn-outline', onClick: () => calvingSheet.close() }, [t('action.cancel')]),
  ]));

  // R9: a review value that is not in the (filtered) list is kept and rejected at Save, never blanked.
  function listedField(select, key) {
    select.addEventListener('change', () => { rejected[key] = null; });
    return {
      required: false,
      get: () => rejected[key] ?? (select.value || null),
      set: (value) => {
        const id = value ?? '';
        const listed = !id || [...select.options].some(o => o.value === id);
        rejected[key] = listed ? null : id;
        select.value = listed ? id : '';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        rejected[key] = listed ? null : id;
      },
    };
  }
  function sireField(kind) {
    const key = kind === 'ai' ? 'sireAiBullId' : 'sireAnimalId';
    return {
      required: false,
      get: () => (rejected.sire?.kind === kind ? rejected.sire.id : sire[key]),
      set: (value) => {
        const id = value || null;
        sire.edited = true;
        if (!id) {
          if (sire[key]) applySire({});
          if (rejected.sire?.kind === kind) rejected.sire = null;
          return;
        }
        const known = kind === 'ai' ? aiBulls.some(b => b.id === id) : allSireBulls.some(b => b.id === id);
        if (!known) { rejected.sire = { kind, id }; return; }
        rejected.sire = null;
        applySire(kind === 'ai' ? { sireAiBullId: id } : { sireAnimalId: id });
      },
    };
  }
  const fields = { date: inputField(dateInput), stillbirth: inputField(stillbirthCheck), calfTag: inputField(calfTagInput), calfSex: { required: false, get: () => calfSexState.value, set: value => { calfSexState.value = value; renderSex(); } }, calfWeight: inputField(calfWeightInput), calfClassId: listedField(calfClassSelect, 'calfClassId'), calfGroupId: listedField(calfGroupSelect, 'calfGroupId'), sireAnimalId: sireField('animal'), sireAiBullId: sireField('ai'), notes: inputField(notesInput) };
  const dried = panel.querySelector('[data-testid="calving-sheet-dried-off"]');
  if (dried) fields.driedOffDate = inputField(dried);
  options.review?.bind({ ui: 'Calving sheet', close: () => calvingSheet.close(), entityType: 'animalCalvingRecords', status: statusEl, fields: bindEntryFields(CALVING_ENTRY_FIELDS, fields) });
  calvingSheet.open();
}

export function renderCalvingSheetMarkup() {
  return el('div');
}
