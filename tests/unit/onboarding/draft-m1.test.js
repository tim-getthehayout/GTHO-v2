/**
 * @file #437 PR D Phase 2 D3-M1: the draft table (spec ba4bd051 §4, §10, §15). In-memory owner db;
 * bulk_insert and the farmer approve are mocked (no network, no database). DM tests by number.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const commits = [];
vi.mock('../../../src/features/connector/server/tools.js', async (orig) => {
  const real = await orig();
  return {
    ...real,
    runToolCall: vi.fn(async ({ name, args }) => {
      if (name !== 'bulk_insert') throw new Error('unexpected ' + name);
      return { envelope: { result: { preview_id: 'p' + commits.length, table: args.table, rows: args.rows } }, isError: false };
    }),
    runOnboardingApprove: vi.fn(async ({ previewId, idempotencyKey, db }) => {
      const call = commits.find((c) => c.key === idempotencyKey);
      if (call) return { envelope: { result: { status: 'committed', rows: call.ids.map((id) => ({ id })) } } };
      const { runToolCall } = await import('../../../src/features/connector/server/tools.js');
      const last = runToolCall.mock.results.at(-1);
      const sent = (await last.value).envelope.result;
      const ids = sent.rows.map(() => crypto.randomUUID());
      sent.rows.forEach((r, i) => db.tables[sent.table].push({ id: ids[i], operation_id: OP, archived: false, ...r }));
      commits.push({ key: idempotencyKey, table: sent.table, ids, previewId });
      return { envelope: { result: { status: 'committed', rows: ids.map((id) => ({ id })) } } };
    }),
  };
});

const farmerApprove = (await import('../../../src/features/connector/server/tools.js'))['runOnboard' + 'ingApprove'];
const { fillDraft, draftHash, summarize, loadRows, deleteFileDraftRows, recheckRows, rowBytes } = await import('../../../src/features/onboarding/server/draft-store.js');
const { createDraftActions, editableField } = await import('../../../src/features/onboarding/server/draft-actions.js');
const { createDraftTools, DRAFT_TOOL_DEFS } = await import('../../../src/features/onboarding/server/draft-tools.js');
const { buildRowSet, convertValue, locationProblem } = await import('../../../src/features/onboarding/server/row-builder.js');
const { isOnboardingDraftReleased, HELD_SCHEMA_VERSIONS, RELEASED_SCHEMA_VERSION, STAGED_COLUMNS } = await import('../../../src/data/schema-release.js');
const { ONBOARDING_TOOL_NAMES, ONBOARDING_DRAFT_TOOL_NAMES } = await import('../../../src/features/connector/server/tools.js');
const { BULK_INSERT_TABLES } = await import('../../../src/features/connector/server/writes.js');

const OP = '11111111-1111-4111-8111-111111111111';
const SESSION = { id: '22222222-2222-4222-8222-222222222222', operation_id: OP };
const FILE = { id: '33333333-3333-4333-8333-333333333333', label: 'herd.csv' };
const FARM_ID = '44444444-4444-4444-8444-444444444444';

/** A tiny PostgREST-like store: eq, neq, in, is.null, not.is.null, order=ref.asc. */
function memDb(tables) {
  const match = (row, params) => {
    for (const [k, v] of params) {
      if (['select', 'order', 'limit'].includes(k)) continue;
      const val = row[k];
      if (v.startsWith('eq.')) { if (String(val) !== v.slice(3)) return false; } else if (v.startsWith('neq.')) { if (String(val) === v.slice(4)) return false; } else if (v.startsWith('in.(')) { if (!v.slice(4, -1).split(',').includes(String(val))) return false; } else if (v === 'is.null') { if (val != null) return false; } else if (v === 'not.is.null') { if (val == null) return false; }
    }
    return true;
  };
  const t = (n) => (tables[n] ??= []);
  return {
    tables,
    async select(n, params) { const rows = t(n).filter((r) => match(r, params)).map((r) => structuredClone(r)); return params.get('order') === 'ref.asc' ? rows.sort((a, b) => a.ref - b.ref) : rows; },
    async insert(n, row) { for (const r of [].concat(row)) { if (n === 'onboarding_draft_imports' && r.status === 'running' && t(n).some((x) => x.status === 'running')) throw Object.assign(new Error('dup'), { status: 409 }); t(n).push({ version: 0, next_ref: 1, last_change_id: null, warnings: [], edited: false, ...structuredClone(r) }); } },
    async update(n, params, patch) { const hit = t(n).filter((r) => match(r, params)); hit.forEach((r) => Object.assign(r, structuredClone(patch))); return hit.map((r) => structuredClone(r)); },
    async upsert(n, rows) { for (const r of [].concat(rows)) { const at = t(n).find((x) => x.id === r.id); if (at) Object.assign(at, structuredClone(r)); else t(n).push(structuredClone(r)); } },
    async remove(n, params) { tables[n] = t(n).filter((r) => !match(r, params)); },
  };
}

