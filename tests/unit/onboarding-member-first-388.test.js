/** #388 I.3: onboarding confirms operations, then the owner member, before any other send. */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const session = vi.hoisted(() => ({
  user: { id: '00000000-0000-4000-8000-000000003881', email: 'owner@example.test' },
}));
vi.mock('../../src/features/auth/session.js', () => ({ getUser: () => session.user }));

import { _reset, getAll, init, setSyncAdapter, update } from '../../src/data/store.js';
import { executeOnboarding, renderOnboarding } from '../../src/features/onboarding/index.js';
import { bindOnboardingHeldRelease, holdOnboardingWrites, readOnboardingHeld, releaseHeldIfReady, ONBOARDING_HELD_KEY } from '../../src/features/onboarding/held-sync.js';
import { markEntries, ackMark } from '../../src/data/unacked.js';
import { add } from '../../src/data/store.js';
import { create as createOperation, validate as validateOperation, toOnboardingSupabaseShape as opToSb } from '../../src/entities/operation.js';
import { create as createFarm, validate as validateFarm, toSupabaseShape as farmToSb } from '../../src/entities/farm.js';
import { create as createFarmSetting, validate as validateFarmSetting, toSupabaseShape as fsToSb } from '../../src/entities/farm-setting.js';
import { isArchivedMetricsSettingReleased } from '../../src/features/settings/report-preferences.js';
import { create as createOpMember, validate as validateOpMember, toSupabaseShape as memberToSb } from '../../src/entities/operation-member.js';
import { create as createUserPref, validate as validateUserPref, toSupabaseShape as prefToSb } from '../../src/entities/user-preference.js';
import { create as createAnimalClass, validate as validateAnimalClass, toSupabaseShape as classToSb } from '../../src/entities/animal-class.js';
import { create as createTreatmentCat, validate as validateTreatmentCat, toSupabaseShape as treatCatToSb } from '../../src/entities/treatment-category.js';
import { create as createInputProductCat, validate as validateInputProductCat, toSupabaseShape as prodCatToSb } from '../../src/entities/input-product-category.js';
import { create as createForageType, validate as validateForageType, toSupabaseShape as forageToSb } from '../../src/entities/forage-type.js';
import {
  ANIMAL_CLASSES_BY_SPECIES,
  DEFAULT_TREATMENT_CATEGORIES,
  DEFAULT_INPUT_PRODUCT_CATEGORIES,
  DEFAULT_FORAGE_TYPES,
} from '../../src/features/onboarding/seed-data.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { fill } from './manual-entry-helpers.js';

const CALLER_ID = '00000000-0000-4000-8000-000000003881';
const LATER_TABLES = new Set([
  'farms',
  'farm_settings',
  'user_preferences',
  'animal_classes',
  'treatment_categories',
  'input_product_categories',
  'forage_types',
]);

const WIZARD = {
  operationName: 'Test Operation 388',
  timezone: 'UTC',
  unitSystem: 'imperial',
  farmName: 'Home Farm',
  farmArea: '',
  species: ['beef_cattle'],
};

/** Refuses later tables unless the member row was already acked when enqueueWrite was called. */
function memberGatedAdapter({ refuseMember = false } = {}) {
  let memberAcked = false;
  const sent = [];
  const refused = [];
  return {
    sent,
    refused,
    isMemberAcked: () => memberAcked,
    enqueueWrite(table, record, operation) {
      const allowed = table === 'operations'
        || (!refuseMember && (table === 'operation_members' || memberAcked));
      const result = new Promise(resolve => {
        queueMicrotask(() => {
          if (!allowed) {
            refused.push({ table, operation, id: record.id });
            resolve({ id: record.id, success: false, error: 'rls-member-required' });
            return;
          }
          sent.push({ table, operation, record });
          if (table === 'operation_members') memberAcked = true;
          resolve({ id: record.id, success: true });
        });
      });
      return { entries: [], result, cancel() {} };
    },
  };
}


