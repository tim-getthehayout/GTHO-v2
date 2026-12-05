/**
 * @file #437 PR C1 P3a (#557) — insert / update / archive previews and commit.
 * Brief: session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md §4.
 *
 * Preview tools write nothing. One table per preview, one preview per token, one token per commit.
 * Writes are enabled only when the farm is at stamp 64 or higher and the compiled ceiling is at
 * least the farm stamp. A look-only connection is refused before a token is issued or consumed.
 */
import { ToolError } from './tools-errors.js';
import { redactIntent } from './redact.js';
import { ENTITY_FIELDS } from '../entity-fields.js';
import { ENTITY_MODULES } from './entity-modules.js';
import {
  SERVER_SET_COLUMNS, OWNER_ONLY_COLUMNS,
} from '../table-rules.js';
import {
  isOffered, isWritableTable, tableInfo, describeTable, readableColumns,
} from './catalog.js';
import { RestError } from './rest.js';
import { RELEASED_SCHEMA_VERSION, CONNECTOR_WRITES_SCHEMA_VERSION } from '../../../data/schema-release.js';
import {
  windowOutlivesEvent,
  windowStartsBeforeEvent,
  eventStartFloorDate,
  findSamePaddockOverlaps,
  PADDOCK_ALREADY_HAS_WINDOW_IN_RANGE,
} from '../../../calcs/window-bounds.js';
import { eventCloseValidation, findGroupDayOverlapsFromWindows } from '../../../calcs/window-close-rules.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ROWS = 200;
const MAX_PAYLOAD_BYTES = 262144;
const ALWAYS_SERVER_SET = Object.freeze(SERVER_SET_COLUMNS.filter((c) => c !== 'farm_id'));

const FARM_TABLES = Object.freeze([
  'events', 'locations', 'farm_settings', 'stored_feed_plans', 'milk_pickups', 'calf_milk_feedings',
  'npk_price_history', 'historical_animal_basis', 'historical_feedings',
]);

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function accessLevelOf(begin) {
  return begin?.connection?.access_level === 'can_save' ? 'can_save' : 'look_only';
}

/** Throws ToolError for stamp / level gates that apply before a token is issued or consumed. */
export function assertWriteEnabled(begin, { beforeConsume: _beforeConsume = false } = {}) {
  const stamp = Number(begin?.schema_version);
  if (!Number.isInteger(stamp) || stamp < CONNECTOR_WRITES_SCHEMA_VERSION) {
    throw new ToolError('writes_not_enabled', 'Saving through this assistant is not enabled on this farm yet.');
  }
  if (accessLevelOf(begin) !== 'can_save') {
    throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
  }
}

export function assertCeiling(begin) {
  const stamp = Number(begin?.schema_version);
  if (Number.isInteger(stamp) && stamp > RELEASED_SCHEMA_VERSION) {
    throw new ToolError('schema_ahead', 'This farm is on a newer database than this assistant build. Update GTHO and try again.');
  }
}

function requireWritableTable(table, stamp) {
  if (!isOffered(table, stamp)) throw new ToolError('table_not_allowed', 'That table is not offered. Call list_tables.');
  if (!isWritableTable(table)) throw new ToolError('not_writable', `The assistant cannot save to ${table}.`);
  return table;
}

function columnMap(table) {
  const fields = ENTITY_FIELDS[table]?.fields || [];
  return {
    toKey: new Map(fields.map(([key, column]) => [column, key])),
    toColumn: new Map(fields.map(([key, column]) => [key, column])),
    fields,
  };
}

function ownerOnlyColumns(table) {
  return OWNER_ONLY_COLUMNS[table] || [];
}

function namedForbidden(table, stamp, row, { allowFarmId = false } = {}) {
  const described = describeTable(table, stamp);
  const byName = new Map(described.columns.map((c) => [c.column, c]));
  // Columns describe doesn't show (above stamp, or hidden) are not writable.
  const readable = new Set(readableColumns(table, stamp).map((c) => c.column));
  for (const col of Object.keys(row || {})) {
    if (col === 'farm_id' && allowFarmId) continue;
    if (ALWAYS_SERVER_SET.includes(col)) return col;
    if (ownerOnlyColumns(table).includes(col)) return col;
    if (!readable.has(col)) return col;
    const desc = byName.get(col);
    if (desc?.read_only) return col;
  }
  return null;
}

function farmsOf(begin) {
  return Array.isArray(begin?.farm?.farms) ? begin.farm.farms : [];
}

