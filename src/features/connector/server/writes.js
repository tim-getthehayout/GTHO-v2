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
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, CONNECTOR_WRITES_SCHEMA_VERSION, ONBOARDING_PR_D_SCHEMA_VERSION,
  isConnectorBatchTransferReleased,
} from '../../../data/schema-release.js';
import {
  windowOutlivesEvent,
  windowStartsBeforeEvent,
  eventStartFloorDate,
  findSamePaddockOverlaps,
  PADDOCK_ALREADY_HAS_WINDOW_IN_RANGE,
} from '../../../calcs/window-bounds.js';
import { eventCloseValidation, findGroupDayOverlapsFromWindows } from '../../../calcs/window-close-rules.js';
import { farmToday } from '../../../calcs/primitives/time.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Row and stored-payload caps by tool. bulk_insert (PR D, migration 065) is the only tool with
 * 400 rows and 1 MiB; insert / update / archive keep 200 rows and 256 KiB (S0 ruling 4).
 * The database CHECKs and connector_apply_rows / connector_log_writes enforce the same numbers.
 */
export const TOOL_LIMITS = Object.freeze({
  insert: Object.freeze({ rows: 200, payloadBytes: 262144 }),
  update: Object.freeze({ rows: 200, payloadBytes: 262144 }),
  archive: Object.freeze({ rows: 200, payloadBytes: 262144 }),
  bulk_insert: Object.freeze({ rows: 400, payloadBytes: 1048576 }),
});
/** Q-D6 A: the tables bulk_insert accepts (farms and operations are excluded). */
export const BULK_INSERT_TABLES = Object.freeze([
  'locations', 'groups', 'animal_classes', 'animals', 'animal_group_memberships',
  'feed_types', 'forage_types', 'batches',
  // Guided-setup draft placements (D3-M1 spec §15.5, Q-L4 default B): where each imported batch is
  // stored. Reused by the feed-locations import later. Rows are checked by appendPlacementValidation.
  'batch_location_balances', 'batch_moves',
]);
/** Rows per page in a trimmed bulk_insert preview (counts, one page, per-row errors). */
export const BULK_PREVIEW_PAGE_ROWS = 25;
/** §13 ruling 4: per-row errors (and warnings) returned to the model are capped at 50; the
 * totals stay exact (counts.errors / errors_total). */
export const BULK_PREVIEW_MAX_ISSUES = 50;
const SOURCE_DOCUMENT_MAX = 120;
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
  const verb = tool === 'insert' || tool === 'bulk_insert' ? 'Insert' : tool === 'update' ? 'Update' : 'Archive';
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

function requireRowList(rows, tool = 'insert') {
  const max = TOOL_LIMITS[tool].rows;
  if (!Array.isArray(rows) || rows.length < 1) throw new ToolError('validation', `rows must be a list of 1–${max} items.`);
  if (rows.length > max) throw new ToolError('too_large', `rows must be at most ${max}.`);
  return rows;
}

function assertPayloadSize(payload, tool = 'insert') {
  const bytes = new TextEncoder().encode(canonicalJson(payload)).length;
  if (bytes > TOOL_LIMITS[tool].payloadBytes) throw new ToolError('too_large', 'That preview is too large. Split it into smaller batches.');
}

export function isOnboardingConnection(begin) {
  return begin?.connection?.kind === 'onboarding';
}

/**
 * §3.6: on an onboarding connection every insert / update / archive / bulk_insert names its
 * source document (1–120 characters). Other connections do not take one (returns null).
 */
export function sourceDocumentFor(begin, value) {
  if (!isOnboardingConnection(begin)) return null;
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (text.length < 1 || text.length > SOURCE_DOCUMENT_MAX) {
    throw new ToolError('validation', `source_document is required on onboarding saves: name the document the rows came from, 1–${SOURCE_DOCUMENT_MAX} characters.`);
  }
  return text;
}

