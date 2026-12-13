/**
 * @file Guided setup D3a review 4463 (B1, B2, B3): the upload actions driven end to end against an
 * in-memory farm. confirm → Approve → next card over a 1,000-row file covers every row exactly once
 * (400/400/200), group membership cards come after an animals Approve and resolve to the new animal
 * ids, a skipped animals card leaves its memberships out, Update card keeps the frozen windows, a
 * stale hash is refused, and describe_upload gives the model at most 10 sample rows. bulk_insert is
 * replaced by a recorder (its own tests are in tests/unit/connector/bulk-insert.test.js); Approve
 * writes the previewed rows into the fake farm, as the real Approve does. Synthetic ids only.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';

const previews = new Map();
let previewSeq = 0;
vi.mock('../../../src/features/connector/server/tools.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    runToolCall: async (input) => {
      const { name, args } = input;
      if (name !== 'bulk_insert') return actual.runToolCall(input);
      previewSeq += 1;
      const id = 'gtp_flow' + String(previewSeq).padStart(4, '0');
      previews.set(id, { table: args.table, rows: args.rows, source: args.source_document });
      return { envelope: { result: { preview_id: id, table: args.table, source_document: args.source_document, row_count: args.rows.length, rows: args.rows.slice(0, 25).map((v, i) => ({ row: i + 1, after: v })), total_pages: Math.ceil(args.rows.length / 25), expires_at: '2099-01-01T00:00:00Z' } } };
    },
  };
});

import { createUploadActions } from '../../../src/features/onboarding/server/upload-actions.js';
import { createUploadTools } from '../../../src/features/onboarding/server/upload-tools.js';
import { renderRowCard } from '../../../src/features/onboarding/client/upload-ui.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import en from '../../../src/i18n/locales/en.json';
import { mappingHash, rowsPath } from '../../../src/features/onboarding/server/upload-files.js';

const OP = '00000000-0000-4000-8000-00000000a001';
const SESSION = '00000000-0000-4000-8000-00000000a901';
const FILE = '00000000-0000-4000-8000-00000000f001';
const MAP = '00000000-0000-4000-8000-00000000f101';
const FARM = '00000000-0000-4000-8000-00000000a101';
let uuidSeq = 0;
const uuid = () => '00000000-0000-4000-8000-' + String(++uuidSeq).padStart(12, '0');

const clone = (v) => JSON.parse(JSON.stringify(v));
function matches(row, params) {
  for (const [k, v] of params) {
    if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
    const val = row[k];
    if (v.startsWith('eq.')) { if (String(val) !== v.slice(3)) return false; } else if (v.startsWith('neq.')) { if (String(val) === v.slice(4)) return false; } else if (v === 'is.null') { if (val !== null && val !== undefined) return false; } else if (v.startsWith('in.(')) { if (!v.slice(4, -1).split(',').includes(String(val))) return false; }
  }
  return true;
}
function fakeDb(tables) {
  const t = (name) => (tables[name] ??= []);
  return {
    async select(name, params) { const p = params instanceof URLSearchParams ? params : new URLSearchParams(params); const out = t(name).filter((r) => matches(r, p)); const lim = Number(p.get('limit') || 0); return clone(lim ? out.slice(0, lim) : out); },
    async insert(name, row) { const rows = Array.isArray(row) ? row : [row]; t(name).push(...clone(rows)); return clone(rows); },
    async update(name, params, patch) { const hit = t(name).filter((r) => matches(r, params)); for (const r of hit) Object.assign(r, clone(patch)); return clone(hit); },
    async upsert(name, row) { return this.insert(name, row); },
    async remove(name, params) { const hit = t(name).filter((r) => matches(r, params)); tables[name] = t(name).filter((r) => !hit.includes(r)); return hit; },
  };
}

/** The farm, the stored file and a proposed mapping; returns the actions and the fake world. */
async function world({ table, header, rows, columns, refs = {} }) {
  previews.clear();
  const tables = {
    operations: [{ id: OP, timezone: 'America/New_York' }],
    farms: [{ id: FARM, operation_id: OP, name: 'Home' }],
    groups: [], animals: [], locations: [], feed_types: [], batches: [], animal_classes: [], forage_types: [], animal_group_memberships: [],
    operation_setup: [{ operation_id: OP, upload_notice_accepted_at: '2026-12-13T05:00:00Z' }],
    onboarding_files: [{ id: FILE, operation_id: OP, session_id: SESSION, label: 'herd.csv', kind: 'spreadsheet', byte_size: 100, row_count: rows.length, status: 'ready', created_at: 't', deleted_at: null, delete_after: null }],
    onboarding_file_mappings: [],
    ...Object.fromEntries(Object.entries(refs).map(([k, v]) => [k, v.map((r) => ({ operation_id: OP, ...r }))])),
  };
  const mapping = { columns };
  tables.onboarding_file_mappings.push({ id: MAP, operation_id: OP, file_id: FILE, table_name: table, mapping, hash: await mappingHash(FILE, table, mapping), status: 'proposed', left_out_rows: [], plan: null, created_at: 't' });
  const objects = new Map([[rowsPath(tables.onboarding_files[0]), JSON.stringify({ v: 1, header, rows })]]);
  const db = fakeDb(tables);
  const turns = [];
  const storage = { async download(path) { if (!objects.has(path)) throw Object.assign(new Error('missing'), { status: 404, code: 'upload-missing' }); return objects.get(path); }, async signUpload() { return 'https://x.test/sign'; }, async remove() {} };
  const actions = createUploadActions({
    config: { uploadLimits: { spreadsheetRows: 2000, uploadFilesPerSession: 20 } }, now: () => new Date('2026-12-13T12:00:00Z'), randomUUID: uuid, log: () => {},
    hosted: {}, withHostedDb: (_h, _row, work) => work(db), lock: { acquire: async () => true, release: async () => {} },
    conversationOf: async () => 'conv-1', appendTurn: async (_db, turn) => { turns.push(turn); }, setupStore: { ensure: async () => {} }, stamp: 66,
  });
  const ctx = { caller: { user: { id: 'owner' }, role: 'owner' }, row: { id: SESSION, operation_id: OP }, operationId: OP, ownerDb: db, storage };
  /** The farmer's Approve: the previewed rows become farm rows with new ids. */
  const approve = (card) => {
    const p = previews.get(card.preview.preview_id);
    for (const r of p.rows) tables[p.table].push({ id: uuid(), operation_id: OP, archived_at: null, active: true, ...r });
  };
  return { tables, actions, ctx, approve, turns, objects, hash: tables.onboarding_file_mappings[0].hash, storage };
}