function resolveFarmId(table, begin, row) {
  if (!FARM_TABLES.includes(table)) {
    if (row && Object.hasOwn(row, 'farm_id')) throw new ToolError('not_writable', 'The assistant cannot set farm_id on this table.');
    return { farmId: null, defaulted: false };
  }
  const farms = farmsOf(begin);
  const supplied = row?.farm_id;
  if (farms.length === 1) {
    const only = farms[0].id;
    if (supplied != null && supplied !== only) {
      throw new ToolError('validation', 'farm_id is not one of this operation\'s farms.');
    }
    return { farmId: only, defaulted: supplied == null };
  }
  if (supplied == null || supplied === '') {
    throw new ToolError('farm_required', 'This operation has more than one farm. Ask which farm by name, then pass farm_id from context.');
  }
  if (!farms.some((f) => f.id === supplied)) {
    throw new ToolError('validation', 'farm_id is not one of this operation\'s farms.');
  }
  return { farmId: supplied, defaulted: false };
}

function mapErrorToColumn(table, message) {
  const { toColumn, toKey } = columnMap(table);
  const text = String(message);
  for (const [key, column] of toColumn) {
    if (text === key || text.startsWith(`${key} `) || text.includes(`${key} `) || text.startsWith(key)) return column;
  }
  for (const [column] of toKey) {
    if (text.includes(column)) return column;
  }
  return null;
}

function entityRecordFromRow(mod, row) {
  if (typeof mod.fromSupabaseShape === 'function') return mod.fromSupabaseShape(row);
  const rec = {};
  for (const [key, col] of Object.entries(mod.FIELDS || {})) rec[key] = row[col.sbColumn] ?? null;
  return rec;
}

function applyColumnsToRecord(mod, record, row) {
  const { toKey } = columnMapFromMod(mod);
  const next = { ...record };
  for (const [col, val] of Object.entries(row || {})) {
    const key = toKey.get(col);
    if (key) next[key] = val;
  }
  return next;
}

function columnMapFromMod(mod) {
  const fields = Object.entries(mod.FIELDS || {}).map(([key, v]) => [key, v.sbColumn]);
  const keyToColumn = new Map(fields);
  const columnToKey = new Map(fields.map(([k, c]) => [c, k]));
  return { toKey: columnToKey, toColumn: keyToColumn, columnToKey, keyToColumn };
}

function stripOwnerOnly(table, after) {
  const out = { ...after };
  for (const col of ownerOnlyColumns(table)) delete out[col];
  return out;
}

function previewLabel(tool, table, count) {
  const verb = tool === 'insert' ? 'Insert' : tool === 'update' ? 'Update' : 'Archive';
  const noun = count === 1 ? table : table;
  const text = `${verb} ${count} ${noun}`;
  return text.length <= 120 ? text : text.slice(0, 120);
}

/** Test-only: run after apply_rows returns and committedResult is set. */
let afterApplyRowsForTest = null;
export function setAfterApplyRowsForTest(fn) {
  afterApplyRowsForTest = typeof fn === 'function' ? fn : null;
}

/** Attempts to mark a token committed after apply_rows succeeds. */
export const COMMITTED_FINISH_ATTEMPTS = 3;
/** Linear delay (ms) between those finish_commit retries. */
export const COMMITTED_FINISH_RETRY_DELAY_MS = 100;

const defaultCommittedFinishSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let committedFinishSleep = defaultCommittedFinishSleep;
let committedFinishRetryDelayMs = COMMITTED_FINISH_RETRY_DELAY_MS;

/** Test-only: inject sleep and/or delay so retry tests stay fast. */
export function setCommittedFinishRetryForTest({ sleep, delayMs } = {}) {
  committedFinishSleep = typeof sleep === 'function' ? sleep : defaultCommittedFinishSleep;
  committedFinishRetryDelayMs = Number.isFinite(delayMs) ? delayMs : COMMITTED_FINISH_RETRY_DELAY_MS;
}

async function markCommittedWithRetry(markCommitted, result) {
  let lastErr;
  for (let attempt = 1; attempt <= COMMITTED_FINISH_ATTEMPTS; attempt += 1) {
    try {
      await markCommitted(result);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < COMMITTED_FINISH_ATTEMPTS) {
        await committedFinishSleep(committedFinishRetryDelayMs);
      }
    }
  }
  throw lastErr;
}

function requireRowList(rows) {
  if (!Array.isArray(rows) || rows.length < 1) throw new ToolError('validation', 'rows must be a list of 1–200 items.');
  if (rows.length > MAX_ROWS) throw new ToolError('too_large', `rows must be at most ${MAX_ROWS}.`);
  return rows;
}

function assertPayloadSize(payload) {
  const bytes = new TextEncoder().encode(canonicalJson(payload)).length;
  if (bytes > MAX_PAYLOAD_BYTES) throw new ToolError('too_large', 'That preview is too large. Split it into smaller batches.');
}