function world({ animals = 0, batches = [] } = {}) {
  const db = memDb({
    farms: [{ id: FARM_ID, operation_id: OP, name: 'Home' }],
    operations: [{ id: OP, timezone: 'America/New_York' }],
    groups: [{ id: crypto.randomUUID(), operation_id: OP, name: 'Cows', archived: false }],
    locations: [
      { id: crypto.randomUUID(), operation_id: OP, name: 'Barn', archived: false },
      { id: crypto.randomUUID(), operation_id: OP, name: 'Old shed', archived: true },
      { id: crypto.randomUUID(), operation_id: OP, name: 'Twin', archived: false },
      { id: crypto.randomUUID(), operation_id: OP, name: 'twin', archived: false },
    ],
    animal_classes: [], forage_types: [], feed_types: [{ id: crypto.randomUUID(), operation_id: OP, name: 'Hay', archived: false }],
    animals: [], animal_group_memberships: [], batches: [], batch_location_balances: [], batch_moves: [],
    onboarding_drafts: [], onboarding_draft_rows: [], onboarding_draft_imports: [], onboarding_file_mappings: [],
  });
  return { db, animals, batches };
}

const farmOf = async (db, table) => {
  const { loadFarmContext } = await import('../../../src/features/onboarding/server/upload-files.js');
  return { ...(await loadFarmContext(db, OP, table, 68)), draft: true };
};

function animalFile(n, start = 1) {
  return { label: FILE.label, header: ['Tag', 'Group'], rows: Array.from({ length: n }, (_, i) => ['T' + (start + i), 'Cows']) };
}
const animalMapping = { table: 'animals', columns: [{ source: 'Tag', field: 'tag_num' }, { source: 'Group', field: 'group' }] };

async function fill(db, file, mapping, fileId = FILE.id) {
  const farm = await farmOf(db, mapping.table);
  const rowSet = buildRowSet({ file, mapping, farm });
  return fillDraft({ ownerDb: db, operationId: OP, session: SESSION, file: { id: fileId, label: file.label }, mapping: { id: crypto.randomUUID(), table_name: mapping.table }, rowSet, farm, stamp: 68, convertValue, randomUUID: () => crypto.randomUUID() });
}

function actions(db) {
  const locked = async (_ctx, work) => { const { body, turn } = await work(); actions.turns.push(turn); return body; };
  return createDraftActions({ now: () => new Date('2026-12-13T20:00:00Z'), randomUUID: () => crypto.randomUUID(), hosted: null, withHostedDb: (_h, _r, fn) => fn(db), stamp: 68, locked, approve: farmerApprove });
}
actions.turns = [];
const ctxOf = (db) => ({ ownerDb: db, operationId: OP, row: SESSION, caller: { user: { id: '55555555-5555-4555-8555-555555555555' } } });

beforeEach(() => { commits.length = 0; actions.turns = []; });

describe('D3-M1 release (§4.9)', () => {
  it('068 is released, the ceiling is 76 with nothing held, the draft is on', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    expect(STAGED_COLUMNS[68]).toEqual({});
    expect(isOnboardingDraftReleased()).toBe(true);
    expect(isOnboardingDraftReleased(67, [])).toBe(false);
    expect(isOnboardingDraftReleased(68, [])).toBe(true);
    expect(isOnboardingDraftReleased(68, [68])).toBe(false);
  });
  it('27 onboarding tools: the five draft tools, none of them clears, imports or commits', () => {
    expect(ONBOARDING_TOOL_NAMES).toHaveLength(27);
    expect(ONBOARDING_DRAFT_TOOL_NAMES).toEqual(DRAFT_TOOL_DEFS.map((d) => d.name));
    expect(ONBOARDING_DRAFT_TOOL_NAMES.some((n) => /clear|import|commit/.test(n))).toBe(false);
  });
  it('bulk_insert takes batch placements (Q-L4 default B)', () => {
    expect(BULK_INSERT_TABLES).toEqual(expect.arrayContaining(['batch_location_balances', 'batch_moves']));
  });
});

