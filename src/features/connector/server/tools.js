/* global btoa, atob */
/**
 * @file #437 PR B P2a + PR C1 P3a — read tools, write previews, and commit.
 * Brief: BOT_CONNECTOR_PR_B_2026-12-04.md §4; BOT_CONNECTOR_PR_C_2026-12-04.md §4;
 * 060 §7.1 (begin/finish) and §10 (contract).
 *
 * Every tool call: connector_begin_call → (refused? return it) → run as the bot under RLS with the
 * gate key → connector_finish_call. Every response is the §10 envelope.
 * Named reads (PR C2, #558) are in named-reads.js and registered below.
 */
import { LIMITS, CONNECTOR_VERSION, TOOL_VERSION } from './config.js';
import { FARM_ASSISTANT_GUIDE, FARM_ASSISTANT_GUIDE_VERSION } from './assistant-guide.js';
import { redactIntent } from './redact.js';
import { offeredTables, isOffered, readableColumns, tableInfo, describeTable } from './catalog.js';
import { attachAnimalLactation, ANIMAL_DERIVED_FIELDS } from './animal-lactating.js';
import { RestError } from './rest.js';
import { RELEASED_SCHEMA_VERSION, isGapFeedbackReleased } from '../../../data/schema-release.js';
import { ToolError, UnknownToolError } from './tools-errors.js';
import { NAMED_READ_NAMES, NAMED_READ_DEFS, NAMED_READ_HANDLERS } from './named-reads.js';
import {
  previewInsert, previewUpdate, previewArchive, previewBulkInsert, previewPage, commitPreview, reportGap, fileFeedback,
  previewSettingsUpdate, BULK_INSERT_TABLES, TOOL_LIMITS, BULK_PREVIEW_MAX_PAGE, BULK_PREVIEW_PAGE_ROWS,
} from './writes.js';
import {
  SETTINGS_SECTION_IDS, SETTINGS_SOURCE_DOCUMENT, settingsLabel, loadSettingsFacts, sectionChanges, sectionCard, changesToColumns,
} from './farm-settings.js';

export { ToolError, UnknownToolError };

const REPORT_GAP_DESCRIPTION_HELD = 'Tell GTHO about something you cannot do yet. Nothing on the farm is changed and no confirm token is issued. Use this on look-only connections, or when file_feedback is refused.';
const REPORT_GAP_DESCRIPTION_RELEASED = 'Tell GTHO about something you cannot do yet. The full asked text and reason go to the GTHO team and are added to the farm\'s Feedback list, labeled "Assistant couldn\'t do"; repeated requests are merged. No other farm record is changed and no confirm token is issued. After it succeeds, tell the farmer that their full request went to the GTHO team and is also in their farm\'s Feedback list. Use this on look-only connections, or when file_feedback is refused.';

/** Held wording until migration 080 is released. Pass true to read the released sentence. */
export function reportGapDescription(released = isGapFeedbackReleased()) {
  return released ? REPORT_GAP_DESCRIPTION_RELEASED : REPORT_GAP_DESCRIPTION_HELD;
}

export const TOOL_NAMES = Object.freeze([
  'context', 'list_tables', 'describe', 'list', 'get',
  'insert', 'update', 'archive', 'commit',
  'report_gap', 'file_feedback',
  ...NAMED_READ_NAMES,
]);
/**
 * PR D: tools only the in-app onboarding assistant (gtho-onboarding, in-process) may call.
 * They are never listed or accepted on the MCP connector surface.
 */
export const ONBOARDING_ONLY_TOOL_NAMES = Object.freeze(['bulk_insert', 'preview_page', 'set_farm_settings']);
/**
 * §14 ruling 5 (Design FAIL B1 on #671): the onboarding model can preview but never save. `commit`
 * is not on the onboarding surface; only the farmer's Approve in the app saves, through
 * runOnboardingApprove (called by gtho-onboarding's owner-only approve action, never by the tool loop).
 */
/**
 * OI-0297 P1: tools on the MCP connector only. `calc_catalog` is not on the onboarding surface: the bundled
 * onboarding prompt names exactly the onboarding tools and is Design's template, so adding it there needs a
 * prompt change and a gtho-onboarding redeploy that P1 does not call for (open question for Design).
 */