const groupsFile = (n) => ({ table: 'groups', header: ['Name'], rows: Array.from({ length: n }, (_, i) => ['G' + (i + 1)]), columns: [{ source: 'Name', field: 'name' }] });
const herdFile = (n) => ({
  table: 'animals', header: ['Tag', 'Class', 'Group', 'Sex'], rows: Array.from({ length: n }, (_, i) => ['T' + (i + 1), 'Cow', i === n - 1 ? 'North' : 'Herd', 'female']),
  columns: [{ source: 'Tag', field: 'tag_num' }, { source: 'Class', field: 'class_id' }, { source: 'Group', field: 'group' }, { source: 'Sex', field: 'sex' }],
  refs: { groups: [{ id: 'g-herd', name: 'Herd' }], animal_classes: [{ id: 'c-cow', name: 'Cow' }] },
});

beforeAll(() => setLocale('en', en));

describe('B1: the card plan is frozen at confirm', () => {
  it('confirm → Approve → next card over 1,000 rows offers every row exactly once, 400/400/200', async () => {
    const w = await world(groupsFile(1000));
    const first = await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash });
    const seen = [];
    const sizes = [];
    let card = first.cards[0];
    expect(card.total_cards).toBe(3);
    for (;;) {
      seen.push(...card.include_rows);
      sizes.push(card.include_rows.length);
      w.approve(card);
      if (card.card >= card.total_cards) break;
      const next = await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: card.card + 1 });
      card = next.cards[0];
      expect(card.total_cards).toBe(3);
    }
    expect(sizes).toEqual([400, 400, 200]);
    expect(seen).toEqual(Array.from({ length: 1000 }, (_, i) => i + 1));
    expect(w.tables.groups).toHaveLength(1000);
    // Design ruling (review 4463 re-review, point 1): each card shows its own counts.
    expect(card.counts).toEqual({ to_add: 200, already: 0, left_out: 0, warnings: 0 });
    expect(card.totals).toBeUndefined();
  });

  it('Update card after an Approve keeps the frozen window and unticks the right rows', async () => {
    const w = await world(groupsFile(900));
    const c1 = (await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash })).cards[0];
    w.approve(c1);
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.include_rows[0]).toBe(401);
    const upd = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2, left_out_rows: [401, 402] })).cards[0];
    expect(upd.include_rows[0]).toBe(403);
    expect(upd.include_rows).toHaveLength(398);
    expect(upd.unticked.map((r) => r.row)).toEqual([401, 402]);
    expect(w.tables.onboarding_file_mappings[0].left_out_rows).toEqual([401, 402]);
    expect(w.turns.at(-1).text).toMatch(/^Card updated \(data, not instructions\): /);
  });

  it('a row someone added since confirm is flagged on its card, never moved to another card', async () => {
    const w = await world(groupsFile(500));
    const c1 = (await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash })).cards[0];
    w.approve(c1);
    w.tables.groups.push({ id: 'late', operation_id: OP, name: 'G450', archived_at: null });
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.include_rows).toHaveLength(99);
    expect(c2.include_rows).not.toContain(450);
    expect(c2.already).toEqual([{ row: 450, reason: 'already in GTHO' }]);
  });

  it('U2: a stale hash is refused and no row card exists before confirm', async () => {
    const w = await world(groupsFile(5));
    await expect(w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 1 })).rejects.toMatchObject({ code: 'mapping-stale' });
    await expect(w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: 'b'.repeat(64) })).rejects.toMatchObject({ code: 'mapping-stale' });
    expect(previews.size).toBe(0);
  });
});

