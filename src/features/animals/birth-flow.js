/** @file Record a birth from Field Mode or the Animals screen.
 * Dam known opens the existing Record Calving sheet. Dam unknown saves one
 * unassigned newborn (no calving row) that Assign newborn to dam can attach later.
 */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { showToast } from '../../ui/toast.js';
import { getAll, getById, add, maybeSplitForGroup, runDurableWrite } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { convert, unitLabel } from '../../utils/units.js';
import { isCalendarDate, optionalFormNumber } from '../../utils/form-values.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { newbornClassesFor } from '../health/calving-defaults.js';
import { openCalvingSheet } from '../health/calving.js';
import * as AnimalEntity from '../../entities/animal.js';
import * as WeightRecordEntity from '../../entities/animal-weight-record.js';
import * as MembershipEntity from '../../entities/animal-group-membership.js';
import {
  isEligibleDam, damLabel, currentGroupName, damSpeciesChipKeys,
} from './dam-assignment.js';

const NEWBORN_ROLES = new Set(['calf', 'lamb', 'kid', 'young']);
const PROBE_ID = '00000000-0000-4000-8000-00000000b10b';
const STEP_WRAP = 'record-birth-sheet-wrap';
const STEP_PANEL = 'record-birth-sheet-panel';
const DAM_WRAP = 'record-birth-dam-sheet-wrap';
const DAM_PANEL = 'record-birth-dam-sheet-panel';
const OPEN_WRAP = 'record-birth-unassigned-sheet-wrap';
const OPEN_PANEL = 'record-birth-unassigned-sheet-panel';

let stepSheet = null;
let damSheet = null;
let openSheet = null;

function ensureStepSheet() {
  ensureSheetDOM({
    wrapId: STEP_WRAP,
    panelId: STEP_PANEL,
    zIndex: 220,
    wrapTestId: 'record-birth-sheet',
    panelStyle: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' },
    onBackdropClick: () => stepSheet?.close(),
  });
  if (!stepSheet) stepSheet = new Sheet(STEP_WRAP);
}

function ensureDamSheet() {
  ensureSheetDOM({
    wrapId: DAM_WRAP,
    panelId: DAM_PANEL,
    zIndex: 225,
    wrapTestId: 'record-birth-dam-sheet',
    panelStyle: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' },
    onBackdropClick: () => damSheet?.close(),
  });
  if (!damSheet) damSheet = new Sheet(DAM_WRAP);
}

function ensureOpenSheet() {
  ensureSheetDOM({
    wrapId: OPEN_WRAP,
    panelId: OPEN_PANEL,
    zIndex: 225,
    wrapTestId: 'record-birth-unassigned-sheet',
    panelStyle: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' },
    onBackdropClick: () => openSheet?.close(),
  });
  if (!openSheet) openSheet = new Sheet(OPEN_WRAP);
}

/** Newborn classes for a birth with no dam yet. Default only when every listed class is one species. */
function classChoices(allClasses) {
  const pack = newbornClassesFor({ classId: null }, allClasses);
  const species = new Set(pack.classes.map(c => c.species));
  const preferred = species.size === 1 ? pack.classes.find(c => c.role !== 'young') : null;
  return { classes: pack.classes, defaultId: preferred?.id || '', multiSpecies: species.size > 1 };
}

function classOptionLabel(animalClass, multiSpecies) {
  if (!multiSpecies) return animalClass.name;
  return `${animalClass.name} (${t(`animal.species.${animalClass.species}`)})`;
}

function newbornTitle(classId, classes) {
  const species = (classes || []).find(c => c.id === classId)?.species;
  if (species === 'beef_cattle' || species === 'dairy_cattle') return t('health.calvingNewbornTitle.calf');
  if (species === 'sheep') return t('health.calvingNewbornTitle.lamb');
  if (species === 'goat') return t('health.calvingNewbornTitle.kid');
  return t('fieldMode.recordBirthNounNewborn');
}

function speciesChipLabel(key) {
  if (key === 'all') return t('animal.filter.all');
  if (key === 'goat') return t('animal.chipGoats');
  return t(`animal.species.${key}`);
}

function listBirthDams({ animals, classes, operationId, speciesFilter, search }) {
  const probe = { id: PROBE_ID, operationId, classId: null };
  const ctx = { operationId, classes, animals };
  let dams = (animals || []).filter(dam => isEligibleDam(dam, probe, ctx, { showAll: true, speciesFilter }));
  const query = String(search || '').trim().toLowerCase();
  if (query) {
    dams = dams.filter(dam => `${dam.tagNum || ''} ${dam.name || ''}`.toLowerCase().includes(query));
  }
  dams.sort((a, b) => {
    const rankA = a.confirmedBred === true ? 0 : 1;
    const rankB = b.confirmedBred === true ? 0 : 1;
    if (rankA !== rankB) return rankA - rankB;
    const nameA = String(a.tagNum || a.name || '');
    const nameB = String(b.tagNum || b.name || '');
    return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
  });
  return dams;
}

