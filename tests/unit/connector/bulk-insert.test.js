/**
 * @file #437 PR D Phase 1a — onboarding-only bulk_insert, caps keyed by tool, source_document
 * tagging and the trimmed preview. Brief: session_briefs/ONBOARDING_PR_D_2026-12-06.md §3.6,
 * §4 T34–T36, T39, T55 and the S0 rulings in §12 (2026-12-06 ~8:10 PM ET).
 *
 * Success paths mock the compiled ceiling to 65 so an onboarding farm at stamp 65 is not
 * schema_ahead (065 is now released at 65; the mock pins it). Synthetic ids only.
 * The SQL side (CHECKs, set-based apply, row naming, G1, G5) is tests/sql/run-onboarding-pr-d-065.mjs.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, RELEASED_SCHEMA_VERSION: 65 };
});

import {
  runToolCall, runOnboardingApprove, TOOL_DEFS, TOOL_NAMES, ONBOARDING_TOOL_DEFS, ONBOARDING_TOOL_NAMES, UnknownToolError,
} from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import {
  canonicalJson, TOOL_LIMITS, BULK_INSERT_TABLES, BULK_PREVIEW_PAGE_ROWS, BULK_PREVIEW_MAX_ISSUES,
} from '../../../src/features/connector/server/writes.js';
import {
  createFakeSupabase, writeBegin, botJwt, OP_A, TOKEN_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const SESSION = '00000000-0000-4000-8000-00000000a901';
const onboardingBegin = (overrides = {}) => writeBegin({
  schema_version: 65,
  connection: { ...writeBegin().connection, kind: 'onboarding', client: 'gtho_hosted', label: 'Onboarding' },
  onboarding_session: { id: SESSION, expires_at: '2026-12-13T12:00:00Z' },
  ...overrides,
});
const PREVIEW_ID_1 = 'gtp_preview-0001-AbCdEf';
const dbFor = (fake) => createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
const onb = (fake, name, args) => runToolCall({ name, args: { intent: 'import the herd', ...args }, db: dbFor(fake), now: () => 1_000, surface: 'onboarding' });
/** The farmer's Approve (gtho-onboarding's owner-only action), the only save on an onboarding connection. */
const approve = (fake, previewId, idempotencyKey) => runOnboardingApprove({ previewId, idempotencyKey, db: dbFor(fake), now: () => 1_000 });
const rpcNames = (fake) => fake.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/')).map((r) => r.path.split('/').pop());
const rpcBody = (fake, name) => fake.requests.find((r) => r.path === `/rest/v1/rpc/${name}`)?.body;
const errorOf = (out) => out.envelope.error;
const resultOf = (out) => out.envelope.result;

/** 400 dairy head, as in the S0 fixture: tag, name, sex, notes, birth date. */
function dairyHerd(count = 400) {
  return Array.from({ length: count }, (_, i) => ({
    tag_num: `D${String(i + 1).padStart(4, '0')}`,
    name: `Cow ${i + 1}`,
    sex: 'female',
    eid: `8400030${String(10000000 + i)}`,
    notes: 'Holstein, registered, from the spring herd sheet',
    birth_date: `20${String(18 + (i % 6)).padStart(2, '0')}-0${(i % 9) + 1}-1${i % 9}`,
  }));
}