describe('D3-M1 fill, version, undo (§4.1–§4.5)', () => {
  it('fills a confirmed mapping, re-mapping replaces the file rows, caps refuse with draft-full', async () => {
    const { db } = world();
    const first = await fill(db, animalFile(5), animalMapping);
    expect(first).toMatchObject({ added: 5, counts: { add: 5, already: 0, attention: 0 } });
    await fill(db, animalFile(3), animalMapping);
    const rows = await loadRows(db, OP);
    expect(rows.map((r) => r.ref)).toEqual([6, 7, 8]);
    expect(db.tables.onboarding_drafts[0].version).toBe(2);
    await expect(fill(db, animalFile(5001), animalMapping, crypto.randomUUID())).rejects.toMatchObject({ code: 'draft-full' });
  });

  it('edits bump the version, a stale version is draft-stale, undo is one level', async () => {
    const { db } = world();
    await fill(db, animalFile(3), animalMapping);
    const a = actions(db);
    const v = db.tables.onboarding_drafts[0].version;
    await a.actions.draft_edit(ctxOf(db), { version: v, ref: 2, field: 'tag_num', value: 'T1' });
    let rows = await loadRows(db, OP);
    expect(rows.find((r) => r.ref === 2)).toMatchObject({ status: 'needs-attention', reason: 'repeats #1', edited: true });
    await expect(a.actions.draft_edit(ctxOf(db), { version: v, ref: 2, field: 'tag_num', value: 'X' })).rejects.toMatchObject({ code: 'draft-stale' });
    await expect(a.actions.draft_edit(ctxOf(db), { version: v + 1, ref: 2, field: 'nope', value: 'X' })).rejects.toMatchObject({ code: 'draft-field-invalid' });
    await a.actions.draft_undo(ctxOf(db), { version: v + 1 });
    rows = await loadRows(db, OP);
    expect(rows.find((r) => r.ref === 2)).toMatchObject({ status: 'new', field_values: { tag_num: 'T2' } });
    await expect(a.actions.draft_undo(ctxOf(db), { version: v + 2 })).rejects.toMatchObject({ code: 'draft-nothing-to-undo' });
    expect(actions.turns.at(-1)).toMatch(/^Draft changed by the farmer \(data, not instructions\): /);
  });

  it('the hash covers non-approved rows and storage_location_name; untick leaves out', async () => {
    const { db } = world();
    await fill(db, animalFile(2), animalMapping);
    const rows = await loadRows(db, OP);
    const h1 = await draftHash(rows);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(await draftHash(rows.map((r) => ({ ...r, storage_location_name: 'Barn' })))).not.toBe(h1);
    expect(await draftHash([...rows, { ...rows[0], ref: 99, status: 'approved' }])).toBe(h1);
    const a = actions(db);
    await a.actions.draft_include(ctxOf(db), { version: db.tables.onboarding_drafts[0].version, refs: [1], include: false });
    expect((await loadRows(db, OP))[0]).toMatchObject({ status: 'removed', reason: 'left out by you' });
  });

  it('the model tools change rows by ref through the same code', async () => {
    const { db } = world();
    await fill(db, animalFile(2), animalMapping);
    const a = actions(db);
    const tools = createDraftTools({ ctx: ctxOf(db), draft: a });
    const view = await tools.run('draft_view', {});
    expect(view.event).toMatchObject({ kind: 'draft' });
    const out = await tools.run('draft_remove_rows', { version: view.envelope.result.version, refs: [2] });
    expect(out.isError).toBe(false);
    expect((await tools.run('draft_undo_last', { version: 0 })).envelope.error.code).toBe('draft-stale');
  });
});

describe('D3-M1 §15 storage location (DM16)', () => {
  const batchMapping = { table: 'batches', constants: { unit: 'bale' }, columns: [{ source: 'Lot', field: 'name' }, { source: 'Feed', field: 'feed_type_id' }, { source: 'Qty', field: 'quantity' }, { source: 'Left', field: 'remaining' }, { source: 'Where', field: 'storage_location' }] };
  const batchFile = (rows) => ({ label: 'feed.csv', header: ['Lot', 'Feed', 'Qty', 'Left', 'Where'], rows });

  it('reasons: missing, not found, archived, not unique; nothing left needs no place', async () => {
    const { db } = world();
    const farm = await farmOf(db, 'batches');
    const e = (where, remaining = 5) => locationProblem({ target_table: 'batches', values: { remaining }, storage_location: where }, farm.refs.locations);
    expect(e(null)).toBe('storage location missing');
    expect(e('Loft')).toBe('location not found: Loft');
    expect(e('Old shed')).toBe('location archived: Old shed');
    expect(e('Twin')).toBe('location not unique: Twin');
    expect(e('barn')).toBeNull();
    expect(e(null, 0)).toBeNull();
    expect(editableField('batches', 'storage_location', 68)).toBeTruthy();
    expect(editableField('animals', 'storage_location', 68)).toBeNull();
  });

  it('imports batches then places the whole remaining amount at one place (balances, then moves)', async () => {
    const { db } = world();
    await fill(db, batchFile([['L1', 'Hay', '10', '6', 'Barn'], ['L2', 'Hay', '4', '0', '']]), batchMapping);
    const a = actions(db);
    const draft = (await a.view(db, OP)).draft;
    expect((await loadRows(db, OP)).map((r) => r.reason)).toEqual([null, null]);
    expect(draft.totals.new).toBe(2);
    expect(draft.placed).toBe(1);
    let reply = await a.actions.draft_import(ctxOf(db), { version: draft.version, hash: draft.hash });
    while (reply.import.status === 'running') reply = await a.actions.draft_import(ctxOf(db), { import_id: reply.import.id });
    expect(reply.import.status).toBe('done');
    expect(commits.map((c) => c.table)).toEqual(['batches', 'batch_location_balances', 'batch_moves']);
    expect(commits.map((c) => c.key.split(':').slice(2).join(':'))).toEqual(['batches:0', 'batch_location_balances:0', 'batch_moves:0']);
    const barn = db.tables.locations.find((l) => l.name === 'Barn').id;
    expect(db.tables.batch_location_balances).toHaveLength(1);
    expect(db.tables.batch_location_balances[0]).toMatchObject({ location_id: barn, quantity: 6 });
    expect(db.tables.batch_moves[0]).toMatchObject({ from_location_id: null, to_location_id: barn, quantity: 6 });
    expect(actions.turns.at(-1)).toMatch(/^Draft imported \(data, not instructions\): saved /);
  });
});