function groupsForBirth(operationId, farmId) {
  return getAll('groups').filter(group => !group.archivedAt
    && group.operationId === operationId
    && (!farmId || !group.farmId || group.farmId === farmId));
}

/**
 * @param {{ operationId?: string, farmId?: string }} options
 */
export function openRecordBirthSheet({ operationId, farmId } = {}) {
  renderStep1(operationId, farmId);
}

function renderStep1(operationId, farmId) {
  ensureStepSheet();
  const panel = document.getElementById(STEP_PANEL);
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('fieldMode.recordBirth')]));
  panel.appendChild(el('p', { style: { margin: '0 0 12px' } }, [t('fieldMode.recordBirthQuestion')]));
  panel.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-outline',
    'data-testid': 'record-birth-has-dam',
    style: { display: 'block', width: '100%', marginBottom: '8px' },
    onClick: () => { stepSheet.close(); renderDamStep(operationId, farmId); },
  }, [t('fieldMode.recordBirthHasDam')]));
  panel.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-outline',
    'data-testid': 'record-birth-no-dam',
    style: { display: 'block', width: '100%', marginBottom: '8px' },
    onClick: () => { stepSheet.close(); renderUnassignedStep(operationId, farmId); },
  }, [t('fieldMode.recordBirthNoDam')]));
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '8px' } }, [
    el('button', { type: 'button', className: 'btn btn-outline', onClick: () => stepSheet.close() }, [t('action.cancel')]),
  ]));
  stepSheet.open();
}

function renderDamStep(operationId, farmId) {
  ensureDamSheet();
  const panel = document.getElementById(DAM_PANEL);
  if (!panel) return;
  clear(panel);
  let speciesFilter = 'all';
  let search = '';
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' } }, [
    el('button', {
      type: 'button',
      className: 'btn btn-outline btn-xs',
      'data-testid': 'record-birth-dam-back',
      onClick: () => { damSheet.close(); renderStep1(operationId, farmId); },
    }, [t('action.back')]),
    el('h2', { className: 'wizard-step-title', style: { margin: '0' } }, [t('fieldMode.recordBirthWhichDam')]),
  ]));
  const speciesRow = el('div', { className: 'agc-chips', 'data-testid': 'record-birth-dam-species-row' });
  const searchInput = el('input', {
    type: 'search',
    className: 'auth-input',
    placeholder: t('fieldMode.recordBirthSearchDam'),
    'data-testid': 'record-birth-dam-search',
    style: { width: '100%', margin: '8px 0', boxSizing: 'border-box' },
  });
  const empty = el('p', { className: 'form-hint', 'data-testid': 'record-birth-dam-empty' }, [t('fieldMode.recordBirthNoDams')]);
  const list = el('div', { 'data-testid': 'record-birth-dam-list' });
  panel.appendChild(speciesRow);
  panel.appendChild(searchInput);
  panel.appendChild(empty);
  panel.appendChild(list);
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '8px' } }, [
    el('button', { type: 'button', className: 'btn btn-outline', onClick: () => damSheet.close() }, [t('action.cancel')]),
  ]));

  function refresh() {
    const classes = getAll('animalClasses');
    const keys = damSpeciesChipKeys(classes);
    clear(speciesRow);
    if (keys.length > 1) {
      for (const key of ['all', ...keys]) {
        speciesRow.appendChild(el('button', {
          type: 'button',
          className: `agc-chip${speciesFilter === key ? ' active' : ''}`,
          'data-testid': `record-birth-dam-species-${key}`,
          onClick: () => { speciesFilter = key; refresh(); },
        }, [speciesChipLabel(key)]));
      }
    }
    const dams = listBirthDams({
      animals: getAll('animals'),
      classes,
      operationId,
      speciesFilter,
      search,
    });
    empty.hidden = dams.length > 0;
    clear(list);
    const memberships = getAll('animalGroupMemberships');
    const groups = getAll('groups');
    for (const dam of dams) {
      const cls = classes.find(c => c.id === dam.classId);
      list.appendChild(el('button', {
        type: 'button',
        className: 'btn btn-outline',
        'data-testid': `record-birth-dam-option-${dam.id}`,
        style: { display: 'block', width: '100%', textAlign: 'left', marginBottom: '4px' },
        onClick: () => {
          damSheet.close();
          openCalvingSheet(dam, operationId);
        },
      }, [
        `${damLabel(dam)} · ${cls?.name || t('animal.noClass')} · ${currentGroupName(dam.id, memberships, groups)}`,
        dam.confirmedBred === true ? el('div', {}, [t('animal.statusConfirmedBred')]) : null,
      ].filter(Boolean)));
    }
  }

  searchInput.addEventListener('input', () => { search = searchInput.value; refresh(); });
  refresh();
  damSheet.open();
}

