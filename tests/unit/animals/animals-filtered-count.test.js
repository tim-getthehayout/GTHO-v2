/**
 * @file Animals list filtered count. Brief session_briefs/ANIMALS_FILTERED_COUNT_INDICATOR_2026-12-26.md §4.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { _reset, add, setSyncAdapter } from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import { renderAnimalsScreen } from '../../../src/features/animals/index.js';
import { animalHeadCount } from '../../../src/calcs/window-helpers.js';
import { getLocalTodayStr } from '../../../src/utils/date-utils.js';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as FarmSettingEntity from '../../../src/entities/farm-setting.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as AnimalClassEntity from '../../../src/entities/animal-class.js';
import * as AnimalEntity from '../../../src/entities/animal.js';
import * as MembershipEntity from '../../../src/entities/animal-group-membership.js';
import * as WeightEntity from '../../../src/entities/animal-weight-record.js';

const OP = '00000000-0000-4000-8000-00000000fc01';
const FARM = '00000000-0000-4000-8000-00000000fc02';
const GA = '00000000-0000-4000-8000-00000000fc11';
const GB = '00000000-0000-4000-8000-00000000fc12';
const CLASS_COW = '00000000-0000-4000-8000-00000000fc21';
const CLASS_EWE = '00000000-0000-4000-8000-00000000fc22';
const CLASS_BULL = '00000000-0000-4000-8000-00000000fc23';
const COW_OPEN = '00000000-0000-4000-8000-00000000fc31';
const COW_BRED = '00000000-0000-4000-8000-00000000fc32';
const EWE_OPEN = '00000000-0000-4000-8000-00000000fc33';
const BULL = '00000000-0000-4000-8000-00000000fc34';
const OTHER = '00000000-0000-4000-8000-00000000fc35';
const CULL_COW = '00000000-0000-4000-8000-00000000fc36';
const CULL_EWE = '00000000-0000-4000-8000-00000000fc37';
const ARCH = '00000000-0000-4000-8000-00000000fc38';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function seedFarm() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
}

function seedAnimal(id, overrides = {}) {
  add('animals', AnimalEntity.create({
    id, operationId: OP, sex: 'female', tagNum: id.slice(-4), ...overrides,
  }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
}

function seedMembership(animalId, groupId) {
  add('animalGroupMemberships', MembershipEntity.create({
    operationId: OP, animalId, groupId, dateJoined: '2026-01-01', reason: 'initial',
  }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
}

function seedWeight(animalId) {
  add('animalWeightRecords', WeightEntity.create({
    operationId: OP, animalId, weightKg: 500, recordedAt: `${getLocalTodayStr()}T12:00:00`, source: 'manual',
  }), WeightEntity.validate, WeightEntity.toSupabaseShape, 'animal_weight_records');
}

function seedHerd() {
  seedFarm();
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  add('groups', GroupEntity.create({ id: GA, operationId: OP, farmId: FARM, name: 'Herd A' }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  add('groups', GroupEntity.create({ id: GB, operationId: OP, farmId: FARM, name: 'Herd B' }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  for (const [id, name, species, role] of [
    [CLASS_COW, 'Cows', 'beef_cattle', 'cow'],
    [CLASS_EWE, 'Ewes', 'sheep', 'ewe'],
    [CLASS_BULL, 'Bulls', 'beef_cattle', 'bull'],
  ]) {
    add('animalClasses', AnimalClassEntity.create({ id, operationId: OP, name, species, role }),
      AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  }
  seedAnimal(COW_OPEN, { classId: CLASS_COW, confirmedBred: false, tagNum: 'C001' });
  seedAnimal(COW_BRED, { classId: CLASS_COW, confirmedBred: true, tagNum: 'C002' });
  seedAnimal(EWE_OPEN, { classId: CLASS_EWE, confirmedBred: false, tagNum: 'E001' });
  seedAnimal(BULL, { classId: CLASS_BULL, sex: 'male', confirmedBred: false, tagNum: 'B001' });
  seedAnimal(OTHER, { classId: CLASS_COW, confirmedBred: false, tagNum: 'C300' });
  seedAnimal(CULL_COW, { classId: CLASS_COW, active: false, tagNum: 'X001' });
  seedAnimal(CULL_EWE, { classId: CLASS_EWE, active: false, tagNum: 'X002' });
  seedAnimal(ARCH, { classId: CLASS_COW, tagNum: 'Z001', archivedAt: '2026-12-01T00:00:00.000Z' });
  for (const [animalId, groupId] of [
    [COW_OPEN, GA], [COW_BRED, GA], [EWE_OPEN, GA], [BULL, GA], [OTHER, GB],
  ]) {
    seedMembership(animalId, groupId);
  }
  seedWeight(COW_BRED);
  seedWeight(BULL);
}

function countEl(container) {
  return container.querySelector('[data-testid="animals-filtered-count"]');
}

function rowCount(container) {
  return container.querySelectorAll('[data-testid^="animal-row-"]').length;
}

function row(container, id) {
  return container.querySelector(`[data-testid="animal-row-${id}"]`);
}

function typeSearch(container, value) {
  const input = container.querySelector('[data-testid="animals-search-input"]');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input;
}

/** Filter state is module-level. Start each screen from All, no search, archived hidden. */
function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderAnimalsScreen(container);
  const archived = container.querySelector('[data-testid="animals-show-archived"]');
  if (archived?.checked) archived.click();
  container.querySelector('[data-testid="animals-filter-reset"]')?.click();
  const input = container.querySelector('[data-testid="animals-search-input"]');
  if (input && input.value !== '') {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const all = container.querySelector('[data-testid="animals-filter-all"]');
  if (all && !all.classList.contains('active')) all.click();
  const speciesAll = container.querySelector('[data-testid="animals-chip-species-all"]');
  if (speciesAll && !speciesAll.classList.contains('active')) speciesAll.click();
  return container;
}

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  setLocale('en', enLocale);
  setSyncAdapter({
    push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
    delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
  });
});