function catalogTypeCheck(table, stamp, column, value) {
  const col = readableColumns(table, stamp).find((c) => c.column === column);
  if (!col) return `${column} is not a column of this table.`;
  if (value == null) return col.nullable || col.hasDefault ? null : `${column} is required.`;
  if (col.type === 'uuid' && (typeof value !== 'string' || !UUID.test(value))) return `${column} must be a UUID.`;
  if (['int2', 'int4', 'int8', 'numeric', 'float4', 'float8'].includes(col.type) && !Number.isFinite(Number(value))) {
    return `${column} must be a number.`;
  }
  if (col.type === 'bool' && typeof value !== 'boolean') return `${column} must be true or false.`;
  return null;
}

async function issueToken(db, begin, { tool, table, rows, readVersions, label, payload }) {
  const hash = await sha256Hex(canonicalJson(payload));
  try {
    return await db.rpc('connector_issue_confirm_token', {
      p_preview_call_id: begin.call_id,
      p_tool: tool,
      p_target_table: table,
      p_payload_hash: hash,
      p_read_versions: readVersions,
      p_row_count: rows.length,
      p_label: label,
      p_payload: payload,
    });
  } catch (err) {
    const text = rpcMessage(err);
    if (/look-only/.test(text)) {
      throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
    }
    throw err;
  }
}

function finishPreview(begin, { tool, table, rows, token, tokenHint, expiresAt }) {
  return {
    result: {
      label: previewLabel(tool, table, rows.length),
      table,
      tool,
      row_count: rows.length,
      rows,
      token: token ?? null,
      token_hint: tokenHint ?? null,
      expires_at: expiresAt ?? null,
    },
    rows: rows.length,
    table,
  };
}

function blockingValidation(previewRows) {
  return previewRows.some((r) => (r.validation || []).some((v) => v.blocking !== false && v.message));
}

/** Normalise validation entries to {column, message} for the preview (drop internal flags). */
function publicValidation(previewRows) {
  return previewRows.map((r) => ({
    ...r,
    validation: (r.validation || []).map(({ column, message }) => ({ column, message })),
  }));
}

export async function previewInsert(args, { begin, db }) {
  assertWriteEnabled(begin);
  assertCeiling(begin);
  if (accessLevelOf(begin) !== 'can_save') {
    throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
  }
  const table = requireWritableTable(args.table, begin.schema_version);
  const input = requireRowList(args.rows);
  const operationId = begin.farm.operation_id;
  const mod = ENTITY_MODULES[table];
  const previews = [];

  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ToolError('validation', 'Each insert row is an object of column names.');
    }
    const forbidden = namedForbidden(table, begin.schema_version, raw, { allowFarmId: FARM_TABLES.includes(table) });
    if (forbidden) {
      throw new ToolError('not_writable', `The assistant cannot set ${forbidden} on ${table}.`);
    }
    const { farmId, defaulted: farmDefaulted } = resolveFarmId(table, begin, raw);
    const userCols = { ...raw };
    delete userCols.id;
    delete userCols.operation_id;
    delete userCols.created_at;
    delete userCols.updated_at;
    if (FARM_TABLES.includes(table)) userCols.farm_id = farmId;

    const defaulted = [];
    const validation = [];
    let after;
    const id = crypto.randomUUID();

    if (mod?.create && mod?.validate && mod?.toSupabaseShape) {
      const blank = mod.create({ operationId });
      const withUser = applyColumnsToRecord(mod, blank, userCols);
      withUser.id = id;
      withUser.operationId = operationId;
      if (farmId) withUser.farmId = farmId;
      const { columnToKey } = columnMapFromMod(mod);
      for (const [column, key] of columnToKey) {
        if (ALWAYS_SERVER_SET.includes(column)) continue;
        if (column === 'farm_id' && farmDefaulted) {
          defaulted.push({ column: 'farm_id', value: farmId, source: 'farm' });
          continue;
        }
        const userNamed = Object.hasOwn(raw, column);
        const blankVal = blank[key];
        const nowVal = withUser[key];
        if (!userNamed && nowVal != null && nowVal === blankVal) {
          defaulted.push({ column, value: nowVal, source: 'entity.create' });
        }
      }
      const checked = mod.validate(withUser);
      if (!checked.valid) {
        for (const message of checked.errors) validation.push({ column: mapErrorToColumn(table, message), message });
      }
      after = stripOwnerOnly(table, mod.toSupabaseShape(withUser));
      after.id = id;
      after.operation_id = operationId;
      if (farmId) after.farm_id = farmId;
    } else {
      after = { id, operation_id: operationId, ...userCols };
      if (farmId) after.farm_id = farmId;
      if (farmDefaulted) defaulted.push({ column: 'farm_id', value: farmId, source: 'farm' });
      for (const [col, val] of Object.entries(userCols)) {
        const msg = catalogTypeCheck(table, begin.schema_version, col, val);
        if (msg) validation.push({ column: col, message: msg });
      }
    }

    const leftBlank = readableColumns(table, begin.schema_version)
      .filter((c) => !ALWAYS_SERVER_SET.includes(c.column) && c.column !== 'farm_id')
      .filter((c) => after[c.column] == null && !defaulted.some((d) => d.column === c.column))
      .map((c) => c.column);

    const changed = Object.keys(raw).filter((c) => !ALWAYS_SERVER_SET.includes(c) && c !== 'farm_id');
    previews.push({ id, before: null, after, changed, left_blank: leftBlank, defaulted, validation });
  }

  const batchAfters = previews.map((p) => p.after);
  for (const preview of previews) {
    await appendWindowWriteValidation(table, begin, db, preview.after, preview.validation, null, batchAfters);
    await appendLactationWriteValidation(table, begin, db, preview.after, preview.validation);
  }

  if (blockingValidation(previews)) {
    throw new ToolError('validation', 'The preview has validation problems. Nothing was saved.', { rows: publicValidation(previews) });
  }
  const publicRows = publicValidation(previews);
  const payload = {
    operation_id: operationId,
    actor_user_id: db.actorUserId,
    tool: 'insert',
    table,
    rows: publicRows.map((r) => ({ id: r.id, before: r.before, after: r.after })),
    read_versions: {},
  };
  assertPayloadSize(payload);
  const label = previewLabel('insert', table, publicRows.length);
  const issued = await issueToken(db, begin, { tool: 'insert', table, rows: publicRows, readVersions: {}, label, payload });
  return finishPreview(begin, {
    tool: 'insert', table, rows: publicRows,
    token: issued?.token, tokenHint: issued?.token_hint, expiresAt: issued?.expires_at,
  });
}

