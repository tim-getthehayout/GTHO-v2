/**
 * @file Calf Weight Adjust decimal entry.
 * Brief session_briefs/ANIMALS_ADG_DECIMAL_AND_ACTIONS_BAR_2026-12-27.md A4.
 * Sequential entry models a number input: an unfinished token such as "1."
 * is exposed as value "" with validity.badInput true. jsdom does not do that
 * on its own, so the test sets it before dispatching input.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

import * as FarmSetting from '../../../src/entities/farm-setting.js';
import * as Animal from '../../../src/entities/animal.js';
import * as AnimalClass from '../../../src/entities/animal-class.js';
import * as WeightRecord from '../../../src/entities/animal-weight-record.js';
import * as store from '../../../src/data/store.js';
import { resetForms, OP, FARM } from '../manual-entry-helpers.js';
import { setUnitSystem } from '../../../src/utils/preferences.js';
import { getLocalTodayStr } from '../../../src/utils/date-utils.js';
import {
  proposedWeightKg,
  parseAdgRate,
  displayWeightNumber,
  adgEstimateNote,
  adgMaxRateDisplay,
} from '../../../src/features/animals/unweaned-adg.js';
import {
  openUnweanedAdgSheet,
  renderUnweanedAdgSettingsBlock,
} from '../../../src/features/animals/unweaned-adg-sheet.js';

const START_KG = 80;
const READY_DAYS = 10;

function shiftIso(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function makeClass(overrides) {
  return AnimalClass.create({
    operationId: OP,
    farmId: FARM,
    name: 'Beef Calf',
    species: 'beef_cattle',
    role: 'calf',
    defaultWeightKg: 100,
    dmiPctBw: 2.5,
    ...overrides,
  });
}

function makeAnimal(overrides) {
  return Animal.create({
    operationId: OP,
    farmId: FARM,
    tagNum: 'T-1',
    name: 'Calf',
    active: true,
    ...overrides,
  });
}

function addRow(type, entity, row, table) {
  store.add(type, row, entity.validate, entity.toSupabaseShape, table);
}

/** What a type=number input exposes after the typed text is assigned. */
function exposedNumber(text) {
  const probe = document.createElement('input');
  probe.type = 'number';
  probe.value = text;
  return probe.value;
}

function isIncompleteToken(text) {
  return text === '-' || text === '.' || text === '-.' || text.endsWith('.');
}

