import { UNIT_ENTITIES, UNIT_STANDARDS, normalizeUnitName } from '../utils/unit-standards.js';
import { releasedColumns } from './schema-columns.js';
import { t } from '../i18n/i18n.js';
import { ASSISTANT_ENTITIES } from '../features/assistant/entities.js';
/** @file Store — single data access point. See V2_APP_ARCHITECTURE.md §4. */

import { saveToStorage, loadFromStorage, removeFromStorage, recoverDurableWrite, getDurableWriteReceipt, commitDurableWrite, hasPendingDurableWrite } from './local-storage.js';
import { getUser } from '../features/auth/session.js';
import { normalizeConfirmedBredPair, fromSupabaseShape as animalFromSupabaseShape } from '../entities/animal.js';
import { validate as validateOperation, toSupabaseShape as operationToSb } from '../entities/operation.js';
import { validate as validateUserPref, toSupabaseShape as userPrefToSb } from '../entities/user-preference.js';
import * as GroupWindowEntity from '../entities/event-group-window.js';
import * as GroupEntity from '../entities/group.js';
import * as PaddockWindowEntity from '../entities/event-paddock-window.js';
import { getLiveWindowHeadCount, getLiveWindowAvgWeight } from '../calcs/window-helpers.js';
import { resolveCurrentPlacement } from './current-placement.js';
import { logger } from '../utils/logger.js';
import { showToast } from '../ui/toast.js';
import { eventDisplayNameFrom } from '../features/events/event-display-name.js';
import { bumpMetricsStoreVersion, inMetricsPass } from '../calcs/metrics-memo.js';
import { setDefaultZone, isValidZone } from '../calcs/primitives/time.js';
import { isOnboardingHeldRow } from './onboarding-held-state.js';

/**
 * All entity type keys used in the store.
 * Matches the 51 tables across D1–D11.
 */
export const ENTITY_TYPES = [
  // D1: Operation & Farm Setup
  'operations', 'farms', 'farmSettings', 'operationMembers', 'userPreferences',
  // D2: Locations
  'locations', 'forageTypes',
  // D3: Animals & Groups
  'animalClasses', 'animals', 'groups', 'animalGroupMemberships',
  // D4: Feed Inventory
  'feedTypes', 'batches', 'batchAdjustments', 'batchLocationBalances', 'batchMoves',
  // D5: Events
  'events', 'eventPaddockWindows', 'eventGroupWindows', 'eventFeedEntries',
  'eventFeedChecks', 'eventFeedCheckItems',
  // D6: Surveys + paddock observations (OI-0113 dropped event_observations)
  'surveys', 'surveyDraftEntries', 'paddockObservations',
  // D7: Harvest
  'harvestEvents', 'harvestEventFields',
  // D8: Nutrients & Amendments
  'inputProductCategories', 'inputProductUnits', 'inputProducts', 'spreaders',
  'soilTests', 'amendments', 'amendmentLocations', 'manureBatches',
  'manureBatchTransactions', 'npkPriceHistory',
  // #451: 045 winter history (pull-only, read-only).
  'historicalFeedings', 'historicalAnimalBasis',
  // #449: 051 dairy milk (held until the ceiling reaches 51).
  'milkPickups', 'calfMilkFeedings',
  // #436: 052 stored-feed plan (held until the ceiling reaches 52).
  'storedFeedPlans', 'storedFeedPlanRows',
  // #377 slice 3: 055 plan locks (held until the ceiling reaches 55).
  'storedFeedPlanLocks',
  // D9: Livestock Health
  'aiBulls', 'treatmentCategories', 'treatmentTypes', 'doseUnits',
  'animalBcsScores', 'animalTreatments', 'animalBreedingRecords',
  'animalHeatRecords', 'animalCalvingRecords', 'animalWeightRecords',
  'animalNotes',
  // #612 Part 2 (063, held until the ceiling reaches 63).
  'animalLactationPeriods',
  // 077 certification records (held until the ceiling reaches 77 and 77 is not held).
  'grazingSeasons', 'supplementLogs', 'certificationAttachments',
  // 079 weight refresh runs (held until the ceiling reaches 79 and 79 is not held).
  'weightRefreshRuns',
  // D10: Feed Quality
  'batchNutritionalProfiles',
  // D11: App Infrastructure
  'appLogs', 'submissions', 'todos', 'todoAssignments', 'releaseNotes',
  ...Object.keys(ASSISTANT_ENTITIES).filter(key => !ASSISTANT_ENTITIES[key].serverOnly),
];

/** In-memory state */
const state = {};

/** Subscriber registry: { entityType: Set<callback> } */
const subscribers = {};

/** Current sync adapter instance */
let syncAdapter = null;
let durableWrite = null;

/** Execute existing synchronous validate/add/update paths as one recoverable write.
 * A journalled retry returns its receipt without invoking the UI write again. */
export function runDurableWrite(key, write) {
  const parts = JSON.parse(key);
  if (!Array.isArray(parts) || parts.length !== 4 || !parts.slice(0,3).every(value => typeof value === 'string' && value.trim()) || !Number.isInteger(parts[3]) || parts[3] < 1) throw new Error('invalid-execution-key');
  if (durableWrite) throw new Error('nested-durable-write');
  const existing = getDurableWriteReceipt(key);
  // Recovery may have completed a previously journalled multi-record write.
  init();
  if (existing) return existing;
  const before = globalThis.structuredClone(state);
  const tx = { operationId: parts[0],types: new Set(), commands: [], failed: null };
  durableWrite = tx;
  try {
    const savedRecordId = write();
    if (tx.failed) throw tx.failed;
    if (savedRecordId?.then) throw new Error('durable-write-must-be-synchronous');
    if (!savedRecordId || !tx.types.size) throw new Error('no-confirmed-write');
    const writes = Object.fromEntries([...tx.types].map(type => [type,state[type]]));
    const receipt = commitDurableWrite(key,writes,tx.commands,savedRecordId);
    durableWrite = null;
    for (const type of tx.types) notify(type);
    // Queue bytes are already durable. Never infer server acknowledgement.
    // Send them now rather than at the next online/visible/tap trigger.
    syncAdapter?.scheduleFlush?.();
    return receipt;
  } catch (error) {
    Object.assign(state,before);
    bumpMetricsStoreVersion();
    throw error;
  } finally { durableWrite = null; }
}

