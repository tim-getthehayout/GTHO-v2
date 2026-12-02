/** @file S4: linking a calf to its dam in Edit Animal clears the dam's confirmed-bred pair in one write. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { _reset, add, getById, setSyncAdapter } from '../../src/data/store.js';
import { openAnimalSheet } from '../../src/features/animals/index.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';

const OP = '00000000-0000-0000-0000-000000020aa1';
const FARM = '00000000-0000-0000-0000-000000020bb1';
const CALF = '00000000-0000-0000-0000-00000002ca01';
const DAM = '00000000-0000-0000-0000-00000002da01';
let writes;

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  setLocale('en', enLocale);
  writes = [];
  setSyncAdapter({
    push: (table, row, op) => writes.push({ table, row, op }),
    pushBatch: () => {}, pull: () => {}, pullAll: () => {}, delete: () => {},
    isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
  });
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('animals', AnimalEntity.create({ id: CALF, operationId: OP, sex: 'female', tagNum: 'C-01' }),
    AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
  add('animals', AnimalEntity.create({
    id: DAM, operationId: OP, sex: 'female', tagNum: 'D-A', confirmedBred: true, confirmedBredDate: '2026-04-20',
  }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
  add('animalWeightRecords', WeightEntity.create({
    operationId: OP, animalId: CALF, recordedAt: '2026-01-15T12:00:00.000Z', weightKg: 300, source: 'manual',
  }), WeightEntity.validate, WeightEntity.toSupabaseShape, 'animal_weight_records');
  writes.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe('S4: Edit Animal calf-to-dam link', () => {
  it('clears confirmed_bred and confirmed_bred_date on the dam, in one write', async () => {
    openAnimalSheet(getById('animals', CALF), OP, FARM);
    const panel = document.getElementById('ae-sheet-panel');
    panel.querySelector('[data-testid="edit-animal-dam-select"]').value = DAM;
    panel.querySelector('[data-testid="edit-animal-birth-date"]').value = '2026-03-15';
    [...panel.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    const dam = getById('animals', DAM);
    expect(dam.confirmedBred).toBe(false);
    expect(dam.confirmedBredDate).toBeNull();
    const damWrites = writes.filter(w => w.table === 'animals' && w.row.id === DAM);
    expect(damWrites).toHaveLength(1);
    expect(damWrites[0].row.confirmed_bred).toBe(false);
    expect(damWrites[0].row.confirmed_bred_date).toBeNull();
  });
});