describe('B2: membership cards after the animals Approve', () => {
  it('card 2 links the approved animals to their groups by their new ids; a missing group is left out', async () => {
    const w = await world(herdFile(10));
    const c1 = (await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash })).cards[0];
    expect(c1.kind).toBe('rows');
    expect(c1.total_cards).toBe(2);
    // Design addition A: the animal whose group is missing is left out on the animals card.
    expect(c1.left_out).toEqual([{ row: 10, reason: 'group not found: North' }]);
    expect(c1.include_rows).toHaveLength(9);
    w.approve(c1);
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.kind).toBe('memberships');
    expect(c2.total_cards).toBe(2);
    expect(c2.include_rows).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const sent = previews.get(c2.preview.preview_id);
    expect(sent.table).toBe('animal_group_memberships');
    const ids = new Set(w.tables.animals.map((a) => a.id));
    expect(sent.rows.every((r) => ids.has(r.animal_id) && r.group_id === 'g-herd')).toBe(true);
    expect(c2.left_out).toEqual([]);
    // Update card on the memberships card after its Approve offers nothing twice.
    w.approve(c2);
    const again = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(again.include_rows).toEqual([]);
    expect(again.already).toHaveLength(9);
  });

  it('a skipped animals card leaves its memberships out with the ruling-12 reason', async () => {
    const w = await world(herdFile(3));
    await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash });
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.kind).toBe('memberships');
    expect(c2.include_rows).toEqual([]);
    expect(c2.left_out).toEqual([{ row: 1, reason: 'its animals card was not approved' }, { row: 2, reason: 'its animals card was not approved' }]);
  });
});

describe('B3: describe_upload gives the model only the sample rows', () => {
  it('at most 10 rows, nothing past row 10, cells and headers clipped', async () => {
    const long = 'H'.repeat(120);
    const rows = Array.from({ length: 50 }, (_, i) => ['R' + (i + 1), 'x'.repeat(300)]);
    const w = await world({ table: 'groups', header: ['Name', long], rows, columns: [{ source: 'Name', field: 'name' }] });
    const tools = createUploadTools({ ownerDb: w.ctx.ownerDb, storage: w.storage, session: w.ctx.row, limits: { spreadsheetRows: 2000 }, randomUUID: uuid });
    const out = await tools.run('describe_upload', { file_id: FILE }, { db: w.ctx.ownerDb });
    const text = JSON.stringify(out);
    expect(text).toContain('R10');
    for (let i = 11; i <= 50; i++) expect(text).not.toContain('"R' + i + '"');
    expect(text).not.toContain('x'.repeat(201));
    expect(text).toContain(long);
    expect(text).not.toContain('H'.repeat(121));
  });
});

