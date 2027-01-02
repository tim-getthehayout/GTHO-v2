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
import { windowBoundaryIso, instantsEqual } from '../../../calcs/primitives/observation-timestamp.js';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, CONNECTOR_WRITES_SCHEMA_VERSION, ONBOARDING_PR_D_SCHEMA_VERSION,
  isConnectorBatchTransferReleased, isConnectorBatchAtomicsReleased, isGapFeedbackReleased,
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


/** Design #5293: connector writes of trample_pct follow the UI rule — whole numbers 0–100, or null. Never rounds. */
function tramplePctWriteError(table, cols) {
  if (table !== 'paddock_observations' || !cols || !Object.hasOwn(cols, 'trample_pct')) return null;
  const value = cols.trample_pct;
  if (value == null) return null;
  const n = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
  if (!Number.isInteger(n) || n < 0 || n > 100) {
    return 'trample_pct must be a whole number from 0 to 100, or null.';
  }
  return null;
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

function finishPreview(begin, { tool, table, rows, issued, followUpObservations }) {
  return {
    result: {
      label: previewLabel(tool, table, rows.length),
      table,
      tool,
      row_count: rows.length,
      rows,
      ...(followUpObservations?.length ? { follow_up_observations: followUpObservations } : {}),
      ...previewRef(issued),
      ...(isOnboardingConnection(begin) ? {} : { next_step: PREVIEW_NEXT_STEP }),
    },
    rows: rows.length,
    table,
  };
}

async function loadFarmTimezone(db, begin) {
  const params = new URLSearchParams();
  params.set('select', 'timezone');
  params.append('id', `eq.${begin.farm.operation_id}`);
  params.set('limit', '1');
  try {
    const rows = await db.select('operations', params);
    return rows?.[0]?.timezone || 'UTC';
  } catch {
    return 'UTC';
  }
}

async function loadScopedPaddockWindow(db, begin, id) {
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  const rows = await selectScoped(db, begin, 'event_paddock_windows', { id });
  return rows[0] ?? null;
}

function isWindowLinkedObservation(row) {
  return row
    && row.source === 'event'
    && (row.type === 'open' || row.type === 'close')
    && typeof row.source_id === 'string'
    && UUID.test(row.source_id);
}

async function findFollowUpObservationsForWindowUpdates(db, begin, previews) {
  const tz = await loadFarmTimezone(db, begin);
  const followUps = [];
  for (const preview of previews) {
    const { id, before, after } = preview;
    if (!before || !after) continue;
    const sides = [];
    for (const type of ['open', 'close']) {
      const oldIso = windowBoundaryIso(before, type, { tz });
      const newIso = windowBoundaryIso(after, type, { tz });
      if (oldIso && newIso && !instantsEqual(oldIso, newIso)) {
        sides.push({ type, oldIso, newIso });
      }
    }
    if (!sides.length) continue;
    const obsRows = await selectScoped(db, begin, 'paddock_observations', {
      source: 'event',
      source_id: id,
      location_id: before.location_id,
    });
    for (const { type, oldIso, newIso } of sides) {
      for (const obs of obsRows) {
        if (obs.type === type && instantsEqual(obs.observed_at, oldIso)) {
          followUps.push({
            id: obs.id,
            location_id: obs.location_id,
            source_id: id,
            type,
            current_observed_at: obs.observed_at,
            required_observed_at: newIso,
          });
        }
      }
    }
  }
  return followUps;
}

async function recheckWindowBoundaryChecks(db, begin, checks) {
  if (!Array.isArray(checks) || !checks.length) return { ok: true };
  const tz = await loadFarmTimezone(db, begin);
  for (const check of checks) {
    const pw = await loadScopedPaddockWindow(db, begin, check.window_id);
    if (!pw) return { ok: false };
    if (check.type === 'close' && !pw.date_closed) return { ok: false };
    const currentExpected = windowBoundaryIso(pw, check.type, { tz });
    if (!currentExpected || !instantsEqual(currentExpected, check.expected_observed_at)) {
      return { ok: false };
    }
  }
  return { ok: true };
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
  if (table === 'event_feed_entries' && !isOnboardingConnection(begin) && isConnectorBatchAtomicsReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS)) {
    await appendFeedStockValidation(begin, db, previews, { mode: 'insert' });
  }

  if (blockingValidation(previews)) {
    throw new ToolError('validation', 'The preview has validation problems. Nothing was saved.', { rows: publicValidation(previews) });
  }
  const publicRows = publicValidation(previews);
  const windowBoundaryChecks = previews.map((p) => p.window_boundary_check).filter(Boolean);
  const payload = {
    operation_id: begin.farm.operation_id,
    actor_user_id: db.actorUserId,
    tool: 'insert',
    table,
    rows: publicRows.map((r) => storedWriteRow(r)),
    read_versions: {},
    ...(windowBoundaryChecks.length ? { window_boundary_checks: windowBoundaryChecks } : {}),
  };
  assertPayloadSize(payload);
  const label = previewLabel('insert', table, publicRows.length);
  const issued = await issueToken(db, begin, { tool: 'insert', table, rows: publicRows, readVersions: {}, label, payload, sourceDocument });
  return finishPreview(begin, {
    tool: 'insert', table, rows: publicRows.map(shownWriteRow),
    issued,
  });
}