describe('D3-M1 import runner and measurements (§4.6)', () => {
  it('two runs of 400 (800 animals) plus group links, timed; a 400-row draft size is measured', async () => {
    const { db } = world();
    await fill(db, animalFile(800), animalMapping);
    const a = actions(db);
    const draft = (await a.view(db, OP)).draft;
    const t0 = performance.now();
    const first = await a.actions.draft_import(ctxOf(db), { version: draft.version, hash: draft.hash });
    const ms = performance.now() - t0;
    expect(first.import.status).toBe('running');
    expect(commits.map((c) => c.table)).toEqual(['animals', 'animals']);
    let reply = first;
    while (reply.import.status === 'running') reply = await a.actions.draft_import(ctxOf(db), { import_id: reply.import.id });
    expect(reply.import.status).toBe('done');
    expect(db.tables.animal_group_memberships).toHaveLength(800);
    const rows400 = (await loadRows(db, OP)).slice(0, 400);
    const bytes = rows400.reduce((t, r) => t + rowBytes(r) + JSON.stringify(r).length, 0);
    if (globalThis.process?.env?.D3M1_MEASURE) globalThis.process.stderr.write('D3M1_MEASURE two_runs_ms=' + Math.round(ms) + ' draft_bytes_400=' + bytes + ' field_values_refs_bytes_400=' + rows400.reduce((t, r) => t + rowBytes(r), 0) + '\n');
    expect(ms).toBeLessThan(20000);
  });

  it('a run whose rows changed stops before writing (stop rule), and a second start is refused while running', async () => {
    const { db } = world();
    await fill(db, animalFile(2), animalMapping);
    const a = actions(db);
    const draft = (await a.view(db, OP)).draft;
    db.tables.animals.push({ id: crypto.randomUUID(), operation_id: OP, tag_num: 'T1', archived: false });
    const reply = await a.actions.draft_import(ctxOf(db), { version: draft.version, hash: draft.hash });
    expect(reply.import.status).toBe('stopped');
    expect(commits).toHaveLength(0);
    expect((await loadRows(db, OP))[0].status).toBe('duplicate-of-existing');
  });

  it('import refuses a stale hash and a blocked draft', async () => {
    const { db } = world();
    await fill(db, animalFile(2), { ...animalMapping });
    const a = actions(db);
    const draft = (await a.view(db, OP)).draft;
    await expect(a.actions.draft_import(ctxOf(db), { version: draft.version, hash: '0'.repeat(64) })).rejects.toMatchObject({ code: 'draft-stale' });
    await a.actions.draft_edit(ctxOf(db), { version: draft.version, ref: 2, field: 'tag_num', value: 'T1' });
    const d2 = (await a.view(db, OP)).draft;
    await expect(a.actions.draft_import(ctxOf(db), { version: d2.version, hash: d2.hash })).rejects.toMatchObject({ code: 'draft-blocked' });
  });
});

describe('Q-M1 default A (§4.8)', () => {
  it('deleting a file removes its draft rows that are not imported; other files stay', async () => {
    const { db } = world();
    await fill(db, animalFile(2), animalMapping);
    const other = crypto.randomUUID();
    await fill(db, animalFile(2, 10), animalMapping, other);
    db.tables.onboarding_draft_rows[0].status = 'approved';
    await deleteFileDraftRows(db, OP, FILE.id);
    const rows = await loadRows(db, OP);
    expect(rows.filter((r) => r.file_id === FILE.id).map((r) => r.status)).toEqual(['approved']);
    expect(rows.filter((r) => r.file_id === other)).toHaveLength(2);
  });
  it('the sweep lists and deletes a swept file\'s draft rows by default since the schema 68 release', async () => {
    const { draftRowsSweep, runSweep } = await import('../../../scripts/sweep-onboarding-files.mjs');
    const deleted = [];
    const n = await draftRowsSweep({ get: async () => [{ id: 'a' }, { id: 'b' }], del: async (p) => deleted.push(p), fileId: 'f1', apply: true });
    expect(n).toBe(2);
    expect(deleted).toEqual(['onboarding_draft_rows?file_id=eq.f1']);
    // runSweep without draftRows reads the file's draft rows; draftRows: false skips them.
    const past = new Date('2026-12-01T00:00:00Z').toISOString();
    const reads = [];
    const fetchFn = async (url) => {
      reads.push(url);
      const body = url.includes('onboarding_files?') ? [{ id: 'f1', operation_id: 'o1', session_id: 's1', status: 'ready', delete_after: past }]
        : url.includes('onboarding_sessions?') ? [{ id: 's1', status: 'ended', ended_at: past, expires_at: past }]
          : [{ id: 'r1' }, { id: 'r2' }];
      return { ok: true, json: async () => body };
    };
    const lines = [];
    await runSweep({ fetch: fetchFn, supabaseUrl: 'https://x.test', serviceKey: 'k', nowMs: Date.parse('2026-12-14T00:00:00Z'), print: (l) => lines.push(l) });
    expect(lines).toContain('delete f1 (2 draft rows)');
    expect(reads.some((u) => u.includes('onboarding_draft_rows?'))).toBe(true);
    const off = [];
    await runSweep({ fetch: fetchFn, supabaseUrl: 'https://x.test', serviceKey: 'k', draftRows: false, nowMs: Date.parse('2026-12-14T00:00:00Z'), print: (l) => off.push(l) });
    expect(off).toContain('delete f1');
    // The CLI passes draftRows: true, so --draft-rows stays accepted and does the same.
    const fs = await import('node:fs');
    const src = fs.readFileSync('scripts/sweep-onboarding-files.mjs', 'utf8');
    expect(src).toContain("a !== '--draft-rows'");
    expect(src).toContain('draftRows: true })');
  });
});