describe('surfaces', () => {
  it('bulk_insert is never listed or accepted on the MCP connector surface', async () => {
    expect(TOOL_NAMES).not.toContain('bulk_insert');
    expect(TOOL_DEFS.map((d) => d.name)).not.toContain('bulk_insert');
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    await expect(runToolCall({ name: 'bulk_insert', args: { intent: 'x' }, db: dbFor(fake) })).rejects.toBeInstanceOf(UnknownToolError);
    expect(fake.requests).toHaveLength(0);
  });

  it('the onboarding surface adds bulk_insert and requires source_document on saves', () => {
    expect(ONBOARDING_TOOL_NAMES).toContain('bulk_insert');
    const by = Object.fromEntries(ONBOARDING_TOOL_DEFS.map((d) => [d.name, d]));
    expect(by.bulk_insert.inputSchema.properties.table.enum).toEqual([...BULK_INSERT_TABLES]);
    expect(by.bulk_insert.inputSchema.properties.rows.maxItems).toBe(400);
    for (const name of ['insert', 'update', 'archive', 'bulk_insert', 'file_feedback']) {
      expect(by[name].inputSchema.required).toContain('source_document');
      expect(by[name].inputSchema.properties.source_document.maxLength).toBe(120);
    }
    // The MCP defs are unchanged: no source_document, insert stays 200.
    const mcp = Object.fromEntries(TOOL_DEFS.map((d) => [d.name, d]));
    expect(mcp.insert.inputSchema.properties.source_document).toBeUndefined();
    expect(mcp.insert.inputSchema.properties.rows.maxItems).toBe(200);
  });

  it('caps are keyed by tool (S0 ruling 4)', () => {
    expect(TOOL_LIMITS.bulk_insert).toEqual({ rows: 400, payloadBytes: 1048576 });
    for (const t of ['insert', 'update', 'archive']) expect(TOOL_LIMITS[t]).toEqual({ rows: 200, payloadBytes: 262144 });
    expect(BULK_INSERT_TABLES).toEqual(['locations', 'groups', 'animal_classes', 'animals', 'animal_group_memberships', 'feed_types', 'forage_types', 'batches', 'batch_location_balances', 'batch_moves']);
  });
});

describe('bulk_insert refusals before a token', () => {
  it('a farm assistant connection gets not_onboarding', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 65 }) });
    const out = await onb(fake, 'bulk_insert', { table: 'animals', source_document: 'Herd.xlsx', rows: dairyHerd(2) });
    expect(errorOf(out).code).toBe('not_onboarding');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('an onboarding farm below stamp 65 is writes_not_enabled', async () => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin({ schema_version: 64 }) });
    const out = await onb(fake, 'bulk_insert', { table: 'animals', source_document: 'Herd.xlsx', rows: dairyHerd(2) });
    expect(errorOf(out).code).toBe('writes_not_enabled');
  });

  it('a table outside Q-D6 is table_not_allowed; a look-only login is look_only', async () => {
    let fake = createFakeSupabase({ begin: () => onboardingBegin() });
    let out = await onb(fake, 'bulk_insert', { table: 'events', source_document: 'Herd.xlsx', rows: [{}] });
    expect(errorOf(out).code).toBe('table_not_allowed');
    fake = createFakeSupabase({ begin: () => onboardingBegin({ connection: { ...onboardingBegin().connection, access_level: 'look_only' } }) });
    out = await onb(fake, 'bulk_insert', { table: 'animals', source_document: 'Herd.xlsx', rows: dairyHerd(2) });
    expect(errorOf(out).code).toBe('look_only');
  });

  it('T39: source_document missing, blank or over 120 characters is validation', async () => {
    for (const source of [undefined, '   ', 'x'.repeat(121)]) {
      const fake = createFakeSupabase({ begin: () => onboardingBegin() });
      const out = await onb(fake, 'bulk_insert', { table: 'animals', source_document: source, rows: dairyHerd(2) });
      expect(errorOf(out).code).toBe('validation');
      expect(errorOf(out).message).toMatch(/source_document/);
      expect(rpcNames(fake)).not.toContain('connector_issue_confirm_token');
    }
  });

  it('T36: 401 rows is too_large with no token', async () => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    const out = await onb(fake, 'bulk_insert', { table: 'animals', source_document: 'Herd.xlsx', rows: dairyHerd(401) });
    expect(errorOf(out).code).toBe('too_large');
    expect(rpcNames(fake)).not.toContain('connector_issue_confirm_token');
  });

  it('T36 / T55: a blocking error on any row refuses the whole preview with row numbers', async () => {
    const herd = dairyHerd(400);
    herd[136].sex = '';
    herd[299].sex = 7;
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    const out = await onb(fake, 'bulk_insert', { table: 'animals', source_document: 'Herd.xlsx', rows: herd });
    const err = errorOf(out);
    expect(err.code).toBe('validation');
    expect(err.message).toBe('2 of 400 rows have problems. Nothing was saved.');
    expect(err.counts).toMatchObject({ rows: 400, to_add: 0, rows_with_errors: 2 });
    expect(err.errors.map((e) => e.row)).toEqual([137, 300]);
    expect(err.errors[0]).toMatchObject({ column: 'sex' });
    expect(rpcNames(fake)).not.toContain('connector_issue_confirm_token');
  });

  it('§13 ruling 4: the model gets at most 50 per-row errors plus the exact total', async () => {
    expect(BULK_PREVIEW_MAX_ISSUES).toBe(50);
    const herd = dairyHerd(400);
    for (let i = 0; i < 120; i++) herd[i * 3].sex = '';
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    const err = errorOf(await onb(fake, 'bulk_insert', { table: 'animals', source_document: 'Herd.xlsx', rows: herd }));
    expect(err.errors).toHaveLength(50);
    expect(err.errors_total).toBe(120);
    expect(err.errors_truncated).toBe(true);
    expect(err.counts).toMatchObject({ rows_with_errors: 120, errors: 120 });
    expect(err.errors.at(-1).row).toBe(148);
  });
});