function recoverBeforeMutation() { if (!durableWrite && hasPendingDurableWrite()) init(); }
function requireWriteScope(record) {
  if (durableWrite && record.operationId !== durableWrite.operationId) {
    durableWrite.failed = new Error('durable-write-operation-mismatch'); throw durableWrite.failed;
  }
}
/** Queue-first sync: put the write on the persisted queue before the local
 * save. Throws (and nothing is queued) when the queue can't be written.
 * Returns the queue handle, or null for an adapter without a queue. */
function queueSync(command) {
  if (!command || !syncAdapter || typeof syncAdapter.enqueueWrite !== 'function') return null;
  // The snapshot and rejectOnFk ride on the delete payload only until enqueue lifts them onto the queue entry.
  let record = command.record;
  if (command.snapshot !== undefined) record = { ...record, snapshot: command.snapshot };
  if (command.rejectOnFk === true) record = { ...record, rejectOnFk: true };
  return syncAdapter.enqueueWrite(command.table, record, command.operation);
}
/** Older adapters without a persisted queue (tests, stubs). */
function pushSync(command) {
  if (!command || !syncAdapter) return;
  if (command.operation === 'delete') syncAdapter.delete(command.table,command.record.id);
  else syncAdapter.push(command.table,command.record,command.operation);
}
/** Local save after the queue entry; a failed local save takes the entry back out. */
function saveQueued(entityType, rows, queued) {
  try { saveToStorage(entityType,rows); }
  catch (error) { queued?.cancel(); throw error; }
}
function persistMutation(entityType, command) {
  const heldWrite = Boolean(command && isOnboardingHeldRow(command.table, command.record?.id));
  if (durableWrite) {
    durableWrite.types.add(entityType);
    if (command && !heldWrite) durableWrite.commands.push(command);
    return null;
  }
  const queued = heldWrite ? null : queueSync(command);
  saveQueued(entityType,state[entityType],queued);
  if (!queued && !heldWrite) pushSync(command);
  notify(entityType);
  return queued;
}

/** True when the queue handle settled as a server/adapter ack, not merely queued offline. */
export function isQueueAcked(outcome) {
  return Boolean(outcome) && outcome.success === true && !outcome.queued && !outcome.waiting && !outcome.cancelled;
}

/** Offline or signed-out settlement: the row stays queued, nothing was acked. */
function isQueueDeferred(outcome) {
  return Boolean(outcome) && (outcome.queued === true || outcome.waiting === 'auth' || outcome.auth === true);
}

/**
 * Initialize store state arrays for all entity types.
 */
function initState() {
  for (const type of ENTITY_TYPES) {
    state[type] = [];
    subscribers[type] = new Set();
  }
  syncFarmZone();
}

/**
 * CALC_PRIMITIVES S1: the calc module default zone follows the active
 * operation's timezone (re-read whenever operations change, so switching
 * farms switches the zone). A changed zone drops the metric memo.
 * The active operation is operations[0] by convention (one operation per
 * signed-in farm in the local store).
 */
function syncFarmZone() {
  if (setDefaultZone(state.operations?.[0]?.timezone ?? null)) bumpMetricsStoreVersion();
}

// Initialize on module load
initState();

/**
 * Load all entity types from localStorage into state.
 */
export function init() {
  bumpMetricsStoreVersion();
  recoverDurableWrite();
  for (const type of ENTITY_TYPES) {
    const loaded = loadFromStorage(type);
    // Stale local animal rows (confirmed_bred false with a date) normalize on load.
    const cached = type === 'animals' ? loaded.map(normalizeConfirmedBredPair) : loaded;
    state[type] = Object.hasOwn(UNIT_ENTITIES, type) ? cached.filter(row => row.operationId != null || (row.operationId === null && UNIT_STANDARDS.some(unit => unit.table === UNIT_ENTITIES[type] && unit.id === row.id))) : cached;
    if (state[type].length !== cached.length) {
      saveToStorage(type, state[type]);
      logger.info('sync', 'Legacy unit cache discarded', { count: cached.length - state[type].length });
    }
  }
  syncFarmZone();
}

/**
 * Put an animal back after the server refused the delete. The copy is the
 * queued snapshot, or one fetched row when an older queue entry has none.
 * Local only: a push would try to insert a row the server still has.
 * @param {string} id
 * @param {object|null} snapshot
 */
async function restoreBlockedAnimal(id, snapshot) {
  if (!id || (state.animals || []).some(row => row.id === id)) return;
  let row = snapshot && snapshot.id === id ? { ...snapshot } : null;
  if (!row && syncAdapter && typeof syncAdapter.fetchRow === 'function') {
    try {
      const remote = await syncAdapter.fetchRow('animals', id);
      if (remote) row = animalFromSupabaseShape(remote);
    } catch (err) {
      logger.error('store', 'Animal restore fetch failed', { error: err?.message });
    }
  }
  if (!row || row.id !== id) {
    logger.error('store', 'Animal delete was blocked but the row could not be restored', {});
    return;
  }
  state.animals = [...state.animals, row];
  saveToStorage('animals', state.animals);
  notify('animals');
}

/** Server refused an animals delete because child rows still point at it. */
async function handleDeleteBlocked(detail) {
  if (!detail || detail.table !== 'animals') return;
  try {
    await restoreBlockedAnimal(detail.id, detail.snapshot || null);
  } catch (err) {
    logger.error('store', 'Animal restore after blocked delete failed', { error: err?.message });
  }
  showToast(t('animal.cannotDeleteHasRecords'));
}

