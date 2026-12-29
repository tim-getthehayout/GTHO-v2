/** @file Include rechecks on Animals, and the worksheet prints that filtered list.
 * Brief session_briefs/PREG_CHECK_RECHECKS_2026-12-28.md §8.1, §8.2, §8.4.
 * Placeholder animals only. Date cases use noon UTC and a date-only birth.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { _reset, add, getAll, getById, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { renderAnimalsScreen } from '../../src/features/animals/index.js';
import { renderReportsScreen } from '../../src/features/reports/index.js';
import { setReportsTab } from '../../src/features/reports/report-tab-state.js';
import {
  animalsWorksheetSummary,
  isRecheckFemale,
  openPregWorksheet,
} from '../../src/features/animals/preg-worksheet.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as ClassEntity from '../../src/entities/animal-class.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';
import * as CalvingEntity from '../../src/entities/animal-calving-record.js';

const OP = '00000000-0000-4000-8000-00000000aa01';
const FARM = '00000000-0000-4000-8000-00000000aa02';
const G2 = '00000000-0000-4000-8000-00000000aa11';
const GS = '00000000-0000-4000-8000-00000000aa12';
const COW = '00000000-0000-4000-8000-00000000aa21';
const EWE = '00000000-0000-4000-8000-00000000aa22';
const CALF_CLASS = '00000000-0000-4000-8000-00000000aa23';
const BULL_CLASS = '00000000-0000-4000-8000-00000000aa24';
const DUE = '00000000-0000-4000-8000-00000000ab01';
const REX = '00000000-0000-4000-8000-00000000ab02';
const BORN = '00000000-0000-4000-8000-00000000ab03';
const EWE_A = '00000000-0000-4000-8000-00000000ab04';
const BULL = '00000000-0000-4000-8000-00000000ab05';
const CALF = '00000000-0000-4000-8000-00000000ab06';
const BULK = '00000000-0000-4000-8000-00000000ab07';
const PLAIN = '00000000-0000-4000-8000-00000000ab08';
const CULL = '00000000-0000-4000-8000-00000000ab09';
const ARCH = '00000000-0000-4000-8000-00000000ab0a';

const COW_CLASS = { id: COW, role: 'cow', species: 'beef_cattle' };
const CLASSES = [
  COW_CLASS,
  { id: EWE, role: 'ewe', species: 'sheep' },
  { id: CALF_CLASS, role: 'calf', species: 'beef_cattle' },
  { id: BULL_CLASS, role: 'bull', species: 'beef_cattle' },
];

function female(overrides = {}) {
  return {
    id: REX,
    sex: 'female',
    active: true,
    isBulk: false,
    classId: COW,
    confirmedBred: true,
    confirmedBredDate: '2026-06-01',
    cullDate: null,
    ...overrides,
  };
}

function put(table, entity, record, sbTable) {
  add(table, entity.create(record), entity.validate, entity.toSupabaseShape, sbTable);
}

function seedWorld() {
  put('operations', OperationEntity, { id: OP, name: 'Demo Pasture Co', unitSystem: 'metric' }, 'operations');
  put('farms', FarmEntity, { id: FARM, operationId: OP, name: 'Demo Farm' }, 'farms');
  put('farmSettings', FarmSettingEntity, { farmId: FARM, operationId: OP }, 'farm_settings');
  put('groups', GroupEntity, { id: G2, operationId: OP, name: 'G-2' }, 'groups');
  put('groups', GroupEntity, { id: GS, operationId: OP, name: 'Sheep fold' }, 'groups');
  put('animalClasses', ClassEntity, { id: COW, operationId: OP, name: 'Cows', species: 'beef_cattle', role: 'cow' }, 'animal_classes');
  put('animalClasses', ClassEntity, { id: EWE, operationId: OP, name: 'Ewes', species: 'sheep', role: 'ewe' }, 'animal_classes');
  put('animalClasses', ClassEntity, { id: CALF_CLASS, operationId: OP, name: 'Calves', species: 'beef_cattle', role: 'calf' }, 'animal_classes');
  put('animalClasses', ClassEntity, { id: BULL_CLASS, operationId: OP, name: 'Bulls', species: 'beef_cattle', role: 'bull' }, 'animal_classes');

  const animals = [
    { id: DUE, tagNum: 'Due-1', name: 'Due', classId: COW, confirmedBred: false },
    { id: REX, tagNum: 'Rex-re', name: 'Rex', classId: COW, confirmedBred: true, confirmedBredDate: '2026-01-15' },
    { id: BORN, tagNum: 'Born-1', name: 'Born', classId: COW, confirmedBred: true, confirmedBredDate: '2026-01-01' },
    { id: EWE_A, tagNum: 'Ewe-re', name: 'Ewe', classId: EWE, confirmedBred: true, confirmedBredDate: '2026-03-01' },
    { id: BULL, tagNum: 'Bull-1', name: 'Bull', sex: 'male', classId: BULL_CLASS, confirmedBred: false },
    { id: CALF, tagNum: 'Calf-1', name: 'Calf', classId: CALF_CLASS, confirmedBred: false, birthDate: '2026-06-01' },
    { id: BULK, tagNum: 'Lot-4', name: 'Lot', classId: COW, isBulk: true, bulkHeadCount: 4, confirmedBred: true, confirmedBredDate: '2026-01-01' },
    { id: PLAIN, tagNum: 'Plain-1', name: 'Plain', classId: null, confirmedBred: false },
    { id: CULL, tagNum: 'Cull-1', name: 'Cull', classId: COW, active: false, cullDate: '2026-05-01', confirmedBred: true, confirmedBredDate: '2026-01-01' },
    { id: ARCH, tagNum: 'Arch-1', name: 'Arch', classId: COW, confirmedBred: true, confirmedBredDate: '2026-04-01', archivedAt: '2026-06-01T12:00:00Z' },
  ];
  for (const row of animals) {
    put('animals', AnimalEntity, { operationId: OP, sex: 'female', active: true, ...row }, 'animals');
  }
  const memberships = [
    [DUE, G2], [REX, G2], [BORN, G2], [BULL, G2], [ARCH, G2], [EWE_A, GS],
  ];
  for (const [animalId, groupId] of memberships) {
    put('animalGroupMemberships', MembershipEntity, {
      operationId: OP, animalId, groupId, dateJoined: '2026-01-01',
    }, 'animal_group_memberships');
  }
  for (const animalId of [DUE, BORN, EWE_A]) {
    put('animalWeightRecords', WeightEntity, {
      operationId: OP, animalId, recordedAt: '2026-01-02T12:00:00Z', weightKg: 500, source: 'manual',
    }, 'animal_weight_records');
  }
  put('animalCalvingRecords', CalvingEntity, {
    operationId: OP, damId: BORN, calvedAt: '2026-02-01T12:00:00Z', stillbirth: false,
  }, 'animal_calving_records');
}

function storageSnapshot(store) {
  return JSON.stringify(Object.keys(store).sort().map((key) => [key, store.getItem(key)]));
}

function settle(container) {
  container.querySelector('[data-testid="animals-filter-reset"]')?.click();
  container.querySelector('[data-testid="animals-filter-clear-search"]')?.click();
  const archived = container.querySelector('[data-testid="animals-show-archived"]');
  if (archived?.checked) archived.click();
}

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderAnimalsScreen(container);
  settle(container);
  return container;
}

function status(container, name) {
  container.querySelector(`[data-testid="animals-chip-status-${name}"]`).click();
}

function recheckBox(container) {
  return container.querySelector('[data-testid="animals-include-rechecks"]');
}

function setRechecks(container, on) {
  const box = recheckBox(container);
  expect(box).toBeTruthy();
  if (box.checked !== on) box.click();
  return recheckBox(container);
}

function rowIds(container) {
  return [...container.querySelectorAll('[data-testid^="animal-row-"]')]
    .map((row) => row.getAttribute('data-testid').slice('animal-row-'.length));
}

function nonBlank(root) {
  if (!root) return [];
  return [...root.querySelectorAll('tbody tr')].filter((row) => !row.classList.contains('preg-ws-blank'));
}

function tagOfRow(row) {
  const cell = row.querySelector('td');
  if (!cell) return '';
  const copy = cell.cloneNode(true);
  copy.querySelectorAll('.preg-ws-recheck').forEach((node) => node.remove());
  return copy.textContent.trim();
}

function expectedTag(animal) {
  const tag = animal.tagNum ? String(animal.tagNum) : '';
  const name = animal.name ? String(animal.name) : '';
  if (tag && name && tag !== name) return `${tag} · ${name}`;
  return tag || name || '—';
}

function shownRecords(container) {
  const text = container.querySelector('[data-testid="animals-filtered-count"]').textContent.trim();
  let match = text.match(/Showing \d+ head \((\d+) records\)/);
  if (match) return Number(match[1]);
  if (/Showing \d+ head \(1 record\)/.test(text)) return 1;
  match = text.match(/^Showing (\d+) of /);
  if (match) return Number(match[1]);
  match = text.match(/^\d+ head \((\d+) records\)/);
  if (match) return Number(match[1]);
  if (/^\d+ head \(1 record\)/.test(text)) return 1;
  if (text === '1 animal') return 1;
  match = text.match(/^(\d+) animals$/);
  if (match) return Number(match[1]);
  return null;
}

function openFromList(container) {
  container.querySelector('[data-testid="animals-preg-worksheet"]').click();
}

function closeSheet() {
  document.querySelector('[data-testid="preg-worksheet-close"]')?.click();
}

function printedTags() {
  return nonBlank(document.getElementById('preg-worksheet-print')).map(tagOfRow).sort();
}

function previewTags() {
  return nonBlank(document.querySelector('.preg-ws-preview')).map(tagOfRow).sort();
}

function listTags(container) {
  return rowIds(container).map((id) => expectedTag(getById('animals', id))).sort();
}

describe('isRecheckFemale', () => {
  const dam = () => female();

  it('includes a confirmed female with no later birth', () => {
    expect(isRecheckFemale(dam(), { classes: CLASSES, animals: [dam()], calvingRecords: [] })).toBe(true);
  });

  it('excludes a calving strictly after the confirmation date, including a stillbirth', () => {
    const animal = dam();
    expect(isRecheckFemale(animal, {
      classes: CLASSES,
      animals: [animal],
      calvingRecords: [{ damId: animal.id, calvedAt: '2026-06-02T12:00:00Z', stillbirth: false }],
    })).toBe(false);
    expect(isRecheckFemale(animal, {
      classes: CLASSES,
      animals: [animal],
      calvingRecords: [{ damId: animal.id, calvedAt: '2026-06-02T12:00:00Z', stillbirth: true }],
    })).toBe(false);
  });

  it('keeps a same-day noon UTC calving and a calving before the confirmation date', () => {
    const animal = dam();
    expect(isRecheckFemale(animal, {
      classes: CLASSES,
      animals: [animal],
      calvingRecords: [{ damId: animal.id, calvedAt: '2026-06-01T12:00:00Z' }],
    })).toBe(true);
    expect(isRecheckFemale(animal, {
      classes: CLASSES,
      animals: [animal],
      calvingRecords: [{ damId: animal.id, calvedAt: '2026-05-01T12:00:00Z' }],
    })).toBe(true);
  });

  it('excludes a date-only offspring birth strictly after confirmation, and keeps same-day or earlier', () => {
    const animal = dam();
    const calf = (birthDate) => ({ id: CALF, damId: animal.id, birthDate, sex: 'female' });
    expect(isRecheckFemale(animal, { classes: CLASSES, animals: [animal, calf('2026-06-02')], calvingRecords: [] })).toBe(false);
    expect(isRecheckFemale(animal, { classes: CLASSES, animals: [animal, calf('2026-06-01')], calvingRecords: [] })).toBe(true);
    expect(isRecheckFemale(animal, { classes: CLASSES, animals: [animal, calf('2026-05-15')], calvingRecords: [] })).toBe(true);
  });

  it('ignores a calving or offspring date that cannot be read, and another dam', () => {
    const animal = dam();
    expect(isRecheckFemale(animal, {
      classes: CLASSES,
      animals: [animal, { id: CALF, damId: animal.id, birthDate: 'not-a-date' }],
      calvingRecords: [{ damId: animal.id, calvedAt: 'later' }, { damId: BORN, calvedAt: '2026-07-01T12:00:00Z' }],
    })).toBe(true);
  });

  it('trusts the flag when the confirmation date is missing, empty, or unusable', () => {
    const later = [{ damId: REX, calvedAt: '2026-08-01T12:00:00Z' }];
    for (const confirmedBredDate of [null, '', 'not-a-date']) {
      const animal = female({ confirmedBredDate });
      expect(isRecheckFemale(animal, { classes: CLASSES, animals: [animal], calvingRecords: later })).toBe(true);
    }
  });

  it('does not treat an unassigned calf as a later birth, and keeps a recheck past her due date', () => {
    const animal = female({ confirmedBredDate: '2020-01-01' });
    const unassigned = { id: CALF, damId: null, birthDate: '2026-06-02' };
    expect(isRecheckFemale(animal, { classes: CLASSES, animals: [animal, unassigned], calvingRecords: [] })).toBe(true);
  });

  it('excludes animals outside the breeding-age base pool, and animals who are not confirmed', () => {
    const base = { classes: CLASSES, animals: [], calvingRecords: [] };
    expect(isRecheckFemale(female({ confirmedBred: false }), base)).toBe(false);
    expect(isRecheckFemale(female({ isBulk: true }), base)).toBe(false);
    expect(isRecheckFemale(female({ sex: 'male' }), base)).toBe(false);
    expect(isRecheckFemale(female({ classId: CALF_CLASS }), base)).toBe(false);
    expect(isRecheckFemale(female({ classId: null }), base)).toBe(false);
    expect(isRecheckFemale(female({ active: false }), base)).toBe(false);
    expect(isRecheckFemale(female({ cullDate: '2026-05-01' }), base)).toBe(false);
    expect(isRecheckFemale(female({ active: undefined }), base)).toBe(true);
  });

  it('searches the full animals list for offspring, not a filtered subset', () => {
    const animal = dam();
    const offspring = { id: CALF, damId: animal.id, birthDate: '2026-06-02', sex: 'female', classId: CALF_CLASS };
    expect(isRecheckFemale(animal, { classes: CLASSES, animals: [animal], calvingRecords: [] })).toBe(true);
    expect(isRecheckFemale(animal, { classes: CLASSES, animals: [animal, offspring], calvingRecords: [] })).toBe(false);
  });
});

describe('animals worksheet summary wording', () => {
  beforeEach(() => setLocale('en', enLocale));

  it('uses the plural for zero and for many, and the singular for one', () => {
    expect(animalsWorksheetSummary(0, [])).toBe('Printing 0 animals shown on Animals: no filters');
    expect(animalsWorksheetSummary(1, ['Pregnancy Check'])).toBe('Printing 1 animal shown on Animals: Pregnancy Check');
    expect(animalsWorksheetSummary(23, ['Pregnancy Check', 'Class Cows'])).toBe('Printing 23 animals shown on Animals: Pregnancy Check, Class Cows');
  });
});

describe('worksheet opened with an Animals snapshot', () => {
  beforeEach(() => {
    _reset();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    setLocale('en', enLocale);
    setSyncAdapter({
      push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
      delete: () => {}, isOnline: () => true, getStatus: () => 'idle',
      onStatusChange: () => {},
    });
    seedWorld();
  });

  afterEach(() => {
    closeSheet();
    document.body.innerHTML = '';
    setSyncAdapter(null);
  });

  function tagsInPrint() {
    return nonBlank(document.getElementById('preg-worksheet-print')).map(tagOfRow);
  }

  it('prints exactly the given ids, including animals who are not breeding females', () => {
    openPregWorksheet({
      fromAnimals: {
        animalIds: [BULL, CALF, BULK, PLAIN, DUE],
        recheckIds: [],
        filters: [],
      },
    });
    expect(document.querySelector('[data-testid="preg-worksheet-sets"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-species-row"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-group-row"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-reports-hint"]')).toBeNull();
    const tags = tagsInPrint();
    expect(tags).toHaveLength(5);
    expect(tags.join(' | ')).toContain('Bull-1');
    expect(tags.join(' | ')).toContain('Calf-1');
    expect(tags.join(' | ')).toContain('Lot-4');
    expect(tags.join(' | ')).toContain('Plain-1');
    expect(tags.join(' | ')).toContain('Due-1');
    expect(document.querySelectorAll('.preg-ws-recheck')).toHaveLength(0);
  });

  it('does not fall back to the old female list when the snapshot is empty', () => {
    openPregWorksheet({ fromAnimals: { animalIds: [], recheckIds: [], filters: [] } });
    expect(nonBlank(document.getElementById('preg-worksheet-print'))).toHaveLength(0);
    expect(document.querySelector('[data-testid="preg-worksheet-none"]').textContent).toMatch(/No females match/);
    expect(document.querySelector('button[data-testid="preg-worksheet-print"]').disabled).toBe(true);
    expect(document.querySelector('[data-testid="preg-worksheet-sets"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-count"]').textContent).toBe('0 animals');
    expect(document.querySelector('[data-testid="preg-worksheet-filter-summary"]').textContent)
      .toBe('Printing 0 animals shown on Animals: no filters');
  });

  it('drops duplicate ids and keeps rechecks in group, species, then tag order', () => {
    openPregWorksheet({
      fromAnimals: {
        animalIds: [EWE_A, REX, DUE, REX, PLAIN],
        recheckIds: [REX],
        filters: ['Pregnancy Check'],
      },
    });
    const tags = tagsInPrint();
    expect(tags).toEqual([
      'Due-1 · Due',
      'Rex-re · Rex',
      'Plain-1 · Plain',
      'Ewe-re · Ewe',
    ]);
    const marked = nonBlank(document.getElementById('preg-worksheet-print'))
      .filter((row) => row.querySelector('.preg-ws-recheck'));
    expect(marked).toHaveLength(1);
    expect(tagOfRow(marked[0])).toBe('Rex-re · Rex');
    expect(marked[0].querySelector('.preg-ws-recheck').textContent).toBe('Re-check');
    expect(document.querySelector('.preg-ws-preview .preg-ws-recheck').textContent).toBe('Re-check');
    const blankBefore = document.querySelectorAll('#preg-worksheet-print .preg-ws-blank').length;
    const input = document.querySelector('[data-testid="preg-worksheet-blank-rows"]');
    input.value = '1';
    input.dispatchEvent(new Event('change'));
    expect(tagsInPrint()).toEqual(tags);
    expect(document.querySelectorAll('#preg-worksheet-print .preg-ws-blank').length).toBe(1);
    expect(blankBefore).toBe(3);
    const summary = document.querySelector('[data-testid="preg-worksheet-filter-summary"]');
    expect([...summary.childNodes].every((node) => node.nodeType === Node.TEXT_NODE)).toBe(true);
    expect(summary.textContent).toBe(document.querySelector('#preg-worksheet-print .preg-ws-herd').textContent);
    expect(summary.textContent).not.toContain('Herd / species');
    expect(summary.textContent).not.toContain('Due for preg check');
    expect(summary.textContent).not.toContain('All breeding-age females');
  });

  it('shows Reports pills and the hint, and no Re-check marks, after an Animals snapshot', () => {
    openPregWorksheet({
      fromAnimals: { animalIds: [REX], recheckIds: [REX], filters: [] },
    });
    expect(document.querySelector('.preg-ws-recheck')).toBeTruthy();
    openPregWorksheet({ pregnancyCheckOn: false, species: new Set(), groupIds: new Set() });
    expect(document.querySelector('[data-testid="preg-worksheet-filter-summary"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-sets"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="preg-worksheet-species-row"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="preg-worksheet-group-row"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="preg-worksheet-reports-hint"]').textContent)
      .toBe('To include rechecks or print a filtered list, use Print preg-check worksheet on Animals.');
    expect(document.querySelector('[data-testid="preg-worksheet-sheet"] [data-testid="animals-include-rechecks"]')).toBeNull();
    document.querySelector('[data-testid="preg-worksheet-set-all"]').click();
    expect(document.querySelectorAll('#preg-worksheet-print .preg-ws-recheck')).toHaveLength(0);
    expect(document.querySelector('#preg-worksheet-print .preg-ws-herd').textContent).toContain('Herd / species');
    expect(document.querySelector('[data-testid="preg-worksheet-count"]').textContent).toMatch(/females/);
  });
});

describe('Animals Include rechecks', () => {
  beforeEach(() => {
    _reset();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    setLocale('en', enLocale);
    setSyncAdapter({
      push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
      delete: () => {}, isOnline: () => true, getStatus: () => 'idle',
      onStatusChange: () => {},
    });
    seedWorld();
  });

  afterEach(() => {
    const reset = document.querySelector('[data-testid="animals-filter-reset"]');
    reset?.click();
    document.querySelector('[data-testid="animals-filter-clear-search"]')?.click();
    const archived = document.querySelector('[data-testid="animals-show-archived"]');
    if (archived?.checked) archived.click();
    closeSheet();
    document.body.innerHTML = '';
    setSyncAdapter(null);
  });

  function expectPrintedMatches(container) {
    const wanted = listTags(container);
    openFromList(container);
    expect(printedTags()).toEqual(wanted);
    expect(previewTags()).toEqual(wanted);
    const n = wanted.length;
    const count = document.querySelector('[data-testid="preg-worksheet-count"]').textContent.trim();
    expect(count).toBe(n === 1 ? '1 animal' : `${n} animals`);
    expect(shownRecords(container)).toBe(n);
    const summary = document.querySelector('[data-testid="preg-worksheet-filter-summary"]').textContent;
    const herd = document.querySelector('#preg-worksheet-print .preg-ws-herd').textContent;
    expect(herd).toBe(summary);
    if (n === 1) expect(summary.startsWith('Printing 1 animal shown on Animals:')).toBe(true);
    else expect(summary.startsWith(`Printing ${n} animals shown on Animals:`)).toBe(true);
    closeSheet();
  }

  it('places an unchecked Include rechecks checkbox after Pregnancy Check, and hides it otherwise', () => {
    const container = mount();
    const wrap = container.querySelector('.agc-wrap');
    const bar = container.querySelector('[data-testid="animals-actions-bar"]');
    expect(recheckBox(container)).toBeNull();

    status(container, 'pregnancy-check');
    let box = recheckBox(container);
    const statusRow = container.querySelector('[data-testid="animals-status-chips"]');
    const pill = statusRow.querySelector('[data-testid="animals-chip-status-pregnancy-check"]');
    expect(box.type).toBe('checkbox');
    expect(box.checked).toBe(false);
    expect(box.closest('label').textContent).toContain('Include rechecks');
    expect(pill.nextElementSibling).toBe(box.closest('label'));
    expect(pill.contains(box)).toBe(false);
    expect(wrap.contains(box)).toBe(true);
    expect(bar.contains(box)).toBe(false);
    expect(statusRow.classList.contains('animals-status-chips-wrap')).toBe(true);

    status(container, 'pregnancy-check');
    expect(recheckBox(container)).toBeNull();
    status(container, 'open');
    expect(recheckBox(container)).toBeTruthy();
    status(container, 'open');
    status(container, 'confirmed-bred');
    expect(recheckBox(container)).toBeTruthy();
    status(container, 'confirmed-bred');
    expect(recheckBox(container)).toBeNull();
  });

  it('clears the checkbox on Reset, when the last status pill turns off, and on a new visit', () => {
    const container = mount();
    status(container, 'open');
    setRechecks(container, true);
    expect(recheckBox(container).checked).toBe(true);
    expect(document.activeElement?.getAttribute('data-testid')).toBe('animals-include-rechecks');

    status(container, 'pregnancy-check');
    expect(recheckBox(container).checked).toBe(true);
    openFromList(container);
    closeSheet();
    expect(recheckBox(container).checked).toBe(true);

    const search = container.querySelector('[data-testid="animals-search-input"]');
    search.value = 'Rex';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(recheckBox(container).checked).toBe(true);
    container.querySelector('[data-testid="animals-filter-clear-search"]').click();

    container.querySelector('[data-testid="animals-filter-reset"]').click();
    expect(recheckBox(container)).toBeNull();
    status(container, 'open');
    expect(recheckBox(container).checked).toBe(false);

    setRechecks(container, true);
    status(container, 'open');
    expect(recheckBox(container)).toBeNull();
    status(container, 'open');
    expect(recheckBox(container).checked).toBe(false);

    setRechecks(container, true);
    container.querySelector(`[data-testid="animals-chip-class-${BULL_CLASS}"]`).click();
    expect(recheckBox(container)).toBeNull();
    container.querySelector(`[data-testid="animals-chip-class-${BULL_CLASS}"]`).click();
    status(container, 'pregnancy-check');
    expect(recheckBox(container).checked).toBe(false);

    setRechecks(container, true);
    const again = document.createElement('div');
    document.body.appendChild(again);
    renderAnimalsScreen(again);
    expect(again.querySelector('[data-testid="animals-chip-status-pregnancy-check"]').classList.contains('active')).toBe(true);
    expect(recheckBox(again).checked).toBe(false);
  });

  it('writes nothing to storage or the store when the checkbox toggles', () => {
    const container = mount();
    status(container, 'open');
    const beforeLocal = storageSnapshot(localStorage);
    const beforeSession = storageSnapshot(sessionStorage);
    const beforeAnimals = JSON.stringify(getAll('animals'));
    setRechecks(container, true);
    setRechecks(container, false);
    expect(storageSnapshot(localStorage)).toBe(beforeLocal);
    expect(storageSnapshot(sessionStorage)).toBe(beforeSession);
    expect(JSON.stringify(getAll('animals'))).toBe(beforeAnimals);
  });

  it('leaves the list unchanged while unchecked, and adds and marks rechecks when checked', () => {
    const container = mount();
    status(container, 'pregnancy-check');
    const before = rowIds(container);
    expect(before).toContain(DUE);
    expect(before).not.toContain(REX);
    expect(before).not.toContain(EWE_A);
    expect(before).not.toContain(BORN);
    expect(container.querySelector('[data-testid^="animal-recheck-"]')).toBeNull();

    setRechecks(container, true);
    const after = rowIds(container);
    expect(after.filter((id) => id === REX)).toHaveLength(1);
    expect(after).toContain(DUE);
    expect(after).toContain(REX);
    expect(after).toContain(EWE_A);
    expect(after).not.toContain(BORN);
    expect(container.querySelector(`[data-testid="animal-recheck-${REX}"]`).textContent).toBe('Re-check');
    expect(container.querySelector(`[data-testid="animal-recheck-${EWE_A}"]`).textContent).toBe('Re-check');
    expect(container.querySelector(`[data-testid="animal-recheck-${DUE}"]`)).toBeNull();
    expect(container.querySelector(`[data-testid="animal-recheck-${BORN}"]`)).toBeNull();

    setRechecks(container, false);
    expect(rowIds(container)).toEqual(before);
    expect(container.querySelector('[data-testid^="animal-recheck-"]')).toBeNull();
  });

  it('marks eligible rechecks already on Confirmed bred, and does not mark a later birth', () => {
    const container = mount();
    status(container, 'confirmed-bred');
    const before = rowIds(container).slice();
    expect(before).toContain(REX);
    expect(before).toContain(BORN);
    expect(before).toContain(EWE_A);
    expect(before).toContain(BULK);
    expect(before).not.toContain(ARCH);
    setRechecks(container, true);
    expect(rowIds(container).slice().sort()).toEqual(before.slice().sort());
    expect(container.querySelector(`[data-testid="animal-recheck-${REX}"]`)).toBeTruthy();
    expect(container.querySelector(`[data-testid="animal-recheck-${EWE_A}"]`)).toBeTruthy();
    expect(container.querySelector(`[data-testid="animal-recheck-${BORN}"]`)).toBeNull();
    expect(container.querySelector(`[data-testid="animal-recheck-${BULK}"]`)).toBeNull();
  });

  it('prints the same rows as the list for the pinned filter combinations', () => {
    const container = mount();
    expectPrintedMatches(container);

    status(container, 'pregnancy-check');
    expectPrintedMatches(container);
    setRechecks(container, true);
    expectPrintedMatches(container);
    openFromList(container);
    expect(document.querySelector('#preg-worksheet-print .preg-ws-recheck').textContent).toBe('Re-check');
    expect(document.querySelector('.preg-ws-preview .preg-ws-recheck').textContent).toBe('Re-check');
    expect(document.querySelectorAll('#preg-worksheet-print .preg-ws-blank .preg-ws-recheck')).toHaveLength(0);
    expect(document.querySelector('[data-testid="preg-worksheet-sets"]')).toBeNull();
    closeSheet();
    setRechecks(container, false);
    status(container, 'pregnancy-check');

    status(container, 'open');
    expectPrintedMatches(container);
    setRechecks(container, true);
    expect(rowIds(container)).toContain(REX);
    expectPrintedMatches(container);
    setRechecks(container, false);
    status(container, 'open');

    status(container, 'confirmed-bred');
    expectPrintedMatches(container);
    setRechecks(container, true);
    expectPrintedMatches(container);
    setRechecks(container, false);
    status(container, 'confirmed-bred');

    container.querySelector('[data-testid="animals-chip-species-sheep"]').click();
    container.querySelector(`[data-testid="group-tile-${GS}"]`).click();
    expectPrintedMatches(container);

    container.querySelector('[data-testid="animals-filter-reset"]').click();
    status(container, 'open');
    setRechecks(container, true);
    container.querySelector(`[data-testid="animals-chip-class-${COW}"]`).click();
    expect(rowIds(container)).toContain(REX);
    expect(rowIds(container)).not.toContain(EWE_A);
    expectPrintedMatches(container);

    const search = container.querySelector('[data-testid="animals-search-input"]');
    search.value = 'Rex';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(rowIds(container)).toEqual([REX]);
    expectPrintedMatches(container);
    container.querySelector('[data-testid="animals-filter-clear-search"]').click();
    container.querySelector('[data-testid="animals-filter-reset"]').click();

    status(container, 'open');
    setRechecks(container, true);
    container.querySelector('[data-testid="animals-chip-missing-weight"]').click();
    expect(rowIds(container)).toContain(REX);
    expect(rowIds(container)).not.toContain(EWE_A);
    expect(rowIds(container)).not.toContain(DUE);
    expectPrintedMatches(container);
    container.querySelector('[data-testid="animals-filter-reset"]').click();

    container.querySelector('[data-testid="animals-chip-culls"]').click();
    expect(rowIds(container)).toEqual([CULL]);
    expect(recheckBox(container)).toBeNull();
    expectPrintedMatches(container);
  });

  it('prints non-breeding animals from an unfiltered Animals list, and an empty search disables Print', () => {
    const container = mount();
    const ids = rowIds(container);
    expect(ids).toEqual(expect.arrayContaining([BULL, CALF, BULK, PLAIN]));
    expect(ids).not.toContain(CULL);
    openFromList(container);
    expect(document.querySelector('[data-testid="preg-worksheet-sets"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-filter-summary"]').textContent)
      .toBe(`Printing ${ids.length} animals shown on Animals: no filters`);
    expect(printedTags()).toEqual(listTags(container));
    closeSheet();

    const search = container.querySelector('[data-testid="animals-search-input"]');
    search.value = 'zzzz-none';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    openFromList(container);
    expect(nonBlank(document.getElementById('preg-worksheet-print'))).toHaveLength(0);
    expect(document.querySelector('[data-testid="preg-worksheet-none"]').textContent).toMatch(/No females match/);
    expect(document.querySelector('button[data-testid="preg-worksheet-print"]').disabled).toBe(true);
    expect(document.querySelector('[data-testid="preg-worksheet-count"]').textContent).toBe('0 animals');
    expect(document.querySelector('[data-testid="preg-worksheet-filter-summary"]').textContent)
      .toBe('Printing 0 animals shown on Animals: Search "zzzz-none"');
  });

  it('names every active filter, in order, on the panel and in the printed header', () => {
    const container = mount();
    status(container, 'pregnancy-check');
    status(container, 'open');
    setRechecks(container, true);
    container.querySelector('[data-testid="animals-chip-species-beef_cattle"]').click();
    container.querySelector(`[data-testid="animals-chip-class-${COW}"]`).click();
    container.querySelector(`[data-testid="group-tile-${G2}"]`).click();
    container.querySelector('[data-testid="animals-chip-missing-weight"]').click();
    container.querySelector('[data-testid="animals-show-archived"]').click();
    const search = container.querySelector('[data-testid="animals-search-input"]');
    search.value = 'Rex';
    search.dispatchEvent(new Event('input', { bubbles: true }));

    expect(rowIds(container)).toEqual([REX]);
    openFromList(container);
    const expected = 'Printing 1 animal shown on Animals: Pregnancy Check, Open, Include rechecks, Beef Cattle, Class Cows, Group G-2, Missing weight, Show archived, Search "Rex"';
    const summary = document.querySelector('[data-testid="preg-worksheet-filter-summary"]');
    expect(summary.textContent).toBe(expected);
    expect(document.querySelector('#preg-worksheet-print .preg-ws-herd').textContent).toBe(expected);
    expect(summary.textContent).not.toContain('Herd / species');
    expect(summary.textContent).not.toContain('Due for preg check');
    expect(document.querySelector('[data-testid="preg-worksheet-count"]').textContent).toBe('1 animal');
    expect(document.querySelector('[data-testid="preg-worksheet-sheet"] [data-testid="animals-include-rechecks"]')).toBeNull();
  });

  it('keeps Show archived as a filter on rechecks', () => {
    const container = mount();
    status(container, 'confirmed-bred');
    setRechecks(container, true);
    expect(rowIds(container)).not.toContain(ARCH);
    container.querySelector('[data-testid="animals-show-archived"]').click();
    expect(rowIds(container)).toContain(ARCH);
    expect(container.querySelector(`[data-testid="animal-recheck-${ARCH}"]`).textContent).toBe('Re-check');
    openFromList(container);
    expect(document.querySelector('[data-testid="preg-worksheet-filter-summary"]').textContent).toContain('Show archived');
  });

  it('shows the Reports hint and pills, and never marks a recheck from that entry', () => {
    const container = mount();
    status(container, 'pregnancy-check');
    setRechecks(container, true);
    expect(container.querySelector(`[data-testid="animal-recheck-${REX}"]`)).toBeTruthy();

    setReportsTab('animals');
    const reports = document.createElement('div');
    document.body.appendChild(reports);
    renderReportsScreen(reports);
    reports.querySelector('[data-testid="reports-preg-worksheet"]').click();
    expect(document.querySelector('[data-testid="preg-worksheet-reports-hint"]').textContent)
      .toBe('To include rechecks or print a filtered list, use Print preg-check worksheet on Animals.');
    expect(document.querySelector('[data-testid="preg-worksheet-sets"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="preg-worksheet-filter-summary"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-sheet"] [data-testid="animals-include-rechecks"]')).toBeNull();
    document.querySelector('[data-testid="preg-worksheet-set-all"]').click();
    expect(document.querySelectorAll('#preg-worksheet-print .preg-ws-recheck')).toHaveLength(0);
    expect(document.querySelector('#preg-worksheet-print').textContent).not.toContain('Re-check');
  });
});

describe('recheck label CSS stays out of the guarded slices', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/main.css'), 'utf8');

  it('puts the new rules before setup chat and the milk page, and the print colour inside @media print', () => {
    const setup = css.indexOf('OI-0325: the setup chat as a menu item');
    const milk = css.indexOf('#494 Milk page');
    const base = css.indexOf('.preg-ws-recheck {');
    const wrap = css.indexOf('.agc-chips-scroll.animals-status-chips-wrap');
    expect(base).toBeGreaterThan(0);
    expect(wrap).toBeGreaterThan(0);
    expect(base).toBeLessThan(setup);
    expect(wrap).toBeLessThan(setup);
    expect(base).toBeLessThan(milk);
    const printRule = css.slice(css.lastIndexOf('@media print', base), css.indexOf('}', css.indexOf('.preg-ws-recheck', base)) + 1);
    expect(css.slice(0, setup)).toContain('body.printing-preg-worksheet #preg-worksheet-print .preg-ws-recheck');
    expect(printRule).toContain('color: #000');
    const screenRule = css.slice(base, css.indexOf('}', base));
    expect(screenRule).toContain('color: inherit');
    expect(screenRule).not.toContain('#000');
  });
});