describe('T55: a 400-row dairy preview and commit', () => {
  it('issues one bulk_insert token for 400 rows over 256 KiB, and the reply is trimmed to counts, a page and errors', async () => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin(), issue: () => ({ preview_id: PREVIEW_ID_1, token_hint: 'preview-', expires_at: '2026-12-04T12:10:00Z', token_id: 'tid-1' }) });
    const started = performance.now();
    const out = await onb(fake, 'bulk_insert', { table: 'animals', source_document: ' Herd   sheet.xlsx ', rows: dairyHerd(400) });
    const ms = performance.now() - started;
    expect(out.isError).toBe(false);
    const issue = rpcBody(fake, 'connector_issue_confirm_token');
    expect(issue).toMatchObject({ p_tool: 'bulk_insert', p_target_table: 'animals', p_row_count: 400, p_source_document: 'Herd sheet.xlsx' });
    expect(issue.p_payload.rows).toHaveLength(400);
    expect(issue.p_payload.source_document).toBe('Herd sheet.xlsx');
    const stored = new TextEncoder().encode(canonicalJson(issue.p_payload)).length;
    expect(stored).toBeGreaterThan(262144);
    expect(stored).toBeLessThanOrEqual(1048576);
    const result = resultOf(out);
    expect(result).toMatchObject({
      tool: 'bulk_insert', table: 'animals', source_document: 'Herd sheet.xlsx',
      counts: { rows: 400, to_add: 400, rows_with_errors: 0, errors: 0 },
      page: 1, page_size: BULK_PREVIEW_PAGE_ROWS, total_pages: 16, errors: [], preview_id: PREVIEW_ID_1,
    });
    // §14 ruling 5: an onboarding reply names the preview by id and carries no confirm token.
    expect(result).not.toHaveProperty('token');
    // §14 ruling 6: the markers go beside the token, one per row, outside the hashed payload.
    expect(issue.p_preview_markers).toHaveLength(400);
    expect(issue.p_preview_markers[0]).toEqual({ defaulted: result.rows[0].defaulted, left_blank: result.rows[0].left_blank });
    expect(JSON.stringify(issue.p_payload)).not.toContain('left_blank');
    expect(result.rows).toHaveLength(BULK_PREVIEW_PAGE_ROWS);
    expect(result.rows[0].row).toBe(1);
    expect(result.rows[0].after.tag_num).toBe('D0001');
    const replyBytes = JSON.stringify(out.envelope).length;
    expect(replyBytes).toBeLessThan(stored / 5);
    // Preview CPU for 400 rows (fake network): well inside the function's budget.
    expect(ms).toBeLessThan(2000);
  });

  it("the farmer's Approve applies the stored rows with op bulk_insert and reports 400 saved", async () => {
    const rows = dairyHerd(400).map((r, i) => ({ id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, before: null, after: { ...r, operation_id: OP_A } }));
    const payload = { operation_id: OP_A, actor_user_id: null, tool: 'bulk_insert', table: 'animals', source_document: 'Herd.xlsx', rows, read_versions: {} };
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(payload)))
      .then((b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join(''));
    const fake = createFakeSupabase({
      begin: () => onboardingBegin(),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, tool: 'bulk_insert', target_table: 'animals', payload, payload_hash: hash, read_versions: {} }),
    });
    const out = await approve(fake, PREVIEW_ID_1, 'idem-bulk-0001');
    expect(out.isError).toBe(false);
    const apply = rpcBody(fake, 'connector_apply_rows');
    expect(apply).toMatchObject({ p_op: 'bulk_insert', p_table: 'animals' });
    expect(apply.p_rows).toHaveLength(400);
    expect(resultOf(out)).toMatchObject({ status: 'committed', tool: 'bulk_insert', row_count: 400, label: 'Insert 400 animals' });
    // §14 ruling 5: committed by preview id (065 consume looks it up by its hash); only its hint is stored.
    expect(rpcBody(fake, 'connector_consume_confirm_token').p_token).toBe(PREVIEW_ID_1);
    expect(rpcBody(fake, 'connector_begin_call')).toMatchObject({ p_tool: 'commit', p_args: { idempotency_key: 'idem-bulk-0001', token_hint: 'preview-' } });
  });

  it.each([
    ['a preview id', { preview_id: PREVIEW_ID_1, idempotency_key: 'idem-bulk-0003' }],
    ['a raw token', { token: 'gtc_RawConfirmToken-0001', idempotency_key: 'idem-bulk-0003' }],
  ])('the onboarding tool surface refuses commit with %s before any request (§14 ruling 5, Design B1)', async (_label, args) => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    await expect(onb(fake, 'commit', args)).rejects.toBeInstanceOf(UnknownToolError);
    expect(fake.requests).toHaveLength(0);
  });

  it('Approve on a farm-assistant connection is refused before any consume', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin() });
    const out = await approve(fake, PREVIEW_ID_1, 'idem-bulk-0004');
    expect(out.isError).toBe(true);
    expect(rpcNames(fake)).not.toContain('connector_consume_confirm_token');
  });

  it('a database refusal fails the whole call and names the row', async () => {
    const rows = [{ id: '00000000-0000-4000-8000-000000000001', before: null, after: { sex: 'female' } }];
    const payload = { operation_id: OP_A, actor_user_id: null, tool: 'bulk_insert', table: 'animals', source_document: 'Herd.xlsx', rows, read_versions: {} };
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(payload)))
      .then((b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join(''));
    const finishes = [];
    const fake = createFakeSupabase({
      begin: () => onboardingBegin(),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, tool: 'bulk_insert', target_table: 'animals', payload, payload_hash: hash, read_versions: {} }),
      apply: () => new Response(JSON.stringify({ code: '23503', message: 'connector-bulk-row 250: insert or update on table "animals" violates foreign key constraint "animals_class_id_fkey"' }), { status: 409, headers: { 'Content-Type': 'application/json' } }),
      finishCommit: (body) => { finishes.push(body); },
    });
    const out = await approve(fake, PREVIEW_ID_1, 'idem-bulk-0002');
    expect(errorOf(out)).toMatchObject({ code: 'validation', message: 'Row 250 was refused by the database. Nothing was saved.', row: 250 });
    expect(errorOf(out).reason).toBe('insert or update on table "animals" violates foreign key constraint "animals_class_id_fkey"');
    expect(finishes.map((f) => f.p_status)).toEqual(['failed']);
  });
});

