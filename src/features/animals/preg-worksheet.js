/** @file Printable pregnancy-check worksheet. Preview on screen, black-and-white print root on the body. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { getAll, getActiveFarmId } from '../../data/store.js';
import { assessOpenAnimal } from '../assistant/farm-reads.js';
import {
  deriveBullExposureIntervals,
  dueBandForFemale,
  includedIntervalsForFemale,
  pregnancyCheckAnimalIds,
  unionExposureWindow,
} from '../../calcs/bull-exposure.js';
import { SPECIES_ORDER } from '../health/calving-defaults.js';
import { formatShortDate } from '../../utils/date-format.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { currentGroupName } from './dam-assignment.js';

const BREEDING_ROLES = new Set(['cow', 'heifer', 'ewe', 'doe']);
const WRAP = 'preg-worksheet-sheet-wrap';
const PANEL = 'preg-worksheet-sheet-panel';
const SETS = [
  { key: 'due', labelKey: 'animal.pregWorksheetDue' },
  { key: 'open', labelKey: 'animal.pregWorksheetOpen' },
  { key: 'all', labelKey: 'animal.pregWorksheetAll' },
];
const COLUMNS = [
  'animal.worksheetColTag',
  'animal.worksheetColSpecies',
  'animal.worksheetColExposed',
  'animal.worksheetColPregnant',
  'animal.worksheetColOpen',
  'animal.worksheetColMonths',
  'animal.worksheetColNotes',
];

let sheet = null;

export function speciesLabel(species) {
  if (!species) return '\u2014';
  if (species === 'goat') return t('animal.chipGoats');
  return t(`animal.species.${species}`);
}

export function defaultWorksheetSet({ pregnancyCheckOn = false, dueCount = 0 } = {}) {
  if (pregnancyCheckOn || dueCount > 0) return 'due';
  return 'open';
}

function sortName(animal) {
  return String(animal?.tagNum || animal?.name || '');
}

export function selectWorksheetFemales({
  set = 'open',
  animals = [],
  classes = [],
  speciesFilter = null,
  groupIds = null,
  memberships = [],
  intervals = [],
  calvingRecords = [],
  farmSettings = null,
  asOfDate = null,
  groups = [],
} = {}) {
  const classById = new Map((classes || []).map(c => [c.id, c]));
  const speciesOn = speciesFilter && speciesFilter.size > 0;
  const groupsOn = groupIds && groupIds.size > 0;
  let pool = (animals || []).filter(animal => {
    if (!animal || animal.isBulk === true) return false;
    if (animal.active === false || animal.cullDate) return false;
    if (animal.sex !== 'female') return false;
    const cls = classById.get(animal.classId);
    if (!cls || !BREEDING_ROLES.has(cls.role)) return false;
    if (speciesOn && !speciesFilter.has(cls.species)) return false;
    if (groupsOn) {
      const placed = (memberships || []).some(m => m.animalId === animal.id && !m.dateLeft && groupIds.has(m.groupId));
      if (!placed) return false;
    }
    return true;
  });
  if (set === 'due') {
    const ids = pregnancyCheckAnimalIds({
      animals: pool,
      animalClasses: classes,
      intervals,
      calvingRecords,
      farmSettings,
      asOfDate: asOfDate || getLocalTodayStr(),
    });
    pool = pool.filter(animal => ids.has(animal.id));
  } else if (set === 'open') {
    pool = pool.filter(animal => {
      const open = assessOpenAnimal(animal, classById.get(animal.classId));
      return open.state === 'known' && open.value === true;
    });
  }
  const ctx = { classes, memberships, groups };
  pool.sort((a, b) => {
    const groupA = currentGroupName(a.id, memberships, groups);
    const groupB = currentGroupName(b.id, memberships, groups);
    if (groupA !== groupB) return groupA.localeCompare(groupB, undefined, { numeric: true, sensitivity: 'base' });
    const specA = speciesLabel(classById.get(a.classId)?.species);
    const specB = speciesLabel(classById.get(b.classId)?.species);
    if (specA !== specB) return specA.localeCompare(specB, undefined, { sensitivity: 'base' });
    return sortName(a).localeCompare(sortName(b), undefined, { numeric: true, sensitivity: 'base' });
  });
  return pool.map(animal => ({ animal, ctx }));
}

export function worksheetColumn3(animal, ctx = {}) {
  const cls = (ctx.classes || []).find(c => c.id === animal.classId) || null;
  const band = dueBandForFemale({
    animal,
    animalClass: cls,
    intervals: ctx.intervals || [],
    breedingRecords: ctx.breedingRecords || [],
    calvingRecords: ctx.calvingRecords || [],
    farmSettings: ctx.farmSettings || null,
    asOfDate: ctx.asOfDate || getLocalTodayStr(),
  });
  if (band.confirmedOn) return t('animal.worksheetConfirmed', { date: formatShortDate(band.confirmedOn) });
  if (band.expectedCalving) return t('animal.expectedCalving', { date: formatShortDate(band.expectedCalving) });
  if (band.earliestDue && band.latestDue) {
    return t('animal.worksheetDueRange', {
      earliest: formatShortDate(band.earliestDue),
      latest: formatShortDate(band.latestDue),
    });
  }
  if (band.earliestDue) return t('animal.worksheetDueOpen', { earliest: formatShortDate(band.earliestDue) });
  const union = unionExposureWindow(includedIntervalsForFemale(ctx.intervals || [], animal.id));
  if (union?.exposureStart) return t('animal.worksheetExposedSince', { date: formatShortDate(union.exposureStart) });
  return '\u2014';
}

function tagNameText(animal) {
  const tag = animal.tagNum ? String(animal.tagNum) : '';
  const name = animal.name ? String(animal.name) : '';
  if (tag && name && tag !== name) return `${tag} · ${name}`;
  if (tag || name) return tag || name;
  return '\u2014';
}

export function buildWorksheetPrintRoot(model) {
  const root = el('div', { id: 'preg-worksheet-print', 'data-testid': 'preg-worksheet-print' });
  const herd = t('animal.worksheetHerd', {
    groups: model.groupsText,
    species: model.speciesText,
    set: model.setLabel,
    n: model.rows.length,
  });
  root.appendChild(el('header', { className: 'preg-ws-head' }, [
    el('div', { className: 'preg-ws-farm' }, [model.farmName || '']),
    el('div', { className: 'preg-ws-title' }, [t('animal.worksheetPrintTitle')]),
    el('div', { className: 'preg-ws-meta' }, [
      t('animal.worksheetDate'),
      ' ',
      el('span', { className: 'preg-ws-write' }),
      '  ',
      t('animal.worksheetCheckedBy'),
      ' ',
      el('span', { className: 'preg-ws-write' }),
    ]),
    el('div', { className: 'preg-ws-herd' }, [herd]),
  ]));
  const head = el('tr', {}, COLUMNS.map(key => el('th', {}, [t(key)])));
  const body = el('tbody');
  for (const row of model.rows) {
    const animal = row.animal;
    const cls = (model.classes || []).find(c => c.id === animal.classId);
    const speciesGroup = t('animal.worksheetSpeciesGroup', {
      species: speciesLabel(cls?.species),
      group: currentGroupName(animal.id, model.memberships, model.groups),
    });
    body.appendChild(el('tr', {}, [
      el('td', {}, [tagNameText(animal)]),
      el('td', {}, [speciesGroup]),
      el('td', {}, [worksheetColumn3(animal, model)]),
      el('td', {}, [el('span', { className: 'preg-ws-box' })]),
      el('td', {}, [el('span', { className: 'preg-ws-box' })]),
      el('td'),
      el('td'),
    ]));
  }
  for (let i = 0; i < model.blankRows; i++) {
    body.appendChild(el('tr', { className: 'preg-ws-blank' }, [
      el('td', {}, [el('span', { className: 'preg-ws-write' })]),
      el('td'), el('td'), el('td'), el('td'), el('td'), el('td'),
    ]));
  }
  root.appendChild(el('table', { className: 'preg-ws-table' }, [
    el('thead', {}, [head]),
    body,
  ]));
  root.appendChild(el('footer', { className: 'preg-ws-foot' }, [t('animal.pregWorksheetFooter')]));
  return root;
}

function loadWorld() {
  const animals = getAll('animals');
  const classes = getAll('animalClasses');
  const memberships = getAll('animalGroupMemberships');
  return {
    animals,
    classes,
    memberships,
    groups: getAll('groups'),
    calvingRecords: getAll('animalCalvingRecords'),
    breedingRecords: getAll('animalBreedingRecords'),
    farmSettings: getAll('farmSettings')[0] || null,
    asOfDate: getLocalTodayStr(),
    intervals: deriveBullExposureIntervals({
      animals,
      animalClasses: classes,
      memberships,
      eventGroupWindows: getAll('eventGroupWindows'),
      cattleOnly: false,
    }),
  };
}

function farmTitle() {
  const farms = getAll('farms');
  const activeId = getActiveFarmId();
  const farm = (activeId && farms.find(f => f.id === activeId)) || farms[0];
  if (farm?.name) return farm.name;
  return getAll('operations')[0]?.name || '';
}

function mountPrint(model) {
  document.getElementById('preg-worksheet-print')?.remove();
  const root = buildWorksheetPrintRoot(model);
  document.body.appendChild(root);
  document.body.classList.add('printing-preg-worksheet');
  return root;
}

function removePrint() {
  document.getElementById('preg-worksheet-print')?.remove();
  document.body.classList.remove('printing-preg-worksheet');
}

function ensureWorksheetSheet() {
  ensureSheetDOM({
    wrapId: WRAP,
    panelId: PANEL,
    zIndex: 240,
    wrapTestId: 'preg-worksheet-sheet',
    panelStyle: { maxHeight: 'min(92dvh, 92vh)', overflowY: 'auto' },
    onBackdropClick: () => sheet?.close(),
  });
  if (!sheet) sheet = new Sheet(WRAP);
  sheet.onClose = removePrint;
}

export function openPregWorksheet({
  pregnancyCheckOn = false,
  species = null,
  groupIds = null,
} = {}) {
  ensureWorksheetSheet();
  const panel = document.getElementById(PANEL);
  if (!panel) return;
  const speciesFilter = new Set(species || []);
  const selectedGroups = new Set(groupIds || []);
  let setKey = null;
  let blankRows = 3;

  function render() {
    const world = loadWorld();
    if (!setKey) {
      const dueRows = selectWorksheetFemales({ ...world, set: 'due', speciesFilter, groupIds: selectedGroups });
      setKey = defaultWorksheetSet({ pregnancyCheckOn, dueCount: dueRows.length });
    }
    const rows = selectWorksheetFemales({ ...world, set: setKey, speciesFilter, groupIds: selectedGroups });
    const setLabel = t(SETS.find(s => s.key === setKey)?.labelKey || 'animal.pregWorksheetDue');
    const speciesText = speciesFilter.size
      ? [...speciesFilter].map(speciesLabel).sort((a, b) => a.localeCompare(b)).join(', ')
      : t('animal.worksheetAllSpecies');
    const groupsText = selectedGroups.size
      ? [...selectedGroups].map(id => world.groups.find(g => g.id === id)?.name).filter(Boolean)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(', ')
      : t('animal.worksheetAllGroups');
    const model = {
      ...world,
      rows,
      blankRows,
      farmName: farmTitle(),
      setLabel,
      speciesText,
      groupsText,
    };
    mountPrint(model);
    clear(panel);
    panel.appendChild(el('div', { className: 'sheet-handle' }));
    panel.appendChild(el('h2', { style: { fontSize: '18px', margin: '0 0 8px' } }, [t('animal.pregWorksheetTitle')]));

    const setRow = el('div', { className: 'agc-chips', 'data-testid': 'preg-worksheet-sets' });
    for (const item of SETS) {
      setRow.appendChild(el('button', {
        type: 'button',
        className: `agc-chip${setKey === item.key ? ' active' : ''}`,
        'data-testid': `preg-worksheet-set-${item.key}`,
        onClick: () => { setKey = item.key; render(); },
      }, [t(item.labelKey)]));
    }
    panel.appendChild(setRow);

    const present = new Set(world.classes.map(c => c.species));
    const speciesRow = el('div', { className: 'agc-chips', 'data-testid': 'preg-worksheet-species-row' });
    for (const sp of SPECIES_ORDER) {
      if (!present.has(sp)) continue;
      speciesRow.appendChild(el('button', {
        type: 'button',
        className: `agc-chip${speciesFilter.has(sp) ? ' active' : ''}`,
        'data-testid': `preg-worksheet-species-${sp}`,
        onClick: () => {
          if (speciesFilter.has(sp)) speciesFilter.delete(sp);
          else speciesFilter.add(sp);
          render();
        },
      }, [speciesLabel(sp)]));
    }
    panel.appendChild(speciesRow);

    const groupRow = el('div', { className: 'agc-chips', 'data-testid': 'preg-worksheet-group-row' });
    const liveGroups = world.groups.filter(g => !g.archivedAt)
      .slice()
      .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
    for (const group of liveGroups) {
      groupRow.appendChild(el('button', {
        type: 'button',
        className: `agc-chip${selectedGroups.has(group.id) ? ' active' : ''}`,
        'data-testid': `preg-worksheet-group-${group.id}`,
        onClick: () => {
          if (selectedGroups.has(group.id)) selectedGroups.delete(group.id);
          else selectedGroups.add(group.id);
          render();
        },
      }, [group.name]));
    }
    panel.appendChild(groupRow);

    const blankInput = el('input', {
      type: 'number',
      min: '0',
      max: '10',
      value: String(blankRows),
      'data-testid': 'preg-worksheet-blank-rows',
    });
    const applyBlank = (next) => {
      const parsed = Number(next);
      if (!Number.isInteger(parsed)) return;
      blankRows = Math.min(10, Math.max(0, parsed));
      render();
    };
    panel.appendChild(el('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '8px 0' } }, [
      t('animal.pregWorksheetBlankRows'),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-xs',
        onClick: () => applyBlank(blankRows - 1),
      }, ['−']),
      blankInput,
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-xs',
        onClick: () => applyBlank(blankRows + 1),
      }, ['+']),
    ]));
    blankInput.addEventListener('change', () => applyBlank(blankInput.value));

    panel.appendChild(el('div', { 'data-testid': 'preg-worksheet-count' }, [
      t('animal.worksheetCount', { n: rows.length }),
    ]));
    if (!rows.length) {
      panel.appendChild(el('p', { className: 'form-hint', 'data-testid': 'preg-worksheet-none' }, [
        t('animal.pregWorksheetNone'),
      ]));
    }

    const preview = document.getElementById('preg-worksheet-print')?.cloneNode(true);
    if (preview) {
      preview.removeAttribute('id');
      preview.removeAttribute('data-testid');
      preview.classList.add('preg-ws-preview');
      panel.appendChild(preview);
    }

    panel.appendChild(el('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } }, [
      el('button', {
        type: 'button',
        className: 'btn btn-teal',
        'data-testid': 'preg-worksheet-print',
        disabled: rows.length === 0,
        onClick: () => window.print(),
      }, [t('animal.pregWorksheetPrint')]),
      el('button', {
        type: 'button',
        className: 'btn btn-outline',
        'data-testid': 'preg-worksheet-close',
        onClick: () => sheet.close(),
      }, [t('action.close')]),
    ]));
  }

  render();
  sheet.open();
}