async function loadRow(db, begin, table, id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw new ToolError('validation', 'Each row needs a UUID id.');
  const cols = readableColumns(table, begin.schema_version);
  const params = new URLSearchParams();
  params.set('select', cols.map((c) => c.column).join(','));
  if (table === 'operations') params.append('id', `eq.${begin.farm.operation_id}`);
  else params.append('operation_id', `eq.${begin.farm.operation_id}`);
  params.append('id', `eq.${id}`);
  params.set('limit', '1');
  const rows = await db.select(table, params);
  if (!rows.length) throw new ToolError('not_found', 'No such row on this farm.');
  return rows[0];
}

function nowIsoFrom(now) {
  const n = typeof now === 'function' ? now() : Date.now();
  return new Date(n).toISOString();
}

function tableHasColumn(table, stamp, column) {
  return readableColumns(table, stamp).some((c) => c.column === column);
}

function stampUpdatedAt(table, stamp, after, nowIso) {
  if (tableHasColumn(table, stamp, 'updated_at')) after.updated_at = nowIso;
  return after;
}

function diffChanged(before, after) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  return [...keys].filter((k) => JSON.stringify(after?.[k]) !== JSON.stringify(before?.[k])).sort();
}

async function selectScoped(db, begin, table, filters) {
  const cols = readableColumns(table, begin.schema_version);
  const params = new URLSearchParams();
  params.set('select', cols.map((c) => c.column).join(','));
  params.append('operation_id', `eq.${begin.farm.operation_id}`);
  for (const [column, value] of Object.entries(filters)) params.append(column, `eq.${value}`);
  params.set('limit', '1000');
  return db.select(table, params);
}

/**
 * Overlay this preview's after-rows onto a DB sibling list. Ids present in the
 * batch replace the stored row so a multi-row update is checked against the
 * post-change ranges, not the stale ones. New insert rows are included only
 * when includeNew is true (overlap / group-overlap). They are left out of the
 * start-floor list so two first windows in one insert do not reject the earlier
 * start as "before the event started."
 */
function mergeSiblingWindows(dbWindows, batchAfters, { excludeId = null, includeNew = true } = {}) {
  const dbIds = new Set();
  for (const row of dbWindows) {
    if (row?.id) dbIds.add(row.id);
  }
  const batchIds = new Set();
  for (const row of batchAfters) {
    if (row?.id) batchIds.add(row.id);
  }
  const out = [];
  for (const row of dbWindows) {
    if (row?.id && (row.id === excludeId || batchIds.has(row.id))) continue;
    out.push(row);
  }
  for (const row of batchAfters) {
    if (row?.id && row.id === excludeId) continue;
    if (!includeNew && row?.id && !dbIds.has(row.id)) continue;
    out.push(row);
  }
  return out;
}

