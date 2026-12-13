/**
 * @file #437 PR D Phase 2 D3a — stored files, rows.json, mapping hashes, the farm context the row
 * builder needs, and building one row card (brief §4.3, §4.5, §4.7; Design §14 rulings 1, 3, 10,
 * 12, 14). Shared by the app actions (upload-actions.js) and the model tools (upload-tools.js).
 * Logs and errors never carry file names, cell text or bytes (U13): only ids, sizes, counts, codes.
 */
import { httpError } from '../../assistant/server/http.js';
import { runToolCall } from '../../connector/server/tools.js';
import { canonicalJson } from '../../connector/server/writes.js';
import { previewEvent } from './model-loop.js';
import { UPLOAD_SANITY_CAPS } from './config.js';
import { EXISTING_COLUMNS } from './dedupe.js';
import { UPLOAD_TABLES, REF_COLUMNS, buildRowSet, rowSetCounts } from './row-builder.js';
import { planRuns, cardOf, sourceLabel, CARD_ROWS } from './card-emitter.js';

export const ROWS_OBJECT = 'rows.json';
export const FILE_COLUMNS = 'id,operation_id,session_id,label,kind,byte_size,row_count,status,created_at,deleted_at,delete_after';
export const MAPPING_COLUMNS = 'id,operation_id,file_id,table_name,mapping,hash,status,left_out_rows,created_at';
/** Retention (§4.7, Q-E6 A): 30 days after the session ends. */
export const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The object folder of a file: <operation_id>/<session_id>/<file_id>. */
export const fileFolder = (row) => row.operation_id + '/' + row.session_id + '/' + row.id;
export const rowsPath = (row) => fileFolder(row) + '/' + ROWS_OBJECT;

/** A file as the browser and the model see it (no path, no URL). */
export function publicFile(row, extra = {}) {
  return { file_id: row.id, label: row.label, kind: row.kind, status: row.status, row_count: row.row_count ?? null, created_at: row.created_at ?? null, ...extra };
}

/** Trims the farmer's file name to a 1–120 character label with no control characters. */
export function cleanLabel(value) {
  const s = [...String(value ?? '')].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').trim();
  return s.slice(0, 120);
}

/**
 * Checks a stored rows.json (§4.2) and returns {sheet, header, rows}. Refuses (httpError) when it
 * is too large, not the v1 shape, or over the row or column caps. Cells longer than 500 characters
 * are kept: the row builder leaves those rows out with a reason (ruling 14, no silent truncation).
 */
export function parseRowsJson(text, { maxRows }) {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > UPLOAD_SANITY_CAPS.rowsJsonBytes) throw httpError(413, 'upload-too-large');
  let body;
  try { body = JSON.parse(text); } catch { throw httpError(422, 'upload-unreadable'); }
  const okHeader = Array.isArray(body?.header) && body.header.length >= 1 && body.header.every((h) => typeof h === 'string');
  if (!body || body.v !== 1 || !okHeader || !Array.isArray(body.rows)) throw httpError(422, 'upload-unreadable');
  if (body.header.length > UPLOAD_SANITY_CAPS.columns) throw httpError(413, 'upload-too-many-columns');
  if (body.rows.length > Math.min(maxRows, UPLOAD_SANITY_CAPS.maxSpreadsheetRows)) throw httpError(413, 'upload-too-many-rows');
  if (!body.rows.length) throw httpError(422, 'upload-no-rows');
  const width = body.header.length;
  for (const r of body.rows) {
    if (!Array.isArray(r) || r.length > width || !r.every((c) => typeof c === 'string')) throw httpError(422, 'upload-unreadable');
  }
  if (new Set(body.header).size !== width) throw httpError(422, 'upload-unreadable');
  return { sheet: typeof body.sheet === 'string' ? body.sheet.slice(0, 120) : null, header: body.header, rows: body.rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')) };
}

/** Reads and checks a file's rows.json as the owner. */
export async function readRows(storage, row, { maxRows }) {
  const text = await storage.download(rowsPath(row), UPLOAD_SANITY_CAPS.rowsJsonBytes);
  return parseRowsJson(text, { maxRows });
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
/** The mapping hash (U2): SHA-256 of the file id, table and the canonical mapping. */
export async function mappingHash(fileId, table, mapping) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson({ file_id: fileId, table, mapping }))));
}