describe('source_document on onboarding insert / update / archive (§3.6)', () => {
  it('onboarding insert sends p_source_document; a farm assistant insert does not', async () => {
    let fake = createFakeSupabase({ begin: () => onboardingBegin() });
    let out = await onb(fake, 'insert', { table: 'locations', rows: [{ name: 'North paddock', type: 'land' }] });
    expect(errorOf(out).code).toBe('validation');
    fake = createFakeSupabase({ begin: () => onboardingBegin() });
    out = await onb(fake, 'insert', { table: 'locations', source_document: 'typed in chat', rows: [{ name: 'North paddock', type: 'land' }] });
    expect(out.isError).toBe(false);
    expect(rpcBody(fake, 'connector_issue_confirm_token').p_source_document).toBe('typed in chat');
    fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 65 }) });
    out = await runToolCall({ name: 'insert', args: { intent: 'x', table: 'locations', source_document: 'ignored', rows: [{ name: 'North paddock', type: 'land' }] }, db: dbFor(fake), now: () => 1 });
    expect(out.isError).toBe(false);
    expect(rpcBody(fake, 'connector_issue_confirm_token')).not.toHaveProperty('p_source_document');
  });

  it('the context reply shows the bulk_insert row cap only to an onboarding login', async () => {
    let fake = createFakeSupabase({ begin: () => onboardingBegin() });
    let out = await onb(fake, 'context', {});
    expect(resultOf(out).limits.bulk_insert_rows).toBe(400);
    fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 65 }) });
    out = await runToolCall({ name: 'context', args: { intent: 'x' }, db: dbFor(fake), now: () => 1 });
    expect(resultOf(out).limits).not.toHaveProperty('bulk_insert_rows');
  });
});

