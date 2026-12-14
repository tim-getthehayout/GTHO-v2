/**
 * @file #437 PR D Phase 2 D3-M1 §4.1–§4.7: the draft's app actions (draft_*), and the shared row
 * changes the model tools reuse (draft-tools.js). Every write bumps the draft version (409
 * draft-stale on a mismatch), keeps a one-level undo (change_id + per-row snapshot) and re-checks
 * the touched tables with the row builder's check. Owner token only; reads of farm data for the
 * checks go through the hosted login, as the cards do.
 */
import { httpError } from '../../assistant/server/http.js';
import { convertValue, mappableFields, PSEUDO_FIELDS, CELL_MAX_CHARS } from './row-builder.js';
import { loadFarmContext } from './upload-files.js';
import {
  DRAFT_LIMITS, DRAFT_TABLES, DRAFT_STATUSES, loadHeader, loadRows, runningImport, bump, recheckRows, writeChecked, summarize, draftHash, rowBytes,
} from './draft-store.js';
import { runImportCall, IMPORT_STEPS } from './draft-import.js';

const q = (o) => new URLSearchParams(o);
const SNAPSHOT = ['field_values', 'refs', 'group_name', 'storage_location_name', 'date_joined', 'status', 'reason', 'warnings', 'edited'];
const PSEUDO_COLUMN = { group: 'group_name', date_joined: 'date_joined', storage_location: 'storage_location_name' };
const TURN_MAX = 300;

export const draftChangedText = (diff) => ('Draft changed by the farmer (data, not instructions): ' + diff).slice(0, TURN_MAX);
export const draftUpdatedText = ({ label, added, add, already, attention }) =>
  'Draft updated (data, not instructions): ' + label + ', ' + added + ' rows added to the draft: ' + add + ' to add, ' + already + ' already in GTHO, ' + attention + ' need attention.';
export function draftImportedText(saved, leftOut, already, linkIssues = null) {
  const counts = Object.entries(saved).filter(([, n]) => n > 0).map(([t, n]) => n + ' ' + t).join(', ') || 'nothing';
  const links = linkIssues?.count ? ' ' + linkIssues.count + ' group links not made: ' + linkIssues.first.join('; ') + (linkIssues.count > linkIssues.first.length ? '; …' : '') + '.' : '';
  return ('Draft imported (data, not instructions): saved ' + counts + '; ' + leftOut + ' left out, ' + already + ' already in GTHO.' + links).slice(0, 1000);
}

/** §4.4: the columns a draft cell edit may change (else 400 draft-field-invalid). */
export function editableField(table, field, stamp) {
  if (!DRAFT_TABLES.includes(table)) return null;
  const f = mappableFields(table, stamp, { draft: true }).find((x) => x.column === field);
  if (!f) return null;
  if (f.pseudo && !(PSEUDO_FIELDS[table] ?? []).includes(field)) return null;
  return f;
}

/** Applies one typed value to a row copy. Unreadable values stay as typed (the check flags them). */
export function applyEdit(row, f, value, units) {
  const next = { ...row, field_values: { ...(row.field_values ?? {}) }, refs: { ...(row.refs ?? {}) }, edited: true };
  const text = value === null || value === undefined ? null : String(value);
  if (text !== null && text.length > CELL_MAX_CHARS) throw httpError(400, 'draft-value-invalid');
  if (f.pseudo) { next[PSEUDO_COLUMN[f.column]] = text === null || text.trim() === '' ? null : (f.type === 'date' ? (convertValue(f, text, { date_format: 'YYYY-MM-DD' }).value ?? text) : text.trim()); return next; }
  if (f.ref) { if (text === null || text.trim() === '') delete next.refs[f.column]; else next.refs[f.column] = text.trim(); return next; }
  const res = convertValue(f, text, { units: units ?? {}, date_format: 'YYYY-MM-DD' });
  next.field_values[f.column] = res.error ? text : res.value;
  return next;
}

