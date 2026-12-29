/**
 * OI-0355 F1–F3. Farm Assistant stock edits, first placement and stock delivery.
 * Brief: session_briefs/OI-0355_F1_F3_MCP_BATCH_ATOMICS_2026-12-23.md §7, §8, §9 items 1–4.
 * The atomics gate is flipped per test. This file does not pin the compiled ceiling.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const gate = vi.hoisted(() => ({ released: true }));
vi.mock('../../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, isConnectorBatchAtomicsReleased: () => gate.released };
});

import { runToolCall, TOOL_DEFS, ONBOARDING_TOOL_DEFS } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { TOOL_VERSION } from '../../../src/features/connector/server/config.js';
import { farmAssistantGuide } from '../../../src/features/connector/server/assistant-guide.js';
import { commitPreview, PREVIEW_NEXT_STEP, canonicalJson, sha256Hex } from '../../../src/features/connector/server/writes.js';
import {
  createFakeSupabase, writeBegin, botJwt, callerError,
  OP_A, CALL_A, TOKEN_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const BATCH = '00000000-0000-4000-8000-0000000000b1';
const OTHER = '00000000-0000-4000-8000-0000000000b2';
const YARD = '00000000-0000-4000-8000-0000000000c1';
const SHED = '00000000-0000-4000-8000-0000000000c2';
const NORTH = '00000000-0000-4000-8000-0000000000c3';
const EVENT = '00000000-0000-4000-8000-0000000000e1';
const SOURCE_EVENT = '00000000-0000-4000-8000-0000000000e2';
const DEST_EVENT = '00000000-0000-4000-8000-0000000000e3';
const FEED_TYPE = '00000000-0000-4000-8000-0000000000f1';
const BAL_ID = '00000000-0000-4000-8000-0000000000d1';
const MOVE_ID = '00000000-0000-4000-8000-0000000000d2';
const FEED_ID = '00000000-0000-4000-8000-0000000000d3';
const TEMPLATE = join(import.meta.dirname, '../../../bots/templates/gtho-farm-assistant');

const BALANCE_MSG = 'The amount stored at a place is changed by moving, feeding or adjusting the batch, not by editing it directly. To move feed, record a move between places. To correct an amount or fix a wrong move, use Adjust on the batch in the GTHO app.';
const MOVE_MSG = "A recorded move can't be edited. To undo a wrong move, move the feed back, or use Adjust on the batch in the GTHO app.";
const REMAINING_MSG = "What's left of a batch changes when feed is fed, moved or adjusted, not by editing it directly. To correct an amount, use Adjust on the batch in the GTHO app.";
const FEED_EDIT_MSG = "That feeding can't be changed this way. Change it in the GTHO app.";
const NOT_ENABLED = 'Placing or feeding stored feed through this assistant is not enabled on this farm yet.';
const ONBOARDING_INSERT = 'Preview inserting 1–200 rows into one table. Nothing is saved by you: the farmer reviews the preview and approves it in the app. To move stored feed from one place to another, insert one batch_moves row with from_location_id, to_location_id and quantity; GTHO updates the amounts at both places.';
const PLACE_SENTENCE = 'To place a batch that is not stored anywhere yet, insert one batch_moves row with the batch, to_location_id and quantity, and no from_location_id; GTHO records where it is stored.';
const FEED_SENTENCE = 'To feed a batch to a group, insert the event_feed_entries row; GTHO lowers the amount stored and what is left.';

const farm = () => writeBegin({ schema_version: 72 });
const onboarding = () => writeBegin({
  schema_version: 72,
  connection: { ...writeBegin().connection, kind: 'onboarding', client: 'gtho_hosted', label: 'Onboarding' },
  onboarding_session: { id: '00000000-0000-4000-8000-00000000a901', expires_at: '2026-12-23T18:00:00Z' },
});

const batchRow = (extra = {}) => ({
  id: BATCH, operation_id: OP_A, feed_type_id: FEED_TYPE, name: 'Orchard squares', unit: 'bales',
  quantity: 16, remaining: 16, archived: false, source: 'purchase', include_in_budget: true,
  purchase_date: '2026-11-20', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  ...extra,
});
const places = () => [
  { id: YARD, operation_id: OP_A, name: 'Yard', archived: false },
  { id: SHED, operation_id: OP_A, name: 'Shed', archived: false },
  { id: NORTH, operation_id: OP_A, name: 'North', archived: false },
];
const balance = (locationId, quantity, batchId = BATCH) => ({
  id: locationId === YARD ? BAL_ID : '00000000-0000-4000-8000-0000000000d9',
  operation_id: OP_A, batch_id: batchId, location_id: locationId, quantity,
});
function world({ batches, balances = [], remaining = 16 } = {}) {
  return {
    batches: batches ?? [batchRow({ remaining, quantity: remaining })],
    locations: places(),
    batch_location_balances: balances,
    events: [{ id: EVENT, operation_id: OP_A, notes: 'Cow-calf' }],
    operations: [{ id: OP_A, timezone: 'America/New_York' }],
  };
}

const dbFor = (fake) => createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
const text = (out) => JSON.stringify(out.envelope);
const rpcNames = (fake) => fake.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/')).map((r) => r.path.split('/').pop());
const rowOf = (out) => out.envelope.result.rows[0];
const storedOf = (fake) => fake.requests.find((r) => r.path.endsWith('/connector_issue_confirm_token')).body.p_payload.rows[0];

function issuedCommit(extra = {}) {
  let issued;
  return {
    issue: (body) => {
      issued = body;
      return { token: 'tok-atom', token_hint: 'tok-…', expires_at: '2026-12-23T18:00:00Z', token_id: TOKEN_A };
    },
    consume: () => ({
      status: 'ok', token_id: TOKEN_A, payload: issued.p_payload, payload_hash: issued.p_payload_hash,
      tool: issued.p_tool, target_table: issued.p_target_table,
    }),
    ...extra,
  };
}
const appliedOk = (body) => ({ row_count: body.p_rows.length, ids: body.p_rows.map((r) => r.id) });

function call(name, args, { tables = world(), begin = farm(), surface = 'connector', extra = {} } = {}) {
  const fake = createFakeSupabase({ begin: () => begin, tables, ...extra });
  return runToolCall({
    name, args: { intent: 'Record the feed', ...args }, db: dbFor(fake), surface,
    now: () => Date.UTC(2026, 11, 23, 15, 0),
  }).then((out) => ({ out, fake }));
}

const place = (extra = {}) => ({ batch_id: BATCH, to_location_id: YARD, quantity: 16, moved_at: '2026-12-21', ...extra });
const feeding = (extra = {}) => ({
  event_id: EVENT, batch_id: BATCH, location_id: NORTH, date: '2026-12-21', time: '08:00', quantity: 4, ...extra,
});
const feedBefore = (extra = {}) => ({
  id: FEED_ID, operation_id: OP_A, event_id: EVENT, batch_id: BATCH, location_id: NORTH,
  source_location_id: YARD, date: '2026-12-21', time: '08:00', quantity: 10, entry_type: 'delivery',
  source_event_id: null, kind: null, created_at: '2026-12-21T12:00:00Z', updated_at: '2026-12-21T12:00:00Z',
  ...extra,
});
const moveBefore = () => ({
  id: MOVE_ID, operation_id: OP_A, batch_id: BATCH, from_location_id: null, to_location_id: YARD,
  quantity: 16, moved_at: '2026-12-21', notes: null, created_at: '2026-12-21T12:00:00Z',
});

afterEach(() => { gate.released = true; });

describe('F1 direct stock edits (§9 item 1)', () => {
  it('refuses a farm-assistant edit of a balance, a move, or what is left, and still previews a name', async () => {
    const balanceEdit = await call('update', {
      table: 'batch_location_balances',
      rows: [{ id: BAL_ID, changes: { quantity: 1 } }],
    }, { tables: world({ balances: [balance(YARD, 16)] }) });
    expect(balanceEdit.out.isError).toBe(true);
    expect(balanceEdit.out.envelope.error.code).toBe('validation');
    expect(text(balanceEdit.out)).toContain(BALANCE_MSG);
    expect(rpcNames(balanceEdit.fake)).not.toContain('connector_issue_confirm_token');
    expect(balanceEdit.out.envelope.result?.token).toBeUndefined();

    const moveEdit = await call('update', {
      table: 'batch_moves', rows: [{ id: MOVE_ID, changes: { notes: 'wrong shed' } }],
    }, { tables: { ...world(), batch_moves: [moveBefore()] } });
    expect(moveEdit.out.envelope.error.code).toBe('validation');
    expect(text(moveEdit.out)).toContain(MOVE_MSG);
    expect(rpcNames(moveEdit.fake)).not.toContain('connector_issue_confirm_token');

    const sameRemaining = await call('update', {
      table: 'batches', rows: [{ id: BATCH, changes: { remaining: 16 } }],
    });
    expect(sameRemaining.out.envelope.error.code).toBe('validation');
    expect(text(sameRemaining.out)).toContain(REMAINING_MSG);
    expect(rpcNames(sameRemaining.fake)).not.toContain('connector_issue_confirm_token');

    const renamed = await call('update', {
      table: 'batches', rows: [{ id: BATCH, changes: { name: 'North squares' } }],
    });
    expect(renamed.out.isError, text(renamed.out)).toBe(false);
    expect(rowOf(renamed.out).after.name).toBe('North squares');
    expect(text(renamed.out)).not.toContain(REMAINING_MSG);
    expect(rowOf(renamed.out).after.remaining).toBe(16);
    expect(renamed.out.envelope.result.next_step).toBe(PREVIEW_NEXT_STEP);
  });

  it('leaves an onboarding update of those tables unchanged, with no next_step', async () => {
    const cases = [
      ['batch_location_balances', { id: BAL_ID, changes: { quantity: 1 } }, { ...world({ balances: [balance(YARD, 16)] }), batch_location_balances: [balance(YARD, 16)] }, BALANCE_MSG],
      ['batch_moves', { id: MOVE_ID, changes: { notes: 'kept' } }, { ...world(), batch_moves: [moveBefore()] }, MOVE_MSG],
      ['batches', { id: BATCH, changes: { remaining: 10 } }, world(), REMAINING_MSG],
    ];
    for (const [table, row, tables, message] of cases) {
      const { out } = await call('update', {
        table, source_document: 'typed in chat', rows: [row],
      }, { tables, begin: onboarding(), surface: 'onboarding' });
      expect(out.isError, `${table} ${text(out)}`).toBe(false);
      expect(text(out), table).not.toContain(message);
      expect(out.envelope.result, table).not.toHaveProperty('next_step');
    }
  });

  it('refuses a pre-existing farm-assistant update token and writes nothing', async () => {
    const cases = [
      ['batch_location_balances', BALANCE_MSG, { id: BAL_ID, before: { quantity: 16 }, after: { quantity: 1 } }],
      ['batch_moves', MOVE_MSG, { id: MOVE_ID, before: { notes: null }, after: { notes: 'wrong' } }],
      ['batches', REMAINING_MSG, { id: BATCH, before: { remaining: '16' }, after: { remaining: 10 } }],
    ];
    for (const [table, message, row] of cases) {
      const payload = { operation_id: OP_A, actor_user_id: 'bot', tool: 'update', table, rows: [row], read_versions: {} };
      const payloadHash = await sha256Hex(canonicalJson(payload));
      const fake = createFakeSupabase({
        begin: () => farm(),
        consume: () => ({
          status: 'ok', token_id: TOKEN_A, payload, payload_hash: payloadHash,
          tool: 'update', target_table: table,
        }),
      });
      const out = await runToolCall({
        name: 'commit',
        args: { intent: 'Save it', token: 'tok-old', idempotency_key: `idem-${table}` },
        db: dbFor(fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
      });
      expect(out.envelope.error.code, table).toBe('validation');
      expect(out.envelope.error.message, table).toBe(message);
      expect(rpcNames(fake), table).not.toContain('connector_apply_rows');
      expect(rpcNames(fake), table).not.toContain('connector_apply_batch_placements');
      expect(rpcNames(fake), table).not.toContain('connector_apply_feed_deliveries');
    }

    const same = { operation_id: OP_A, actor_user_id: 'bot', tool: 'update', table: 'batches', rows: [{ id: BATCH, before: { remaining: '16' }, after: { remaining: 16, name: 'North squares' } }], read_versions: {} };
    const sameHash = await sha256Hex(canonicalJson(same));
    const allowed = createFakeSupabase({
      begin: () => farm(),
      consume: () => ({
        status: 'ok', token_id: TOKEN_A, payload: same, payload_hash: sameHash,
        tool: 'update', target_table: 'batches',
      }),
    });
    const kept = await runToolCall({
      name: 'commit',
      args: { intent: 'Save the name', token: 'tok-name', idempotency_key: 'idem-name-1' },
      db: dbFor(allowed), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(kept.isError, text(kept)).toBe(false);
    expect(rpcNames(allowed)).toContain('connector_apply_rows');
  });
});

describe('F2 first placement when 73 is released (§9 item 2)', () => {
  const summary = (q, placeName) => `Place ${q} bales of Orchard squares at ${placeName} on December 21, 2026. ${placeName}: 0 → ${q} bales.`;

  it('places an unplaced batch, including a split, and carries next_step', async () => {
    const one = await call('insert', { table: 'batch_moves', rows: [place()] }, { tables: world({ balances: [] }) });
    expect(one.out.isError, text(one.out)).toBe(false);
    expect(rowOf(one.out).names).toEqual({ batch: 'Orchard squares', location: 'Yard' });
    expect(rowOf(one.out).unit).toBe('bales');
    expect(rowOf(one.out).placement).toEqual({ quantity: 16, remaining: 16, creates_balance: true });
    expect(rowOf(one.out).summary).toBe(summary(16, 'Yard'));
    expect(one.out.envelope.result.next_step).toBe(PREVIEW_NEXT_STEP);
    const stored = storedOf(one.fake);
    expect(stored.place_mode).toBe('create');
    expect(stored.remaining_before).toBe(16);
    expect(stored.after.from_location_id).toBeNull();
    expect(stored.after.quantity).toBe(16);
    expect(stored).not.toHaveProperty('placement');
    expect(stored).not.toHaveProperty('summary');

    const split = await call('insert', {
      table: 'batch_moves',
      rows: [place({ quantity: 10 }), place({ to_location_id: SHED, quantity: 6 })],
    }, { tables: world({ balances: [] }) });
    expect(split.out.isError, text(split.out)).toBe(false);
    expect(split.out.envelope.result.rows.map((r) => r.summary)).toEqual([summary(10, 'Yard'), summary(6, 'Shed')]);
    expect(split.out.envelope.result.rows.every((r) => r.placement.creates_balance)).toBe(true);
    const hashed = split.fake.requests.find((r) => r.path.endsWith('/connector_issue_confirm_token')).body.p_payload.rows;
    expect(hashed.map((r) => r.remaining_before)).toEqual([16, 16]);
    expect(hashed.every((r) => r.place_mode === 'create')).toBe(true);
  });

  it('refuses a partial place, nothing left, a duplicate place, and a mix with a recorded move', async () => {
    const partial = await call('insert', { table: 'batch_moves', rows: [place({ quantity: 10 })] }, { tables: world({ balances: [] }) });
    expect(text(partial.out)).toContain("Place all of what's left: 16 bales of Orchard squares isn't stored anywhere yet.");
    expect(rpcNames(partial.fake)).not.toContain('connector_issue_confirm_token');

    const empty = await call('insert', { table: 'batch_moves', rows: [place({ quantity: 1 })] }, { tables: world({ balances: [], remaining: 0 }) });
    expect(text(empty.out)).toContain('Orchard squares has nothing left to place.');
    expect(rpcNames(empty.fake)).not.toContain('connector_issue_confirm_token');

    const twice = await call('insert', {
      table: 'batch_moves', rows: [place({ quantity: 8 }), place({ quantity: 8 })],
    }, { tables: world({ balances: [] }) });
    expect(text(twice.out)).toContain('That batch is placed at Yard twice in this preview.');
    expect(rpcNames(twice.fake)).not.toContain('connector_issue_confirm_token');

    const otherBatch = batchRow({ id: OTHER, name: 'Second cutting', remaining: 8, quantity: 8 });
    const mixed = await call('insert', {
      table: 'batch_moves',
      rows: [place(), { batch_id: OTHER, to_location_id: SHED, quantity: 8, moved_at: '2026-12-21' }],
    }, {
      tables: world({
        batches: [batchRow(), otherBatch],
        balances: [balance(SHED, 8, OTHER)],
      }),
    });
    expect(text(mixed.out)).toContain("Place a batch that isn't stored anywhere yet in its own preview, separate from a move that matches feed already stored.");
    expect(rpcNames(mixed.fake)).not.toContain('connector_issue_confirm_token');
  });

  it('still only records a move when the batch is already stored, and keeps the old mismatch', async () => {
    const recorded = await call('insert', { table: 'batch_moves', rows: [place()] }, { tables: world({ balances: [balance(YARD, 16)] }) });
    expect(recorded.out.isError, text(recorded.out)).toBe(false);
    expect(rowOf(recorded.out).names).toEqual({ batch: 'Orchard squares', location: 'Yard' });
    expect(rowOf(recorded.out).placement).toBeUndefined();
    expect(rowOf(recorded.out).summary).toBeUndefined();
    expect(storedOf(recorded.fake).place_mode).toBeUndefined();
    expect(recorded.out.envelope.result.next_step).toBe(PREVIEW_NEXT_STEP);

    const wrong = await call('insert', { table: 'batch_moves', rows: [place({ quantity: 5 })] }, { tables: world({ balances: [balance(YARD, 16)] }) });
    expect(text(wrong.out)).toContain('A placement move must match the quantity at that place.');
    expect(rpcNames(wrong.fake)).not.toContain('connector_issue_confirm_token');

    const archived = await call('insert', { table: 'batch_moves', rows: [place()] }, {
      tables: world({ batches: [batchRow({ archived: true })], balances: [] }),
    });
    expect(text(archived.out)).toContain('That batch is archived.');
    const missing = await call('insert', { table: 'batch_moves', rows: [place({ to_location_id: '00000000-0000-4000-8000-0000000000c9' })] }, { tables: world({ balances: [] }) });
    expect(text(missing.out)).toContain('No such location on this farm.');
    const zero = await call('insert', { table: 'batch_moves', rows: [place({ quantity: 0 })] }, { tables: world({ balances: [] }) });
    expect(text(zero.out)).toContain('Quantity must be more than 0.');
  });

  it('commits a create placement through connector_apply_batch_placements and a record-only move through connector_apply_rows', async () => {
    const cap = issuedCommit({ applyPlacements: appliedOk });
    const created = await call('insert', { table: 'batch_moves', rows: [place()] }, { tables: world({ balances: [] }), extra: cap });
    expect(created.out.isError, text(created.out)).toBe(false);
    const saved = await runToolCall({
      name: 'commit', args: { intent: 'Save the place', token: 'tok-atom', idempotency_key: 'idem-place1' },
      db: dbFor(created.fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(saved.isError, text(saved)).toBe(false);
    const applied = created.fake.requests.find((r) => r.path.endsWith('/connector_apply_batch_placements'));
    expect(applied.body.p_commit_call_id).toBe(CALL_A);
    expect(applied.body.p_rows[0].place_mode).toBe('create');
    expect(applied.body.p_rows[0].remaining_before).toBe(16);
    expect(applied.body.p_rows[0].after.from_location_id).toBeNull();
    expect(applied.body).not.toHaveProperty('p_op');
    expect(rpcNames(created.fake)).not.toContain('connector_apply_rows');

    const record = issuedCommit({ applyPlacements: appliedOk });
    const recorded = await call('insert', { table: 'batch_moves', rows: [place()] }, {
      tables: world({ balances: [balance(YARD, 16)] }), extra: record,
    });
    const recordSave = await runToolCall({
      name: 'commit', args: { intent: 'Save the move', token: 'tok-atom', idempotency_key: 'idem-rec-01' },
      db: dbFor(recorded.fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(recordSave.isError, text(recordSave)).toBe(false);
    expect(rpcNames(recorded.fake)).toContain('connector_apply_rows');
    expect(rpcNames(recorded.fake)).not.toContain('connector_apply_batch_placements');

    const missing = issuedCommit();
    const missingPreview = await call('insert', { table: 'batch_moves', rows: [place()] }, { tables: world({ balances: [] }), extra: missing });
    const denied = await runToolCall({
      name: 'commit', args: { intent: 'Save the place', token: 'tok-atom', idempotency_key: 'idem-miss-1' },
      db: dbFor(missingPreview.fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(denied.envelope.error.code).toBe('writes_not_enabled');
    expect(denied.envelope.error.message).toBe(NOT_ENABLED);

    const clash = issuedCommit({ applyPlacements: () => callerError('connector-conflict') });
    const clashPreview = await call('insert', { table: 'batch_moves', rows: [place()] }, { tables: world({ balances: [] }), extra: clash });
    const conflict = await runToolCall({
      name: 'commit', args: { intent: 'Save the place', token: 'tok-atom', idempotency_key: 'idem-clash1' },
      db: dbFor(clashPreview.fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(conflict.envelope.error.code).toBe('conflict');
    expect(conflict.envelope.error.message).toBe('This row changed since the preview. Preview the save again.');
  });
});

describe('F2 while 73 is held, and guided setup (§7)', () => {
  it('still refuses an unplaced farm-assistant placement with today\'s message', async () => {
    gate.released = false;
    const { out, fake } = await call('insert', { table: 'batch_moves', rows: [place()] }, { tables: world({ balances: [] }) });
    expect(out.isError).toBe(true);
    expect(text(out)).toContain('A placement move must match the quantity at that place.');
    expect(text(out)).not.toContain('creates_balance');
    expect(rpcNames(fake)).not.toContain('connector_issue_confirm_token');
  });

  it('keeps onboarding insert and bulk_insert on today\'s placement rule, with no next_step', async () => {
    const refused = await call('insert', {
      table: 'batch_moves', source_document: 'feed.csv', rows: [place()],
    }, { tables: world({ balances: [] }), begin: onboarding(), surface: 'onboarding' });
    expect(text(refused.out)).toContain('A placement move must match the quantity at that place.');
    expect(rpcNames(refused.fake)).not.toContain('connector_issue_confirm_token');

    const matched = await call('insert', {
      table: 'batch_moves', source_document: 'feed.csv', rows: [place()],
    }, { tables: world({ balances: [balance(YARD, 16)] }), begin: onboarding(), surface: 'onboarding' });
    expect(matched.out.isError, text(matched.out)).toBe(false);
    expect(matched.out.envelope.result).not.toHaveProperty('next_step');
    expect(storedOf(matched.fake).place_mode).toBeUndefined();

    const bulk = await call('bulk_insert', {
      table: 'batch_moves', source_document: 'feed.csv', rows: [place()],
    }, { tables: world({ balances: [] }), begin: onboarding(), surface: 'onboarding' });
    expect(text(bulk.out)).toContain('A placement move must match the quantity at that place.');
    expect(bulk.out.envelope.result ?? {}).not.toHaveProperty('next_step');

    const payload = {
      operation_id: OP_A, actor_user_id: 'bot', tool: 'insert', table: 'batch_moves',
      rows: [{ id: MOVE_ID, after: { from_location_id: null, place_mode: 'create' }, place_mode: 'create', remaining_before: 16 }],
      read_versions: {},
    };
    const payloadHash = await sha256Hex(canonicalJson(payload));
    const fake = createFakeSupabase({
      begin: () => onboarding(),
      consume: () => ({
        status: 'ok', token_id: TOKEN_A, payload, payload_hash: payloadHash,
        tool: 'insert', target_table: 'batch_moves',
      }),
      applyPlacements: appliedOk,
    });
    const saved = await commitPreview({
      preview_id: 'gtp_onboard01', idempotency_key: 'idem-onb-01',
    }, { begin: onboarding(), db: dbFor(fake), farmerApproved: true });
    expect(saved.result.status).toBe('committed');
    expect(rpcNames(fake)).toContain('connector_apply_rows');
    expect(rpcNames(fake)).not.toContain('connector_apply_batch_placements');
  });
});

describe('F3 stock delivery when 73 is released (§9 item 3)', () => {
  it('defaults the only place, refuses a missing or short pile, and lowers an unplaced batch', async () => {
    const one = await call('insert', { table: 'event_feed_entries', rows: [feeding()] }, {
      tables: world({ balances: [balance(YARD, 16)] }),
    });
    expect(one.out.isError, text(one.out)).toBe(false);
    const row = rowOf(one.out);
    expect(row.names).toEqual({ batch: 'Orchard squares', event: 'Cow-calf', paddock: 'North', source: 'Yard' });
    expect(row.unit).toBe('bales');
    expect(row.delivery).toEqual({ stock_before: 16, stock_after: 12, remaining_before: 16, remaining_after: 12, unit: 'bales' });
    expect(row.summary).toBe("Feed 4 bales of Orchard squares to Cow-calf at North on December 21, 2026, taken from Yard. Yard: 16 → 12 bales. What's left: 16 → 12 bales.");
    expect(row.defaulted).toContainEqual({ column: 'source_location_id', value: YARD, source: 'only place with this feed' });
    expect(row.left_blank).not.toContain('source_location_id');
    expect(row.after.source_location_id).toBe(YARD);
    expect(row).not.toHaveProperty('commit_stock_before');
    expect(one.out.envelope.result.next_step).toBe(PREVIEW_NEXT_STEP);
    const stored = storedOf(one.fake);
    expect(stored.placed).toBe(true);
    expect(stored.stock_before).toBe(16);
    expect(stored.after.source_location_id).toBe(YARD);
    expect(stored).not.toHaveProperty('delivery');
    expect(stored).not.toHaveProperty('stock_edit');

    const replaced = await call('insert', {
      table: 'event_feed_entries', rows: [feeding({ source_location_id: SHED })],
    }, { tables: world({ balances: [balance(YARD, 16)] }) });
    expect(rowOf(replaced.out).after.source_location_id).toBe(YARD);
    expect(rowOf(replaced.out).defaulted).toContainEqual({ column: 'source_location_id', value: YARD, source: 'only place with this feed' });

    const many = await call('insert', { table: 'event_feed_entries', rows: [feeding()] }, {
      tables: world({ balances: [balance(YARD, 10), balance(SHED, 6)] }),
    });
    expect(text(many.out)).toContain('Orchard squares is stored in more than one place. Say where the feed was taken from.');
    expect(rpcNames(many.fake)).not.toContain('connector_issue_confirm_token');

    const named = await call('insert', {
      table: 'event_feed_entries', rows: [feeding({ source_location_id: SHED })],
    }, { tables: world({ balances: [balance(YARD, 10), balance(SHED, 6)] }) });
    expect(named.out.isError, text(named.out)).toBe(false);
    expect(rowOf(named.out).delivery).toMatchObject({ stock_before: 6, stock_after: 2, remaining_before: 16, remaining_after: 12 });

    const short = await call('insert', { table: 'event_feed_entries', rows: [feeding({ quantity: 20 })] }, {
      tables: world({ balances: [balance(YARD, 16)] }),
    });
    expect(text(short.out)).toContain('Only 16 bales of Orchard squares is left at Yard.');
    expect(rpcNames(short.fake)).not.toContain('connector_issue_confirm_token');

    const unplaced = await call('insert', { table: 'event_feed_entries', rows: [feeding({ quantity: 5 })] }, {
      tables: world({ balances: [], remaining: 20 }),
    });
    expect(unplaced.out.isError, text(unplaced.out)).toBe(false);
    expect(rowOf(unplaced.out).delivery).toEqual({ stock_before: 20, stock_after: 15, remaining_before: 20, remaining_after: 15, unit: 'bales' });
    expect(rowOf(unplaced.out).names.source).toBeNull();
    expect(rowOf(unplaced.out).summary).toBe("Feed 5 bales of Orchard squares to Cow-calf at North on December 21, 2026. What's left: 20 → 15 bales.");
    expect(storedOf(unplaced.fake).placed).toBe(false);
    expect(storedOf(unplaced.fake).stock_before).toBe(20);

    const blank = await call('insert', {
      table: 'event_feed_entries', rows: [feeding({ quantity: 5, source_location_id: YARD })],
    }, { tables: world({ balances: [], remaining: 20 }) });
    expect(text(blank.out)).toContain("Orchard squares isn't stored at a place, so leave the place it came from blank.");

    const over = await call('insert', { table: 'event_feed_entries', rows: [feeding({ quantity: 21 })] }, {
      tables: world({ balances: [], remaining: 20 }),
    });
    expect(text(over.out)).toContain('Only 20 bales of Orchard squares is left.');
    expect(text(over.out)).not.toContain('left at');
  });

  it('checks several deliveries from one pile in order, and leaves moved feed and a removal unchanged', async () => {
    const piled = world({ balances: [balance(YARD, 10)], remaining: 10 });
    const tooMany = await call('insert', {
      table: 'event_feed_entries', rows: [feeding({ quantity: 6 }), feeding({ quantity: 6 })],
    }, { tables: piled });
    expect(text(tooMany.out)).toContain('Only 4 bales of Orchard squares is left at Yard.');
    expect(rpcNames(tooMany.fake)).not.toContain('connector_issue_confirm_token');

    const both = await call('insert', {
      table: 'event_feed_entries', rows: [feeding({ quantity: 6 }), feeding({ quantity: 4 })],
    }, { tables: piled });
    expect(both.out.isError, text(both.out)).toBe(false);
    expect(both.out.envelope.result.rows.map((r) => r.delivery.stock_before)).toEqual([10, 4]);
    expect(both.out.envelope.result.rows.map((r) => r.delivery.stock_after)).toEqual([4, 0]);
    const hashed = both.fake.requests.find((r) => r.path.endsWith('/connector_issue_confirm_token')).body.p_payload.rows;
    expect(hashed.map((r) => r.stock_before)).toEqual([10, 4]);

    const moved = await call('insert', {
      table: 'event_feed_entries', rows: [feeding({ quantity: 40, source_event_id: SOURCE_EVENT })],
    }, { tables: world({ balances: [balance(YARD, 1)] }) });
    expect(moved.out.isError, text(moved.out)).toBe(false);
    expect(rowOf(moved.out).delivery).toBeUndefined();
    expect(storedOf(moved.fake).placed).toBeUndefined();
    expect(storedOf(moved.fake).stock_before).toBeUndefined();

    const removal = await call('insert', {
      table: 'event_feed_entries',
      rows: [feeding({
        quantity: 40, entry_type: 'removal', destination_type: 'event', destination_event_id: DEST_EVENT,
      })],
    }, { tables: world({ balances: [balance(YARD, 1)] }) });
    expect(removal.out.isError, text(removal.out)).toBe(false);
    expect(rowOf(removal.out).delivery).toBeUndefined();
    expect(storedOf(removal.fake).placed).toBeUndefined();
  });

  it('restores then deducts a quantity edit, keeps a date-only edit plain, and refuses a kind change', async () => {
    const tables = {
      ...world({ balances: [balance(YARD, 20)], remaining: 20 }),
      event_feed_entries: [feedBefore()],
    };
    const edited = await call('update', {
      table: 'event_feed_entries', rows: [{ id: FEED_ID, changes: { quantity: 4 } }],
    }, { tables });
    expect(edited.out.isError, text(edited.out)).toBe(false);
    expect(rowOf(edited.out).delivery).toEqual({ stock_before: 20, stock_after: 26, remaining_before: 20, remaining_after: 26, unit: 'bales' });
    expect(rowOf(edited.out).summary).toContain('Yard: 20 → 26 bales');
    expect(edited.out.envelope.result.next_step).toBe(PREVIEW_NEXT_STEP);
    const stored = storedOf(edited.fake);
    expect(stored.stock_edit).toBe(true);
    expect(stored.placed).toBe(true);
    expect(stored.stock_before).toBe(30);
    expect(stored.restore).toEqual({
      batch_id: BATCH, source_location_id: YARD, quantity: 10, placed: true, stock_before: 20,
    });
    expect(stored.after.quantity).toBe(4);
    expect(rowOf(edited.out)).not.toHaveProperty('restore');

    const dated = await call('update', {
      table: 'event_feed_entries', rows: [{ id: FEED_ID, changes: { date: '2026-12-22' } }],
    }, { tables });
    expect(dated.out.isError, text(dated.out)).toBe(false);
    expect(rowOf(dated.out).delivery).toBeUndefined();
    expect(rowOf(dated.out).after.date).toBe('2026-12-22');
    expect(rowOf(dated.out).after.quantity).toBe(10);
    expect(storedOf(dated.fake).stock_edit).toBeUndefined();
    expect(storedOf(dated.fake).placed).toBeUndefined();
    expect(dated.out.envelope.result.next_step).toBe(PREVIEW_NEXT_STEP);

    const paddock = await call('update', {
      table: 'event_feed_entries', rows: [{ id: FEED_ID, changes: { location_id: SHED, time: '09:30' } }],
    }, { tables });
    expect(paddock.out.isError, text(paddock.out)).toBe(false);
    expect(storedOf(paddock.fake).stock_edit).toBeUndefined();

    const turned = await call('update', {
      table: 'event_feed_entries', rows: [{ id: FEED_ID, changes: { source_event_id: SOURCE_EVENT } }],
    }, { tables });
    expect(text(turned.out)).toContain(FEED_EDIT_MSG);
    expect(rpcNames(turned.fake)).not.toContain('connector_issue_confirm_token');

    const movedTables = {
      ...world({ balances: [balance(YARD, 20)], remaining: 20 }),
      event_feed_entries: [feedBefore({ source_event_id: SOURCE_EVENT, source_location_id: null })],
    };
    const movedEdit = await call('update', {
      table: 'event_feed_entries', rows: [{ id: FEED_ID, changes: { quantity: 4 } }],
    }, { tables: movedTables });
    expect(movedEdit.out.isError, text(movedEdit.out)).toBe(false);
    expect(rowOf(movedEdit.out).delivery).toBeUndefined();
    expect(storedOf(movedEdit.fake).stock_edit).toBeUndefined();
  });

  it('commits a stock delivery and a stock edit through connector_apply_feed_deliveries, and a date edit through connector_apply_rows', async () => {
    const cap = issuedCommit({ applyDeliveries: appliedOk });
    const preview = await call('insert', { table: 'event_feed_entries', rows: [feeding()] }, {
      tables: world({ balances: [balance(YARD, 16)] }), extra: cap,
    });
    const saved = await runToolCall({
      name: 'commit', args: { intent: 'Save the feeding', token: 'tok-atom', idempotency_key: 'idem-feed-1' },
      db: dbFor(preview.fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(saved.isError, text(saved)).toBe(false);
    const applied = preview.fake.requests.find((r) => r.path.endsWith('/connector_apply_feed_deliveries'));
    expect(applied.body.p_commit_call_id).toBe(CALL_A);
    expect(applied.body.p_op).toBe('insert');
    expect(applied.body.p_rows[0].placed).toBe(true);
    expect(applied.body.p_rows[0].stock_before).toBe(16);
    expect(rpcNames(preview.fake)).not.toContain('connector_apply_rows');

    const editCap = issuedCommit({ applyDeliveries: appliedOk });
    const edit = await call('update', {
      table: 'event_feed_entries', rows: [{ id: FEED_ID, changes: { quantity: 4 } }],
    }, {
      tables: { ...world({ balances: [balance(YARD, 20)], remaining: 20 }), event_feed_entries: [feedBefore()] },
      extra: editCap,
    });
    const editSave = await runToolCall({
      name: 'commit', args: { intent: 'Save the feeding', token: 'tok-atom', idempotency_key: 'idem-edit-1' },
      db: dbFor(edit.fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(editSave.isError, text(editSave)).toBe(false);
    const editApplied = edit.fake.requests.find((r) => r.path.endsWith('/connector_apply_feed_deliveries'));
    expect(editApplied.body.p_op).toBe('update');
    expect(editApplied.body.p_rows[0].stock_edit).toBe(true);
    expect(editApplied.body.p_rows[0].stock_before).toBe(30);
    expect(editApplied.body.p_rows[0].restore.stock_before).toBe(20);

    const dateCap = issuedCommit({ applyDeliveries: appliedOk });
    const dated = await call('update', {
      table: 'event_feed_entries', rows: [{ id: FEED_ID, changes: { date: '2026-12-22' } }],
    }, {
      tables: { ...world({ balances: [balance(YARD, 20)], remaining: 20 }), event_feed_entries: [feedBefore()] },
      extra: dateCap,
    });
    const dateSave = await runToolCall({
      name: 'commit', args: { intent: 'Save the date', token: 'tok-atom', idempotency_key: 'idem-date-1' },
      db: dbFor(dated.fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(dateSave.isError, text(dateSave)).toBe(false);
    expect(rpcNames(dated.fake)).toContain('connector_apply_rows');
    expect(rpcNames(dated.fake)).not.toContain('connector_apply_feed_deliveries');

    const missing = issuedCommit();
    const missingPreview = await call('insert', { table: 'event_feed_entries', rows: [feeding()] }, {
      tables: world({ balances: [balance(YARD, 16)] }), extra: missing,
    });
    const denied = await runToolCall({
      name: 'commit', args: { intent: 'Save the feeding', token: 'tok-atom', idempotency_key: 'idem-miss-2' },
      db: dbFor(missingPreview.fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(denied.envelope.error.code).toBe('writes_not_enabled');
    expect(denied.envelope.error.message).toBe(NOT_ENABLED);

    const clash = issuedCommit({ applyDeliveries: () => callerError('connector-conflict') });
    const clashPreview = await call('insert', { table: 'event_feed_entries', rows: [feeding()] }, {
      tables: world({ balances: [balance(YARD, 16)] }), extra: clash,
    });
    const conflict = await runToolCall({
      name: 'commit', args: { intent: 'Save the feeding', token: 'tok-atom', idempotency_key: 'idem-clash2' },
      db: dbFor(clashPreview.fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(conflict.envelope.error.code).toBe('conflict');
    expect(conflict.envelope.error.message).toBe('This row changed since the preview. Preview the save again.');
  });
});

describe('F3 while 73 is held', () => {
  it('inserts a feeding without changing stock and commits it with connector_apply_rows', async () => {
    gate.released = false;
    const cap = issuedCommit();
    const { out, fake } = await call('insert', { table: 'event_feed_entries', rows: [feeding({ quantity: 100 })] }, {
      tables: world({ balances: [balance(YARD, 1)] }), extra: cap,
    });
    expect(out.isError, text(out)).toBe(false);
    expect(rowOf(out).delivery).toBeUndefined();
    expect(storedOf(fake).placed).toBeUndefined();
    expect(storedOf(fake).stock_before).toBeUndefined();
    const saved = await runToolCall({
      name: 'commit', args: { intent: 'Save the feeding', token: 'tok-atom', idempotency_key: 'idem-held-1' },
      db: dbFor(fake), now: () => Date.UTC(2026, 11, 23, 15, 1),
    });
    expect(saved.isError, text(saved)).toBe(false);
    expect(rpcNames(fake)).toContain('connector_apply_rows');
    expect(rpcNames(fake)).not.toContain('connector_apply_feed_deliveries');
  });
});

describe('versions and onboarding wording (§9 item 4, §5, §8)', () => {
  it('is tool version 12 and template 0.2.0, and guided setup descriptions stay today\'s words', () => {
    expect(TOOL_VERSION).toBe('16');
    const insert = TOOL_DEFS.find((tool) => tool.name === 'insert').description;
    expect(insert).toContain('Nothing is saved until you call commit with the returned token.');
    expect(insert).toContain('Never call commit in the same turn as this tool.');
    expect(insert).toContain('To move stored feed from one place to another');
    expect(insert).toContain(PLACE_SENTENCE);
    expect(insert).toContain(FEED_SENTENCE);
    expect(ONBOARDING_TOOL_DEFS.find((tool) => tool.name === 'insert').description).toBe(ONBOARDING_INSERT);
    expect(ONBOARDING_TOOL_DEFS.find((tool) => tool.name === 'insert').description).not.toContain(PLACE_SENTENCE);
    expect(ONBOARDING_TOOL_DEFS.find((tool) => tool.name === 'insert').description).not.toContain(FEED_SENTENCE);

    expect(readFileSync(join(TEMPLATE, 'VERSION'), 'utf8').trim()).toBe('0.2.0');
    const skill = farmAssistantGuide(true);
    expect(skill).toContain("GTHO lowers the amount stored at that place and what is left in that same save.");
    expect(skill).toContain("Never edit the amount stored at a place (batch_location_balances), a recorded move (batch_moves), or a batch's remaining (batches.remaining) directly.");
    expect(skill).toContain("Placing a batch that is not stored anywhere yet: one insert on batch_moves with the batch, to_location_id and quantity, and no from_location_id.");
    expect(skill).toContain("GTHO lowers the amount stored at that place and what is left in that same save.");
    expect(skill).toContain("Never edit the amount stored at a place (batch_location_balances), a recorded move (batch_moves), or a batch's remaining (batches.remaining) directly.");
    const changelog = readFileSync(join(TEMPLATE, 'CHANGELOG.md'), 'utf8');
    const firstBullet = changelog.split('\n').find((line) => line.startsWith('- '));
    expect(firstBullet.startsWith('- 0.2.0 — 2026-12-29 —')).toBe(true);
    const saving = farmAssistantGuide(true);
    expect(saving).toContain("Never call commit in the same turn as the preview");
    expect(saving).toContain("Placing a batch that is not stored anywhere yet: one insert on batch_moves with the batch, to_location_id and quantity, and no from_location_id.");
    expect(saving).toContain("GTHO lowers the amount stored at that place and what is left in that same save.");
  });
});