describe('placements (D3-M1 §15.5, feed-locations §7.2): the per-place stock sum is what is left (review W1)', () => {
  const B1 = '00000000-0000-4000-8000-0000000000b1';
  const L1 = '00000000-0000-4000-8000-0000000000c1';
  const L2 = '00000000-0000-4000-8000-0000000000c2';
  const tables = () => ({
    batches: [{ id: B1, operation_id: OP_A, remaining: 6, archived: false }],
    locations: [{ id: L1, operation_id: OP_A, archived: false }, { id: L2, operation_id: OP_A, archived: true }],
    batch_location_balances: [],
  });
  const run = (rows, table = 'batch_location_balances', t = tables()) => onb(createFakeSupabase({ begin: () => onboardingBegin(), tables: t }), 'bulk_insert', { table, source_document: 'feed.csv rows 1–1', rows });
  const messages = (out) => JSON.stringify(out.envelope);

  it('a balance below or above what is left is refused with the sum; the exact amount passes', async () => {
    const low = await run([{ batch_id: B1, location_id: L1, quantity: 5 }]);
    expect(low.isError).toBe(true);
    expect(messages(low)).toContain("Quantities at each place must add up to what's left: 5 of 6.");
    const high = await run([{ batch_id: B1, location_id: L1, quantity: 7 }]);
    expect(messages(high)).toContain("must add up to what's left: 7 of 6.");
    const ok = await run([{ batch_id: B1, location_id: L1, quantity: 6 }]);
    expect(messages(ok)).not.toContain("must add up to what's left");
  });

  it('an archived place and an existing balance at that place are refused', async () => {
    expect(messages(await run([{ batch_id: B1, location_id: L2, quantity: 6 }]))).toContain('That location is archived.');
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 6, operation_id: OP_A });
    expect(messages(await run([{ batch_id: B1, location_id: L1, quantity: 0 }], 'batch_location_balances', t))).toContain('That batch already has a quantity at that place.');
  });

  it('a first move must come from nowhere and match the balance', async () => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 6, operation_id: OP_A });
    const bad = await run([{ batch_id: B1, from_location_id: L2, to_location_id: L1, quantity: 5, moved_at: '2026-12-13' }], 'batch_moves', t);
    expect(messages(bad)).toContain('comes from nowhere');
    expect(messages(bad)).toContain('must match the quantity at that place');
  });
});