// OI-0306: paddock_imported_fertility (MAP-4) is connector-only for the same reason.
export const CONNECTOR_ONLY_TOOL_NAMES = Object.freeze(['calc_catalog', 'paddock_imported_fertility', 'paddock_nutrient_deposition', 'herd_intake', 'stored_feed_budget', 'group_metrics', 'farm_costs', 'milk_summary', 'paddock_fertility_response', 'hay_harvested_by_field']);
/**
 * #437 PR D Phase 2 D3a (brief §4.14, Design §14 ruling 6): the onboarding upload tools. They are
 * defined and run in gtho-onboarding's server/upload-tools.js (owner db, owner storage, the
 * session), never through runToolCall, so they are not on either runToolCall surface. They are in
 * ONBOARDING_TOOL_NAMES so the driver manifest may name them (19 -> 22).
 */
export const ONBOARDING_UPLOAD_TOOL_NAMES = Object.freeze(['list_uploads', 'describe_upload', 'propose_upload_mapping']);
export const ONBOARDING_LOOP_TOOL_NAMES = Object.freeze([
  ...TOOL_NAMES.filter((n) => n !== 'commit' && !CONNECTOR_ONLY_TOOL_NAMES.includes(n)),
  ...ONBOARDING_ONLY_TOOL_NAMES,
]);
// #437 PR D Phase 2 D3-M1 §4.5: the draft tools (refs only; no clear, import or commit tool). Offered
// only once 068 is released (isOnboardingDraftReleased); the prompt names them in every version.
export const ONBOARDING_DRAFT_TOOL_NAMES = Object.freeze(['draft_view', 'draft_fix_rows', 'draft_remove_rows', 'draft_restore_rows', 'draft_undo_last']);
export const ONBOARDING_TOOL_NAMES = Object.freeze([...ONBOARDING_LOOP_TOOL_NAMES, ...ONBOARDING_UPLOAD_TOOL_NAMES, ...ONBOARDING_DRAFT_TOOL_NAMES]);
const WRITE_TOOLS = Object.freeze(['insert', 'update', 'archive', 'bulk_insert', 'set_farm_settings', 'commit', 'file_feedback']);
export const FILTER_OPS = Object.freeze(['eq', 'in', 'gte', 'lte', 'is_null']);
export const DEFAULT_PAGE_ROWS = 100;
const MAX_FILTERS = 20;
const MAX_IN_VALUES = 100;
const MAX_ORDER = 3;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const intentProp = {
  type: 'string', minLength: 1, maxLength: 500,
  description: 'Required on every call: one short line saying what the farmer asked for.',
};
const tableProp = { type: 'string', description: 'A table name from list_tables.' };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const schema = (properties, required) => ({
  type: 'object', properties: { intent: intentProp, ...properties }, required: ['intent', ...required], additionalProperties: false,
});

const PREVIEW_STOP_RULE = ' After you get the preview, STOP: end your turn, show the preview to the farmer, and wait for their next message. Never call commit in the same turn as this tool.';
const PLACE_INSERT_SENTENCE = ' To place a batch that is not stored anywhere yet, insert one batch_moves row with the batch, to_location_id and quantity, and no from_location_id; GTHO records where it is stored.';
const FEED_INSERT_SENTENCE = ' To feed a batch to a group, insert the event_feed_entries row; GTHO lowers the amount stored and what is left.';
const COMMIT_CONFIRM_RULE = ' Call this only in a later turn, after you showed that preview to the farmer and their next message explicitly confirmed that specific preview (for example "yes" or "save it"). Earlier messages, such as the original request, "go ahead" or "let\'s try again", are not confirmation.';