/**
 * Lactation cohorts (063, catalog 63) belong to a female bulk lot. The 063 SQL cannot check that
 * (the in-app writer only offers the actions on female bulk lots), so the preview does.
 * A head count above the lot's is a warning only: reads cap the sum at the lot's head count.
 */
async function appendLactationWriteValidation(table, begin, db, after, validation) {
  if (table !== 'animal_lactation_periods') return;
  const message = 'Lactation cohorts belong to a female bulk lot.';
  let animal = null;
  if (typeof after.animal_id === 'string' && UUID.test(after.animal_id)) {
    try {
      animal = await loadRow(db, begin, 'animals', after.animal_id);
    } catch (err) {
      if (!(err instanceof ToolError && err.code === 'not_found')) throw err;
    }
  }
  if (!animal || animal.is_bulk !== true || animal.sex !== 'female') {
    validation.push({ column: 'animal_id', message });
    return;
  }
  const lotHeads = Number(animal.bulk_head_count);
  if (Number.isFinite(lotHeads) && Number(after.head_count) > lotHeads) {
    validation.push({
      column: 'head_count',
      message: `This cohort has more heads than the lot (${lotHeads}). Reads cap the lactating heads at the lot's head count.`,
      blocking: false,
    });
  }
}

async function appendWindowWriteValidation(table, begin, db, after, validation, before = null, batchAfters = []) {
  if (table === 'events') {
    if (!after.date_out) return;
    if (before && before.date_out === after.date_out && (before.time_out ?? null) === (after.time_out ?? null)) return;
    const eventId = after.id;
    if (typeof eventId !== 'string') return;
    const [groupWindows, paddockWindows] = await Promise.all([
      selectScoped(db, begin, 'event_group_windows', { event_id: eventId }),
      selectScoped(db, begin, 'event_paddock_windows', { event_id: eventId }),
    ]);
    const close = eventCloseValidation(after, { groupWindows, paddockWindows });
    if (!close.ok) validation.push({ column: close.column, message: close.message });
    return;
  }
  if (table !== 'event_group_windows' && table !== 'event_paddock_windows') return;
  const eventId = after.event_id;
  if (typeof eventId === 'string') {
    let event;
    try {
      event = await loadRow(db, begin, 'events', eventId);
    } catch (err) {
      if (!(err instanceof ToolError && err.code === 'not_found')) throw err;
      event = null;
    }
    const [groupWindows, paddockWindows] = await Promise.all([
      selectScoped(db, begin, 'event_group_windows', { event_id: eventId }),
      selectScoped(db, begin, 'event_paddock_windows', { event_id: eventId }),
    ]);
    const kind = table === 'event_group_windows' ? 'group' : 'paddock';
    if (event) {
      const bound = windowOutlivesEvent(event, after, { kind });
      if (!bound.ok) validation.push({ column: bound.column, message: bound.message });
      const floor = eventStartFloorDate({
        groupWindows: table === 'event_group_windows'
          ? mergeSiblingWindows(groupWindows, batchAfters, { excludeId: after.id ?? null, includeNew: false })
          : groupWindows,
        paddockWindows: table === 'event_paddock_windows'
          ? mergeSiblingWindows(paddockWindows, batchAfters, { excludeId: after.id ?? null, includeNew: false })
          : paddockWindows,
        excludeWindowId: after.id ?? null,
      });
      const startBound = windowStartsBeforeEvent(floor, after, { kind });
      if (!startBound.ok) validation.push({ column: startBound.column, message: startBound.message });
    }
    if (table === 'event_paddock_windows') {
      const overlaps = findSamePaddockOverlaps(after, {
        ignoreWindowIds: after.id ? [after.id] : [],
        windows: mergeSiblingWindows(paddockWindows, batchAfters, { excludeId: after.id ?? null, includeNew: true }),
      });
      if (overlaps.length) {
        validation.push({
          column: PADDOCK_ALREADY_HAS_WINDOW_IN_RANGE.column,
          message: PADDOCK_ALREADY_HAS_WINDOW_IN_RANGE.message,
        });
      }
    }
  }
  if (table === 'event_group_windows' && after.group_id && after.date_joined) {
    const siblings = await selectScoped(db, begin, 'event_group_windows', { group_id: after.group_id });
    const overlaps = findGroupDayOverlapsFromWindows(after, {
      ignoreWindowIds: after.id ? [after.id] : [],
      windows: mergeSiblingWindows(siblings, batchAfters, { excludeId: after.id ?? null, includeNew: true }),
    });
    for (const overlap of overlaps) {
      validation.push({
        column: 'date_joined',
        message: `This group would be in two places from ${overlap.start} to ${overlap.end || 'open'}.`,
        blocking: false,
      });
    }
  }
}