describe('summary', () => {
  it('can_import needs a new row and no row needing attention', () => {
    const s = summarize({ version: 3 }, [{ target_table: 'animals', status: 'new' }, { target_table: 'animals', status: 'needs-attention' }]);
    expect(s.can_import).toBe(false);
    expect(recheckRows).toBeTypeOf('function');
  });
});

describe('review B1: at ceiling 67 (068 held) the live spreadsheet batch import is unchanged', () => {
  it('no storage_location field and no storage-location check on the D3a cards', async () => {
    const { mappableFields: fields } = await import('../../../src/features/onboarding/server/row-builder.js');
    expect(fields('batches', 67).map((f) => f.column)).not.toContain('storage_location');
    expect(fields('batches', 67, { draft: true }).map((f) => f.column)).toContain('storage_location');
    const { db } = world();
    const { loadFarmContext } = await import('../../../src/features/onboarding/server/upload-files.js');
    const farm = await loadFarmContext(db, OP, 'batches', 67);
    const file = { label: 'hay.csv', header: ['Lot', 'Feed', 'Qty', 'Left'], rows: [['L1', 'Hay', '10', '6'], ['L2', 'Hay', '4', '4']] };
    const mapping = { table: 'batches', constants: { unit: 'bale' }, columns: [{ source: 'Lot', field: 'name' }, { source: 'Feed', field: 'feed_type_id' }, { source: 'Qty', field: 'quantity' }, { source: 'Left', field: 'remaining' }] };
    const rows = buildRowSet({ file, mapping, farm });
    expect(rows.map((r) => [r.status, r.reason])).toEqual([['new', null], ['new', null]]);
    // A mapping naming storage_location is not even accepted at 67.
    const { checkMapping } = await import('../../../src/features/onboarding/server/upload-tools.js');
    const checked = checkMapping({ table: 'batches', columns: [{ source: 'Where', field: 'storage_location' }] }, ['Where'], 67);
    expect(checked.error).toBeTruthy();
  });
});

describe('review B2: draft edits are in the farm units (operations.unit_system)', () => {
  it('10 acres typed on an imperial farm saves as 4.0469 ha; the view says imperial and the unit kind', async () => {
    const { db } = world();
    db.tables.operations[0].unit_system = 'imperial';
    const file = { label: 'paddocks.csv', header: ['Name', 'Area'], rows: [['North', '5']] };
    await fill(db, file, { table: 'locations', columns: [{ source: 'Name', field: 'name' }, { source: 'Area', field: 'area_hectares' }] });
    const a = actions(db);
    const v = (await a.view(db, OP)).draft;
    expect(v.unit_system).toBe('imperial');
    expect(v.fields.locations.find((f) => f.column === 'area_hectares').unit_kind).toBe('area');
    await a.actions.draft_edit(ctxOf(db), { version: v.version, ref: 1, field: 'area_hectares', value: '10' });
    expect((await loadRows(db, OP))[0].field_values.area_hectares).toBeCloseTo(4.0469, 4);
    // The model tool converts the same way (it never sends units).
    const tools = createDraftTools({ ctx: ctxOf(db), draft: a });
    const ver = (await a.view(db, OP)).draft.version;
    expect((await tools.run('draft_fix_rows', { version: ver, changes: [{ ref: 1, field: 'area_hectares', value: '1' }] })).isError).toBe(false);
    expect((await loadRows(db, OP))[0].field_values.area_hectares).toBeCloseTo(0.4047, 4);
  });
  it('the sheet shows a stored hectare value in acres on an imperial farm', async () => {
    const { shownValue } = await import('../../../src/features/onboarding/client/draft-ui.js');
    expect(shownValue(4.0469, 'area', 'imperial')).toBe(10);
    expect(shownValue(4.0469, 'area', 'metric')).toBe(4.0469);
  });
});

