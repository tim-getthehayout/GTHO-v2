/**
 * #643 Option A: Edit Animal refuses Delete when any child row points at the
 * animal, and a server foreign-key refusal puts the animal back instead of
 * retrying the delete.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Explicit held [76]: this file proves Delete is refused while certification capture is held.
vi.mock('../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    isCertificationCaptureReleased: (...args) => (args.length === 0
      ? actual.isCertificationCaptureReleased(76, [76])
      : actual.isCertificationCaptureReleased(...args)),
  };
});

const srv = vi.hoisted(() => ({
  deleteCalls: 0,
  deleteResult: { error: null, data: [] },
  fetchResult: { data: null, error: null },
  // Undo regression mode: child-row deletes finish 40 ms late, and an animals
  // delete is refused with 23503 while any child row of that lot still exists.
  undoMode: false,
  calls: [],
  children: new Map(),
  lotDeletes: [],
}));

vi.mock('../../src/data/supabase-client.js', () => {
  function builder(resultFn) {
    const self = {
      eq() { return self; },
      select() { return self; },
      maybeSingle() { return Promise.resolve(resultFn()); },
      abortSignal() { return self; },
      then(onFulfilled, onRejected) { return Promise.resolve(resultFn()).then(onFulfilled, onRejected); },
    };
    return self;
  }
  const supabase = {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 't', expires_at: Math.floor(Date.now() / 1000) + 3600 } },
        error: null,
      }),
    },
    from(table) {
      return {
        delete() {
          srv.deleteCalls += 1;
          const filters = {};
          const b = builder(() => srv.deleteResult);
          b.eq = (col, val) => { filters[col] = val; return b; };
          const plainThen = b.then;
          b.then = (onFulfilled, onRejected) => {
            if (!srv.undoMode) return plainThen(onFulfilled, onRejected);
            return undoDelete(table, filters.id).then(onFulfilled, onRejected);
          };
          return b;
        },
        select() { return builder(() => srv.fetchResult); },
        insert() { return builder(() => ({ error: null, data: null })); },
        upsert() { return builder(() => ({ error: null, data: null })); },
        update() { return builder(() => ({ error: null, data: [{ id: 'x' }] })); },
      };
    },
  };
  return { supabase };
});

import { _reset, init, add, getAll, getById, remove, setSyncAdapter } from '../../src/data/store.js';
import { CustomSync } from '../../src/data/custom-sync.js';
import { confirmPartialCompositeSplit, undoCompositeSplit } from '../../src/features/animals/split-heads.js';
import { confirmPartialBulkCull, undoPartialBulkCull } from '../../src/features/animals/cull-sheet.js';

const CHILD_TABLES = ['animal_weight_records', 'animal_group_memberships'];
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function undoDelete(table, id) {
  if (CHILD_TABLES.includes(table)) {
    await wait(40);
    srv.children.delete(table + ':' + id);
    srv.calls.push(table + ':deleted');
    return { error: null, data: [{ id }] };
  }
  if (table === 'animals') {
    const blocked = [...srv.children.values()].includes(id);
    srv.lotDeletes.push(blocked ? 'fk' : 'ok');
    srv.calls.push('animals:delete:' + (blocked ? 'fk' : 'ok'));
    return blocked
      ? { error: { code: '23503', message: 'fk' }, data: null }
      : { error: null, data: [{ id }] };
  }
  srv.calls.push(table + ':deleted');
  return { error: null, data: [{ id }] };
}
import { setLocale, t } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';
import { findAnimalChildRecords, openAnimalSheet } from '../../src/features/animals/index.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';
import * as BcsEntity from '../../src/entities/animal-bcs-score.js';
import * as TreatmentEntity from '../../src/entities/animal-treatment.js';
import * as BreedingEntity from '../../src/entities/animal-breeding-record.js';
import * as HeatEntity from '../../src/entities/animal-heat-record.js';
import * as CalvingEntity from '../../src/entities/animal-calving-record.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';
import * as TodoEntity from '../../src/entities/todo.js';
import * as NoteEntity from '../../src/entities/animal-note.js';
import * as LactationEntity from '../../src/entities/animal-lactation-period.js';

const OP = '00000000-0000-4000-8000-0000000000aa';
const FARM = '00000000-0000-4000-8000-0000000000bb';
const ANIMAL = '00000000-0000-4000-8000-0000000000c1';
const CHILD = '00000000-0000-4000-8000-0000000000c2';
const OTHER = '00000000-0000-4000-8000-0000000000ee';
const GROUP = '00000000-0000-4000-8000-0000000000d1';
const WHEN = '2026-06-01T15:00:00.000Z';

function put(entity, record, mod, table) {
  add(entity, record, mod.validate, mod.toSupabaseShape, table);
}

function seedAnimal() {
  put('operations', OperationEntity.create({ id: OP, name: 'Test Op', unitSystem: 'metric' }), OperationEntity, 'operations');
  put('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Home' }), FarmEntity, 'farms');
  put('animals', AnimalEntity.create({
    id: ANIMAL, operationId: OP, sex: 'female', tagNum: 'H-1', name: 'Daisy', active: true,
  }), AnimalEntity, 'animals');
}

function offspring(changes) {
  put('animals', AnimalEntity.create({
    id: CHILD, operationId: OP, sex: 'female', tagNum: 'C-1', name: 'Calf', active: false, cullDate: '2026-01-15',
    ...changes,
  }), AnimalEntity, 'animals');
}

const CHILD_CASES = [
  {
    label: 'animalGroupMemberships.animalId (ended membership on an archived group)',
    entity: 'animalGroupMemberships',
    field: 'animalId',
    seed() {
      put('groups', GroupEntity.create({
        id: GROUP, operationId: OP, name: 'Old herd', archivedAt: '2026-02-01T00:00:00.000Z',
      }), GroupEntity, 'groups');
      put('animalGroupMemberships', MembershipEntity.create({
        operationId: OP, animalId: ANIMAL, groupId: GROUP, dateJoined: '2026-01-01', dateLeft: '2026-02-01',
      }), MembershipEntity, 'animal_group_memberships');
    },
  },
  {
    label: 'animals.damId (culled offspring)',
    entity: 'animals',
    field: 'damId',
    seed() { offspring({ damId: ANIMAL }); },
  },
  {
    label: 'animals.sireAnimalId (culled offspring)',
    entity: 'animals',
    field: 'sireAnimalId',
    seed() { offspring({ sex: 'male', sireAnimalId: ANIMAL }); },
  },
  {
    label: 'animalBcsScores.animalId',
    entity: 'animalBcsScores',
    field: 'animalId',
    seed() {
      put('animalBcsScores', BcsEntity.create({
        operationId: OP, animalId: ANIMAL, scoredAt: WHEN, score: 5,
      }), BcsEntity, 'animal_bcs_scores');
    },
  },
  {
    label: 'animalTreatments.animalId',
    entity: 'animalTreatments',
    field: 'animalId',
    seed() {
      put('animalTreatments', TreatmentEntity.create({
        operationId: OP, animalId: ANIMAL, treatedAt: WHEN,
      }), TreatmentEntity, 'animal_treatments');
    },
  },
  {
    label: 'animalBreedingRecords.animalId (confirmed breeding)',
    entity: 'animalBreedingRecords',
    field: 'animalId',
    seed() {
      put('animalBreedingRecords', BreedingEntity.create({
        operationId: OP, animalId: ANIMAL, bredAt: WHEN, method: 'ai', confirmedDate: '2026-07-01',
      }), BreedingEntity, 'animal_breeding_records');
    },
  },
  {
    label: 'animalBreedingRecords.sireAnimalId',
    entity: 'animalBreedingRecords',
    field: 'sireAnimalId',
    seed() {
      put('animalBreedingRecords', BreedingEntity.create({
        operationId: OP, animalId: OTHER, bredAt: WHEN, method: 'bull', sireAnimalId: ANIMAL, confirmedDate: '2026-07-01',
      }), BreedingEntity, 'animal_breeding_records');
    },
  },
  {
    label: 'animalHeatRecords.animalId',
    entity: 'animalHeatRecords',
    field: 'animalId',
    seed() {
      put('animalHeatRecords', HeatEntity.create({
        operationId: OP, animalId: ANIMAL, observedAt: WHEN,
      }), HeatEntity, 'animal_heat_records');
    },
  },
  {
    label: 'animalCalvingRecords.damId (dried off)',
    entity: 'animalCalvingRecords',
    field: 'damId',
    seed() {
      put('animalCalvingRecords', CalvingEntity.create({
        operationId: OP, damId: ANIMAL, calvedAt: WHEN, driedOffDate: '2026-08-01',
      }), CalvingEntity, 'animal_calving_records');
    },
  },
  {
    label: 'animalCalvingRecords.calfId',
    entity: 'animalCalvingRecords',
    field: 'calfId',
    seed() {
      put('animalCalvingRecords', CalvingEntity.create({
        operationId: OP, damId: OTHER, calfId: ANIMAL, calvedAt: WHEN, driedOffDate: '2026-08-01',
      }), CalvingEntity, 'animal_calving_records');
    },
  },
  {
    label: 'animalCalvingRecords.sireAnimalId',
    entity: 'animalCalvingRecords',
    field: 'sireAnimalId',
    seed() {
      put('animalCalvingRecords', CalvingEntity.create({
        operationId: OP, damId: OTHER, sireAnimalId: ANIMAL, calvedAt: WHEN,
      }), CalvingEntity, 'animal_calving_records');
    },
  },
  {
    label: 'animalWeightRecords.animalId',
    entity: 'animalWeightRecords',
    field: 'animalId',
    seed() {
      put('animalWeightRecords', WeightEntity.create({
        operationId: OP, animalId: ANIMAL, recordedAt: WHEN, weightKg: 400, source: 'manual',
      }), WeightEntity, 'animal_weight_records');
    },
  },
  {
    label: 'todos.animalId (finished to-do)',
    entity: 'todos',
    field: 'animalId',
    seed() {
      put('todos', TodoEntity.create({
        operationId: OP, animalId: ANIMAL, title: 'Check feet', status: 'done',
      }), TodoEntity, 'todos');
    },
  },
  {
    label: 'animalNotes.animalId',
    entity: 'animalNotes',
    field: 'animalId',
    seed() {
      put('animalNotes', NoteEntity.create({
        operationId: OP, animalId: ANIMAL, notedAt: WHEN, note: 'Old limp',
      }), NoteEntity, 'animal_notes');
    },
  },
  {
    label: 'animalLactationPeriods.animalId (ended period)',
    entity: 'animalLactationPeriods',
    field: 'animalId',
    seed() {
      put('animalLactationPeriods', LactationEntity.create({
        operationId: OP, animalId: ANIMAL, headCount: 2, startDate: '2026-03-01', calvedOn: '2026-03-01', endDate: '2026-06-01',
      }), LactationEntity, 'animal_lactation_periods');
    },
  },
];

let queued;
let confirmMock;

function stubAdapter() {
  queued = [];
  setSyncAdapter({
    enqueueWrite(table, record, operation) {
      queued.push({ table, record, operation });
      return { result: Promise.resolve({ success: true, queued: true }), cancel() {} };
    },
    push() {},
    delete(table, id) { queued.push({ table, id, operation: 'delete' }); },
    pull() {},
    pullAll() {},
    isOnline() { return true; },
    getStatus() { return 'idle'; },
    onStatusChange() { return () => {}; },
  });
}

function openEdit() {
  openAnimalSheet(getById('animals', ANIMAL), OP, FARM);
}

function clickDelete() {
  const btn = document.querySelector('[data-testid="animal-delete-btn"]');
  expect(btn).toBeTruthy();
  btn.click();
}

function statusText() {
  return document.querySelector('[data-testid="animal-edit-status"]')?.textContent || '';
}

function sheetOpen() {
  const wrap = document.getElementById('ae-sheet-wrap');
  return !!(wrap && wrap.classList.contains('open'));
}

function expectBlocked() {
  const text = statusText();
  expect(text).toBe(t('animal.cannotDeleteHasRecords'));
  expect(text).toMatch(/Cull/);
  expect(text).not.toContain(ANIMAL);
  expect(text).not.toContain(CHILD);
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
  expect(text).not.toMatch(/animal_|_id\b|uuid/i);
  expect(confirmMock).not.toHaveBeenCalled();
  expect(getById('animals', ANIMAL)?.tagNum).toBe('H-1');
  expect(sheetOpen()).toBe(true);
  expect(queued.filter(row => row.operation === 'delete')).toEqual([]);
}

function queue() {
  return JSON.parse(localStorage.getItem('_sync_queue') || '[]');
}

function deadLetters() {
  return JSON.parse(localStorage.getItem('_dead_letter_queue') || '[]');
}

function makeSync() {
  const sync = new CustomSync();
  vi.spyOn(sync, 'isOnline').mockResolvedValue(true);
  vi.spyOn(sync, 'hasSession').mockResolvedValue(true);
  vi.spyOn(sync, 'scheduleFlush').mockImplementation(() => {});
  setSyncAdapter(sync);
  return sync;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setSyncAdapter(null);
  resetSheetScrollLock();
});

describe('Edit Animal delete', () => {
  beforeEach(() => {
    _reset();
    document.body.innerHTML = '';
    resetSheetScrollLock();
    setLocale('en', en);
    confirmMock = vi.fn(() => true);
    vi.stubGlobal('confirm', confirmMock);
    stubAdapter();
    seedAnimal();
  });

  it('deletes an animal with no child records after confirm, and closes the sheet', () => {
    expect(findAnimalChildRecords(ANIMAL)).toEqual([]);
    openEdit();
    expect(sheetOpen()).toBe(true);
    queued.length = 0;
    clickDelete();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(confirmMock).toHaveBeenCalledWith(t('animal.confirmDelete'));
    expect(t('animal.confirmDelete')).toBe('Delete this animal? This cannot be undone.');
    expect(getById('animals', ANIMAL)).toBeUndefined();
    expect(sheetOpen()).toBe(false);
    const deletes = queued.filter(row => row.operation === 'delete');
    expect(deletes).toHaveLength(1);
    expect(deletes[0].table).toBe('animals');
    expect(deletes[0].record.id).toBe(ANIMAL);
    expect(deletes[0].record.snapshot.id).toBe(ANIMAL);
    expect(deletes[0].record.snapshot.tagNum).toBe('H-1');
    expect(deletes[0].record.rejectOnFk).toBe(true);
  });

  it('leaves the animal in place when confirm is declined', () => {
    confirmMock.mockReturnValue(false);
    openEdit();
    clickDelete();
    expect(confirmMock).toHaveBeenCalledWith(t('animal.confirmDelete'));
    expect(getById('animals', ANIMAL)?.name).toBe('Daisy');
    expect(sheetOpen()).toBe(true);
    expect(queued.filter(row => row.operation === 'delete')).toEqual([]);
  });

  it.each(CHILD_CASES)('$label blocks delete', (spec) => {
    spec.seed();
    expect(findAnimalChildRecords(ANIMAL).some(hit => hit.entity === spec.entity && hit.field === spec.field)).toBe(true);
    openEdit();
    const status = document.querySelector('[data-testid="animal-edit-status"]');
    status.appendChild(document.createElement('span')).textContent = 'Name is required';
    clickDelete();
    expectBlocked();
    expect(status.textContent).not.toContain('Name is required');
  });
});

describe('server foreign-key refusal on a queued animal delete', () => {
  beforeEach(() => {
    localStorage.clear();
    _reset();
    document.body.replaceChildren();
    setLocale('en', en);
    srv.deleteCalls = 0;
    srv.deleteResult = { error: { code: '23503', message: 'violates foreign key constraint "animal_notes_animal_id_fkey" on table "animal_notes"' }, data: null };
    srv.fetchResult = { data: null, error: null };
  });

  it('drops the queued delete, restores the animal, and shows the Cull note', async () => {
    seedAnimal();
    const sync = makeSync();
    remove('animals', ANIMAL, 'animals', { rejectOnFk: true });
    expect(getById('animals', ANIMAL)).toBeUndefined();
    expect(queue()).toHaveLength(1);
    expect(queue()[0].table).toBe('animals');
    expect(queue()[0].record).toEqual({ id: ANIMAL });
    expect(queue()[0].snapshot.id).toBe(ANIMAL);
    expect(queue()[0].snapshot.tagNum).toBe('H-1');

    await sync.flush();

    expect(srv.deleteCalls).toBe(1);
    expect(queue()).toEqual([]);
    expect(deadLetters()).toEqual([]);
    expect(getById('animals', ANIMAL)?.tagNum).toBe('H-1');
    expect(getById('animals', ANIMAL)?.name).toBe('Daisy');
    const toast = document.querySelector('[data-testid="toast"]');
    expect(toast?.textContent).toBe(t('animal.cannotDeleteHasRecords'));
    expect(toast.textContent).toMatch(/Cull/);
    expect(toast.textContent).not.toContain('animal_notes');
    expect(toast.textContent).not.toContain(ANIMAL);

    await sync.flush();
    expect(srv.deleteCalls).toBe(1);

    _reset();
    init();
    expect(getById('animals', ANIMAL)?.tagNum).toBe('H-1');
    expect(queue()).toEqual([]);
  });

  it('restores from one fetched row when a legacy queue entry has no snapshot', async () => {
    seedAnimal();
    const sync = makeSync();
    remove('animals', ANIMAL, 'animals', { rejectOnFk: true });
    const entry = queue()[0];
    delete entry.snapshot;
    localStorage.setItem('_sync_queue', JSON.stringify([entry]));
    srv.deleteResult = { error: { code: 23503, message: 'fk' }, data: null };
    srv.fetchResult = {
      data: {
        id: ANIMAL,
        operation_id: OP,
        sex: 'female',
        is_bulk: false,
        tag_num: 'H-1',
        name: 'Daisy',
        active: true,
        confirmed_bred: false,
      },
      error: null,
    };

    await sync.flush();

    expect(srv.deleteCalls).toBe(1);
    expect(queue()).toEqual([]);
    expect(getById('animals', ANIMAL)?.name).toBe('Daisy');
    expect(getById('animals', ANIMAL)?.tagNum).toBe('H-1');
    expect(document.querySelector('[data-testid="toast"]')?.textContent).toBe(t('animal.cannotDeleteHasRecords'));
  });

  it('keeps rejectOnFk on the persisted queue entry so the backstop survives a reload', async () => {
    seedAnimal();
    makeSync();
    remove('animals', ANIMAL, 'animals', { rejectOnFk: true });
    expect(queue()).toHaveLength(1);
    expect(queue()[0].rejectOnFk).toBe(true);
    expect(queue()[0].record).toEqual({ id: ANIMAL });
  });

  it('retries a plain animals delete without rejectOnFk on 23503 (no drop, no restore, no toast)', async () => {
    seedAnimal();
    const sync = makeSync();
    remove('animals', ANIMAL, 'animals');
    expect(queue()).toHaveLength(1);
    expect(queue()[0].rejectOnFk).toBeUndefined();
    expect(queue()[0].snapshot).toBeUndefined();

    await sync.flush();

    expect(srv.deleteCalls).toBe(1);
    expect(queue()).toHaveLength(1);
    expect(queue()[0].attempts).toBe(1);
    expect(queue()[0].operation).toBe('delete');
    expect(queue()[0].table).toBe('animals');
    expect(getById('animals', ANIMAL)).toBeUndefined();
    expect(document.querySelector('[data-testid="toast"]')).toBeNull();

    srv.deleteResult = { error: null, data: [{ id: ANIMAL }] };
    await sync.flush();
    expect(srv.deleteCalls).toBe(2);
    expect(queue()).toEqual([]);
    expect(getById('animals', ANIMAL)).toBeUndefined();
    expect(document.querySelector('[data-testid="toast"]')).toBeNull();
  });

  it('retries a legacy queue entry that has a snapshot but no rejectOnFk on 23503', async () => {
    seedAnimal();
    const sync = makeSync();
    const snapshot = getById('animals', ANIMAL);
    remove('animals', ANIMAL, 'animals');
    const entry = { ...queue()[0], snapshot };
    localStorage.setItem('_sync_queue', JSON.stringify([entry]));

    await sync.flush();

    expect(queue()).toHaveLength(1);
    expect(queue()[0].attempts).toBe(1);
    expect(getById('animals', ANIMAL)).toBeUndefined();
    expect(document.querySelector('[data-testid="toast"]')).toBeNull();
  });

  it('still retries a non-23503 error and leaves the animal deleted locally', async () => {
    seedAnimal();
    const sync = makeSync();
    srv.deleteResult = { error: { code: '08006', message: 'connection failure' }, data: null };
    remove('animals', ANIMAL, 'animals', { rejectOnFk: true });

    await sync.flush();

    expect(srv.deleteCalls).toBe(1);
    expect(getById('animals', ANIMAL)).toBeUndefined();
    expect(queue()).toHaveLength(1);
    expect(queue()[0].attempts).toBe(1);
    expect(queue()[0].operation).toBe('delete');
    expect(queue()[0].table).toBe('animals');
    expect(queue()[0].snapshot.id).toBe(ANIMAL);
    expect(deadLetters()).toEqual([]);
    expect(document.querySelector('[data-testid="toast"]')).toBeNull();
  });
});

// B1 (PR #782 review): split undo and partial-cull undo delete the lot's child
// rows and then the lot in the same flush. When a child delete finishes after
// the lot delete reaches the server, Postgres answers 23503. Those undo deletes
// are plain animals deletes (no rejectOnFk), so they must keep retrying.
const U_OP = '00000000-0000-0000-0000-0000000000aa';
const U_COMPOSITE = '00000000-0000-0000-0000-0000000000bb';
const U_GROUP_A = '00000000-0000-0000-0000-0000000000c1';
const U_GROUP_B = '00000000-0000-0000-0000-0000000000c2';
const U_FARM = '00000000-0000-0000-0000-0000000000f1';
const U_CLASS = '00000000-0000-0000-0000-0000000000e1';

function seedUndoComposite() {
  put('operations', OperationEntity.create({ id: U_OP, name: 'Undo Op', unitSystem: 'metric' }), OperationEntity, 'operations');
  add('groups', GroupEntity.create({ id: U_GROUP_A, operationId: U_OP, farmId: U_FARM, name: 'Breeding', color: '#090' }), GroupEntity.validate);
  add('groups', GroupEntity.create({ id: U_GROUP_B, operationId: U_OP, farmId: U_FARM, name: 'Yearlings', color: '#00a' }), GroupEntity.validate);
  add('animals', AnimalEntity.create({
    id: U_COMPOSITE, operationId: U_OP, classId: U_CLASS, name: 'Heifer lot', sex: 'female',
    isBulk: true, bulkHeadCount: 10, active: true,
  }), AnimalEntity.validate);
  add('animalGroupMemberships', MembershipEntity.create({
    id: 'mem-comp', operationId: U_OP, animalId: U_COMPOSITE, groupId: U_GROUP_A, dateJoined: '2026-01-01',
  }), MembershipEntity.validate);
  add('animalWeightRecords', WeightEntity.create({
    id: 'wt-comp', operationId: U_OP, animalId: U_COMPOSITE,
    recordedAt: '2026-01-15T12:00:00.000Z', weightKg: 5000, source: 'manual',
  }), WeightEntity.validate);
}

/** Server still holds every child row that is local now, keyed to its animal. */
function serverHoldsLocalChildren() {
  const map = new Map();
  for (const w of getAll('animalWeightRecords')) map.set('animal_weight_records:' + w.id, w.animalId);
  for (const m of getAll('animalGroupMemberships')) map.set('animal_group_memberships:' + m.id, m.animalId);
  return map;
}

