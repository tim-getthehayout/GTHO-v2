/**
 * Farm Assistant location-to-location batch transfers.
 * Brief: session_briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md §7 items 1–4, 6 and 7.
 * The ceiling is mocked to 72 with nothing held, which is the release that turns the path on.
 * Since the schema-72 release, the unmocked sibling file checks the compiled release lets a transfer through.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, RELEASED_SCHEMA_VERSION: 72, HELD_SCHEMA_VERSIONS: [] };
});

import { runToolCall, TOOL_DEFS } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { TOOL_VERSION } from '../../../src/features/connector/server/config.js';
import {
  createFakeSupabase, writeBegin, botJwt, callerError,
  OP_A, OP_B, TOKEN_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const BATCH = '00000000-0000-4000-8000-0000000000b1';
const FROM = '00000000-0000-4000-8000-0000000000c1';
const TO = '00000000-0000-4000-8000-0000000000c2';
const YARD = '00000000-0000-4000-8000-0000000000c3';
const OTHER_BATCH = '00000000-0000-4000-8000-0000000000b9';
const OTHER_LOC = '00000000-0000-4000-8000-0000000000c9';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-/i;

const farm = () => writeBegin({ schema_version: 71 });
const onboarding = () => writeBegin({
  schema_version: 71,
  connection: { ...writeBegin().connection, kind: 'onboarding', client: 'gtho_hosted', label: 'Onboarding' },
  onboarding_session: { id: '00000000-0000-4000-8000-00000000a901', expires_at: '2026-12-21T18:00:00Z' },
});

function world({ balances = [{ batch_id: BATCH, location_id: FROM, quantity: 16, operation_id: OP_A }], batches, locations } = {}) {
  return {
    batches: batches ?? [{ id: BATCH, operation_id: OP_A, name: 'Orchard squares', unit: 'bales', remaining: 16, archived: false, purchase_date: '2026-11-20' }],
    locations: locations ?? [
      { id: FROM, operation_id: OP_A, name: 'J3 - 1', archived: false },
      { id: TO, operation_id: OP_A, name: 'K - 5', archived: false },
      { id: YARD, operation_id: OP_A, name: 'Yard', archived: false },
    ],
    batch_location_balances: balances,
    operations: [{ id: OP_A, timezone: 'America/New_York' }],
  };
}

const dbFor = (fake) => createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
const preview = (rows, tables = world(), begin = farm()) => {
  const fake = createFakeSupabase({ begin: () => begin, tables });
  return runToolCall({
    name: 'insert',
    args: { intent: 'Move the hay', table: 'batch_moves', rows },
    db: dbFor(fake),
    now: () => Date.UTC(2026, 11, 21, 17, 0),
  }).then((out) => ({ out, fake }));
};
const text = (out) => JSON.stringify(out.envelope);
const rpcNames = (fake) => fake.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/')).map((r) => r.path.split('/').pop());
const rowOf = (out) => out.envelope.result.rows[0];
const move = (extra = {}) => ({
  batch_id: BATCH, from_location_id: FROM, to_location_id: TO, quantity: 16, moved_at: '2026-12-21', ...extra,
});

function issuedCommit(extra = {}) {
  let issued;
  return {
    issue: (body) => {
      issued = body;
      return { token: 'tok-move', token_hint: 'tok-…', expires_at: '2026-12-21T18:00:00Z', token_id: TOKEN_A };
    },
    consume: () => ({
      status: 'ok', token_id: TOKEN_A, payload: issued.p_payload, payload_hash: issued.p_payload_hash,
      tool: issued.p_tool, target_table: issued.p_target_table,
    }),
    issued: () => issued,
    ...extra,
  };
}

describe('transfer preview (§7 items 1–3)', () => {
  it('moves all 16 bales from J3 - 1 to K - 5 and says so in farm words', async () => {
    const { out, fake } = await preview([move()]);
    expect(out.isError).toBe(false);
    const row = rowOf(out);
    expect(row.names).toEqual({ batch: 'Orchard squares', from_location: 'J3 - 1', to_location: 'K - 5', unit: 'bales' });
    expect(row.transfer).toEqual({ from_before: 16, from_after: 0, to_before: 0, to_after: 16, unit: 'bales' });
    expect(row.summary).toBe('Move 16 bales of Orchard squares from J3 - 1 to K - 5 on December 21, 2026. J3 - 1: 16 → 0 bales. K - 5: 0 → 16 bales.');
    expect(row.summary).not.toMatch(UUID);
    const stored = fake.requests.find((r) => r.path.endsWith('/connector_issue_confirm_token')).body.p_payload.rows[0];
    expect(stored.from_before).toBe(16);
    expect(stored.to_before).toBe(0);
    expect(stored.after.from_location_id).toBe(FROM);
    expect(stored).not.toHaveProperty('transfer');
  });

  it('moves part of a pile, accepts a fraction, and treats the whole pile as a full move', async () => {
    const part = await preview([move({ quantity: 6 })]);
    expect(part.out.isError).toBe(false);
    expect(rowOf(part.out).transfer).toMatchObject({ from_before: 16, from_after: 10, to_before: 0, to_after: 6 });
    const fraction = await preview([move({ quantity: 0.5 })]);
    expect(fraction.out.isError).toBe(false);
    expect(rowOf(fraction.out).transfer).toMatchObject({ from_before: 16, from_after: 15.5, to_before: 0, to_after: 0.5 });
    expect(rowOf(fraction.out).summary).toContain('15.5');
    expect(rowOf(fraction.out).summary).not.toMatch(UUID);
    const full = await preview([move({ quantity: 16 })]);
    expect(rowOf(full.out).transfer).toMatchObject({ from_after: 0, to_after: 16 });
  });

  it('refuses each transfer problem with the farm sentence and issues no token', async () => {
    const cases = [
      [move({ to_location_id: FROM }), 'The feed is already at that place. Choose a different place to move it to.'],
      [move({ quantity: 0 }), 'Quantity must be more than 0.'],
      [move({ quantity: -2 }), 'Quantity must be more than 0.'],
      [move({ quantity: Number.NaN }), 'Quantity must be more than 0.'],
      [move({ quantity: 17 }), 'Only 16 bales of Orchard squares is stored at J3 - 1.'],
      [move(), 'That batch has nothing stored at J3 - 1.', world({ balances: [{ batch_id: BATCH, location_id: TO, quantity: 16, operation_id: OP_A }] })],
      [move(), 'That batch has no storage place yet. Set where it is stored first.', world({ balances: [] })],
      [move(), 'That batch is archived.', world({ batches: [{ id: BATCH, operation_id: OP_A, name: 'Orchard squares', unit: 'bales', remaining: 16, archived: true }] })],
      [move(), 'That location is archived.', world({ locations: [
        { id: FROM, operation_id: OP_A, name: 'J3 - 1', archived: false },
        { id: TO, operation_id: OP_A, name: 'K - 5', archived: true },
      ] })],
      [move({ batch_id: OTHER_BATCH }), 'No such batch on this farm.', world({ batches: [
        { id: BATCH, operation_id: OP_A, name: 'Orchard squares', unit: 'bales', remaining: 16, archived: false },
        { id: OTHER_BATCH, operation_id: OP_B, name: 'Other hay', unit: 'bales', remaining: 16, archived: false },
      ] })],
      [move({ from_location_id: OTHER_LOC }), 'No such location on this farm.', world({ locations: [
        { id: FROM, operation_id: OP_A, name: 'J3 - 1', archived: false },
        { id: TO, operation_id: OP_A, name: 'K - 5', archived: false },
        { id: OTHER_LOC, operation_id: OP_B, name: 'Other shed', archived: false },
      ] })],
      [move({ to_location_id: undefined }), 'No such location on this farm.'],
    ];
    for (const [row, message, tables] of cases) {
      const { out, fake } = await preview([row], tables);
      expect(text(out), message).toContain(message);
      expect(out.isError).toBe(true);
      expect(out.envelope.error.code).toBe('validation');
      expect(rpcNames(fake)).not.toContain('connector_issue_confirm_token');
    }
  });

  it('refuses a mixed preview and two rows that together take more than the pile', async () => {
    const mixed = await preview([
      move(),
      { batch_id: BATCH, to_location_id: TO, quantity: 16, moved_at: '2026-12-21' },
    ]);
    expect(text(mixed.out)).toContain('Preview first placements and moves between places separately.');
    expect(rpcNames(mixed.fake)).not.toContain('connector_issue_confirm_token');
    const over = await preview([
      move({ quantity: 10 }),
      move({ quantity: 10, to_location_id: YARD }),
    ]);
    expect(text(over.out)).toContain('Only 6 bales of Orchard squares is stored at J3 - 1.');
    expect(rpcNames(over.fake)).not.toContain('connector_issue_confirm_token');
  });
});

describe('placement stays placement (§7 item 4)', () => {
  it('a first placement on the Farm Assistant still has to match the amount already at that place', async () => {
    const tables = world({ balances: [{ batch_id: BATCH, location_id: TO, quantity: 16, operation_id: OP_A }] });
    const ok = await preview([{ batch_id: BATCH, to_location_id: TO, quantity: 16, moved_at: '2026-12-21' }], tables);
    expect(ok.out.isError).toBe(false);
    expect(rowOf(ok.out).names).toEqual({ batch: 'Orchard squares', location: 'K - 5' });
    expect(rowOf(ok.out).transfer).toBeUndefined();
    expect(rowOf(ok.out).summary).toBeUndefined();
    const wrong = await preview([{ batch_id: BATCH, to_location_id: TO, quantity: 5, moved_at: '2026-12-21' }], tables);
    expect(text(wrong.out)).toContain('A placement move must match the quantity at that place.');
    expect(rpcNames(wrong.fake)).not.toContain('connector_issue_confirm_token');
  });

  it('guided setup still places from nowhere, including the purchase-date default, and still refuses a from place', async () => {
    const tables = world({ balances: [{ batch_id: BATCH, location_id: TO, quantity: 16, operation_id: OP_A }] });
    const fake = createFakeSupabase({ begin: () => onboarding(), tables });
    const placed = await runToolCall({
      name: 'bulk_insert',
      args: { intent: 'Place the hay', table: 'batch_moves', source_document: 'feed.csv', rows: [{ batch_id: BATCH, to_location_id: TO, quantity: 16 }] },
      db: dbFor(fake), now: () => Date.UTC(2026, 11, 21, 17, 0), surface: 'onboarding',
    });
    expect(placed.isError).toBe(false);
    const stored = fake.requests.find((r) => r.path.endsWith('/connector_issue_confirm_token')).body.p_payload.rows[0];
    expect(stored.after.moved_at).toBe('2026-11-20');
    expect(stored).not.toHaveProperty('from_before');
    const refused = await runToolCall({
      name: 'insert',
      args: { intent: 'Move the hay', table: 'batch_moves', source_document: 'chat', rows: [move()] },
      db: dbFor(createFakeSupabase({ begin: () => onboarding(), tables: world() })),
      now: () => Date.UTC(2026, 11, 21, 17, 0), surface: 'onboarding',
    });
    expect(text(refused)).toContain('A first placement comes from nowhere (from_location_id is null).');
    expect(refused.isError).toBe(true);
  });
});

describe('commit routing (§7 item 6)', () => {
  it('sends a transfer to connector_apply_batch_moves and a placement or another table to connector_apply_rows', async () => {
    const cap = issuedCommit({
      applyMoves: (body) => ({ row_count: body.p_rows.length, ids: body.p_rows.map((r) => r.id) }),
    });
    const fake = createFakeSupabase({ begin: () => farm(), tables: world(), ...cap });
    const seen = await runToolCall({
      name: 'insert', args: { intent: 'Move the hay', table: 'batch_moves', rows: [move()] },
      db: dbFor(fake), now: () => Date.UTC(2026, 11, 21, 17, 0),
    });
    expect(seen.isError).toBe(false);
    const committed = await runToolCall({
      name: 'commit', args: { intent: 'Save the move', token: 'tok-move', idempotency_key: 'idem-move-01' },
      db: dbFor(fake), now: () => Date.UTC(2026, 11, 21, 17, 1),
    });
    expect(committed.isError).toBe(false);
    expect(committed.envelope.result).toMatchObject({ status: 'committed', table: 'batch_moves', tool: 'insert' });
    const applied = fake.requests.find((r) => r.path.endsWith('/connector_apply_batch_moves'));
    expect(applied.body.p_rows[0].from_before).toBe(16);
    expect(applied.body.p_rows[0].to_before).toBe(0);
    expect(rpcNames(fake)).not.toContain('connector_apply_rows');

    const place = issuedCommit();
    const placeFake = createFakeSupabase({
      begin: () => farm(),
      tables: world({ balances: [{ batch_id: BATCH, location_id: TO, quantity: 16, operation_id: OP_A }] }),
      ...place,
    });
    await runToolCall({
      name: 'insert',
      args: { intent: 'Place the hay', table: 'batch_moves', rows: [{ batch_id: BATCH, to_location_id: TO, quantity: 16, moved_at: '2026-12-21' }] },
      db: dbFor(placeFake), now: () => Date.UTC(2026, 11, 21, 17, 0),
    });
    const placeCommit = await runToolCall({
      name: 'commit', args: { intent: 'Save the placement', token: 'tok-move', idempotency_key: 'idem-place-1' },
      db: dbFor(placeFake), now: () => Date.UTC(2026, 11, 21, 17, 1),
    });
    expect(placeCommit.isError).toBe(false);
    expect(rpcNames(placeFake)).toContain('connector_apply_rows');
    expect(rpcNames(placeFake)).not.toContain('connector_apply_batch_moves');

    const loc = issuedCommit();
    const locFake = createFakeSupabase({ begin: () => farm(), ...loc });
    await runToolCall({
      name: 'insert', args: { intent: 'Add a paddock', table: 'locations', rows: [{ name: 'North paddock' }] },
      db: dbFor(locFake), now: () => Date.UTC(2026, 11, 21, 17, 0),
    });
    await runToolCall({
      name: 'commit', args: { intent: 'Save the paddock', token: 'tok-move', idempotency_key: 'idem-loc-001' },
      db: dbFor(locFake), now: () => Date.UTC(2026, 11, 21, 17, 1),
    });
    expect(rpcNames(locFake)).toContain('connector_apply_rows');
    expect(rpcNames(locFake)).not.toContain('connector_apply_batch_moves');
  });

  it('maps a missing function to writes_not_enabled and a changed pile to conflict', async () => {
    const missing = issuedCommit();
    const missingFake = createFakeSupabase({ begin: () => farm(), tables: world(), ...missing });
    await runToolCall({
      name: 'insert', args: { intent: 'Move the hay', table: 'batch_moves', rows: [move()] },
      db: dbFor(missingFake), now: () => Date.UTC(2026, 11, 21, 17, 0),
    });
    const denied = await runToolCall({
      name: 'commit', args: { intent: 'Save the move', token: 'tok-move', idempotency_key: 'idem-miss-01' },
      db: dbFor(missingFake), now: () => Date.UTC(2026, 11, 21, 17, 1),
    });
    expect(denied.envelope.error.code).toBe('writes_not_enabled');
    expect(denied.envelope.error.message).toBe('Moving feed between places through this assistant is not enabled on this farm yet.');

    const clash = issuedCommit({ applyMoves: () => callerError('connector-conflict') });
    const clashFake = createFakeSupabase({ begin: () => farm(), tables: world(), ...clash });
    await runToolCall({
      name: 'insert', args: { intent: 'Move the hay', table: 'batch_moves', rows: [move()] },
      db: dbFor(clashFake), now: () => Date.UTC(2026, 11, 21, 17, 0),
    });
    const conflict = await runToolCall({
      name: 'commit', args: { intent: 'Save the move', token: 'tok-move', idempotency_key: 'idem-clash-1' },
      db: dbFor(clashFake), now: () => Date.UTC(2026, 11, 21, 17, 1),
    });
    expect(conflict.envelope.error.code).toBe('conflict');
    expect(conflict.envelope.error.message).toBe('This row changed since the preview. Preview the save again.');
  });

  it('replays a commit without applying the rows again', async () => {
    const fake = createFakeSupabase({
      begin: () => farm(),
      consume: () => ({
        status: 'replay', tool: 'insert', target_table: 'batch_moves',
        commit_result: { table: 'batch_moves', tool: 'insert', row_count: 1, ids: [BATCH], label: 'Saved' },
      }),
    });
    const out = await runToolCall({
      name: 'commit', args: { intent: 'Save the move', token: 'tok-move', idempotency_key: 'idem-replay1' },
      db: dbFor(fake), now: () => Date.UTC(2026, 11, 21, 17, 1),
    });
    expect(out.isError).toBe(false);
    expect(out.envelope.result.replayed).toBe(true);
    expect(rpcNames(fake)).not.toContain('connector_apply_batch_moves');
    expect(rpcNames(fake)).not.toContain('connector_apply_rows');
  });
});

describe('tool version (§7 item 7)', () => {
  it('is 12, and insert tells the assistant that one batch_moves row moves both amounts', () => {
    expect(TOOL_VERSION).toBe('15');
    const insert = TOOL_DEFS.find((tool) => tool.name === 'insert');
    expect(insert.description).toContain('To move stored feed from one place to another, insert one batch_moves row with from_location_id, to_location_id and quantity; GTHO updates the amounts at both places.');
  });
});