afterEach(() => {
  document.body.innerHTML = '';
  setSyncAdapter(null);
});

describe('Animals list filtered count', () => {
  it('1. no filter, individuals only: fixture count is the first child of the list', () => {
    seedFarm();
    for (let i = 1; i <= 161; i += 1) {
      seedAnimal(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, { tagNum: `T${i}` });
    }
    const container = mount();
    const list = container.querySelector('[data-testid="animals-list"]');
    expect(countEl(container).textContent).toBe('161 animals');
    expect(rowCount(container)).toBe(161);
    expect(list.firstElementChild).toBe(countEl(container));
    const archived = list.querySelector('[data-testid="animals-show-archived"]');
    expect(archived).toBeTruthy();
    expect(countEl(container).compareDocumentPosition(archived) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('2. total 1 reads "1 animal" and an empty farm reads "0 animals"', () => {
    seedFarm();
    seedAnimal('00000000-0000-4000-8000-000000000001', { tagNum: 'ONLY' });
    let container = mount();
    expect(countEl(container).textContent).toBe('1 animal');
    expect(rowCount(container)).toBe(1);

    document.body.innerHTML = '';
    _reset();
    setSyncAdapter({
      push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
      delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
    });
    seedFarm();
    container = mount();
    expect(countEl(container).textContent).toBe('0 animals');
    expect(rowCount(container)).toBe(0);
  });

  it('3. a selected group tile counts the rendered rows against the whole view', () => {
    seedHerd();
    const container = mount();
    container.querySelector(`[data-testid="group-tile-${GA}"]`).click();
    expect(countEl(container).textContent).toBe('Showing 4 of 5 animals');
    expect(rowCount(container)).toBe(4);
    expect(row(container, COW_OPEN)).toBeTruthy();
    expect(row(container, OTHER)).toBeNull();
  });

  it('4. species, class, status and missing weight each narrow to the rendered rows', () => {
    seedHerd();
    const container = mount();

    container.querySelector('[data-testid="animals-chip-species-beef_cattle"]').click();
    expect(countEl(container).textContent).toBe('Showing 4 of 5 animals');
    expect(rowCount(container)).toBe(4);
    expect(row(container, EWE_OPEN)).toBeNull();

    container.querySelector('[data-testid="animals-filter-reset"]').click();
    container.querySelector(`[data-testid="animals-chip-class-${CLASS_COW}"]`).click();
    expect(countEl(container).textContent).toBe('Showing 3 of 5 animals');
    expect(rowCount(container)).toBe(3);
    expect(row(container, COW_OPEN)).toBeTruthy();
    expect(row(container, COW_BRED)).toBeTruthy();
    expect(row(container, OTHER)).toBeTruthy();

    container.querySelector('[data-testid="animals-filter-reset"]').click();
    container.querySelector('[data-testid="animals-chip-status-open"]').click();
    expect(countEl(container).textContent).toBe('Showing 3 of 5 animals');
    expect(rowCount(container)).toBe(3);
    expect(row(container, COW_BRED)).toBeNull();
    expect(row(container, BULL)).toBeNull();

    container.querySelector('[data-testid="animals-filter-reset"]').click();
    container.querySelector('[data-testid="animals-chip-status-confirmed-bred"]').click();
    expect(countEl(container).textContent).toBe('Showing 1 of 5 animals');
    expect(rowCount(container)).toBe(1);
    expect(row(container, COW_BRED)).toBeTruthy();

    container.querySelector('[data-testid="animals-filter-reset"]').click();
    container.querySelector('[data-testid="animals-chip-status-pregnancy-check"]').click();
    expect(countEl(container).textContent).toBe(`Showing ${rowCount(container)} of 5 animals`);
    expect(row(container, COW_OPEN)).toBeTruthy();
    expect(row(container, COW_BRED)).toBeNull();
    expect(row(container, BULL)).toBeNull();
    expect(row(container, OTHER)).toBeNull();
    expect(rowCount(container)).toBeGreaterThan(0);
    expect(rowCount(container)).toBeLessThan(5);

    container.querySelector('[data-testid="animals-filter-reset"]').click();
    container.querySelector('[data-testid="animals-chip-missing-weight"]').click();
    expect(countEl(container).textContent).toBe('Showing 3 of 5 animals');
    expect(rowCount(container)).toBe(3);
    expect(row(container, COW_OPEN)).toBeTruthy();
    expect(row(container, EWE_OPEN)).toBeTruthy();
    expect(row(container, OTHER)).toBeTruthy();
    expect(row(container, COW_BRED)).toBeNull();
    expect(row(container, BULL)).toBeNull();
  });

  it('5. typing search updates the count without rebuilding the screen; Clear search restores the total', () => {
    seedHerd();
    const container = mount();
    const chip = container.querySelector('[data-testid="animals-chip-species-all"]');
    chip.dataset.probe = 'stay';
    const before = countEl(container);
    const input = container.querySelector('[data-testid="animals-search-input"]');
    input.focus();
    input.value = 'C001';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    expect(countEl(container)).toBe(before);
    expect(countEl(container).textContent).toBe('Showing 1 of 5 animals');
    expect(rowCount(container)).toBe(1);
    expect(container.querySelector('[data-testid="animals-chip-species-all"]')).toBe(chip);
    expect(chip.dataset.probe).toBe('stay');
    expect(document.activeElement).toBe(input);

    let writes = 0;
    const proto = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
    Object.defineProperty(before, 'textContent', {
      configurable: true,
      get() { return proto.get.call(this); },
      set(value) { writes += 1; proto.set.call(this, value); },
    });
    input.value = 'C001';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(writes).toBe(0);
    expect(countEl(container).textContent).toBe('Showing 1 of 5 animals');
    delete before.textContent;

    container.querySelector('[data-testid="animals-filter-clear-search"]').click();
    expect(countEl(container).textContent).toBe('5 animals');
    expect(rowCount(container)).toBe(5);
    expect(container.querySelector('[data-testid="animals-search-input"]').value).toBe('');
  });

  it('6. group, species and search together count the final cascade', () => {
    seedHerd();
    const container = mount();
    container.querySelector(`[data-testid="group-tile-${GA}"]`).click();
    container.querySelector('[data-testid="animals-chip-species-beef_cattle"]').click();
    typeSearch(container, 'C00');
    expect(countEl(container).textContent).toBe('Showing 2 of 5 animals');
    expect(rowCount(container)).toBe(2);
    expect(row(container, COW_OPEN)).toBeTruthy();
    expect(row(container, COW_BRED)).toBeTruthy();
    expect(row(container, BULL)).toBeNull();
    expect(row(container, EWE_OPEN)).toBeNull();
  });

  it('7. zero matches says Showing 0 of the total, and the empty message stays', () => {
    seedHerd();
    const container = mount();
    typeSearch(container, 'zzzz-no-such');
    expect(countEl(container).textContent).toBe('Showing 0 of 5 animals');
    expect(rowCount(container)).toBe(0);
    const empty = [...container.querySelectorAll('.empty')].find(el => el.textContent === 'No animals match this filter');
    expect(empty).toBeTruthy();
    expect(container.querySelector('[data-testid="animals-list"]').firstElementChild).toBe(countEl(container));
  });

  it('8. Culls alone is the plain culled total; Culls plus species is filtered against that pool', () => {
    seedHerd();
    const container = mount();
    container.querySelector('[data-testid="animals-chip-culls"]').click();
    expect(countEl(container).textContent).toBe('2 animals');
    expect(rowCount(container)).toBe(2);
    expect(row(container, CULL_COW)).toBeTruthy();
    expect(row(container, CULL_EWE)).toBeTruthy();
    expect(row(container, COW_OPEN)).toBeNull();

    container.querySelector('[data-testid="animals-chip-species-sheep"]').click();
    expect(countEl(container).textContent).toBe('Showing 1 of 2 animals');
    expect(rowCount(container)).toBe(1);
    expect(row(container, CULL_EWE)).toBeTruthy();
    expect(row(container, CULL_COW)).toBeNull();
  });

  it('9. Show archived animals widens the total and is not a narrowing filter', () => {
    seedHerd();
    const container = mount();
    expect(countEl(container).textContent).toBe('5 animals');
    expect(row(container, ARCH)).toBeNull();
    const box = container.querySelector('[data-testid="animals-show-archived"]');
    expect(box).toBeTruthy();
    box.click();
    expect(countEl(container).textContent).toBe('6 animals');
    expect(rowCount(container)).toBe(6);
    expect(row(container, ARCH)).toBeTruthy();
  });

  it('10. Reset restores the plain total, and leaves a typed search in the filtered form', () => {
    seedHerd();
    const container = mount();
    container.querySelector(`[data-testid="group-tile-${GA}"]`).click();
    expect(countEl(container).textContent).toBe('Showing 4 of 5 animals');
    container.querySelector('[data-testid="animals-filter-reset"]').click();
    expect(countEl(container).textContent).toBe('5 animals');
    expect(rowCount(container)).toBe(5);

    typeSearch(container, 'E001');
    expect(countEl(container).textContent).toBe('Showing 1 of 5 animals');
    container.querySelector('[data-testid="animals-filter-reset"]').click();
    expect(container.querySelector('[data-testid="animals-search-input"]').value).toBe('E001');
    expect(countEl(container).textContent).toBe('Showing 1 of 5 animals');
    expect(rowCount(container)).toBe(1);
    expect(row(container, EWE_OPEN)).toBeTruthy();
  });

  it('11. a composite lot uses head and records, including one record and zero matches', () => {
    seedFarm();
    seedAnimal('00000000-0000-4000-8000-00000000fd01', { tagNum: 'IND1', name: 'Ada' });
    seedAnimal('00000000-0000-4000-8000-00000000fd02', { tagNum: 'IND2', name: 'Bea' });
    seedAnimal('00000000-0000-4000-8000-00000000fd03', {
      isBulk: true, bulkHeadCount: 10, name: 'Lot', tagNum: 'L1',
    });
    const container = mount();
    expect(countEl(container).textContent).toBe('12 head (3 records)');
    expect(rowCount(container)).toBe(3);

    typeSearch(container, 'Lot');
    expect(countEl(container).textContent).toBe('Showing 10 head (1 record) of 12 head (3 records)');
    expect(rowCount(container)).toBe(1);

    typeSearch(container, 'zzzz-no-such');
    expect(countEl(container).textContent).toBe('Showing 0 head (0 records) of 12 head (3 records)');
    expect(rowCount(container)).toBe(0);
  });

  it('12. bulk wording stays when the filter leaves only individuals and a composite is still in the pool', () => {
    seedFarm();
    seedAnimal('00000000-0000-4000-8000-00000000fd01', { tagNum: 'IND1', name: 'Ada' });
    seedAnimal('00000000-0000-4000-8000-00000000fd02', { tagNum: 'IND2', name: 'Bea' });
    seedAnimal('00000000-0000-4000-8000-00000000fd03', {
      isBulk: true, bulkHeadCount: 10, name: 'Lot', tagNum: 'L1',
    });
    const container = mount();
    typeSearch(container, 'IND');
    expect(countEl(container).textContent).toBe('Showing 2 head (2 records) of 12 head (3 records)');
    expect(rowCount(container)).toBe(2);
  });

  it('13. a composite with missing or 0 bulkHeadCount adds 0 head', () => {
    expect(animalHeadCount({ isBulk: true })).toBe(0);
    expect(animalHeadCount({ isBulk: true, bulkHeadCount: 0 })).toBe(0);

    seedFarm();
    seedAnimal('00000000-0000-4000-8000-00000000fd11', { tagNum: 'SOLO', name: 'Solo' });
    seedAnimal('00000000-0000-4000-8000-00000000fd12', { isBulk: true, name: 'Empty lot', tagNum: 'E0' });
    const container = mount();
    expect(countEl(container).textContent).toBe('1 head (2 records)');

    typeSearch(container, 'Empty');
    expect(countEl(container).textContent).toBe('Showing 0 head (1 record) of 1 head (2 records)');
    expect(rowCount(container)).toBe(1);
  });

  it('14. the count is a polite status, plain text, and keeps its node when the words stay the same', () => {
    seedHerd();
    const container = mount();
    const el = countEl(container);
    expect(el.getAttribute('role')).toBe('status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.getAttribute('data-testid')).toBe('animals-filtered-count');
    expect(el.tagName).toBe('DIV');
    expect(el.querySelector('button')).toBeNull();
    expect(el.children.length).toBe(0);
    expect(el.style.fontSize).toBe('13px');
    expect(el.style.color).toBe('var(--text2)');
    expect(el.style.fontWeight).toBe('normal');
    expect(el.style.whiteSpace).toBe('normal');
    expect(el.style.maxWidth).toBe('100%');
    expect(el.style.margin).toBe('0px 0px 6px');

    const list = container.querySelector('[data-testid="animals-list"]');
    const sort = [...list.children].find(node => node.textContent.includes('Tag / ID'));
    sort.querySelector('span').click();
    expect(countEl(container)).toBe(el);
    expect(el.textContent).toBe('5 animals');
  });

  it('15. a weight recorded while Missing weight is on updates the count from the list refresh', async () => {
    seedHerd();
    await flush();
    const container = mount();
    await flush();
    container.querySelector('[data-testid="animals-chip-missing-weight"]').click();
    expect(countEl(container).textContent).toBe('Showing 3 of 5 animals');
    const chip = container.querySelector('[data-testid="animals-chip-species-all"]');
    chip.dataset.probe = 'stay';
    const before = countEl(container);
    const input = container.querySelector('[data-testid="animals-search-input"]');
    input.focus();

    seedWeight(COW_OPEN);
    await flush();

    expect(countEl(container)).toBe(before);
    expect(countEl(container).textContent).toBe('Showing 2 of 5 animals');
    expect(rowCount(container)).toBe(2);
    expect(row(container, COW_OPEN)).toBeNull();
    expect(row(container, EWE_OPEN)).toBeTruthy();
    expect(row(container, OTHER)).toBeTruthy();
    expect(container.querySelector('[data-testid="animals-chip-species-all"]')).toBe(chip);
    expect(chip.dataset.probe).toBe('stay');
    expect(document.activeElement).toBe(input);
    expect(container.querySelector('[data-testid="animals-chip-missing-weight"]').classList.contains('active')).toBe(true);
  });

  it('16. the #532 Showing line and its Clear button stay a separate line above the list', () => {
    seedHerd();
    const container = mount();
    container.querySelector(`[data-testid="group-tile-${GA}"]`).click();
    const line = container.querySelector('[data-testid="animals-showing-line"]');
    expect(line.getAttribute('role')).toBe('status');
    expect(line.querySelector('span').textContent).toBe('Showing: Herd A');
    expect(line.querySelector('[data-testid="animals-showing-clear"]').textContent).toBe('Clear');
    expect(line.parentElement.nextElementSibling).toBe(container.querySelector('[data-testid="animals-list"]'));
    expect(line.contains(countEl(container))).toBe(false);
    expect(container.querySelector('[data-testid="animals-list"]').firstElementChild).toBe(countEl(container));
    expect(countEl(container).textContent).toBe('Showing 4 of 5 animals');
  });
});
