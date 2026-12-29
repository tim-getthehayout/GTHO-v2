/**
 * @file Animals actions bar.
 * Brief session_briefs/ANIMALS_ADG_DECIMAL_AND_ACTIONS_BAR_2026-12-27.md B4.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { _reset, add, setSyncAdapter } from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import { renderAnimalsScreen } from '../../../src/features/animals/index.js';
import { resetForms, OP, FARM } from '../manual-entry-helpers.js';
import * as Animal from '../../../src/entities/animal.js';
import * as AnimalClass from '../../../src/entities/animal-class.js';
import * as FarmSetting from '../../../src/entities/farm-setting.js';

const ACTION_TESTIDS = [
  'animals-unweaned-adg-open',
  'animals-preg-worksheet',
  'animals-preg-check-settings',
  'animals-assign-newborn',
  'animals-record-birth',
  'animals-batch-weights-open',
];

const DEFAULT_LABELS = [
  '+ Add animal',
  'Record a birth',
  'Assign newborn to dam',
  'Batch weights',
  'Calf Weight Adjust',
  'Print preg-check worksheet',
  '🐄 Classes',
  '💉 Treatments',
  '🐂 AI Sires',
];

function addAnimal(overrides) {
  const row = Animal.create({
    operationId: OP,
    tagNum: 'T1',
    name: 'Animal',
    sex: 'female',
    active: true,
    ...overrides,
  });
  add('animals', row, Animal.validate, Animal.toSupabaseShape, 'animals');
  return row;
}

function seedClasses() {
  const cow = AnimalClass.create({
    operationId: OP,
    farmId: FARM,
    name: 'Cows',
    species: 'beef_cattle',
    role: 'cow',
    defaultWeightKg: 500,
    dmiPctBw: 2.5,
  });
  add('animalClasses', cow, AnimalClass.validate, AnimalClass.toSupabaseShape, 'animal_classes');
  return cow;
}

function seedFarmSettings() {
  const fs = FarmSetting.create({ operationId: OP, farmId: FARM });
  add('farmSettings', fs, FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');
  return fs;
}

function buttonLabels(bar) {
  return [...bar.querySelectorAll(':scope > button')].map((button) => button.textContent.trim());
}

function isScreenActionLabel(text) {
  const trimmed = text.trim();
  if (trimmed === '+ Add animal') return true;
  return ['Classes', 'Treatments', 'AI Sires'].some((label) => trimmed === label || trimmed.endsWith(` ${label}`));
}

function mount({ animals } = {}) {
  resetForms('imperial');
  const cowClass = seedClasses();
  seedFarmSettings();
  const rows = animals
    ? animals(cowClass)
    : [
      addAnimal({ tagNum: 'C001', name: 'Daisy', sex: 'female', classId: cowClass.id }),
      addAnimal({ tagNum: 'B001', name: 'Bull', sex: 'male', classId: cowClass.id }),
    ];
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderAnimalsScreen(container);
  container.querySelector('[data-testid="animals-filter-reset"]').click();
  const search = container.querySelector('[data-testid="animals-search-input"]');
  if (search && search.value !== '') {
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return { container, rows, cowClass };
}

function barOf(container) {
  return container.querySelector('[data-testid="animals-actions-bar"]');
}

describe('Animals actions bar', () => {
  beforeEach(() => {
    _reset();
    localStorage.clear();
    document.body.replaceChildren();
    setLocale('en', enLocale);
    setSyncAdapter(null);
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('puts the default actions in the locked order under the filters', () => {
    const { container } = mount();
    const bars = container.querySelectorAll('[data-testid="animals-actions-bar"]');
    expect(bars).toHaveLength(1);
    const bar = bars[0];
    expect(bar.getAttribute('role')).toBe('group');
    expect(bar.getAttribute('aria-label')).toBe('Animals actions');
    const confirm = container.querySelector('[data-testid="adg-confirm"]');
    expect(container.querySelector('.agc-wrap').nextElementSibling).toBe(confirm);
    expect(confirm.nextElementSibling).toBe(bar);
    expect(bar.nextElementSibling.classList.contains('card')).toBe(true);
    expect(buttonLabels(bar)).toEqual(DEFAULT_LABELS);
    expect(bar.querySelector('[data-testid="animals-preg-check-settings"]')).toBeNull();
    expect(container.querySelector('[data-testid="animals-include-rechecks"]')).toBeNull();

    const buttons = [...bar.querySelectorAll(':scope > button')];
    expect(buttons[0].className).toBe('btn btn-green btn-xs');
    expect(buttons[0].style.whiteSpace).toBe('nowrap');
    for (const button of buttons.slice(1)) {
      expect(button.className).toBe('btn btn-outline btn-xs');
      expect(button.style.whiteSpace).toBe('nowrap');
    }
    expect(bar.querySelector('[data-testid="animals-batch-weights-open"]').className).toBe('btn btn-outline btn-xs');
    expect(bar.querySelector('[data-testid="animals-unweaned-adg-open"]').className).toBe('btn btn-outline btn-xs');
  });

  it('keeps action buttons out of the filters and the animal list', () => {
    const { container } = mount();
    const wrap = container.querySelector('.agc-wrap');
    for (const testId of ACTION_TESTIDS) {
      expect(wrap.querySelector(`[data-testid="${testId}"]`)).toBeNull();
    }
    for (const button of wrap.querySelectorAll('button')) {
      expect(isScreenActionLabel(button.textContent)).toBe(false);
    }
    const filterActions = [...container.querySelectorAll('.animals-filter-actions button')]
      .map((button) => button.textContent.trim());
    expect(filterActions).toEqual(['Reset', 'Clear search']);
    expect(container.querySelector('[data-testid="animals-list"] [data-testid="animals-batch-weights-open"]')).toBeNull();
    expect(container.querySelector('.adg-open-row')).toBeNull();
  });

  it('moves Print preg-check worksheet and Preg check settings into the bar when Pregnancy Check is on', () => {
    const { container } = mount();
    container.querySelector('[data-testid="animals-chip-status-pregnancy-check"]').click();
    const bar = barOf(container);
    expect(buttonLabels(bar)).toEqual([
      ...DEFAULT_LABELS.slice(0, 6),
      'Preg check settings',
      ...DEFAULT_LABELS.slice(6),
    ]);
    expect(bar.querySelector('[data-testid="animals-preg-worksheet"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="animals-preg-check-settings"]')).not.toBeNull();
    const protocol = container.querySelector('[data-testid="animals-preg-check-protocol"]');
    expect(protocol).not.toBeNull();
    expect(protocol.closest('.agc-wrap')).toBe(container.querySelector('.agc-wrap'));
    expect(protocol.closest('[data-testid="animals-actions-bar"]')).toBeNull();
    expect(protocol.parentElement.querySelector('[data-testid="animals-preg-worksheet"]')).toBeNull();
    expect(protocol.parentElement.querySelector('[data-testid="animals-preg-check-settings"]')).toBeNull();
    expect(container.querySelector('[data-testid="animals-status-chips"] [data-testid="animals-preg-worksheet"]')).toBeNull();
    const status = container.querySelector('[data-testid="animals-status-chips"]');
    const recheckBox = status.querySelector('[data-testid="animals-include-rechecks"]');
    expect(recheckBox).not.toBeNull();
    expect(recheckBox.type).toBe('checkbox');
    expect(recheckBox.closest('label')?.textContent).toContain('Include rechecks');
    expect(status.querySelector('[data-testid="animals-chip-status-pregnancy-check"]').nextElementSibling)
      .toBe(recheckBox.closest('label'));
    expect(bar.querySelector('[data-testid="animals-include-rechecks"]')).toBeNull();

    container.querySelector('[data-testid="animals-preg-check-settings"]').click();
    expect(document.querySelector('[data-testid="preg-check-settings-overlay"]')).not.toBeNull();
  });

  it('hides Print preg-check worksheet when the pool has no females', () => {
    const { container } = mount({
      animals: (cowClass) => [
        addAnimal({ tagNum: 'B001', name: 'Bull', sex: 'male', classId: cowClass.id }),
      ],
    });
    const bar = barOf(container);
    expect(container.querySelector('[data-testid="animals-status-chips"]')).toBeNull();
    expect(bar.querySelector('[data-testid="animals-preg-worksheet"]')).toBeNull();
    expect(bar.querySelector('[data-testid="animals-preg-check-settings"]')).toBeNull();
    expect(bar.querySelector('[data-testid="animals-unweaned-adg-open"]')).not.toBeNull();
    expect(buttonLabels(bar)).toEqual(DEFAULT_LABELS.filter((label) => label !== 'Print preg-check worksheet'));
  });

  it('opens the same sheet or dialog from each actions-bar button', () => {
    const { container } = mount();
    const bar = barOf(container);

    bar.querySelector(':scope > button').click();
    expect(document.querySelector('#ae-sheet-panel').textContent).toContain('Add animal');

    bar.querySelector('[data-testid="animals-record-birth"]').click();
    expect(document.querySelector('[data-testid="record-birth-sheet"].open')).toBeTruthy();

    bar.querySelector('[data-testid="animals-assign-newborn"]').click();
    expect(document.querySelector('[data-testid="assign-baby-sheet"].open')).toBeTruthy();

    bar.querySelector('[data-testid="animals-batch-weights-open"]').click();
    expect(document.querySelector('#wt-sheet-panel')).not.toBeNull();
    expect(document.querySelector('[data-testid="animals-batch-weights-subtitle"]')).not.toBeNull();

    bar.querySelector('[data-testid="animals-unweaned-adg-open"]').click();
    expect(document.querySelector('[data-testid="adg-sheet"]')).not.toBeNull();
    expect(document.getElementById('adg-sheet-panel').textContent).toContain('Calf Weight Adjust');

    bar.querySelector('[data-testid="animals-preg-worksheet"]').click();
    expect(document.querySelector('[data-testid="preg-worksheet-sheet"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-sets"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-species-row"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-group-row"]')).toBeNull();
    expect(document.querySelector('[data-testid="preg-worksheet-filter-summary"]')?.textContent).toContain('no filters');

    [...bar.querySelectorAll('button')].find((button) => button.textContent.trim() === '🐄 Classes').click();
    expect(document.getElementById('manage-classes-wrap').classList.contains('open')).toBe(true);
    expect(document.getElementById('manage-classes-panel').textContent).toContain('Animal classes');

    [...bar.querySelectorAll('button')].find((button) => button.textContent.trim() === '💉 Treatments').click();
    expect(document.getElementById('manage-treatments-wrap').classList.contains('open')).toBe(true);
    expect(document.getElementById('manage-treatments-panel').textContent).toContain('Treatment types');

    [...bar.querySelectorAll('button')].find((button) => button.textContent.trim() === '🐂 AI Sires').click();
    expect(document.getElementById('manage-ai-bulls-wrap').classList.contains('open')).toBe(true);
    expect(document.getElementById('manage-ai-bulls-panel').textContent).toContain('AI sires');
  });

  it('keeps Record a birth and Assign newborn to dam visible on Culls', () => {
    const { container, cowClass } = mount();
    addAnimal({ tagNum: 'X001', name: 'Culled', sex: 'female', classId: cowClass.id, active: false });
    container.querySelector('[data-testid="animals-filter-reset"]').click();
    container.querySelector('[data-testid="animals-chip-culls"]').click();
    const bar = barOf(container);
    expect(bar.querySelector('[data-testid="animals-record-birth"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="animals-assign-newborn"]')).not.toBeNull();
    expect(buttonLabels(bar).slice(0, 3)).toEqual(['+ Add animal', 'Record a birth', 'Assign newborn to dam']);
  });

  it('opens Batch weights for the animals that match the search, and disables it when none match', () => {
    const { container, rows } = mount();
    const [cow, bull] = rows;
    const search = container.querySelector('[data-testid="animals-search-input"]');
    const button = () => container.querySelector('[data-testid="animals-batch-weights-open"]');

    search.value = 'c001';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(button().disabled).toBe(false);
    expect(button().getAttribute('aria-label')).toBe('Batch weights for 1 active animal');
    button().click();
    const ids = [...document.querySelectorAll('#wt-sheet-panel input[type="number"]')]
      .map((input) => input.getAttribute('data-testid').slice('group-weight-'.length));
    expect(ids).toEqual([cow.id]);
    expect(ids).not.toContain(bull.id);

    search.value = 'nomatch-zzz';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(button().disabled).toBe(true);
    expect(button().getAttribute('aria-label')).toBe('Batch weights, no active animals match these filters');
    expect(button().getAttribute('title')).toBe('Batch weights, no active animals match these filters');
    const panel = document.querySelector('#wt-sheet-panel');
    button().click();
    expect(document.querySelector('#wt-sheet-panel')).toBe(panel);

    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(button().disabled).toBe(false);
    expect(button().getAttribute('aria-label')).toBe('Batch weights for 2 active animals');
    expect(button().hasAttribute('title')).toBe(false);
  });
});
