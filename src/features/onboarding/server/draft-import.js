/**
 * @file #437 PR D Phase 2 D3-M1 §4.6 and §15.5: the draft import runner. Order: locations, groups,
 * feed_types, animals, animal_group_memberships, batches, then the placements
 * batch_location_balances and batch_moves. Runs of at most 400 rows; each run is re-checked, sent
 * to bulk_insert (surface onboarding) as the hosted login, then committed with
 * the farmer-approve commit (injected by handler.js, the one module allowed to name it) and the
 * key draft:<import_id>:<table>:<run index>. At most 2 runs per call; the browser continues with {import_id}. A run whose rows changed stops the import before it
 * writes anything.
 */
import { runToolCall } from '../../connector/server/tools.js';
import { loadFarmContext, resolveRefs, farmToday } from './upload-files.js';
import { sourceLabel } from './card-emitter.js';
import { locationProblem } from './row-builder.js';
import { loadRows, recheckRows, writeChecked, entryOf } from './draft-store.js';

export const IMPORT_STEPS = Object.freeze(['locations', 'groups', 'feed_types', 'animals', 'animal_group_memberships', 'batches', 'batch_location_balances', 'batch_moves']);
export const RUN_ROWS = 400;
export const RUNS_PER_CALL = 2;
const q = (o) => new URLSearchParams(o);
const norm = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** "<file label> rows <a>–<b>" when the run is one file, else "draft #<a>–#<b>". */
export function runSource(rows) {
  const files = new Set(rows.map((r) => r.file_id ?? null));
  const rowNos = rows.map((r) => r.source_row).filter(Number.isInteger);
  if (files.size === 1 && !files.has(null) && rowNos.length === rows.length) {
    return sourceLabel(rows[0].source_label, { first: Math.min(...rowNos), last: Math.max(...rowNos) });
  }
  return 'draft #' + rows[0].ref + '–#' + rows[rows.length - 1].ref;
}

class Stop extends Error {}

/**
 * One call of the runner. deps: {ownerDb, db (hosted login), operationId, importRow, stamp,
 * convertValue, now}. Returns {status: 'running'|'done'|'stopped', progress, stop_reason}.
 */
export async function runImportCall({ ownerDb, db, operationId, importRow, stamp, convertValue, now, approve }) {
  if (typeof approve !== 'function') throw new Error('draft import needs the farmer-approve commit');
  const progress = { runs: {}, saved: {}, ...(importRow.progress ?? {}) };
  progress.runs = { ...progress.runs };
  progress.saved = { ...progress.saved };
  const nowMs = () => now().getTime();
  let runsLeft = RUNS_PER_CALL;
  try {
    for (const step of IMPORT_STEPS) {
      while (runsLeft > 0) {
        const run = await nextRun({ step, ownerDb, db, operationId, importRow, stamp, convertValue, nowMs, progress });
        if (!run) break;
        progress.current = { table: step, total: run.total, done: progress.saved[step] ?? 0 };
        const idx = progress.runs[step] ?? 0;
        const ids = await commitRun({ db, table: step, rows: run.send, source: run.source, key: 'draft:' + importRow.id + ':' + step + ':' + idx, nowMs, approve });
        progress.runs[step] = idx + 1;
        progress.saved[step] = (progress.saved[step] ?? 0) + ids.length;
        // Progress is stored right after the commit, before the rows are marked, so a run index is
        // never reused for other rows (RUNBOOK §9, the crash case).
        await ownerDb.update('onboarding_draft_imports', q({ id: 'eq.' + importRow.id, operation_id: 'eq.' + operationId }), { progress });
        if (run.draftRows) await markApproved(ownerDb, operationId, importRow.id, run.draftRows, ids);
        runsLeft -= 1;
      }
      if (runsLeft === 0) {
        // Is anything left? A cheap re-plan without writing.
        const more = await remainingFrom(step, { ownerDb, db, operationId, importRow, stamp, convertValue, nowMs, progress });
        if (more) return { status: 'running', progress };
      }
    }
    delete progress.current;
    return { status: 'done', progress };
  } catch (err) {
    if (err instanceof Stop) return { status: 'stopped', progress, stop_reason: err.message.slice(0, 500) };
    throw err;
  }
}

async function remainingFrom(step, deps) {
  for (const s of IMPORT_STEPS.slice(IMPORT_STEPS.indexOf(step))) {
    if (await nextRun({ ...deps, step: s, dry: true })) return true;
  }
  return false;
}

