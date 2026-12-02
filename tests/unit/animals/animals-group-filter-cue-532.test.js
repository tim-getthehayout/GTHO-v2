/**
 * @file #532 Animals group filter cue (Ck1 + Sl1): a real checkbox on every group, Culls and All tile,
 * and a "Showing" line with Clear. UI only.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { _reset, add, archiveGroup, setSyncAdapter } from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import { renderAnimalsScreen } from '../../../src/features/animals/index.js';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as AnimalClassEntity from '../../../src/entities/animal-class.js';
import * as AnimalEntity from '../../../src/entities/animal.js';
import * as MembershipEntity from '../../../src/entities/animal-group-membership.js';

const OP = '00000000-0000-0000-0000-000000053201';
const FARM = '00000000-0000-0000-0000-000000053202';
const GA = '00000000-0000-0000-0000-0000000532a1';
const GB = '00000000-0000-0000-0000-0000000532a2';
const CLASS_COW = '00000000-0000-0000-0000-0000000532c1';
const CLASS_EWE = '00000000-0000-0000-0000-0000000532c2';
const CLASS_RAM = '00000000-0000-0000-0000-0000000532c3';
const A_COW = '00000000-0000-0000-0000-0000000532b1';
const A_EWE = '00000000-0000-0000-0000-0000000532b2';
const A_CULLED_RAM = '00000000-0000-0000-0000-0000000532b3';

const NAME_B = '<b>Sheep & "Lot"</b>';

function seed() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('groups', GroupEntity.create({ id: GA, operationId: OP, farmId: FARM, name: 'Herd A' }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  add('groups', GroupEntity.create({ id: GB, operationId: OP, farmId: FARM, name: NAME_B }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  for (const [id, name, species, role] of [
    [CLASS_COW, 'Cows', 'beef_cattle', 'cow'], [CLASS_EWE, 'Ewes', 'sheep', 'ewe'], [CLASS_RAM, 'Rams', 'sheep', 'ram'],
  ]) {
    add('animalClasses', AnimalClassEntity.create({ id, operationId: OP, name, species, role }),
      AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  }
  const animal = (id, over) => add('animals', AnimalEntity.create({ id, operationId: OP, sex: 'female', tagNum: id.slice(-4), ...over }),
    AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
  animal(A_COW, { classId: CLASS_COW, tagNum: 'C001' });
  animal(A_EWE, { classId: CLASS_EWE, tagNum: 'E001' });
  animal(A_CULLED_RAM, { classId: CLASS_RAM, sex: 'male', active: false, tagNum: 'R001' });
  for (const [a, g] of [[A_COW, GA], [A_EWE, GB]]) {
    add('animalGroupMemberships', MembershipEntity.create({ operationId: OP, animalId: a, groupId: g, dateJoined: '2026-04-01', reason: 'initial' }),
      MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
  }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0)); // store subscribers run in a microtask
let container;
const q = (id) => container.querySelector(`[data-testid="${id}"]`);
const tile = (id) => q(`group-tile-${id}`);
const box = (id) => q(`group-tile-check-${id}`);
const allBox = () => q('animals-filter-all-check');
const cullsBox = () => q('animals-chip-culls-check');
const row = (id) => q(`animal-row-${id}`);
const showing = () => q('animals-showing-line');

function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  renderAnimalsScreen(container);
  // Filter state is module-level: start every test from All, no search, no child chips.
  q('animals-filter-all').click();
  q('animals-chip-species-all')?.click();
  const input = q('animals-search-input');
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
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
afterEach(() => vi.restoreAllMocks());

describe('#532 checkbox on every tile', () => {
  it('every live group, the Culls tile and the All tile has a real checkbox with the right state', () => {
    seed(); mount();
    for (const input of [box(GA), box(GB), cullsBox(), allBox()]) {
      expect(input, 'checkbox').toBeTruthy();
      expect(input.tagName).toBe('INPUT');
      expect(input.type).toBe('checkbox');
    }
    // The checkbox comes before the name, inside its own tile.
    expect(tile(GA).contains(box(GA))).toBe(true);
    expect(tile(GA).querySelector('.animals-tile-head').firstElementChild).toBe(box(GA));
    // Nothing filtered: All ticked, the rest not.
    expect(allBox().checked).toBe(true);
    expect([box(GA).checked, box(GB).checked, cullsBox().checked]).toEqual([false, false, false]);
  });

  it('checked state follows the filter: groups, Culls and All', () => {
    seed(); mount();
    tile(GA).click();
    expect([allBox().checked, box(GA).checked, box(GB).checked, cullsBox().checked]).toEqual([false, true, false, false]);
    tile(GB).click();
    expect([allBox().checked, box(GA).checked, box(GB).checked]).toEqual([false, true, true]);
    q('animals-chip-culls').click();
    expect([allBox().checked, box(GA).checked, box(GB).checked, cullsBox().checked]).toEqual([false, false, false, true]);
    q('animals-filter-all').click();
    expect([allBox().checked, box(GA).checked, box(GB).checked, cullsBox().checked]).toEqual([true, false, false, false]);
  });

  it('a click on the checkbox toggles exactly once (no double toggle from bubbling)', () => {
    seed(); mount();
    box(GA).click();
    expect(box(GA).checked).toBe(true);
    expect(tile(GA).classList.contains('active')).toBe(true);
    expect(row(A_COW)).toBeTruthy();
    expect(row(A_EWE)).toBeFalsy();
    box(GA).click();
    expect(box(GA).checked).toBe(false);
    expect(tile(GA).classList.contains('active')).toBe(false);
    expect(row(A_EWE)).toBeTruthy();
  });

  it('a click on the tile body toggles exactly once', () => {
    seed(); mount();
    tile(GB).click();
    expect(box(GB).checked).toBe(true);
    expect(row(A_EWE)).toBeTruthy();
    expect(row(A_COW)).toBeFalsy();
    tile(GB).click();
    expect(box(GB).checked).toBe(false);
  });

  it('the Culls checkbox toggles the Culls filter and turns every group off; a group turns Culls off', () => {
    seed(); mount();
    tile(GA).click();
    cullsBox().click();
    expect(cullsBox().checked).toBe(true);
    expect(box(GA).checked).toBe(false);
    expect(row(A_CULLED_RAM)).toBeTruthy();
    expect(row(A_COW)).toBeFalsy();
    box(GB).click();
    expect(cullsBox().checked).toBe(false);
    expect(box(GB).checked).toBe(true);
    cullsBox().click();
    cullsBox().click();
    expect(cullsBox().checked).toBe(false);
  });

  it('the All checkbox clears the filter and stays ticked when tapped again', () => {
    seed(); mount();
    tile(GA).click();
    allBox().click();
    expect(allBox().checked).toBe(true);
    expect(box(GA).checked).toBe(false);
    allBox().click();
    expect(allBox().checked).toBe(true);
    tile(GA).click();
    q('animals-filter-all').click();
    q('animals-filter-all').click();
    expect(allBox().checked).toBe(true);
  });

  it('Edit, Split, Weights and Cull buttons inside a tile do not toggle it', () => {
    seed(); mount();
    const buttons = tile(GA).querySelectorAll('button');
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) {
      b.click();
      expect(box(GA).checked).toBe(false);
      expect(allBox().checked).toBe(true);
    }
    document.body.innerHTML = ''; // the Edit click opened a sheet; drop it
  });

  it('accessible names come from i18n', () => {
    seed(); mount();
    expect(box(GA).getAttribute('aria-label')).toBe('Filter by Herd A');
    expect(box(GB).getAttribute('aria-label')).toBe(`Filter by ${NAME_B}`);
    expect(cullsBox().getAttribute('aria-label')).toBe('Filter by Culls');
    expect(allBox().getAttribute('aria-label')).toBe('Show all animals');
  });

  it('focus returns to the same checkbox after the re-render when the checkbox was used', () => {
    seed(); mount();
    box(GA).focus();
    box(GA).click();
    expect(document.activeElement).toBe(box(GA));
    expect(document.activeElement.checked).toBe(true);
    cullsBox().focus();
    cullsBox().click();
    expect(document.activeElement).toBe(cullsBox());
    allBox().focus();
    allBox().click();
    expect(document.activeElement).toBe(allBox());
  });

  it('a tile-body click does not steal focus', () => {
    seed(); mount();
    tile(GA).click();
    expect(document.activeElement).not.toBe(box(GA));
  });
});

describe('#532 Showing line with Clear', () => {
  it('is absent on All', () => {
    seed(); mount();
    expect(showing()).toBeNull();
    expect(q('animals-showing-clear')).toBeNull();
  });

  it('names one group, then two groups in tile order, then Culls', () => {
    seed(); mount();
    tile(GA).click();
    expect(showing().textContent).toContain('Showing: Herd A');
    expect(showing().getAttribute('role')).toBe('status');
    tile(GB).click();
    expect(showing().querySelector('span').textContent).toBe(`Showing: Herd A, ${NAME_B}`);
    q('animals-chip-culls').click();
    expect(showing().querySelector('span').textContent).toBe('Showing: Culls');
  });

  it('renders group names as text, never markup', () => {
    seed(); mount();
    tile(GB).click();
    expect(showing().querySelector('b')).toBeNull();
    expect(showing().querySelector('span').textContent).toBe(`Showing: ${NAME_B}`);
  });

  it('sits directly above the animals list, below the groups section', () => {
    seed(); mount();
    tile(GA).click();
    expect(showing().parentElement.nextElementSibling).toBe(q('animals-list'));
    expect(showing().parentElement.previousElementSibling.compareDocumentPosition(showing()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Clear returns to All: All ticks, the line goes away, groups and Culls empty', () => {
    seed(); mount();
    tile(GA).click();
    q('animals-showing-clear').click();
    expect(allBox().checked).toBe(true);
    expect(box(GA).checked).toBe(false);
    expect(showing()).toBeNull();
    expect(row(A_EWE)).toBeTruthy();
    q('animals-chip-culls').click();
    q('animals-showing-clear').click();
    expect(cullsBox().checked).toBe(false);
    expect(showing()).toBeNull();
  });

  it('Clear leaves search alone, keeps a still-valid species chip and prunes a class chip that no longer fits', () => {
    seed(); mount();
    q('animals-chip-culls').click();
    q('animals-chip-species-sheep').click();
    q(`animals-chip-class-${CLASS_RAM}`).click();
    expect(q(`animals-chip-class-${CLASS_RAM}`).classList.contains('active')).toBe(true);
    const input = q('animals-search-input');
    input.value = 'E00';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    q('animals-showing-clear').click();
    expect(showing()).toBeNull();
    expect(q('animals-chip-species-sheep').classList.contains('active')).toBe(true); // an active ewe keeps sheep valid
    expect(q(`animals-chip-class-${CLASS_RAM}`)).toBeNull(); // Rams has no active animals: chip gone and selection pruned
    expect(q(`animals-chip-class-${CLASS_EWE}`).classList.contains('active')).toBe(false); // nothing left selected
    expect(q('animals-search-input').value).toBe('E00'); // search untouched
    expect(row(A_EWE)).toBeTruthy();
    expect(row(A_COW)).toBeFalsy(); // still searched
  });

  it('Reset is unchanged and still resets every row', () => {
    seed(); mount();
    tile(GA).click();
    q('animals-chip-species-beef_cattle').click();
    q('animals-filter-reset').click();
    expect(showing()).toBeNull();
    expect(allBox().checked).toBe(true);
    expect(q('animals-chip-species-all').classList.contains('active')).toBe(true);
  });
});

describe('#532 stale selections', () => {
  it('an archived selected group is dropped at render: checkboxes, Showing line and list agree', async () => {
    seed(); mount();
    tile(GA).click();
    tile(GB).click();
    archiveGroup(GB);
    await flush();
    expect(tile(GB)).toBeNull();
    expect(box(GA).checked).toBe(true);
    expect(showing().querySelector('span').textContent).toBe('Showing: Herd A');
    expect(row(A_COW)).toBeTruthy();
    archiveGroup(GA);
    await flush();
    expect(allBox().checked).toBe(true);
    expect(showing()).toBeNull();
    expect(row(A_COW)).toBeTruthy();
    expect(row(A_EWE)).toBeTruthy();
  });
});