/** Resolves insert rows exactly as the insert tool does (entity create / validate / shape). */
async function resolveInsertRows(table, input, begin, db, { placementOnly = false } = {}) {
  const operationId = begin.farm.operation_id;
  const mod = ENTITY_MODULES[table];
  const previews = [];
  let cachedTz = null;
  const getTz = async () => {
    if (cachedTz == null) cachedTz = await loadFarmTimezone(db, begin);
    return cachedTz;
  };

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
    let windowBoundaryCheck = null;
    const id = crypto.randomUUID();

    // OI-0369: paddock-window-linked event observations derive observed_at from the window.
    if (table === 'paddock_observations' && isWindowLinkedObservation(userCols)) {
      const pw = await loadScopedPaddockWindow(db, begin, userCols.source_id);
      if (pw) {
        if (userCols.type === 'close' && !pw.date_closed) {
          validation.push({
            column: 'observed_at',
            message: 'This paddock window is still open. Close or save the window first before adding a closing observation.',
          });
        } else {
          const expectedIso = windowBoundaryIso(pw, userCols.type, { tz: await getTz() });
          if (expectedIso) {
            if (userCols.observed_at == null || userCols.observed_at === '') {
              userCols.observed_at = expectedIso;
              defaulted.push({ column: 'observed_at', value: expectedIso, source: 'paddock_window' });
            } else if (instantsEqual(userCols.observed_at, expectedIso)) {
              userCols.observed_at = expectedIso;
            } else {
              validation.push({
                column: 'observed_at',
                message: `observed_at must match the paddock window's ${userCols.type === 'open' ? 'opening' : 'closing'} time (${expectedIso}).`,
              });
            }
            windowBoundaryCheck = { window_id: pw.id, type: userCols.type, expected_observed_at: expectedIso };
          }
        }
      }
    }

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
      const trampleMsg = tramplePctWriteError(table, raw);
      if (trampleMsg) validation.push({ column: 'trample_pct', message: trampleMsg });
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
    previews.push({ id, before: null, after, changed, left_blank: leftBlank, defaulted, validation, ...(windowBoundaryCheck ? { window_boundary_check: windowBoundaryCheck } : {}) });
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

/** F1: a farm assistant must not edit stock directly. Active as soon as this build is deployed. */
const BALANCE_DIRECT_EDIT = 'The amount stored at a place is changed by moving, feeding or adjusting the batch, not by editing it directly. To move feed, record a move between places. To correct an amount or fix a wrong move, use Adjust on the batch in the GTHO app.';
const MOVE_DIRECT_EDIT = "A recorded move can't be edited. To undo a wrong move, move the feed back, or use Adjust on the batch in the GTHO app.";
const REMAINING_DIRECT_EDIT = "What's left of a batch changes when feed is fed, moved or adjusted, not by editing it directly. To correct an amount, use Adjust on the batch in the GTHO app.";
const FEED_EDIT_REFUSED = "That feeding can't be changed this way. Change it in the GTHO app.";
const FEED_PLACEMENT_NOT_ENABLED = 'Placing or feeding stored feed through this assistant is not enabled on this farm yet.';

function blankId(value) {
  return value == null || value === '';
}

/** A feeding that draws stored feed: a batch, not moved feed, not a removal, not a pool row. */
function isStockDeliveryRow(row) {
  if (!row || blankId(row.batch_id)) return false;
  if (!blankId(row.source_event_id)) return false;
  if (!blankId(row.entry_type) && row.entry_type !== 'delivery') return false;
  if (!blankId(row.kind) && row.kind !== 'inventory_feeding') return false;
  return true;
}

function remainingDiffers(row) {
  const left = row?.before?.remaining;
  const right = row?.after?.remaining;
  if (left == null && right == null) return false;
  const a = Number(left);
  const b = Number(right);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return left !== right;
  return Math.abs(a - b) > PLACEMENT_EPSILON;
}

/** Rows the confirm token stores. Preview-only blocks stay off this object; the hashed fields commit re-checks are copied beside `after`. */
function storedWriteRow(r) {
  const row = { id: r.id, before: r.before, after: r.after };
  if (r.transfer) {
    row.from_before = r.transfer.from_before;
    row.to_before = r.transfer.to_before;
  }
  if (r.placement?.creates_balance) {
    row.place_mode = 'create';
    row.remaining_before = r.placement.remaining;
  }
  if (r.delivery) {
    row.stock_before = r.commit_stock_before;
    row.placed = r.placed;
  }
  if (r.stock_edit) {
    row.stock_edit = true;
    row.restore = r.restore;
  }
  return row;
}

/** Preview reply rows. Commit-only fields stay on the hashed payload, not in the text the assistant reads. */
function shownWriteRow(row) {
  const copy = { ...row };
  delete copy.commit_stock_before;
  delete copy.stock_edit;
  delete copy.restore;
  delete copy.placed;
  return copy;
}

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

function batchUnit(batch) {
  return typeof batch?.unit === 'string' && batch.unit.trim() !== '' ? batch.unit.trim() : null;
}

function rowName(row) {
  return typeof row?.name === 'string' && row.name.trim() !== '' ? row.name.trim() : null;
}

/**
 * First placement through the Farm Assistant once schema 73 is released (F2).
 * No balance rows and the rows sum to what's left: commit will create the balance.
 * A balance already at that place keeps today's record-only move.
 */
function appendFirstPlacementAtomics(previews, { batchOf, locOf, balances, add, checkBatch, checkLoc }) {
  const placeLabel = (id) => rowName(locOf.get(id)) || 'that place';
  const meta = previews.map((p) => {
    const a = p.after;
    const beforeCount = p.validation.length;
    const batch = checkBatch(p, a.batch_id);
    checkLoc(p, 'to_location_id', a.to_location_id);
    const q = Number(a.quantity);
    if (!Number.isFinite(q) || q <= 0) add(p, 'quantity', 'Quantity must be more than 0.');
    return { batch, qty: Number.isFinite(q) ? q : 0, basicOk: p.validation.length === beforeCount };
  });
  const seen = new Map();
  previews.forEach((p) => {
    const key = `${p.after.batch_id}\0${p.after.to_location_id}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (seen.get(key) > 1) {
      // Mark every row of this pair, including the first, on the second sighting.
      previews.forEach((other, j) => {
        if (`${other.after.batch_id}\0${other.after.to_location_id}` !== key) return;
        if (meta[j].duplicate) return;
        meta[j].duplicate = true;
        meta[j].basicOk = false;
        add(other, 'to_location_id', `That batch is placed at ${placeLabel(other.after.to_location_id)} twice in this preview.`);
      });
    }
  });
  const byBatch = new Map();
  previews.forEach((p, i) => {
    const id = p.after.batch_id;
    if (!byBatch.has(id)) byBatch.set(id, []);
    byBatch.get(id).push(i);
  });
  for (const [batchId, indexes] of byBatch) {
    const batch = batchOf.get(batchId);
    const existing = balances.filter((x) => x.batch_id === batchId);
    const batchLabel = rowName(batch) || 'that batch';
    const unit = batchUnit(batch);
    const displayUnit = unit || 'units';
    const rowsOk = indexes.every((i) => meta[i].basicOk);
    if (!existing.length) {
      const remaining = Number(batch?.remaining);
      const sum = indexes.reduce((total, i) => total + meta[i].qty, 0);
      if (!batch || !rowsOk) continue;
      if (!(remaining > 0)) {
        for (const i of indexes) add(previews[i], 'quantity', `${batchLabel} has nothing left to place.`);
        continue;
      }
      if (Math.abs(sum - remaining) > PLACEMENT_EPSILON) {
        for (const i of indexes) {
          add(previews[i], 'quantity', `Place all of what's left: ${qtyText(remaining)} ${displayUnit} of ${batchLabel} isn't stored anywhere yet.`);
        }
        continue;
      }
      for (const i of indexes) {
        const p = previews[i];
        const place = placeLabel(p.after.to_location_id);
        const q = meta[i].qty;
        p.unit = unit;
        p.placement = { quantity: q, remaining, creates_balance: true };
        p.summary = `Place ${qtyText(q)} ${displayUnit} of ${batchLabel} at ${place} on ${farmDatePhrase(p.after.moved_at)}. ${place}: 0 → ${qtyText(q)} ${displayUnit}.`;
      }
      continue;
    }
    for (const i of indexes) {
      if (!meta[i].basicOk) continue;
      const p = previews[i];
      const q = meta[i].qty;
      const bal = existing.find((x) => x.location_id === p.after.to_location_id);
      if (!bal || Math.abs(Number(bal.quantity) - q) > PLACEMENT_EPSILON) {
        add(p, 'quantity', 'A placement move must match the quantity at that place.');
      }
    }
  }
  const creates = previews.some((p) => p.placement?.creates_balance);
  const plainOk = previews.some((p) => !p.placement?.creates_balance && !(p.validation || []).some((v) => v.message && v.blocking !== false));
  if (creates && plainOk) {
    for (const p of previews) {
      add(p, 'to_location_id', "Place a batch that isn't stored anywhere yet in its own preview, separate from a move that matches feed already stored.");
    }
  }
}

/**
 * Stock delivery and stock-changing feeding edits (F3). Several rows share one running copy
 * of each pile and of what's left. `commit_stock_before` is the amount the database re-checks,
 * which on an edit is the pile after the old quantity is put back and before the new one is taken.
 * The delivery block shows the amount the farmer sees now, then the amount after the save.
 */
async function appendFeedStockValidation(begin, db, previews, { mode, changes = [] } = {}) {
  const op = 'eq.' + begin.farm.operation_id;
  const batchIds = [];
  const locIds = [];
  const eventIds = [];
  for (const p of previews) {
    for (const row of [p.after, p.before]) {
      if (!row) continue;
      if (row.batch_id) batchIds.push(row.batch_id);
      if (row.location_id) locIds.push(row.location_id);
      if (row.source_location_id) locIds.push(row.source_location_id);
      if (row.event_id) eventIds.push(row.event_id);
    }
  }
  const pick = async (table, select, col, ids) => {
    const list = inList(ids);
    if (list === 'in.()') return [];
    return db.select(table, new URLSearchParams({ select, operation_id: op, [col]: list }));
  };
  const [batches, locations, balanceRows, events] = await Promise.all([
    pick('batches', 'id,name,remaining,unit,archived', 'id', batchIds),
    pick('locations', 'id,name,archived', 'id', locIds),
    pick('batch_location_balances', 'batch_id,location_id,quantity', 'batch_id', batchIds),
    pick('events', 'id,notes', 'id', eventIds),
  ]);
  const batchOf = new Map(batches.map((b) => [b.id, b]));
  const locOf = new Map(locations.map((l) => [l.id, l]));
  const eventOf = new Map(events.map((e) => [e.id, e]));
  const placedBatches = new Set(balanceRows.map((r) => r.batch_id));
  const piles = new Map();
  for (const row of balanceRows) {
    if (!piles.has(row.batch_id)) piles.set(row.batch_id, new Map());
    piles.get(row.batch_id).set(row.location_id, Number(row.quantity));
  }
  const remaining = new Map(batches.map((b) => [b.id, Number(b.remaining ?? 0)]));
  const add = (p, column, message) => p.validation.push({ column, message });
  const placeLabel = (id) => rowName(locOf.get(id)) || 'that place';
  const getPile = (batchId, locationId) => piles.get(batchId)?.get(locationId) ?? 0;
  const hasPileRow = (batchId, locationId) => piles.get(batchId)?.has(locationId) === true;
  const setPile = (batchId, locationId, quantity) => {
    if (!piles.has(batchId)) piles.set(batchId, new Map());
    piles.get(batchId).set(locationId, quantity);
  };
  const holdings = (batchId) => {
    const map = piles.get(batchId);
    if (!map) return [];
    return [...map.entries()].filter(([, q]) => Number(q) > 0).map(([locationId, quantity]) => ({ locationId, quantity: Number(quantity) }));
  };
  const clonePiles = () => {
    const out = new Map();
    for (const [batchId, map] of piles) out.set(batchId, new Map(map));
    return out;
  };
  const revert = (snapPiles, snapRem) => {
    piles.clear();
    for (const [batchId, map] of snapPiles) piles.set(batchId, new Map(map));
    remaining.clear();
    for (const [batchId, n] of snapRem) remaining.set(batchId, n);
  };

  previews.forEach((p, index) => {
    const after = p.after;
    const before = p.before;
    const beforeStock = isStockDeliveryRow(before);
    const afterStock = isStockDeliveryRow(after);
    if (mode === 'update' && beforeStock !== afterStock) {
      add(p, 'entry_type', FEED_EDIT_REFUSED);
      return;
    }
    const touched = mode === 'update' && ['quantity', 'batch_id', 'source_location_id'].some((column) => Object.hasOwn(changes[index] || {}, column));
    const stockEdit = mode === 'update' && beforeStock && afterStock && touched;
    const stockInsert = mode === 'insert' && afterStock;
    if (!stockEdit && !stockInsert) return;

    const snapPiles = clonePiles();
    const snapRem = new Map(remaining);
    const errorsBefore = p.validation.length;
    let restore = null;
    if (stockEdit) {
      const oldBatch = before.batch_id;
      const oldSource = blankId(before.source_location_id) ? null : before.source_location_id;
      const oldQty = Number(before.quantity);
      const oldPlaced = placedBatches.has(oldBatch);
      const canUnplaced = !oldPlaced && oldSource == null && Number.isFinite(oldQty) && oldQty > 0;
      const canPlaced = oldPlaced && oldSource != null && hasPileRow(oldBatch, oldSource) && Number.isFinite(oldQty) && oldQty > 0;
      if (!canUnplaced && !canPlaced) {
        add(p, 'quantity', FEED_EDIT_REFUSED);
        return;
      }
      if (canUnplaced) {
        const stockBefore = remaining.get(oldBatch) ?? 0;
        remaining.set(oldBatch, stockBefore + oldQty);
        restore = { batch_id: oldBatch, source_location_id: null, quantity: oldQty, placed: false, stock_before: stockBefore };
      } else {
        const stockBefore = getPile(oldBatch, oldSource);
        setPile(oldBatch, oldSource, stockBefore + oldQty);
        remaining.set(oldBatch, (remaining.get(oldBatch) ?? 0) + oldQty);
        restore = { batch_id: oldBatch, source_location_id: oldSource, quantity: oldQty, placed: true, stock_before: stockBefore };
      }
    }

    const batch = batchOf.get(after.batch_id);
    const batchLabel = rowName(batch) || 'that batch';
    const unit = batchUnit(batch);
    const displayUnit = unit || 'units';
    if (!batch) add(p, 'batch_id', 'No such batch on this farm.');
    else if (batch.archived === true) add(p, 'batch_id', 'That batch is archived.');
    const q = Number(after.quantity);
    const quantityOk = Number.isFinite(q) && q > 0;
    let sourceId = blankId(after.source_location_id) ? null : after.source_location_id;
    const placed = Boolean(batch) && placedBatches.has(after.batch_id);
    if (batch && batch.archived !== true && quantityOk) {
      if (placed) {
        const holds = holdings(after.batch_id);
        if (holds.length === 1) {
          const only = holds[0].locationId;
          if (sourceId !== only) {
            p.defaulted = p.defaulted || [];
            p.defaulted.push({ column: 'source_location_id', value: only, source: 'only place with this feed' });
            after.source_location_id = only;
            p.left_blank = (p.left_blank || []).filter((column) => column !== 'source_location_id');
          }
          sourceId = only;
        } else if (!holds.length) {
          if (sourceId) add(p, 'source_location_id', `${batchLabel} has nothing stored at ${placeLabel(sourceId)}.`);
          else add(p, 'quantity', `Only 0 ${displayUnit} of ${batchLabel} is left.`);
        } else if (sourceId == null) {
          add(p, 'source_location_id', `${batchLabel} is stored in more than one place. Say where the feed was taken from.`);
        } else if (!holds.some((h) => h.locationId === sourceId)) {
          add(p, 'source_location_id', `${batchLabel} has nothing stored at ${placeLabel(sourceId)}.`);
        }
      } else if (sourceId != null) {
        add(p, 'source_location_id', `${batchLabel} isn't stored at a place, so leave the place it came from blank.`);
      }
    }
    const blocked = p.validation.length !== errorsBefore || !batch || batch.archived === true || !quantityOk;
    if (!blocked && placed) {
      const available = getPile(after.batch_id, sourceId);
      if (q > available + PLACEMENT_EPSILON) {
        add(p, 'quantity', `Only ${qtyText(available)} ${displayUnit} of ${batchLabel} is left at ${placeLabel(sourceId)}.`);
      }
    } else if (!blocked) {
      const available = remaining.get(after.batch_id) ?? 0;
      if (q > available + PLACEMENT_EPSILON) {
        add(p, 'quantity', `Only ${qtyText(available)} ${displayUnit} of ${batchLabel} is left.`);
      }
    }
    if (p.validation.length !== errorsBefore || !batch || batch.archived === true || !quantityOk) {
      revert(snapPiles, snapRem);
      return;
    }

    const visRemBefore = snapRem.get(after.batch_id) ?? 0;
    const visStockBefore = placed ? (snapPiles.get(after.batch_id)?.get(sourceId) ?? 0) : visRemBefore;
    const sqlStockBefore = placed ? getPile(after.batch_id, sourceId) : (remaining.get(after.batch_id) ?? 0);
    let stockAfter;
    let remAfter;
    if (placed) {
      stockAfter = sqlStockBefore - q <= PLACEMENT_EPSILON ? 0 : sqlStockBefore - q;
      setPile(after.batch_id, sourceId, stockAfter);
      const removed = sqlStockBefore - stockAfter;
      remAfter = (remaining.get(after.batch_id) ?? 0) - removed;
      if (remAfter <= PLACEMENT_EPSILON) remAfter = 0;
      remaining.set(after.batch_id, remAfter);
    } else {
      stockAfter = sqlStockBefore - q <= PLACEMENT_EPSILON ? 0 : sqlStockBefore - q;
      remAfter = stockAfter;
      remaining.set(after.batch_id, remAfter);
    }
    const eventLabel = typeof eventOf.get(after.event_id)?.notes === 'string' && eventOf.get(after.event_id).notes.trim() !== ''
      ? eventOf.get(after.event_id).notes.trim()
      : null;
    const paddockLabel = rowName(locOf.get(after.location_id));
    const eventBit = eventLabel ? ` to ${eventLabel}` : '';
    const paddockBit = paddockLabel ? ` at ${paddockLabel}` : '';
    p.names = {
      batch: rowName(batch),
      event: eventLabel,
      paddock: paddockLabel,
      source: placed ? rowName(locOf.get(sourceId)) : null,
    };
    p.unit = unit;
    p.placed = placed;
    p.commit_stock_before = sqlStockBefore;
    p.delivery = {
      stock_before: visStockBefore,
      stock_after: stockAfter,
      remaining_before: visRemBefore,
      remaining_after: remAfter,
      unit: displayUnit,
    };
    p.summary = placed
      ? `Feed ${qtyText(q)} ${displayUnit} of ${batchLabel}${eventBit}${paddockBit} on ${farmDatePhrase(after.date)}, taken from ${placeLabel(sourceId)}. ${placeLabel(sourceId)}: ${qtyText(visStockBefore)} → ${qtyText(stockAfter)} ${displayUnit}. What's left: ${qtyText(visRemBefore)} → ${qtyText(remAfter)} ${displayUnit}.`
      : `Feed ${qtyText(q)} ${displayUnit} of ${batchLabel}${eventBit}${paddockBit} on ${farmDatePhrase(after.date)}. What's left: ${qtyText(visRemBefore)} → ${qtyText(remAfter)} ${displayUnit}.`;
    if (stockEdit) {
      p.stock_edit = true;
      p.restore = restore;
      if (p.before) p.changed = diffChanged(p.before, p.after);
    }
  });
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
  const atomicsOn = !placementOnly
    && !isOnboardingConnection(begin)
    && isConnectorBatchAtomicsReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS);
  const isTransfer = (p) => p.after.from_location_id != null;
  if (!transfersOn || previews.every((p) => !isTransfer(p))) {
    // F2. While 73 is held, atomicsOn is false and the loop below is today's placement rule.
    if (atomicsOn && previews.length > 0 && previews.every((p) => !isTransfer(p))) {
      appendFirstPlacementAtomics(previews, { batchOf, locOf, balances, add, checkBatch, checkLoc });
      return;
    }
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
  const windowBoundaryChecks = previews.map((p) => p.window_boundary_check).filter(Boolean);
  const payload = {
    operation_id: begin.farm.operation_id,
    actor_user_id: db.actorUserId,
    tool: 'bulk_insert',
    table,
    source_document: sourceDocument,
    rows: publicRows.map((r) => ({ id: r.id, before: null, after: r.after })),
    read_versions: {},
    ...(windowBoundaryChecks.length ? { window_boundary_checks: windowBoundaryChecks } : {}),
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
  let cachedTz = null;
  const getTz = async () => {
    if (cachedTz == null) cachedTz = await loadFarmTimezone(db, begin);
    return cachedTz;
  };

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
      const trampleMsg = tramplePctWriteError(table, changes);
      if (trampleMsg) validation.push({ column: 'trample_pct', message: trampleMsg });
      after = stripOwnerOnly(table, { ...before, ...mod.toSupabaseShape(record), id: raw.id, operation_id: operationId });
    } else {
      after = { ...before, ...changes, id: raw.id, operation_id: operationId };
      for (const [col, val] of Object.entries(changes)) {
        const msg = catalogTypeCheck(table, begin.schema_version, col, val);
        if (msg) validation.push({ column: col, message: msg });
      }
    }
    const defaulted = [];
    let windowBoundaryCheck = null;
    if (table === 'paddock_observations' && isWindowLinkedObservation(after)) {
      const touchesTimingOrLink = Object.hasOwn(changes, 'observed_at')
        || Object.hasOwn(changes, 'source_id')
        || Object.hasOwn(changes, 'source')
        || Object.hasOwn(changes, 'type');
      if (touchesTimingOrLink) {
        const pw = await loadScopedPaddockWindow(db, begin, after.source_id);
        if (pw) {
          if (after.type === 'close' && !pw.date_closed) {
            validation.push({
              column: 'observed_at',
              message: 'This paddock window is still open. Close or save the window first before linking a closing observation.',
            });
          } else {
            const expectedIso = windowBoundaryIso(pw, after.type, { tz: await getTz() });
            if (expectedIso) {
              if (Object.hasOwn(changes, 'observed_at') && changes.observed_at != null && changes.observed_at !== '') {
                if (instantsEqual(changes.observed_at, expectedIso)) {
                  after.observed_at = expectedIso;
                } else {
                  validation.push({
                    column: 'observed_at',
                    message: `observed_at must match the paddock window's ${after.type === 'open' ? 'opening' : 'closing'} time (${expectedIso}).`,
                  });
                }
              } else {
                after.observed_at = expectedIso;
                defaulted.push({ column: 'observed_at', value: expectedIso, source: 'paddock_window' });
              }
              windowBoundaryCheck = { window_id: pw.id, type: after.type, expected_observed_at: expectedIso };
            }
          }
        }
      }
    }
    stampUpdatedAt(table, begin.schema_version, after, nowIsoFrom(now));
    const changed = diffChanged(before, after);
    previews.push({
      id: raw.id, before, after, changed, left_blank: [], defaulted, validation,
      ...(windowBoundaryCheck ? { window_boundary_check: windowBoundaryCheck } : {}),
    });
  }

  // F1. Active for farm assistants as soon as this build is deployed. Not gated on schema 73.
  // A bad id already failed in loadRow, so this only sees rows that exist.
  if (!isOnboardingConnection(begin)) {
    const direct = table === 'batch_location_balances' ? BALANCE_DIRECT_EDIT
      : table === 'batch_moves' ? MOVE_DIRECT_EDIT
        : null;
    if (direct) {
      for (const preview of previews) preview.validation.push({ column: 'quantity', message: direct });
    } else if (table === 'batches') {
      input.forEach((raw, index) => {
        if (raw?.changes && Object.hasOwn(raw.changes, 'remaining')) {
          previews[index].validation.push({ column: 'remaining', message: REMAINING_DIRECT_EDIT });
        }
      });
    }
  }

  const batchAfters = previews.map((p) => p.after);
  for (const preview of previews) {
    await appendWindowWriteValidation(table, begin, db, preview.after, preview.validation, preview.before, batchAfters);
    await appendLactationWriteValidation(table, begin, db, preview.after, preview.validation);
  }
  if (table === 'event_feed_entries' && !isOnboardingConnection(begin) && isConnectorBatchAtomicsReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS)) {
    await appendFeedStockValidation(begin, db, previews, { mode: 'update', changes: input.map((raw) => raw.changes) });
  }

  if (blockingValidation(previews)) {
    throw new ToolError('validation', 'The preview has validation problems. Nothing was saved.', { rows: publicValidation(previews) });
  }
  const publicRows = publicValidation(previews);
  const windowBoundaryChecks = previews.map((p) => p.window_boundary_check).filter(Boolean);
  const followUpObservations = table === 'event_paddock_windows'
    ? await findFollowUpObservationsForWindowUpdates(db, begin, previews)
    : [];
  const payload = {
    operation_id: operationId,
    actor_user_id: db.actorUserId,
    tool: 'update',
    table,
    rows: publicRows.map((r) => storedWriteRow(r)),
    read_versions: readVersions,
    ...(windowBoundaryChecks.length ? { window_boundary_checks: windowBoundaryChecks } : {}),
    ...(followUpObservations.length ? { follow_up_observations: followUpObservations } : {}),
  };
  assertPayloadSize(payload);
  const label = previewLabel('update', table, publicRows.length);
  const issued = await issueToken(db, begin, { tool: 'update', table, rows: publicRows, readVersions, label, payload, sourceDocument });
  return finishPreview(begin, {
    tool: 'update', table, rows: publicRows.map(shownWriteRow),
    issued,
    followUpObservations,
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
        ...(stored.follow_up_observations?.length ? { follow_up_observations: stored.follow_up_observations } : {}),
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
      ...(result.follow_up_observations?.length ? { follow_up_observations: result.follow_up_observations } : {}),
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

    if (Array.isArray(payload?.window_boundary_checks) && payload.window_boundary_checks.length) {
      const check = await recheckWindowBoundaryChecks(db, begin, payload.window_boundary_checks);
      if (!check.ok) {
        await fail('conflict', 'The linked paddock window changed after preview. Preview the observation save again.');
      }
    }

    let applied;
    // Item 6 (Tim t2198u): a settings card with no diffs is approved without writing farm_settings.
    // The token is still consumed and finished as committed, so the Approve reply and the
    // section-answered marker follow the normal path.
    const noDiffSettings = payload?.no_changes === true && consumed.target_table === 'farm_settings'
      && typeof payload?.label === 'string' && payload.label.startsWith('farm_settings:');
    // F1 commit guard. A token issued before this build can still be inside its 10-minute life.
    // Compare remaining numerically: PostgREST returns numeric columns as strings.
    if (!onboarding && consumed.tool === 'update') {
      const guardRows = Array.isArray(payload?.rows) ? payload.rows : [];
      if (consumed.target_table === 'batch_location_balances') await fail('validation', BALANCE_DIRECT_EDIT);
      else if (consumed.target_table === 'batch_moves') await fail('validation', MOVE_DIRECT_EDIT);
      else if (consumed.target_table === 'batches' && guardRows.some((row) => remainingDiffers(row))) {
        await fail('validation', REMAINING_DIRECT_EDIT);
      }
    }
    // A location-to-location move is one insert. The database function moves both amounts.
    // Pass the imported ceiling so a test mock of those constants is what this call sees.
    // F2 and F3 route on payload markers. While 73 is held those markers are absent, so commit
    // stays on connector_apply_rows.
    const payloadRows = payload?.rows;
    const rowList = Array.isArray(payloadRows) ? payloadRows : [];
    const batchTransfer = !noDiffSettings && !onboarding
      && consumed.tool === 'insert'
      && consumed.target_table === 'batch_moves'
      && rowList.length > 0
      && rowList.every((r) => r?.after && r.after.from_location_id != null);
    const batchPlacement = !noDiffSettings && !onboarding
      && consumed.tool === 'insert'
      && consumed.target_table === 'batch_moves'
      && rowList.length > 0
      && rowList.every((r) => r?.after && r.after.from_location_id == null && r.place_mode === 'create');
    const feedDelivery = !noDiffSettings && !onboarding
      && (consumed.tool === 'insert' || consumed.tool === 'update')
      && consumed.target_table === 'event_feed_entries'
      && rowList.length > 0
      && rowList.some((r) => typeof r?.placed === 'boolean' || r?.stock_edit === true);
    try {
      applied = noDiffSettings ? { row_count: 0, ids: [] } : batchTransfer
        ? await db.rpc('connector_apply_batch_moves', {
          p_commit_call_id: begin.call_id,
          p_rows: rowList,
        })
        : batchPlacement
          ? await db.rpc('connector_apply_batch_placements', {
            p_commit_call_id: begin.call_id,
            p_rows: rowList,
          })
          : feedDelivery
            ? await db.rpc('connector_apply_feed_deliveries', {
              p_commit_call_id: begin.call_id,
              p_op: consumed.tool,
              p_rows: rowList,
            })
            : await db.rpc('connector_apply_rows', {
              p_commit_call_id: begin.call_id,
              p_op: consumed.tool,
              p_table: consumed.target_table,
              p_rows: payloadRows ?? [],
            });
    } catch (err) {
      const text = rpcMessage(err);
      const missingFn = err instanceof RestError && (err.status === 404 || err.code === 'PGRST202' || /PGRST202/.test(text));
      if (batchTransfer && missingFn) {
        await fail('writes_not_enabled', 'Moving feed between places through this assistant is not enabled on this farm yet.');
      }
      if ((batchPlacement || feedDelivery) && missingFn) {
        await fail('writes_not_enabled', FEED_PLACEMENT_NOT_ENABLED);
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
      ...(payload?.follow_up_observations?.length ? { follow_up_observations: payload.follow_up_observations } : {}),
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


/** First 1,000 UTF-16 units, or 999 when the cut would split a surrogate pair. */
function clipGapText(value) {
  if (value.length <= 1000) return value;
  let end = 1000;
  const cut = value.charCodeAt(999);
  const next = value.charCodeAt(1000);
  if (cut >= 0xD800 && cut <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) end = 999;
  return value.slice(0, end);
}

const GAP_TELL_FARMER = 'Tell the farmer: I\'ve sent your full request and the reason I couldn\'t do it to the GTHO team. It\'s also in your farm\'s Feedback list, labeled "Assistant couldn\'t do".';

export async function reportGap(args, { begin, db }) {
  const asked = args?.asked;
  const reason = args?.reason;
  if (typeof asked !== 'string' || !asked.trim()) throw new ToolError('validation', 'asked is required.');
  if (typeof reason !== 'string' || !reason.trim()) throw new ToolError('validation', 'reason is required.');
  if (asked.length > 2000 || reason.length > 2000) throw new ToolError('too_large', 'asked and reason must each be at most 2,000 characters.');
  const gapId = await db.rpc('connector_log_gap', {
    p_call_id: begin.call_id,
    p_asked: clipGapText(asked),
    p_asked_redacted: redactIntent(asked, { reason }),
    p_reason: clipGapText(reason),
  });
  const result = { gap_id: gapId };
  if (isGapFeedbackReleased()) result.tell_farmer = GAP_TELL_FARMER;
  return { result, rows: 0 };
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