function isArchivedRow(_table, row) {
  // Presence in the row: archived true, or archived_at / deleted_at non-null.
  if (Object.hasOwn(row, 'archived') && row.archived === true) return true;
  if (row.archived_at) return true;
  if (row.deleted_at) return true;
  return false;
}

function archivePatch(table, stamp, nowIso) {
  const cols = readableColumns(table, stamp).map((c) => c.column);
  const patch = {};
  if (cols.includes('archived')) patch.archived = true;
  if (cols.includes('archived_at')) patch.archived_at = nowIso;
  if (cols.includes('deleted_at')) patch.deleted_at = nowIso;
  return patch;
}

export async function previewUpdate(args, { begin, db, now }) {
  assertWriteEnabled(begin);
  assertCeiling(begin);
  if (accessLevelOf(begin) !== 'can_save') {
    throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
  }
  const table = requireWritableTable(args.table, begin.schema_version);
  const input = requireRowList(args.rows);
  const operationId = begin.farm.operation_id;
  const mod = ENTITY_MODULES[table];
  const previews = [];
  const readVersions = {};

  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.id !== 'string') {
      throw new ToolError('validation', 'Each update row is {id, changes}.');
    }
    const changes = raw.changes;
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
      throw new ToolError('validation', 'Each update row needs a changes object.');
    }
    const forbidden = namedForbidden(table, begin.schema_version, changes, { allowFarmId: false });
    if (forbidden) throw new ToolError('not_writable', `The assistant cannot set ${forbidden} on ${table}.`);
    if (Object.hasOwn(changes, 'farm_id')) {
      // farm_id on an existing row is not a §4.5 choice; it is server-set after insert.
      throw new ToolError('not_writable', `The assistant cannot set farm_id on ${table}.`);
    }
    const before = await loadRow(db, begin, table, raw.id);
    if (before.updated_at) readVersions[raw.id] = before.updated_at;
    const validation = [];
    let after;
    if (mod?.fromSupabaseShape && mod?.validate && mod?.toSupabaseShape) {
      const record = applyColumnsToRecord(mod, entityRecordFromRow(mod, before), changes);
      record.operationId = operationId;
      const checked = mod.validate(record);
      if (!checked.valid) {
        for (const message of checked.errors) validation.push({ column: mapErrorToColumn(table, message), message });
      }
      after = stripOwnerOnly(table, { ...before, ...mod.toSupabaseShape(record), id: raw.id, operation_id: operationId });
    } else {
      after = { ...before, ...changes, id: raw.id, operation_id: operationId };
      for (const [col, val] of Object.entries(changes)) {
        const msg = catalogTypeCheck(table, begin.schema_version, col, val);
        if (msg) validation.push({ column: col, message: msg });
      }
    }
    stampUpdatedAt(table, begin.schema_version, after, nowIsoFrom(now));
    const changed = diffChanged(before, after);
    previews.push({
      id: raw.id, before, after, changed, left_blank: [], defaulted: [], validation,
    });
  }

  const batchAfters = previews.map((p) => p.after);
  for (const preview of previews) {
    await appendWindowWriteValidation(table, begin, db, preview.after, preview.validation, preview.before, batchAfters);
    await appendLactationWriteValidation(table, begin, db, preview.after, preview.validation);
  }

  if (blockingValidation(previews)) {
    throw new ToolError('validation', 'The preview has validation problems. Nothing was saved.', { rows: publicValidation(previews) });
  }
  const publicRows = publicValidation(previews);
  const payload = {
    operation_id: operationId,
    actor_user_id: db.actorUserId,
    tool: 'update',
    table,
    rows: publicRows.map((r) => ({ id: r.id, before: r.before, after: r.after })),
    read_versions: readVersions,
  };
  assertPayloadSize(payload);
  const label = previewLabel('update', table, publicRows.length);
  const issued = await issueToken(db, begin, { tool: 'update', table, rows: publicRows, readVersions, label, payload });
  return finishPreview(begin, {
    tool: 'update', table, rows: publicRows,
    token: issued?.token, tokenHint: issued?.token_hint, expiresAt: issued?.expires_at,
  });
}