describe('D2 (feed-locations brief 7.2, Tim Q-L4 B): bot-made batches are placed by a second approval', () => {
  const OP_B = '00000000-0000-4000-8000-0000000000b2';
  const B1 = '00000000-0000-4000-8000-0000000000b1';
  const B2 = '00000000-0000-4000-8000-0000000000b2';
  const BX = '00000000-0000-4000-8000-0000000000b9';
  const L1 = '00000000-0000-4000-8000-0000000000c1';
  const L2 = '00000000-0000-4000-8000-0000000000c2';
  const L3 = '00000000-0000-4000-8000-0000000000c3';
  const LX = '00000000-0000-4000-8000-0000000000c9';
  const tables = () => ({
    batches: [
      { id: B1, operation_id: OP_A, remaining: 6, archived: false, purchase_date: '2026-11-20' },
      { id: B2, operation_id: OP_A, remaining: 10, archived: true, purchase_date: null },
      { id: BX, operation_id: OP_B, remaining: 6, archived: false, purchase_date: null },
    ],
    locations: [
      { id: L1, operation_id: OP_A, archived: false },
      { id: L2, operation_id: OP_A, archived: true },
      { id: L3, operation_id: OP_A, archived: false },
      { id: LX, operation_id: OP_B, archived: false },
    ],
    batch_location_balances: [],
    operations: [{ id: OP_A, timezone: 'America/New_York' }],
  });
  const run = (table, rows, t = tables(), nowMs = 1_000) => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin(), tables: t });
    return runToolCall({ name: 'bulk_insert', args: { intent: 'place the hay', table, source_document: 'chat', rows }, db: dbFor(fake), now: () => nowMs, surface: 'onboarding' }).then((out) => ({ out, fake }));
  };
  const text = (out) => JSON.stringify(out.envelope);
  const issued = (fake) => rpcBody(fake, 'connector_issue_confirm_token');

  it('the onboarding tool lists both placement tables; the farm assistant surface still has no bulk_insert', () => {
    const def = ONBOARDING_TOOL_DEFS.find((d) => d.name === 'bulk_insert');
    expect(def.inputSchema.properties.table.enum.slice(-2)).toEqual(['batch_location_balances', 'batch_moves']);
    expect(def.description).toContain('batch_location_balances, batch_moves');
    expect(TOOL_NAMES).not.toContain('bulk_insert');
  });

  it('the second approval: balances split across places add up to what is left and issue one token', async () => {
    const { out, fake } = await run('batch_location_balances', [
      { batch_id: B1, location_id: L1, quantity: 2 }, { batch_id: B1, location_id: L3, quantity: 4 },
    ]);
    expect(out.isError).toBe(false);
    expect(resultOf(out)).toMatchObject({ table: 'batch_location_balances', counts: { rows: 2, to_add: 2, errors: 0 } });
    expect(issued(fake)).toMatchObject({ p_tool: 'bulk_insert', p_target_table: 'batch_location_balances', p_row_count: 2 });
    expect(rpcNames(fake).filter((n) => n === 'connector_issue_confirm_token')).toHaveLength(1);
  });

  it('stock already placed counts toward the sum (a later call can add the rest)', async () => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 2, operation_id: OP_A });
    expect((await run('batch_location_balances', [{ batch_id: B1, location_id: L3, quantity: 4 }], t)).out.isError).toBe(false);
    const short = await run('batch_location_balances', [{ batch_id: B1, location_id: L3, quantity: 3 }], t);
    expect(text(short.out)).toContain("Quantities at each place must add up to what's left: 5 of 6.");
  });

  it.each([
    ['an archived batch', 'batch_location_balances', { batch_id: B2, location_id: L1, quantity: 10 }, 'That batch is archived.'],
    ['a batch of another farm', 'batch_location_balances', { batch_id: BX, location_id: L1, quantity: 6 }, 'No such batch on this farm.'],
    ['a location of another farm', 'batch_location_balances', { batch_id: B1, location_id: LX, quantity: 6 }, 'No such location on this farm.'],
    ['an archived location', 'batch_location_balances', { batch_id: B1, location_id: L2, quantity: 6 }, 'That location is archived.'],
    ['a negative quantity', 'batch_location_balances', { batch_id: B1, location_id: L1, quantity: -1 }, 'Quantity must be 0 or more.'],
    ['a move to a location of another farm', 'batch_moves', { batch_id: B1, from_location_id: null, to_location_id: LX, quantity: 6, moved_at: '2026-12-13' }, 'No such location on this farm.'],
    ['a move of 0', 'batch_moves', { batch_id: B1, from_location_id: null, to_location_id: L1, quantity: 0, moved_at: '2026-12-13' }, 'Quantity must be more than 0.'],
  ])('%s refuses the whole preview: no token, nothing saved', async (_name, table, bad, message) => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 6, operation_id: OP_A });
    const good = table === 'batch_moves'
      ? { batch_id: B1, from_location_id: null, to_location_id: L1, quantity: 6, moved_at: '2026-12-13' }
      : { batch_id: B1, location_id: L3, quantity: 0 };
    const { out, fake } = await run(table, [good, bad], t);
    expect(out.isError).toBe(true);
    expect(text(out)).toContain(message);
    expect(errorOf(out).errors.some((e) => e.row === 2 && e.message === message)).toBe(true);
    expect(rpcNames(fake)).not.toContain('connector_issue_confirm_token');
    expect(rpcNames(fake)).not.toContain('connector_apply_rows');
  });

  it('a duplicate (batch, place) inside the saved stock is refused with row numbers', async () => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 6, operation_id: OP_A });
    const { out } = await run('batch_location_balances', [{ batch_id: B1, location_id: L1, quantity: 0 }], t);
    expect(errorOf(out).errors).toEqual([{ row: 1, column: 'location_id', message: 'That batch already has a quantity at that place.' }]);
  });

  it('a first-placement move matching its balance passes; a different quantity or place does not', async () => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 6, operation_id: OP_A });
    const ok = await run('batch_moves', [{ batch_id: B1, from_location_id: null, to_location_id: L1, quantity: 6, moved_at: '2026-12-13' }], t);
    expect(ok.out.isError).toBe(false);
    expect(issued(ok.fake)).toMatchObject({ p_target_table: 'batch_moves', p_row_count: 1 });
    const wrongQty = await run('batch_moves', [{ batch_id: B1, to_location_id: L1, quantity: 5, moved_at: '2026-12-13' }], t);
    expect(text(wrongQty.out)).toContain('must match the quantity at that place');
    const wrongPlace = await run('batch_moves', [{ batch_id: B1, to_location_id: L3, quantity: 6, moved_at: '2026-12-13' }], t);
    expect(text(wrongPlace.out)).toContain('must match the quantity at that place');
  });

  it("a move with no date is dated the batch's purchase date; a named date is kept", async () => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 6, operation_id: OP_A });
    const { out, fake } = await run('batch_moves', [{ batch_id: B1, to_location_id: L1, quantity: 6 }], t);
    expect(out.isError).toBe(false);
    expect(issued(fake).p_payload.rows[0].after.moved_at).toBe('2026-11-20');
    expect(resultOf(out).rows[0].defaulted).toContainEqual({ column: 'moved_at', value: '2026-11-20', source: 'batch purchase date' });
    expect(issued(fake).p_preview_markers[0].defaulted).toContainEqual({ column: 'moved_at', value: '2026-11-20', source: 'batch purchase date' });
    const named = await run('batch_moves', [{ batch_id: B1, to_location_id: L1, quantity: 6, moved_at: '2026-12-01' }], t);
    expect(issued(named.fake).p_payload.rows[0].after.moved_at).toBe('2026-12-01');
    expect(resultOf(named.out).rows[0].defaulted.map((d) => d.column)).not.toContain('moved_at');
  });

  it('with no purchase date a move is dated the farm\'s today in the farm zone', async () => {
    const t = tables();
    t.batches[0].purchase_date = null;
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 6, operation_id: OP_A });
    // 2026-12-14 03:30 UTC is still Dec 13 in New York.
    const { out, fake } = await run('batch_moves', [{ batch_id: B1, to_location_id: L1, quantity: 6 }], t, Date.UTC(2026, 11, 14, 3, 30));
    expect(out.isError).toBe(false);
    expect(issued(fake).p_payload.rows[0].after.moved_at).toBe('2026-12-13');
    expect(resultOf(out).rows[0].defaulted).toContainEqual({ column: 'moved_at', value: '2026-12-13', source: 'farm today' });
    t.operations[0].timezone = 'Pacific/Auckland';
    const nz = await run('batch_moves', [{ batch_id: B1, to_location_id: L1, quantity: 6 }], t, Date.UTC(2026, 11, 14, 3, 30));
    expect(issued(nz.fake).p_payload.rows[0].after.moved_at).toBe('2026-12-14');
  });

  it('the generic insert keeps the entity default for a missing date (the purchase date is bulk_insert only)', async () => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 6, operation_id: OP_A });
    const fake = createFakeSupabase({ begin: () => onboardingBegin(), tables: t });
    const out = await runToolCall({ name: 'insert', args: { intent: 'place hay', table: 'batch_moves', source_document: 'chat', rows: [{ batch_id: B1, to_location_id: L1, quantity: 6 }] }, db: dbFor(fake), now: () => 1_000, surface: 'onboarding' });
    expect(out.isError).toBe(false);
    const moved = issued(fake).p_payload.rows[0].after.moved_at;
    expect(moved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(moved).not.toBe('2026-11-20');
  });
});