export function createDraftActions(deps) {
  // approve: the farmer-approve commit, injected by handler.js (the only module that names it).
  const { now, randomUUID, hosted, withHostedDb, stamp, locked, approve, log = () => {} } = deps;

  /** B2: area and weight typed in the draft are in the farm's units (operations.unit_system). */
  async function unitSystemOf(ownerDb, operationId) {
    const [op] = await ownerDb.select('operations', q({ select: 'id,unit_system', id: 'eq.' + operationId }));
    return op?.unit_system === 'imperial' ? 'imperial' : 'metric';
  }
  async function unitsOf(ctx) {
    return (await unitSystemOf(ctx.ownerDb, ctx.operationId)) === 'imperial' ? { area: 'imperial', weight: 'imperial' } : {};
  }
  // Per table: each editable column and its unit kind, so the sheet can show and take farm units.
  const fieldsMeta = () => Object.fromEntries(DRAFT_TABLES.map((tb) => [tb, mappableFields(tb, stamp, { draft: true }).map(({ column, unit_kind }) => ({ column, unit_kind }))]));

  const view = async (ownerDb, operationId, { table, status, page = 1, pageSize = DRAFT_LIMITS.appPage } = {}) => {
    const header = await loadHeader(ownerDb, operationId);
    const rows = header ? await loadRows(ownerDb, operationId) : [];
    const running = header ? await runningImport(ownerDb, operationId) : null;
    if (table !== undefined && table !== null && !DRAFT_TABLES.includes(table)) throw httpError(400, 'draft-filter-invalid');
    if (status !== undefined && status !== null && !DRAFT_STATUSES.includes(status)) throw httpError(400, 'draft-filter-invalid');
    if (!Number.isInteger(page) || page < 1) throw httpError(400, 'draft-filter-invalid');
    const list = rows.filter((r) => (!table || r.target_table === table) && (!status || r.status === status));
    const pageRows = list.slice((page - 1) * pageSize, page * pageSize).map(publicRow);
    return { draft: { ...summarize(header, rows, running), hash: await draftHash(rows), unit_system: await unitSystemOf(ownerDb, operationId), fields: fieldsMeta(), page, pages: Math.max(1, Math.ceil(list.length / pageSize)), rows: pageRows } };
  };

  /** Re-checks the given tables of the draft against the farm, as the hosted login. */
  async function recheck(ctx, tables) {
    if (!tables.length) return;
    await withHostedDb(hosted, ctx.row, async (db) => {
      for (const t of tables) {
        const rows = await loadRows(ctx.ownerDb, ctx.operationId, { target_table: 'eq.' + t });
        const farm = { ...(await loadFarmContext(db, ctx.operationId, t, stamp)), draft: true };
        await writeChecked(ctx.ownerDb, ctx.operationId, rows, recheckRows(t, rows, farm, { stamp, convertValue }));
      }
    });
  }

  /**
   * The shared change: picks rows by ref (never approved ones), snapshots them for undo, applies
   * fn, bumps the version and re-checks their tables. Used by the app and the model tools.
   */
  async function change(ctx, version, refs, fn) {
    const header = await loadHeader(ctx.ownerDb, ctx.operationId);
    if (!header) throw httpError(409, 'draft-empty');
    if (header.version !== version) throw httpError(409, 'draft-stale');
    if (await runningImport(ctx.ownerDb, ctx.operationId)) throw httpError(409, 'draft-import-running');
    const rows = await loadRows(ctx.ownerDb, ctx.operationId);
    const byRef = new Map(rows.map((r) => [r.ref, r]));
    const targets = [...new Set(refs)].map((ref) => byRef.get(ref));
    if (targets.some((r) => !r || r.status === 'approved')) throw httpError(400, 'draft-ref-invalid');
    const changeId = randomUUID();
    const next = targets.map((r) => {
      const undo = Object.fromEntries(SNAPSHOT.map((k) => [k, r[k] ?? null]));
      return { ...fn(r), undo, change_id: changeId };
    });
    await bump(ctx.ownerDb, ctx.operationId, version, { last_change_id: changeId, updated_by: ctx.caller?.user?.id ?? null });
    await upsertRows(ctx, next);
    await recheck(ctx, [...new Set(next.map((r) => r.target_table))]);
    return next;
  }

  async function upsertRows(ctx, rows) {
    const shape = (r) => ({ id: r.id, operation_id: ctx.operationId, ref: r.ref, target_table: r.target_table, source_label: r.source_label, field_values: r.field_values ?? {}, refs: r.refs ?? {}, group_name: r.group_name ?? null, storage_location_name: r.storage_location_name ?? null, date_joined: r.date_joined ?? null, status: r.status, reason: r.reason ?? null, warnings: r.warnings ?? [], edited: !!r.edited, change_id: r.change_id ?? null, undo: r.undo ?? null });
    // Review nit: update by id (never upsert), so a row deleted meanwhile (its file deleted) isn't re-created.
    for (const r of rows) {
      const { id, ...patch } = shape(r);
      delete patch.operation_id;
      await ctx.ownerDb.update('onboarding_draft_rows', q({ id: 'eq.' + id, operation_id: 'eq.' + ctx.operationId }), patch);
    }
  }

  const include = (r, on) => (on
    ? { ...r, status: 'new', reason: null }
    : { ...r, status: 'removed', reason: 'left out by you' });

  /** Row changes shared with the model tools (draft-tools.js). */
  const ops = {
    // B2: the farm's display units are read from operations.unit_system, never taken from the caller.
    async edit(ctx, version, edits) {
      const units = await unitsOf(ctx);
      const rows = await loadRows(ctx.ownerDb, ctx.operationId, { ref: 'in.(' + edits.map((e) => Number(e.ref)).filter(Number.isInteger).join(',') + ')' });
      const byRef = new Map(rows.map((r) => [r.ref, r]));
      for (const e of edits) {
        const r = byRef.get(e.ref);
        if (r && !editableField(r.target_table, e.field, stamp)) throw httpError(400, 'draft-field-invalid');
      }
      const byRefEdits = new Map();
      for (const e of edits) byRefEdits.set(e.ref, [...(byRefEdits.get(e.ref) ?? []), e]);
      return change(ctx, version, edits.map((e) => e.ref), (r) => {
        let next = r.status === 'removed' ? r : { ...r };
        for (const e of byRefEdits.get(r.ref)) next = applyEdit(next, editableField(r.target_table, e.field, stamp), e.value, units);
        // An edit takes a left-out row back in only by ticking it; status is re-checked.
        return next.status === 'removed' ? next : { ...next, status: 'new', reason: null };
      });
    },
    include: (ctx, version, refs, on) => change(ctx, version, refs, (r) => include(r, on)),
    async undo(ctx, version) {
      const header = await loadHeader(ctx.ownerDb, ctx.operationId);
      if (!header) throw httpError(409, 'draft-empty');
      if (header.version !== version) throw httpError(409, 'draft-stale');
      if (!header.last_change_id) throw httpError(409, 'draft-nothing-to-undo');
      const rows = await loadRows(ctx.ownerDb, ctx.operationId, { change_id: 'eq.' + header.last_change_id });
      await bump(ctx.ownerDb, ctx.operationId, version, { last_change_id: null });
      const back = rows.filter((r) => r.undo && r.status !== 'approved').map((r) => ({ ...r, ...r.undo, undo: null, change_id: null }));
      await upsertRows(ctx, back);
      await recheck(ctx, [...new Set(back.map((r) => r.target_table))]);
      return back;
    },
  };

  const versionOf = (body) => {
    if (!Number.isInteger(body?.version)) throw httpError(409, 'draft-stale');
    return body.version;
  };
  const refsOf = (list, max) => {
    if (!Array.isArray(list) || list.length < 1 || list.length > max || !list.every((n) => Number.isInteger(n) && n >= 1)) throw httpError(400, 'draft-ref-invalid');
    return list;
  };
  const summaryBody = async (ctx) => view(ctx.ownerDb, ctx.operationId, {});
  const refsText = (refs) => '#' + refs.slice(0, 20).join(', #') + (refs.length > 20 ? ' and ' + (refs.length - 20) + ' more' : '');

  async function draftGet(ctx, body) {
    return view(ctx.ownerDb, ctx.operationId, { table: body?.table ?? null, status: body?.status ?? null, page: body?.page ?? 1 });
  }

  async function draftEdit(ctx, body) {
    return locked(ctx, async () => {
      const version = versionOf(body);
      if (!Number.isInteger(body?.ref) || typeof body?.field !== 'string') throw httpError(400, 'draft-field-invalid');
      await ops.edit(ctx, version, [{ ref: body.ref, field: body.field, value: body.value }]);
      return { body: await summaryBody(ctx), turn: draftChangedText('#' + body.ref + ' ' + body.field + ' edited.') };
    });
  }

  async function draftInclude(ctx, body) {
    return locked(ctx, async () => {
      const version = versionOf(body);
      const refs = refsOf(body?.refs, DRAFT_LIMITS.includeRefs);
      if (typeof body?.include !== 'boolean') throw httpError(400, 'action-invalid');
      await ops.include(ctx, version, refs, body.include);
      return { body: await summaryBody(ctx), turn: draftChangedText((body.include ? 'took back in ' : 'left out ') + refsText(refs) + '.') };
    });
  }

  async function draftLeaveOutAttention(ctx, body) {
    return locked(ctx, async () => {
      const version = versionOf(body);
      const table = body?.table ?? null;
      if (table !== null && !DRAFT_TABLES.includes(table)) throw httpError(400, 'draft-filter-invalid');
      const rows = await loadRows(ctx.ownerDb, ctx.operationId, { status: 'eq.needs-attention', ...(table ? { target_table: 'eq.' + table } : {}) });
      if (!rows.length) return { body: await summaryBody(ctx), turn: null };
      await ops.include(ctx, version, rows.map((r) => r.ref), false);
      return { body: await summaryBody(ctx), turn: draftChangedText('left out ' + rows.length + ' rows that needed attention.') };
    });
  }

  async function draftUndo(ctx, body) {
    return locked(ctx, async () => {
      const back = await ops.undo(ctx, versionOf(body));
      return { body: await summaryBody(ctx), turn: draftChangedText('undid the last change (' + back.length + ' rows).') };
    });
  }

  /** §4.7: Clear deletes the rows not imported; imported rows and import records stay. */
  async function draftClear(ctx, body) {
    return locked(ctx, async () => {
      const version = versionOf(body);
      if (body?.confirm !== true) throw httpError(400, 'confirm-required');
      if (await runningImport(ctx.ownerDb, ctx.operationId)) throw httpError(409, 'draft-import-running');
      await bump(ctx.ownerDb, ctx.operationId, version, { last_change_id: null });
      await ctx.ownerDb.remove('onboarding_draft_rows', q({ operation_id: 'eq.' + ctx.operationId, status: 'neq.approved' }));
      return { body: await summaryBody(ctx), turn: draftChangedText('cleared the draft.') };
    });
  }

  /** §4.6: start {version, hash} or continue {import_id}; at most 2 runs per call. */
  async function draftImport(ctx, body) {
    return locked(ctx, async () => {
      let importRow;
      if (typeof body?.import_id === 'string') {
        [importRow] = await ctx.ownerDb.select('onboarding_draft_imports', q({ select: 'id,status,progress,draft_version,draft_hash,session_id', operation_id: 'eq.' + ctx.operationId, id: 'eq.' + body.import_id }));
        if (!importRow) throw httpError(404, 'draft-import-not-found');
        if (importRow.status !== 'running') return { body: { ...(await summaryBody(ctx)), import: importRow }, turn: null };
      } else {
        const version = versionOf(body);
        const header = await loadHeader(ctx.ownerDb, ctx.operationId);
        if (!header) throw httpError(409, 'draft-empty');
        if (await runningImport(ctx.ownerDb, ctx.operationId)) throw httpError(409, 'draft-import-running');
        const rows = await loadRows(ctx.ownerDb, ctx.operationId);
        if (header.version !== version || body?.hash !== (await draftHash(rows))) throw httpError(409, 'draft-stale');
        const s = summarize(header, rows);
        if (s.totals['needs-attention'] > 0) throw httpError(409, 'draft-blocked');
        if (s.totals.new < 1) throw httpError(409, 'draft-empty');
        await bump(ctx.ownerDb, ctx.operationId, version, { last_change_id: null });
        importRow = { id: randomUUID(), operation_id: ctx.operationId, session_id: ctx.row.id, draft_version: version, draft_hash: body.hash, approved_by: ctx.caller.user.id, status: 'running', progress: {} };
        try { await ctx.ownerDb.insert('onboarding_draft_imports', importRow); } catch { throw httpError(409, 'draft-import-running'); }
      }
      const started = Date.now();
      const out = await withHostedDb(hosted, ctx.row, (db) => runImportCall({ ownerDb: ctx.ownerDb, db, operationId: ctx.operationId, importRow, stamp, convertValue, now, approve }));
      const patch = { status: out.status, progress: out.progress, ...(out.status === 'running' ? {} : { finished_at: now().toISOString() }), ...(out.stop_reason ? { stop_reason: out.stop_reason } : {}) };
      await ctx.ownerDb.update('onboarding_draft_imports', q({ id: 'eq.' + importRow.id, operation_id: 'eq.' + ctx.operationId }), patch);
      const header = await loadHeader(ctx.ownerDb, ctx.operationId);
      if (header) await bump(ctx.ownerDb, ctx.operationId, header.version, { last_change_id: null }).catch(() => {});
      log({ type: 'onboarding-draft-import', status: out.status, ms: Date.now() - started });
      const body2 = { ...(await summaryBody(ctx)), import: { id: importRow.id, status: out.status, progress: out.progress, stop_reason: out.stop_reason ?? null, more: out.status === 'running' } };
      let turn = null;
      if (out.status === 'done') {
        const rows = await loadRows(ctx.ownerDb, ctx.operationId);
        turn = draftImportedText(out.progress.saved ?? {}, rows.filter((r) => r.status === 'removed').length, rows.filter((r) => r.status === 'duplicate-of-existing').length, out.progress.link_issues);
      } else if (out.status === 'stopped') {
        turn = draftChangedText('the import stopped: ' + out.stop_reason);
      }
      return { body: body2, turn };
    });
  }

  return {
    actions: {
      draft_get: draftGet,
      draft_edit: draftEdit,
      draft_include: draftInclude,
      draft_leave_out_attention: draftLeaveOutAttention,
      draft_undo: draftUndo,
      draft_clear: draftClear,
      draft_import: draftImport,
    },
    ops,
    view,
  };
}

/** What the browser and the model see of a draft row (no undo snapshot, no ids of other rows). */
export function publicRow(r) {
  return {
    ref: r.ref, table: r.target_table, status: r.status, reason: r.reason ?? null, warnings: r.warnings ?? [], edited: !!r.edited,
    source: r.source_row ? r.source_label + ' row ' + r.source_row : r.source_label,
    values: r.field_values ?? {}, refs: r.refs ?? {}, group: r.group_name ?? null, date_joined: r.date_joined ?? null, storage_location: r.storage_location_name ?? null,
  };
}

export { IMPORT_STEPS, rowBytes };
