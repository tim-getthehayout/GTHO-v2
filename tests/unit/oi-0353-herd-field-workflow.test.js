/** @file Herd / field workflow: unassigned newborns, Assign to dam, preg-check worksheet. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { _reset, add, update, getAll, getById, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { openAnimalSheet, renderAnimalsScreen } from '../../src/features/animals/index.js';
import { renderFieldModeHome } from '../../src/features/field-mode/index.js';
import { renderReportsScreen } from '../../src/features/reports/index.js';
import { setReportsTab } from '../../src/features/reports/report-tab-state.js';
import {
  isUnassignedNewborn, babySpecies, isEligibleDam, listDamCandidates, recentBirthDay,
  assignBabyToDam, eventWordForSpecies, defaultBirthDateFor, openAssignDamSheet, damStatusPhrase,
} from '../../src/features/animals/dam-assignment.js';
import {
  selectWorksheetFemales, worksheetColumn3, defaultWorksheetSet, openPregWorksheet,
} from '../../src/features/animals/preg-worksheet.js';
import { lactationStatusOn } from '../../src/calcs/lactation.js';
import { addDays } from '../../src/calcs/primitives/time.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import { formatShortDate } from '../../src/utils/date-format.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as ClassEntity from '../../src/entities/animal-class.js';
import * as CalvingEntity from '../../src/entities/animal-calving-record.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';

const OP = '00000000-0000-4000-8000-000000035301';
const FARM = '00000000-0000-4000-8000-000000035302';
const COW = '00000000-0000-4000-8000-0000000353c1';
const HEIFER = '00000000-0000-4000-8000-0000000353c2';
const CALF_CLASS = '00000000-0000-4000-8000-0000000353c3';
const DAIRY_COW = '00000000-0000-4000-8000-0000000353c4';
const EWE = '00000000-0000-4000-8000-0000000353c5';
const LAMB = '00000000-0000-4000-8000-0000000353c6';
const YOUNG = '00000000-0000-4000-8000-0000000353c7';
const KID = '00000000-0000-4000-8000-0000000353c8';
const DOE = '00000000-0000-4000-8000-0000000353c9';

const classes = [
  { id: COW, species: 'beef_cattle', role: 'cow', name: 'Cows' },
  { id: HEIFER, species: 'beef_cattle', role: 'heifer', name: 'Heifers' },
  { id: CALF_CLASS, species: 'beef_cattle', role: 'calf', name: 'Calves' },
  { id: DAIRY_COW, species: 'dairy_cattle', role: 'cow', name: 'Dairy cows' },
  { id: EWE, species: 'sheep', role: 'ewe', name: 'Ewes' },
  { id: LAMB, species: 'sheep', role: 'lamb', name: 'Lambs' },
  { id: YOUNG, species: 'goat', role: 'young', name: 'Young goats' },
  { id: KID, species: 'goat', role: 'kid', name: 'Kids' },
  { id: DOE, species: 'goat', role: 'doe', name: 'Does' },
];

function animal(overrides) {
  return {
    id: 'a', operationId: OP, sex: 'female', isBulk: false, active: true,
    damId: null, cullDate: null, classId: CALF_CLASS, confirmedBred: false, ...overrides,
  };
}

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  document.body.className = '';
  setLocale('en', enLocale);
  setSyncAdapter({
    push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
    delete: () => {}, isOnline: () => true, getStatus: () => 'idle',
    onStatusChange: () => {},
  });
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'North Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
});

afterEach(() => {
  document.getElementById('preg-worksheet-print')?.remove();
  document.body.classList.remove('printing-preg-worksheet');
  vi.restoreAllMocks();
});

function putAnimal(overrides) {
  const row = AnimalEntity.create({ operationId: OP, sex: 'female', ...overrides });
  return add('animals', row, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
}
function putClass(overrides) {
  const row = ClassEntity.create({ operationId: OP, name: 'Class', species: 'beef_cattle', role: 'cow', ...overrides });
  return add('animalClasses', row, ClassEntity.validate, ClassEntity.toSupabaseShape, 'animal_classes');
}

describe('isUnassignedNewborn', () => {
  const ctx = { operationId: OP, classes, calvingRecords: [] };

  it('accepts each newborn role, including a male', () => {
    for (const classId of [CALF_CLASS, LAMB, KID, YOUNG]) {
      expect(isUnassignedNewborn(animal({ classId, sex: 'male' }), ctx)).toBe(true);
    }
  });

  it('rejects a dam, a bulk lot, an inactive or culled animal, an adult, no class, and a linked calving row', () => {
    expect(isUnassignedNewborn(animal({ damId: 'dam' }), ctx)).toBe(false);
    expect(isUnassignedNewborn(animal({ isBulk: true }), ctx)).toBe(false);
    expect(isUnassignedNewborn(animal({ active: false }), ctx)).toBe(false);
    expect(isUnassignedNewborn(animal({ cullDate: '2026-01-01' }), ctx)).toBe(false);
    expect(isUnassignedNewborn(animal({ classId: COW }), ctx)).toBe(false);
    expect(isUnassignedNewborn(animal({ classId: null }), ctx)).toBe(false);
    expect(isUnassignedNewborn(animal({ id: 'baby' }), {
      ...ctx, calvingRecords: [{ calfId: 'baby', damId: 'someone' }],
    })).toBe(false);
    expect(isUnassignedNewborn(animal({ operationId: 'other-op' }), ctx)).toBe(false);
  });

  it('reads species from the class, including a young class', () => {
    expect(babySpecies(animal({ classId: LAMB }), classes)).toBe('sheep');
    expect(babySpecies(animal({ classId: YOUNG }), classes)).toBe('goat');
    expect(babySpecies(animal({ classId: null }), classes)).toBe(null);
  });
});

describe('eligible and likely dams', () => {
  const baby = animal({ id: 'baby', classId: CALF_CLASS });
  const ctxOf = (extra = {}) => ({ operationId: OP, classes, animals: [], calvingRecords: [], ...extra });

  it('matches cattle across beef and dairy, and keeps sheep and goats apart', () => {
    const beef = animal({ id: 'beef', classId: COW, sex: 'female' });
    const dairy = animal({ id: 'dairy', classId: DAIRY_COW, sex: 'female' });
    const ewe = animal({ id: 'ewe', classId: EWE, sex: 'female' });
    const base = ctxOf();
    expect(isEligibleDam(beef, baby, base)).toBe(true);
    expect(isEligibleDam(dairy, baby, base)).toBe(true);
    expect(isEligibleDam(ewe, baby, base)).toBe(false);
    const lamb = animal({ id: 'lamb', classId: LAMB });
    expect(isEligibleDam(ewe, lamb, base)).toBe(true);
    expect(isEligibleDam(beef, lamb, base)).toBe(false);
    const kid = animal({ id: 'kid', classId: KID });
    expect(isEligibleDam(animal({ id: 'doe', classId: DOE }), kid, base)).toBe(true);
    expect(isEligibleDam(ewe, kid, base)).toBe(false);
  });

  it('excludes self, males, bulk lots, inactive dams, and newborn roles', () => {
    const base = ctxOf();
    expect(isEligibleDam(animal({ id: 'baby', classId: COW }), baby, base)).toBe(false);
    expect(isEligibleDam(animal({ id: 'bull', classId: COW, sex: 'male' }), baby, base)).toBe(false);
    expect(isEligibleDam(animal({ id: 'lot', classId: COW, isBulk: true }), baby, base)).toBe(false);
    expect(isEligibleDam(animal({ id: 'gone', classId: COW, active: false }), baby, base)).toBe(false);
    expect(isEligibleDam(animal({ id: 'calf-dam', classId: CALF_CLASS }), baby, base)).toBe(false);
  });

  it('lists a dam with no class only under show all, unless the baby species is unknown', () => {
    const plain = animal({ id: 'plain', classId: null, confirmedBred: true });
    const base = ctxOf({ animals: [plain] });
    expect(isEligibleDam(plain, baby, base, { showAll: false })).toBe(false);
    expect(isEligibleDam(plain, baby, base, { showAll: true })).toBe(true);
    const unknown = animal({ id: 'unknown', classId: null });
    expect(isEligibleDam(plain, unknown, base, { showAll: false })).toBe(true);
    expect(isEligibleDam(plain, unknown, base, { showAll: false, speciesFilter: 'beef_cattle' })).toBe(false);
    expect(isEligibleDam(animal({ id: 'beef', classId: COW }), unknown, base, { speciesFilter: 'sheep' })).toBe(false);
    expect(isEligibleDam(animal({ id: 'beef', classId: COW }), unknown, base, { speciesFilter: 'beef_cattle' })).toBe(true);
  });

  it('orders confirmed bred by due date, keeps a birth within 3 days, and drops day 4 and stillbirths', () => {
    const early = animal({ id: 'early', classId: COW, tagNum: '10', confirmedBred: true });
    const late = animal({ id: 'late', classId: COW, tagNum: '2', confirmedBred: true });
    const twin = animal({ id: 'twin', classId: COW, tagNum: 'T', confirmedBred: false });
    const far = animal({ id: 'far', classId: COW, tagNum: 'F', confirmedBred: false });
    const still = animal({ id: 'still', classId: COW, tagNum: 'S', confirmedBred: false });
    const other = animal({ id: 'other', classId: COW, tagNum: 'A', confirmedBred: false });
    const ref = '2026-03-10';
    const calvingRecords = [
      { damId: 'twin', calvedAt: '2026-03-07T12:00:00Z', stillbirth: false },
      { damId: 'far', calvedAt: '2026-03-06T12:00:00Z', stillbirth: false },
      { damId: 'still', calvedAt: '2026-03-10T12:00:00Z', stillbirth: true },
    ];
    const breedingRecords = [
      { animalId: 'early', expectedCalving: '2026-04-01' },
      { animalId: 'late', expectedCalving: '2026-03-20' },
    ];
    const ctx = ctxOf({
      animals: [early, late, twin, far, still, other, baby],
      calvingRecords, breedingRecords,
    });
    expect(recentBirthDay(twin, calvingRecords, ref)).toBe('2026-03-07');
    expect(recentBirthDay(far, calvingRecords, ref)).toBe(null);
    expect(recentBirthDay(still, calvingRecords, ref)).toBe(null);
    const def = listDamCandidates({ baby, ctx, showAll: false, refDate: ref });
    expect(def.dams.map(d => d.id)).toEqual(['late', 'early', 'twin']);
    expect(def.autoShowAll).toBe(false);
    const all = listDamCandidates({ baby, ctx, showAll: true, refDate: ref });
    expect(all.dams.map(d => d.id)).toEqual(['late', 'early', 'twin', 'other', 'far', 'still']);
    const phrase = damStatusPhrase(twin, ctx, ref);
    expect(phrase).toBe(`Gave birth ${formatShortDate('2026-03-07')}`);
    expect(damStatusPhrase(early, ctx, ref).startsWith('Confirmed bred')).toBe(true);
    expect(damStatusPhrase(other, ctx, ref)).toBe('Not confirmed bred');
  });

  it('turns show all on when no likely dam exists', () => {
    const other = animal({ id: 'other', classId: COW, tagNum: 'Z', confirmedBred: false });
    const ctx = ctxOf({ animals: [other, baby], calvingRecords: [] });
    const listed = listDamCandidates({ baby, ctx, showAll: false, refDate: '2026-03-10' });
    expect(listed.autoShowAll).toBe(true);
    expect(listed.showAll).toBe(true);
    expect(listed.dams.map(d => d.id)).toEqual(['other']);
  });

  it('keeps the later day when two births are the same distance', () => {
    const dam = animal({ id: 'dam', classId: COW });
    const records = [
      { damId: 'dam', calvedAt: '2026-03-08T12:00:00Z', stillbirth: false },
      { damId: 'dam', calvedAt: '2026-03-12T12:00:00Z', stillbirth: false },
    ];
    expect(recentBirthDay(dam, records, '2026-03-10')).toBe('2026-03-12');
  });
});

describe('assignBabyToDam', () => {
  const BABY = '00000000-0000-4000-8000-0000000353b1';
  const DAM = '00000000-0000-4000-8000-0000000353d1';
  const SIRE = '00000000-0000-4000-8000-0000000353s1';

  function seedPair(babyOver = {}, damOver = {}) {
    putClass({ id: COW, name: 'Cows', species: 'beef_cattle', role: 'cow' });
    putClass({ id: CALF_CLASS, name: 'Calves', species: 'beef_cattle', role: 'calf' });
    putAnimal({ id: SIRE, sex: 'male', tagNum: 'SIRE', classId: null });
    const dam = putAnimal({
      id: DAM, tagNum: 'DAM', classId: COW, confirmedBred: true, confirmedBredDate: '2026-02-01',
      birthDate: '2020-01-01', ...damOver,
    });
    const baby = putAnimal({
      id: BABY, tagNum: 'CALF', classId: CALF_CLASS, sex: 'female', birthDate: '2026-03-01',
      sireAnimalId: SIRE, ...babyOver,
    });
    return { dam, baby };
  }

  it('links the dam, writes one calving row, clears confirmed bred, and keeps the calf sire', () => {
    seedPair();
    const result = assignBabyToDam({ babyId: BABY, damId: DAM, operationId: OP });
    expect(result.action).toBe('create');
    expect(getById('animals', BABY).damId).toBe(DAM);
    const rows = getAll('animalCalvingRecords');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      damId: DAM, calfId: BABY, calvedAt: '2026-03-01T12:00:00Z', sireAnimalId: SIRE, stillbirth: false,
    });
    expect(getById('animals', DAM)).toMatchObject({ confirmedBred: false, confirmedBredDate: null });
  });

  it('requires a missing birth date, saves it, and rejects a future date or a date before the dam was born', () => {
    seedPair({ birthDate: null });
    expect(() => assignBabyToDam({ babyId: BABY, damId: DAM, operationId: OP })).toThrow(/Enter the birth date/);
    expect(getById('animals', BABY).damId).toBeNull();
    expect(() => assignBabyToDam({
      babyId: BABY, damId: DAM, birthDate: addDays(getLocalTodayStr(), 1), operationId: OP,
    })).toThrow(/can't be in the future/);
    expect(() => assignBabyToDam({
      babyId: BABY, damId: DAM, birthDate: '2019-12-01', operationId: OP,
    })).toThrow(/before the dam was born/);
    assignBabyToDam({ babyId: BABY, damId: DAM, birthDate: '2026-03-04', operationId: OP });
    expect(getById('animals', BABY).birthDate).toBe('2026-03-04');
    expect(getAll('animalCalvingRecords')[0].calvedAt).toBe('2026-03-04T12:00:00Z');
  });

  it('refuses an already assigned newborn and a dam of the wrong species', () => {
    seedPair();
    update('animals', BABY, { damId: DAM }, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    expect(() => assignBabyToDam({ babyId: BABY, damId: DAM, operationId: OP })).toThrow(/already has a dam/);
    expect(getAll('animalCalvingRecords')).toHaveLength(0);

    _reset();
    beforeEachSetup();
    seedPair();
    putClass({ id: EWE, name: 'Ewes', species: 'sheep', role: 'ewe' });
    const ewe = putAnimal({ id: '00000000-0000-4000-8000-0000000353e1', tagNum: 'EWE', classId: EWE, sex: 'female' });
    expect(() => assignBabyToDam({ babyId: BABY, damId: ewe.id, operationId: OP })).toThrow(/Pick a dam/);
    expect(getById('animals', BABY).damId).toBeNull();
  });

  it('rolls back the dam link and the calving row when the calving write throws', () => {
    seedPair();
    vi.spyOn(CalvingEntity, 'validate').mockReturnValue({ valid: false, errors: ['nope'] });
    expect(() => assignBabyToDam({ babyId: BABY, damId: DAM, operationId: OP })).toThrow();
    expect(getById('animals', BABY).damId).toBeNull();
    expect(getAll('animalCalvingRecords')).toHaveLength(0);
    expect(getById('animals', DAM).confirmedBred).toBe(true);
  });

  it('does not add a second calving row when one already exists for this dam and calf', () => {
    seedPair();
    add('animalCalvingRecords', CalvingEntity.create({
      operationId: OP, damId: DAM, calfId: BABY, calvedAt: '2026-03-01T12:00:00Z',
    }), CalvingEntity.validate, CalvingEntity.toSupabaseShape, 'animal_calving_records');
    const result = assignBabyToDam({ babyId: BABY, damId: DAM, operationId: OP });
    expect(result.action).toBe('noop');
    expect(getById('animals', BABY).damId).toBe(DAM);
    expect(getAll('animalCalvingRecords')).toHaveLength(1);
  });

  it('assigns two babies to one dam and she is lactating from that date', () => {
    putClass({ id: COW, name: 'Cows', species: 'beef_cattle', role: 'cow' });
    putClass({ id: CALF_CLASS, name: 'Calves', species: 'beef_cattle', role: 'calf' });
    const dam = putAnimal({ id: DAM, tagNum: 'DAM', classId: COW, confirmedBred: true, confirmedBredDate: '2026-02-01' });
    const first = putAnimal({ id: BABY, tagNum: 'C1', classId: CALF_CLASS, birthDate: '2026-03-01' });
    const second = putAnimal({
      id: '00000000-0000-4000-8000-0000000353b2', tagNum: 'C2', classId: CALF_CLASS, birthDate: '2026-03-01',
    });
    assignBabyToDam({ babyId: first.id, damId: dam.id, operationId: OP });
    const after = listDamCandidates({
      baby: getById('animals', second.id),
      ctx: {
        operationId: OP,
        classes: getAll('animalClasses'),
        animals: getAll('animals'),
        calvingRecords: getAll('animalCalvingRecords'),
      },
      showAll: false,
      refDate: '2026-03-01',
    });
    expect(after.dams.map(d => d.id)).toContain(DAM);
    assignBabyToDam({ babyId: second.id, damId: dam.id, operationId: OP });
    const rows = getAll('animalCalvingRecords');
    expect(rows).toHaveLength(2);
    expect(rows.map(r => r.calfId).sort()).toEqual([first.id, second.id].sort());
    const status = lactationStatusOn(getById('animals', DAM), '2026-03-01', {
      calvingRecords: rows,
      animals: getAll('animals'),
      animalClasses: getAll('animalClasses'),
    });
    expect(status.lactating).toBe(true);
  });

  it('asks the heifer prompt and sets the cow class only when the farmer says yes', () => {
    putClass({ id: HEIFER, name: 'Heifers', species: 'beef_cattle', role: 'heifer' });
    putClass({ id: COW, name: 'Cows', species: 'beef_cattle', role: 'cow' });
    putClass({ id: CALF_CLASS, name: 'Calves', species: 'beef_cattle', role: 'calf' });
    putAnimal({ id: DAM, tagNum: 'H1', classId: HEIFER, confirmedBred: true });
    putAnimal({ id: BABY, tagNum: 'C1', classId: CALF_CLASS, birthDate: '2026-03-01' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    assignBabyToDam({ babyId: BABY, damId: DAM, operationId: OP });
    expect(confirm).toHaveBeenCalled();
    expect(getById('animals', DAM).classId).toBe(COW);

    const baby2 = putAnimal({
      id: '00000000-0000-4000-8000-0000000353b2', tagNum: 'C2', classId: CALF_CLASS, birthDate: '2026-04-01',
    });
    const heifer2 = putAnimal({
      id: '00000000-0000-4000-8000-0000000353d2', tagNum: 'H2', classId: HEIFER, confirmedBred: true,
    });
    confirm.mockReturnValue(false);
    assignBabyToDam({ babyId: baby2.id, damId: heifer2.id, operationId: OP });
    expect(getById('animals', heifer2.id).classId).toBe(HEIFER);
    expect(getById('animals', baby2.id).damId).toBe(heifer2.id);
  });
});

function beforeEachSetup() {
  setSyncAdapter({
    push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
    delete: () => {}, isOnline: () => true, getStatus: () => 'idle',
    onStatusChange: () => {},
  });
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'North Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
}

describe('event word and birth-date default', () => {
  it('uses calving, lambing, kidding, or birth', () => {
    expect(eventWordForSpecies('beef_cattle')).toBe('calving');
    expect(eventWordForSpecies('dairy_cattle')).toBe('calving');
    expect(eventWordForSpecies('sheep')).toBe('lambing');
    expect(eventWordForSpecies('goat')).toBe('kidding');
    expect(eventWordForSpecies('other')).toBe('birth');
    expect(eventWordForSpecies(null)).toBe('birth');
  });

  it('defaults a missing birth date to the local calendar day of createdAt, capped at today', () => {
    const today = getLocalTodayStr();
    expect(defaultBirthDateFor({ createdAt: new Date(2026, 2, 15, 12).toISOString() }, today)).toBe('2026-03-15');
    expect(defaultBirthDateFor({ createdAt: new Date(2099, 0, 1, 12).toISOString() }, today)).toBe(today);
  });
});

describe('Field Mode and the animal sheet', () => {
  it('shows Assign to dam only for a saved unassigned newborn, and the add-mode hint for a newborn class', () => {
    putClass({ id: CALF_CLASS, name: 'Calves', species: 'beef_cattle', role: 'calf' });
    putClass({ id: COW, name: 'Cows', species: 'beef_cattle', role: 'cow' });
    const calf = putAnimal({ id: '00000000-0000-4000-8000-0000000353b1', tagNum: 'C1', classId: CALF_CLASS, birthDate: '2026-03-01' });
    const cow = putAnimal({ id: '00000000-0000-4000-8000-0000000353d1', tagNum: 'D1', classId: COW });
    openAnimalSheet(getById('animals', calf.id), OP, FARM);
    expect(document.querySelector('[data-testid="animal-assign-dam"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="animal-dam-unassigned-hint"]')).toBeNull();
    const flex = document.querySelector('[data-testid="animal-dam-row"]');
    expect(flex.contains(document.querySelector('[data-testid="animal-assign-dam"]'))).toBe(false);

    openAnimalSheet(getById('animals', cow.id), OP, FARM);
    expect(document.querySelector('[data-testid="animal-assign-dam"]')).toBeNull();

    openAnimalSheet(null, OP, FARM);
    expect(document.querySelector('[data-testid="animal-dam-unassigned-hint"]')).toBeNull();
    const select = document.querySelector('[data-testid="edit-animal-class-select"]');
    select.value = CALF_CLASS;
    select.dispatchEvent(new Event('change'));
    const hint = document.querySelector('[data-testid="animal-dam-unassigned-hint"]');
    expect(hint?.textContent).toMatch(/Found away from its mother/);
    expect(document.querySelector('[data-testid="animal-dam-row"]').contains(hint)).toBe(false);
  });

  it('renders Assign newborn to dam and filters babies by species, newest first', () => {
    putClass({ id: CALF_CLASS, name: 'Calves', species: 'beef_cattle', role: 'calf' });
    putClass({ id: LAMB, name: 'Lambs', species: 'sheep', role: 'lamb' });
    const older = putAnimal({ id: '00000000-0000-4000-8000-0000000353b1', tagNum: 'OLD', classId: CALF_CLASS, birthDate: '2026-03-01' });
    const newer = putAnimal({ id: '00000000-0000-4000-8000-0000000353b2', tagNum: 'NEW', classId: CALF_CLASS, birthDate: '2026-03-20' });
    const none = putAnimal({ id: '00000000-0000-4000-8000-0000000353b3', tagNum: 'NON', classId: CALF_CLASS, birthDate: null });
    const lamb = putAnimal({ id: '00000000-0000-4000-8000-0000000353b4', tagNum: 'LAM', classId: LAMB, birthDate: '2026-03-15' });
    const mount = document.createElement('div');
    document.body.append(mount);
    renderFieldModeHome(mount);
    expect(mount.querySelector('[data-testid="field-mode-assign-newborn"]')).toBeNull();
    const tiles = mount.querySelector('[data-testid="field-mode-tiles-wrap"]');
    expect(tiles.nextElementSibling?.getAttribute('data-testid')).toBe('field-mode-events');
    const tile = mount.querySelector('[data-testid="field-mode-tile-assignnewborn"]');
    expect(tile?.textContent).toContain('Assign newborn to dam');
    expect(mount.querySelector('[data-testid="field-mode-tile-recordbirth"]')).toBeNull();
    tile.click();
    expect(document.querySelector('[data-testid="assign-baby-sheet"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="assign-baby-species-all"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="assign-baby-species-cattle"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="assign-baby-species-sheep"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="assign-baby-species-goat"]')).toBeNull();
    const ids = [...document.querySelectorAll('[data-testid^="assign-baby-option-"]')].map(node => node.getAttribute('data-testid'));
    expect(ids).toEqual([
      `assign-baby-option-${newer.id}`,
      `assign-baby-option-${lamb.id}`,
      `assign-baby-option-${older.id}`,
      `assign-baby-option-${none.id}`,
    ]);
    document.querySelector('[data-testid="assign-baby-species-sheep"]').click();
    const sheepIds = [...document.querySelectorAll('[data-testid^="assign-baby-option-"]')].map(node => node.getAttribute('data-testid'));
    expect(sheepIds).toEqual([`assign-baby-option-${lamb.id}`]);
    document.querySelector(`[data-testid="assign-baby-option-${lamb.id}"]`).click();
    expect(document.querySelector('[data-testid="assign-dam-sheet"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="assign-dam-back"]')).toBeTruthy();
  });
});

describe('preg-check worksheet', () => {
  const cow = animal({ id: 'cow', classId: COW, tagNum: '10', confirmedBred: false, active: true });
  const bred = animal({ id: 'bred', classId: COW, tagNum: '2', confirmedBred: true, confirmedBredDate: '2026-03-01' });
  const sheep = animal({ id: 'ewe', classId: EWE, tagNum: 'E1', confirmedBred: false });
  const bulk = animal({ id: 'bulk', classId: COW, tagNum: 'LOT', isBulk: true, confirmedBred: false });
  const culled = animal({ id: 'culled', classId: COW, tagNum: 'X', cullDate: '2026-01-01', confirmedBred: false });
  const calf = animal({ id: 'calf', classId: CALF_CLASS, tagNum: 'BABY' });
  const intervals = [{ femaleId: 'cow', includeInView: true, exposureStart: '2026-01-01', exposureEnd: '2026-04-01' }];
  const base = {
    animals: [cow, bred, sheep, bulk, culled, calf],
    classes, memberships: [], groups: [], intervals, calvingRecords: [], breedingRecords: [],
    asOfDate: '2026-06-01',
  };

  it('builds due, open, and all sets and filters by species and group', () => {
    const due = selectWorksheetFemales({ ...base, set: 'due' }).map(row => row.animal.id);
    expect(due).toEqual(['cow']);
    const open = selectWorksheetFemales({ ...base, set: 'open' }).map(row => row.animal.id);
    expect(open).toEqual(['cow', 'ewe']);
    const all = selectWorksheetFemales({ ...base, set: 'all' }).map(row => row.animal.id);
    expect(all).toEqual(['bred', 'cow', 'ewe']);
    expect(all).not.toContain('bulk');
    expect(all).not.toContain('calf');
    const beefOnly = selectWorksheetFemales({
      ...base, set: 'all', speciesFilter: new Set(['beef_cattle']),
    }).map(row => row.animal.id);
    expect(beefOnly).not.toContain('ewe');
    const grouped = selectWorksheetFemales({
      ...base,
      set: 'all',
      memberships: [{ animalId: 'cow', groupId: 'g1', dateLeft: null }],
      groupIds: new Set(['g1']),
    }).map(row => row.animal.id);
    expect(grouped).toEqual(['cow']);
    expect(defaultWorksheetSet({ pregnancyCheckOn: false, dueCount: 0 })).toBe('open');
    expect(defaultWorksheetSet({ pregnancyCheckOn: true, dueCount: 0 })).toBe('due');
    expect(defaultWorksheetSet({ pregnancyCheckOn: false, dueCount: 2 })).toBe('due');
  });

  it('sorts by group, species, then numeric tag', () => {
    const a = animal({ id: 'a', classId: COW, tagNum: '10' });
    const b = animal({ id: 'b', classId: COW, tagNum: '2' });
    const c = animal({ id: 'c', classId: EWE, tagNum: '1' });
    const rows = selectWorksheetFemales({
      set: 'all',
      animals: [a, b, c],
      classes,
      memberships: [
        { animalId: 'a', groupId: 'gb', dateLeft: null },
        { animalId: 'b', groupId: 'gb', dateLeft: null },
        { animalId: 'c', groupId: 'ga', dateLeft: null },
      ],
      groups: [{ id: 'ga', name: 'A herd' }, { id: 'gb', name: 'B herd' }],
    });
    expect(rows.map(row => row.animal.id)).toEqual(['c', 'b', 'a']);
  });

  it('prints each column 3 variant', () => {
    const confirmed = worksheetColumn3(
      { ...bred, confirmedBred: true, confirmedBredDate: '2026-03-01' },
      { classes, breedingRecords: [{ animalId: 'bred', expectedCalving: '2026-09-01' }] },
    );
    expect(confirmed).toBe(`Confirmed bred ${formatShortDate('2026-03-01')}`);
    const expected = worksheetColumn3(
      { ...cow, id: 'cow', confirmedBred: false },
      { classes, breedingRecords: [{ animalId: 'cow', expectedCalving: '2026-09-01' }] },
    );
    expect(expected).toBe(`Expected ${formatShortDate('2026-09-01')}`);
    const ranged = worksheetColumn3(cow, {
      classes,
      intervals: [{ femaleId: 'cow', includeInView: true, exposureStart: '2026-01-01', exposureEnd: '2026-02-01' }],
      asOfDate: '2026-06-01',
    });
    expect(ranged.startsWith('Due ')).toBe(true);
    expect(ranged).toContain(' to ');
    expect(ranged).not.toContain('…');
    const openEnded = worksheetColumn3(cow, {
      classes,
      intervals: [{ femaleId: 'cow', includeInView: true, exposureStart: '2026-01-01', exposureEnd: null }],
      asOfDate: '2026-06-01',
    });
    expect(openEnded).toContain('to …');
    const exposed = worksheetColumn3(cow, {
      classes,
      calvingRecords: [{ damId: 'cow', calvedAt: '2026-05-20T12:00:00Z', stillbirth: false }],
      intervals: [{ femaleId: 'cow', includeInView: true, exposureStart: '2026-01-15', exposureEnd: null }],
      asOfDate: '2026-05-21',
    });
    expect(exposed).toBe(`Exposed since ${formatShortDate('2026-01-15')}`);
    expect(worksheetColumn3(cow, { classes })).toBe('—');
  });

  it('renders the print root with a header, seven columns, checkboxes, blank rows, and a footer', () => {
    putClass({ id: COW, name: 'Cows', species: 'beef_cattle', role: 'cow' });
    putAnimal({ id: '00000000-0000-4000-8000-0000000353d1', tagNum: 'D1', name: 'Daisy', classId: COW, confirmedBred: false });
    openPregWorksheet({ pregnancyCheckOn: false, species: new Set(), groupIds: new Set() });
    const root = document.getElementById('preg-worksheet-print');
    expect(root).toBeTruthy();
    expect(document.body.classList.contains('printing-preg-worksheet')).toBe(true);
    expect(root.querySelector('.preg-ws-farm').textContent).toBe('North Farm');
    expect(root.querySelector('.preg-ws-title').textContent).toBe('Pregnancy check worksheet');
    expect(root.querySelectorAll('thead th')).toHaveLength(7);
    expect(root.querySelectorAll('.preg-ws-box').length).toBeGreaterThan(0);
    expect(root.querySelector('.preg-ws-foot').textContent).toMatch(/Confirmed bred/);
    expect(root.querySelectorAll('tbody tr').length).toBe(1 + 3);
    expect(root.textContent).toContain('D1 · Daisy');
    const blank = document.querySelector('[data-testid="preg-worksheet-blank-rows"]');
    blank.value = '1';
    blank.dispatchEvent(new Event('change'));
    expect(document.getElementById('preg-worksheet-print').querySelectorAll('tbody tr')).toHaveLength(2);
    document.querySelector('[data-testid="preg-worksheet-close"]').click();
    expect(document.getElementById('preg-worksheet-print')).toBeNull();
    expect(document.body.classList.contains('printing-preg-worksheet')).toBe(false);
  });

  it('opens from Animals and from Reports, and disables Print when nobody matches', () => {
    putClass({ id: COW, name: 'Cows', species: 'beef_cattle', role: 'cow' });
    putAnimal({ id: '00000000-0000-4000-8000-0000000353d1', tagNum: 'D1', classId: COW, confirmedBred: false });
    const mount = document.createElement('div');
    document.body.append(mount);
    renderAnimalsScreen(mount);
    const status = mount.querySelector('[data-testid="animals-status-chips"]');
    const bar = mount.querySelector('[data-testid="animals-actions-bar"]');
    expect(bar.querySelector('[data-testid="animals-preg-worksheet"]')).toBeTruthy();
    expect(status?.querySelector('[data-testid="animals-preg-worksheet"]')).toBeNull();
    mount.querySelector('[data-testid="animals-chip-status-pregnancy-check"]').click();
    expect(mount.querySelector('[data-testid="animals-status-chips"] [data-testid="animals-preg-worksheet"]')).toBeNull();
    expect(mount.querySelector('[data-testid="animals-preg-check-protocol"]')
      ?.parentElement.querySelector('[data-testid="animals-preg-worksheet"]')).toBeNull();
    expect(mount.querySelector('[data-testid="animals-actions-bar"] [data-testid="animals-preg-worksheet"]')).toBeTruthy();
    mount.querySelector('[data-testid="animals-preg-worksheet"]').click();
    expect(document.querySelector('[data-testid="preg-worksheet-sheet"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="preg-worksheet-sets"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-species-row"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-group-row"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-filter-summary"]')?.textContent).toContain('Pregnancy Check');
    document.querySelector('[data-testid="preg-worksheet-close"]').click();
    mount.querySelector('[data-testid="animals-chip-status-pregnancy-check"]').click();

    setReportsTab('animals');
    const reports = document.createElement('div');
    document.body.append(reports);
    renderReportsScreen(reports);
    const reportBtn = reports.querySelector('[data-testid="reports-preg-worksheet"]');
    expect(reportBtn).toBeTruthy();
    expect(reports.querySelector('[data-testid="reports-animals"]')?.textContent).toContain('Breeding Status');
    putClass({ id: EWE, name: 'Ewes', species: 'sheep', role: 'ewe' });
    reportBtn.click();
    document.querySelector('[data-testid="preg-worksheet-species-sheep"]').click();
    const printBtn = document.querySelector('[data-testid="preg-worksheet-print"]');
    expect(printBtn.disabled).toBe(true);
    expect(document.querySelector('[data-testid="preg-worksheet-none"]')?.textContent).toMatch(/No females match/);
  });
});

describe('print CSS', () => {
  it('scopes letter print to the worksheet and hides the app chrome', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/main.css'), 'utf8');
    expect(css).toContain('@media print');
    expect(css).toContain('body.printing-preg-worksheet');
    expect(css).toContain('break-inside: avoid');
    expect(css).toContain('@page { size: Letter portrait; margin: 0.5in; }');
    for (const selector of ['#app', '.app-header', '.dsk-nav', '.header-nav', '.bottom-nav', '.fab-wrap', '.sheet-wrap']) {
      expect(css).toContain(selector);
    }
    expect(css).toContain('#preg-worksheet-print { display: none; }');
  });
});