export const TOOL_DEFS = Object.freeze([
  {
    name: 'context', title: 'Farm context',
    description: 'Who you are connected as: the farm (operation and farms), this connection, limits, the tables you may use, and the farm\'s schema version. Call it first. Member names appear only when the farm owner has turned sharing on. Calculated values are not tables: call calc_catalog for the app\'s own list of calculations (equation, inputs, source) and which tool answers each.',
    inputSchema: schema({}, []), annotations: readOnly,
  },
  {
    name: 'list_tables', title: 'List tables',
    description: 'The farm tables you may read, and write when this farm allows, with whether rows are archived rather than deleted. Calculated values are not tables: use the named read tools, and calc_catalog to see what each calculation is.',
    inputSchema: schema({}, []), annotations: readOnly,
  },
  {
    name: 'describe', title: 'Describe a table',
    description: 'The columns of one table: type, whether required, unit, a plain meaning, and whether you may ever set it.',
    inputSchema: schema({ table: tableProp }, ['table']), annotations: readOnly,
  },
  {
    name: 'list', title: 'List rows',
    description: `Rows of one table for this farm. Filters are ANDed. Pages are at most ${LIMITS.page_rows} rows; pass next_cursor back to continue.`,
    inputSchema: schema({
      table: tableProp,
      filters: {
        type: 'array', maxItems: MAX_FILTERS,
        items: {
          type: 'object', additionalProperties: false, required: ['column', 'op'],
          properties: {
            column: { type: 'string' },
            op: { type: 'string', enum: [...FILTER_OPS] },
            value: { description: 'A string, number or boolean; an array for "in"; true/false for "is_null".' },
          },
        },
      },
      order: {
        type: 'array', maxItems: MAX_ORDER,
        items: {
          type: 'object', additionalProperties: false, required: ['column'],
          properties: { column: { type: 'string' }, direction: { type: 'string', enum: ['asc', 'desc'] } },
        },
      },
      page_size: { type: 'integer', minimum: 1, maximum: LIMITS.page_rows },
      cursor: { type: 'string' },
    }, ['table']),
    annotations: readOnly,
  },
  {
    name: 'get', title: 'Get one row',
    description: 'One row of one table for this farm, by id.',
    inputSchema: schema({ table: tableProp, id: { type: 'string', description: 'The row id (a UUID).' } }, ['table', 'id']),
    annotations: readOnly,
  },
  {
    name: 'insert', title: 'Insert rows',
    description: 'Preview inserting 1–200 rows into one table. Nothing is saved until you call commit with the returned token.' + PREVIEW_STOP_RULE + ' To move stored feed from one place to another, insert one batch_moves row with from_location_id, to_location_id and quantity; GTHO updates the amounts at both places.' + PLACE_INSERT_SENTENCE + FEED_INSERT_SENTENCE,
    inputSchema: schema({
      table: tableProp,
      rows: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'object' }, description: 'New rows as column-name objects. Do not set id, operation_id, created_at or updated_at.' },
    }, ['table', 'rows']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'update', title: 'Update rows',
    description: 'Preview changes to 1–200 existing rows of one table. Nothing is saved until you call commit with the returned token.' + PREVIEW_STOP_RULE,
    inputSchema: schema({
      table: tableProp,
      rows: {
        type: 'array', minItems: 1, maxItems: 200,
        items: {
          type: 'object', additionalProperties: false, required: ['id', 'changes'],
          properties: { id: { type: 'string', description: 'The row id (a UUID).' }, changes: { type: 'object', description: 'Columns to change.' } },
        },
      },
    }, ['table', 'rows']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'archive', title: 'Archive rows',
    description: 'Preview archiving 1–200 rows of one archivable table. Nothing is saved until you call commit with the returned token.' + PREVIEW_STOP_RULE,
    inputSchema: schema({
      table: tableProp,
      rows: {
        type: 'array', minItems: 1, maxItems: 200,
        items: {
          type: 'object', additionalProperties: false, required: ['id'],
          properties: { id: { type: 'string', description: 'The row id (a UUID).' } },
        },
      },
    }, ['table', 'rows']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'commit', title: 'Commit a preview',
    description: 'Save the preview that issued this token. The stored payload is applied as-is; pass a unique idempotency_key so a retry does not write twice.' + COMMIT_CONFIRM_RULE,
    inputSchema: schema({
      token: { type: 'string', description: 'The token returned by insert, update or archive. Use it only after the farmer confirmed that preview in a later message.' },
      idempotency_key: { type: 'string', minLength: 8, maxLength: 128, description: '8–128 characters; reuse the same key to replay a successful commit.' },
    }, ['token', 'idempotency_key']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'report_gap', title: 'Report a gap',
    description: reportGapDescription(),
    inputSchema: schema({
      asked: { type: 'string', minLength: 1, maxLength: 2000, description: 'What the farmer asked for.' },
      reason: { type: 'string', minLength: 1, maxLength: 2000, description: 'Why this assistant cannot do it.' },
    }, ['asked', 'reason']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'file_feedback', title: 'File feedback',
    description: 'Preview a feedback submission. Nothing is saved until you call commit with the returned token.' + PREVIEW_STOP_RULE + ' Look-only assistants cannot file feedback.',
    inputSchema: schema({
      area: { type: 'string', minLength: 1, maxLength: 200, description: 'The part of the farm or app this is about.' },
      text: { type: 'string', minLength: 1, maxLength: 4000, description: 'The feedback in the farmer\'s words.' },
    }, ['area', 'text']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  ...NAMED_READ_DEFS,
]);

const sourceDocumentProp = {
  type: 'string', minLength: 1, maxLength: 120,
  description: 'Required during onboarding: the document the rows came from (a file name, "typed in chat" or "pasted list").',
};
const withSourceDocument = (def) => ({
  ...def,
  inputSchema: {
    ...def.inputSchema,
    properties: { ...def.inputSchema.properties, source_document: sourceDocumentProp },
    required: [...def.inputSchema.required, 'source_document'],
  },
});

/** PR D §3.6 / S0 rulings 4–5: onboarding-only bulk insert (1–400 rows, one Q-D6 table). */
export const BULK_INSERT_TOOL_DEF = Object.freeze({
  name: 'bulk_insert', title: 'Bulk insert rows (onboarding)',
  description: `Preview inserting 1–${TOOL_LIMITS.bulk_insert.rows} rows into one of: ${BULK_INSERT_TABLES.join(', ')}. `
    + 'The reply is trimmed to counts, the first page of rows and per-row errors (row numbers are positions in rows, starting at 1). '
    + 'Any row with an error refuses the whole preview. You cannot save: the farmer reviews the preview and approves it in the app, '
    + 'which saves every row or none.',
  inputSchema: schema({
    table: { type: 'string', enum: [...BULK_INSERT_TABLES], description: 'One table per call.' },
    source_document: sourceDocumentProp,
    rows: {
      type: 'array', minItems: 1, maxItems: TOOL_LIMITS.bulk_insert.rows, items: { type: 'object' },
      description: 'New rows as column-name objects. Do not set id, operation_id, created_at or updated_at.',
    },
  }, ['table', 'source_document', 'rows']),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
});

/** §13 ruling 4 (D1b): a later page of a bulk_insert preview (read-only, nothing saved). */
export const PREVIEW_PAGE_TOOL_DEF = Object.freeze({
  name: 'preview_page', title: 'Page through a bulk preview (onboarding)',
  description: `Read page 2–${BULK_PREVIEW_MAX_PAGE} of a bulk_insert preview (${BULK_PREVIEW_PAGE_ROWS} rows a page; page 1 came with the preview). `
    + 'Read-only. Use it to answer a question about rows past the first page. A saved or expired preview has no pages.',
  inputSchema: schema({
    preview_id: { type: 'string', description: 'The preview_id the bulk_insert preview returned.' },
    page: { type: 'integer', minimum: 1, maximum: BULK_PREVIEW_MAX_PAGE, description: 'The page number, starting at 1.' },
  }, ['preview_id', 'page']),
  annotations: readOnly,
});

/** §15 ruling 5 (D1b-2 slice 3): the guided settings walkthrough's typed save, one section a call. */
export const SET_FARM_SETTINGS_TOOL_DEF = Object.freeze({
  name: 'set_farm_settings', title: 'Preview a farm settings section (onboarding)',
  description: `Preview new values for one Settings section of this farm. Sections in Settings order: ${SETTINGS_SECTION_IDS.join(', ')} `
    + '(breeding lists only the species the farm runs; dairy only on dairy farms). values names columns of that section only, '
    + 'in the farm\'s display units: the same numbers and units the Settings screen shows (the bale-ring diameter in feet on '
    + 'imperial farms, nutrient prices per weight unit, milk density per gallon or per litre; season months 1-12 and days). '
    + 'Each column\'s unit is listed in the settings sections data. Unit system, time zone, currency, operation and farm name, thresholds, the share-member-names switch, members and '
    + 'personal preferences are never set here: send the farmer to the screen. If the farmer wants to keep the current values, or asks to save, keep or approve the section, '
    + 'call this tool with the whole section, even if nothing changed: the reply is still the settings card, marked "No changes" when nothing changed. '
    + 'Nothing is saved by you: the farmer reviews the settings card and approves it in the app.',
  inputSchema: schema({
    section: { type: 'string', enum: [...SETTINGS_SECTION_IDS], description: 'One section per call.' },
    values: { type: 'object', description: 'Column name → new value in the farm\'s units, for this section\'s columns only.' },
    source_document: { type: 'string', minLength: 1, maxLength: 120, description: `Optional; defaults to "${SETTINGS_SOURCE_DOCUMENT}".` },
  }, ['section', 'values']),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
});

/**
 * §14 ruling 5: on the onboarding surface a preview is named by its preview_id (no confirm token is
 * ever shown) and the assistant cannot save it; the farmer approves it in the app.
 */
const ONBOARDING_NOT_SAVED = 'Nothing is saved by you: the farmer reviews the preview and approves it in the app.';
const onboardingWording = (def) => ({
  ...def,
  description: def.description
    .replace(PLACE_INSERT_SENTENCE, '')
    .replace(FEED_INSERT_SENTENCE, '')
    .replace('Nothing is saved until you call commit with the returned token.', ONBOARDING_NOT_SAVED)
    .replace(PREVIEW_STOP_RULE, ''),
});

/** The onboarding surface: the connector tools minus commit (saves name a source document), bulk_insert and preview_page. */
export const ONBOARDING_TOOL_DEFS = Object.freeze([
  ...TOOL_DEFS.filter((def) => def.name !== 'commit').map((def) => (
    ['insert', 'update', 'archive', 'file_feedback'].includes(def.name) ? onboardingWording(withSourceDocument(def)) : def)),
  BULK_INSERT_TOOL_DEF,
  PREVIEW_PAGE_TOOL_DEF,
  SET_FARM_SETTINGS_TOOL_DEF,
]);

/** 060 §7.0: connector_caller() messages → §10 error codes. */
const CALLER_CODES = Object.freeze({
  'not-a-connected-assistant': 'not_connected',
  'connector-gate-closed': 'connector_gate_closed',
  'one-farm-per-account': 'one_farm_per_account',
  'not-connected': 'not_connected',
  'wrong-client': 'wrong_client',
  'onboarding-session-ended': 'onboarding_session_ended',
});
const CALLER_MESSAGES = Object.freeze({
  not_connected: 'This assistant is not connected to a farm. The farm owner can connect it again in GTHO.',
  connector_gate_closed: 'The GTHO connector is not open for assistants yet.',
  one_farm_per_account: 'This assistant login must belong to exactly one farm.',
  wrong_client: 'This sign-in was issued to a different assistant client.',
  onboarding_session_ended: 'The onboarding session has ended.',
});

export function callerErrorCode(err) {
  if (!(err instanceof RestError)) return null;
  const text = `${err.message} ${err.body?.details ?? ''}`;
  for (const [message, code] of Object.entries(CALLER_CODES)) if (text.includes(message)) return code;
  return null;
}

/** PostgREST rejected the JWT itself (expired, bad signature): the client must refresh. */
export const isAuthFailure = (err) => err instanceof RestError && err.status === 401;

function envelope(begin, payload) {
  return {
    farm: begin?.farm ?? null,
    connection: begin?.connection ? { label: begin.connection.label, kind: begin.connection.kind } : null,
    schema_version: begin?.schema_version ?? null,
    connector_version: CONNECTOR_VERSION,
    tool_version: TOOL_VERSION,
    call_id: begin?.call_id ?? null,
    ...payload,
  };
}
const errorPayload = (code, message, extra = {}) => ({ error: { code, message, ...extra } });

// ---------------------------------------------------------------- argument checks

function requireTable(table, stamp) {
  if (!isOffered(table, stamp)) throw new ToolError('table_not_allowed', 'That table is not offered. Call list_tables.');
  return table;
}

function scalarFor(type, value, column) {
  const bad = () => new ToolError('validation', `Bad value for ${column} (${type}).`);
  if (value === null || value === undefined || typeof value === 'object') throw bad();
  if (type === 'uuid') { if (typeof value !== 'string' || !UUID.test(value)) throw bad(); return value; }
  if (['int2', 'int4', 'int8', 'numeric', 'float4', 'float8'].includes(type)) {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || (typeof value === 'string' && value.trim() === '')) throw bad();
    return String(n);
  }
  if (type === 'bool') { if (typeof value !== 'boolean') throw bad(); return String(value); }
  if (type === 'date') { if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad(); return value; }
  if (type === 'timestamptz' || type === 'timestamp') {
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw bad();
    return value;
  }
  if (type === 'text' || type === 'varchar') {
    const s = String(value);
    if (s.length > 500) throw bad();
    return s;
  }
  throw new ToolError('validation', `${column} cannot be filtered.`);
}

const quote = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function filterParams(filters, columns, params) {
  if (filters === undefined) return;
  if (!Array.isArray(filters) || filters.length > MAX_FILTERS) throw new ToolError('validation', `filters must be a list of at most ${MAX_FILTERS}.`);
  for (const f of filters) {
    if (!f || typeof f !== 'object') throw new ToolError('validation', 'Each filter is {column, op, value}.');
    const col = columns.get(f.column);
    if (!col) throw new ToolError('validation', `Unknown column ${String(f.column).slice(0, 64)}. Call describe.`);
    switch (f.op) {
      case 'eq': params.append(f.column, `eq.${scalarFor(col.type, f.value, f.column)}`); break;
      case 'gte': params.append(f.column, `gte.${scalarFor(col.type, f.value, f.column)}`); break;
      case 'lte': params.append(f.column, `lte.${scalarFor(col.type, f.value, f.column)}`); break;
      case 'in': {
        if (!Array.isArray(f.value) || !f.value.length || f.value.length > MAX_IN_VALUES) {
          throw new ToolError('validation', `"in" takes a list of 1–${MAX_IN_VALUES} values.`);
        }
        params.append(f.column, `in.(${f.value.map((v) => quote(scalarFor(col.type, v, f.column))).join(',')})`);
        break;
      }
      case 'is_null':
        if (typeof f.value !== 'boolean') throw new ToolError('validation', '"is_null" takes true or false.');
        params.append(f.column, f.value ? 'is.null' : 'not.is.null');
        break;
      default: throw new ToolError('validation', `op must be one of ${FILTER_OPS.join(', ')}.`);
    }
  }
}

function orderParam(order, columns) {
  const parts = [];
  if (order !== undefined) {
    if (!Array.isArray(order) || order.length > MAX_ORDER) throw new ToolError('validation', `order is a list of at most ${MAX_ORDER}.`);
    for (const o of order) {
      if (!o || !columns.has(o.column)) throw new ToolError('validation', 'order names an unknown column.');
      const dir = o.direction ?? 'asc';
      if (dir !== 'asc' && dir !== 'desc') throw new ToolError('validation', 'direction is asc or desc.');
      parts.push(`${o.column}.${dir}`);
    }
  }
  // A unique tie-breaker keeps pages stable.
  if (!parts.some((p) => p.startsWith('id.'))) parts.push('id.asc');
  return parts.join(',');
}

function hashOf(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
const b64url = (s) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));

function cursorKey(table, filters, order) { return hashOf(JSON.stringify([table, filters ?? null, order ?? null])); }
export function encodeCursor(offset, key) { return b64url(JSON.stringify({ v: 1, o: offset, k: key })); }
function decodeCursor(cursor, key) {
  if (cursor === undefined || cursor === null) return 0;
  try {
    const c = JSON.parse(unb64url(String(cursor)));
    if (c?.v === 1 && Number.isInteger(c.o) && c.o >= 0 && c.k === key) return c.o;
  } catch { /* fall through */ }
  throw new ToolError('validation', 'cursor does not belong to this table, filter and order. Start again without it.');
}

function scopeParams(table, operationId, columns, params) {
  // Defence in depth on top of RLS: every read names the bot's own farm.
  if (table === 'operations') params.append('id', `eq.${operationId}`);
  else if (columns.has('operation_id')) params.append('operation_id', `eq.${operationId}`);
  else throw new ToolError('table_not_allowed', 'That table is not offered.');
}

// ---------------------------------------------------------------- tools

const TOOLS = {
  async context(_args, { begin }) {
    const result = {
      farm: begin.farm,
      connection: begin.connection,
      onboarding_session: begin.onboarding_session ?? null,
      limits: begin.connection?.kind === 'onboarding'
        ? { ...LIMITS, bulk_insert_rows: TOOL_LIMITS.bulk_insert.rows }
        : { ...LIMITS },
      tables: offeredTables(begin.schema_version),
      schema_version: begin.schema_version,
      ceiling: RELEASED_SCHEMA_VERSION,
    };
    // §6 Q-T3: present only when the owner turned sharing on (061 begin_call adds the key).
    if (Array.isArray(begin.members)) result.members = begin.members;
    // Farm assistants get the guide here too. In-app guided setup (kind onboarding) does not.
    if (begin.connection?.kind !== 'onboarding') {
      result.assistant_guide = { version: FARM_ASSISTANT_GUIDE_VERSION, text: FARM_ASSISTANT_GUIDE };
    }
    return { result, rows: 0 };
  },
  async list_tables(_args, { begin }) {
    const result = offeredTables(begin.schema_version).map(tableInfo);
    return { result, rows: result.length };
  },
  async describe(args, { begin }) {
    const table = requireTable(args.table, begin.schema_version);
    const result = describeTable(table, begin.schema_version);
    if (table === 'animals') result.derived_fields = ANIMAL_DERIVED_FIELDS;
    return { result, rows: 0, table };
  },
  async list(args, { begin, db, now }) {
    const table = requireTable(args.table, begin.schema_version);
    const cols = readableColumns(table, begin.schema_version);
    const columns = new Map(cols.map((c) => [c.column, c]));
    const pageSize = args.page_size ?? DEFAULT_PAGE_ROWS;
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > LIMITS.page_rows) {
      throw new ToolError('validation', `page_size is 1–${LIMITS.page_rows}.`);
    }
    const key = cursorKey(table, args.filters, args.order);
    const offset = decodeCursor(args.cursor, key);
    const params = new URLSearchParams();
    params.set('select', cols.map((c) => c.column).join(','));
    scopeParams(table, begin.farm.operation_id, columns, params);
    filterParams(args.filters, columns, params);
    params.set('order', orderParam(args.order, columns));
    params.set('limit', String(pageSize + 1));
    params.set('offset', String(offset));
    const rows = await db.select(table, params);
    const more = rows.length > pageSize;
    const page = rows.slice(0, pageSize);
    const derived = await attachAnimalLactation(table, page, { begin, db, now });
    const result = { rows: derived.rows, next_cursor: more ? encodeCursor(offset + pageSize, key) : null };
    if (derived.unknown) result.unknown = derived.unknown;
    return { result, rows: derived.rows.length, table, more };
  },
  async get(args, { begin, db, now }) {
    const table = requireTable(args.table, begin.schema_version);
    if (typeof args.id !== 'string' || !UUID.test(args.id)) throw new ToolError('validation', 'id must be a UUID.');
    const cols = readableColumns(table, begin.schema_version);
    const columns = new Map(cols.map((c) => [c.column, c]));
    const params = new URLSearchParams();
    params.set('select', cols.map((c) => c.column).join(','));
    scopeParams(table, begin.farm.operation_id, columns, params);
    params.append('id', `eq.${args.id}`);
    params.set('limit', '1');
    const rows = await db.select(table, params);
    if (!rows.length) throw new ToolError('not_found', 'No such row on this farm.');
    const derived = await attachAnimalLactation(table, [rows[0]], { begin, db, now });
    const result = { row: derived.rows[0] };
    if (derived.unknown) result.unknown = derived.unknown;
    return { result, rows: 1, table };
  },
  insert: (args, ctx) => previewInsert(args, ctx),
  bulk_insert: (args, ctx) => previewBulkInsert(args, ctx),
  preview_page: (args, ctx) => previewPage(args, ctx),
  set_farm_settings: (args, ctx) => setFarmSettings(args, ctx),
  update: (args, ctx) => previewUpdate(args, ctx),
  archive: (args, ctx) => previewArchive(args, ctx),
  commit: (args, ctx) => commitPreview(args, ctx),
  report_gap: (args, ctx) => reportGap(args, ctx),
  file_feedback: (args, ctx) => fileFeedback(args, ctx),
  ...NAMED_READ_HANDLERS,
};

/**
 * §15 ruling 5: check the section's values exactly as the Settings screen does, then preview an
 * `update` of the farm's single farm_settings row labelled 'farm_settings:<section>'.
 */
async function setFarmSettings(args, ctx) {
  const { begin, db, now } = ctx;
  const facts = await loadSettingsFacts(db, begin.farm.operation_id, now());
  const { changes, errors, fields } = sectionChanges(args.section, args.values, facts);
  if (errors.length) {
    throw new ToolError('validation', 'Those values have problems. Nothing was previewed.', { errors: errors.slice(0, 50) });
  }
  const source = args.source_document === undefined || args.source_document === null ? SETTINGS_SOURCE_DOCUMENT : args.source_document;
  return previewSettingsUpdate({
    rowId: facts.row.id, changes: changesToColumns(changes), section: args.section, label: settingsLabel(args.section),
    sourceDocument: source, card: sectionCard(args.section, fields, facts, changes),
  }, ctx);
}

/** Characters 5–12 of a confirm token or preview id: the same hint the token row keeps. */
function refHint(value) {
  return typeof value === 'string' && /^gt[cp]_/.test(value) ? value.slice(4, 12) : null;
}

/**
 * The args stored on connector_calls. A confirm token or preview id is never stored, only its hint
 * (§14 ruling 9 for commit; preview_page reads with a preview that is still live).
 */
export function capturedArgs(name, args) {
  if (name === 'preview_page') return { page: args.page ?? null, token_hint: refHint(args.preview_id ?? args.token) };
  if (name === 'commit') {
    const { token, preview_id: previewId, ...rest } = args;
    return { ...rest, token_hint: refHint(previewId ?? token) };
  }
  return args;
}

const SURFACES = Object.freeze({ connector: TOOL_NAMES, onboarding: ONBOARDING_LOOP_TOOL_NAMES });

/**
 * Runs one tools/call. Returns {envelope, isError} or {authFailure: true}.
 * `surface` is 'connector' (the MCP endpoint; the default) or 'onboarding' (gtho-onboarding's
 * model tool loop, in-process), which adds ONBOARDING_ONLY_TOOL_NAMES and has no `commit`.
 * @param {{name: string, args: object, db: ReturnType<import('./rest.js').createBotDb>, now?: () => number,
 *          surface?: 'connector' | 'onboarding'}} input
 */
export async function runToolCall({ name, args, db, now = () => Date.now(), surface = 'connector' }) {
  const allowed = Object.hasOwn(SURFACES, surface) ? SURFACES[surface] : [];
  if (!allowed.includes(name)) throw new UnknownToolError(`Unknown tool: ${String(name).slice(0, 64)}`);
  return executeTool({ name, args, db, now, grant: null });
}

/**
 * Design rule 1 for D1b-2 (second guard): proof that a commit came through runOnboardingApprove.
 * Module-private and never exported, so neither the tool loop nor the MCP endpoint can forge it;
 * commitPreview refuses an onboarding connection's commit without it.
 */
const FARMER_APPROVE = Symbol('farmer-approve');

/**
 * §14 ruling 5: the farmer's Approve, the only save on an onboarding connection. Commits one
 * preview by its preview id as the hosted login, through the same begin / consume / apply /
 * finish path as any commit. Only gtho-onboarding's owner-only approve action calls this; it is
 * not a tool, so the model's tool loop (runToolCall, surface 'onboarding') cannot reach it.
 * @param {{previewId: string, idempotencyKey: string, db: ReturnType<import('./rest.js').createBotDb>, now?: () => number}} input
 */
export async function runOnboardingApprove({ previewId, idempotencyKey, db, now = () => Date.now() }) {
  return executeTool({
    name: 'commit', args: { intent: 'The farmer approved this preview in the app', preview_id: previewId, idempotency_key: idempotencyKey },
    db, now, grant: FARMER_APPROVE,
  });
}

async function executeTool({ name, args, db, now, grant }) {
  if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) {
    return { envelope: envelope(null, errorPayload('validation', 'Arguments must be an object.')), isError: true };
  }
  const { intent, ...rest } = args ?? {};
  if (typeof intent !== 'string' || intent.trim().length < 1 || intent.length > 500) {
    return { envelope: envelope(null, errorPayload('validation', 'intent is required: one line (1–500 characters) saying what the farmer asked.')), isError: true };
  }

  let begin;
  try {
    begin = await db.rpc('connector_begin_call', {
      p_tool: name, p_tool_version: TOOL_VERSION, p_connector_version: CONNECTOR_VERSION,
      p_intent: intent, p_intent_redacted: redactIntent(intent, rest), p_args: capturedArgs(name, rest), p_preview_call_id: null,
    });
  } catch (err) {
    if (isAuthFailure(err)) return { authFailure: true };
    const code = callerErrorCode(err);
    if (code) return { envelope: envelope(null, errorPayload(code, CALLER_MESSAGES[code])), isError: true };
    throw err;
  }

  if (!begin?.allowed) {
    // Already captured by begin_call as status 'refused' (and finished there).
    const refusal = String(begin?.refusal ?? 'refused');
    const code = refusal.startsWith('rate_limited') ? 'rate_limited' : refusal;
    return {
      envelope: envelope(begin, errorPayload(code, code === 'rate_limited'
        ? `Rate limit reached (${LIMITS.per_minute} calls a minute, ${LIMITS.per_day} a day). Try again later.`
        : 'This call was refused.', code === 'rate_limited' ? { limit: refusal === 'rate_limited_day' ? 'day' : 'minute' } : {})),
      isError: true,
    };
  }

  const started = now();
  let outcome;
  try {
    const out = await TOOLS[name](rest, { begin, db, now, farmerApproved: grant === FARMER_APPROVE });
    outcome = {
      status: 'ok', payload: { result: out.result }, rows: out.rows,
      summary: { tool: name, ...(out.table ? { table: out.table } : {}), rows: out.rows, ...(out.more ? { more: true } : {}) },
    };
  } catch (err) {
    if (isAuthFailure(err)) return { authFailure: true };
    const writing = WRITE_TOOLS.includes(name);
    let code;
    let message;
    let extra = {};
    if (err instanceof ToolError) { code = err.code; message = err.message; extra = err.extra || {}; }
    else if ((code = callerErrorCode(err))) message = CALLER_MESSAGES[code];
    else if (err instanceof RestError && err.status >= 400 && err.status < 500) {
      code = 'validation';
      message = writing ? 'The database refused that write.' : 'The database refused that read.';
    } else {
      code = 'internal';
      message = writing ? 'The call failed. Try again.' : 'The read failed. Try again.';
    }
    outcome = { status: 'error', payload: errorPayload(code, message, extra), rows: 0, code, message, summary: { tool: name } };
  }

  // A call that cannot be closed is not returned (Cp=A: every answered call is captured).
  await db.rpc('connector_finish_call', {
    p_call_id: begin.call_id,
    p_status: outcome.status,
    p_result_summary: outcome.summary,
    p_row_count: outcome.rows,
    p_error_code: outcome.code ?? null,
    p_error_message: outcome.message ? outcome.message.slice(0, 1000) : null,
    p_latency_ms: Math.max(0, Math.round(now() - started)),
  });

  return { envelope: envelope(begin, outcome.payload), isError: outcome.status !== 'ok' };
}