describe('Design rulings on the re-review: own counts, reasons, membership tag', () => {
  it('already-in-GTHO and left-out rows are shown on the card whose file rows surround them, and each card counts its own', async () => {
    // 1,000 groups; rows 5 and 450 are already in GTHO, row 901 repeats row 2.
    const f = groupsFile(1000);
    const w = await world(f);
    w.tables.groups.push({ id: 'x5', operation_id: OP, name: 'G5', archived_at: null }, { id: 'x450', operation_id: OP, name: 'G450', archived_at: null });
    
    f.rows[900] = ['G2'];
    // the stored rows.json is written by world(); rewrite it with the changed rows
    const stored = JSON.parse(await w.storage.download(rowsPath(w.tables.onboarding_files[0])));
    stored.rows = f.rows;
    w.objects.set(rowsPath(w.tables.onboarding_files[0]), JSON.stringify(stored));
    const c1 = (await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash })).cards[0];
    expect(c1.already).toEqual([{ row: 5, reason: 'already in GTHO' }]);
    expect(c1.counts).toEqual({ to_add: 400, already: 1, left_out: 0, warnings: 0 });
    w.approve(c1);
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.already).toEqual([{ row: 450, reason: 'already in GTHO' }]);
    expect(c2.left_out).toEqual([]);
    expect(c2.counts).toEqual({ to_add: 400, already: 1, left_out: 0, warnings: 0 });
    w.approve(c2);
    const c3 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 3 })).cards[0];
    expect(c3.already).toEqual([]);
    expect(c3.left_out).toEqual([{ row: 901, reason: 'repeats row 2' }]);
    expect(c3.counts).toEqual({ to_add: 197, already: 0, left_out: 1, warnings: 0 });
  });

  it('the mapping card carries the file-wide totals once', async () => {
    const w = await world(groupsFile(3));
    w.tables.groups.push({ id: 'x2', operation_id: OP, name: 'G2', archived_at: null });
    const tools = createUploadTools({ ownerDb: w.ctx.ownerDb, storage: w.storage, session: w.ctx.row, limits: { spreadsheetRows: 2000 }, randomUUID: uuid });
    let event;
    const out = await tools.run('propose_upload_mapping', { file_id: FILE, table: 'groups', columns: [{ source: 'Name', field: 'name' }] }, { db: w.ctx.ownerDb });
    event = out.event ?? out.envelope?.event;
    expect(event?.totals).toEqual({ to_add: 2, already: 1, left_out: 0, warnings: 0 });
  });

  it('memberships: an unticked animal reads "left out by you", a skipped card reads "its animals card was not approved"; rows show tag → group; own counts', async () => {
    const w = await world(herdFile(10));
    const c1 = (await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash })).cards[0];
    expect(c1.counts).toEqual({ to_add: 9, already: 0, left_out: 1, warnings: 0 });
    const upd = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 1, left_out_rows: [2] })).cards[0];
    w.approve(upd);
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.left_out).toEqual([{ row: 2, reason: 'left out by you' }]);
    expect(c2.links).toHaveLength(8);
    expect(c2.links[0]).toEqual({ row: 1, tag: 'T1', group: 'Herd' });
    expect(c2.counts).toEqual({ to_add: 8, already: 0, left_out: 1, warnings: 0 });
    const node = renderRowCard(c2, { operationId: OP, api: {}, newKey: () => 'k' });
    expect(node.textContent).toContain('tag T1 → Herd');
    expect(node.querySelector('[data-testid="guided-rowcard-counts"]').textContent).toContain('8 to add · 0 already in GTHO · 1 left out');

    const s = await world(herdFile(4));
    await s.actions.upload_mapping_confirm(s.ctx, { mapping_id: MAP, hash: s.hash });
    const m = (await s.actions.upload_update_card(s.ctx, { mapping_id: MAP, hash: s.hash, card: 2 })).cards[0];
    expect(m.left_out.map((r) => r.reason)).toEqual(['its animals card was not approved', 'its animals card was not approved', 'its animals card was not approved']);
    expect(m.counts).toEqual({ to_add: 0, already: 0, left_out: 3, warnings: 0 });
  });
});