describe('D2 review (PR #744): server names on placement preview rows, and the two surviving nits', () => {
  const OP_B = '00000000-0000-4000-8000-0000000000b2';
  const B1 = '00000000-0000-4000-8000-0000000000b1';
  const BX = '00000000-0000-4000-8000-0000000000b9';
  const L1 = '00000000-0000-4000-8000-0000000000c1';
  const L3 = '00000000-0000-4000-8000-0000000000c3';
  const tables = () => ({
    batches: [
      { id: B1, operation_id: OP_A, name: 'Orchard grass 2026', remaining: 6, archived: false, purchase_date: '2026-11-20' },
      { id: BX, operation_id: OP_B, name: 'Other farm hay', remaining: 6, archived: false, purchase_date: '2026-10-01' },
    ],
    locations: [
      { id: L1, operation_id: OP_A, name: 'Hay barn', archived: false },
      { id: L3, operation_id: OP_A, name: 'Field pad', archived: false },
    ],
    batch_location_balances: [],
    operations: [{ id: OP_A, timezone: 'America/New_York' }],
  });
  const run = (table, rows, t = tables()) => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin(), tables: t });
    return runToolCall({ name: 'bulk_insert', args: { intent: 'place the hay', table, source_document: 'chat', rows }, db: dbFor(fake), now: () => Date.UTC(2026, 11, 14, 17, 0), surface: 'onboarding' }).then((out) => ({ out, fake }));
  };
  const issued = (fake) => rpcBody(fake, 'connector_issue_confirm_token');

  it('balance rows carry names { batch, location } beside defaulted / left_blank; after and the token payload have none', async () => {
    const { out, fake } = await run('batch_location_balances', [{ batch_id: B1, location_id: L1, quantity: 2 }, { batch_id: B1, location_id: L3, quantity: 4 }]);
    expect(out.isError).toBe(false);
    expect(resultOf(out).rows.map((r) => r.names)).toEqual([
      { batch: 'Orchard grass 2026', location: 'Hay barn' },
      { batch: 'Orchard grass 2026', location: 'Field pad' },
    ]);
    for (const r of resultOf(out).rows) expect(r.after).not.toHaveProperty('names');
    expect(JSON.stringify(issued(fake).p_payload)).not.toContain('names');
    expect(JSON.stringify(issued(fake).p_payload)).not.toContain('Orchard grass 2026');
    expect(JSON.stringify(issued(fake).p_preview_markers ?? null)).not.toContain('Orchard grass 2026');
  });

  it('move rows carry the batch name and the to-place name', async () => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L3, quantity: 6, operation_id: OP_A });
    const { out } = await run('batch_moves', [{ batch_id: B1, to_location_id: L3, quantity: 6 }], t);
    expect(out.isError).toBe(false);
    expect(resultOf(out).rows[0].names).toEqual({ batch: 'Orchard grass 2026', location: 'Field pad' });
  });

  it('other tables get no names field', async () => {
    const { out } = await run('locations', [{ name: 'North paddock', type: 'land' }]);
    expect(out.isError).toBe(false);
    expect(resultOf(out).rows[0]).not.toHaveProperty('names');
  });

  it('nit: a sum short by 0.3 is refused', async () => {
    const { out, fake } = await run('batch_location_balances', [{ batch_id: B1, location_id: L1, quantity: 5.7 }]);
    expect(out.isError).toBe(true);
    expect(JSON.stringify(out.envelope)).toContain("Quantities at each place must add up to what's left: 5.7 of 6.");
    expect(rpcNames(fake)).not.toContain('connector_issue_confirm_token');
  });

  it('nit: the purchase-date lookup for the moved_at default is filtered to this farm', async () => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: B1, location_id: L1, quantity: 6, operation_id: OP_A });
    const { out, fake } = await run('batch_moves', [{ batch_id: B1, to_location_id: L1, quantity: 6 }], t);
    expect(out.isError).toBe(false);
    const lookups = fake.requests.filter((q) => q.method === 'GET' && String(q.url).includes('/rest/v1/batches') && String(q.url).includes('purchase_date'));
    expect(lookups.length).toBeGreaterThan(0);
    for (const q of lookups) expect(decodeURIComponent(String(q.url))).toContain('operation_id=eq.' + OP_A);
  });

  it("nit: another farm's batch with a purchase date is refused and its date is not used", async () => {
    const t = tables();
    t.batch_location_balances.push({ batch_id: BX, location_id: L1, quantity: 6, operation_id: OP_A });
    const { out, fake } = await run('batch_moves', [{ batch_id: BX, to_location_id: L1, quantity: 6 }], t);
    expect(out.isError).toBe(true);
    expect(JSON.stringify(out.envelope)).toContain('No such batch on this farm.');
    expect(rpcNames(fake)).not.toContain('connector_issue_confirm_token');
  });
});
