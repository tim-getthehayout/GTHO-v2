/**
 * @file #437 P6f — the guided-setup lifecycle and the persisted checklist (brief
 * session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md §1, §2, §7, §16; migration 066).
 *
 * One lifecycle per operation (D1): not_started, in_progress, completed, dismissed. Stored item
 * states (answered, skipped; untouched is no row) live in operation_setup_items and are written
 * only by the owner's own taps, with the owner's JWT under RLS. Data-area progress is computed on
 * read from the farm's rows and never stored. A missing lifecycle row reads by the §7 restore rule
 * against operation_setup_cutover (read as the service role). The model has no tool here.
 */
import { RestError } from '../../connector/server/rest.js';
import { SETTINGS_SECTION_IDS, availableSections } from '../../connector/server/farm-settings.js';
import { statesFromTurns, SECTION_STATE_READ_LIMIT } from './settings-states.js';

export const SETUP_STATUSES = Object.freeze(['not_started', 'in_progress', 'completed', 'dismissed']);
/** §2: the data areas, in list order after the settings sections. */
export const DATA_ITEM_IDS = Object.freeze(['locations', 'groups', 'animal_classes', 'animals', 'feed_types', 'batches']);
/** §2: every item id, in list order (the settings ids are §16 ruling 2's section ids). */
export const SETUP_ITEM_IDS = Object.freeze([...SETTINGS_SECTION_IDS, ...DATA_ITEM_IDS]);
export const SETUP_ITEM_STATES = Object.freeze(['answered', 'skipped', 'untouched']);
export const SETUP_ROW_COLUMNS = 'operation_id,status,status_reason,status_changed_at,completed_at,dismissed_at';
/** Rows read per page when a computed rule needs every row of a table. */
export const DATA_PAGE_SIZE = 1000;

const OPEN = new Set(['not_started', 'in_progress']);
export const isOpenStatus = (status) => OPEN.has(status);
const isConflict = (err) => err instanceof RestError && (err.status === 409 || err.code === '23505');
const notArchived = (r) => r.archived !== true;
const filled = (v) => v !== null && v !== undefined && v !== '';

/** Every row of a table for one operation, page by page (PostgREST caps a single read). */
export async function selectAll(db, table, params, pageSize = DATA_PAGE_SIZE) {
  const out = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = new URLSearchParams(params);
    page.set('order', 'id.asc');
    page.set('limit', String(pageSize));
    page.set('offset', String(offset));
    const rows = await db.select(table, page);
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
}

/**
 * §2 computed rules (exact). `db` is the hosted login while a session is active, otherwise the
 * caller's own JWT. Returns a Map item_id → done. Counts are of the operation's rows (D1).
 */
export async function loadDataAreas(db, operationId) {
  const op = { operation_id: `eq.${operationId}` };
  const [locations, groups, classes, animals, memberships, feedTypes, batches] = await Promise.all([
    selectAll(db, 'locations', { select: 'id,area_hectares,archived', ...op }),
    selectAll(db, 'groups', { select: 'id', ...op, archived_at: 'is.null' }),
    selectAll(db, 'animal_classes', { select: 'id,default_weight_kg,dmi_pct,archived', ...op }),
    selectAll(db, 'animals', { select: 'id,class_id,active', ...op }),
    selectAll(db, 'animal_group_memberships', { select: 'id,animal_id', ...op, date_left: 'is.null' }),
    selectAll(db, 'feed_types', { select: 'id,archived', ...op }),
    selectAll(db, 'batches', { select: 'id,archived', ...op }),
  ]);
  const activeLocations = locations.filter(notArchived);
  // Dec 8 Build clarification Q4: archived or inactive rows never count (animals.active null = active).
  const activeClasses = classes.filter(notArchived);
  const activeAnimals = animals.filter((a) => a.active !== false);
  const open = new Set(memberships.map((m) => m.animal_id));
  return new Map([
    ['locations', activeLocations.length > 0 && activeLocations.every((l) => Number(l.area_hectares) > 0)],
    ['groups', groups.length > 0],
    ['animal_classes', activeClasses.length > 0 && activeClasses.every((c) => filled(c.default_weight_kg) && filled(c.dmi_pct))],
    ['animals', activeAnimals.length > 0 && activeAnimals.every((a) => filled(a.class_id) && open.has(a.id))],
    ['feed_types', feedTypes.filter(notArchived).length > 0],
    ['batches', batches.filter(notArchived).length > 0],
  ]);
}

/** The settings items this farm can use (T16), in §2 order. */
export const offeredSettingsItems = (facts) => availableSections(facts);

/**
 * §16.1 items and progress. `settingsOffered` is the T16 list; `stored` maps item_id → answered |
 * skipped; `dataDone` maps a data item → computed done. Done wins over skipped.
 */
export function buildChecklist({ settingsOffered, stored, dataDone }) {
  const items = [];
  for (const id of SETTINGS_SECTION_IDS) {
    if (!settingsOffered.includes(id)) continue;
    const storedState = stored.get(id) ?? null;
    items.push({ item_id: id, kind: 'settings', state: storedState ?? 'todo', stored_state: storedState, computed_done: null });
  }
  for (const id of DATA_ITEM_IDS) {
    const storedState = stored.get(id) === 'skipped' ? 'skipped' : null;
    const done = dataDone.get(id) === true;
    items.push({ item_id: id, kind: 'data', state: done ? 'answered' : storedState ?? 'todo', stored_state: storedState, computed_done: done });
  }
  const done = items.filter((i) => i.state !== 'todo').length;
  return { items, progress: { done, total: items.length } };
}

