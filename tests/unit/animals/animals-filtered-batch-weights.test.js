/**
 * @file Animals list filtered batch weights.
 * Brief session_briefs/ANIMALS_FILTERED_BATCH_WEIGHTS_2026-12-27.md §5, items 1–21.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { readAnimalsSplitSource } from '../../helpers/animals-split-source.js';
import { readMainCssSource } from '../../helpers/main-css-source.js';

const holdAdg = { on: false };
vi.mock('../../../src/data/schema-release.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    isUnweanedAdgReleased: (...args) => (
      args.length === 0 && holdAdg.on
        ? actual.isUnweanedAdgReleased(78, [78])
        : actual.isUnweanedAdgReleased(...args)
    ),
  };
});

import { _reset, add, getAll, init, setSyncAdapter } from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import { renderAnimalsScreen } from '../../../src/features/animals/index.js';
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS } from '../../../src/data/schema-release.js';
import { convert } from '../../../src/utils/units.js';
import { queueSpy } from '../manual-entry-helpers.js';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as AnimalClassEntity from '../../../src/entities/animal-class.js';
import * as AnimalEntity from '../../../src/entities/animal.js';
import * as MembershipEntity from '../../../src/entities/animal-group-membership.js';
import * as WeightEntity from '../../../src/entities/animal-weight-record.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as GroupWindowEntity from '../../../src/entities/event-group-window.js';

const OP = '00000000-0000-4000-8000-00000000ba01';
const FARM = '00000000-0000-4000-8000-00000000ba02';
const GA = '00000000-0000-4000-8000-00000000ba11';
const GB = '00000000-0000-4000-8000-00000000ba12';
const GC = '00000000-0000-4000-8000-00000000ba13';
const CLASS_COW = '00000000-0000-4000-8000-00000000ba21';
const CLASS_EWE = '00000000-0000-4000-8000-00000000ba22';
const CLASS_BULL = '00000000-0000-4000-8000-00000000ba23';
const COW_OPEN = '00000000-0000-4000-8000-00000000ba31';
const COW_BRED = '00000000-0000-4000-8000-00000000ba32';
const EWE_OPEN = '00000000-0000-4000-8000-00000000ba33';
const BULL = '00000000-0000-4000-8000-00000000ba34';
const OTHER = '00000000-0000-4000-8000-00000000ba35';
const CULL_COW = '00000000-0000-4000-8000-00000000ba36';
const CULL_EWE = '00000000-0000-4000-8000-00000000ba37';
const ARCH = '00000000-0000-4000-8000-00000000ba38';
const DOT = '\u00B7';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const stubAdapter = () => ({
  push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {},
  delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
});

function seedFarm(units = 'metric') {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: units }),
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

function seedWeight(animalId, weightKg = 500, recordedAt = '2026-11-01T12:00:00') {
  add('animalWeightRecords', WeightEntity.create({
    operationId: OP, animalId, weightKg, recordedAt, source: 'manual',
  }), WeightEntity.validate, WeightEntity.toSupabaseShape, 'animal_weight_records');
}

function seedClass(id, name, species, role) {
  add('animalClasses', AnimalClassEntity.create({ id, operationId: OP, name, species, role }),
    AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
}

function seedGroup(id, name) {
  add('groups', GroupEntity.create({ id, operationId: OP, name }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
}

function seedWindow(id, groupId, eventId = '00000000-0000-4000-8000-00000000ba81') {
  add('eventGroupWindows', GroupWindowEntity.create({
    id, operationId: OP, eventId, groupId, dateJoined: '2026-11-01', headCount: 2, avgWeightKg: 400,
  }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
}

function seedHerd() {
  seedFarm();
  seedGroup(GA, 'Herd A');
  seedGroup(GB, 'Herd B');
  seedClass(CLASS_COW, 'Cows', 'beef_cattle', 'cow');
  seedClass(CLASS_EWE, 'Ewes', 'sheep', 'ewe');
  seedClass(CLASS_BULL, 'Bulls', 'beef_cattle', 'bull');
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
  ]) seedMembership(animalId, groupId);
  seedWeight(COW_BRED);
  seedWeight(BULL);
}

function sortControl(container, label) {
  const list = container.querySelector('[data-testid="animals-list"]');
  const header = [...list.children].find(node => node.textContent.includes('Tag / ID'));
  return [...header.querySelectorAll('span')].find(node => node.textContent.startsWith(label));
}

function resetSort(container) {
  const tag = sortControl(container, 'Tag / ID');
  if (!tag) return;
  if (tag.textContent.includes('\u2193')) tag.click();
  else if (!tag.textContent.includes('\u2191')) tag.click();
}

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
  resetSort(container);
  return container;
}

function batchButton(container) {
  return container.querySelector('[data-testid="animals-batch-weights-open"]');
}

function rowIds(container) {
  return [...container.querySelectorAll('[data-testid^="animal-row-"]')]
    .map(row => row.getAttribute('data-testid').slice('animal-row-'.length));
}

function sheetRowIds() {
  return [...document.querySelectorAll('#wt-sheet-panel input[type="number"]')]
    .map(input => input.getAttribute('data-testid').slice('group-weight-'.length));
}

function subtitleText() {
  return document.querySelector('[data-testid="animals-batch-weights-subtitle"]')?.textContent;
}

function openBatch(container) {
  batchButton(container).click();
  return document.querySelector('#wt-sheet-panel');
}

function named(name, n) {
  return n === 1 ? `${name} ${DOT} 1 animal` : `${name} ${DOT} ${n} animals`;
}

function filteredLabel(n) {
  return named('Filtered animals', n);
}

function commit(panel) {
  [...panel.querySelectorAll('button')].find(node => node.textContent.trim() === 'Commit all changes').click();
}

function setInput(input, value, event = 'input') {
  input.value = value;
  input.dispatchEvent(new Event(event, { bubbles: true }));
}

beforeEach(() => {
  holdAdg.on = false;
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  setLocale('en', enLocale);
  setSyncAdapter(stubAdapter());
});

afterEach(() => {
  holdAdg.on = false;
  document.body.innerHTML = '';
  setSyncAdapter(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Animals filtered batch weights', () => {
  it('1. live group cards have Edit, Split when placed, and Cull for composites', () => {
    seedFarm();
    seedGroup(GA, 'Placed');
    seedGroup(GB, 'Loose');
    seedClass(CLASS_COW, 'Cows', 'beef_cattle', 'cow');
    seedAnimal('00000000-0000-4000-8000-00000000ba41', { classId: CLASS_COW, tagNum: 'P1' });
    seedAnimal('00000000-0000-4000-8000-00000000ba42', {
      classId: CLASS_COW, tagNum: 'LOT', name: 'Lot', isBulk: true, bulkHeadCount: 4,
    });
    seedAnimal('00000000-0000-4000-8000-00000000ba43', { classId: CLASS_COW, tagNum: 'L1' });
    seedMembership('00000000-0000-4000-8000-00000000ba41', GA);
    seedMembership('00000000-0000-4000-8000-00000000ba42', GA);
    seedMembership('00000000-0000-4000-8000-00000000ba43', GB);
    add('events', EventEntity.create({ id: '00000000-0000-4000-8000-00000000ba81', operationId: OP, farmId: FARM }),
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    seedWindow('00000000-0000-4000-8000-00000000ba91', GA);
    const container = mount();
    const placed = [...container.querySelector(`[data-testid="group-tile-${GA}"]`).querySelectorAll('button')]
      .map(node => node.textContent.trim());
    const loose = [...container.querySelector(`[data-testid="group-tile-${GB}"]`).querySelectorAll('button')]
      .map(node => node.textContent.trim());
    expect(placed).toEqual(['Edit', 'Split', 'Cull']);
    expect(loose).toEqual(['Edit']);
    for (const tile of container.querySelectorAll('[data-testid^="group-tile-"]')) {
      if (tile.getAttribute('data-testid').startsWith('group-tile-check-')) continue;
      for (const button of tile.querySelectorAll('button')) {
        expect(button.textContent.trim()).not.toBe('Weights');
      }
    }
  });

  it('2. Batch weights sits once in the actions bar, and the count stays childless', () => {
    seedHerd();
    const container = mount();
    const list = container.querySelector('[data-testid="animals-list"]');
    const count = list.querySelector('[data-testid="animals-filtered-count"]');
    const bar = container.querySelector('[data-testid="animals-actions-bar"]');
    const button = batchButton(container);
    expect(container.querySelectorAll('[data-testid="animals-batch-weights-open"]')).toHaveLength(1);
    expect(button.textContent).toBe('Batch weights');
    expect(button.className).toBe('btn btn-outline btn-xs');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.closest('[data-testid="animals-actions-bar"]')).toBe(bar);
    expect(button.closest('[data-testid="animals-list"]')).toBeNull();
    expect(list.querySelector('[data-testid="animals-batch-weights-open"]')).toBeNull();
    expect(list.firstElementChild).toBe(count);
    expect(count.children.length).toBe(0);
    expect(count.querySelector('button')).toBeNull();
    const archived = list.querySelector('[data-testid="animals-show-archived"]');
    expect(count.nextElementSibling).toBe(archived.closest('label'));
    expect(container.querySelector('[data-testid="animals-showing-line"]')).toBeNull();
    expect(button.closest('[data-testid="animals-filter-actions"]')).toBeNull();
    const css = readMainCssSource();
    expect(css).toContain(`.animals-actions-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-bottom: 8px;
}
.animals-actions-bar button {
  white-space: nowrap;
}`);
  });

  it('3. the button shows when 078 is held and when it is released', () => {
    seedHerd();
    let container = mount();
    expect(batchButton(container)).toBeTruthy();
    const estimate = container.querySelector('[data-testid="animals-unweaned-adg-open"]');
    expect(estimate).toBeTruthy();
    expect(estimate.textContent).toBe('Calf Weight Adjust');
    expect(estimate.closest('[data-testid="animals-actions-bar"]')).toBeTruthy();
    expect(estimate.closest('[data-testid="animals-list"]')).toBeNull();
    expect(estimate.closest('.adg-open-row')).toBeNull();

    document.body.innerHTML = '';
    holdAdg.on = true;
    container = mount();
    expect(batchButton(container)).toBeTruthy();
    expect(batchButton(container).textContent).toBe('Batch weights');
    expect(container.querySelector('[data-testid="animals-unweaned-adg-open"]')).toBeNull();
    expect(container.querySelector('.adg-open-row')).toBeNull();
  });

  it('4. All with no filters opens Update weights for every active animal', () => {
    seedHerd();
    const container = mount();
    const button = batchButton(container);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-label')).toBe('Batch weights for 5 active animals');
    expect(button.getAttribute('title')).toBeNull();
    const panel = openBatch(container);
    expect([...panel.querySelectorAll('div')].some(node => node.childNodes.length === 1 && node.textContent === 'Update weights')).toBe(true);
    expect(subtitleText()).toBe(named('All active animals', 5));
    expect(sheetRowIds()).toEqual(rowIds(container));
    expect(sheetRowIds()).toHaveLength(5);
  });

  it('5. one group uses that group\'s listed active animals and its name', () => {
    seedHerd();
    const container = mount();
    container.querySelector(`[data-testid="group-tile-${GA}"]`).click();
    expect(rowIds(container)).toEqual([BULL, COW_OPEN, COW_BRED, EWE_OPEN]);
    openBatch(container);
    expect(subtitleText()).toBe(named('Herd A', 4));
    expect(sheetRowIds()).toEqual(rowIds(container));
    expect(sheetRowIds()).not.toContain(OTHER);
    expect(sheetRowIds()).not.toContain(ARCH);
    expect(sheetRowIds()).not.toContain(CULL_COW);
  });

  it('6. one group plus species or search says Filtered animals and matches the rows', () => {
    seedHerd();
    let container = mount();
    container.querySelector(`[data-testid="group-tile-${GA}"]`).click();
    container.querySelector('[data-testid="animals-chip-species-beef_cattle"]').click();
    expect(rowIds(container)).toEqual([BULL, COW_OPEN, COW_BRED]);
    openBatch(container);
    expect(subtitleText()).toBe(filteredLabel(3));
    expect(sheetRowIds()).toEqual(rowIds(container));

    document.body.innerHTML = '';
    container = mount();
    container.querySelector(`[data-testid="group-tile-${GA}"]`).click();
    const input = container.querySelector('[data-testid="animals-search-input"]');
    input.value = 'C001';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(rowIds(container)).toEqual([COW_OPEN]);
    openBatch(container);
    expect(subtitleText()).toBe(filteredLabel(1));
    expect(sheetRowIds()).toEqual([COW_OPEN]);
  });

  it('7. two groups list the union and name the tiles in tile order', () => {
    seedHerd();
    const container = mount();
    container.querySelector(`[data-testid="group-tile-${GB}"]`).click();
    container.querySelector(`[data-testid="group-tile-${GA}"]`).click();
    const names = container.querySelector('[data-testid="animals-showing-line"] span').textContent.replace(/^Showing:\s*/, '');
    expect(names).toBe('Herd A, Herd B');
    expect(rowIds(container)).toHaveLength(5);
    openBatch(container);
    expect(subtitleText()).toBe(named(names, 5));
    expect(sheetRowIds()).toEqual(rowIds(container));
  });

  it('8. species, class, status, missing weight, and search each use the rendered rows', async () => {
    seedHerd();
    let container = mount();
    container.querySelector('[data-testid="animals-chip-species-sheep"]').click();
    expect(rowIds(container)).toEqual([EWE_OPEN]);
    openBatch(container);
    expect(subtitleText()).toBe(filteredLabel(1));
    expect(sheetRowIds()).toEqual(rowIds(container));

    document.body.innerHTML = '';
    container = mount();
    container.querySelector(`[data-testid="animals-chip-class-${CLASS_COW}"]`).click();
    expect(rowIds(container)).toEqual([COW_OPEN, COW_BRED, OTHER]);
    openBatch(container);
    expect(subtitleText()).toBe(filteredLabel(3));
    expect(sheetRowIds()).toEqual(rowIds(container));

    document.body.innerHTML = '';
    container = mount();
    container.querySelector('[data-testid="animals-chip-status-open"]').click();
    expect(rowIds(container)).toEqual([COW_OPEN, OTHER, EWE_OPEN]);
    openBatch(container);
    expect(subtitleText()).toBe(filteredLabel(3));
    expect(sheetRowIds()).toEqual(rowIds(container));

    document.body.innerHTML = '';
    container = mount();
    container.querySelector('[data-testid="animals-chip-missing-weight"]').click();
    expect(rowIds(container)).toEqual([COW_OPEN, OTHER, EWE_OPEN]);
    openBatch(container);
    expect(subtitleText()).toBe(filteredLabel(3));
    expect(sheetRowIds()).toEqual(rowIds(container));
    seedWeight(COW_OPEN, 480, '2026-12-01T12:00:00');
    await flush();
    expect(rowIds(container)).toEqual([OTHER, EWE_OPEN]);
    expect(batchButton(container).disabled).toBe(false);
    expect(batchButton(container).getAttribute('aria-label')).toBe('Batch weights for 2 active animals');

    document.body.innerHTML = '';
    container = mount();
    const input = container.querySelector('[data-testid="animals-search-input"]');
    input.value = 'E001';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(rowIds(container)).toEqual([EWE_OPEN]);
    openBatch(container);
    expect(subtitleText()).toBe(filteredLabel(1));
    expect(sheetRowIds()).toEqual(rowIds(container));
  });

  it('9. sheet row order follows Tag, Class, Group, and Weight', () => {
    seedFarm();
    seedGroup(GA, 'Herd A');
    seedGroup(GB, 'Herd B');
    seedClass(CLASS_COW, 'Cows', 'beef_cattle', 'cow');
    seedClass(CLASS_EWE, 'Ewes', 'sheep', 'ewe');
    seedClass(CLASS_BULL, 'Bulls', 'beef_cattle', 'bull');
    const A = '00000000-0000-4000-8000-00000000bb01';
    const B = '00000000-0000-4000-8000-00000000bb02';
    const C = '00000000-0000-4000-8000-00000000bb03';
    seedAnimal(A, { classId: CLASS_COW, tagNum: 'A', sex: 'female' });
    seedAnimal(B, { classId: CLASS_EWE, tagNum: 'B', sex: 'female' });
    seedAnimal(C, { classId: CLASS_BULL, tagNum: 'C', sex: 'male' });
    seedMembership(A, GB);
    seedMembership(C, GA);
    seedWeight(A, 100);
    seedWeight(B, 500);
    seedWeight(C, 300);
    const container = mount();
    const expectOrder = (ids) => {
      expect(rowIds(container)).toEqual(ids);
      openBatch(container);
      expect(sheetRowIds()).toEqual(ids);
    };
    expectOrder([A, B, C]);
    sortControl(container, 'Tag / ID').click();
    expectOrder([C, B, A]);
    sortControl(container, 'Class').click();
    expectOrder([C, A, B]);
    sortControl(container, 'Group').click();
    expectOrder([B, C, A]);
    sortControl(container, 'Weight').click();
    expectOrder([A, C, B]);
    sortControl(container, 'Weight').click();
    expectOrder([B, C, A]);
  });

  it('10. one eligible animal uses the singular subtitle and accessible name', () => {
    seedFarm();
    seedAnimal('00000000-0000-4000-8000-00000000bc01', { tagNum: 'ONLY' });
    const container = mount();
    const button = batchButton(container);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-label')).toBe('Batch weights for 1 active animal');
    expect(button.textContent).toBe('Batch weights');
    openBatch(container);
    expect(subtitleText()).toBe(named('All active animals', 1));
    expect(subtitleText().endsWith(`1 animal`)).toBe(true);
    expect(sheetRowIds()).toHaveLength(1);
  });

  it('11. Culls, alone or with a species, disables the button and a click does not open the sheet', () => {
    seedHerd();
    const container = mount();
    container.querySelector('[data-testid="animals-chip-culls"]').click();
    let button = batchButton(container);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Batch weights, no active animals match these filters');
    expect(button.getAttribute('title')).toBe('Batch weights, no active animals match these filters');
    button.click();
    expect(document.querySelector('#wt-sheet-panel')).toBeNull();

    container.querySelector('[data-testid="animals-chip-species-beef_cattle"]').click();
    button = batchButton(container);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Batch weights, no active animals match these filters');
    expect(button.getAttribute('title')).toBe('Batch weights, no active animals match these filters');
    button.click();
    expect(document.querySelector('#wt-sheet-panel')).toBeNull();
    expect(rowIds(container)).toEqual([CULL_COW]);
  });

  it('12. a search with no matches disables the button and keeps the empty list', () => {
    seedHerd();
    const container = mount();
    const input = container.querySelector('[data-testid="animals-search-input"]');
    input.value = 'zzzz-no-such';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(batchButton(container).disabled).toBe(true);
    expect(batchButton(container).getAttribute('aria-label')).toBe('Batch weights, no active animals match these filters');
    expect(container.querySelector('[data-testid="animals-filtered-count"]').textContent).toBe('Showing 0 of 5 animals');
    expect(container.querySelector('[data-testid="animals-list"]').textContent).toContain('No animals match this filter');
  });

  it('13. Show archived lists an archived animal and leaves it out of the sheet', () => {
    seedHerd();
    const container = mount();
    container.querySelector('[data-testid="animals-show-archived"]').click();
    expect(rowIds(container)).toContain(ARCH);
    openBatch(container);
    expect(sheetRowIds()).not.toContain(ARCH);
    expect(sheetRowIds()).toEqual(rowIds(container).filter(id => id !== ARCH));

    const input = container.querySelector('[data-testid="animals-search-input"]');
    input.value = 'Z001';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(rowIds(container)).toEqual([ARCH]);
    expect(batchButton(container).disabled).toBe(true);
    expect(batchButton(container).getAttribute('aria-label')).toBe('Batch weights, no active animals match these filters');
  });

  it('14. typing a search toggles the button without rebuilding the group tiles', () => {
    seedHerd();
    const container = mount();
    const tiles = container.querySelector('[data-testid="animals-groups-filter"]');
    tiles.dataset.probe = 'stay';
    expect(batchButton(container).disabled).toBe(false);
    const input = container.querySelector('[data-testid="animals-search-input"]');
    input.value = 'zzzz-no-such';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(container.querySelector('[data-testid="animals-groups-filter"]')).toBe(tiles);
    expect(tiles.dataset.probe).toBe('stay');
    expect(batchButton(container).disabled).toBe(true);
    input.value = 'C001';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(container.querySelector('[data-testid="animals-groups-filter"]')).toBe(tiles);
    expect(batchButton(container).disabled).toBe(false);
    expect(batchButton(container).getAttribute('aria-label')).toBe('Batch weights for 1 active animal');
  });

  it('15. an open sheet keeps its rows and subtitle when the list changes behind it', () => {
    seedHerd();
    const container = mount();
    openBatch(container);
    const ids = sheetRowIds();
    const subtitle = subtitleText();
    const panel = document.querySelector('#wt-sheet-panel');
    sortControl(container, 'Weight').click();
    container.querySelector(`[data-testid="group-tile-${GA}"]`).click();
    expect(rowIds(container)).not.toEqual(ids);
    expect(sheetRowIds()).toEqual(ids);
    expect(subtitleText()).toBe(subtitle);
    expect(document.querySelector('#wt-sheet-panel')).toBe(panel);
  });

  it.each(['metric', 'imperial'])('16. save stores group_update weights for %s, including a composite lot total', (units) => {
    seedFarm(units);
    seedGroup(GA, 'Herd');
    seedAnimal('00000000-0000-4000-8000-00000000bd01', { tagNum: 'C1' });
    seedAnimal('00000000-0000-4000-8000-00000000bd02', {
      name: 'Lot', tagNum: 'L1', isBulk: true, bulkHeadCount: 4,
    });
    seedMembership('00000000-0000-4000-8000-00000000bd01', GA);
    seedMembership('00000000-0000-4000-8000-00000000bd02', GA);
    seedWeight('00000000-0000-4000-8000-00000000bd01', 400);
    seedWeight('00000000-0000-4000-8000-00000000bd02', 1600);
    const container = mount();
    const panel = openBatch(container);
    const queued = queueSpy();
    expect(panel.textContent).toContain('4 head');
    setInput(panel.querySelector('input[type="date"]'), '2026-11-08', 'change');
    setInput(panel.querySelector('[data-testid="group-weight-00000000-0000-4000-8000-00000000bd01"]'), '500');
    setInput(panel.querySelector('[data-testid="group-weight-00000000-0000-4000-8000-00000000bd02"]'), '600');
    commit(panel);
    expect(panel.querySelector('.auth-error').textContent).toBe('');
    const factor = units === 'imperial' ? convert(1, 'weight', 'toMetric') : 1;
    const records = getAll('animalWeightRecords').filter(row => row.source === 'group_update');
    expect(records).toHaveLength(2);
    expect(records.find(row => row.animalId === '00000000-0000-4000-8000-00000000bd01')).toMatchObject({
      recordedAt: '2026-11-08T12:00:00', weightKg: 500 * factor, source: 'group_update',
    });
    expect(records.find(row => row.animalId === '00000000-0000-4000-8000-00000000bd02').weightKg).toBeCloseTo(2400 * factor);
    const queuedRows = queued('animal_weight_records');
    expect(queuedRows).toHaveLength(2);
    expect(queuedRows.find(row => row.animal_id === '00000000-0000-4000-8000-00000000bd02')).toMatchObject({
      source: 'group_update', recorded_at: '2026-11-08T12:00:00',
    });
    init();
    expect(getAll('animalWeightRecords').filter(row => row.source === 'group_update')).toHaveLength(2);
  });

  it('17. save splits each affected group once today, and skips blank and ungrouped animals', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 27, 12, 0, 0));
    seedFarm();
    seedGroup(GA, 'Herd A');
    seedGroup(GB, 'Herd B');
    seedGroup(GC, 'Herd C');
    const A1 = '00000000-0000-4000-8000-00000000be01';
    const BOTH = '00000000-0000-4000-8000-00000000be02';
    const B1 = '00000000-0000-4000-8000-00000000be03';
    const C1 = '00000000-0000-4000-8000-00000000be04';
    const U = '00000000-0000-4000-8000-00000000be05';
    for (const id of [A1, BOTH, B1, C1, U]) seedAnimal(id, { tagNum: id.slice(-2) });
    seedMembership(A1, GA);
    seedMembership(BOTH, GA);
    seedMembership(BOTH, GB);
    seedMembership(B1, GB);
    seedMembership(C1, GC);
    for (const id of [A1, BOTH, B1, C1, U]) seedWeight(id, 400);
    const eventId = '00000000-0000-4000-8000-00000000ba81';
    add('events', EventEntity.create({ id: eventId, operationId: OP, farmId: FARM }),
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    seedWindow('00000000-0000-4000-8000-00000000be91', GA, eventId);
    seedWindow('00000000-0000-4000-8000-00000000be92', GB, eventId);
    seedWindow('00000000-0000-4000-8000-00000000be93', GC, eventId);
    const container = mount();
    const panel = openBatch(container);
    expect(sheetRowIds()).toEqual(expect.arrayContaining([A1, BOTH, B1, C1, U]));
    setInput(panel.querySelector('input[type="date"]'), '2026-12-01', 'change');
    setInput(panel.querySelector(`[data-testid="group-weight-${A1}"]`), '500');
    setInput(panel.querySelector(`[data-testid="group-weight-${BOTH}"]`), '510');
    setInput(panel.querySelector(`[data-testid="group-weight-${U}"]`), '520');
    commit(panel);
    expect(panel.querySelector('.auth-error').textContent).toBe('');
    const saved = getAll('animalWeightRecords').filter(row => row.source === 'group_update');
    expect(saved.map(row => row.animalId).sort()).toEqual([A1, BOTH, U].sort());
    expect(saved.every(row => row.recordedAt === '2026-12-01T12:00:00')).toBe(true);
    const windows = getAll('eventGroupWindows');
    expect(windows).toHaveLength(5);
    expect(windows.filter(row => row.groupId === GA && row.dateLeft === '2026-12-27')).toHaveLength(1);
    expect(windows.filter(row => row.groupId === GA && !row.dateLeft)).toHaveLength(1);
    expect(windows.find(row => row.groupId === GA && !row.dateLeft).dateJoined).toBe('2026-12-27');
    expect(windows.filter(row => row.groupId === GB && row.dateLeft === '2026-12-27')).toHaveLength(1);
    expect(windows.filter(row => row.groupId === GB && !row.dateLeft)).toHaveLength(1);
    expect(windows.filter(row => row.groupId === GC)).toHaveLength(1);
    expect(windows.find(row => row.groupId === GC).dateLeft).toBeNull();
  });

  it('18. a bad row, a bad date, a blank save, Cancel, and a failed write leave the store alone', () => {
    const cow = '00000000-0000-4000-8000-00000000bf01';
    const lot = '00000000-0000-4000-8000-00000000bf02';
    const boot = () => {
      document.body.innerHTML = '';
      _reset();
      localStorage.clear();
      setLocale('en', enLocale);
      setSyncAdapter(stubAdapter());
      seedFarm();
      seedGroup(GA, 'Herd');
      seedAnimal(cow, { tagNum: 'C1' });
      seedAnimal(lot, { name: 'Lot', tagNum: 'L1', isBulk: true, bulkHeadCount: 4 });
      seedMembership(cow, GA);
      seedMembership(lot, GA);
      seedWeight(cow, 400);
      seedWeight(lot, 1600);
      add('events', EventEntity.create({ id: '00000000-0000-4000-8000-00000000ba81', operationId: OP, farmId: FARM }),
        EventEntity.validate, EventEntity.toSupabaseShape, 'events');
      seedWindow('00000000-0000-4000-8000-00000000bf91', GA);
      return mount();
    };
    const snapshot = () => JSON.stringify({
      records: getAll('animalWeightRecords'),
      windows: getAll('eventGroupWindows'),
      queue: localStorage.getItem('_sync_queue'),
    });

    let container = boot();
    let panel = openBatch(container);
    let before = snapshot();
    setInput(panel.querySelector(`[data-testid="group-weight-${cow}"]`), '500');
    setInput(panel.querySelector(`[data-testid="group-weight-${lot}"]`), '-1');
    commit(panel);
    expect(snapshot()).toBe(before);
    expect(panel.querySelector('.auth-error').textContent).not.toBe('');

    setInput(panel.querySelector(`[data-testid="group-weight-${lot}"]`), '600');
    setInput(panel.querySelector('input[type="date"]'), '', 'change');
    commit(panel);
    expect(snapshot()).toBe(before);
    expect(panel.querySelector('.auth-error').textContent).not.toBe('');

    container = boot();
    panel = openBatch(container);
    before = snapshot();
    commit(panel);
    expect(snapshot()).toBe(before);
    expect(getAll('animalWeightRecords').filter(row => row.source === 'group_update')).toHaveLength(0);

    container = boot();
    panel = openBatch(container);
    before = snapshot();
    setInput(panel.querySelector(`[data-testid="group-weight-${cow}"]`), '500');
    [...panel.querySelectorAll('button')].find(node => node.textContent.trim() === 'Cancel').click();
    expect(snapshot()).toBe(before);

    container = boot();
    panel = openBatch(container);
    before = snapshot();
    setInput(panel.querySelector(`[data-testid="group-weight-${cow}"]`), '500');
    setInput(panel.querySelector(`[data-testid="group-weight-${lot}"]`), '600');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    commit(panel);
    expect(snapshot()).toBe(before);
    expect(panel.querySelector('.auth-error').textContent).not.toBe('');
    expect(getAll('eventGroupWindows').filter(row => row.dateLeft)).toHaveLength(0);
  });

  it('19. ungrouped animals and composite lots are included, and a lot with no heads is rejected', () => {
    seedFarm();
    seedGroup(GA, 'Herd');
    seedClass(CLASS_COW, 'Cows', 'beef_cattle', 'cow');
    const solo = '00000000-0000-4000-8000-00000000bg01';
    const lot = '00000000-0000-4000-8000-00000000bg02';
    const empty = '00000000-0000-4000-8000-00000000bg03';
    seedAnimal(solo, { classId: CLASS_COW, tagNum: 'SOLO' });
    seedAnimal(lot, { classId: CLASS_COW, name: 'Lot', tagNum: 'L4', isBulk: true, bulkHeadCount: 4 });
    seedAnimal(empty, { classId: CLASS_COW, name: 'Empty', tagNum: 'L0', isBulk: true, bulkHeadCount: 0 });
    seedMembership(lot, GA);
    seedMembership(empty, GA);
    const container = mount();
    expect(rowIds(container)).toEqual(expect.arrayContaining([solo, lot, empty]));
    const panel = openBatch(container);
    expect(sheetRowIds()).toEqual(expect.arrayContaining([solo, lot, empty]));
    expect(panel.textContent).toContain('4 head · per-head weight');
    const before = getAll('animalWeightRecords').length;
    setInput(panel.querySelector(`[data-testid="group-weight-${empty}"]`), '10');
    commit(panel);
    expect(panel.querySelector('.auth-error').textContent).toContain('Head count');
    expect(getAll('animalWeightRecords')).toHaveLength(before);
  });

  it('20. the animals screen source does not use innerHTML', () => {
    const src = readAnimalsSplitSource();
    expect(src).not.toMatch(/innerHTML/);
    expect(src).not.toContain('Update group weights');
    expect(src).not.toContain("['Weights']");
  });

  it('21. the schema stamp stays 79 and the filtered-count suite is not rewritten for this button', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(80);
    expect(HELD_SCHEMA_VERSIONS).toEqual([81]);
    const countSrc = readFileSync('tests/unit/animals/animals-filtered-count.test.js', 'utf8');
    expect(countSrc).toContain('animals-filtered-count');
    expect(countSrc).not.toContain('animals-batch-weights');
    for (const file of [
      'tests/unit/animals/animals-group-filter-cue-532.test.js',
      'tests/unit/animals/animals-multi-filters.test.js',
      'tests/unit/manual-group-weights.test.js',
      'tests/unit/unweaned-adg-078-held.test.js',
      'tests/unit/unweaned-adg-078-released.test.js',
    ]) {
      expect(readFileSync(file, 'utf8').length).toBeGreaterThan(0);
    }
  });
});