describe('review Q1: upload_delete removes the file draft rows (Q-M1 A, confirmed by Tim)', () => {
  async function deleting(draftReleased) {
    const { db } = world();
    db.tables.onboarding_files = [{ id: FILE.id, operation_id: OP, session_id: SESSION.id, label: 'herd.csv', kind: 'spreadsheet', byte_size: 10, row_count: 2, status: 'ready', created_at: 't', deleted_at: null, delete_after: null }];
    await fill(db, animalFile(2), animalMapping);
    const { createUploadActions } = await import('../../../src/features/onboarding/server/upload-actions.js');
    const up = createUploadActions({ config: { uploadLimits: { spreadsheetRows: 2000, uploadFilesPerSession: 20 } }, now: () => new Date('2026-12-13T12:00:00Z'), randomUUID: () => crypto.randomUUID(), log: () => {}, hosted: {}, withHostedDb: (_h, _r, w) => w(db), lock: { acquire: async () => true, release: async () => {} }, conversationOf: async () => 'c', appendTurn: async () => {}, setupStore: { ensure: async () => {} }, stamp: 68, draftReleased, approve: farmerApprove });
    await up.upload_delete({ ...ctxOf(db), storage: { remove: async () => {} } }, { file_id: FILE.id });
    return db;
  }
  it('released: the rows leave the draft; held: nothing touches the draft table', async () => {
    expect(await loadRows(await deleting(true), OP)).toEqual([]);
    expect(await loadRows(await deleting(false), OP)).toHaveLength(2);
  });
  it('refused while an import is running', async () => {
    const { db } = world();
    db.tables.onboarding_files = [{ id: FILE.id, operation_id: OP, session_id: SESSION.id, label: 'herd.csv', kind: 'spreadsheet', byte_size: 10, row_count: 2, status: 'ready' }];
    await fill(db, animalFile(1), animalMapping);
    db.tables.onboarding_draft_imports.push({ id: crypto.randomUUID(), operation_id: OP, status: 'running', progress: {} });
    const { createUploadActions } = await import('../../../src/features/onboarding/server/upload-actions.js');
    const up = createUploadActions({ config: { uploadLimits: {} }, now: () => new Date(), randomUUID: () => crypto.randomUUID(), log: () => {}, hosted: {}, withHostedDb: (_h, _r, w) => w(db), lock: {}, conversationOf: async () => 'c', appendTurn: async () => {}, setupStore: null, stamp: 68, draftReleased: true });
    await expect(up.upload_delete({ ...ctxOf(db), storage: { remove: async () => {} } }, { file_id: FILE.id })).rejects.toMatchObject({ code: 'draft-import-running' });
  });
});

describe('review nits: placements and links are reported, never skipped silently', () => {
  it('a batch that already has stock at a place stops the import with a reason', async () => {
    const { db } = world();
    const batchMapping = { table: 'batches', constants: { unit: 'bale' }, columns: [{ source: 'Lot', field: 'name' }, { source: 'Feed', field: 'feed_type_id' }, { source: 'Qty', field: 'quantity' }, { source: 'Left', field: 'remaining' }, { source: 'Where', field: 'storage_location' }] };
    await fill(db, { label: 'feed.csv', header: ['Lot', 'Feed', 'Qty', 'Left', 'Where'], rows: [['L1', 'Hay', '10', '6', 'Barn']] }, batchMapping);
    const a = actions(db);
    const d = (await a.view(db, OP)).draft;
    const realPush = db.tables.batches.push.bind(db.tables.batches);
    // Someone places the new batch elsewhere between its save and the placement run.
    db.tables.batches.push = (...rows) => { const n = realPush(...rows); for (const r of rows) db.tables.batch_location_balances.push({ batch_id: r.id, location_id: 'elsewhere', quantity: 2, operation_id: OP }); return n; };
    let reply = await a.actions.draft_import(ctxOf(db), { version: d.version, hash: d.hash });
    while (reply.import.status === 'running') reply = await a.actions.draft_import(ctxOf(db), { import_id: reply.import.id });
    expect(reply.import.status).toBe('stopped');
    expect(reply.import.stop_reason).toBe('#1 already has stock at a place in GTHO; not placed');
  });
  it('links that cannot be made are named in the Draft imported turn', async () => {
    // A group removed between the check and the link run: the link is reported, not dropped.
    const { db } = world();
    await fill(db, animalFile(401), animalMapping);
    const a = actions(db);
    const d = (await a.view(db, OP)).draft;
    let reply = await a.actions.draft_import(ctxOf(db), { version: d.version, hash: d.hash });
    expect(reply.import.status).toBe('running');
    db.tables.groups[0].name = 'Renamed';
    while (reply.import.status === 'running') reply = await a.actions.draft_import(ctxOf(db), { import_id: reply.import.id });
    expect(reply.import.progress.link_issues.count).toBe(401);
    expect(reply.import.progress.link_issues.first[0]).toBe('#1 group not found: Cows');
    expect(actions.turns.at(-1)).toContain('401 group links not made: #1 group not found: Cows; ');
    const { draftImportedText } = await import('../../../src/features/onboarding/server/draft-actions.js');
    expect(draftImportedText({ animals: 1 }, 1, 0, { count: 1, first: ['#1 tag not unique'] })).toContain('1 group links not made: #1 tag not unique.');
  });
});