/**
 * Set the sync adapter.
 * @param {import('./sync-adapter.js').SyncAdapter} adapter
 */
export function setSyncAdapter(adapter) {
  syncAdapter = adapter;
  if (adapter && typeof adapter.setOnDeleteBlocked === 'function') {
    adapter.setOnDeleteBlocked(handleDeleteBlocked);
  }
}

/**
 * Get the sync adapter.
 * @returns {import('./sync-adapter.js').SyncAdapter|null}
 */
export function getSyncAdapter() {
  return syncAdapter;
}

// --- Getters (return shallow copies) ---

/**
 * Get all records of an entity type.
 * @param {string} entityType
 * @returns {Array}
 */
export function getAll(entityType) {
  return (state[entityType] || []).map(r => ({ ...r }));
}

/**
 * Get a single record by id.
 * @param {string} entityType
 * @param {string} id
 * @returns {object|undefined}
 */
export function getById(entityType, id) {
  const record = (state[entityType] || []).find(r => r.id === id);
  return record ? { ...record } : undefined;
}

/**
 * Get records filtered by a field value.
 * @param {string} entityType
 * @param {string} field
 * @param {*} value
 * @returns {Array}
 */
export function getByField(entityType, field, value) {
  return (state[entityType] || []).filter(r => r[field] === value).map(r => ({ ...r }));
}

// --- Actions (validate → mutate → persist → queue sync → notify) ---

function addRecord(entityType, record, validateFn, toSupabaseFn, table) {
  recoverBeforeMutation();
  // 1. Validate
  const result = validateFn(record);
  if (!result.valid) {
    const error = new Error(`Validation failed for ${entityType}: ${result.errors.join(', ')}`);
    if (durableWrite) durableWrite.failed = error;
    throw error;
  }

  if (Object.hasOwn(UNIT_ENTITIES, entityType)) {
    if (!record.operationId) throw new Error(t('unitCatalog.standardReadOnly'));
    releasedColumns(44, { operation_id: record.operationId });
  }
  requireWriteScope(record);
  // Persist before publishing memory/sync/subscriber success.
  const previous = state[entityType];
  state[entityType] = [...previous,record];
  let queued;
  try { queued = persistMutation(entityType, toSupabaseFn && table ? { table,record: toSupabaseFn(record),operation: 'insert' } : null); }
  catch (error) { state[entityType] = previous; throw error; }

  return { record, queued };
}

/**
 * Add a record to the store.
 * @param {string} entityType
 * @param {object} record - Already created via entity's create()
 * @param {Function} validateFn - Entity's validate() function
 * @param {Function} [toSupabaseFn] - Entity's toSupabaseShape() for sync
 * @param {string} [table] - Supabase table name for sync
 * @returns {object} The added record
 */
export function add(entityType, record, validateFn, toSupabaseFn, table) {
  return addRecord(entityType, record, validateFn, toSupabaseFn, table).record;
}

/**
 * Queue-first add that waits for this row's enqueue handle to settle.
 * `confirmed` is true only when the adapter acked the send. Offline or
 * signed-out settlement returns `confirmed: false` and leaves the local
 * row in place. A failed or dead-lettered send throws so the caller can
 * stop before queueing later rows.
 * @returns {Promise<{ record: object, confirmed: boolean, outcome: object|null }>}
 */
export async function addAndAwaitQueue(entityType, record, validateFn, toSupabaseFn, table) {
  const { record: saved, queued } = addRecord(entityType, record, validateFn, toSupabaseFn, table);
  if (!queued?.result) return { record: saved, confirmed: true, outcome: null };
  const outcome = await queued.result;
  if (isQueueAcked(outcome)) return { record: saved, confirmed: true, outcome };
  if (isQueueDeferred(outcome)) return { record: saved, confirmed: false, outcome };
  const error = new Error(outcome?.error || 'sync-not-confirmed');
  error.outcome = outcome;
  throw error;
}

/**
 * Update a record in the store.
 * @param {string} entityType
 * @param {string} id
 * @param {object} changes - Partial record with fields to update
 * @param {Function} validateFn
 * @param {Function} [toSupabaseFn]
 * @param {string} [table]
 * @returns {object} The updated record
 */
export function update(entityType, id, changes, validateFn, toSupabaseFn, table) {
  recoverBeforeMutation();
  const index = state[entityType].findIndex(r => r.id === id);
  if (index === -1) {
    throw new Error(`${entityType} record not found: ${id}`);
  }

  const updated = { ...state[entityType][index], ...changes, updatedAt: new Date().toISOString() };
  if (Object.hasOwn(UNIT_ENTITIES, entityType)) updated.name = normalizeUnitName(updated.name);

  // 1. Validate
  const result = validateFn(updated);
  if (!result.valid) {
    const error = new Error(`Validation failed for ${entityType}: ${result.errors.join(', ')}`);
    if (durableWrite) durableWrite.failed = error;
    throw error;
  }

  if (Object.hasOwn(UNIT_ENTITIES, entityType)) {
    if (!state[entityType][index].operationId || updated.operationId !== state[entityType][index].operationId) throw new Error(t('unitCatalog.standardReadOnly'));
    releasedColumns(44, { operation_id: updated.operationId });
  }
  requireWriteScope(updated);
  const previous = state[entityType];
  state[entityType] = previous.map((row,i) => i === index ? updated : row);
  try { persistMutation(entityType, toSupabaseFn && table ? { table,record: toSupabaseFn(updated),operation: 'update' } : null); }
  catch (error) { state[entityType] = previous; throw error; }

  return updated;
}

/**
 * Remove a record from the store.
 * @param {string} entityType
 * @param {string} id
 * @param {string} [table] - Supabase table name for sync
 * @param {{ rejectOnFk?: boolean }} [opts] - rejectOnFk: an animals delete from
 *   Edit Animal. Only then does a server 23503 drop the queued delete, restore
 *   the animal, and show the Cull note. Other animals deletes (split and cull
 *   undo) keep retrying a 23503 on later flushes.
 */
