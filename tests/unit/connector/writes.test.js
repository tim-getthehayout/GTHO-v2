/**
 * @file #437 PR C1 P3a (#557) — insert / update / archive / commit tool tests.
 * Brief: session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md §4 and §8 T1–T3, T5–T9.
 *
 * Success paths mock the compiled ceiling to 64 so a farm at stamp 64 is not
 * schema_ahead (the held 064 release has not raised RELEASED yet).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, RELEASED_SCHEMA_VERSION: 64 };
});

import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { describeTable } from '../../../src/features/connector/server/catalog.js';
import {
  canonicalJson, sha256Hex, setAfterApplyRowsForTest,
  setCommittedFinishRetryForTest, COMMITTED_FINISH_RETRY_DELAY_MS, COMMITTED_FINISH_ATTEMPTS,
} from '../../../src/features/connector/server/writes.js';
import {
  createFakeSupabase, writeBegin, botJwt, callerError,
  OP_A, FARM_A, FARM_B, LOC_A, TOKEN_A, BOT_USER_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const INTENT = 'test write';

function dbFor(fake, token = botJwt()) {
  return createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token });
}

async function tool(fake, name, args, token = botJwt()) {
  return runToolCall({ name, args: { intent: INTENT, ...args }, db: dbFor(fake, token), now: () => 1_000 });
}

const rpcNames = (fake) => fake.requests
  .filter((r) => r.path.startsWith('/rest/v1/rpc/'))
  .map((r) => r.path.split('/').pop());

const errorOf = (out) => out.envelope.error;

describe('describe farm_id (§4.5)', () => {
  it('is not read_only on a writable farm-scoped table, and is read_only on operations', () => {
    const loc = describeTable('locations', 64).columns.find((c) => c.column === 'farm_id');
    expect(loc.read_only).toBe(false);
    const op = describeTable('operations', 64).columns.find((c) => c.column === 'farm_id');
    // operations has no farm_id column
    expect(op).toBeUndefined();
  });
});

describe('T5 writes_not_enabled / T2 look_only / T6 schema_ahead (before a token)', () => {
  it('T5: stamp below 64 is writes_not_enabled and never calls a write RPC', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 62 }) });
    const out = await tool(fake, 'insert', { table: 'locations', rows: [{ name: 'North paddock' }] });
    expect(out.isError).toBe(true);
    expect(errorOf(out)).toMatchObject({ code: 'writes_not_enabled' });
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('T2: look_only is refused before issue or consume', async () => {
    const look = writeBegin({ connection: { ...writeBegin().connection, access_level: 'look_only' } });
    const previewFake = createFakeSupabase({ begin: () => look });
    const preview = await tool(previewFake, 'insert', { table: 'locations', rows: [{ name: 'North paddock' }] });
    expect(errorOf(preview).code).toBe('look_only');
    expect(rpcNames(previewFake)).toEqual(['connector_begin_call', 'connector_finish_call']);

    const commitFake = createFakeSupabase({ begin: () => look });
    const committed = await tool(commitFake, 'commit', { token: 'tok-preview-1', idempotency_key: 'idem-key-01' });
    expect(errorOf(committed).code).toBe('look_only');
    expect(rpcNames(commitFake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('T6: farm stamp above the compiled ceiling is schema_ahead', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 65 }) });
    const out = await tool(fake, 'insert', { table: 'locations', rows: [{ name: 'North paddock' }] });
    expect(errorOf(out).code).toBe('schema_ahead');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });
});

describe('T7 not_writable / not_archivable and T3 farm choice', () => {
  it('refuses operations and the two historical pull-only tables', async () => {
    for (const table of ['operations', 'historical_feedings', 'historical_animal_basis']) {
      const fake = createFakeSupabase({ begin: () => writeBegin() });
      const out = await tool(fake, 'insert', { table, rows: [{ name: 'x' }] });
      expect(errorOf(out).code).toBe('not_writable');
      expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
    }
  });

  it('refuses server-set and owner-only columns the model names', async () => {
    const created = await tool(createFakeSupabase({ begin: () => writeBegin() }), 'insert', {
      table: 'locations', rows: [{ name: 'North', created_at: '2026-01-01T00:00:00Z' }],
    });
    expect(errorOf(created).code).toBe('not_writable');

    const owner = await tool(createFakeSupabase({ begin: () => writeBegin({ schema_version: 64 }) }), 'insert', {
      table: 'farm_settings', rows: [{ connector_share_member_names: true }],
    });
    expect(errorOf(owner).code).toBe('not_writable');
  });

  it('refuses archive on a table with no archive column', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin() });
    const out = await tool(fake, 'archive', { table: 'animals', rows: [{ id: LOC_A }] });
    expect(errorOf(out).code).toBe('not_archivable');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('T3: one farm defaults farm_id; several farms require a valid farm_id', async () => {
    let issued;
    const single = createFakeSupabase({
      begin: () => writeBegin(),
      issue: (body) => { issued = body; return { token: 'tok-1', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A }; },
    });
    const out = await tool(single, 'insert', { table: 'locations', rows: [{ name: 'North paddock' }] });
    expect(out.isError).toBe(false);
    const row = out.envelope.result.rows[0];
    expect(row.after.farm_id).toBe(FARM_A);
    expect(row.defaulted).toEqual(expect.arrayContaining([expect.objectContaining({ column: 'farm_id', value: FARM_A, source: 'farm' })]));
    expect(issued.p_payload.rows[0].after.farm_id).toBe(FARM_A);
    expect(issued.p_payload.actor_user_id).toBe(BOT_USER_A);

    const manyFarms = {
      operation_id: OP_A, operation_name: 'Test Farm A',
      farms: [{ id: FARM_A, name: 'Home' }, { id: FARM_B, name: 'East' }],
    };
    const missing = await tool(createFakeSupabase({ begin: () => writeBegin({ farm: manyFarms }) }), 'insert', {
      table: 'locations', rows: [{ name: 'North paddock' }],
    });
    expect(errorOf(missing).code).toBe('farm_required');

    const bad = await tool(createFakeSupabase({ begin: () => writeBegin({ farm: manyFarms }) }), 'insert', {
      table: 'locations', rows: [{ name: 'North paddock', farm_id: '00000000-0000-4000-8000-00000000ffff' }],
    });
    expect(errorOf(bad).code).toBe('validation');

    const ok = await tool(createFakeSupabase({ begin: () => writeBegin({ farm: manyFarms }) }), 'insert', {
      table: 'locations', rows: [{ name: 'North paddock', farm_id: FARM_B }],
    });
    expect(ok.isError).toBe(false);
    expect(ok.envelope.result.rows[0].after.farm_id).toBe(FARM_B);
    expect(ok.envelope.result.rows[0].defaulted.find((d) => d.column === 'farm_id')).toBeUndefined();
  });
});

describe('T8 too_large and entity validation', () => {
  it('refuses more than 200 rows', async () => {
    const rows = Array.from({ length: 201 }, (_, i) => ({ name: `Paddock ${i}` }));
    const out = await tool(createFakeSupabase({ begin: () => writeBegin() }), 'insert', { table: 'locations', rows });
    expect(errorOf(out).code).toBe('too_large');
  });

  it('blocking entity validation issues no token', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin() });
    const out = await tool(fake, 'insert', { table: 'locations', rows: [{ type: 'land' }] });
    expect(errorOf(out).code).toBe('validation');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
    expect(errorOf(out).rows[0].validation.some((v) => /name/i.test(v.message))).toBe(true);
  });
});

describe('T1 preview then commit (locations insert / update / archive)', () => {
  it('inserts a location with entity defaults, then commits the stored payload only', async () => {
    let issued;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      issue: (body) => {
        issued = body;
        return { token: 'tok-1', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A };
      },
      consume: () => ({
        status: 'ok',
        token_id: TOKEN_A,
        payload: issued.p_payload,
        payload_hash: issued.p_payload_hash,
        tool: issued.p_tool,
        target_table: issued.p_target_table,
      }),
    });
    const preview = await tool(fake, 'insert', { table: 'locations', rows: [{ name: 'North paddock' }] });
    expect(preview.isError).toBe(false);
    expect(preview.envelope.result).toMatchObject({
      tool: 'insert', table: 'locations', row_count: 1, token: 'tok-1',
    });
    const row = preview.envelope.result.rows[0];
    expect(row.after.name).toBe('North paddock');
    expect(row.after.type).toBe('land');
    expect(row.after.operation_id).toBe(OP_A);
    expect(row.after.farm_id).toBe(FARM_A);
    expect(row.before).toBeNull();
    expect(row.defaulted).toEqual(expect.arrayContaining([
      expect.objectContaining({ column: 'type', source: 'entity.create' }),
      expect.objectContaining({ column: 'farm_id', source: 'farm' }),
    ]));
    expect(issued.p_tool).toBe('insert');
    expect(issued.p_target_table).toBe('locations');
    expect(issued.p_payload_hash).toBe(await sha256Hex(canonicalJson(issued.p_payload)));
    expect(issued.p_payload.operation_id).toBe(OP_A);
    expect(issued.p_payload.actor_user_id).toBe(BOT_USER_A);

    const committed = await tool(fake, 'commit', { token: 'tok-1', idempotency_key: 'idem-key-01' });
    expect(committed.isError).toBe(false);
    expect(committed.envelope.result).toMatchObject({
      status: 'committed', tool: 'insert', table: 'locations', row_count: 1,
    });
    const apply = fake.requests.find((r) => r.path.endsWith('/connector_apply_rows'));
    expect(apply.body.p_rows).toEqual(issued.p_payload.rows);
    expect(apply.body.p_op).toBe('insert');
    expect(rpcNames(fake)).toEqual([
      'connector_begin_call', 'connector_issue_confirm_token', 'connector_finish_call',
      'connector_begin_call', 'connector_consume_confirm_token', 'connector_restore_in_progress',
      'connector_apply_rows', 'connector_finish_commit', 'connector_finish_call',
    ]);
  });

  it('updates an existing location from the stored before/after', async () => {
    const before = {
      id: LOC_A, operation_id: OP_A, farm_id: FARM_A, name: 'North paddock', type: 'land',
      land_use: null, area_hectares: null, field_code: null, soil_type: null, forage_type_id: null,
      capture_percent: null, geojson: null, centroid_lat: null, centroid_lng: null, map_source: null,
      archived: false, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
    };
    let issued;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: { locations: [before] },
      issue: (body) => { issued = body; return { token: 'tok-u', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A }; },
      consume: () => ({
        status: 'ok', token_id: TOKEN_A, payload: issued.p_payload, payload_hash: issued.p_payload_hash,
        tool: 'update', target_table: 'locations',
      }),
    });
    const preview = await tool(fake, 'update', { table: 'locations', rows: [{ id: LOC_A, changes: { name: 'South paddock' } }] });
    expect(preview.isError).toBe(false);
    expect(preview.envelope.result.rows[0].before.name).toBe('North paddock');
    expect(preview.envelope.result.rows[0].after.name).toBe('South paddock');
    expect(preview.envelope.result.rows[0].after.updated_at).toBe('1970-01-01T00:00:01.000Z');
    expect(preview.envelope.result.rows[0].changed).toEqual(expect.arrayContaining(['name', 'updated_at']));
    expect(issued.p_read_versions[LOC_A]).toBe('2026-12-01T00:00:00Z');
    const committed = await tool(fake, 'commit', { token: 'tok-u', idempotency_key: 'idem-key-02' });
    expect(committed.envelope.result.status).toBe('committed');
  });

  it('archives a location; already-archived is a non-blocking note and still issues a token', async () => {
    const before = {
      id: LOC_A, operation_id: OP_A, farm_id: FARM_A, name: 'North paddock', type: 'land',
      archived: true, archived_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
    };
    const fake = createFakeSupabase({ begin: () => writeBegin(), tables: { locations: [before] } });
    const preview = await tool(fake, 'archive', { table: 'locations', rows: [{ id: LOC_A }] });
    expect(preview.isError).toBe(false);
    expect(preview.envelope.result.token).toBeTruthy();
    expect(preview.envelope.result.rows[0].validation.some((v) => /already archived/i.test(v.message))).toBe(true);
    expect(preview.envelope.result.rows[0].after.archived).toBe(true);
    expect(preview.envelope.result.rows[0].after.updated_at).toBe('1970-01-01T00:00:01.000Z');
    expect(preview.envelope.result.rows[0].changed).toEqual(expect.arrayContaining(['updated_at']));
  });
});

describe('T9 commit token and fence failures', () => {
  afterEach(() => {
    setAfterApplyRowsForTest(null);
    setCommittedFinishRetryForTest();
  });

  it('token_expired, token_used and not_found never apply rows', async () => {
    for (const [status, code] of [['expired', 'token_expired'], ['used', 'token_used'], ['not_found', 'not_found']]) {
      const fake = createFakeSupabase({ begin: () => writeBegin(), consume: () => ({ status }) });
      const out = await tool(fake, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-03' });
      expect(errorOf(out).code).toBe(code);
      expect(rpcNames(fake)).not.toContain('connector_apply_rows');
    }
  });

  it('token_mismatch when the stored hash does not match, and finish_commit is failed', async () => {
    const payload = { operation_id: OP_A, actor_user_id: BOT_USER_A, tool: 'insert', table: 'locations', rows: [], read_versions: {} };
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      consume: () => ({
        status: 'ok', token_id: TOKEN_A, payload, payload_hash: '0'.repeat(64),
        tool: 'insert', target_table: 'locations',
      }),
    });
    const out = await tool(fake, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-04' });
    expect(errorOf(out).code).toBe('token_mismatch');
    const finish = fake.requests.find((r) => r.path.endsWith('/connector_finish_commit'));
    expect(finish.body.p_status).toBe('failed');
    expect(rpcNames(fake)).not.toContain('connector_apply_rows');
  });

  it('schema_ahead after consume finishes the token as failed', async () => {
    const payload = { operation_id: OP_A, actor_user_id: BOT_USER_A, tool: 'insert', table: 'locations', rows: [], read_versions: {} };
    const hash = await sha256Hex(canonicalJson(payload));
    const fake = createFakeSupabase({
      begin: () => writeBegin({ schema_version: 65 }),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload, payload_hash: hash, tool: 'insert', target_table: 'locations' }),
    });
    const out = await tool(fake, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-05' });
    expect(errorOf(out).code).toBe('schema_ahead');
    expect(fake.requests.find((r) => r.path.endsWith('/connector_finish_commit')).body.p_status).toBe('failed');
  });

  it('restore_in_progress after consume, and a missing restore helper is internal (never restore_in_progress)', async () => {
    const payload = { operation_id: OP_A, actor_user_id: BOT_USER_A, tool: 'insert', table: 'locations', rows: [], read_versions: {} };
    const hash = await sha256Hex(canonicalJson(payload));
    const inProgress = createFakeSupabase({
      begin: () => writeBegin(),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload, payload_hash: hash, tool: 'insert', target_table: 'locations' }),
      restore: () => true,
    });
    const blocked = await tool(inProgress, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-06' });
    expect(errorOf(blocked).code).toBe('restore_in_progress');

    const missing = createFakeSupabase({
      begin: () => writeBegin(),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload, payload_hash: hash, tool: 'insert', target_table: 'locations' }),
      restoreMissing: true,
    });
    const out = await tool(missing, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-07' });
    expect(errorOf(out).code).toBe('internal');
    expect(errorOf(out).code).not.toBe('restore_in_progress');
  });

  it('conflict from apply_rows finishes the token as failed', async () => {
    const payload = {
      operation_id: OP_A, actor_user_id: BOT_USER_A, tool: 'update', table: 'locations',
      rows: [{ id: LOC_A, before: { name: 'North' }, after: { name: 'South' } }], read_versions: { [LOC_A]: '2026-12-01T00:00:00Z' },
    };
    const hash = await sha256Hex(canonicalJson(payload));
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload, payload_hash: hash, tool: 'update', target_table: 'locations' }),
      apply: () => callerError('connector-conflict'),
    });
    const out = await tool(fake, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-08' });
    expect(errorOf(out).code).toBe('conflict');
    expect(fake.requests.find((r) => r.path.endsWith('/connector_finish_commit')).body.p_status).toBe('failed');
  });

  it('replays a successful commit from the stored result and does not apply again', async () => {
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      consume: () => ({
        status: 'replay',
        target_table: 'locations',
        tool: 'insert',
        commit_result: { table: 'locations', tool: 'insert', row_count: 1, ids: [LOC_A], label: 'Insert 1 locations' },
      }),
    });
    const out = await tool(fake, 'commit', { token: 'tok-1', idempotency_key: 'idem-key-01' });
    expect(out.isError).toBe(false);
    expect(out.envelope.result).toMatchObject({ status: 'committed', replayed: true, row_count: 1, table: 'locations' });
    expect(rpcNames(fake)).not.toContain('connector_apply_rows');
  });

  it('retries finish_commit as committed when mark-committed throws after apply, and never marks failed', async () => {
    const sleep = vi.fn().mockResolvedValue();
    setCommittedFinishRetryForTest({ sleep });
    const payload = {
      operation_id: OP_A, actor_user_id: BOT_USER_A, tool: 'insert', table: 'locations',
      rows: [{ id: LOC_A, before: null, after: { name: 'North' } }], read_versions: {},
    };
    const hash = await sha256Hex(canonicalJson(payload));
    let finishCalls = 0;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload, payload_hash: hash, tool: 'insert', target_table: 'locations' }),
      apply: () => ({ ids: [LOC_A], row_count: 1 }),
      finishCommit: () => {
        finishCalls += 1;
        if (finishCalls === 1) {
          return new Response(JSON.stringify({ message: 'finish blew up' }), {
            status: 500, headers: { 'Content-Type': 'application/json' },
          });
        }
      },
    });
    const out = await tool(fake, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-10' });
    expect(out.isError).toBe(false);
    expect(out.envelope.result).toMatchObject({ status: 'committed', row_count: 1, table: 'locations' });
    const finishes = fake.requests.filter((r) => r.path.endsWith('/connector_finish_commit'));
    expect(finishes).toHaveLength(2);
    expect(finishes.every((r) => r.body.p_status === 'committed')).toBe(true);
    expect(rpcNames(fake).filter((n) => n === 'connector_apply_rows')).toHaveLength(1);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(COMMITTED_FINISH_RETRY_DELAY_MS);
  });

  it('returns committed and never marks failed when all finish_commit attempts fail after apply', async () => {
    const sleep = vi.fn().mockResolvedValue();
    setCommittedFinishRetryForTest({ sleep });
    const payload = {
      operation_id: OP_A, actor_user_id: BOT_USER_A, tool: 'insert', table: 'locations',
      rows: [{ id: LOC_A, before: null, after: { name: 'North' } }], read_versions: {},
    };
    const hash = await sha256Hex(canonicalJson(payload));
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload, payload_hash: hash, tool: 'insert', target_table: 'locations' }),
      apply: () => ({ ids: [LOC_A], row_count: 1 }),
      finishCommit: () => new Response(JSON.stringify({ message: 'finish blew up' }), {
        status: 500, headers: { 'Content-Type': 'application/json' },
      }),
    });
    const out = await tool(fake, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-12' });
    expect(out.isError).toBe(false);
    expect(out.envelope.result).toMatchObject({ status: 'committed', row_count: 1, table: 'locations' });
    const finishes = fake.requests.filter((r) => r.path.endsWith('/connector_finish_commit'));
    expect(finishes).toHaveLength(COMMITTED_FINISH_ATTEMPTS);
    expect(finishes.every((r) => r.body.p_status === 'committed')).toBe(true);
    expect(finishes.some((r) => r.body.p_status === 'failed')).toBe(false);
    expect(rpcNames(fake).filter((n) => n === 'connector_apply_rows')).toHaveLength(1);
    expect(sleep).toHaveBeenCalledTimes(COMMITTED_FINISH_ATTEMPTS - 1);
    expect(sleep.mock.calls.every((c) => c[0] === COMMITTED_FINISH_RETRY_DELAY_MS)).toBe(true);
  });

  it('returns committed, not failed, if work right after apply throws', async () => {
    const payload = {
      operation_id: OP_A, actor_user_id: BOT_USER_A, tool: 'insert', table: 'locations',
      rows: [{ id: LOC_A, before: null, after: { name: 'North' } }], read_versions: {},
    };
    const hash = await sha256Hex(canonicalJson(payload));
    setAfterApplyRowsForTest(() => { throw new Error('threw after apply, before the old result assignment'); });
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload, payload_hash: hash, tool: 'insert', target_table: 'locations' }),
      apply: () => ({ ids: [LOC_A], row_count: 1 }),
    });
    const out = await tool(fake, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-11' });
    expect(out.isError).toBe(false);
    expect(out.envelope.result).toMatchObject({ status: 'committed', row_count: 1, table: 'locations' });
    const finishes = fake.requests.filter((r) => r.path.endsWith('/connector_finish_commit'));
    expect(finishes.length).toBeGreaterThanOrEqual(1);
    expect(finishes.every((r) => r.body.p_status === 'committed')).toBe(true);
    expect(finishes.some((r) => r.body.p_status === 'failed')).toBe(false);
    expect(rpcNames(fake).filter((n) => n === 'connector_apply_rows')).toHaveLength(1);
  });

  it('an unexpected apply_rows error finishes the token as failed', async () => {
    const payload = {
      operation_id: OP_A, actor_user_id: BOT_USER_A, tool: 'insert', table: 'locations',
      rows: [{ id: LOC_A, before: null, after: { name: 'North' } }], read_versions: {},
    };
    const hash = await sha256Hex(canonicalJson(payload));
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload, payload_hash: hash, tool: 'insert', target_table: 'locations' }),
      apply: () => { throw new Error('apply blew up'); },
    });
    const out = await tool(fake, 'commit', { token: 'tok-x', idempotency_key: 'idem-key-09' });
    expect(errorOf(out).code).toBe('internal');
    expect(fake.requests.find((r) => r.path.endsWith('/connector_finish_commit')).body.p_status).toBe('failed');
  });
});

describe('lactation cohorts (catalog 63)', () => {
  const LOT = '00000000-0000-4000-8000-00000000f001';
  const lot = (over = {}) => ({
    id: LOT, operation_id: OP_A, is_bulk: true, sex: 'female', bulk_head_count: 20, ...over,
  });
  const cohort = (over = {}) => ({
    animal_id: LOT, head_count: 8, start_date: '2026-04-01', calved_on: '2026-03-20', ...over,
  });
  const issuer = () => {
    const seen = {};
    return {
      seen,
      issue: (body) => {
        seen.body = body;
        return { token: 'tok-lac', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A };
      },
    };
  };

  it('Look only is refused before any token (insert)', async () => {
    const look = writeBegin({ connection: { ...writeBegin().connection, access_level: 'look_only' } });
    const fake = createFakeSupabase({ begin: () => look, tables: { animals: [lot()] } });
    const out = await tool(fake, 'insert', { table: 'animal_lactation_periods', rows: [cohort()] });
    expect(errorOf(out).code).toBe('look_only');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('previews a valid cohort on a female bulk lot and issues a token', async () => {
    const { seen, issue } = issuer();
    const fake = createFakeSupabase({ begin: () => writeBegin(), tables: { animals: [lot()] }, issue });
    const out = await tool(fake, 'insert', { table: 'animal_lactation_periods', rows: [cohort({ notes: 'spring ewes' })] });
    expect(out.isError).toBe(false);
    expect(seen.body.p_payload).toBeTruthy();
    const row = out.envelope.result.rows[0];
    expect(row.validation).toEqual([]);
    expect(row.after).toMatchObject({
      operation_id: OP_A, animal_id: LOT, head_count: 8, start_date: '2026-04-01', end_date: null, calved_on: '2026-03-20', notes: 'spring ewes',
    });
    expect(row.defaulted).toEqual([]);
    expect(out.envelope.result.token).toBe('tok-lac');
  });

  it.each([
    ['a male bulk lot', [lot({ sex: 'male' })], LOT],
    ['a single animal (not a bulk lot)', [lot({ is_bulk: false, bulk_head_count: null })], LOT],
    ['an animal from another farm', [lot({ operation_id: '00000000-0000-4000-8000-00000000b001' })], LOT],
    ['a missing animal', [], LOT],
    ['no animal id', [lot()], undefined],
    ['a non-uuid animal id', [lot()], 'not-a-uuid'],
  ])('blocks %s with a validation on animal_id and issues no token', async (_name, animals, animalId) => {
    const fake = createFakeSupabase({ begin: () => writeBegin(), tables: { animals } });
    const row = cohort({ animal_id: animalId });
    if (animalId === undefined) delete row.animal_id;
    const out = await tool(fake, 'insert', { table: 'animal_lactation_periods', rows: [row] });
    expect(out.isError).toBe(true);
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows[0].validation).toEqual(expect.arrayContaining([
      expect.objectContaining({ column: 'animal_id', message: 'Lactation cohorts belong to a female bulk lot.' }),
    ]));
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('warns without blocking when head_count is more than the lot', async () => {
    const { seen, issue } = issuer();
    const fake = createFakeSupabase({ begin: () => writeBegin(), tables: { animals: [lot({ bulk_head_count: 5 })] }, issue });
    const out = await tool(fake, 'insert', { table: 'animal_lactation_periods', rows: [cohort({ head_count: 8 })] });
    expect(out.isError).toBe(false);
    expect(seen.body.p_payload).toBeTruthy();
    expect(out.envelope.result.rows[0].validation).toEqual([
      expect.objectContaining({ column: 'head_count', message: expect.stringMatching(/more heads than the lot \(5\)/) }),
    ]);
  });

  it('the entity rules still block bad dates and head counts', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin(), tables: { animals: [lot()] } });
    const out = await tool(fake, 'insert', {
      table: 'animal_lactation_periods',
      rows: [cohort({ head_count: 0, calved_on: '2026-05-01', end_date: '2026-03-01' })],
    });
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows[0].validation.length).toBeGreaterThanOrEqual(3);
  });

  it('an update that ends a cohort (end_date) previews with the lot check applied', async () => {
    const ID = '00000000-0000-4000-8000-00000000f101';
    const existing = {
      id: ID, operation_id: OP_A, animal_id: LOT, head_count: 8, start_date: '2026-04-01', end_date: null,
      calved_on: '2026-03-20', notes: null, created_at: '2026-04-01T00:00:00Z', updated_at: '2026-04-01T00:00:00Z',
    };
    const { seen, issue } = issuer();
    const fake = createFakeSupabase({ begin: () => writeBegin(), tables: { animals: [lot()], animal_lactation_periods: [existing] }, issue });
    const out = await tool(fake, 'update', { table: 'animal_lactation_periods', rows: [{ id: ID, changes: { end_date: '2026-09-01' } }] });
    expect(out.isError).toBe(false);
    expect(seen.body.p_payload).toBeTruthy();
    expect(out.envelope.result.rows[0].after).toMatchObject({ id: ID, animal_id: LOT, end_date: '2026-09-01' });
    expect(out.envelope.result.rows[0].changed).toContain('end_date');

    const male = createFakeSupabase({
      begin: () => writeBegin(), tables: { animals: [lot({ sex: 'male' })], animal_lactation_periods: [existing] },
    });
    const bad = await tool(male, 'update', { table: 'animal_lactation_periods', rows: [{ id: ID, changes: { end_date: '2026-09-01' } }] });
    expect(errorOf(bad).code).toBe('validation');
  });

  it('refuses archive (no archive column) before any token', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin(), tables: { animals: [lot()] } });
    const out = await tool(fake, 'archive', { table: 'animal_lactation_periods', rows: [{ id: LOT }] });
    expect(errorOf(out).code).toBe('not_archivable');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('a farm stamped 62 gets no write (writes_not_enabled, stamp below 64) and no read (table_not_allowed)', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 62 }), tables: { animals: [lot()] } });
    const out = await tool(fake, 'insert', { table: 'animal_lactation_periods', rows: [cohort()] });
    expect(errorOf(out).code).toBe('writes_not_enabled');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
    const read = await tool(createFakeSupabase({ begin: () => writeBegin({ schema_version: 62 }) }), 'list', { table: 'animal_lactation_periods' });
    expect(errorOf(read).code).toBe('table_not_allowed');
  });
});

describe('window bounds on connector writes', () => {
  const EVT = '00000000-0000-4000-8000-00000000e001';
  const PW = '00000000-0000-4000-8000-00000000e011';
  const LOC_B = '00000000-0000-4000-8000-00000000b001';

  it('rejects a paddock window that starts after the event closed and issues no token', async () => {
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ id: EVT, operation_id: OP_A, date_in: '2026-05-01', date_out: '2026-06-01' }],
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_paddock_windows',
      rows: [{ event_id: EVT, location_id: LOC_A, date_opened: '2026-06-10' }],
    });
    expect(out.isError).toBe(true);
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows[0].validation).toEqual([
      expect.objectContaining({ column: 'date_opened', message: "Paddock can't open after the event closed" }),
    ]);
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('rejects a stay that starts before the event started and issues no token', async () => {
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ id: EVT, operation_id: OP_A, date_out: null }],
        event_paddock_windows: [{
          id: PW, operation_id: OP_A, event_id: EVT, location_id: LOC_A,
          date_opened: '2026-05-10', date_closed: '2026-05-20',
        }],
        event_group_windows: [],
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_paddock_windows',
      rows: [{ event_id: EVT, location_id: LOC_B, date_opened: '2026-05-01', date_closed: '2026-05-05' }],
    });
    expect(out.isError).toBe(true);
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows[0].validation).toEqual([
      expect.objectContaining({ column: 'date_opened', message: "Paddock can't open before the event started" }),
    ]);
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('rejects a stay that runs past the event close date and issues no token', async () => {
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ id: EVT, operation_id: OP_A, date_out: '2026-06-01' }],
        event_group_windows: [],
        event_paddock_windows: [],
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_paddock_windows',
      rows: [{ event_id: EVT, location_id: LOC_A, date_opened: '2026-05-20', date_closed: '2026-06-05' }],
    });
    expect(out.isError).toBe(true);
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows[0].validation).toEqual([
      expect.objectContaining({ column: 'date_closed', message: "Paddock can't stay open after the event closed" }),
    ]);
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('rejects an open-ended stay insert under a closed event and issues no token', async () => {
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ id: EVT, operation_id: OP_A, date_out: '2026-06-01' }],
        event_group_windows: [],
        event_paddock_windows: [],
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_paddock_windows',
      rows: [{ event_id: EVT, location_id: LOC_A, date_opened: '2026-05-20' }],
    });
    expect(out.isError).toBe(true);
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows[0].validation).toEqual([
      expect.objectContaining({ column: 'date_closed', message: "Paddock can't stay open after the event closed" }),
    ]);
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('rejects an update that clears a stay end date on a closed event and issues no token', async () => {
    const existing = {
      id: PW, operation_id: OP_A, event_id: EVT, location_id: LOC_A,
      date_opened: '2026-05-20', date_closed: '2026-06-01',
    };
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ id: EVT, operation_id: OP_A, farm_id: FARM_A, date_out: '2026-06-01' }],
        event_group_windows: [],
        event_paddock_windows: [existing],
      },
    });
    const out = await tool(fake, 'update', {
      table: 'event_paddock_windows',
      rows: [{ id: PW, changes: { date_closed: null } }],
    });
    expect(out.isError).toBe(true);
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows[0].validation).toEqual([
      expect.objectContaining({ column: 'date_closed', message: "Paddock can't stay open after the event closed" }),
    ]);
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('rejects a second overlapping stay on the same paddock in one event and issues no token', async () => {
    const existing = {
      id: PW, operation_id: OP_A, event_id: EVT, location_id: LOC_A,
      date_opened: '2026-05-01', date_closed: '2026-05-20',
    };
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ id: EVT, operation_id: OP_A, date_out: null }],
        event_group_windows: [],
        event_paddock_windows: [existing],
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_paddock_windows',
      rows: [{ event_id: EVT, location_id: LOC_A, date_opened: '2026-05-10', date_closed: '2026-05-25' }],
    });
    expect(out.isError).toBe(true);
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows[0].validation).toEqual([
      expect.objectContaining({
        column: 'date_opened',
        message: 'This paddock already has a window during that range',
      }),
    ]);
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('rejects two overlapping stays in one insert batch and issues no token', async () => {
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ id: EVT, operation_id: OP_A, date_out: null }],
        event_group_windows: [],
        event_paddock_windows: [],
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_paddock_windows',
      rows: [
        { event_id: EVT, location_id: LOC_A, date_opened: '2026-05-01', date_closed: '2026-05-20' },
        { event_id: EVT, location_id: LOC_A, date_opened: '2026-05-10', date_closed: '2026-05-25' },
      ],
    });
    expect(out.isError).toBe(true);
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows).toHaveLength(2);
    expect(errorOf(out).rows.every((r) => r.validation.some((v) => (
      v.column === 'date_opened' && v.message === 'This paddock already has a window during that range'
    )))).toBe(true);
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('still issues a token for two first windows in one insert that start on different days', async () => {
    let issued;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ id: EVT, operation_id: OP_A, date_out: null }],
        event_group_windows: [],
        event_paddock_windows: [],
      },
      issue: (body) => {
        issued = body;
        return { token: 'tok-firsts', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A };
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_paddock_windows',
      rows: [
        { event_id: EVT, location_id: LOC_A, date_opened: '2026-05-01', date_closed: '2026-05-05' },
        { event_id: EVT, location_id: LOC_B, date_opened: '2026-05-10', date_closed: '2026-05-15' },
      ],
    });
    expect(out.isError).toBe(false);
    expect(issued?.p_payload).toBeTruthy();
    expect(out.envelope.result.rows.every((r) => (r.validation || []).length === 0)).toBe(true);
  });

  it('still issues a token when two same-paddock stays in one batch only touch at an endpoint', async () => {
    let issued;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ id: EVT, operation_id: OP_A, date_out: null }],
        event_group_windows: [],
        event_paddock_windows: [],
      },
      issue: (body) => {
        issued = body;
        return { token: 'tok-touch', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A };
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_paddock_windows',
      rows: [
        { event_id: EVT, location_id: LOC_A, date_opened: '2026-05-01', date_closed: '2026-05-10' },
        { event_id: EVT, location_id: LOC_A, date_opened: '2026-05-10', date_closed: '2026-05-20' },
      ],
    });
    expect(out.isError).toBe(false);
    expect(issued?.p_payload).toBeTruthy();
    expect(out.envelope.result.rows.every((r) => (r.validation || []).length === 0)).toBe(true);
  });

  it('rejects a same-batch update that makes two stays overlap, and allows one that only retouches an endpoint', async () => {
    const pw2 = '00000000-0000-4000-8000-00000000e012';
    const floor = {
      id: '00000000-0000-4000-8000-00000000e013', operation_id: OP_A, event_id: EVT, location_id: LOC_B,
      date_opened: '2026-05-01', date_closed: '2026-05-03',
    };
    const first = {
      id: PW, operation_id: OP_A, event_id: EVT, location_id: LOC_A,
      date_opened: '2026-05-05', date_closed: '2026-05-10',
    };
    const second = {
      id: pw2, operation_id: OP_A, event_id: EVT, location_id: LOC_A,
      date_opened: '2026-05-10', date_closed: '2026-05-20',
    };
    const tables = {
      events: [{ id: EVT, operation_id: OP_A, date_out: null }],
      event_group_windows: [],
      event_paddock_windows: [floor, first, second],
    };
    const overlapFake = createFakeSupabase({ begin: () => writeBegin(), tables });
    const overlapOut = await tool(overlapFake, 'update', {
      table: 'event_paddock_windows',
      rows: [
        { id: PW, changes: { date_closed: '2026-05-15' } },
        { id: pw2, changes: { date_opened: '2026-05-12' } },
      ],
    });
    expect(overlapOut.isError).toBe(true);
    expect(errorOf(overlapOut).code).toBe('validation');
    expect(errorOf(overlapOut).rows.every((r) => r.validation.some((v) => (
      v.column === 'date_opened' && v.message === 'This paddock already has a window during that range'
    )))).toBe(true);
    expect(rpcNames(overlapFake)).toEqual(['connector_begin_call', 'connector_finish_call']);

    let issued;
    const touchFake = createFakeSupabase({
      begin: () => writeBegin(),
      tables,
      issue: (body) => {
        issued = body;
        return { token: 'tok-retouch', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A };
      },
    });
    const touch = await tool(touchFake, 'update', {
      table: 'event_paddock_windows',
      rows: [
        { id: PW, changes: { date_closed: '2026-05-08' } },
        { id: pw2, changes: { date_opened: '2026-05-08' } },
      ],
    });
    expect(touch.isError).toBe(false);
    expect(issued?.p_payload).toBeTruthy();
  });
});

describe('event close and group-overlap rules on connector writes', () => {
  const EVT = '00000000-0000-4000-8000-00000000e002';
  const GW = '00000000-0000-4000-8000-00000000e003';
  const GRP = '00000000-0000-4000-8000-00000000e004';

  it('rejects an events.date_out update when the event still has an open window', async () => {
    const event = { id: EVT, operation_id: OP_A, farm_id: FARM_A, date_in: '2026-05-01', date_out: null, time_out: null };
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: {
        events: [{ ...event, farm_id: FARM_A }],
        event_group_windows: [{
          id: GW, operation_id: OP_A, event_id: EVT, group_id: GRP,
          date_joined: '2026-05-01', date_left: null, head_count: 4, avg_weight_kg: 40,
        }],
        event_paddock_windows: [],
      },
    });
    const out = await tool(fake, 'update', { table: 'events', rows: [{ id: EVT, changes: { date_out: '2026-06-01' } }] });
    expect(out.isError).toBe(true);
    expect(errorOf(out).code).toBe('validation');
    expect(errorOf(out).rows[0].validation).toEqual([
      expect.objectContaining({
        column: 'date_out',
        message: 'This event still has open windows. Close or end them before setting a close date.',
      }),
    ]);
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('records a non-blocking overlap warning on a group window insert and still issues a token', async () => {
    const sibling = {
      id: GW, operation_id: OP_A, event_id: EVT, group_id: GRP,
      date_joined: '2026-05-01', date_left: '2026-05-20', head_count: 4, avg_weight_kg: 40,
    };
    const event = { id: EVT, operation_id: OP_A, date_in: '2026-05-01', date_out: null };
    let issued;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: { events: [event], event_group_windows: [sibling] },
      issue: (body) => {
        issued = body;
        return { token: 'tok-ov', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A };
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_group_windows',
      rows: [{ event_id: EVT, group_id: GRP, date_joined: '2026-05-10', date_left: '2026-05-25', head_count: 4, avg_weight_kg: 40 }],
    });
    expect(out.isError).toBe(false);
    expect(issued?.p_payload).toBeTruthy();
    expect(out.envelope.result.rows[0].validation).toEqual([
      expect.objectContaining({
        column: 'date_joined',
        message: expect.stringMatching(/two places from 2026-05-10/),
      }),
    ]);
  });

  it('records a non-blocking overlap warning when two group windows in one insert batch overlap, and still issues a token', async () => {
    const event = { id: EVT, operation_id: OP_A, date_in: '2026-05-01', date_out: null };
    let issued;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      tables: { events: [event], event_group_windows: [] },
      issue: (body) => {
        issued = body;
        return { token: 'tok-batch-ov', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A };
      },
    });
    const out = await tool(fake, 'insert', {
      table: 'event_group_windows',
      rows: [
        { event_id: EVT, group_id: GRP, date_joined: '2026-05-01', date_left: '2026-05-20', head_count: 4, avg_weight_kg: 40 },
        { event_id: EVT, group_id: GRP, date_joined: '2026-05-10', date_left: '2026-05-25', head_count: 4, avg_weight_kg: 40 },
      ],
    });
    expect(out.isError).toBe(false);
    expect(issued?.p_payload).toBeTruthy();
    expect(out.envelope.result.rows).toHaveLength(2);
    expect(out.envelope.result.rows.every((r) => r.validation.some((v) => (
      v.column === 'date_joined' && /two places from 2026-05-10/.test(v.message)
    )))).toBe(true);
  });
});