export async function previewArchive(args, { begin, db, now }) {
  assertWriteEnabled(begin);
  assertCeiling(begin);
  if (accessLevelOf(begin) !== 'can_save') {
    throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
  }
  const table = typeof args.table === 'string' ? args.table : '';
  if (!isOffered(table, begin.schema_version)) throw new ToolError('table_not_allowed', 'That table is not offered. Call list_tables.');
  if (!isWritableTable(table)) throw new ToolError('not_writable', `The assistant cannot save to ${table}.`);
  const info = tableInfo(table);
  if (!info.archivable) throw new ToolError('not_archivable', `${table} cannot be archived. File a gap if the farmer needs this row removed.`);
  const input = requireRowList(args.rows);
  const operationId = begin.farm.operation_id;
  const nowIso = nowIsoFrom(now);
  const previews = [];
  const readVersions = {};
  const patch = archivePatch(table, begin.schema_version, nowIso);

  for (const raw of input) {
    const id = raw?.id;
    const before = await loadRow(db, begin, table, id);
    if (before.updated_at) readVersions[id] = before.updated_at;
    const after = { ...before, ...patch, id, operation_id: operationId };
    stampUpdatedAt(table, begin.schema_version, after, nowIsoFrom(now));
    const validation = [];
    if (isArchivedRow(table, before)) {
      validation.push({ column: Object.keys(patch)[0] || 'archived', message: 'This row is already archived.', blocking: false });
    }
    previews.push({
      id, before, after, changed: diffChanged(before, after), left_blank: [], defaulted: [], validation,
    });
  }

  const publicRows = publicValidation(previews);
  const payload = {
    operation_id: operationId,
    actor_user_id: db.actorUserId,
    tool: 'archive',
    table,
    rows: publicRows.map((r) => ({ id: r.id, before: r.before, after: r.after })),
    read_versions: readVersions,
  };
  assertPayloadSize(payload);
  const label = previewLabel('archive', table, publicRows.length);
  const issued = await issueToken(db, begin, { tool: 'archive', table, rows: publicRows, readVersions, label, payload });
  return finishPreview(begin, {
    tool: 'archive', table, rows: publicRows,
    token: issued?.token, tokenHint: issued?.token_hint, expiresAt: issued?.expires_at,
  });
}

function rpcMessage(err) {
  return `${err?.message ?? ''} ${err?.body?.details ?? ''} ${err?.body?.message ?? ''}`;
}