export function remove(entityType, id, table, opts = {}) {
  recoverBeforeMutation();
  const index = state[entityType].findIndex(r => r.id === id);
  if (index === -1) return;

  if (Object.hasOwn(UNIT_ENTITIES, entityType)) throw new Error(t('unitCatalog.noDelete'));
  requireWriteScope(state[entityType][index]);
  const previous = state[entityType];
  const removed = previous[index];
  state[entityType] = previous.filter((row,i) => i !== index);
  const command = table ? { table, record: { id }, operation: 'delete' } : null;
  // An Edit Animal delete keeps the removed row so a 23503 can restore it without a new push.
  if (command && entityType === 'animals' && table === 'animals' && opts?.rejectOnFk === true) {
    command.snapshot = { ...removed };
    command.rejectOnFk = true;
  }
  try { persistMutation(entityType, command); }
  catch (error) { state[entityType] = previous; throw error; }
}

// --- Convenience Getters ---

/**
 * Get the current operation (first/only operation).
 * @returns {object|undefined}
 */
export function getOperation() {
  const op = state.operations[0];
  return op ? { ...op } : undefined;
}

// --- Dedicated Actions ---

/**
 * Set the unit system on the current operation.
 * validate → mutate → persist → queue sync → notify
 * @param {'metric'|'imperial'} value
 * @returns {object} The updated operation
 */
export function setUnitSystem(value) {
  recoverBeforeMutation();
  const index = state.operations.findIndex(() => true);
  if (index === -1) {
    throw new Error('No operation exists to set unit system on');
  }

  const updated = { ...state.operations[index], unitSystem: value, updatedAt: new Date().toISOString() };

  const result = validateOperation(updated);
  if (!result.valid) {
    throw new Error(`Validation failed for operation: ${result.errors.join(', ')}`);
  }

  const command = { table: 'operations', record: operationToSb(updated), operation: 'update' };
  const queued = queueSync(command);
  const previous = state.operations[index];
  state.operations[index] = updated;
  try { saveQueued('operations', state.operations, queued); }
  catch (error) { state.operations[index] = previous; throw error; }
  if (!queued) pushSync(command);

  notify('operations');
  return updated;
}

/**
 * Set the farm time zone (operations.timezone) on the current operation.
 * Modelled on setUnitSystem: validate → queue sync → mutate → persist → notify.
 * notify('operations') runs syncFarmZone(), so the time core follows the new zone.
 * @param {string} tz IANA time zone id
 * @returns {object} The updated operation
 */
export function setOperationTimezone(tz) {
  recoverBeforeMutation();
  if (!isValidZone(tz)) {
    throw new Error('Choose a time zone from the list.');
  }
  const index = state.operations.findIndex(() => true);
  if (index === -1) {
    throw new Error('No operation exists to set the farm time zone on');
  }

  const updated = { ...state.operations[index], timezone: tz, updatedAt: new Date().toISOString() };

  const result = validateOperation(updated);
  if (!result.valid) {
    throw new Error(`Validation failed for operation: ${result.errors.join(', ')}`);
  }

  const command = { table: 'operations', record: operationToSb(updated), operation: 'update' };
  const queued = queueSync(command);
  const previous = state.operations[index];
  state.operations[index] = updated;
  try { saveQueued('operations', state.operations, queued); }
  catch (error) { state.operations[index] = previous; throw error; }
  if (!queued) pushSync(command);

  notify('operations');
  return updated;
}

/**
 * Get the active farm ID from user preferences.
 * Returns null for "All farms" mode.
 * @returns {string|null}
 */
export function getActiveFarmId() {
  const prefs = state.userPreferences[0];
  return prefs?.activeFarmId ?? null;
}

/**
 * OI-0138: returns true if the current authenticated user has `is_dev = true`
 * on their `operation_members` row for the given operation. Gates the entire
 * Dev Mode shelf in `src/ui/router.js`. Defensive: returns false when user is
 * unauthenticated, operationId is missing, or the member row isn't loaded yet.
 * @param {string} operationId
 * @returns {boolean}
 */
export function isCurrentUserDev(operationId) {
  const userId = getUser()?.id;
  if (!userId || !operationId) return false;
  const member = state.operationMembers.find(
    (m) => m.userId === userId && m.operationId === operationId,
  );
  return member?.isDev === true;
}

/**
 * OI-0138: returns true if the current authenticated user is owner or admin on
 * the given operation. Gates the Dev Mode access toggle in member-management
 * (only owners/admins can grant Dev Mode access to other members).
 * @param {string} operationId
 * @returns {boolean}
 */
export function isCurrentUserOwnerOrAdmin(operationId) {
  const userId = getUser()?.id;
  if (!userId || !operationId) return false;
  const member = state.operationMembers.find(
    (m) => m.userId === userId && m.operationId === operationId,
  );
  return member?.role === 'owner' || member?.role === 'admin';
}

/**
 * Set the active farm for display filtering.
 * Pass null for "All farms" mode.
 * validate → mutate → persist → sync → notify
 * @param {string|null} farmId
 */
export function setActiveFarm(farmId) {
  recoverBeforeMutation();
  const index = state.userPreferences.findIndex(() => true);
  if (index === -1) return;

  // If farmId is set but doesn't exist, fall back to first available farm
  if (farmId != null) {
    const farmExists = state.farms.some(f => f.id === farmId);
    if (!farmExists) {
      farmId = state.farms.length ? state.farms[0].id : null;
    }
  }

  const updated = { ...state.userPreferences[index], activeFarmId: farmId, updatedAt: new Date().toISOString() };

  const result = validateUserPref(updated);
  if (!result.valid) return;

  const command = { table: 'user_preferences', record: userPrefToSb(updated), operation: 'update' };
  const queued = queueSync(command);
  const previous = state.userPreferences[index];
  state.userPreferences[index] = updated;
  try { saveQueued('userPreferences', state.userPreferences, queued); }
  catch (error) { state.userPreferences[index] = previous; throw error; }
  if (!queued) pushSync(command);

  notify('userPreferences');
}