async function expectUndoRetriesThenDeletes(sync, lotId) {
  const lotDeletes = () => queue().filter(q => q.table === 'animals' && q.operation === 'delete' && q.record.id === lotId);

  await sync.flush();
  expect(srv.lotDeletes[0]).toBe('fk');
  expect(getById('animals', lotId)).toBeUndefined();
  expect(lotDeletes()).toHaveLength(1);
  expect(lotDeletes()[0].attempts).toBe(1);
  expect(lotDeletes()[0].rejectOnFk).toBeUndefined();
  expect(lotDeletes()[0].snapshot).toBeUndefined();
  expect(document.querySelector('[data-testid="toast"]')).toBeNull();

  await sync.flush();
  expect(srv.lotDeletes).toEqual(['fk', 'ok']);
  expect(queue()).toEqual([]);
  expect(getById('animals', lotId)).toBeUndefined();
  expect(document.querySelector('[data-testid="toast"]')).toBeNull();
}

describe('undo animal deletes keep retrying a 23503 from child rows in the same flush (B1)', () => {
  beforeEach(() => {
    localStorage.clear();
    _reset();
    document.body.replaceChildren();
    setLocale('en', en);
    srv.undoMode = false;
    srv.calls = [];
    srv.lotDeletes = [];
    srv.children = new Map();
    seedUndoComposite();
  });

  afterEach(() => { srv.undoMode = false; });

  it('undoCompositeSplit: lot delete is refused on flush 1, retried, and succeeds on flush 2', async () => {
    const result = confirmPartialCompositeSplit({
      sourceAnimal: getById('animals', U_COMPOSITE),
      sourceGroupId: U_GROUP_A,
      targetGroupId: U_GROUP_B,
      headsToSplit: 4,
      splitDate: '2026-11-20',
      notes: null,
      operationId: U_OP,
      runWindowSplits: false,
    });
    const lotId = result.newAnimalId;
    expect(getById('animals', lotId)).toBeTruthy();
    srv.children = serverHoldsLocalChildren();
    expect([...srv.children.values()]).toContain(lotId);

    const sync = makeSync();
    srv.undoMode = true;
    expect(undoCompositeSplit(result.undo)).toBe(true);
    expect(getById('animals', lotId)).toBeUndefined();
    const queuedDeletes = queue().filter(q => q.operation === 'delete').map(q => q.table);
    expect(queuedDeletes).toContain('animal_group_memberships');
    expect(queuedDeletes.indexOf('animals')).toBeGreaterThan(queuedDeletes.indexOf('animal_group_memberships'));

    await expectUndoRetriesThenDeletes(sync, lotId);
  });

  it('undoPartialBulkCull: lot delete is refused on flush 1, retried, and succeeds on flush 2', async () => {
    const result = confirmPartialBulkCull({
      animal: getById('animals', U_COMPOSITE),
      cullDate: '2026-11-20',
      cullReason: 'Sold',
      cullNotes: null,
      headsToCull: 4,
      operationId: U_OP,
    });
    const lotId = result.culledLotId;
    expect(getById('animals', lotId)).toBeTruthy();
    srv.children = serverHoldsLocalChildren();
    expect([...srv.children.values()]).toContain(lotId);

    const sync = makeSync();
    srv.undoMode = true;
    expect(undoPartialBulkCull(result.undo)).toBe(true);
    expect(getById('animals', lotId)).toBeUndefined();
    const queuedDeletes = queue().filter(q => q.operation === 'delete').map(q => q.table);
    expect(queuedDeletes).toContain('animal_weight_records');
    expect(queuedDeletes.indexOf('animals')).toBeGreaterThan(queuedDeletes.indexOf('animal_weight_records'));

    await expectUndoRetriesThenDeletes(sync, lotId);
  });
});