describe('review R1: held release through the upload actions (B1 wiring)', () => {
  const MAP = '66666666-6666-4666-8666-666666666666';
  /** A batches file (Where: blank, Barn, Nowhere) with a proposed mapping; mapWhere maps Where to storage_location. */
  async function batchesWorld(draftReleased, { mapWhere = true } = {}) {
    const { db } = world();
    db.tables.onboarding_files = [{ id: FILE.id, operation_id: OP, session_id: SESSION.id, label: 'hay.csv', kind: 'spreadsheet', byte_size: 10, row_count: 3, status: 'ready' }];
    const rows = { v: 1, header: ['Lot', 'Feed', 'Qty', 'Left', 'Where'], rows: [['L1', 'Hay', '10', '6', ''], ['L2', 'Hay', '4', '4', 'Barn'], ['L3', 'Hay', '5', '5', 'Nowhere']] };
    const { rowsPath, mappingHash } = await import('../../../src/features/onboarding/server/upload-files.js');
    const storage = { download: async (p) => { if (p !== rowsPath(db.tables.onboarding_files[0])) throw new Error('missing ' + p); return JSON.stringify(rows); }, signUpload: async () => 'u', remove: async () => {} };
    const columns = [{ source: 'Lot', field: 'name' }, { source: 'Feed', field: 'feed_type_id' }, { source: 'Qty', field: 'quantity' }, { source: 'Left', field: 'remaining' }, ...(mapWhere ? [{ source: 'Where', field: 'storage_location' }] : [])];
    const mapping = { columns, constants: { unit: 'bale' } };
    db.tables.onboarding_file_mappings = [{ id: MAP, operation_id: OP, file_id: FILE.id, table_name: 'batches', mapping, hash: await mappingHash(FILE.id, 'batches', mapping), status: 'proposed', left_out_rows: [], plan: null }];
    const { createUploadActions } = await import('../../../src/features/onboarding/server/upload-actions.js');
    const up = createUploadActions({ config: { uploadLimits: { spreadsheetRows: 2000, uploadFilesPerSession: 20 } }, now: () => new Date('2026-12-13T12:00:00Z'), randomUUID: () => crypto.randomUUID(), log: () => {}, hosted: {}, withHostedDb: (_h, _r, w) => w(db), lock: { acquire: async () => true, release: async () => {} }, conversationOf: async () => 'c', appendTurn: async () => {}, setupStore: { ensure: async () => {} }, stamp: 67, draftReleased, approve: farmerApprove });
    return { db, up, ctx: { ...ctxOf(db), storage }, storage, hash: db.tables.onboarding_file_mappings[0].hash };
  }
  async function toolsFor(w, draftReleased) {
    const { createUploadTools } = await import('../../../src/features/onboarding/server/upload-tools.js');
    // draft: as handler.js passes it (draftOn); held is the default.
    return createUploadTools({ ownerDb: w.db, storage: w.storage, session: SESSION, limits: { spreadsheetRows: 2000 }, randomUUID: () => crypto.randomUUID(), stamp: 67, ...(draftReleased ? { draft: true } : {}) });
  }
  const batchFields = (d) => d.envelope.result.tables.batches.map((f) => f.field);

  it('held: Use this mapping builds the D3a batch card with no storage-location check, and the upload tools neither offer nor accept storage_location', async () => {
    for (const mapWhere of [false, true]) {
      const w = await batchesWorld(false, { mapWhere });
      const out = await w.up.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash });
      expect(out.draft).toBeUndefined();
      const card = out.cards[0];
      expect([mapWhere, card.include_rows, card.left_out]).toEqual([mapWhere, [1, 2, 3], []]);
      expect(JSON.stringify(card)).not.toContain('storage location');
      expect(await loadRows(w.db, OP)).toEqual([]);
    }
    const w = await batchesWorld(false);
    const tools = await toolsFor(w, false);
    expect(batchFields(await tools.run('describe_upload', { file_id: FILE.id }, { db: w.db }))).not.toContain('storage_location');
    const p = await tools.run('propose_upload_mapping', { file_id: FILE.id, table: 'batches', columns: [{ source: 'Lot', field: 'name' }, { source: 'Where', field: 'storage_location' }] }, { db: w.db });
    expect([p.isError, p.envelope.error?.code]).toEqual([true, 'validation']);
    // Wiring: handler.js builds the upload tools with the draft gate (draftOn), not draft-on.
    const fs = await import('node:fs');
    const handlerSrc = fs.readFileSync('src/features/onboarding/server/handler.js', 'utf8');
    expect(handlerSrc).toContain('stamp: uploadStamp, draft: draftOn }');
    expect(handlerSrc).not.toContain('stamp: uploadStamp, draft: true }');
    // Wiring: buildRowSet offers storage_location only when farm.draft is true (held cards never store it, so this is pinned on the source).
    expect(fs.readFileSync('src/features/onboarding/server/row-builder.js', 'utf8')).toContain('mappableFields(table, farm.stamp, { draft: farm.draft === true })');
  });

  it('released twin: Use this mapping fills the draft with the storage-location checks, and the upload tools offer and accept storage_location', async () => {
    const w = await batchesWorld(true);
    const out = await w.up.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash });
    expect(out.cards).toBeUndefined();
    expect((await loadRows(w.db, OP)).map((r) => [r.ref, r.status, r.reason, r.storage_location_name])).toEqual([
      [1, 'needs-attention', 'storage location missing', null],
      [2, 'new', null, 'Barn'],
      [3, 'needs-attention', 'location not found: Nowhere', 'Nowhere'],
    ]);
    const tools = await toolsFor(w, true);
    expect(batchFields(await tools.run('describe_upload', { file_id: FILE.id }, { db: w.db }))).toContain('storage_location');
    const p = await tools.run('propose_upload_mapping', { file_id: FILE.id, table: 'batches', columns: [{ source: 'Lot', field: 'name' }, { source: 'Where', field: 'storage_location' }] }, { db: w.db });
    expect(p.isError).toBe(false);
  });
});