/**
 * Get locations filtered by active farm. Null = all locations.
 * @returns {Array}
 */
export function getVisibleLocations() {
  const farmId = getActiveFarmId();
  const all = (state.locations || []).map(r => ({ ...r }));
  if (!farmId) return all;
  return all.filter(l => l.farmId === farmId);
}

/**
 * OI-0205 / OI-0133: resolve the group's current placement from open
 * group windows whose parent event exists and is open. Shared by Animals,
 * the dashboard, farm scope and write-context splits.
 *
 * Pure over store state — no I/O and no mutation of source records.
 *
 * @param {string} groupId
 * @returns {object} placement from resolveCurrentPlacement
 */
export function resolveGroupCurrentPlacement(groupId) {
  return resolveCurrentPlacement({
    groupId,
    groupWindows: state.eventGroupWindows || [],
    events: state.events || [],
    paddockWindows: state.eventPaddockWindows || [],
    locations: state.locations || [],
  });
}

/**
 * OI-0133 / OI-0205: A group's current farm is derived from its valid
 * current placement (open group window on an existing open parent event).
 * The group record itself has no farm_id (dropped in migration 032).
 *
 * @param {string} groupId
 * @returns {string|null} farmId of the owning event, or null
 */
export function getGroupCurrentFarm(groupId) {
  return resolveGroupCurrentPlacement(groupId).farmId;
}

/**
 * OI-0133: Filter groups by the active farm. The group's farm is derived
 * from its most recent open event_group_window via getGroupCurrentFarm.
 * Groups with no open window have no current farm; they appear in the
 * "All farms" view (activeFarmId === null) and are excluded from
 * per-farm views.
 * @returns {Array}
 */
export function getVisibleGroups() {
  const farmId = getActiveFarmId();
  const all = (state.groups || []).map(r => ({ ...r }));
  if (!farmId) return all;
  return all.filter(g => getGroupCurrentFarm(g.id) === farmId);
}

/**
 * Get events filtered by active farm.
 * @returns {Array}
 */
export function getVisibleEvents() {
  const farmId = getActiveFarmId();
  const all = (state.events || []).map(r => ({ ...r }));
  if (!farmId) return all;
  return all.filter(e => e.farmId === farmId);
}

// --- Subscribers ---

/**
 * Subscribe to changes for an entity type.
 * @param {string} entityType
 * @param {Function} callback
 * @returns {Function} unsubscribe
 */
export function subscribe(entityType, callback) {
  if (!subscribers[entityType]) {
    subscribers[entityType] = new Set();
  }
  subscribers[entityType].add(callback);
  return () => subscribers[entityType].delete(callback);
}

// OI-0151: notify batching + microtask coalescing.
// Two paths feed the same dirty set + drain logic:
//   1. Explicit batch — `_doPullAllRemote()`, future CP-56 import, future bulk
//      flows wrap their multi-mutation work in `beginBatch()` / `endBatch()`.
//      Each `notify()` adds to `dirtyEntities` but does not drain; the drain
//      runs once at the matching `endBatch()`.
//   2. Microtask coalescing outside batch — synchronous bursts (e.g. a single
//      user mutation that cascades into multiple `notify()` calls) collapse
//      into one drain at the next microtask. Without this, three back-to-back
//      `notify()`s on the same tick would each iterate subscribers eagerly.
// Both paths funnel through `drainNotifications()`, which dedupes callbacks
// by identity so a multi-subscription consumer (the dashboard subscribes the
// same `rerender` against six entity types) fires exactly once per drain.
let batchDepth = 0;
const dirtyEntities = new Set();
let drainQueued = false;

/**
 * Open a notification batch. Mutations inside the batch accumulate dirty
 * entity types; the drain runs once at the matching `endBatch()`.
 * Counter-based — nested batches do not drain on inner `endBatch()`.
 */
export function beginBatch() {
  batchDepth++;
}

/**
 * Close a notification batch. When the outermost batch closes, drains all
 * dirty entity types accumulated since the first `beginBatch()`.
 * Defensive: an unmatched `endBatch()` is a no-op (does not drain, does not
 * throw).
 */
export function endBatch() {
  if (batchDepth === 0) return;
  if (--batchDepth > 0) return;
  const dirty = [...dirtyEntities];
  dirtyEntities.clear();
  drainNotifications(dirty);
}

/**
 * Notify subscribers for an entity type. Inside a batch, only marks the
 * type dirty. Outside a batch, queues a single microtask drain that absorbs
 * any further synchronous-tick notifications.
 * @param {string} entityType
 */
function notify(entityType) {
  if (entityType === 'operations') syncFarmZone();
  // L1: any change drops the metric memo before a subscriber can read it.
  bumpMetricsStoreVersion();
  dirtyEntities.add(entityType);
  if (batchDepth > 0) return;
  if (drainQueued) return;
  drainQueued = true;
  queueMicrotask(() => {
    drainQueued = false;
    const dirty = [...dirtyEntities];
    dirtyEntities.clear();
    drainNotifications(dirty);
  });
}

/**
 * Fire callbacks for the given dirty entity types. A callback registered
 * against multiple dirty types fires exactly once per drain (dedup by
 * callback identity). Subscriber errors are caught + logged so a thrown
 * subscriber does not break sibling callbacks.
 * @param {string[]} dirtyTypes
 */
function drainNotifications(dirtyTypes) {
  // L1: subscribers repainting on one drain share one metrics render pass.
  inMetricsPass(() => drainNotificationsNow(dirtyTypes));
}