async function commitRun({ db, table, rows, source, key, nowMs, approve }) {
  const out = await runToolCall({ name: 'bulk_insert', args: { intent: 'Import the farmer\'s approved draft rows', table, source_document: source, rows }, db, now: nowMs, surface: 'onboarding' });
  if (out.authFailure) throw new Stop('the hosted login failed');
  if (out.isError) throw new Stop(out.envelope?.error?.message ?? 'the preview was refused');
  const previewId = out.envelope?.result?.preview_id;
  const done = await approve({ previewId, idempotencyKey: key, db, now: nowMs });
  if (done.authFailure) throw new Stop('the hosted login failed');
  if (done.isError) throw new Stop(done.envelope?.error?.message ?? 'the save was refused');
  return (done.envelope?.result?.rows ?? []).map((r) => r.id);
}

async function markApproved(ownerDb, operationId, importId, draftRows, ids) {
  // One upsert per run (ids in input order, the approve commit keeps it).
  const rows = draftRows.map((r, i) => ({ id: r.id, operation_id: operationId, ref: r.ref, target_table: r.target_table, source_label: r.source_label, status: 'approved', import_id: importId, saved_id: ids[i] ?? null, change_id: null, undo: null }));
  await ownerDb.upsert('onboarding_draft_rows', rows, 'id');
}

/** The next run of a step, or null when the step is done. Throws Stop when a re-check changed it. */
async function nextRun({ step, ownerDb, db, operationId, importRow, stamp, convertValue, nowMs, dry = false, progress = null }) {
  if (['locations', 'groups', 'feed_types', 'animals', 'batches'].includes(step)) {
    const all = await loadRows(ownerDb, operationId, { target_table: 'eq.' + step });
    const pending = all.filter((r) => r.status === 'new');
    if (!pending.length) return null;
    if (dry) return true;
    const runRows = pending.slice(0, RUN_ROWS);
    const farm = { ...(await loadFarmContext(db, operationId, step, stamp)), draft: true };
    const checked = recheckRows(step, all, farm, { stamp, convertValue });
    const changed = checked.filter((r) => runRows.some((x) => x.id === r.id) && r.status !== 'new');
    if (changed.length) {
      await writeChecked(ownerDb, operationId, all, checked);
      throw new Stop(changed.length + ' ' + step + ' rows changed since the draft was checked (first: #' + changed[0].ref + ', ' + (changed[0].reason ?? changed[0].status) + ')');
    }
    return { total: pending.length, draftRows: runRows, send: runRows.map((r) => resolveRefs(entryOf(r), farm)), source: runSource(runRows) };
  }
  if (step === 'animal_group_memberships') return linkRun({ ownerDb, db, operationId, importRow, nowMs, dry, progress });
  return placementRun({ step, ownerDb, db, operationId, importRow, nowMs, dry });
}

/** D3a membership logic on draft rows: animals of this import (or already in GTHO) with a group. */
async function linkRun({ ownerDb, db, operationId, importRow, nowMs, dry, progress }) {
  const rows = (await loadRows(ownerDb, operationId, { target_table: 'eq.animals', group_name: 'not.is.null' }))
    .filter((r) => (r.status === 'approved' && r.import_id === importRow.id) || r.status === 'duplicate-of-existing');
  if (!rows.length) return null;
  const [animals, memberships, groups, ops] = await Promise.all([
    db.select('animals', q({ select: 'id,tag_num', operation_id: 'eq.' + operationId, limit: '10000' })),
    db.select('animal_group_memberships', q({ select: 'animal_id,group_id', operation_id: 'eq.' + operationId, limit: '10000' })),
    db.select('groups', q({ select: 'id,name,archived', operation_id: 'eq.' + operationId, limit: '5000' })),
    db.select('operations', q({ select: 'id,timezone', id: 'eq.' + operationId })),
  ]);
  const byTag = new Map();
  const dupTags = new Set();
  for (const a of animals.filter((x) => x.tag_num)) { const k = norm(a.tag_num); if (byTag.has(k)) dupTags.add(k); else byTag.set(k, a.id); }
  const byId = new Map(animals.map((a) => [a.id, a]));
  const groupOf = new Map(groups.map((g) => [norm(g.name), g.id]));
  const linked = new Set(memberships.map((m) => m.animal_id + '/' + m.group_id));
  const today = farmToday(nowMs(), ops[0]?.timezone);
  const send = [];
  // Review nit: links that can't be made are reported (progress.link_issues, the done turn), not dropped.
  const issues = [];
  for (const r of rows) {
    const tagKey = norm(r.field_values?.tag_num);
    const animalId = r.saved_id && byId.has(r.saved_id) ? r.saved_id : (tagKey && !dupTags.has(tagKey) ? byTag.get(tagKey) : null);
    const groupId = groupOf.get(norm(r.group_name));
    if (!animalId) issues.push('#' + r.ref + ' ' + (!tagKey ? 'no tag number' : dupTags.has(tagKey) ? 'tag not unique' : 'animal not found'));
    else if (!groupId) issues.push('#' + r.ref + ' group not found: ' + r.group_name);
    if (!animalId || !groupId || linked.has(animalId + '/' + groupId)) continue;
    linked.add(animalId + '/' + groupId);
    send.push({ animal_id: animalId, group_id: groupId, date_joined: r.date_joined ?? today, _ref: r.ref });
  }
  if (progress) progress.link_issues = { count: issues.length, first: issues.slice(0, 10) };
  if (!send.length) return null;
  if (dry) return true;
  const run = send.slice(0, RUN_ROWS);
  return { total: send.length, draftRows: null, send: run.map(({ _ref, ...x }) => x), source: 'draft #' + run[0]._ref + '–#' + run[run.length - 1]._ref };
}

