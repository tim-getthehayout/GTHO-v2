/** @file #540 Sr0 — S53: calving-sync A1/A2/A4 fill empty sire columns from the calving default; never the dam's sire. Synthetic ids. */
import { describe, it, expect, beforeEach } from 'vitest';
import { _reset, add, getAll, getById } from '../../src/data/store.js';
import * as Animal from '../../src/entities/animal.js';
import * as Calving from '../../src/entities/animal-calving-record.js';
import * as Class from '../../src/entities/animal-class.js';
import * as AiBull from '../../src/entities/ai-bull.js';
import * as Breeding from '../../src/entities/animal-breeding-record.js';
import { syncCalvingRecordForAnimal } from '../../src/features/animals/calving-sync.js';
import { backfillCalvingRecords } from '../../src/features/animals/backfill-calving-records.js';

const OP = 'op-540';
const put = (type, entity, data, table) => { const row = entity.create({ operationId: OP, ...data }); add(type, row, entity.validate, entity.toSupabaseShape, table); return row; };
const dam = (id, extra = {}) => put('animals', Animal, { id, sex: 'female', classId: 'cow', tagNum: id, ...extra }, 'animals');
const calf = (extra = {}) => put('animals', Animal, { id: 'calf1', sex: 'female', tagNum: 'C1', birthDate: '2026-11-26', ...extra }, 'animals');
const bred = (animalId, extra) => put('animalBreedingRecords', Breeding, { animalId, bredAt: '2026-02-16T10:00:00Z', method: 'bull', ...extra }, 'animal_breeding_records');
const recordFor = damId => getAll('animalCalvingRecords').find(r => r.damId === damId);

beforeEach(() => {
  _reset(); localStorage.clear();
  put('animalClasses', Class, { id: 'cow', name: 'Cow', role: 'cow', species: 'beef_cattle' }, 'animal_classes');
  put('animals', Animal, { id: 'bullB', sex: 'male', tagNum: 'B' }, 'animals');
  put('animals', Animal, { id: 'grandsire', sex: 'male', tagNum: 'G' }, 'animals');
});

describe('S53 calving-sync sire default', () => {
  it('A1 create: an empty calf gets the breeding-record sire on both rows; the dam is never written a sire', async () => {
    dam('damA', { sireAnimalId: 'grandsire' });
    bred('damA', { sireAnimalId: 'bullB' });
    calf();
    await syncCalvingRecordForAnimal({ before: null, after: { id: 'calf1', damId: 'damA', birthDate: '2026-11-26', sireAnimalId: null, sireAiBullId: null }, operationId: OP });
    expect(recordFor('damA')).toMatchObject({ sireAnimalId: 'bullB', sireAiBullId: null });
    expect(getById('animals', 'calf1')).toMatchObject({ sireAnimalId: 'bullB' });
    expect(getById('animals', 'damA').sireAnimalId).toBe('grandsire');
  });
  it('A1 create: a calf that already has a sire is not overwritten and the record takes the calf’s sire', async () => {
    dam('damA');
    bred('damA', { sireAnimalId: 'bullB' });
    calf({ sireAnimalId: 'grandsire' });
    await syncCalvingRecordForAnimal({ before: null, after: { id: 'calf1', damId: 'damA', birthDate: '2026-11-26', sireAnimalId: 'grandsire' }, operationId: OP });
    expect(getById('animals', 'calf1').sireAnimalId).toBe('grandsire');
    expect(recordFor('damA').sireAnimalId).toBe('grandsire');
  });
  it('A1 create with only the dam’s own sire available: both stay null', async () => {
    dam('damA', { sireAnimalId: 'grandsire' });
    calf();
    await syncCalvingRecordForAnimal({ before: null, after: { id: 'calf1', damId: 'damA', birthDate: '2026-11-26', sireAnimalId: null }, operationId: OP });
    expect(recordFor('damA')).toMatchObject({ sireAnimalId: null, sireAiBullId: null });
    expect(getById('animals', 'calf1').sireAnimalId).toBeNull();
  });
  it('A2 legacy move and A4 legacy birthdate change fill from the default (AI sire too)', async () => {
    dam('damA'); dam('damB');
    put('aiBulls', AiBull, { id: 'aiC', name: 'AI C' }, 'ai_bulls');
    bred('damB', { method: 'ai', sireAiBullId: 'aiC' });
    calf({ damId: 'damB' });
    await syncCalvingRecordForAnimal({ before: { damId: 'damA', birthDate: '2026-11-26' }, after: { id: 'calf1', damId: 'damB', birthDate: '2026-11-26', sireAnimalId: null, sireAiBullId: null }, operationId: OP });
    expect(recordFor('damB')).toMatchObject({ sireAnimalId: null, sireAiBullId: 'aiC' });

    _reset(); localStorage.clear();
    put('animalClasses', Class, { id: 'cow', name: 'Cow', role: 'cow', species: 'beef_cattle' }, 'animal_classes');
    put('animals', Animal, { id: 'bullB', sex: 'male', tagNum: 'B' }, 'animals');
    dam('damA');
    bred('damA', { sireAnimalId: 'bullB' });
    calf({ damId: 'damA' });
    await syncCalvingRecordForAnimal({ before: { damId: 'damA', birthDate: '2026-11-20' }, after: { id: 'calf1', damId: 'damA', birthDate: '2026-11-26', sireAnimalId: null, sireAiBullId: null }, operationId: OP });
    expect(recordFor('damA')).toMatchObject({ sireAnimalId: 'bullB' });
  });
  it('backfill (Settings tool) never applies the default', async () => {
    dam('damA');
    bred('damA', { sireAnimalId: 'bullB' });
    calf({ damId: 'damA' });
    await backfillCalvingRecords(OP);
    expect(recordFor('damA')).toMatchObject({ sireAnimalId: null, sireAiBullId: null });
  });
});