function renderUnassignedStep(operationId, farmId) {
  ensureOpenSheet();
  const panel = document.getElementById(OPEN_PANEL);
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' } }, [
    el('button', {
      type: 'button',
      className: 'btn btn-outline btn-xs',
      'data-testid': 'record-birth-unassigned-back',
      onClick: () => { openSheet.close(); renderStep1(operationId, farmId); },
    }, [t('action.back')]),
    el('h2', { className: 'wizard-step-title', style: { margin: '0' } }, [t('fieldMode.recordBirthUnassignedTitle')]),
  ]));
  panel.appendChild(el('p', {
    className: 'form-hint',
    'data-testid': 'record-birth-unassigned-hint',
    style: { marginBottom: '12px' },
  }, [t('fieldMode.recordBirthUnassignedHint')]));

  const todayStr = getLocalTodayStr();
  const unitSys = getUnitSystem();
  const allClasses = getAll('animalClasses');
  const choices = classChoices(allClasses);
  const groups = groupsForBirth(operationId, farmId);
  let sex = 'female';
  let committed = false;

  panel.appendChild(el('label', { className: 'form-label' }, [t('fieldMode.recordBirthDate')]));
  const dateInput = el('input', {
    type: 'date',
    className: 'auth-input',
    value: todayStr,
    max: todayStr,
    'data-testid': 'record-birth-date',
  });
  panel.appendChild(dateInput);

  panel.appendChild(el('label', { className: 'form-label' }, [t('fieldMode.recordBirthClass')]));
  const classSelect = el('select', { className: 'auth-select', 'data-testid': 'record-birth-class' }, [
    el('option', { value: '' }, [t('fieldMode.recordBirthPickClass')]),
    ...choices.classes.map(c => el('option', { value: c.id }, [classOptionLabel(c, choices.multiSpecies)])),
  ]);
  classSelect.value = choices.defaultId || '';
  panel.appendChild(classSelect);

  panel.appendChild(el('label', { className: 'form-label' }, [t('fieldMode.recordBirthTag')]));
  const tagInput = el('input', { type: 'text', className: 'auth-input', value: '', 'data-testid': 'record-birth-tag' });
  panel.appendChild(tagInput);

  panel.appendChild(el('label', { className: 'form-label' }, [t('fieldMode.recordBirthSex')]));
  const sexRow = el('div', { className: 'btn-row', 'data-testid': 'record-birth-sex' });
  const renderSex = () => {
    clear(sexRow);
    sexRow.appendChild(el('button', {
      type: 'button',
      className: `btn btn-sm ${sex === 'female' ? 'btn-green' : 'btn-outline'}`,
      'data-testid': 'record-birth-sex-female',
      onClick: () => { sex = 'female'; renderSex(); },
    }, [t('animal.sexFemale')]));
    sexRow.appendChild(el('button', {
      type: 'button',
      className: `btn btn-sm ${sex === 'male' ? 'btn-green' : 'btn-outline'}`,
      'data-testid': 'record-birth-sex-male',
      onClick: () => { sex = 'male'; renderSex(); },
    }, [t('animal.sexMale')]));
  };
  renderSex();
  panel.appendChild(sexRow);

  panel.appendChild(el('label', { className: 'form-label' }, [
    `${t('fieldMode.recordBirthWeight')} (${unitLabel('weight', unitSys)})`,
  ]));
  const weightInput = el('input', {
    type: 'number',
    className: 'auth-input',
    value: '',
    'data-testid': 'record-birth-weight',
  });
  panel.appendChild(weightInput);

  panel.appendChild(el('label', { className: 'form-label' }, [t('fieldMode.recordBirthGroup')]));
  const groupSelect = el('select', { className: 'auth-select', 'data-testid': 'record-birth-group' }, [
    el('option', { value: '' }, [t('fieldMode.recordBirthNoGroup')]),
    ...groups.map(group => el('option', { value: group.id }, [group.name])),
  ]);
  panel.appendChild(groupSelect);

  panel.appendChild(el('label', { className: 'form-label' }, [t('fieldMode.recordBirthNotes')]));
  const notesInput = el('textarea', {
    className: 'auth-input',
    value: '',
    'data-testid': 'record-birth-notes',
    style: { minHeight: '40px', resize: 'vertical' },
  });
  panel.appendChild(notesInput);

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'record-birth-error' });
  panel.appendChild(statusEl);
  const savedEl = el('div', { 'data-testid': 'record-birth-saved', hidden: true });
  panel.appendChild(savedEl);

  const showError = (message) => {
    clear(statusEl);
    statusEl.appendChild(el('span', {}, [message]));
  };

  const resetForAnother = () => {
    committed = false;
    tagInput.value = '';
    weightInput.value = '';
    notesInput.value = '';
    sex = 'female';
    renderSex();
    savedEl.hidden = true;
    clear(savedEl);
    clear(statusEl);
  };

  const showSaved = (message) => {
    clear(savedEl);
    savedEl.appendChild(el('div', { className: 'form-hint', 'data-testid': 'record-birth-saved-message' }, [message]));
    savedEl.appendChild(el('div', { className: 'btn-row' }, [
      el('button', {
        type: 'button',
        className: 'btn btn-green btn-sm',
        'data-testid': 'record-birth-add-another',
        onClick: resetForAnother,
      }, [t('fieldMode.recordBirthAddAnother')]),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        'data-testid': 'record-birth-done',
        onClick: () => openSheet.close(),
      }, [t('action.done')]),
    ]));
    savedEl.hidden = false;
  };

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', {
      type: 'button',
      className: 'btn btn-green',
      'data-testid': 'record-birth-save',
      onClick: () => {
        clear(statusEl);
        try {
          if (committed) return;
          const birthDate = dateInput.value;
          if (!isCalendarDate(birthDate)) throw new Error(t('fieldMode.recordBirthDateRequired'));
          if (birthDate > getLocalTodayStr()) throw new Error(t('fieldMode.recordBirthDateFuture'));
          const classId = classSelect.value;
          const chosen = getById('animalClasses', classId);
          if (!chosen || chosen.archived || chosen.operationId !== operationId || !NEWBORN_ROLES.has(chosen.role)) {
            throw new Error(t('fieldMode.recordBirthClassRequired'));
          }
          const weight = optionalFormNumber(weightInput.value);
          if (weight !== null && weight <= 0) throw new Error(t('manualEntry.invalidNumber'));
          const groupId = groupSelect.value || null;
          if (groupId) {
            const group = getById('groups', groupId);
            if (!group || group.archivedAt || group.operationId !== operationId) {
              throw new Error(t('fieldMode.recordBirthGroupInvalid'));
            }
          }
          const tagNum = tagInput.value.trim() || null;
          const notes = notesInput.value.trim() || null;
          const noun = newbornTitle(classId, getAll('animalClasses'));
          const message = t('fieldMode.recordBirthSaved', { newborn: noun });
          const executionKey = JSON.stringify([operationId, 'record-birth', crypto.randomUUID(), 1]);
          runDurableWrite(executionKey, () => {
            const animal = AnimalEntity.create({
              operationId,
              tagNum,
              sex,
              classId,
              birthDate,
              damId: null,
              notes,
            });
            add('animals', animal, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
            if (weight !== null) {
              let weightKg = weight;
              if (unitSys === 'imperial') weightKg = convert(weightKg, 'weight', 'toMetric');
              const recordedAt = new Date(birthDate + 'T12:00:00Z').toISOString();
              const record = WeightRecordEntity.create({
                operationId, animalId: animal.id, recordedAt, weightKg, source: 'manual',
              });
              add('animalWeightRecords', record, WeightRecordEntity.validate, WeightRecordEntity.toSupabaseShape, 'animal_weight_records');
            }
            if (groupId) {
              const membership = MembershipEntity.create({
                operationId, animalId: animal.id, groupId, dateJoined: birthDate, reason: 'initial',
              });
              add('animalGroupMemberships', membership, MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
              maybeSplitForGroup(groupId, getLocalTodayStr());
            }
            return animal.id;
          });
          committed = true;
          showToast(message, 'record-birth-toast');
          showSaved(message);
        } catch (err) {
          showError(err?.message || t('fieldMode.recordBirthSaveFailed'));
        }
      },
    }, [t('action.save')]),
    el('button', { type: 'button', className: 'btn btn-outline', onClick: () => openSheet.close() }, [t('action.cancel')]),
  ]));
  openSheet.open();
}
