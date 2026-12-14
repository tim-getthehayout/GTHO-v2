/**
 * @file #437 PR D Phase 2 D3-M1: the guided-setup draft table (068), server side. One draft per
 * farm (owner only, through the owner's own token). Rows keep values as mapped and references by
 * name; the checks are the row builder's (checkEntries), never a copy. Spec: D3-M1 §4, §15.
 */
import { httpError } from '../../assistant/server/http.js';
import { checkEntries, mappableFields } from './row-builder.js';

export const DRAFT_LIMITS = Object.freeze({ maxRows: 5000, maxBytes: 8 * 1024 * 1024, appPage: 50, modelPage: 25, cellChars: 200, includeRefs: 400, modelChanges: 25, modelRefs: 100 });
export const DRAFT_TABLES = Object.freeze(['locations', 'groups', 'feed_types', 'animals', 'batches']);
export const DRAFT_STATUSES = Object.freeze(['new', 'duplicate-of-existing', 'needs-attention', 'removed', 'approved']);
export const ROW_SELECT = 'id,ref,file_id,mapping_id,session_id,target_table,source_row,source_page,source_label,field_values,refs,group_name,storage_location_name,date_joined,status,reason,warnings,edited,change_id,undo,import_id,saved_id';

const enc = new TextEncoder();
const q = (o) => new URLSearchParams(o);

/** Sorted-key JSON so the draft hash does not depend on key order. */
export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** §4.2: H = sha256 of the non-approved rows ordered by ref (storage_location_name included, §15). */
export function draftHash(rows) {
  const list = rows.filter((r) => r.status !== 'approved').sort((a, b) => a.ref - b.ref)
    .map((r) => [r.ref, r.target_table, r.status, r.field_values ?? {}, r.refs ?? {}, r.group_name ?? null, r.storage_location_name ?? null, r.date_joined ?? null]);
  return sha256Hex(canonicalJson(list));
}

/** Stored bytes the 8 MiB cap counts: field_values + refs. */
export const rowBytes = (r) => enc.encode(JSON.stringify(r.field_values ?? {})).length + enc.encode(JSON.stringify(r.refs ?? {})).length;

export function summarize(header, rows, running = null) {
  const counts = {};
  for (const t of DRAFT_TABLES) counts[t] = Object.fromEntries(DRAFT_STATUSES.map((s) => [s, 0]));
  const totals = Object.fromEntries(DRAFT_STATUSES.map((s) => [s, 0]));
  for (const r of rows) { counts[r.target_table][r.status] += 1; totals[r.status] += 1; }
  const dateDefaulted = rows.filter((r) => r.status === 'new' && r.target_table === 'animals' && r.group_name && !r.date_joined).length;
  const placed = rows.filter((r) => r.status === 'new' && r.target_table === 'batches' && r.storage_location_name).length;
  return {
    version: header?.version ?? 0,
    rows: rows.length,
    counts,
    totals,
    date_defaulted: dateDefaulted,
    placed,
    can_import: totals.new > 0 && totals['needs-attention'] === 0 && !running,
    can_undo: !!header?.last_change_id,
    import: running ? { id: running.id, status: running.status, progress: running.progress ?? {} } : null,
  };
}

/** Pure entry view of a draft row (what checkEntries reads). */
export function entryOf(r) {
  return { target_table: r.target_table, row: r.ref, values: { ...(r.field_values ?? {}) }, refs: { ...(r.refs ?? {}) }, group: r.group_name ?? null, date_joined: r.date_joined ?? null, storage_location: r.storage_location_name ?? null, status: r.status, reason: r.reason, warnings: [] };
}

/**
 * §4.3: problems of values typed in the sheet that the check can't read (kept as typed). A numeric
 * or date column holding a string is re-read with the row builder's convertValue.
 */
export function typedProblems(table, r, stamp, convertValue) {
  const fields = new Map(mappableFields(table, stamp, { draft: true }).map((f) => [f.column, f]));
  const out = [];
  for (const [col, v] of Object.entries(r.field_values ?? {})) {
    const f = fields.get(col);
    if (!f || f.type === 'text' || typeof v !== 'string') continue;
    const res = convertValue(f, v, {});
    if (res.error) out.push(res.error + ' (column ' + col + ')');
  }
  return out;
}

/**
 * §4.3 re-check of the non-approved rows of one table, ordered by ref (first by ref wins, later
 * repeats get "repeats #<ref>"). removed rows are checked but keep removed. Returns the rows with
 * their new status, reason and warnings (not written).
 */
export function recheckRows(table, rows, farm, { stamp, convertValue }) {
  const live = rows.filter((r) => r.target_table === table && r.status !== 'approved').sort((a, b) => a.ref - b.ref);
  const items = live.map((r) => ({ entry: entryOf(r), problems: typedProblems(table, r, stamp, convertValue) }));
  const removed = new Set(live.filter((r) => r.status === 'removed').map((r) => r.ref));
  const checked = checkEntries({ table, items, farm, removed, repeatLabel: (first) => 'repeats #' + first });
  return live.map((r, i) => {
    const e = checked[i];
    const keepRemoved = r.status === 'removed';
    return { ...r, status: keepRemoved ? 'removed' : e.status, reason: keepRemoved ? (r.reason ?? 'left out by you') : e.reason, warnings: e.warnings };
  });
}

/** Rows of the farm's draft (filters as PostgREST params). */
export async function loadRows(ownerDb, operationId, extra = {}) {
  return ownerDb.select('onboarding_draft_rows', q({ select: ROW_SELECT, operation_id: 'eq.' + operationId, order: 'ref.asc', ...extra }));
}