function drainNotificationsNow(dirtyTypes) {
  const fired = new Set();
  for (const e of dirtyTypes) {
    const subs = subscribers[e];
    if (!subs) continue;
    // OI-0152: snapshot before iterating. JS Set iteration visits values
    // added during iteration; a recursive-resubscribe callback (e.g. a
    // subscriber that calls a parent render which unsubscribes itself and
    // registers a new sibling subscription) would otherwise loop forever
    // because every new entry added to `subs` mid-drain is picked up by
    // the same iterator. Subscribers added during the current drain are
    // captured by the next drain, not this one — that is the load-bearing
    // contract: "fire all subscribers as of drain start," nothing more.
    const snapshot = [...subs];
    for (const cb of snapshot) {
      if (fired.has(cb)) continue;
      fired.add(cb);
      try {
        cb(getAll(e));
      } catch (err) {
        logger.error('store', 'subscriber threw during drain', {
          entityType: e,
          error: err && err.message ? err.message : String(err),
        });
      }
    }
  }
}

// --- Merge (pull from remote) ---

/**
 * Merge remote records into the store for a given entity type.
 * Remote wins when updated_at is newer. New records are added.
 * @param {string} entityType
 * @param {Array<object>} remoteRecords - Already converted via fromSupabaseShape
 * @returns {{ added: number, updated: number }}
 */
/**
 * L2: structural equality of a stored record and a pulled one. Plain objects,
 * arrays, dates and primitives; a key whose value is undefined counts as absent
 * (localStorage JSON drops it). Anything else compares by identity, so an
 * unknown shape is "different" and merges exactly as before.
 */
export function sameRecordContent(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameRecordContent(a[i], b[i])) return false;
    return true;
  }
  const protoA = Object.getPrototypeOf(a);
  const protoB = Object.getPrototypeOf(b);
  if ((protoA !== Object.prototype && protoA !== null) || (protoB !== Object.prototype && protoB !== null)) return false;
  const keysA = Object.keys(a).filter(k => a[k] !== undefined);
  const keysB = Object.keys(b).filter(k => b[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || b[k] === undefined) return false;
    if (!sameRecordContent(a[k], b[k])) return false;
  }
  return true;
}

export function mergeRemote(entityType, remoteRecords) {
  recoverBeforeMutation();
  let added = 0;
  let updated = 0;

  for (const remote of remoteRecords) {
    const localIdx = state[entityType].findIndex(r => r.id === remote.id);
    if (localIdx === -1) {
      // New record from remote
      state[entityType].push(remote);
      added++;
    } else {
      // Existing — remote wins if newer
      const local = state[entityType][localIdx];
      const localTime = local.updatedAt ? new Date(local.updatedAt).getTime() : 0;
      const remoteTime = remote.updatedAt ? new Date(remote.updatedAt).getTime() : 0;
      // L2: an equal-time row whose content matches local is a no-op (no write,
      // no notify). Equal time with different content still applies, so a
      // same-millisecond write is never lost; a newer remote row applies as before.
      if (remoteTime === localTime && sameRecordContent(local, remote)) continue;
      if (remoteTime >= localTime) {
        state[entityType][localIdx] = remote;
        updated++;
      }
    }
  }

  if (added > 0 || updated > 0) {
    saveToStorage(entityType, state[entityType]);
    notify(entityType);
  }

  return { added, updated };
}

/**
 * #476: drop the local copy (memory + persisted entity key) of the given
 * entity types before a post-restore re-hydrate. Auth, session, sync queue,
 * dead letters and other app keys are untouched; only these entity keys go.
 * @param {string[]} entityTypes
 */
export function clearEntities(entityTypes) {
  recoverBeforeMutation();
  for (const type of entityTypes) {
    if (!Object.hasOwn(state, type)) continue;
    const had = state[type].length > 0;
    state[type] = [];
    removeFromStorage(type);
    if (had) notify(type);
  }
}

/**
 * Reset the store (for testing).
 */
export function _reset() {
  bumpMetricsStoreVersion();
  initState();
  syncAdapter = null;
}

// ---------------------------------------------------------------------------
// Snapshot / Rollback (SP-10)
// ---------------------------------------------------------------------------

const ROLLBACK_FLAG = 'gtho_rollback_in_progress';

/**
 * Capture a snapshot of an event and all its child records.
 * Used for retro-place rollback and any future cancel-with-rollback flows.
 * @param {string} eventId
 * @returns {object} snapshot — pass to restoreSnapshot to undo
 */
export function captureEventSnapshot(eventId) {
  const event = getById('events', eventId);
  if (!event) return null;
  return {
    eventId,
    event: { ...event },
    paddockWindows: getAll('eventPaddockWindows').filter(pw => pw.eventId === eventId).map(r => ({ ...r })),
    groupWindows: getAll('eventGroupWindows').filter(gw => gw.eventId === eventId).map(r => ({ ...r })),
    feedEntries: getAll('eventFeedEntries').filter(fe => fe.eventId === eventId).map(r => ({ ...r })),
    feedChecks: getAll('eventFeedChecks').filter(fc => fc.eventId === eventId).map(r => ({ ...r })),
  };
}

/**
 * Restore a snapshot — replaces the event and its child records atomically.
 * @param {object} snapshot — from captureEventSnapshot
 */
export function restoreEventSnapshot(snapshot) {
  recoverBeforeMutation();
  if (!snapshot) return;
  try {
    localStorage.setItem(ROLLBACK_FLAG, 'true');

    // Restore event row
    const current = getById('events', snapshot.eventId);
    if (current) {
      const changes = {};
      for (const [k, v] of Object.entries(snapshot.event)) {
        if (k !== 'id' && k !== 'createdAt') changes[k] = v;
      }
      // Direct state mutation for rollback (skip validation — restoring known-good state)
      const idx = state.events.findIndex(e => e.id === snapshot.eventId);
      if (idx >= 0) state.events[idx] = { ...snapshot.event };
      saveToStorage('events', state.events);
    }

    // Restore child collections — replace all records matching eventId
    const childTypes = [
      { key: 'eventPaddockWindows', data: snapshot.paddockWindows },
      { key: 'eventGroupWindows', data: snapshot.groupWindows },
      { key: 'eventFeedEntries', data: snapshot.feedEntries },
      { key: 'eventFeedChecks', data: snapshot.feedChecks },
    ];

    for (const { key, data } of childTypes) {
      // Remove current records for this event
      state[key] = state[key].filter(r => r.eventId !== snapshot.eventId);
      // Add snapshot records back
      state[key].push(...data);
      saveToStorage(key, state[key]);
      notify(key);
    }

    notify('events');
  } finally {
    localStorage.removeItem(ROLLBACK_FLAG);
  }
}