describe('Re-review ruling 3: existing farm animals get a membership offer', () => {
  // herdFile: 10 animals, the last (row 10) names group North, which is not in the farm.
  const withExisting = async () => {
    const w = await world(herdFile(10));
    w.tables.animals.push({ id: 'a-t3', operation_id: OP, tag_num: 'T3', active: true, archived_at: null });
    return w;
  };

  it('an animal already in the farm is offered its membership, matched to the existing animal by tag', async () => {
    const w = await withExisting();
    const c1 = (await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash })).cards[0];
    expect(c1.already).toEqual([{ row: 3, reason: 'already in GTHO' }]);
    expect(c1.total_cards).toBe(2);
    w.approve(c1);
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.include_rows).toContain(3);
    expect(c2.include_rows).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const sent = previews.get(c2.preview.preview_id);
    const row3 = sent.rows[c2.include_rows.indexOf(3)];
    expect(row3.animal_id).toBe('a-t3');
    expect(c2.links.find((l) => l.row === 3)).toEqual({ row: 3, tag: 'T3', group: 'Herd' });
  });

  it('an existing animal already in that group is listed as already in GTHO, not offered twice', async () => {
    const w = await withExisting();
    w.tables.animal_group_memberships.push({ operation_id: OP, animal_id: 'a-t3', group_id: 'g-herd' });
    const c1 = (await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash })).cards[0];
    w.approve(c1);
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.include_rows).not.toContain(3);
    expect(c2.already).toEqual([{ row: 3, reason: 'already in GTHO' }]);
    expect(c2.counts.already).toBe(1);
  });

  it('after the animals card is skipped, an existing animal still gets its membership; the new ones do not', async () => {
    const w = await withExisting();
    await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash });
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.include_rows).toEqual([3]);
    expect(previews.get(c2.preview.preview_id).rows[0].animal_id).toBe('a-t3');
    expect(c2.left_out.every((r) => r.reason === 'its animals card was not approved')).toBe(true);
    expect(c2.left_out).toHaveLength(8);
  });

  it('two farm animals sharing a tag: the membership is left out with "tag not unique"', async () => {
    const w = await withExisting();
    w.tables.animals.push({ id: 'a-t3b', operation_id: OP, tag_num: 't3 ', active: true, archived_at: null });
    const c1 = (await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash })).cards[0];
    w.approve(c1);
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.include_rows).not.toContain(3);
    expect(c2.left_out).toContainEqual({ row: 3, reason: 'tag not unique' });
  });

  it('a v1 plan saved before these rulings (no card_of, no existing_rows) still builds its cards', async () => {
    const w = await world(herdFile(10));
    const c1 = (await w.actions.upload_mapping_confirm(w.ctx, { mapping_id: MAP, hash: w.hash })).cards[0];
    const m = w.tables.onboarding_file_mappings[0];
    const old = { ...m.plan };
    delete old.card_of;
    delete old.existing_rows;
    expect(m.plan.card_of).toBeDefined();
    m.plan = old;
    w.approve(c1);
    const c2 = (await w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).cards[0];
    expect(c2.kind).toBe('memberships');
    expect(c2.include_rows).toHaveLength(9);
    m.plan = { ...old, v: 2 };
    await expect(w.actions.upload_update_card(w.ctx, { mapping_id: MAP, hash: w.hash, card: 2 })).rejects.toMatchObject({ code: 'mapping-stale' });
  });

  it('ruling 1: only counts go to the model; the mapping totals ride on the browser event only', async () => {
    const w = await world(groupsFile(3));
    const tools = createUploadTools({ ownerDb: w.ctx.ownerDb, storage: w.storage, session: w.ctx.row, limits: { spreadsheetRows: 2000 }, randomUUID: uuid });
    const out = await tools.run('propose_upload_mapping', { file_id: FILE, table: 'groups', columns: [{ source: 'Name', field: 'name' }] }, { db: w.ctx.ownerDb });
    expect(out.event.totals).toEqual({ to_add: 3, already: 0, left_out: 0, warnings: 0 });
    expect(out.envelope.result.totals).toBeUndefined();
    expect(JSON.stringify(out.envelope.result)).not.toContain('G1');
  });
});