/** One file of this session (owner db), or 404 upload-not-found. */
export async function fileOf(ownerDb, session, fileId) {
  if (typeof fileId !== 'string' || !/^[0-9a-f-]{36}$/i.test(fileId)) throw httpError(400, 'upload-invalid');
  const [row] = await ownerDb.select('onboarding_files', new URLSearchParams({
    select: FILE_COLUMNS, id: 'eq.' + fileId, operation_id: 'eq.' + session.operation_id, session_id: 'eq.' + session.id,
  }));
  if (!row || row.status === 'deleted') throw httpError(404, 'upload-not-found');
  return row;
}

export async function mappingOf(ownerDb, operationId, mappingId) {
  if (typeof mappingId !== 'string' || !/^[0-9a-f-]{36}$/i.test(mappingId)) throw httpError(400, 'mapping-invalid');
  const [row] = await ownerDb.select('onboarding_file_mappings', new URLSearchParams({ select: MAPPING_COLUMNS, id: 'eq.' + mappingId, operation_id: 'eq.' + operationId }));
  if (!row) throw httpError(404, 'mapping-not-found');
  return row;
}

const REF_SELECT = { farms: 'id,name', animal_classes: 'id,name', forage_types: 'id,name', feed_types: 'id,name', groups: 'id,name' };

/** The names the row builder resolves and the target table's existing rows, read as the hosted login. */
export async function loadFarmContext(db, operationId, table, stamp) {
  const refs = {};
  const needed = new Set([...Object.values(REF_COLUMNS), 'groups']);
  for (const t of needed) {
    refs[t] = await db.select(t, new URLSearchParams({ select: REF_SELECT[t], operation_id: 'eq.' + operationId, limit: '5000' }));
  }
  const existing = await db.select(table, new URLSearchParams({ select: EXISTING_COLUMNS[table], operation_id: 'eq.' + operationId, limit: '10000' }));
  const [op] = await db.select('operations', new URLSearchParams({ select: 'id,timezone', id: 'eq.' + operationId }));
  return { stamp, operationId, refs, existing, defaultFarmId: refs.farms.length === 1 ? refs.farms[0].id : null, timezone: op?.timezone ?? null };
}