/**
 * Check if a rollback was interrupted (app closed mid-rollback).
 * Call on app boot to complete the rollback.
 * @returns {boolean}
 */
export function isRollbackInProgress() {
  return localStorage.getItem(ROLLBACK_FLAG) === 'true';
}

/**
 * Clear the rollback flag (called after completing interrupted rollback).
 */
export function clearRollbackFlag() {
  localStorage.removeItem(ROLLBACK_FLAG);
}

// --- OI-0091: Event Window Split on State Change ---

function findOpenGroupWindow(groupId, eventId) {
  return state.eventGroupWindows.find(w => w.groupId === groupId && w.eventId === eventId && !w.dateLeft);
}

/**
 * Close the current open event_group_window for (groupId, eventId) by
 * stamping live head_count + avg_weight_kg at closeDate and setting
 * dateLeft/timeLeft. No new window opens. Use on terminal state changes
 * (event close, last-membership-gone).
 *
 * @param {string} groupId
 * @param {string} eventId
 * @param {string} closeDate  ISO date (YYYY-MM-DD)
 * @param {string|null} closeTime  HH:mm:ss or null
 * @param {{ windowId?: string|null, toast?: boolean }} [opts] close this exact window; toast false skips the toast
 * @returns {{ closedId: string|null }}
 */
export function closeGroupWindow(groupId, eventId, closeDate, closeTime, { windowId = null, toast = true } = {}) {
  const openGW = windowId
    ? state.eventGroupWindows.find(w => w.id === windowId && !w.dateLeft)
    : findOpenGroupWindow(groupId, eventId);
  if (!openGW) {
    logger.warn('store', 'closeGroupWindow: no open window found', { groupId, eventId });
    return { closedId: null };
  }

  const ctx = {
    memberships: state.animalGroupMemberships,
    animals: state.animals,
    animalClasses: state.animalClasses,
    animalWeightRecords: state.animalWeightRecords,
    now: closeDate,
  };
  const liveHead = getLiveWindowHeadCount({ ...openGW, dateLeft: null }, ctx);
  const liveAvg = getLiveWindowAvgWeight({ ...openGW, dateLeft: null }, ctx);

  update(
    'eventGroupWindows', openGW.id,
    {
      dateLeft: closeDate,
      timeLeft: closeTime,
      headCount: Math.max(0, liveHead),
      avgWeightKg: liveAvg > 0 ? liveAvg : openGW.avgWeightKg,
    },
    GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows'
  );

  const group = state.groups.find(g => g.id === groupId);
  const groupName = group?.name || t('event.unnamedGroup');
  const eventLabel = eventDisplayNameFrom(
    eventId,
    state.eventPaddockWindows,
    (locationId) => (state.locations || []).find((loc) => loc.id === locationId)?.name,
  );
  if (toast) showToast(`${groupName} ended on ${eventLabel} as of ${closeDate}`, 'window-closed-toast');

  return { closedId: openGW.id };
}

/**
 * Split the current open event_group_window on a state change: close it with
 * live values stamped at changeDate, then open a new window carrying newState.
 * If newState.headCount < 1, delegates to closeGroupWindow (no new window).
 *
 * @param {string} groupId
 * @param {string} eventId
 * @param {string} changeDate  ISO date
 * @param {string|null} changeTime  HH:mm:ss or null
 * @param {{ headCount: number, avgWeightKg: number }} newState
 * @returns {{ closedId: string|null, newId: string|null }}
 */
export function splitGroupWindow(groupId, eventId, changeDate, changeTime, newState) {
  if (!newState || newState.headCount < 1) {
    const { closedId } = closeGroupWindow(groupId, eventId, changeDate, changeTime);
    return { closedId, newId: null };
  }

  const openGW = findOpenGroupWindow(groupId, eventId);
  if (!openGW) {
    logger.warn('store', 'splitGroupWindow: no open window found', { groupId, eventId });
    return { closedId: null, newId: null };
  }

  const ctx = {
    memberships: state.animalGroupMemberships,
    animals: state.animals,
    animalClasses: state.animalClasses,
    animalWeightRecords: state.animalWeightRecords,
    now: changeDate,
  };
  const liveHeadAtClose = getLiveWindowHeadCount({ ...openGW, dateLeft: null }, ctx);
  const liveAvgAtClose = getLiveWindowAvgWeight({ ...openGW, dateLeft: null }, ctx);

  update(
    'eventGroupWindows', openGW.id,
    {
      dateLeft: changeDate,
      timeLeft: changeTime,
      headCount: Math.max(0, liveHeadAtClose),
      avgWeightKg: liveAvgAtClose > 0 ? liveAvgAtClose : openGW.avgWeightKg,
    },
    GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows'
  );

  const newGW = GroupWindowEntity.create({
    operationId: openGW.operationId,
    eventId,
    groupId,
    dateJoined: changeDate,
    timeJoined: changeTime,
    headCount: newState.headCount,
    avgWeightKg: newState.avgWeightKg,
  });
  add(
    'eventGroupWindows', newGW,
    GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows'
  );

  return { closedId: openGW.id, newId: newGW.id };
}