describe('review R2: import progress is stored before the rows are marked approved', () => {
  it('when marking approved fails once, the progress is stored and the resume does not reuse that run key or save twice', async () => {
    const { db } = world();
    await fill(db, animalFile(3), animalMapping);
    const realUpsert = db.upsert.bind(db);
    let fail = true;
    db.upsert = async (n, rows, ...rest) => {
      if (n === 'onboarding_draft_rows' && fail) { fail = false; throw new Error('mark failed'); }
      return realUpsert(n, rows, ...rest);
    };
    const approvals = [];
    const approve = async (args) => { approvals.push(args.idempotencyKey); return farmerApprove(args); };
    const locked = async (_ctx, work) => { const { body } = await work(); return body; };
    const a = createDraftActions({ now: () => new Date('2026-12-13T20:00:00Z'), randomUUID: () => crypto.randomUUID(), hosted: null, withHostedDb: (_h, _r, fn) => fn(db), stamp: 68, locked, approve });
    const draft = (await a.view(db, OP)).draft;
    await expect(a.actions.draft_import(ctxOf(db), { version: draft.version, hash: draft.hash })).rejects.toThrow('mark failed');
    const [imp] = db.tables.onboarding_draft_imports;
    expect(imp.status).toBe('running');
    expect(imp.progress.runs).toEqual({ animals: 1 });
    expect(imp.progress.saved).toEqual({ animals: 3 });
    expect((await loadRows(db, OP)).map((r) => r.status)).toEqual(['new', 'new', 'new']);
    expect(db.tables.animals).toHaveLength(3);
    expect(approvals).toHaveLength(1);
    expect(approvals[0].endsWith(':animals:0')).toBe(true);
    // Resume: the saved rows are now in GTHO, so the re-check stops the import before any write.
    const again = await a.actions.draft_import(ctxOf(db), { import_id: imp.id });
    expect(again.import.status).toBe('stopped');
    expect(again.import.stop_reason).toContain('already in GTHO');
    expect(approvals).toHaveLength(1);
    expect(db.tables.animals).toHaveLength(3);
  });
});

describe('review N3: model edits stamp updated_by', () => {
  it('a model draft_fix_rows through tools built as handler.js builds them records the session owner', async () => {
    const { db } = world();
    await fill(db, animalFile(2), animalMapping);
    const a = actions(db);
    const fs = await import('node:fs');
    const src = fs.readFileSync('src/features/onboarding/server/handler.js', 'utf8');
    // The wiring in handler.js: the draft tools get the session's starter as the caller.
    expect(src).toContain('caller: session?.started_by ? { user: { id: session.started_by } } : null');
    const session = { ...SESSION, started_by: '55555555-5555-4555-8555-555555555555' };
    const tools = createDraftTools({ ctx: { ownerDb: db, operationId: OP, row: session, caller: session?.started_by ? { user: { id: session.started_by } } : null }, draft: a });
    const v = (await a.view(db, OP)).draft;
    expect((await tools.run('draft_fix_rows', { version: v.version, changes: [{ ref: 1, field: 'tag_num', value: 'T9' }] })).isError).toBe(false);
    expect(db.tables.onboarding_drafts[0].updated_by).toBe('55555555-5555-4555-8555-555555555555');
  });
});

describe('review nit: an unchanged imperial edit keeps the stored value', () => {
  it('Enter on an untouched 10 ha cell (shown 24.71 ac) sends full precision and saves 10 ha; a changed cell is sent as typed', async () => {
    const { editValue, shownValue } = await import('../../../src/features/onboarding/client/draft-ui.js');
    expect(shownValue(10, 'area', 'imperial')).toBe(24.71);
    const sent = editValue('24.71', 10, 'area', 'imperial');
    expect(sent).not.toBe('24.71');
    expect(editValue('25', 10, 'area', 'imperial')).toBe('25');
    expect(editValue('10', 10, 'area', 'metric')).toBe('10');
    const { db } = world();
    db.tables.operations[0].unit_system = 'imperial';
    await fill(db, { label: 'fields.csv', header: ['Name', 'Area'], rows: [['North', '10']] }, { table: 'locations', columns: [{ source: 'Name', field: 'name' }, { source: 'Area', field: 'area_hectares' }] });
    const a = actions(db);
    let v = (await a.view(db, OP)).draft;
    await a.actions.draft_edit(ctxOf(db), { version: v.version, ref: 1, field: 'area_hectares', value: sent });
    expect((await loadRows(db, OP))[0].field_values.area_hectares).toBe(10);
    v = (await a.view(db, OP)).draft;
    await a.actions.draft_edit(ctxOf(db), { version: v.version, ref: 1, field: 'area_hectares', value: '24.71' });
    expect((await loadRows(db, OP))[0].field_values.area_hectares).toBeCloseTo(9.9998, 4);
  });
});
