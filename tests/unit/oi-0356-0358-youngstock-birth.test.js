/** @file OI-0356 / OI-0357 / OI-0358: Field Mode tiles, Record a birth, Animals buttons. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import { convert } from '../../src/utils/units.js';
import {
  FIELD_MODULES, FIELD_MODULES_DEFAULT, ASSIGN_NEWBORN_OFF,
  resolveFieldModuleKeys, fieldModuleKeysAfterToggle, renderFieldModeHome,
} from '../../src/features/field-mode/index.js';
import { renderSettingsScreen } from '../../src/features/settings/index.js';
import { openAnimalSheet, renderAnimalsScreen } from '../../src/features/animals/index.js';
import { isUnassignedNewborn, listUnassignedBabies } from '../../src/features/animals/dam-assignment.js';
import { openRecordBirthSheet } from '../../src/features/animals/birth-flow.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as UserPrefEntity from '../../src/entities/user-preference.js';
import * as ClassEntity from '../../src/entities/animal-class.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';

const faults = vi.hoisted(() => ({ addType: null }));

vi.mock('../../src/features/auth/session.js', () => ({
  getUser: () => ({ id: 'user' }),
  logout: () => {},
}));

vi.mock('../../src/data/store.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    add(entityType, record, validateFn, toSupabaseFn, table) {
      if (faults.addType && entityType === faults.addType) throw new Error('Could not save the birth.');
      return actual.add(entityType, record, validateFn, toSupabaseFn, table);
    },
  };
});

const {
  _reset, add, update, getAll, getById, setSyncAdapter,
} = await import('../../src/data/store.js');
const Store = await import('../../src/data/store.js');

const OP = '00000000-0000-4000-8000-000000035601';
const FARM = '00000000-0000-4000-8000-000000035602';
const PREF = '00000000-0000-4000-8000-000000035603';
const COW = '00000000-0000-4000-8000-0000000356c1';
const CALF = '00000000-0000-4000-8000-0000000356c2';
const CALF_OLD = '00000000-0000-4000-8000-0000000356c3';
const YOUNG = '00000000-0000-4000-8000-0000000356c4';
const LAMB = '00000000-0000-4000-8000-0000000356c5';
const EWE = '00000000-0000-4000-8000-0000000356c6';
const KID = '00000000-0000-4000-8000-0000000356c7';
const DAIRY_CALF = '00000000-0000-4000-8000-0000000356c8';
const GROUP = '00000000-0000-4000-8000-0000000356g1';

function nextDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

function put(type, entity, data, table) {
  return add(type, entity.create(data), entity.validate, entity.toSupabaseShape, table);
}

beforeEach(() => {
  faults.addType = null;
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  document.body.className = '';
  setLocale('en', enLocale);
  setSyncAdapter({
    push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
    delete: () => {}, isOnline: () => true, getStatus: () => 'idle',
    onStatusChange: () => {}, scheduleFlush: () => {},
  });
  put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem: 'metric' }, 'operations');
  put('farms', FarmEntity, { id: FARM, operationId: OP, name: 'North Farm' }, 'farms');
});

afterEach(() => {
  faults.addType = null;
  vi.restoreAllMocks();
});

function prefs(fieldModeQuickActions) {
  put('farmSettings', FarmSettingEntity, { id: '00000000-0000-4000-8000-0000000356f1', farmId: FARM, operationId: OP }, 'farm_settings');
  put('userPreferences', UserPrefEntity, {
    id: PREF, userId: 'user', operationId: OP, fieldModeQuickActions,
  }, 'user_preferences');
}

function putClass(overrides) {
  return put('animalClasses', ClassEntity, {
    operationId: OP, name: 'Class', species: 'beef_cattle', role: 'cow', ...overrides,
  }, 'animal_classes');
}

function putAnimal(overrides) {
  return put('animals', AnimalEntity, { operationId: OP, sex: 'female', ...overrides }, 'animals');
}

function click(testId) {
  const node = document.querySelector(`[data-testid="${testId}"]`);
  expect(node).toBeTruthy();
  node.click();
  return node;
}

describe('1–2 modules and Option A', () => {
  it('lists both tiles after animals and before heat, and leaves record a birth off', () => {
    const keys = FIELD_MODULES.map(mod => mod.key);
    expect(keys.indexOf('animals')).toBeLessThan(keys.indexOf('assignnewborn'));
    expect(keys.indexOf('assignnewborn')).toBeLessThan(keys.indexOf('recordbirth'));
    expect(keys.indexOf('recordbirth')).toBeLessThan(keys.indexOf('heat'));
    expect(FIELD_MODULES.find(mod => mod.key === 'assignnewborn').labelKey).toBe('fieldMode.assignNewborn');
    expect(FIELD_MODULES.find(mod => mod.key === 'recordbirth').labelKey).toBe('fieldMode.recordBirth');
    expect(enLocale.fieldMode.assignNewborn).toBe('Assign newborn to dam');
    expect(enLocale.fieldMode.recordBirth).toBe('Record a birth');
    expect(FIELD_MODULES_DEFAULT).toContain('assignnewborn');
    expect(FIELD_MODULES_DEFAULT).not.toContain('recordbirth');
    expect(ASSIGN_NEWBORN_OFF).toBe('assignnewborn:off');
  });

  it('keeps assign newborn on unless the off-marker is saved, and never renders a marker', () => {
    expect(resolveFieldModuleKeys(null, false)).toEqual(FIELD_MODULES_DEFAULT);
    expect(resolveFieldModuleKeys(null, false)).not.toContain('recordbirth');
    expect(resolveFieldModuleKeys(null, true)).toEqual([...FIELD_MODULES_DEFAULT, 'milkpickup', 'feedcalves']);
    expect(resolveFieldModuleKeys([], false)).toEqual(['assignnewborn']);
    expect(resolveFieldModuleKeys(['feed'], false)).toEqual(['feed', 'assignnewborn']);
    expect(resolveFieldModuleKeys(['feed'], true)).toEqual(['feed', 'assignnewborn']);
    expect(resolveFieldModuleKeys(['feed', 'milkpickup'], true)).toEqual(['feed', 'milkpickup', 'assignnewborn']);
    expect(resolveFieldModuleKeys(['feed', 'milkpickup'], false)).toEqual(['feed', 'assignnewborn']);
    expect(resolveFieldModuleKeys(['heat'], false)).toEqual(['heat', 'assignnewborn']);
    expect(resolveFieldModuleKeys(['heat'], false)).not.toContain('recordbirth');
    expect(resolveFieldModuleKeys(['feed', 'assignnewborn'], false)).toEqual(['feed', 'assignnewborn']);
    expect(resolveFieldModuleKeys(['feed', ASSIGN_NEWBORN_OFF], false)).toEqual(['feed']);
    expect(resolveFieldModuleKeys(['assignnewborn', ASSIGN_NEWBORN_OFF], true)).toEqual([]);
    expect(resolveFieldModuleKeys(['feed', 'assignnewborn:off', 'not-a-module'], false)).toEqual(['feed']);
    expect(resolveFieldModuleKeys(['feed', 'recordbirth'], false)).toEqual(['feed', 'recordbirth', 'assignnewborn']);
  });

  it('writes the off-marker for assign newborn and keeps unknown keys on other toggles', () => {
    expect(fieldModuleKeysAfterToggle(['feed', 'legacy-key'], 'assignnewborn', false))
      .toEqual(['feed', 'legacy-key', ASSIGN_NEWBORN_OFF]);
    expect(fieldModuleKeysAfterToggle(['feed', 'legacy-key', ASSIGN_NEWBORN_OFF], 'assignnewborn', true))
      .toEqual(['feed', 'legacy-key', 'assignnewborn']);
    expect(fieldModuleKeysAfterToggle(['feed', 'legacy-key', ASSIGN_NEWBORN_OFF], 'heat', true))
      .toEqual(['feed', 'legacy-key', ASSIGN_NEWBORN_OFF, 'heat']);
    expect(fieldModuleKeysAfterToggle(FIELD_MODULES_DEFAULT, 'recordbirth', true))
      .toEqual([...FIELD_MODULES_DEFAULT, 'recordbirth']);
  });
});

describe('3 Field Mode home', () => {
  function mountHome() {
    const mount = document.createElement('div');
    document.body.append(mount);
    renderFieldModeHome(mount);
    return mount;
  }

  it('shows the assign tile by default and no hard-coded button', () => {
    const mount = mountHome();
    expect(mount.querySelector('[data-testid="field-mode-assign-newborn"]')).toBeNull();
    expect(mount.querySelector('[data-testid="field-mode-tiles-wrap"]').nextElementSibling?.getAttribute('data-testid'))
      .toBe('field-mode-events');
    const tile = mount.querySelector('[data-testid="field-mode-tile-assignnewborn"]');
    expect(tile?.textContent).toContain('Assign newborn to dam');
    expect(mount.querySelector('[data-testid="field-mode-tile-recordbirth"]')).toBeNull();
    tile.click();
    expect(document.querySelector('[data-testid="assign-baby-sheet"].open')).toBeTruthy();
  });

  it('hides assign newborn when the off-marker is saved, and shows record a birth only when enabled', () => {
    prefs(['feed', ASSIGN_NEWBORN_OFF]);
    let mount = mountHome();
    expect(mount.querySelector('[data-testid="field-mode-tile-assignnewborn"]')).toBeNull();
    expect(mount.querySelector('[data-testid="field-mode-tile-recordbirth"]')).toBeNull();
    expect(mount.querySelector('[data-testid="field-mode-tile-feed"]')).toBeTruthy();

    document.body.innerHTML = '';
    update('userPreferences', PREF, { fieldModeQuickActions: ['recordbirth'] },
      UserPrefEntity.validate, UserPrefEntity.toSupabaseShape, 'user_preferences');
    mount = mountHome();
    expect(mount.querySelector('[data-testid="field-mode-tile-assignnewborn"]')).toBeTruthy();
    mount.querySelector('[data-testid="field-mode-tile-recordbirth"]').click();
    expect(document.querySelector('[data-testid="record-birth-sheet"].open')).toBeTruthy();
    expect(document.querySelector('[data-testid="record-birth-sheet"]').textContent).toContain('Does this newborn have a dam?');
  });
});

describe('4 Settings toggles', () => {
  function openSettings() {
    const mount = document.createElement('div');
    document.body.append(mount);
    renderSettingsScreen(mount);
    return mount;
  }

  it('lists both modules and keeps the off-marker when another tile is toggled', () => {
    prefs(null);
    openSettings();
    const card = document.querySelector('[data-testid="settings-field-modules"]');
    expect(card.textContent).toContain('Assign newborn to dam');
    expect(card.textContent).toContain('Record a birth');
    expect(document.querySelector('[data-testid="settings-field-module-assignnewborn"]').textContent).toContain('On');
    expect(document.querySelector('[data-testid="settings-field-module-recordbirth"]').textContent).toBe('Off');

    click('settings-field-module-recordbirth');
    expect(getById('userPreferences', PREF).fieldModeQuickActions)
      .toEqual([...FIELD_MODULES_DEFAULT, 'recordbirth']);

    click('settings-field-module-assignnewborn');
    expect(getById('userPreferences', PREF).fieldModeQuickActions)
      .toEqual(['feed', 'harvest', 'surveybulk', 'animals', 'recordbirth', ASSIGN_NEWBORN_OFF]);
    expect(document.querySelector('[data-testid="settings-field-module-assignnewborn"]').textContent).toBe('Off');

    click('settings-field-module-heat');
    expect(getById('userPreferences', PREF).fieldModeQuickActions)
      .toEqual(['feed', 'harvest', 'surveybulk', 'animals', 'recordbirth', ASSIGN_NEWBORN_OFF, 'heat']);
    expect(resolveFieldModuleKeys(getById('userPreferences', PREF).fieldModeQuickActions, false))
      .not.toContain('assignnewborn');
  });

  it('turns an implicit assign newborn off with the marker and keeps an unknown key', () => {
    prefs(['feed', 'legacy-key']);
    openSettings();
    expect(document.querySelector('[data-testid="settings-field-module-assignnewborn"]').textContent).toContain('On');
    click('settings-field-module-assignnewborn');
    expect(getById('userPreferences', PREF).fieldModeQuickActions)
      .toEqual(['feed', 'legacy-key', ASSIGN_NEWBORN_OFF]);
    click('settings-field-module-heat');
    expect(getById('userPreferences', PREF).fieldModeQuickActions)
      .toEqual(['feed', 'legacy-key', ASSIGN_NEWBORN_OFF, 'heat']);
    click('settings-field-module-assignnewborn');
    expect(getById('userPreferences', PREF).fieldModeQuickActions)
      .toEqual(['feed', 'legacy-key', 'heat', 'assignnewborn']);
  });
});

describe('5 dam known', () => {
  const DAM_BRED = '00000000-0000-4000-8000-0000000356a1';
  const DAM_OPEN = '00000000-0000-4000-8000-0000000356a2';
  const DAM_EWE = '00000000-0000-4000-8000-0000000356a3';
  const DAM_NONE = '00000000-0000-4000-8000-0000000356a4';

  beforeEach(() => {
    putClass({ id: COW, name: 'Cows', species: 'beef_cattle', role: 'cow' });
    putClass({ id: EWE, name: 'Ewes', species: 'sheep', role: 'ewe' });
    putClass({ id: CALF, name: 'Calves', species: 'beef_cattle', role: 'calf' });
    put('groups', GroupEntity, { id: GROUP, operationId: OP, name: 'North' }, 'groups');
    putAnimal({ id: DAM_BRED, tagNum: '10', classId: COW, confirmedBred: true });
    putAnimal({ id: DAM_OPEN, tagNum: '2', name: 'Bessie', eid: 'SECRET999', classId: COW });
    putAnimal({ id: DAM_EWE, tagNum: 'E1', classId: EWE });
    putAnimal({ id: DAM_NONE, tagNum: 'NC', classId: null });
    put('animalGroupMemberships', MembershipEntity, {
      operationId: OP, animalId: DAM_BRED, groupId: GROUP, dateJoined: '2026-01-01', reason: 'initial',
    }, 'animal_group_memberships');
    putAnimal({ tagNum: 'BULL', sex: 'male', classId: COW });
    putAnimal({ tagNum: 'LOT', classId: COW, isBulk: true, bulkHeadCount: 4 });
    putAnimal({ tagNum: 'BABY', classId: CALF });
    putAnimal({ tagNum: 'GONE', classId: COW, cullDate: '2026-01-01' });
    putAnimal({ tagNum: 'OFF', classId: COW, active: false });
    putAnimal({ tagNum: 'OTHER', classId: COW, operationId: '00000000-0000-4000-8000-0000000356aa' });
  });

  function openDamList() {
    openRecordBirthSheet({ operationId: OP, farmId: FARM });
    click('record-birth-has-dam');
  }

  it('lists eligible females, sorts confirmed bred first, and opens Record Calving', () => {
    openDamList();
    expect(document.querySelector('[data-testid="record-birth-dam-sheet"].open')).toBeTruthy();
    expect(document.querySelector('[data-testid="record-birth-sheet"].open')).toBeFalsy();
    const ids = [...document.querySelectorAll('[data-testid^="record-birth-dam-option-"]')]
      .map(node => node.getAttribute('data-testid'));
    expect(ids).toEqual([
      `record-birth-dam-option-${DAM_BRED}`,
      `record-birth-dam-option-${DAM_OPEN}`,
      `record-birth-dam-option-${DAM_EWE}`,
      `record-birth-dam-option-${DAM_NONE}`,
    ]);
    const bred = document.querySelector(`[data-testid="record-birth-dam-option-${DAM_BRED}"]`);
    expect(bred.textContent).toContain('10');
    expect(bred.textContent).toContain('Cows');
    expect(bred.textContent).toContain('North');
    expect(bred.textContent).toContain('Confirmed bred');
    expect(document.body.textContent).not.toContain('BULL');
    expect(document.body.textContent).not.toContain('LOT');
    expect(document.body.textContent).not.toContain('BABY');
    expect(document.body.textContent).not.toContain('GONE');
    expect(document.body.textContent).not.toContain('OTHER');

    expect(document.querySelector('[data-testid="record-birth-dam-species-all"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="record-birth-dam-species-beef_cattle"]').textContent).toBe('Beef Cattle');
    expect(document.querySelector('[data-testid="record-birth-dam-species-sheep"]').textContent).toBe('Sheep');
    expect(document.querySelector('[data-testid="record-birth-dam-species-goat"]')).toBeNull();
    expect(document.querySelector('[data-testid="record-birth-dam-species-dairy_cattle"]')).toBeNull();

    click('record-birth-dam-species-sheep');
    expect([...document.querySelectorAll('[data-testid^="record-birth-dam-option-"]')].map(node => node.getAttribute('data-testid')))
      .toEqual([`record-birth-dam-option-${DAM_EWE}`]);
    click('record-birth-dam-species-beef_cattle');
    expect(document.querySelector(`[data-testid="record-birth-dam-option-${DAM_NONE}"]`)).toBeNull();
    expect(document.querySelector(`[data-testid="record-birth-dam-option-${DAM_BRED}"]`)).toBeTruthy();

    click('record-birth-dam-species-all');
    const search = document.querySelector('[data-testid="record-birth-dam-search"]');
    search.value = 'SECRET999';
    search.dispatchEvent(new Event('input'));
    expect(document.querySelectorAll('[data-testid^="record-birth-dam-option-"]')).toHaveLength(0);
    search.value = 'bessie';
    search.dispatchEvent(new Event('input'));
    expect([...document.querySelectorAll('[data-testid^="record-birth-dam-option-"]')].map(node => node.getAttribute('data-testid')))
      .toEqual([`record-birth-dam-option-${DAM_OPEN}`]);

    search.value = '';
    search.dispatchEvent(new Event('input'));
    click('record-birth-dam-back');
    expect(document.querySelector('[data-testid="record-birth-sheet"].open')).toBeTruthy();
    expect(document.querySelector('[data-testid="record-birth-dam-sheet"].open')).toBeFalsy();

    click('record-birth-has-dam');
    click(`record-birth-dam-option-${DAM_BRED}`);
    expect(document.querySelector('[data-testid="calving-sheet-date"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="record-birth-dam-sheet"].open')).toBeFalsy();
    expect(document.body.textContent).toContain('10');
  });

  it('says when no adult female is on file', () => {
    _reset();
    setSyncAdapter({
      push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
      delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
    });
    put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem: 'metric' }, 'operations');
    put('farms', FarmEntity, { id: FARM, operationId: OP, name: 'North Farm' }, 'farms');
    putClass({ id: COW, name: 'Cows', role: 'cow' });
    putAnimal({ tagNum: 'BULL', sex: 'male', classId: COW });
    openDamList();
    const empty = document.querySelector('[data-testid="record-birth-dam-empty"]');
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toBe("No adult females are on file. Choose 'No, dam unknown' to record the newborn now.");
    expect(document.querySelector('[data-testid="record-birth-dam-species-beef_cattle"]')).toBeNull();
  });
});

describe('6–8 newborn with no dam', () => {
  beforeEach(() => {
    putClass({ id: CALF_OLD, name: 'Senior calves', species: 'beef_cattle', role: 'calf', createdAt: '2020-01-01T00:00:00.000Z' });
    putClass({ id: CALF, name: 'Junior calves', species: 'beef_cattle', role: 'calf', createdAt: '2024-01-01T00:00:00.000Z' });
    putClass({ id: YOUNG, name: 'Young stock', species: 'beef_cattle', role: 'young', createdAt: '2010-01-01T00:00:00.000Z' });
    put('groups', GroupEntity, { id: GROUP, operationId: OP, name: 'North' }, 'groups');
  });

  function openUnassigned() {
    openRecordBirthSheet({ operationId: OP, farmId: FARM });
    click('record-birth-no-dam');
  }

  it('defaults one species to the oldest non-legacy class and saves an unassigned newborn', () => {
    const split = vi.spyOn(Store, 'maybeSplitForGroup');
    openUnassigned();
    expect(document.querySelector('[data-testid="record-birth-unassigned-hint"]').textContent)
      .toBe('Saved with no dam. Use Assign newborn to dam later to attach it.');
    expect(document.querySelector('[data-testid="record-birth-date"]').value).toBe(getLocalTodayStr());
    const classSelect = document.querySelector('[data-testid="record-birth-class"]');
    expect(classSelect.value).toBe(CALF_OLD);
    expect(classSelect.selectedOptions[0].textContent).toBe('Senior calves');
    expect([...classSelect.options].some(option => option.textContent === 'Young stock')).toBe(true);
    expect(document.querySelector('[data-testid="record-birth-sex-female"]').className).toContain('btn-green');
    expect(document.querySelector('[data-testid="record-birth-group"]').selectedOptions[0].textContent).toBe('No group');

    document.querySelector('[data-testid="record-birth-date"]').value = '2020-01-15';
    document.querySelector('[data-testid="record-birth-tag"]').value = 'T1';
    click('record-birth-sex-male');
    document.querySelector('[data-testid="record-birth-weight"]').value = '32';
    document.querySelector('[data-testid="record-birth-group"]').value = GROUP;
    document.querySelector('[data-testid="record-birth-notes"]').value = 'Found in the lane';
    click('record-birth-save');

    const saved = getAll('animals').find(animal => animal.tagNum === 'T1');
    expect(saved).toMatchObject({
      operationId: OP, sex: 'male', classId: CALF_OLD, birthDate: '2020-01-15', damId: null, notes: 'Found in the lane',
    });
    expect(getAll('animalWeightRecords')).toEqual([
      expect.objectContaining({ animalId: saved.id, weightKg: 32, source: 'manual' }),
    ]);
    expect(getAll('animalWeightRecords')[0].recordedAt.startsWith('2020-01-15')).toBe(true);
    expect(getAll('animalGroupMemberships')).toEqual([
      expect.objectContaining({ animalId: saved.id, groupId: GROUP, dateJoined: '2020-01-15', reason: 'initial' }),
    ]);
    expect(getAll('animalCalvingRecords')).toHaveLength(0);
    const ctx = { operationId: OP, classes: getAll('animalClasses'), calvingRecords: getAll('animalCalvingRecords') };
    expect(isUnassignedNewborn(saved, ctx)).toBe(true);
    expect(listUnassignedBabies({ ...ctx, animals: getAll('animals') }).map(animal => animal.id)).toContain(saved.id);
    expect(split).toHaveBeenCalledWith(GROUP, getLocalTodayStr());
    expect(document.querySelector('[data-testid="record-birth-toast"]').textContent)
      .toBe('Calf saved with no dam. Use Assign newborn to dam to attach it later.');
    expect(document.querySelector('[data-testid="record-birth-saved-message"]').textContent)
      .toBe('Calf saved with no dam. Use Assign newborn to dam to attach it later.');

    click('record-birth-add-another');
    expect(document.querySelector('[data-testid="record-birth-tag"]').value).toBe('');
    expect(document.querySelector('[data-testid="record-birth-weight"]').value).toBe('');
    expect(document.querySelector('[data-testid="record-birth-notes"]').value).toBe('');
    expect(document.querySelector('[data-testid="record-birth-sex-female"]').className).toContain('btn-green');
    expect(document.querySelector('[data-testid="record-birth-date"]').value).toBe('2020-01-15');
    expect(document.querySelector('[data-testid="record-birth-class"]').value).toBe(CALF_OLD);
    expect(document.querySelector('[data-testid="record-birth-group"]').value).toBe(GROUP);
    expect(document.querySelector('[data-testid="record-birth-saved"]').hidden).toBe(true);
    click('record-birth-save');
    const second = getAll('animals').filter(animal => animal.birthDate === '2020-01-15' && animal.tagNum == null);
    expect(second).toHaveLength(1);
    expect(second[0].sex).toBe('female');
    expect(getAll('animalWeightRecords')).toHaveLength(1);
    expect(getAll('animalCalvingRecords')).toHaveLength(0);
    expect(isUnassignedNewborn(second[0], ctx)).toBe(true);

    click('record-birth-done');
    expect(document.querySelector('[data-testid="record-birth-unassigned-sheet"].open')).toBeFalsy();
  });

  it('allows a missing weight and converts an imperial weight to kilograms', () => {
    update('operations', OP, { unitSystem: 'imperial' },
      OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    openUnassigned();
    document.querySelector('[data-testid="record-birth-weight"]').value = '80';
    document.querySelector('[data-testid="record-birth-tag"]').value = 'LB';
    click('record-birth-save');
    expect(getAll('animalWeightRecords')[0].weightKg).toBeCloseTo(convert(80, 'weight', 'toMetric'), 5);
    expect(getAll('animals').find(animal => animal.tagNum === 'LB').damId).toBeNull();
  });

  it('uses Lamb, Kid and Newborn in the saved sentence, and leaves a mixed species blank', () => {
    document.body.innerHTML = '';
    _reset();
    setSyncAdapter({
      push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
      delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
    });
    put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem: 'metric' }, 'operations');
    put('farms', FarmEntity, { id: FARM, operationId: OP, name: 'North Farm' }, 'farms');
    putClass({ id: LAMB, name: 'Lambs', species: 'sheep', role: 'lamb' });
    putClass({ id: CALF, name: 'Calves', species: 'beef_cattle', role: 'calf' });
    putClass({ id: DAIRY_CALF, name: 'Dairy calves', species: 'dairy_cattle', role: 'calf' });
    putClass({ id: KID, name: 'Kids', species: 'goat', role: 'kid' });
    openUnassigned();
    const classSelect = document.querySelector('[data-testid="record-birth-class"]');
    expect(classSelect.value).toBe('');
    expect([...classSelect.options].map(option => option.textContent)).toEqual([
      'Pick the class',
      'Calves (Beef Cattle)',
      'Dairy calves (Dairy Cattle)',
      'Lambs (Sheep)',
      'Kids (Goat)',
    ]);
    classSelect.value = LAMB;
    document.querySelector('[data-testid="record-birth-tag"]').value = 'LAM';
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-toast"]').textContent)
      .toContain('Lamb saved with no dam.');

    document.body.innerHTML = '';
    _reset();
    setSyncAdapter({
      push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
      delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
    });
    put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem: 'metric' }, 'operations');
    put('farms', FarmEntity, { id: FARM, operationId: OP, name: 'North Farm' }, 'farms');
    putClass({ id: YOUNG, name: 'Young goats', species: 'other', role: 'young' });
    openUnassigned();
    expect(document.querySelector('[data-testid="record-birth-class"]').value).toBe('');
    document.querySelector('[data-testid="record-birth-class"]').value = YOUNG;
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-toast"]').textContent)
      .toBe('Newborn saved with no dam. Use Assign newborn to dam to attach it later.');
    expect(document.querySelector('[data-testid="record-birth-toast"]').textContent).not.toContain('Offspring');
  });

  it('refuses a blank date, a future date, a blank or archived class, a bad weight and an archived group', () => {
    openUnassigned();
    const date = document.querySelector('[data-testid="record-birth-date"]');
    const animalsBefore = getAll('animals').length;
    date.value = '';
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-error"]').textContent).toBe('Enter the birth date.');
    expect(getAll('animals')).toHaveLength(animalsBefore);

    date.value = nextDay(getLocalTodayStr());
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-error"]').textContent).toBe("The birth date can't be in the future.");

    date.value = '2020-01-15';
    document.querySelector('[data-testid="record-birth-class"]').value = '';
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-error"]').textContent).toBe("Pick the newborn's class.");

    document.querySelector('[data-testid="record-birth-class"]').value = CALF_OLD;
    update('animalClasses', CALF_OLD, { archived: true },
      ClassEntity.validate, ClassEntity.toSupabaseShape, 'animal_classes');
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-error"]').textContent).toBe("Pick the newborn's class.");
    update('animalClasses', CALF_OLD, { archived: false },
      ClassEntity.validate, ClassEntity.toSupabaseShape, 'animal_classes');

    const weight = document.querySelector('[data-testid="record-birth-weight"]');
    weight.type = 'text';
    weight.value = 'abc';
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-error"]').textContent).toBe('Enter a finite number.');
    weight.type = 'number';
    weight.value = '0';
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-error"]').textContent).toBe('Enter a finite number.');
    weight.value = '-1';
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-error"]').textContent).toBe('Enter a finite number.');
    weight.value = '';
    document.querySelector('[data-testid="record-birth-group"]').value = GROUP;
    update('groups', GROUP, { archivedAt: '2026-01-01T00:00:00.000Z' },
      GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-error"]').textContent).toBe('Pick a group that is still on the farm.');
    expect(getAll('animals')).toHaveLength(animalsBefore);
    expect(getAll('animalWeightRecords')).toHaveLength(0);
    expect(getAll('animalGroupMemberships')).toHaveLength(0);
    expect(getAll('animalCalvingRecords')).toHaveLength(0);

    update('groups', GROUP, { archivedAt: null },
      GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
    document.querySelector('[data-testid="record-birth-group"]').value = '';
    click('record-birth-save');
    expect(getAll('animals')).toHaveLength(animalsBefore + 1);
    expect(getAll('animalWeightRecords')).toHaveLength(0);
    expect(getAll('animalGroupMemberships')).toHaveLength(0);
  });

  it('rolls back a failed write and leaves the entered values', () => {
    openUnassigned();
    document.querySelector('[data-testid="record-birth-tag"]').value = 'T9';
    document.querySelector('[data-testid="record-birth-weight"]').value = '40';
    document.querySelector('[data-testid="record-birth-group"]').value = GROUP;
    document.querySelector('[data-testid="record-birth-notes"]').value = 'keep me';
    const animalsBefore = getAll('animals').length;
    faults.addType = 'animalWeightRecords';
    click('record-birth-save');
    expect(document.querySelector('[data-testid="record-birth-error"]').textContent).toBe('Could not save the birth.');
    expect(document.querySelector('[data-testid="record-birth-unassigned-sheet"].open')).toBeTruthy();
    expect(document.querySelector('[data-testid="record-birth-tag"]').value).toBe('T9');
    expect(document.querySelector('[data-testid="record-birth-weight"]').value).toBe('40');
    expect(document.querySelector('[data-testid="record-birth-notes"]').value).toBe('keep me');
    expect(getAll('animals')).toHaveLength(animalsBefore);
    expect(getAll('animalWeightRecords')).toHaveLength(0);
    expect(getAll('animalGroupMemberships')).toHaveLength(0);
    faults.addType = null;
    click('record-birth-save');
    expect(getAll('animals').some(animal => animal.tagNum === 'T9')).toBe(true);
  });

  it('returns to the question from Back', () => {
    openUnassigned();
    click('record-birth-unassigned-back');
    expect(document.querySelector('[data-testid="record-birth-sheet"].open')).toBeTruthy();
    expect(document.querySelector('[data-testid="record-birth-unassigned-sheet"].open')).toBeFalsy();
  });
});

describe('9 Animals screen', () => {
  beforeEach(() => {
    putClass({ id: CALF, name: 'Calves', species: 'beef_cattle', role: 'calf' });
    putClass({ id: COW, name: 'Cows', species: 'beef_cattle', role: 'cow' });
    putAnimal({ id: '00000000-0000-4000-8000-0000000356b1', tagNum: 'C1', classId: CALF, birthDate: '2026-03-01' });
    putAnimal({ id: '00000000-0000-4000-8000-0000000356b2', tagNum: 'D1', classId: COW });
    putAnimal({ id: '00000000-0000-4000-8000-0000000356b3', tagNum: 'X', classId: COW, active: false });
  });

  function mountAnimals() {
    const mount = document.createElement('div');
    document.body.append(mount);
    renderAnimalsScreen(mount);
    return mount;
  }

  it('shows both actions beside Add animal, including on Culls, and keeps the per-animal actions', () => {
    const mount = mountAnimals();
    const assign = mount.querySelector('[data-testid="animals-assign-newborn"]');
    const birth = mount.querySelector('[data-testid="animals-record-birth"]');
    expect(assign.textContent).toBe('Assign newborn to dam');
    expect(birth.textContent).toBe('Record a birth');
    expect(assign.className).toContain('btn-outline');
    expect(assign.className).toContain('btn-xs');
    expect(birth.className).toContain('btn-outline');
    expect(assign.style.whiteSpace).toBe('nowrap');
    expect(birth.style.whiteSpace).toBe('nowrap');
    const bar = mount.querySelector('[data-testid="animals-actions-bar"]');
    expect(assign.closest('[data-testid="animals-actions-bar"]')).toBe(bar);
    expect(birth.closest('[data-testid="animals-actions-bar"]')).toBe(bar);
    const labels = [...bar.querySelectorAll('button')].map(button => button.textContent);
    expect(labels.slice(0, 3)).toEqual(['+ Add animal', 'Record a birth', 'Assign newborn to dam']);

    assign.click();
    expect(document.querySelector('[data-testid="assign-baby-sheet"].open')).toBeTruthy();
    birth.click();
    expect(document.querySelector('[data-testid="record-birth-sheet"].open')).toBeTruthy();

    click('animals-chip-culls');
    expect(document.querySelector('[data-testid="animals-assign-newborn"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="animals-record-birth"]')).toBeTruthy();

    openAnimalSheet(getById('animals', '00000000-0000-4000-8000-0000000356b1'), OP, FARM);
    expect(document.querySelector('[data-testid="animal-assign-dam"]').textContent).toBe('Assign to dam');
    expect([...document.querySelectorAll('button')].some(button => button.textContent === '+ Record calving')).toBe(true);

    openAnimalSheet(getById('animals', '00000000-0000-4000-8000-0000000356b2'), OP, FARM);
    expect(document.querySelector('[data-testid="animal-assign-dam"]')).toBeNull();
    expect([...document.querySelectorAll('button')].some(button => button.textContent === '+ Record calving')).toBe(true);
  });
});
