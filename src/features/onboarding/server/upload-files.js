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
import { planRuns, sourceLabel, CARD_ROWS } from './card-emitter.js';

/** Review N4: a real uuid (8-4-4-4-12 hex), not 36 dashes. */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ROWS_OBJECT = 'rows.json';
export const FILE_COLUMNS = 'id,operation_id,session_id,label,kind,byte_size,row_count,status,created_at,deleted_at,delete_after';
export const MAPPING_COLUMNS = 'id,operation_id,file_id,table_name,mapping,hash,status,left_out_rows,plan,created_at';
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
  // Review N3: the browser cuts column names to 120 characters; a longer one was not made by the app.
  if (body.header.some((h) => h.length > 120)) throw httpError(422, 'upload-unreadable');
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
  if (typeof fileId !== 'string' || !UUID_RE.test(fileId)) throw httpError(400, 'upload-invalid');
  const [row] = await ownerDb.select('onboarding_files', new URLSearchParams({
    select: FILE_COLUMNS, id: 'eq.' + fileId, operation_id: 'eq.' + session.operation_id, session_id: 'eq.' + session.id,
  }));
  if (!row || row.status === 'deleted') throw httpError(404, 'upload-not-found');
  return row;
}

export async function mappingOf(ownerDb, operationId, mappingId) {
  if (typeof mappingId !== 'string' || !UUID_RE.test(mappingId)) throw httpError(400, 'mapping-invalid');
  const [row] = await ownerDb.select('onboarding_file_mappings', new URLSearchParams({ select: MAPPING_COLUMNS, id: 'eq.' + mappingId, operation_id: 'eq.' + operationId }));
  if (!row) throw httpError(404, 'mapping-not-found');
  return row;
}

const REF_SELECT = { farms: 'id,name', animal_classes: 'id,name', forage_types: 'id,name', feed_types: 'id,name', groups: 'id,name', locations: 'id,name,archived' };