/**
 * OI-0094 helper: if the group has a valid current placement (open window
 * on an existing open parent event), split that window so calcs pick up
 * the new live head/weight. No-op when the group isn't placed, including
 * when the only open windows are orphans of closed or missing parents
 * (OI-0205).
 *
 * Promoted to shared export 2026-04-18 per OI-0096 prereq — previously defined
 * locally in calving.js and animals/index.js.
 *
 * @param {string} groupId
 * @param {string} changeDate  ISO date (YYYY-MM-DD)
 */
export function maybeSplitForGroup(groupId, changeDate) {
  if (!groupId || !changeDate) return;
  // OI-0205: adopt the valid current window, never a historical orphan
  // whose parent event is missing or closed, and never insertion order.
  const openGW = resolveGroupCurrentPlacement(groupId).groupWindow;
  if (!openGW) return;
  const ctx = {
    memberships: state.animalGroupMemberships,
    animals: state.animals,
    animalClasses: state.animalClasses,
    animalWeightRecords: state.animalWeightRecords,
    now: changeDate,
  };
  const liveHead = getLiveWindowHeadCount({ ...openGW, dateLeft: null }, ctx);
  const liveAvg = getLiveWindowAvgWeight({ ...openGW, dateLeft: null }, ctx);
  splitGroupWindow(groupId, openGW.eventId, changeDate, null, {
    headCount: liveHead, avgWeightKg: liveAvg,
  });
}

// --- OI-0095: Event Paddock Window Split on State Change ---

function findOpenPaddockWindow(locationId, eventId) {
  return state.eventPaddockWindows.find(
    w => w.locationId === locationId && w.eventId === eventId && !w.dateClosed,
  );
}

/**
 * Close the current open event_paddock_window for (locationId, eventId) by
 * stamping dateClosed / timeClosed. No new window opens. Terminal close path
 * used by event-close and move-wizard close loops.
 *
 * @param {string} locationId
 * @param {string} eventId
 * @param {string} closeDate   ISO date (YYYY-MM-DD)
 * @param {string|null} closeTime  HH:mm:ss or null
 * @returns {{ closedId: string|null }}
 */
export function closePaddockWindow(locationId, eventId, closeDate, closeTime) {
  const openPW = findOpenPaddockWindow(locationId, eventId);
  if (!openPW) {
    logger.warn('store', 'closePaddockWindow: no open window found', { locationId, eventId });
    return { closedId: null };
  }
  update(
    'eventPaddockWindows', openPW.id,
    { dateClosed: closeDate, timeClosed: closeTime },
    PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows',
  );
  return { closedId: openPW.id };
}

/**
 * Split the current open event_paddock_window on a state change: close it at
 * changeDate with its existing areaPct / isStripGraze / stripGroupId snapshot
 * intact (historical truth), then open a new window carrying newState.
 *
 * Accepts any of { areaPct, isStripGraze, stripGroupId, noPasture } in newState;
 * fields not provided fall back to the closing row's values.
 *
 * @param {string} locationId
 * @param {string} eventId
 * @param {string} changeDate   ISO date
 * @param {string|null} changeTime  HH:mm:ss or null
 * @param {{ areaPct?: number, isStripGraze?: boolean, stripGroupId?: string|null, noPasture?: boolean }} newState
 * @returns {{ closedId: string|null, newId: string|null }}
 */
export function splitPaddockWindow(locationId, eventId, changeDate, changeTime, newState) {
  const openPW = findOpenPaddockWindow(locationId, eventId);
  if (!openPW) {
    logger.warn('store', 'splitPaddockWindow: no open window found', { locationId, eventId });
    return { closedId: null, newId: null };
  }

  // Close current window (snapshot preserved intact — dateClosed only).
  update(
    'eventPaddockWindows', openPW.id,
    { dateClosed: changeDate, timeClosed: changeTime },
    PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows',
  );

  // Open new window with newState overriding the closing row's state.
  const next = {
    areaPct: newState && newState.areaPct !== undefined ? newState.areaPct : openPW.areaPct,
    isStripGraze: newState && newState.isStripGraze !== undefined ? newState.isStripGraze : openPW.isStripGraze,
    stripGroupId: newState && newState.stripGroupId !== undefined ? newState.stripGroupId : openPW.stripGroupId,
    noPasture: newState && newState.noPasture !== undefined ? newState.noPasture : openPW.noPasture,
    openCohortId: newState && newState.openCohortId !== undefined ? newState.openCohortId : openPW.openCohortId,
  };
  const newPW = PaddockWindowEntity.create({
    operationId: openPW.operationId,
    eventId,
    locationId,
    dateOpened: changeDate,
    timeOpened: changeTime,
    areaPct: next.areaPct,
    isStripGraze: next.isStripGraze,
    stripGroupId: next.stripGroupId,
    noPasture: next.noPasture,
    openCohortId: next.openCohortId,
  });
  add(
    'eventPaddockWindows', newPW,
    PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows',
  );

  return { closedId: openPW.id, newId: newPW.id };
}

// --- OI-0090 / SP-11: Group archive / reactivate ---

/**
 * Archive a group — stamp `archivedAt` with the current ISO timestamp.
 * Group disappears from all `archivedAt IS NULL` pickers.
 *
 * @param {string} groupId
 * @returns {object|null} updated group record, or null if not found
 */
export function archiveGroup(groupId) {
  const existing = state.groups.find(g => g.id === groupId);
  if (!existing) {
    logger.warn('store', 'archiveGroup: group not found', { groupId });
    return null;
  }
  return update(
    'groups', groupId,
    { archivedAt: new Date().toISOString() },
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups'
  );
}

/**
 * Reactivate an archived group — clear `archivedAt`. Group returns to active
 * pickers; historical `event_group_windows` remain untouched.
 *
 * @param {string} groupId
 * @returns {object|null} updated group record, or null if not found
 */
export function reactivateGroup(groupId) {
  const existing = state.groups.find(g => g.id === groupId);
  if (!existing) {
    logger.warn('store', 'reactivateGroup: group not found', { groupId });
    return null;
  }
  return update(
    'groups', groupId,
    { archivedAt: null },
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups'
  );
}