export async function commitPreview(args, { begin, db }) {
  assertWriteEnabled(begin, { beforeConsume: true });
  const token = args.token;
  const key = args.idempotency_key;
  if (typeof token !== 'string' || !token) throw new ToolError('validation', 'token is required.');
  if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
    throw new ToolError('validation', 'idempotency_key must be 8–128 characters.');
  }

  let consumed;
  try {
    consumed = await db.rpc('connector_consume_confirm_token', {
      p_commit_call_id: begin.call_id,
      p_token: token,
      p_idempotency_key: key,
    });
  } catch (err) {
    if (err instanceof RestError && /look-only/.test(rpcMessage(err))) {
      throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
    }
    throw err;
  }

  const status = consumed?.status;
  if (status === 'not_found') throw new ToolError('not_found', 'That confirm token was not found.');
  if (status === 'expired') throw new ToolError('token_expired', 'That confirm token has expired. Preview the save again.');
  if (status === 'used') throw new ToolError('token_used', 'That confirm token was already used.');
  if (status === 'replay') {
    const stored = consumed.commit_result || {};
    return {
      result: {
        status: 'committed',
        table: stored.table ?? consumed.target_table,
        tool: stored.tool ?? consumed.tool,
        row_count: stored.row_count ?? 0,
        rows: stored.ids ? stored.ids.map((id) => ({ id })) : (stored.rows ?? []),
        label: stored.label ?? 'Saved',
        replayed: true,
      },
      rows: stored.row_count ?? 0,
      table: stored.table ?? consumed.target_table,
    };
  }
  if (status !== 'ok') throw new ToolError('internal', 'The confirm token could not be used.');

  // After consume the token is pending until finish_commit. Failures before
  // rows are applied must mark it failed. Once apply succeeds, never mark
  // failed: retry finish_commit('committed') so the farmer is not told the
  // save failed and invited to insert the same rows again.
  const payload = consumed.payload;
  let finished = false;
  let finishStarted = false;
  let committedResult = null;
  const finishFailed = async (code, message) => {
    if (finished) return;
    finished = true;
    try {
      await db.rpc('connector_finish_commit', { p_token_id: consumed.token_id, p_status: 'failed', p_result: { error: { code, message } } });
    } catch { /* still throw the original */ }
  };
  const fail = async (code, message) => {
    await finishFailed(code, message);
    throw new ToolError(code, message);
  };
  const markCommitted = async (result) => {
    await db.rpc('connector_finish_commit', { p_token_id: consumed.token_id, p_status: 'committed', p_result: result });
    finished = true;
  };
  const committedReply = (result) => ({
    result: {
      status: 'committed',
      table: result.table,
      tool: result.tool,
      row_count: result.row_count,
      rows: (result.ids || []).map((id) => ({ id })),
      label: result.label,
    },
    rows: result.row_count,
    table: result.table,
  });

  try {
    const recomputed = await sha256Hex(canonicalJson(payload));
    if (recomputed !== consumed.payload_hash) {
      await fail('token_mismatch', 'The stored preview no longer matches. Preview the save again.');
    }

    try {
      assertCeiling(begin);
    } catch (err) {
      if (err instanceof ToolError) await fail(err.code, err.message);
      throw err;
    }

    let fenced;
    try {
      fenced = await db.rpc('connector_restore_in_progress');
    } catch (err) {
      if (err instanceof RestError && err.status === 404) {
        await fail('internal', 'The call failed. Try again.');
      }
      const text = rpcMessage(err);
      if (/look-only/.test(text)) await fail('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
      throw err;
    }
    if (fenced === true) await fail('restore_in_progress', 'A restore is in progress on this farm. Try again when it finishes.');

    let applied;
    try {
      applied = await db.rpc('connector_apply_rows', {
        p_commit_call_id: begin.call_id,
        p_op: consumed.tool,
        p_table: consumed.target_table,
        p_rows: payload?.rows ?? [],
      });
    } catch (err) {
      const text = rpcMessage(err);
      if (/look-only/.test(text)) await fail('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
      if (/restore-in-progress/.test(text)) await fail('restore_in_progress', 'A restore is in progress on this farm. Try again when it finishes.');
      if (/connector-conflict/.test(text)) await fail('conflict', 'This row changed since the preview. Preview the save again.');
      throw err;
    }

    // Set this first so a throw while finishing the label or reply cannot
    // mark the token failed after the rows have already been applied.
    const appliedIds = applied?.ids || [];
    committedResult = {
      table: consumed.target_table,
      tool: consumed.tool,
      row_count: applied?.row_count ?? appliedIds.length,
      ids: appliedIds,
      label: 'Saved',
    };
    afterApplyRowsForTest?.(applied);
    committedResult.label = previewLabel(consumed.tool, consumed.target_table, committedResult.row_count);
    try {
      finishStarted = true;
      await markCommittedWithRetry(markCommitted, committedResult);
    } catch { /* all retries failed; still report committed, never mark failed */ }
    return committedReply(committedResult);
  } catch (err) {
    if (committedResult) {
      if (!finished && !finishStarted) {
        try { await markCommittedWithRetry(markCommitted, committedResult); } catch { /* never mark failed after a commit */ }
      }
      return committedReply(committedResult);
    }
    if (!finished) {
      const code = err instanceof ToolError ? err.code : 'internal';
      const message = err instanceof ToolError ? err.message : 'The save could not be completed.';
      await finishFailed(code, message);
    }
    if (err instanceof ToolError) throw err;
    throw new ToolError('internal', 'The save could not be completed.');
  }
}


export async function reportGap(args, { begin, db }) {
  const asked = args?.asked;
  const reason = args?.reason;
  if (typeof asked !== 'string' || !asked.trim()) throw new ToolError('validation', 'asked is required.');
  if (typeof reason !== 'string' || !reason.trim()) throw new ToolError('validation', 'reason is required.');
  if (asked.length > 2000 || reason.length > 2000) throw new ToolError('too_large', 'asked and reason must each be at most 2,000 characters.');
  const gapId = await db.rpc('connector_log_gap', {
    p_call_id: begin.call_id,
    p_asked: asked,
    p_asked_redacted: redactIntent(asked, { asked, reason }),
    p_reason: reason,
  });
  return { result: { gap_id: gapId }, rows: 0 };
}

/**
 * Convenience over insert into submissions. The preview and token are the same as insert;
 * commit applies the stored payload (tool = insert). submitter_id is the bot login.
 * Columns set: id, operation_id, submitter_id, app, type, area, note, first_note, title,
 * status, priority, thread, filed_at, created_at, updated_at (plus entity.create defaults
 * that are left blank when unused).
 */
export async function fileFeedback(args, { begin, db }) {
  const area = args?.area;
  const text = args?.text;
  if (typeof area !== 'string' || !area.trim()) throw new ToolError('validation', 'area is required.');
  if (typeof text !== 'string' || !text.trim()) throw new ToolError('validation', 'text is required.');
  if (area.length > 200 || text.length > 4000) throw new ToolError('too_large', 'That feedback is too long.');
  const nowIso = new Date().toISOString();
  const title = text.trim().length <= 80 ? text.trim() : `${text.trim().slice(0, 77)}...`;
  const row = {
    type: 'feedback',
    area: area.trim(),
    note: text.trim(),
    first_note: text.trim(),
    title,
    filed_at: nowIso,
  };
  if (db.actorUserId) row.submitter_id = db.actorUserId;
  const preview = await previewInsert({ table: 'submissions', rows: [row] }, { begin, db });
  return preview;
}