/** The names the row builder resolves and the target table's existing rows, read as the hosted login. */
export async function loadFarmContext(db, operationId, table, stamp) {
  const refs = {};
  // D3-M1 §15.2: locations too, so a batch's storage location name can be checked.
  const needed = new Set([...Object.values(REF_COLUMNS), 'groups', 'locations']);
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
export function resolveRefs(entry, farm) {
  const norm = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const out = { ...entry.values };
  for (const [col, name] of Object.entries(entry.refs)) {
    const hit = (farm.refs[REF_COLUMNS[col]] ?? []).find((r) => norm(r.name) === norm(name));
    if (hit) out[col] = hit.id;
  }
  if (Object.hasOwn(out, 'farm_id') === false && farm.defaultFarmId && entry.target_table === 'locations') out.farm_id = farm.defaultFarmId;
  return out;
}

/** Chunks row numbers into cards of at most 400. */
const chunk = (rows) => {
  const out = [];
  for (let i = 0; i < rows.length; i += CARD_ROWS) out.push(rows.slice(i, i + CARD_ROWS));
  return out;
};

/**
 * Review 4463 B1/B2: the card plan, frozen when the farmer confirms the mapping and stored on the
 * mapping row (067 plan jsonb). Each row card is a fixed list of file row numbers (the rows that can
 * go in at confirm, 400 a card); an animals file adds membership cards over the rows that name a
 * group. The file-wide counts (Design ruling C) are the confirm-time counts. Later builds never
 * repartition: an Approve that makes rows "already in GTHO" cannot move other rows between cards.
 */
export function freezePlan(rowSet, table) {
  const counts = rowSetCounts(rowSet);
  const addable = (r) => r.status === 'new' || r.status === 'removed';
  const pick = (status) => rowSet.filter((r) => r.status === status).map((r) => ({ row: r.row, reason: r.reason }));
  return {
    v: 1,
    row_cards: planRuns(rowSet).map((run) => run.map((r) => r.row)),
    // Ruling 3 (re-review): rows whose animal is already in the farm ("duplicate-of-existing") and
    // that name a group get a membership offer too, matched to that existing animal by tag.
    member_cards: table === 'animals' ? chunk(rowSet.filter((r) => (addable(r) || r.status === 'duplicate-of-existing') && r.group !== null && r.group !== '').map((r) => r.row)) : [],
    // Rows that were already in the farm at confirm: only these may be linked when their animals
    // card was skipped (a new row of a skipped card is not in the farm).
    existing_rows: rowSet.filter((r) => r.status === 'duplicate-of-existing').map((r) => r.row),
    // Design ruling (review 4463 re-review, point 1): every already-in-GTHO and left-out row is
    // shown on exactly one row card, the card whose file rows surround it.
    card_of: Object.fromEntries(rowSet.filter((r) => !addable(r)).map((r) => [r.row, ownerCard(planRuns(rowSet).map((run) => run[run.length - 1].row), r.row)])),
    totals: { to_add: counts.new, already: counts['duplicate-of-existing'], left_out: counts['needs-attention'], unticked: counts.removed, warnings: counts.warnings },
    already: pick('duplicate-of-existing'),
    left_out: pick('needs-attention'),
  };
}

/** The row card (1-based) that shows file row n: the first card whose last row is at or after n. */
function ownerCard(lastRows, n) {
  const i = lastRows.findIndex((last) => n <= last);
  return i === -1 ? Math.max(lastRows.length, 1) : i + 1;
}

/** The frozen plan of a confirmed mapping; a mapping without one is stale (confirm again). */
export function planOf(mapping) {
  const p = mapping?.plan;
  if (!p || p.v !== 1 || !Array.isArray(p.row_cards) || !Array.isArray(p.member_cards)) throw httpError(409, 'mapping-stale');
  return p;
}
/** "card N of M": at least one card, so a file with nothing to add still answers with an empty card. */
export const planTotal = (plan) => Math.max(plan.row_cards.length + plan.member_cards.length, 1);

const norm = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Builds card k of a confirmed mapping from its frozen plan: the bulk_insert preview (hosted login,
 * surface onboarding) plus the upload fields the app needs. The live row set is used only to resolve
 * values and to FLAG rows that became duplicates or need attention since confirm (they stay on their
 * card, listed, never moved). Memberships link the animals the farmer approved, found by tag number
 * in the farm now, to their groups (ruling 12: an animal that is not in GTHO was not approved).
 */
export async function buildCard({ db, now, rowSet, k, file, mapping, farm }) {
  const table = mapping.table_name;
  const plan = planOf(mapping);
  const rowCards = plan.row_cards.length;
  const total = planTotal(plan);
  if (!Number.isInteger(k) || k < 1 || k > total) throw httpError(400, 'card-invalid');
  const byRow = new Map(rowSet.map((r) => [r.row, r]));
  // Design ruling (point 1): each card shows its OWN counts, for its own rows only.
  const base = { file_id: file.id, mapping_id: mapping.id, hash: mapping.hash, card: k, total_cards: total, table };
  const reasons = (rows) => rows.map((r) => ({ row: r.row, reason: r.reason }));
  let previewTable = table;
  let sendRows;
  let includeRows;
  let extra;
  let source;
  if (k <= rowCards || !plan.member_cards.length) {
    const runRows = plan.row_cards[k - 1] ?? [];
    const run = runRows.map((n) => byRow.get(n)).filter(Boolean);
    const include = run.filter((r) => r.status === 'new');
    // A frozen plan from before this ruling has no card_of: every listed row then rides on card 1.
    const owner = (n) => plan.card_of?.[n] ?? 1;
    const mine = (list) => list.filter((x) => owner(x.row) === k || (k === 1 && rowCards === 0));
    const already = [...mine(plan.already), ...reasons(run.filter((r) => r.status === 'duplicate-of-existing'))];
    const leftOut = [...mine(plan.left_out), ...reasons(run.filter((r) => r.status === 'needs-attention'))];
    const untickedRows = run.filter((r) => r.status === 'removed').map((r) => ({ row: r.row }));
    sendRows = include.map((r) => resolveRefs(r, farm));
    includeRows = include.map((r) => r.row);
    source = sourceLabel(file.label, runRows.length ? { first: runRows[0], last: runRows[runRows.length - 1] } : {});
    extra = {
      kind: 'rows', run_rows: runRows,
      unticked: untickedRows,
      already, left_out: leftOut,
      warnings: include.flatMap((r) => r.warnings.map((w) => ({ row: r.row, warning: w }))),
      counts: { to_add: include.length, already: already.length, left_out: leftOut.length + untickedRows.length, warnings: include.reduce((a, r) => a + r.warnings.length, 0) },
    };
  } else {
    previewTable = 'animal_group_memberships';
    const runRows = plan.member_cards[k - rowCards - 1];
    const [animals, memberships] = await Promise.all([
      db.select('animals', new URLSearchParams({ select: 'id,tag_num', operation_id: 'eq.' + farm.operationId, limit: '10000' })),
      db.select('animal_group_memberships', new URLSearchParams({ select: 'animal_id,group_id', operation_id: 'eq.' + farm.operationId, limit: '10000' })),
    ]);
    const byTag = new Map();
    const dupTags = new Set();
    for (const a of animals.filter((x) => x.tag_num)) {
      const key = norm(a.tag_num);
      if (byTag.has(key)) dupTags.add(key);
      else byTag.set(key, a.id);
    }
    const existingAtConfirm = new Set(plan.existing_rows ?? []);
    const approvedAnimal = (n) => existingAtConfirm.has(n) || byRow.get(n)?.status === 'duplicate-of-existing';
    const groups = new Map((farm.refs.groups ?? []).map((g) => [norm(g.name), g.id]));
    const linked = new Set(memberships.map((m) => m.animal_id + '/' + m.group_id));
    const leftOut = [];
    const already = [];
    const links = [];
    sendRows = [];
    includeRows = [];
    let defaulted = false;
    for (const n of runRows) {
      const r = byRow.get(n);
      if (!r) continue;
      if (r.status === 'removed') { leftOut.push({ row: n, reason: 'left out by you' }); continue; }
      if (!r.values.tag_num) { leftOut.push({ row: n, reason: "no tag number, can't link the group" }); continue; }
      const tagKey = norm(r.values.tag_num);
      const animalId = byTag.get(tagKey);
      if (!animalId) { leftOut.push({ row: n, reason: 'its animals card was not approved' }); continue; }
      if (!approvedAnimal(n)) { leftOut.push({ row: n, reason: 'its animals card was not approved' }); continue; }
      if (dupTags.has(tagKey)) { leftOut.push({ row: n, reason: 'tag not unique' }); continue; }
      const groupId = groups.get(norm(r.group));
      if (!groupId) { leftOut.push({ row: n, reason: 'group not found: ' + r.group }); continue; }
      if (linked.has(animalId + '/' + groupId)) { already.push({ row: n, reason: 'already in GTHO' }); continue; }
      if (!r.date_joined) defaulted = true;
      sendRows.push({ animal_id: animalId, group_id: groupId, date_joined: r.date_joined ?? farmToday(now(), farm.timezone) });
      includeRows.push(n);
      links.push({ row: n, tag: String(r.values.tag_num), group: String(r.group) });
    }
    source = sourceLabel(file.label, runRows.length ? { first: runRows[0], last: runRows[runRows.length - 1] } : {});
    extra = { kind: 'memberships', run_rows: runRows, unticked: [], already, left_out: leftOut, warnings: [], defaulted_date_joined: defaulted, links,
      counts: { to_add: includeRows.length, already: already.length, left_out: leftOut.length, warnings: 0 } };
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