/** The farm-local date (YYYY-MM-DD) for a defaulted date_joined (§4.3 point 6). */
export function farmToday(nowMs, timezone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

/** The ids of each reference by name, so a run of rows can be sent to bulk_insert. */
function resolveRefs(entry, farm) {
  const norm = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const out = { ...entry.values };
  for (const [col, name] of Object.entries(entry.refs)) {
    const hit = (farm.refs[REF_COLUMNS[col]] ?? []).find((r) => norm(r.name) === norm(name));
    if (hit) out[col] = hit.id;
  }
  if (Object.hasOwn(out, 'farm_id') === false && farm.defaultFarmId && entry.target_table === 'locations') out.farm_id = farm.defaultFarmId;
  return out;
}

/** The membership runs of an animals file (§4.3 point 6): new rows that name a group, 400 a card. */
export function membershipRuns(rowSet) {
  const withGroup = rowSet.filter((r) => r.status === 'new' && r.group !== null && r.group !== '');
  const runs = [];
  for (let i = 0; i < withGroup.length; i += CARD_ROWS) runs.push(withGroup.slice(i, i + CARD_ROWS));
  return runs;
}

/** The plan of a confirmed mapping: row runs then (animals) membership runs; totals for every card. */
export function cardPlan(rowSet, table) {
  const rows = planRuns(rowSet);
  const members = table === 'animals' ? membershipRuns(rowSet) : [];
  return { rowCards: rows.length, memberCards: members.length, total: rows.length + members.length, members };
}

/**
 * Builds card k of a confirmed mapping: the bulk_insert preview (hosted login, surface onboarding)
 * plus the upload fields the app needs. Every card shows the file-wide counts (Design ruling C).
 * approvedCards: the card numbers already approved (memberships come only from those, ruling 12).
 */
export async function buildCard({ db, now, rowSet, k, file, mapping, farm, approvedCards = [] }) {
  const table = mapping.table_name;
  const plan = cardPlan(rowSet, table);
  if (!Number.isInteger(k) || k < 1 || k > plan.total) throw httpError(400, 'card-invalid');
  const counts = rowSetCounts(rowSet);
  const totals = {
    to_add: counts.new, already: counts['duplicate-of-existing'], left_out: counts['needs-attention'], unticked: counts.removed, warnings: counts.warnings,
  };
  const base = { file_id: file.id, mapping_id: mapping.id, hash: mapping.hash, card: k, total_cards: plan.total, table, totals };
  let previewTable = table;
  let sendRows;
  let includeRows;
  let extra;
  let source;
  if (k <= plan.rowCards) {
    const c = cardOf(rowSet, k, { label: file.label });
    sendRows = c.include.map((r) => resolveRefs(r, farm));
    includeRows = c.include.map((r) => r.row);
    source = c.source_document;
    extra = {
      kind: 'rows', run_rows: c.run_rows,
      unticked: c.unticked.map((r) => ({ row: r.row })),
      already: c.already.map((r) => ({ row: r.row, reason: r.reason })),
      left_out: c.left_out.map((r) => ({ row: r.row, reason: r.reason })),
      warnings: c.include.flatMap((r) => r.warnings.map((w) => ({ row: r.row, warning: w }))),
    };
  } else {
    // Memberships: link each new animal of an approved card to its group, by tag number.
    previewTable = 'animal_group_memberships';
    const run = plan.members[k - plan.rowCards - 1];
    const approvedRows = new Set();
    for (const a of approvedCards) {
      if (Number.isInteger(a) && a >= 1 && a <= plan.rowCards) for (const n of cardOf(rowSet, a, { label: file.label }).include.map((r) => r.row)) approvedRows.add(n);
    }
    const tags = run.filter((r) => approvedRows.has(r.row) && r.values.tag_num).map((r) => String(r.values.tag_num));
    const animals = tags.length ? await db.select('animals', new URLSearchParams({ select: 'id,tag_num', operation_id: 'eq.' + farm.operationId, limit: '10000' })) : [];
    const byTag = new Map(animals.map((a) => [String(a.tag_num ?? '').trim().toLowerCase(), a.id]));
    const groups = new Map((farm.refs.groups ?? []).map((g) => [g.name.trim().replace(/\s+/g, ' ').toLowerCase(), g.id]));
    const leftOut = [];
    sendRows = [];
    includeRows = [];
    for (const r of run) {
      const animalId = byTag.get(String(r.values.tag_num ?? '').trim().toLowerCase());
      const groupId = groups.get(String(r.group).trim().replace(/\s+/g, ' ').toLowerCase());
      if (!approvedRows.has(r.row)) { leftOut.push({ row: r.row, reason: 'its animals card was not approved' }); continue; }
      if (!animalId) { leftOut.push({ row: r.row, reason: "no tag number, can't link the group" }); continue; }
      if (!groupId) { leftOut.push({ row: r.row, reason: 'group not found: ' + r.group }); continue; }
      sendRows.push({ animal_id: animalId, group_id: groupId, date_joined: r.date_joined ?? farmToday(now(), farm.timezone) });
      includeRows.push(r.row);
    }
    source = sourceLabel(file.label, run.length ? { first: run[0].row, last: run[run.length - 1].row } : {});
    extra = { kind: 'memberships', run_rows: run.map((r) => r.row), unticked: [], already: [], left_out: leftOut, warnings: [], defaulted_date_joined: run.some((r) => !r.date_joined) };
  }
  if (!sendRows.length) return { ...base, ...extra, preview: null, include_rows: [], source_document: source, empty: true };
  const out = await runToolCall({ name: 'bulk_insert', args: { table: previewTable, source_document: source, rows: sendRows }, db, now, surface: 'onboarding' });
  if (out.authFailure) throw httpError(502, 'hosted-login-failed');
  if (out.isError) {
    return { ...base, ...extra, preview: null, include_rows: includeRows, source_document: source, error: out.envelope?.error?.code ?? 'preview-failed' };
  }
  return { ...base, ...extra, preview: previewEvent('bulk_insert', out.envelope), include_rows: includeRows, source_document: source };
}

/** Builds the row set of a mapping row against the file and farm. */
export function rowSetOf({ rows, file, mapping, farm }) {
  return buildRowSet({ file: { label: file.label, header: rows.header, rows: rows.rows }, mapping: { ...mapping.mapping, table: mapping.table_name }, farm, leftOut: mapping.left_out_rows ?? [] });
}

/** Stamps delete_after (session end + 30 days) on the session's files that lack it (ruling 9). */
export async function stampDeleteAfter(db, session, endedAtMs) {
  const at = new Date(endedAtMs + RETENTION_DAYS * DAY_MS).toISOString();
  return db.update('onboarding_files', new URLSearchParams({ session_id: 'eq.' + session.id, operation_id: 'eq.' + session.operation_id, delete_after: 'is.null', status: 'neq.deleted' }), { delete_after: at });
}

export { UPLOAD_TABLES };