function applyKey(input, text) {
  if (isIncompleteToken(text)) {
    input.value = '';
    const spy = vi.spyOn(input, 'validity', 'get').mockReturnValue({ badInput: true });
    try {
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } finally {
      spy.mockRestore();
    }
    return;
  }
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function typeSequence(input, text, afterEachKey) {
  input.focus();
  let built = '';
  for (const ch of text) {
    built += ch;
    applyKey(input, built);
    if (afterEachKey) afterEachKey(built);
  }
}

function expectKept(input, typed) {
  const shown = exposedNumber(typed);
  expect(shown).not.toBe('');
  expect(input.value).toBe(shown);
  expect(Number(input.value)).toBeCloseTo(Number(typed), 6);
  const squashed = typed.replace('.', '');
  if (squashed !== shown) expect(input.value).not.toBe(squashed);
}

function rateInput(species) {
  return document.querySelector(`[data-testid="adg-run-rate-${species}"]`);
}

function saveButton() {
  return document.querySelector('[data-testid="adg-save"]');
}

function expectNoAlert() {
  const error = document.querySelector('[data-testid="adg-error"]');
  expect(error).not.toBeNull();
  expect(error.getAttribute('role')).toBeNull();
  expect(error.textContent).toBe('');
}

function expectInvalidRate(unitSystem) {
  const error = document.querySelector('[data-testid="adg-error"]');
  expect(error.getAttribute('role')).toBe('alert');
  expect(error.textContent).toContain(adgMaxRateDisplay(unitSystem));
  expect(saveButton().disabled).toBe(true);
}

function expectDecimalAttrs(input, step) {
  expect(input.type).toBe('number');
  expect(input.getAttribute('step')).toBe(step);
  expect(input.getAttribute('inputmode')).toBe('decimal');
  expect(input.hasAttribute('min')).toBe(false);
  expect(input.hasAttribute('max')).toBe(false);
}

/** Display text weightInputText would produce. 0 decimals at 10 and above. */
function expectedProposedText(startKg, days, rateText, unitSystem) {
  const kg = proposedWeightKg(startKg, days, parseAdgRate(rateText, unitSystem));
  const shown = displayWeightNumber(kg, unitSystem);
  const abs = Math.abs(shown);
  const decimals = abs > 0 && abs < 10 ? 1 : 0;
  return shown.toFixed(decimals);
}

let herd;

function seedHerd() {
  const today = getLocalTodayStr();
  const startDay = shiftIso(today, -READY_DAYS);
  const birth = shiftIso(today, -40);
  const needsBirth = shiftIso(today, -20);
  const fs = FarmSetting.create({ operationId: OP, farmId: FARM });
  addRow('farmSettings', FarmSetting, fs, 'farm_settings');

  const calfCls = makeClass({ name: 'Beef Calf', species: 'beef_cattle', role: 'calf' });
  const lambCls = makeClass({ name: 'Lamb', species: 'sheep', role: 'lamb' });
  const kidCls = makeClass({ name: 'Kid', species: 'goat', role: 'kid' });
  for (const cls of [calfCls, lambCls, kidCls]) {
    addRow('animalClasses', AnimalClass, cls, 'animal_classes');
  }

  const ready = makeAnimal({ name: 'Ready', tagNum: 'C1', classId: calfCls.id, birthDate: birth });
  const needs = makeAnimal({ name: 'Needs', tagNum: 'C2', classId: calfCls.id, birthDate: needsBirth });
  const lamb = makeAnimal({ name: 'Woolly', tagNum: 'L1', classId: lambCls.id, birthDate: birth });
  const kid = makeAnimal({ name: 'Billy', tagNum: 'K1', classId: kidCls.id, birthDate: birth });
  for (const animal of [ready, needs, lamb, kid]) {
    addRow('animals', Animal, animal, 'animals');
  }
  for (const animal of [ready, lamb, kid]) {
    addRow('animalWeightRecords', WeightRecord, WeightRecord.create({
      operationId: OP,
      animalId: animal.id,
      recordedAt: `${startDay}T12:00:00`,
      weightKg: animal.id === ready.id ? START_KG : 20,
      source: 'manual',
    }), 'animal_weight_records');
  }
  return { ready, needs, lamb, kid, fs, today };
}

function openSheet() {
  openUnweanedAdgSheet({ operationId: OP });
}

describe('Calf Weight Adjust decimal inputs', () => {
  beforeEach(() => {
    resetForms('imperial');
    setUnitSystem('imperial');
    vi.restoreAllMocks();
    herd = seedHerd();
    openSheet();
  });

  it('keeps type=number, the existing steps, inputmode=decimal, and no min or max', () => {
    for (const species of ['calf', 'lamb', 'kid']) {
      expectDecimalAttrs(rateInput(species), '0.01');
    }
    expectDecimalAttrs(document.querySelector(`[data-testid="adg-start-weight-${herd.needs.id}"]`), '0.1');
    expectDecimalAttrs(document.querySelector(`[data-testid="adg-proposed-${herd.ready.id}"]`), '0.1');
  });

  it('keeps a calf daily gain typed as 1.5, updates the proposed weight, and does not stick an alert on 1.', () => {
    const input = rateInput('calf');
    typeSequence(input, '1.5', (built) => {
      expect(input.isConnected).toBe(true);
      expect(document.activeElement).toBe(input);
      if (built === '1.') expectNoAlert();
    });
    expectKept(input, '1.5');
    expect(document.activeElement).toBe(input);
    expectNoAlert();
    expect(saveButton().disabled).toBe(false);
    expect(document.querySelector(`[data-testid="adg-proposed-${herd.ready.id}"]`).value)
      .toBe(expectedProposedText(START_KG, READY_DAYS, '1.5', 'imperial'));
    expect(document.querySelector(`[data-testid="adg-days-${herd.ready.id}"]`).textContent).toBe(String(READY_DAYS));
    const defaults = document.querySelector('[data-testid="adg-save-defaults"]');
    expect(defaults).not.toBeNull();
    expect(defaults.checked).toBe(false);
  });

  it.each(['lamb', 'kid'])('keeps a %s daily gain typed as 1.5 in the same input', (species) => {
    const input = rateInput(species);
    typeSequence(input, '1.5', () => {
      expect(input.isConnected).toBe(true);
      expect(document.activeElement).toBe(input);
    });
    expectKept(input, '1.5');
    expectNoAlert();
    expect(saveButton().disabled).toBe(false);
  });

  it.each(['calf', 'lamb', 'kid'])('keeps other daily gains for %s', (species) => {
    const input = rateInput(species);
    for (const typed of ['1.75', '2.0', '0.5', '2.25', '0.35']) {
      typeSequence(input, typed);
      expect(input.isConnected).toBe(true);
      expect(document.activeElement).toBe(input);
      expectKept(input, typed);
      expectNoAlert();
      expect(saveButton().disabled).toBe(false);
    }
  });

  it('accepts a leading decimal .5 as the number the browser exposes', () => {
    const input = rateInput('calf');
    typeSequence(input, '.5', (built) => {
      expect(input.isConnected).toBe(true);
      expect(document.activeElement).toBe(input);
      if (built === '.') expectNoAlert();
    });
    expectKept(input, '.5');
    expectNoAlert();
    expect(saveButton().disabled).toBe(false);
  });

  it('rejects 0 and a negative daily gain, and accepts 11.02 lb/day but not 11.03', () => {
    typeSequence(rateInput('calf'), '0');
    expectInvalidRate('imperial');

    openSheet();
    typeSequence(rateInput('calf'), '-1');
    expect(rateInput('calf').value).toBe('-1');
    expectInvalidRate('imperial');

    openSheet();
    const accepted = rateInput('calf');
    typeSequence(accepted, '11.02');
    expectKept(accepted, '11.02');
    expectNoAlert();
    expect(saveButton().disabled).toBe(false);

    openSheet();
    const rejected = rateInput('calf');
    typeSequence(rejected, '11.03');
    expectKept(rejected, '11.03');
    expectInvalidRate('imperial');
  });

  it('on a metric farm accepts 5 and 1.5 and rejects 5.01', () => {
    setUnitSystem('metric');
    openSheet();
    typeSequence(rateInput('calf'), '5');
    expectKept(rateInput('calf'), '5');
    expectNoAlert();
    expect(saveButton().disabled).toBe(false);

    typeSequence(rateInput('calf'), '5.01');
    expectKept(rateInput('calf'), '5.01');
    expectInvalidRate('metric');

    typeSequence(rateInput('calf'), '1.5');
    expectKept(rateInput('calf'), '1.5');
    expectNoAlert();
    expect(saveButton().disabled).toBe(false);
  });

  it('keeps a starting weight of 85.5 and makes the needs-start row selectable without checking it', () => {
    const input = document.querySelector(`[data-testid="adg-start-weight-${herd.needs.id}"]`);
    const box = document.querySelector(`[data-testid="adg-save-${herd.needs.id}"]`);
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(false);
    typeSequence(input, '85.5', () => {
      expect(input.isConnected).toBe(true);
      expect(document.activeElement).toBe(input);
    });
    expectKept(input, '85.5');
    expect(box.isConnected).toBe(true);
    expect(box.disabled).toBe(false);
    expect(box.checked).toBe(false);
    expect(document.querySelector(`[data-testid="adg-days-${herd.needs.id}"]`).textContent).toBe('20');
  });

  it('keeps a proposed weight of 185.5 and shows Adjusted', () => {
    const input = document.querySelector(`[data-testid="adg-proposed-${herd.ready.id}"]`);
    typeSequence(input, '185.5', () => {
      expect(input.isConnected).toBe(true);
      expect(document.activeElement).toBe(input);
    });
    expectKept(input, '185.5');
    const status = document.querySelector(`[data-testid="adg-status-${herd.ready.id}"]`);
    expect(status.querySelector('[aria-hidden="true"]').textContent).toBe('\u270E');
    expect(status.textContent).toContain('Adjusted');
    expect(document.querySelector(`[data-testid="adg-reset-${herd.ready.id}"]`).hidden).toBe(false);
  });

  it('checkValidity is true for 1.5 on the rate, start, and proposed inputs', () => {
    const rate = rateInput('calf');
    typeSequence(rate, '1.5');
    expect(rate.checkValidity()).toBe(true);

    const start = document.querySelector(`[data-testid="adg-start-weight-${herd.needs.id}"]`);
    typeSequence(start, '1.5');
    expect(start.checkValidity()).toBe(true);

    const proposed = document.querySelector(`[data-testid="adg-proposed-${herd.ready.id}"]`);
    typeSequence(proposed, '1.5');
    expect(proposed.checkValidity()).toBe(true);
  });

  it('saves an adg_estimate weight computed from a typed calf daily gain of 1.5', () => {
    typeSequence(rateInput('calf'), '1.5');
    for (const animal of [herd.lamb, herd.kid]) {
      const box = document.querySelector(`[data-testid="adg-save-${animal.id}"]`);
      box.checked = false;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
    expect(document.querySelector(`[data-testid="adg-save-${herd.ready.id}"]`).checked).toBe(true);
    document.querySelector('[data-testid="adg-save"]').click();

    const saved = store.getAll('animalWeightRecords').filter((row) => row.source === 'adg_estimate');
    expect(saved).toHaveLength(1);
    expect(saved[0].animalId).toBe(herd.ready.id);
    expect(saved[0].weightKg).toBeCloseTo(
      proposedWeightKg(START_KG, READY_DAYS, parseAdgRate('1.5', 'imperial')),
      6,
    );
    expect(saved[0].notes).toBe(adgEstimateNote({
      rateText: '1.50', unit: 'lb', days: READY_DAYS, adjusted: false,
    }));
    expect(saved[0].recordedAt.startsWith(herd.today)).toBe(true);
    expect(store.getAll('farmSettings')[0].unweanedAdgCalfKgDay).toBeNull();
  });

  it('saves a Farm Settings calf default of 1.5 and gives the three defaults a decimal keypad', () => {
    const block = renderUnweanedAdgSettingsBlock(herd.fs);
    const specs = [
      ['settings-farm-unweanedAdgCalf', 'unweanedAdgCalfKgDay'],
      ['settings-farm-unweanedAdgLamb', 'unweanedAdgLambKgDay'],
      ['settings-farm-unweanedAdgKid', 'unweanedAdgKidKgDay'],
    ];
    for (const [testId] of specs) {
      const input = block.el.querySelector(`[data-testid="${testId}"]`);
      expectDecimalAttrs(input, '0.01');
      input.value = '1.5';
      expect(input.checkValidity()).toBe(true);
    }
    const calf = block.el.querySelector('[data-testid="settings-farm-unweanedAdgCalf"]');
    calf.value = '1.5';
    const read = block.read();
    expect(read.error).toBeUndefined();
    store.update(
      'farmSettings',
      herd.fs.id,
      read.changes,
      FarmSetting.validate,
      FarmSetting.toSupabaseShape,
      'farm_settings',
    );
    expect(store.getAll('farmSettings')[0].unweanedAdgCalfKgDay).toBeCloseTo(parseAdgRate('1.5', 'imperial'), 8);
  });
});