/**
 * §15.5 placements: each batch of this import with something left goes, whole, to its one storage
 * location: a balance, then a first move from nowhere dated purchase_date (else the farm's today).
 * Duplicate-of-existing batches are not placed. Resume skips a placement this import already made
 * (same place and amount); any other stock or move already on the batch stops the import with a
 * reason (review nit: never skipped silently).
 */
async function placementRun({ step, ownerDb, db, operationId, importRow, nowMs, dry }) {
  const rows = (await loadRows(ownerDb, operationId, { target_table: 'eq.batches', status: 'eq.approved', import_id: 'eq.' + importRow.id }))
    .filter((r) => r.saved_id && r.storage_location_name && Number(r.field_values?.remaining ?? r.field_values?.quantity ?? 0) > 0);
  if (!rows.length) return null;
  const [locations, existing, ops] = await Promise.all([
    db.select('locations', q({ select: 'id,name,archived', operation_id: 'eq.' + operationId, limit: '5000' })),
    db.select(step, q({ select: step === 'batch_moves' ? 'batch_id,from_location_id,to_location_id,quantity' : 'batch_id,location_id,quantity', operation_id: 'eq.' + operationId, batch_id: 'in.(' + rows.map((r) => r.saved_id).join(',') + ')' })),
    db.select('operations', q({ select: 'id,timezone', id: 'eq.' + operationId })),
  ]);
  const placeOf = (r) => locations.find((l) => l.archived !== true && norm(l.name) === norm(r.storage_location_name));
  const qtyOf = (r) => Number(r.field_values?.remaining ?? r.field_values?.quantity);
  const ours = (r, e) => (step === 'batch_moves'
    ? e.from_location_id == null && e.to_location_id === placeOf(r)?.id
    : e.location_id === placeOf(r)?.id) && Math.abs(Number(e.quantity) - qtyOf(r)) <= 1e-9;
  const todo = [];
  for (const r of rows) {
    const there = existing.filter((e) => e.batch_id === r.saved_id);
    if (!there.length) { todo.push(r); continue; }
    if (there.length === 1 && ours(r, there[0])) continue;
    if (!dry) throw new Stop('#' + r.ref + ' already has ' + (step === 'batch_moves' ? 'a move' : 'stock at a place') + ' in GTHO; not placed');
    return true;
  }
  if (!todo.length) return null;
  if (dry) return true;
  const run = todo.slice(0, RUN_ROWS);
  const send = [];
  for (const r of run) {
    const problem = locationProblem({ ...entryOf(r) }, locations);
    if (problem) throw new Stop('#' + r.ref + ' ' + problem);
    const loc = locations.find((l) => l.archived !== true && norm(l.name) === norm(r.storage_location_name));
    const qty = Number(r.field_values?.remaining ?? r.field_values?.quantity);
    send.push(step === 'batch_moves'
      ? { batch_id: r.saved_id, from_location_id: null, to_location_id: loc.id, quantity: qty, moved_at: r.field_values?.purchase_date ?? farmToday(nowMs(), ops[0]?.timezone) }
      : { batch_id: r.saved_id, location_id: loc.id, quantity: qty });
  }
  return { total: todo.length, draftRows: null, send, source: runSource(run) };
}