/** Queueing member-gated adapter: offline enqueue settles as queued, flush
 *  sends up to `concurrency` rows in flight (CustomSync uses 6). Unacked marks
 *  and `_sync_queue` / `_dead_letter_queue` are persisted so a reload can
 *  keep the hold. */
function memberGatedQueuedAdapter({ online = true, refuseMember = false, concurrency = 6 } = {}) {
  const sent = [];
  const refused = [];
  const state = { online, refuseMember, memberAcked: false, operationsAcked: false, status: 'idle' };
  const waiters = new Map();

  const readQueue = () => {
    try {
      const list = JSON.parse(localStorage.getItem('_sync_queue') || '[]');
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  };
  const writeQueue = (queue) => { localStorage.setItem('_sync_queue', JSON.stringify(queue)); };
  const readLetters = () => {
    try {
      const list = JSON.parse(localStorage.getItem('_dead_letter_queue') || '[]');
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  };
  const writeLetters = (letters) => { localStorage.setItem('_dead_letter_queue', JSON.stringify(letters)); };

  function settle(id, outcome) {
    const list = waiters.get(id);
    if (!list) return;
    waiters.delete(id);
    for (const resolve of list) resolve({ id, ...outcome });
  }

  function sendOne(entry) {
    const operationsAckedAtCall = state.operationsAcked;
    const memberAckedAtCall = state.memberAcked;
    const allowed = entry.table === 'operations'
      || (entry.table === 'operation_members'
        ? (!state.refuseMember && state.operationsAcked)
        : state.memberAcked);
    if (!allowed) {
      refused.push({ table: entry.table, operation: entry.operation, id: entry.id, memberAckedAtCall, operationsAckedAtCall });
      writeLetters([...readLetters(), { id: entry.id, table: entry.table, record: entry.record, operation: entry.operation, error: state.operationsAcked ? 'rls-member-required' : 'fk-operations-required' }]);
      writeQueue(readQueue().filter(queued => queued.id !== entry.id));
      state.status = 'error';
      settle(entry.id, { success: false, error: state.operationsAcked ? 'rls-member-required' : 'fk-operations-required' });
      return;
    }
    sent.push({ table: entry.table, operation: entry.operation, record: entry.record, memberAckedAtCall, operationsAckedAtCall });
    if (entry.table === 'operations') state.operationsAcked = true;
    if (entry.table === 'operation_members') state.memberAcked = true;
    ackMark(entry.table, entry.id, entry.record?.updated_at || entry.record?.updatedAt || null, entry.enqueued_at || null, true);
    writeQueue(readQueue().filter(queued => queued.id !== entry.id));
    settle(entry.id, { success: true });
  }

  const adapter = {
    sent,
    refused,
    concurrency,
    isMemberAcked: () => state.memberAcked,
    getStatus: () => state.status,
    get online() { return state.online; },
    set online(value) { state.online = value; },
    set refuseMember(value) { state.refuseMember = value; },
    enqueueWrite(table, record, operation = 'insert') {
      const entry = {
        id: record.id,
        table,
        record,
        operation,
        enqueued_at: new Date().toISOString(),
        attempts: 0,
        errors: [],
      };
      writeQueue([...readQueue(), entry]);
      markEntries([entry]);
      const result = new Promise(resolve => {
        const list = waiters.get(record.id) || [];
        list.push(resolve);
        waiters.set(record.id, list);
      });
      if (!state.online) {
        queueMicrotask(() => settle(record.id, { success: true, queued: true }));
      }
      return { entries: [entry], result, cancel() {} };
    },
    async flush() {
      if (!state.online) return;
      const snapshot = readQueue();
      for (let i = 0; i < snapshot.length; i += concurrency) {
        const batch = snapshot.slice(i, i + concurrency);
        await Promise.all(batch.map(entry => Promise.resolve().then(() => sendOne(entry))));
      }
    },
    scheduleFlush() {
      if (state.online) Promise.resolve().then(() => adapter.flush());
    },
  };
  return adapter;
}

/**
 * Pre-change order (farms and farm_settings before the member row, no confirm
 * await). Kept as a reverted copy so AC4 stays in the suite.
 */
async function executeOnboardingOldOrder(data) {
  const user = session.user;
  const userId = user?.id ?? crypto.randomUUID();
  const operation = createOperation({
    name: data.operationName,
    timezone: data.timezone,
    unitSystem: data.unitSystem,
  });
  add('operations', operation, validateOperation, opToSb, 'operations');
  const farm = createFarm({
    operationId: operation.id,
    name: data.farmName,
    areaHectares: data.farmArea ? parseFloat(data.farmArea) : null,
  });
  add('farms', farm, validateFarm, farmToSb, 'farms');
  const farmSettings = createFarmSetting({
    farmId: farm.id,
    operationId: operation.id,
    includeArchivedLocationsInMetrics: isArchivedMetricsSettingReleased() ? true : null,
  });
  add('farmSettings', farmSettings, validateFarmSetting, fsToSb, 'farm_settings');
  const member = createOpMember({
    operationId: operation.id,
    userId,
    displayName: user?.email?.split('@')[0] || 'Owner',
    email: user?.email || '',
    role: 'owner',
    acceptedAt: new Date().toISOString(),
  });
  add('operationMembers', member, validateOpMember, memberToSb, 'operation_members');
  const prefs = createUserPref({ operationId: operation.id, userId });
  add('userPreferences', prefs, validateUserPref, prefToSb, 'user_preferences');
  for (const species of data.species) {
    for (const cls of ANIMAL_CLASSES_BY_SPECIES[species] || []) {
      add('animalClasses', createAnimalClass({
        operationId: operation.id,
        name: cls.name,
        species,
        role: cls.role,
        defaultWeightKg: cls.defaultWeightKg,
        dmiPct: cls.dmiPct,
        dmiPctLactating: cls.dmiPctLactating,
        excretionNRate: cls.excretionNRate,
        excretionPRate: cls.excretionPRate,
        excretionKRate: cls.excretionKRate,
        weaningAgeDays: cls.weaningAgeDays,
      }), validateAnimalClass, classToSb, 'animal_classes');
    }
  }
  for (const name of DEFAULT_TREATMENT_CATEGORIES) {
    add('treatmentCategories', createTreatmentCat({
      operationId: operation.id, name, isDefault: true,
    }), validateTreatmentCat, treatCatToSb, 'treatment_categories');
  }
  for (const name of DEFAULT_INPUT_PRODUCT_CATEGORIES) {
    add('inputProductCategories', createInputProductCat({
      operationId: operation.id, name, isDefault: true,
    }), validateInputProductCat, prodCatToSb, 'input_product_categories');
  }
  for (const ft of DEFAULT_FORAGE_TYPES) {
    add('forageTypes', createForageType({
      operationId: operation.id,
      name: ft.name,
      dmPct: ft.dmPct,
      dmKgPerCmPerHa: ft.dmKgPerCmPerHa,
      minResidualHeightCm: ft.minResidualHeightCm,
      utilizationPct: ft.utilizationPct,
      isSeeded: true,
    }), validateForageType, forageToSb, 'forage_types');
  }
}

function laterSentBeforeMemberAck(adapter) {
  return adapter.refused.filter(row => LATER_TABLES.has(row.table));
}

beforeEach(() => {
  session.user = { id: CALLER_ID, email: 'owner@example.test' };
  localStorage.clear();
  _reset();
  init();
  document.body.replaceChildren();
  setLocale('en', en);
});
afterEach(() => { setSyncAdapter(null); vi.restoreAllMocks(); });

describe('onboarding member-first sync (#388)', () => {
  it('the pre-change order is refused: farm-scoped rows are sent before the member is acked', async () => {
    const adapter = memberGatedAdapter();
    setSyncAdapter(adapter);
    await executeOnboardingOldOrder(WIZARD);
    await vi.waitFor(() => expect(adapter.sent.some(row => row.table === 'operation_members') || adapter.refused.length > 0).toBe(true));
    const refusedTables = laterSentBeforeMemberAck(adapter).map(row => row.table);
    expect(refusedTables).toEqual(expect.arrayContaining(['farms', 'farm_settings']));
    expect(refusedTables).not.toHaveLength(0);
  });

  it('the new order confirms the owner member before any later row is sent, with zero refusals', async () => {
    const adapter = memberGatedAdapter();
    setSyncAdapter(adapter);
    await executeOnboarding(WIZARD);
    await vi.waitFor(() => expect(adapter.sent.some(row => LATER_TABLES.has(row.table))).toBe(true));

    expect(adapter.refused).toEqual([]);
    expect(adapter.sent[0].table).toBe('operations');
    expect(adapter.sent[1].table).toBe('operation_members');
    const later = adapter.sent.filter(row => LATER_TABLES.has(row.table));
    expect(later.map(row => row.table)).toEqual(expect.arrayContaining([...LATER_TABLES]));
    expect(adapter.sent.every(row => row.operation === 'insert')).toBe(true);

    const member = getAll('operationMembers')[0];
    expect(member).toMatchObject({ userId: CALLER_ID, role: 'owner' });
    expect(member.acceptedAt).toBeTruthy();
    expect(getAll('operations')).toHaveLength(1);
    expect(getAll('farms')).toHaveLength(1);
    expect(getAll('farmSettings')).toHaveLength(1);
    expect(getAll('userPreferences')).toHaveLength(1);
    expect(getAll('animalClasses').length).toBeGreaterThan(0);
  });

  it('does not send farm-scoped rows when the member confirm is refused', async () => {
    const adapter = memberGatedAdapter({ refuseMember: true });
    setSyncAdapter(adapter);
    await expect(executeOnboarding(WIZARD)).rejects.toThrow('rls-member-required');
    expect(adapter.sent.map(row => row.table)).toEqual(['operations']);
    expect(adapter.refused.some(row => row.table === 'operation_members')).toBe(true);
    expect(adapter.sent.some(row => LATER_TABLES.has(row.table))).toBe(false);
    expect(getAll('farms')).toHaveLength(0);
    expect(getAll('userPreferences')).toHaveLength(0);
  });

  it('requires the signed-in caller id (bootstrap owner rule)', async () => {
    session.user = null;
    setSyncAdapter(memberGatedAdapter());
    await expect(executeOnboarding(WIZARD)).rejects.toThrow('onboarding-requires-signed-in-user');
    expect(getAll('operations')).toHaveLength(0);
    expect(getAll('operationMembers')).toHaveLength(0);
  });

  it('the confirm button waits for the new order and then completes', async () => {
    const adapter = memberGatedAdapter();
    setSyncAdapter(adapter);
    const root = document.createElement('main');
    document.body.append(root);
    const done = vi.fn();
    renderOnboarding(root, done);
    fill(root, '[data-testid="onboarding-operation-name"]', WIZARD.operationName);
    root.querySelector('[data-testid="onboarding-next-1"]').click();
    fill(root, '[data-testid="onboarding-farm-name"]', WIZARD.farmName);
    root.querySelector('[data-testid="onboarding-next-2"]').click();
    root.querySelector('[data-testid="onboarding-species-beef_cattle"]').click();
    root.querySelector('[data-testid="onboarding-next-3"]').click();
    // Schema 69 released: the "About you" step (4) comes before the review; answer it (no signup metadata here).
    const pickProfile = (id, v) => { const s = root.querySelector(`[data-testid="${id}"]`); s.value = v; s.dispatchEvent(new Event('change')); };
    const nameInput = root.querySelector('[data-testid="profile-full-name"]');
    if (nameInput) { nameInput.value = 'Ann Lee'; nameInput.dispatchEvent(new Event('input')); pickProfile('profile-country', 'IE'); }
    pickProfile('profile-how-heard', 'friend');
    pickProfile('profile-intended-use', 'own_farm');
    pickProfile('profile-herd-size', '25_100');
    root.querySelector('[data-testid="onboarding-next-profile"]').click();
    root.querySelector('[data-testid="onboarding-confirm"]').click();
    await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(adapter.refused).toEqual([]);
    expect(adapter.sent[0].table).toBe('operations');
    expect(adapter.sent[1].table).toBe('operation_members');
    expect(getAll('operationMembers')[0].userId).toBe(CALLER_ID);
  });

  it('offline onboarding then a flush at concurrency 6 sends operations, then member, then the rest', async () => {
    const adapter = memberGatedQueuedAdapter({ online: false, concurrency: 6 });
    setSyncAdapter(adapter);
    await executeOnboarding(WIZARD);
    const held = readOnboardingHeld();
    const memberId = getAll('operationMembers')[0].id;
    expect(held?.memberId).toBe(memberId);
    expect(held.awaiting).toEqual({ table: 'operations', id: getAll('operations')[0].id });
    expect(new Set(held.entries.map(row => row.table))).toEqual(new Set(['operation_members', ...LATER_TABLES]));
    expect(held.entries.every(row => row.operation === 'insert')).toBe(true);
    expect(JSON.parse(localStorage.getItem('_sync_queue') || '[]').map(row => row.table)).toEqual(['operations']);
    expect(getAll('farms')).toHaveLength(1);
    expect(adapter.sent).toEqual([]);

    adapter.online = true;
    bindOnboardingHeldRelease(adapter);
    await adapter.flush();
    await vi.waitFor(() => expect(adapter.sent.some(row => LATER_TABLES.has(row.table))).toBe(true));

    expect(adapter.refused).toEqual([]);
    expect(adapter.sent[0].table).toBe('operations');
    expect(adapter.sent[1].table).toBe('operation_members');
    expect(adapter.sent[1].operationsAckedAtCall).toBe(true);
    const later = adapter.sent.filter(row => LATER_TABLES.has(row.table));
    expect(later.map(row => row.table)).toEqual(expect.arrayContaining([...LATER_TABLES]));
    expect(later.every(row => row.memberAckedAtCall === true)).toBe(true);
    expect(later.every(row => row.operation === 'insert')).toBe(true);
    const memberIndex = adapter.sent.findIndex(row => row.table === 'operation_members');
    const firstLaterIndex = adapter.sent.findIndex(row => LATER_TABLES.has(row.table));
    expect(memberIndex).toBeGreaterThan(0);
    expect(firstLaterIndex).toBeGreaterThan(memberIndex);
    expect(readOnboardingHeld()).toBeNull();
  });

  it('a reload between enqueue and flush keeps the hold', async () => {
    const adapter = memberGatedQueuedAdapter({ online: false, concurrency: 6 });
    setSyncAdapter(adapter);
    await executeOnboarding(WIZARD);
    const memberId = getAll('operationMembers')[0].id;
    const heldBefore = readOnboardingHeld();
    expect(heldBefore?.memberId).toBe(memberId);
    expect(heldBefore.awaiting.table).toBe('operations');
    expect(heldBefore.entries.some(row => row.table === 'operation_members' && row.id === memberId)).toBe(true);
    expect(heldBefore.entries.length).toBeGreaterThan(1);

    _reset();
    init();
    const reloaded = memberGatedQueuedAdapter({ online: true, concurrency: 6 });
    setSyncAdapter(reloaded);
    bindOnboardingHeldRelease(reloaded);
    expect(readOnboardingHeld()?.memberId).toBe(memberId);
    expect(readOnboardingHeld().entries).toHaveLength(heldBefore.entries.length);
    expect(reloaded.sent).toEqual([]);
    expect(getAll('farms')).toHaveLength(1);
    expect(getAll('operationMembers')[0].id).toBe(memberId);

    await reloaded.flush();
    await vi.waitFor(() => expect(reloaded.sent.some(row => LATER_TABLES.has(row.table))).toBe(true));
    expect(reloaded.refused).toEqual([]);
    expect(reloaded.sent.filter(row => LATER_TABLES.has(row.table)).every(row => row.memberAckedAtCall === true)).toBe(true);
    expect(readOnboardingHeld()).toBeNull();
  });

  it('a refused member flush leaves held rows unsent and surfaces the sync-error path', async () => {
    const adapter = memberGatedQueuedAdapter({ online: false, concurrency: 6 });
    setSyncAdapter(adapter);
    await executeOnboarding(WIZARD);
    expect(readOnboardingHeld()?.entries.length).toBeGreaterThan(0);

    adapter.online = true;
    adapter.refuseMember = true;
    bindOnboardingHeldRelease(adapter);
    await adapter.flush();
    await vi.waitFor(() => expect(adapter.refused.some(row => row.table === 'operation_members')).toBe(true));

    expect(readOnboardingHeld()?.entries.length).toBeGreaterThan(0);
    expect(new Set(readOnboardingHeld().entries.map(row => row.table))).toEqual(LATER_TABLES);
    expect(adapter.sent.map(row => row.table)).toEqual(['operations']);
    expect(adapter.sent.some(row => LATER_TABLES.has(row.table))).toBe(false);
    expect(adapter.refused.some(row => row.table === 'operation_members')).toBe(true);
    expect(JSON.parse(localStorage.getItem('_dead_letter_queue') || '[]').some(row => row.table === 'operation_members')).toBe(true);
    expect(adapter.getStatus()).toBe('error');
    expect(localStorage.getItem(ONBOARDING_HELD_KEY)).toBeTruthy();
  });


  it('editing a held farm releases one insert with the edited values and no dead-letter', async () => {
    const adapter = memberGatedQueuedAdapter({ online: false, concurrency: 6 });
    setSyncAdapter(adapter);
    await executeOnboarding(WIZARD);
    const farm = getAll('farms')[0];
    update('farms', farm.id, { name: 'Renamed Farm' }, validateFarm, farmToSb, 'farms');
    expect(getAll('farms')[0].name).toBe('Renamed Farm');
    expect(JSON.parse(localStorage.getItem('_sync_queue') || '[]').some(row => row.table === 'farms')).toBe(false);

    adapter.online = true;
    bindOnboardingHeldRelease(adapter);
    await adapter.flush();
    await vi.waitFor(() => expect(adapter.sent.some(row => row.table === 'farms')).toBe(true));

    const farmSends = adapter.sent.filter(row => row.table === 'farms');
    expect(farmSends).toHaveLength(1);
    expect(farmSends[0].operation).toBe('insert');
    expect(farmSends[0].record.name).toBe('Renamed Farm');
    expect(JSON.parse(localStorage.getItem('_dead_letter_queue') || '[]')).toEqual([]);
    expect(adapter.refused).toEqual([]);
    expect(readOnboardingHeld()).toBeNull();
  });

  it('enqueue throwing mid-release restores the hold', async () => {
    const adapter = memberGatedQueuedAdapter({ online: false, concurrency: 6 });
    setSyncAdapter(adapter);
    await executeOnboarding(WIZARD);
    const held = readOnboardingHeld();
    holdOnboardingWrites({
      memberId: held.memberId,
      awaiting: { table: 'operation_members', id: held.memberId },
      stages: [held.stages[1]],
    });
    const rawBefore = localStorage.getItem(ONBOARDING_HELD_KEY);
    let calls = 0;
    const boom = {
      enqueueWrite() {
        calls += 1;
        if (calls >= 2) throw new Error('enqueue-boom');
        return { entries: [], result: Promise.resolve({ success: true }), cancel() {} };
      },
    };
    expect(() => releaseHeldIfReady(boom)).toThrow('enqueue-boom');
    expect(localStorage.getItem(ONBOARDING_HELD_KEY)).toBe(rawBefore);
    expect(calls).toBe(2);
  });

  it('a failed confirm then retry reuses the existing local operation', async () => {
    const adapter = memberGatedAdapter({ refuseMember: true });
    setSyncAdapter(adapter);
    await expect(executeOnboarding(WIZARD)).rejects.toThrow('rls-member-required');
    expect(getAll('operations')).toHaveLength(1);
    const opId = getAll('operations')[0].id;

    const retry = memberGatedAdapter();
    setSyncAdapter(retry);
    await executeOnboarding(WIZARD);
    expect(getAll('operations')).toHaveLength(1);
    expect(getAll('operations')[0].id).toBe(opId);
    expect(getAll('operationMembers')).toHaveLength(1);
    expect(getAll('farms')).toHaveLength(1);
    await vi.waitFor(() => expect(retry.sent.some(row => LATER_TABLES.has(row.table))).toBe(true));
    expect(retry.refused).toEqual([]);
    expect(retry.sent[0].table).toBe('operation_members');
  });
});

describe('first-run insert order (AC6)', () => {

  const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
  const farmScopedAdds = [
    "add('farms'",
    "add('farmSettings'",
    "add('userPreferences'",
    "add('animalClasses'",
    "add('treatmentCategories'",
    "add('inputProductCategories'",
    "add('forageTypes'",
    "addAndAwaitQueue('farms'",
    "addAndAwaitQueue('farmSettings'",
    "addAndAwaitQueue('userPreferences'",
    "addAndAwaitQueue('animalClasses'",
    "addAndAwaitQueue('treatmentCategories'",
    "addAndAwaitQueue('inputProductCategories'",
    "addAndAwaitQueue('forageTypes'",
  ];

  function walk(dir, acc = []) {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full, acc);
      else if (name.endsWith('.js')) acc.push(full);
    }
    return acc;
  }

  it('executeOnboarding awaits operations, then the owner member, before any later add', () => {
    const src = readFileSync(path.join(srcRoot, 'features/onboarding/index.js'), 'utf8');
    const body = src.slice(src.indexOf('export async function executeOnboarding'));
    const opAt = body.indexOf("addAndAwaitQueue('operations'");
    const memberAt = body.indexOf("addAndAwaitQueue('operationMembers'");
    expect(opAt).toBeGreaterThan(-1);
    expect(memberAt).toBeGreaterThan(opAt);
    for (const needle of [
      "addLater('farms'",
      "addLater('farmSettings'",
      "addLater('userPreferences'",
      "addLater('animalClasses'",
      "addLater('treatmentCategories'",
      "addLater('inputProductCategories'",
      "addLater('forageTypes'",
    ]) {
      const at = body.indexOf(needle);
      expect(at, needle).toBeGreaterThan(memberAt);
    }
    expect(body).toContain('holdOnboardingWrites');
    expect(body).not.toMatch(/user\?\.id \?\? crypto\.randomUUID\(\)/);
  });

  it('no boot, seed, or onboarding side path inserts farm-scoped or preference rows before the member', () => {
    // User-initiated adds (Add class / category / forage type) are not first-run.
    const firstRunDirs = [
      path.join(srcRoot, 'features/onboarding'),
      path.join(srcRoot, 'main.js'),
    ];
    const files = [];
    for (const target of firstRunDirs) {
      if (statSync(target).isDirectory()) files.push(...walk(target));
      else files.push(target);
    }
    const hits = [];
    for (const file of files) {
      if (file.endsWith(`${path.sep}features${path.sep}onboarding${path.sep}index.js`)) continue;
      const text = readFileSync(file, 'utf8');
      for (const needle of farmScopedAdds) {
        if (text.includes(needle)) hits.push(`${path.relative(srcRoot, file)}: ${needle}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