export async function loadHeader(ownerDb, operationId, create = false) {
  const [h] = await ownerDb.select('onboarding_drafts', q({ select: 'operation_id,version,next_ref,last_change_id', operation_id: 'eq.' + operationId }));
  if (h || !create) return h ?? null;
  try { await ownerDb.insert('onboarding_drafts', { operation_id: operationId }); } catch { /* a concurrent create */ }
  return loadHeader(ownerDb, operationId, false);
}

export async function runningImport(ownerDb, operationId) {
  const [r] = await ownerDb.select('onboarding_draft_imports', q({ select: 'id,status,progress,draft_version,draft_hash,session_id', operation_id: 'eq.' + operationId, status: 'eq.running' }));
  return r ?? null;
}

/** §4.2: every write bumps the version; a stale version is 409 draft-stale. */
export async function bump(ownerDb, operationId, expected, patch = {}) {
  if (!Number.isInteger(expected)) throw httpError(409, 'draft-stale');
  const done = await ownerDb.update('onboarding_drafts', q({ operation_id: 'eq.' + operationId, version: 'eq.' + expected }), { version: expected + 1, ...patch });
  if (!done?.length) throw httpError(409, 'draft-stale');
  return done[0];
}

/** Writes rows whose check result changed. */
export async function writeChecked(ownerDb, operationId, before, after) {
  const was = new Map(before.map((r) => [r.id, r]));
  for (const r of after) {
    const o = was.get(r.id);
    if (o && o.status === r.status && o.reason === r.reason && JSON.stringify(o.warnings ?? []) === JSON.stringify(r.warnings ?? [])) continue;
    await ownerDb.update('onboarding_draft_rows', q({ id: 'eq.' + r.id, operation_id: 'eq.' + operationId }), { status: r.status, reason: r.reason, warnings: r.warnings ?? [] });
  }
}

/**
 * §4.1 fill: a confirmed mapping's rows join the draft. Re-mapping the same file and table first
 * deletes that file's non-approved rows of that table. Statuses come from the row builder's check
 * (D3a left-outs carry over as removed). Caps first: 5,000 rows / 8 MiB, else 409 draft-full.
 */
export async function fillDraft({ ownerDb, operationId, session, file, mapping, rowSet, farm, stamp, convertValue, randomUUID }) {
  const header = await loadHeader(ownerDb, operationId, true);
  if (await runningImport(ownerDb, operationId)) throw httpError(409, 'draft-import-running');
  const existing = await loadRows(ownerDb, operationId);
  const replaced = existing.filter((r) => r.file_id === file.id && r.target_table === mapping.table_name && r.status !== 'approved');
  const keep = existing.filter((r) => !replaced.includes(r));
  const fresh = rowSet.map((e, i) => ({
    id: randomUUID(), operation_id: operationId, ref: header.next_ref + i, session_id: session.id, file_id: file.id, mapping_id: mapping.id,
    target_table: mapping.table_name, source_row: e.row, source_label: file.label, field_values: e.values, refs: e.refs,
    group_name: e.group ?? null, storage_location_name: e.storage_location ?? null, date_joined: e.date_joined ?? null,
    status: e.status, reason: e.reason, warnings: e.warnings ?? [],
  }));
  const bytes = [...keep, ...fresh].reduce((t, r) => t + rowBytes(r), 0);
  if (keep.length + fresh.length > DRAFT_LIMITS.maxRows || bytes > DRAFT_LIMITS.maxBytes) throw httpError(409, 'draft-full');
  await bump(ownerDb, operationId, header.version, { next_ref: header.next_ref + fresh.length, last_change_id: null });
  if (replaced.length) await deleteRowsByIds(ownerDb, operationId, replaced.map((r) => r.id));
  for (let i = 0; i < fresh.length; i += 500) await ownerDb.insert('onboarding_draft_rows', fresh.slice(i, i + 500));
  // Draft rows of this table re-check together, so file repeats across files are caught (§4.3).
  const all = [...keep, ...fresh];
  const rechecked = recheckRows(mapping.table_name, all, farm, { stamp, convertValue });
  await writeChecked(ownerDb, operationId, all, rechecked);
  const counts = { add: 0, already: 0, attention: 0 };
  for (const r of rechecked.filter((x) => fresh.some((f) => f.id === x.id))) {
    if (r.status === 'new') counts.add += 1; else if (r.status === 'duplicate-of-existing') counts.already += 1; else if (r.status === 'needs-attention') counts.attention += 1;
  }
  return { added: fresh.length, counts, bytes };
}

async function deleteRowsByIds(ownerDb, operationId, ids) {
  for (let i = 0; i < ids.length; i += 100) await ownerDb.remove('onboarding_draft_rows', q({ operation_id: 'eq.' + operationId, id: 'in.(' + ids.slice(i, i + 100).join(',') + ')' }));
}

// ---- Q-M1 seam (pending with Tim; built to default A: a file's draft rows go with the file). ----
// The file-delete hook. The sweep's seam is draftRowsSweep in scripts/sweep-onboarding-files.mjs.
// If Tim picks B (rows outlive their file), only those two functions change.

/** Q-M1 A: the farmer deletes a file; its draft rows that aren't imported leave the draft. */
export async function deleteFileDraftRows(db, operationId, fileId) {
  await db.remove('onboarding_draft_rows', q({ operation_id: 'eq.' + operationId, file_id: 'eq.' + fileId, status: 'neq.approved' }));
}