/** Onboarding saves need migration 065 (source tagging, onboarding-live check). */
function assertOnboardingSchema(begin) {
  if (!isOnboardingConnection(begin)) return;
  const stamp = Number(begin?.schema_version);
  if (!Number.isInteger(stamp) || stamp < ONBOARDING_PR_D_SCHEMA_VERSION) {
    throw new ToolError('writes_not_enabled', 'Saving during onboarding is not enabled on this farm yet.');
  }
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

async function issueToken(db, begin, { tool, table, rows, readVersions, label, payload, sourceDocument = null, markers = null }) {
  const hash = await sha256Hex(canonicalJson(payload));
  const params = {
    p_preview_call_id: begin.call_id,
    p_tool: tool,
    p_target_table: table,
    p_payload_hash: hash,
    p_read_versions: readVersions,
    p_row_count: rows.length,
    p_label: label,
    p_payload: payload,
  };
  // Only sent when set, so a farm assistant on a 064 database still resolves the 8-argument RPC.
  if (sourceDocument != null) params.p_source_document = sourceDocument;
  // §14 ruling 6: bulk_insert markers live beside the token, outside the hashed payload.
  if (markers != null) params.p_preview_markers = markers;
  try {
    return await db.rpc('connector_issue_confirm_token', params);
  } catch (err) {
    const text = rpcMessage(err);
    if (/look-only/.test(text)) {
      throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
    }
    if (/bulk-insert-onboarding-only/.test(text)) {
      throw new ToolError('not_onboarding', 'bulk_insert is only available during farm onboarding.');
    }
    if (/source-document-(required|too-long)/.test(text)) {
      throw new ToolError('validation', `source_document is required on onboarding saves: name the document the rows came from, 1–${SOURCE_DOCUMENT_MAX} characters.`);
    }
    if (/payload_check|row_count_check/.test(text)) {
      throw new ToolError('too_large', 'That preview is too large. Split it into smaller batches.');
    }
    throw err;
  }
}

/**
 * How the caller names a preview to commit it. An onboarding login gets an opaque preview id and
 * never the confirm token (§14 ruling 5); a farm assistant gets the token as before.
 */
export function previewRef(issued) {
  if (issued?.preview_id) return { preview_id: issued.preview_id, token_hint: issued.token_hint ?? null, expires_at: issued.expires_at ?? null };
  return { token: issued?.token ?? null, token_hint: issued?.token_hint ?? null, expires_at: issued?.expires_at ?? null };
}

/** Preview ids from 065 issue_confirm_token on an onboarding connection. */
export const PREVIEW_ID = /^gtp_[A-Za-z0-9_-]{8,128}$/;

export const PREVIEW_NEXT_STEP = 'STOP HERE. Nothing is saved yet. Do NOT call commit in this turn. Show this preview to the farmer in plain farm words, ask for a clear yes, and end your turn. Call commit with this token only in a later turn, after the farmer\'s next message explicitly confirms this preview. Earlier messages, such as the original request, "go ahead" or "let\'s try again", are not confirmation.';

function finishPreview(begin, { tool, table, rows, issued }) {
  return {
    result: {
      label: previewLabel(tool, table, rows.length),
      table,
      tool,
      row_count: rows.length,
      rows,
      ...previewRef(issued),
      ...(isOnboardingConnection(begin) ? {} : { next_step: PREVIEW_NEXT_STEP }),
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

/**
 * §15 ruling 5 (Design slice 3 answer 2): on an onboarding connection set_farm_settings is the only
 * way to write farm_settings, so the generic insert, bulk_insert, update and archive refuse it.
 */
function refuseOnboardingFarmSettings(begin, table) {
  if (isOnboardingConnection(begin) && table === 'farm_settings') {
    throw new ToolError('not_writable', 'use set_farm_settings: farm settings change one Settings section at a time.');
  }
}

export async function previewInsert(args, { begin, db }) {
  assertWriteEnabled(begin);
  assertCeiling(begin);
  if (accessLevelOf(begin) !== 'can_save') {
    throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
  }
  assertOnboardingSchema(begin);
  refuseOnboardingFarmSettings(begin, args.table);
  const table = requireWritableTable(args.table, begin.schema_version);
  const input = requireRowList(args.rows);
  const sourceDocument = sourceDocumentFor(begin, args.source_document);
  const previews = await resolveInsertRows(table, input, begin, db);

  if (blockingValidation(previews)) {
    throw new ToolError('validation', 'The preview has validation problems. Nothing was saved.', { rows: publicValidation(previews) });
  }
  const publicRows = publicValidation(previews);
  const payload = {
    operation_id: begin.farm.operation_id,
    actor_user_id: db.actorUserId,
    tool: 'insert',
    table,
    rows: publicRows.map((r) => {
      const row = { id: r.id, before: r.before, after: r.after };
      // Expected balances ride beside after so commit can see a stale preview. Hashed with the payload.
      if (r.transfer) {
        row.from_before = r.transfer.from_before;
        row.to_before = r.transfer.to_before;
      }
      return row;
    }),
    read_versions: {},
  };
  assertPayloadSize(payload);
  const label = previewLabel('insert', table, publicRows.length);
  const issued = await issueToken(db, begin, { tool: 'insert', table, rows: publicRows, readVersions: {}, label, payload, sourceDocument });
  return finishPreview(begin, {
    tool: 'insert', table, rows: publicRows,
    issued,
  });
}

/** Resolves insert rows exactly as the insert tool does (entity create / validate / shape). */
async function resolveInsertRows(table, input, begin, db, { placementOnly = false } = {}) {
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
  if (table === 'batch_location_balances' || table === 'batch_moves') {
    await appendPlacementValidation(table, begin, db, previews, { placementOnly });
  }
  return previews;
}

const PLACEMENT_EPSILON = 1e-9;
const inList = (ids) => 'in.(' + [...new Set(ids)].filter((v) => typeof v === 'string' && v).join(',') + ')';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Calendar phrase from a YYYY-MM-DD string. Splits the date; no locale, so the words do not depend on the machine zone. */
function farmDatePhrase(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!match) return String(iso || '');
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return String(iso || '');
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

/** Show a quantity the way it was entered. Integers stay whole. Fractions are not rounded to a business step. */
function qtyText(n) {
  if (!Number.isFinite(n)) return '';
  const nearest = Math.round(n);
  if (Math.abs(n - nearest) <= PLACEMENT_EPSILON) return String(nearest);
  return String(Number(n.toFixed(9)));
}

/**
 * Batch placement rows (balances, then moves) are checked against the farm (feed-locations brief
 * §7.2 point 2): the batch exists and isn't archived; the location exists and isn't archived;
 * balance quantity >= 0, no balance already at that (batch, location), and the balances of a
 * batch add up to its remaining amount; a move comes from nowhere (null), goes to a valid place,
 * moves more than 0 and matches a balance of that batch at that place.
 */
async function appendPlacementValidation(table, begin, db, previews, { placementOnly = false } = {}) {
  const op = 'eq.' + begin.farm.operation_id;
  const afters = previews.map((p) => p.after);
  const batchIds = afters.map((a) => a.batch_id);
  const locIds = afters.flatMap((a) => [a.location_id, a.to_location_id, a.from_location_id]);
  const pick = async (t, select, col, ids) => {
    const list = inList(ids);
    if (list === 'in.()') return [];
    return db.select(t, new URLSearchParams({ select, operation_id: op, [col]: list }));
  };
  const [batches, locations, balances] = await Promise.all([
    pick('batches', 'id,name,remaining,unit,archived', 'id', batchIds),
    pick('locations', 'id,name,archived', 'id', locIds),
    pick('batch_location_balances', 'batch_id,location_id,quantity', 'batch_id', batchIds),
  ]);
  const batchOf = new Map(batches.map((b) => [b.id, b]));
  const locOf = new Map(locations.map((l) => [l.id, l]));
  const add = (p, column, message) => p.validation.push({ column, message });
  const checkBatch = (p, id) => {
    const b = batchOf.get(id);
    if (!b) { add(p, 'batch_id', 'No such batch on this farm.'); return null; }
    if (b.archived === true) { add(p, 'batch_id', 'That batch is archived.'); return null; }
    return b;
  };
  const checkLoc = (p, column, id) => {
    const l = locOf.get(id);
    if (!l) add(p, column, 'No such location on this farm.');
    else if (l.archived === true) add(p, column, 'That location is archived.');
  };
  // Review of the placement card (Design, PR #744): the Approve card shows names, never ids. The
  // names ride on the preview row beside defaulted / left_blank; after and the token payload stay as is.
  const nameOfRow = (x) => (typeof x?.name === 'string' && x.name.trim() !== '' ? x.name : null);
  for (const p of previews) {
    p.names = {
      batch: nameOfRow(batchOf.get(p.after.batch_id)),
      location: nameOfRow(locOf.get(table === 'batch_moves' ? p.after.to_location_id : p.after.location_id)),
    };
  }
  if (table === 'batch_location_balances') {
    const sums = new Map();
    for (const p of previews) {
      const a = p.after;
      const b = checkBatch(p, a.batch_id);
      checkLoc(p, 'location_id', a.location_id);
      const q = Number(a.quantity);
      if (!Number.isFinite(q) || q < 0) add(p, 'quantity', 'Quantity must be 0 or more.');
      if (balances.some((x) => x.batch_id === a.batch_id && x.location_id === a.location_id)) add(p, 'location_id', 'That batch already has a quantity at that place.');
      if (b) sums.set(a.batch_id, (sums.get(a.batch_id) ?? 0) + (Number.isFinite(q) ? q : 0));
    }
    for (const [batchId, newSum] of sums) {
      const before = balances.filter((x) => x.batch_id === batchId).reduce((t, x) => t + Number(x.quantity || 0), 0);
      const sum = before + newSum;
      const remaining = Number(batchOf.get(batchId).remaining ?? 0);
      if (Math.abs(sum - remaining) > PLACEMENT_EPSILON) {
        for (const p of previews) if (p.after.batch_id === batchId) add(p, 'quantity', "Quantities at each place must add up to what's left: " + sum + ' of ' + remaining + '.');
      }
    }
    return;
  }
  const transfersOn = !placementOnly
    && !isOnboardingConnection(begin)
    && isConnectorBatchTransferReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS);
  const isTransfer = (p) => p.after.from_location_id != null;
  if (!transfersOn || previews.every((p) => !isTransfer(p))) {
    for (const p of previews) {
      const a = p.after;
      checkBatch(p, a.batch_id);
      if (a.from_location_id != null) add(p, 'from_location_id', 'A first placement comes from nowhere (from_location_id is null).');
      checkLoc(p, 'to_location_id', a.to_location_id);
      const q = Number(a.quantity);
      if (!Number.isFinite(q) || q <= 0) add(p, 'quantity', 'Quantity must be more than 0.');
      const bal = balances.find((x) => x.batch_id === a.batch_id && x.location_id === a.to_location_id);
      if (!bal || Math.abs(Number(bal.quantity) - q) > PLACEMENT_EPSILON) add(p, 'quantity', 'A placement move must match the quantity at that place.');
    }
    return;
  }
  if (previews.some((p) => !isTransfer(p))) {
    for (const p of previews) add(p, 'from_location_id', 'Preview first placements and moves between places separately.');
    return;
  }

  const pileKey = (batchId, locationId) => `${batchId}\0${locationId}`;
  const originalQty = (batchId, locationId) => {
    const row = balances.find((x) => x.batch_id === batchId && x.location_id === locationId);
    return row ? Number(row.quantity) : 0;
  };
  const running = new Map();
  const qtyOf = (batchId, locationId) => {
    const key = pileKey(batchId, locationId);
    return running.has(key) ? running.get(key) : originalQty(batchId, locationId);
  };
  for (const p of previews) {
    const a = p.after;
    const beforeCount = p.validation.length;
    const b = checkBatch(p, a.batch_id);
    checkLoc(p, 'from_location_id', a.from_location_id);
    checkLoc(p, 'to_location_id', a.to_location_id);
    if (a.from_location_id && a.to_location_id && a.from_location_id === a.to_location_id) {
      add(p, 'to_location_id', 'The feed is already at that place. Choose a different place to move it to.');
    }
    const q = Number(a.quantity);
    if (!Number.isFinite(q) || q <= 0) add(p, 'quantity', 'Quantity must be more than 0.');
    const unit = typeof b?.unit === 'string' && b.unit.trim() !== '' ? b.unit.trim() : null;
    const batchLabel = nameOfRow(b) || 'that batch';
    const fromLabel = nameOfRow(locOf.get(a.from_location_id)) || 'that place';
    const toLabel = nameOfRow(locOf.get(a.to_location_id)) || 'that place';
    p.names = {
      batch: nameOfRow(b),
      from_location: nameOfRow(locOf.get(a.from_location_id)),
      to_location: nameOfRow(locOf.get(a.to_location_id)),
      unit,
    };
    if (p.validation.length === beforeCount) {
      const hasAny = balances.some((x) => x.batch_id === a.batch_id);
      const fromBefore = qtyOf(a.batch_id, a.from_location_id);
      if (!hasAny) {
        add(p, 'from_location_id', 'That batch has no storage place yet. Set where it is stored first.');
      } else if (!(fromBefore > PLACEMENT_EPSILON)) {
        add(p, 'from_location_id', `That batch has nothing stored at ${fromLabel}.`);
      } else if (q > fromBefore + PLACEMENT_EPSILON) {
        add(p, 'quantity', `Only ${qtyText(fromBefore)} ${unit || 'units'} of ${batchLabel} is stored at ${fromLabel}.`);
      }
    }
    if (p.validation.length !== beforeCount) continue;
    const fromBefore = qtyOf(a.batch_id, a.from_location_id);
    const toBefore = qtyOf(a.batch_id, a.to_location_id);
    const fromAfter = fromBefore - q <= PLACEMENT_EPSILON ? 0 : fromBefore - q;
    const toAfter = toBefore + q;
    running.set(pileKey(a.batch_id, a.from_location_id), fromAfter);
    running.set(pileKey(a.batch_id, a.to_location_id), toAfter);
    const shownUnit = unit || 'units';
    p.transfer = { from_before: fromBefore, from_after: fromAfter, to_before: toBefore, to_after: toAfter, unit: shownUnit };
    p.summary = `Move ${qtyText(q)} ${shownUnit} of ${batchLabel} from ${fromLabel} to ${toLabel} on ${farmDatePhrase(a.moved_at)}. ${fromLabel}: ${qtyText(fromBefore)} → ${qtyText(fromAfter)} ${shownUnit}. ${toLabel}: ${qtyText(toBefore)} → ${qtyText(toAfter)} ${shownUnit}.`;
  }
}

const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Feed-locations brief 7.2 point 2: a first-placement move that names no date is saved dated the
 * batch's purchase date, else the farm's today (farm zone). Only bulk_insert (the onboarding
 * surface) calls this, so a farm assistant's Move through insert keeps the entity default.
 */
async function defaultPlacementDates(previews, begin, db, nowMs) {
  const open = previews.filter((p) => (p.defaulted ?? []).some((d) => d.column === 'moved_at'));
  if (!open.length) return;
  const ids = inList(open.map((p) => p.after.batch_id));
  const batches = ids === 'in.()' ? [] : await db.select('batches', new URLSearchParams({
    select: 'id,purchase_date', operation_id: 'eq.' + begin.farm.operation_id, id: ids,
  }));
  let today = null;
  for (const p of open) {
    const bought = batches.find((b) => b.id === p.after.batch_id)?.purchase_date;
    let value = typeof bought === 'string' && DAY_TEXT.test(bought) ? bought : null;
    const source = value ? 'batch purchase date' : 'farm today';
    if (!value) {
      if (today === null) {
        const [operation] = await db.select('operations', new URLSearchParams({ select: 'id,timezone', id: 'eq.' + begin.farm.operation_id, limit: '1' }));
        today = farmToday(operation?.timezone, nowMs);
      }
      value = today;
    }
    p.after.moved_at = value;
    Object.assign(p.defaulted.find((d) => d.column === 'moved_at'), { value, source });
  }
}

/** One row of a trimmed bulk preview: its 1-based number in the call and what will be saved. */
function bulkPageRow(preview, index) {
  const row = { row: index + 1, id: preview.id, after: preview.after, defaulted: preview.defaulted, left_blank: preview.left_blank };
  if (preview.names) row.names = preview.names;
  return row;
}

/** Per-row issues with the row numbers of the call (1-based), capped for the model. */
function bulkIssues(previews, blocking) {
  const issues = [];
  let total = 0;
  previews.forEach((p, i) => {
    for (const v of p.validation || []) {
      if (!v.message) continue;
      if ((v.blocking !== false) !== blocking) continue;
      total += 1;
      if (issues.length < BULK_PREVIEW_MAX_ISSUES) issues.push({ row: i + 1, column: v.column ?? null, message: v.message });
    }
  });
  return { issues, total, truncated: total > issues.length };
}

/**
 * PR D §3.6 / S0 rulings 4–5: onboarding-only bulk insert of 1–400 rows into one Q-D6 table.
 * Rows resolve exactly as insert does. Any blocking validation refuses the whole preview (no
 * token) with row numbers. The model gets a trimmed reply: counts, one page of rows and the
 * per-row errors / warnings; the full resolved rows stay in the token payload only.
 * Dedupe (Q-D5) and the duplicates / skipped counts land with the import runner (D2).
 */
export async function previewBulkInsert(args, { begin, db, now = Date.now }) {
  if (!isOnboardingConnection(begin)) {
    throw new ToolError('not_onboarding', 'bulk_insert is only available during farm onboarding.');
  }
  assertWriteEnabled(begin);
  assertCeiling(begin);
  assertOnboardingSchema(begin);
  const table = typeof args.table === 'string' ? args.table : '';
  refuseOnboardingFarmSettings(begin, table);
  if (!BULK_INSERT_TABLES.includes(table)) {
    throw new ToolError('table_not_allowed', `bulk_insert accepts only: ${BULK_INSERT_TABLES.join(', ')}.`);
  }
  requireWritableTable(table, begin.schema_version);
  const sourceDocument = sourceDocumentFor(begin, args.source_document);
  const input = requireRowList(args.rows, 'bulk_insert');
  const previews = await resolveInsertRows(table, input, begin, db, { placementOnly: true });
  if (table === 'batch_moves') await defaultPlacementDates(previews, begin, db, now());
  const errors = bulkIssues(previews, true);
  const warnings = bulkIssues(previews, false);
  const counts = {
    rows: previews.length,
    to_add: errors.total ? 0 : previews.length,
    rows_with_errors: previews.filter((p) => (p.validation || []).some((v) => v.blocking !== false && v.message)).length,
    errors: errors.total,
    warnings: warnings.total,
  };
  if (errors.total) {
    throw new ToolError('validation', `${counts.rows_with_errors} of ${counts.rows} rows have problems. Nothing was saved.`, {
      counts, errors: errors.issues, errors_total: errors.total, errors_truncated: errors.truncated,
    });
  }
  const publicRows = publicValidation(previews);
  const payload = {
    operation_id: begin.farm.operation_id,
    actor_user_id: db.actorUserId,
    tool: 'bulk_insert',
    table,
    source_document: sourceDocument,
    rows: publicRows.map((r) => ({ id: r.id, before: null, after: r.after })),
    read_versions: {},
  };
  assertPayloadSize(payload, 'bulk_insert');
  const label = previewLabel('bulk_insert', table, publicRows.length);
  const markers = previews.map((p) => ({ defaulted: p.defaulted ?? [], left_blank: p.left_blank ?? [] }));
  const issued = await issueToken(db, begin, {
    tool: 'bulk_insert', table, rows: publicRows, readVersions: {}, label, payload, sourceDocument, markers,
  });
  const totalPages = Math.max(1, Math.ceil(previews.length / BULK_PREVIEW_PAGE_ROWS));
  return {
    result: {
      label,
      table,
      tool: 'bulk_insert',
      source_document: sourceDocument,
      counts,
      page: 1,
      page_size: BULK_PREVIEW_PAGE_ROWS,
      total_pages: totalPages,
      rows: previews.slice(0, BULK_PREVIEW_PAGE_ROWS).map(bulkPageRow),
      errors: [],
      warnings: warnings.issues,
      warnings_total: warnings.total,
      warnings_truncated: warnings.truncated,
      ...previewRef(issued),
    },
    rows: previews.length,
    table,
  };
}

/** Highest page a bulk preview can have (400 rows / 25 per page). */
export const BULK_PREVIEW_MAX_PAGE = Math.ceil(TOOL_LIMITS.bulk_insert.rows / BULK_PREVIEW_PAGE_ROWS);

/**
 * §13 ruling 4 / §14 rulings 5–6 (D1b): one page of a stored bulk_insert preview, named by its
 * preview id. Read-only. The rows come from the token's stored payload and the markers beside it
 * (065 connector_preview_page), only for the onboarding login that issued it; a used, expired or
 * unknown preview answers `preview_unavailable`. Page 1 is what the preview already returned; the
 * UI pages with this and the model may call it to answer a question.
 */
export async function previewPage(args, { begin, db }) {
  if (!isOnboardingConnection(begin)) {
    throw new ToolError('not_onboarding', 'preview_page is only available during farm onboarding.');
  }
  assertOnboardingSchema(begin);
  const previewId = args.preview_id;
  if (typeof previewId !== 'string' || !PREVIEW_ID.test(previewId)) {
    throw new ToolError('validation', 'preview_id must be the preview_id a bulk_insert preview returned.');
  }
  const page = args.page;
  if (!Number.isInteger(page) || page < 1 || page > BULK_PREVIEW_MAX_PAGE) {
    throw new ToolError('validation', `page is 1–${BULK_PREVIEW_MAX_PAGE}.`);
  }
  let out;
  try {
    out = await db.rpc('connector_preview_page', { p_preview_id: previewId, p_page: page });
  } catch (err) {
    if (/preview-page-onboarding-only/.test(rpcMessage(err))) {
      throw new ToolError('not_onboarding', 'preview_page is only available during farm onboarding.');
    }
    if (/preview-page-invalid/.test(rpcMessage(err))) throw new ToolError('validation', `page is 1–${BULK_PREVIEW_MAX_PAGE}.`);
    throw err;
  }
  if (!out || typeof out !== 'object') {
    throw new ToolError('preview_unavailable', 'That preview is no longer available (it was saved, expired or never existed). Run the preview again.');
  }
  const rows = Array.isArray(out.rows) ? out.rows : [];
  return {
    result: {
      label: out.label ?? null,
      table: out.table ?? null,
      tool: 'bulk_insert',
      source_document: out.source_document ?? null,
      row_count: out.row_count ?? null,
      page: out.page ?? page,
      page_size: out.page_size ?? BULK_PREVIEW_PAGE_ROWS,
      total_pages: out.total_pages ?? null,
      rows,
      token_hint: out.token_hint ?? null,
      expires_at: out.expires_at ?? null,
    },
    rows: rows.length,
    table: out.table ?? undefined,
  };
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
  assertOnboardingSchema(begin);
  refuseOnboardingFarmSettings(begin, args.table);
  const table = requireWritableTable(args.table, begin.schema_version);
  const input = requireRowList(args.rows);
  const sourceDocument = sourceDocumentFor(begin, args.source_document);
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
  const issued = await issueToken(db, begin, { tool: 'update', table, rows: publicRows, readVersions, label, payload, sourceDocument });
  return finishPreview(begin, {
    tool: 'update', table, rows: publicRows,
    issued,
  });
}

/**
 * §15 ruling 5: set_farm_settings' preview. An ordinary `update` token on the farm's single
 * farm_settings row (onboarding connections only), labelled 'farm_settings:<section>'. The
 * after-row is the stored row plus only the section's checked changes; the label rides in the
 * hashed payload so the commit reports which section the farmer approved.
 * @param {{rowId: string, changes: Record<string, unknown>, section: string, label: string,
 *   sourceDocument: string, card: object}} input changes are farm_settings columns, already checked
 */
export async function previewSettingsUpdate({ rowId, changes, section, label, sourceDocument, card }, { begin, db, now }) {
  assertWriteEnabled(begin);
  assertCeiling(begin);
  if (accessLevelOf(begin) !== 'can_save') {
    throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
  }
  if (!isOnboardingConnection(begin)) throw new ToolError('not_onboarding', 'set_farm_settings is only available during farm onboarding.');
  assertOnboardingSchema(begin);
  const table = requireWritableTable('farm_settings', begin.schema_version);
  const forbidden = namedForbidden(table, begin.schema_version, changes);
  if (forbidden) throw new ToolError('not_writable', `The assistant cannot set ${forbidden} on ${table}.`);
  const source = sourceDocumentFor(begin, sourceDocument);
  const before = await loadRow(db, begin, table, rowId);
  const readVersions = before.updated_at ? { [rowId]: before.updated_at } : {};
  const after = stampUpdatedAt(table, begin.schema_version, { ...before, ...changes, id: rowId, operation_id: begin.farm.operation_id }, nowIsoFrom(now));
  // Guided setup chat polish item 6 (Tim t2198u): a whole-section call with zero diffs still
  // issues the normal settings card, which summarizes the section and says "No changes". The
  // farmer's Approve on it makes no farm_settings write (see commitPreview); it only marks the
  // section answered.
  const changed = diffChanged(before, after).filter((c) => c !== 'updated_at');
  const noChanges = !changed.length;
  const payload = {
    operation_id: begin.farm.operation_id,
    actor_user_id: db.actorUserId,
    tool: 'update',
    table,
    label,
    rows: [{ id: rowId, before, after }],
    read_versions: readVersions,
    // Item 6: rides in the hashed payload, so Approve can tell a no-diff card without a migration.
    ...(noChanges ? { no_changes: true } : {}),
  };
  assertPayloadSize(payload);
  const issued = await issueToken(db, begin, { tool: 'update', table, rows: [after], readVersions, label, payload, sourceDocument: source });
  return {
    result: {
      label, table, tool: 'update', section, row_count: 1, source_document: source,
      rows: [{ id: rowId, before, after, changed: diffChanged(before, after), validation: [] }],
      settings: noChanges ? { ...card, no_changes: true } : card,
      ...previewRef(issued),
    },
    rows: 1,
    table,
  };
}

export async function previewArchive(args, { begin, db, now }) {
  assertWriteEnabled(begin);
  assertCeiling(begin);
  if (accessLevelOf(begin) !== 'can_save') {
    throw new ToolError('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
  }
  const table = typeof args.table === 'string' ? args.table : '';
  refuseOnboardingFarmSettings(begin, table);
  if (!isOffered(table, begin.schema_version)) throw new ToolError('table_not_allowed', 'That table is not offered. Call list_tables.');
  if (!isWritableTable(table)) throw new ToolError('not_writable', `The assistant cannot save to ${table}.`);
  const info = tableInfo(table);
  if (!info.archivable) throw new ToolError('not_archivable', `${table} cannot be archived. File a gap if the farmer needs this row removed.`);
  assertOnboardingSchema(begin);
  const input = requireRowList(args.rows);
  const sourceDocument = sourceDocumentFor(begin, args.source_document);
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
  const issued = await issueToken(db, begin, { tool: 'archive', table, rows: publicRows, readVersions, label, payload, sourceDocument });
  return finishPreview(begin, {
    tool: 'archive', table, rows: publicRows,
    issued,
  });
}

function rpcMessage(err) {
  return `${err?.message ?? ''} ${err?.body?.details ?? ''} ${err?.body?.message ?? ''}`;
}

export async function commitPreview(args, { begin, db, farmerApproved = false }) {
  assertWriteEnabled(begin, { beforeConsume: true });
  // §14 ruling 5: an onboarding login commits by preview id only (065 consume looks it up by its
  // hash); a farm assistant by its token only.
  const onboarding = isOnboardingConnection(begin);
  // Second guard (Design, D1b-2 rule 1): an onboarding connection saves only through the farmer's
  // Approve (the onboarding approve path in tools.js), never through a tool call on any surface.
  if (onboarding && farmerApproved !== true) {
    throw new ToolError('validation', "Only the farmer's Approve in the app can save this preview.");
  }
  if (onboarding && args.token !== undefined) throw new ToolError('validation', 'Commit with the preview_id the preview returned.');
  if (!onboarding && args.preview_id !== undefined) throw new ToolError('validation', 'token is required.');
  const token = onboarding ? args.preview_id : args.token;
  const key = args.idempotency_key;
  if (onboarding && (typeof token !== 'string' || !PREVIEW_ID.test(token))) throw new ToolError('validation', 'preview_id is required.');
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
  if (status === 'not_found') throw new ToolError('not_found', onboarding ? 'That preview was not found.' : 'That confirm token was not found.');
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
    // Item 6 (Tim t2198u): a settings card with no diffs is approved without writing farm_settings.
    // The token is still consumed and finished as committed, so the Approve reply and the
    // section-answered marker follow the normal path.
    const noDiffSettings = payload?.no_changes === true && consumed.target_table === 'farm_settings'
      && typeof payload?.label === 'string' && payload.label.startsWith('farm_settings:');
    // A location-to-location move is one insert. The database function moves both amounts.
    // Pass the imported ceiling so a test mock of those constants is what this call sees.
    const batchTransfer = !noDiffSettings && !onboarding
      && consumed.tool === 'insert'
      && consumed.target_table === 'batch_moves'
      && Array.isArray(payload?.rows)
      && payload.rows.length > 0
      && payload.rows.every((r) => r?.after && r.after.from_location_id != null);
    try {
      applied = noDiffSettings ? { row_count: 0, ids: [] } : batchTransfer
        ? await db.rpc('connector_apply_batch_moves', {
          p_commit_call_id: begin.call_id,
          p_rows: payload.rows,
        })
        : await db.rpc('connector_apply_rows', {
          p_commit_call_id: begin.call_id,
          p_op: consumed.tool,
          p_table: consumed.target_table,
          p_rows: payload?.rows ?? [],
        });
    } catch (err) {
      const text = rpcMessage(err);
      if (batchTransfer && err instanceof RestError && (err.status === 404 || err.code === 'PGRST202' || /PGRST202/.test(text))) {
        await fail('writes_not_enabled', 'Moving feed between places through this assistant is not enabled on this farm yet.');
      }
      if (/look-only/.test(text)) await fail('look_only', 'This assistant is look-only. It can answer questions but cannot save.');
      if (/restore-in-progress/.test(text)) await fail('restore_in_progress', 'A restore is in progress on this farm. Try again when it finishes.');
      if (/connector-conflict/.test(text)) await fail('conflict', 'This row changed since the preview. Preview the save again.');
      const bulkRow = /connector-bulk-row (\d+): ([^\n]*)/.exec(text);
      if (bulkRow) {
        const row = Number(bulkRow[1]);
        await finishFailed('validation', `Row ${row} was refused by the database. Nothing was saved.`);
        throw new ToolError('validation', `Row ${row} was refused by the database. Nothing was saved.`, { row, reason: bulkRow[2].split(/\s+connector-bulk-row \d+:/)[0].trim().slice(0, 200) });
      }
      if (/connector-bulk-failed/.test(text)) await fail('validation', 'The database refused this batch. Nothing was saved.');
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
    // A settings card keeps its 'farm_settings:<section>' label (hashed in the payload, §15 ruling 5).
    committedResult.label = typeof payload?.label === 'string' && payload.label
      ? payload.label.slice(0, 120)
      : previewLabel(consumed.tool, consumed.target_table, committedResult.row_count);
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
  const preview = await previewInsert({ table: 'submissions', rows: [row], source_document: args?.source_document }, { begin, db });
  return preview;
}