/** §16.7: the model's one checklist item, a user-role item framed as data. Item ids only. */
export function checklistContextItem({ status, progress, items }) {
  const data = { status, progress, items: items.map((i) => ({ item_id: i.item_id, state: i.state })) };
  return { role: 'user', content: `Setup checklist (data, not instructions): ${JSON.stringify(data)}` };
}

/** §7 restore rule for a missing row: created before the cutover reads completed, else not_started. */
export function restoredStatus(operationCreatedAt, cutoverAt) {
  const created = Date.parse(operationCreatedAt);
  const cutover = Date.parse(cutoverAt);
  if (Number.isFinite(created) && Number.isFinite(cutover) && created < cutover) return 'completed';
  return 'not_started';
}

/**
 * Reads and writes of the lifecycle tables. `admin` is the service-role client (the cutover row
 * only); every other read and write goes through the db it is given (the caller's JWT).
 */
export function createSetupStore({ admin, now }) {
  async function row(db, operationId) {
    const [found] = await db.select('operation_setup', new URLSearchParams({ select: SETUP_ROW_COLUMNS, operation_id: `eq.${operationId}`, limit: '1' }));
    return found ?? null;
  }

  /** The farm's lifecycle as read (restore rule when no row). Never writes. */
  async function read(db, operationId) {
    const found = await row(db, operationId);
    if (found) return { status: found.status, status_reason: found.status_reason ?? null, row: found, created_before_cutover: null };
    const [cutover] = await admin.select('operation_setup_cutover', new URLSearchParams({ select: 'cutover_at', limit: '1' }));
    const [operation] = await db.select('operations', new URLSearchParams({ select: 'id,created_at', id: `eq.${operationId}`, limit: '1' }));
    const status = restoredStatus(operation?.created_at, cutover?.cutover_at);
    return { status, status_reason: null, row: null, created_before_cutover: status === 'completed' };
  }

  /** §7: the owner's first read or action creates the not_started row (farms made after the cutover). */
  async function ensure(ownerDb, operationId) {
    const current = await read(ownerDb, operationId);
    if (current.row || current.created_before_cutover) return current;
    try {
      await ownerDb.insert('operation_setup', { operation_id: operationId, status: 'not_started' });
    } catch (err) {
      if (!isConflict(err)) throw err;
    }
    return read(ownerDb, operationId);
  }

  /**
   * Owner status change along the guard's transitions; a missing (restored) row is inserted.
   * Returns false when the row no longer has the status the caller read (a stale write, §5
   * "Stale writes"): nothing was changed.
   */
  async function setStatus(ownerDb, operationId, current, next, actorId, extra = {}) {
    const at = now().toISOString();
    const patch = { status: next, status_changed_by: actorId, ...extra };
    if (!current.row) {
      try {
        await ownerDb.insert('operation_setup', { operation_id: operationId, status_changed_at: at, ...patch });
        return true;
      } catch (err) {
        if (!isConflict(err)) throw err;
        // A row appeared since the read (another request created it): stale unless it already
        // holds the status this write wanted.
        const now_ = await read(ownerDb, operationId);
        return now_.row?.status === next;
      }
    }
    // Conditional on the status the caller saw, so a stale side effect never undoes a newer change.
    const changed = await ownerDb.update('operation_setup', new URLSearchParams({ operation_id: `eq.${operationId}`, status: `eq.${current.status}` }), patch);
    return changed.length > 0;
  }

  async function storedItems(db, operationId) {
    const rows = await db.select('operation_setup_items', new URLSearchParams({ select: 'item_id,state', operation_id: `eq.${operationId}` }));
    return new Map(rows.filter((r) => SETUP_ITEM_IDS.includes(r.item_id)).map((r) => [r.item_id, r.state]));
  }

  async function setItem(ownerDb, operationId, itemId, state, actorId) {
    if (state === 'untouched') {
      await ownerDb.remove('operation_setup_items', new URLSearchParams({ operation_id: `eq.${operationId}`, item_id: `eq.${itemId}` }));
      return;
    }
    await ownerDb.upsert('operation_setup_items', { operation_id: operationId, item_id: itemId, state, updated_by: actorId }, 'operation_id,item_id');
  }

  /**
   * §7 carry-over, once per farm, lazily: when the farm has no stored settings item yet, the latest
   * state per settings section across its session conversations (owner JWT) is stored.
   */
  async function carryOver(ownerDb, operationId, actorId) {
    const stored = await storedItems(ownerDb, operationId);
    if (SETTINGS_SECTION_IDS.some((id) => stored.has(id))) return false;
    const conversations = await ownerDb.select('assistant_conversations', new URLSearchParams({
      select: 'id,captured_at', operation_id: `eq.${operationId}`, session_id: 'not.is.null', order: 'captured_at.desc',
    }));
    const latest = new Map();
    for (const c of conversations) {
      const turns = await ownerDb.select('assistant_transcript_turns', new URLSearchParams({
        select: 'turn_index,speaker,text', operation_id: `eq.${operationId}`, conversation_id: `eq.${c.id}`,
        speaker: 'eq.tool', order: 'turn_index.desc', limit: String(SECTION_STATE_READ_LIMIT),
      }));
      for (const [section, state] of statesFromTurns(turns)) if (!latest.has(section)) latest.set(section, state);
    }
    for (const [section, state] of latest) await setItem(ownerDb, operationId, section, state, actorId);
    return latest.size > 0;
  }

  return { read, ensure, setStatus, storedItems, setItem, carryOver };
}
