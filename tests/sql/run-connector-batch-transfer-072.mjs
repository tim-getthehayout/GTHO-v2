// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// 072 (Farm Assistant location-to-location batch transfers): connector_apply_batch_moves
// and connector_batch_transfer_token. Brief: session_briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md §7 items 8–14.
// Stubs stand in for the connector functions 072 calls. No trigger is added on batch_moves.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const PGLITE_MODULE = process.env.PGLITE_MODULE || '';
const { PGlite } = await import(PGLITE_MODULE || '@electric-sql/pglite');
const { pgcrypto } = await import(PGLITE_MODULE
  ? new URL('./contrib/pgcrypto.js', pathToFileURL(PGLITE_MODULE)).href
  : '@electric-sql/pglite/contrib/pgcrypto');

const MIGRATIONS = new URL('../../supabase/migrations/', import.meta.url);
const migration072 = readFileSync(new URL('072_connector_batch_transfer.sql', MIGRATIONS), 'utf8');
const rollback072 = readFileSync(new URL('./072-connector-batch-transfer-rollback.sql', import.meta.url), 'utf8');

for (const marker of [
  'BEGIN;', 'COMMIT;',
  "FILE ONLY until Tim's apply card with a verified backup.",
  'SECURITY INVOKER',
  'SET search_path = public, pg_temp',
  'CREATE OR REPLACE FUNCTION public.connector_apply_batch_moves(p_commit_call_id uuid, p_rows jsonb)',
  'CREATE OR REPLACE FUNCTION public.connector_batch_transfer_token(p_commit_call_id uuid)',
  'REVOKE ALL ON FUNCTION public.connector_apply_batch_moves(uuid, jsonb) FROM PUBLIC, anon;',
  'GRANT EXECUTE ON FUNCTION public.connector_apply_batch_moves(uuid, jsonb) TO authenticated;',
  'ORDER BY b.id',
  'ORDER BY bl.batch_id, bl.location_id',
  'UPDATE public.operations SET schema_version = 72 WHERE schema_version < 72;',
]) assert.ok(migration072.includes(marker), '072 SQL must contain "' + marker + '"');
assert.equal(migration072.includes('CREATE TRIGGER'), false, '072 must not add a trigger');
assert.match(rollback072, /DROP FUNCTION IF EXISTS public\.connector_apply_batch_moves\(uuid, jsonb\)/);
assert.match(rollback072, /DROP FUNCTION IF EXISTS public\.connector_batch_transfer_token\(uuid\)/);
assert.match(rollback072, /schema_version = 71 WHERE schema_version = 72/);

const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const OP = uuid(1);
const OPB = uuid(2);
const FROM = uuid(11);
const TO = uuid(12);
const OTHER = uuid(13);
const MISSING = uuid(19);
const FROM_B = uuid(14);
const BATCH_FULL = uuid(21);
const BATCH_PART = uuid(22);
const BATCH_DRIFT = uuid(23);
const BATCH_CHAIN = uuid(24);
const BATCH_ATOM = uuid(25);
const BATCH_STALE = uuid(26);
const BATCH_RACE = uuid(27);
const BATCH_OVER = uuid(28);
const BATCH_B = uuid(29);
const BATCH_WEB = uuid(30);
const CALL = uuid(90);

let passed = 0;
const results = [];
async function check(name, fn) {
  await fn();
  passed += 1;
  results.push(name);
}
const sqlState = (err) => err?.code || err?.sqlState || err?.cause?.code || '';

async function newDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(String.raw`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto SCHEMA extensions;
    GRANT USAGE ON SCHEMA extensions TO PUBLIC;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO PUBLIC;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

    CREATE TABLE public.operations(id uuid PRIMARY KEY, name text, schema_version integer);
    CREATE TABLE public.locations(
      id uuid PRIMARY KEY, operation_id uuid NOT NULL, name text, archived boolean);
    CREATE TABLE public.batches(
      id uuid PRIMARY KEY, operation_id uuid NOT NULL, name text, remaining numeric,
      unit text, archived boolean, updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.batch_location_balances(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), operation_id uuid NOT NULL,
      batch_id uuid NOT NULL, location_id uuid NOT NULL, quantity numeric NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (batch_id, location_id));
    CREATE TABLE public.batch_moves(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), operation_id uuid NOT NULL,
      batch_id uuid NOT NULL, from_location_id uuid, to_location_id uuid NOT NULL,
      quantity numeric NOT NULL, moved_at date NOT NULL DEFAULT CURRENT_DATE,
      notes text, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.connector_connections(id uuid, kind text, operation_id uuid);
    CREATE TABLE public.connector_writes(
      id bigserial PRIMARY KEY, call_id uuid, entity text, row_id uuid, op text, before jsonb, after jsonb);
    CREATE TABLE public.gtho_test_flags(
      can_save boolean NOT NULL DEFAULT true,
      restore boolean NOT NULL DEFAULT false,
      op_id uuid,
      conn_kind text NOT NULL DEFAULT 'farm_assistant',
      token_tool text NOT NULL DEFAULT 'insert',
      token_table text NOT NULL DEFAULT 'batch_moves',
      token_missing boolean NOT NULL DEFAULT false);

    CREATE FUNCTION public.connector_can_save() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT can_save FROM public.gtho_test_flags $$;
    CREATE FUNCTION public.connector_restore_in_progress() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT restore FROM public.gtho_test_flags $$;
    CREATE FUNCTION public.bot_operation_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT op_id FROM public.gtho_test_flags $$;
    CREATE FUNCTION public.connector_commit_token(p_commit_call_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DECLARE f public.gtho_test_flags;
    BEGIN
      SELECT * INTO f FROM public.gtho_test_flags;
      IF f.token_missing THEN RETURN NULL; END IF;
      RETURN jsonb_build_object('tool', f.token_tool, 'target_table', f.token_table, 'source_document', NULL);
    END; $$;
    CREATE FUNCTION public.connector_caller() RETURNS public.connector_connections
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DECLARE v public.connector_connections;
    BEGIN
      v.id := '11111111-1111-4111-8111-111111111111';
      SELECT conn_kind, op_id INTO v.kind, v.operation_id FROM public.gtho_test_flags;
      RETURN v;
    END; $$;
    CREATE FUNCTION public.connector_log_writes(p_call_id uuid, p_rows jsonb) RETURNS integer
    LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DECLARE n integer;
    BEGIN
      IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 200 THEN
        RAISE EXCEPTION 'connector_log_writes: rows must be an array of at most 200 entries' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.connector_writes (call_id, entity, row_id, op, before, after)
      SELECT p_call_id, r.value ->> 'entity', (r.value ->> 'row_id')::uuid, r.value ->> 'op',
             NULLIF(r.value -> 'before', 'null'::jsonb), r.value -> 'after'
        FROM jsonb_array_elements(p_rows) r;
      GET DIAGNOSTICS n = ROW_COUNT;
      RETURN n;
    END; $$;
  `);
  await db.query('INSERT INTO public.operations VALUES ($1, $2, 71), ($3, $4, 71)', [OP, 'Farm', OPB, 'Other']);
  await db.query('INSERT INTO public.gtho_test_flags (op_id) VALUES ($1)', [OP]);
  await db.query(
    `INSERT INTO public.locations (id, operation_id, name, archived) VALUES
       ($1, $2, 'J3 - 1', false),
       ($3, $2, 'K - 5', false),
       ($4, $2, 'Yard', false),
       ($5, $6, 'Other shed', false)`,
    [FROM, OP, TO, OTHER, FROM_B, OPB],
  );
  const pile = async (batch, name, remaining, fromQty) => {
    await db.query(
      'INSERT INTO public.batches (id, operation_id, name, remaining, unit, archived) VALUES ($1, $2, $3, $4, $5, false)',
      [batch, batch === BATCH_B ? OPB : OP, name, remaining, 'bales'],
    );
    await db.query(
      'INSERT INTO public.batch_location_balances (operation_id, batch_id, location_id, quantity) VALUES ($1, $2, $3, $4)',
      [batch === BATCH_B ? OPB : OP, batch, batch === BATCH_B ? FROM_B : FROM, fromQty],
    );
  };
  await pile(BATCH_FULL, 'Full', 16, 16);
  await pile(BATCH_PART, 'Part', 16, 16);
  await pile(BATCH_DRIFT, 'Drift', 100, 16);
  await pile(BATCH_CHAIN, 'Chain', 16, 16);
  await pile(BATCH_ATOM, 'Atom', 16, 16);
  await pile(BATCH_STALE, 'Stale', 16, 16);
  await pile(BATCH_RACE, 'Race', 16, 16);
  await pile(BATCH_OVER, 'Over', 16, 16);
  await pile(BATCH_B, 'Other farm', 16, 16);
  await pile(BATCH_WEB, 'Web', 16, 16);
  return db;
}

async function run(db, sql) {
  try { await db.exec(sql); return null; } catch (err) { try { await db.exec('ROLLBACK'); } catch { /* none open */ } return err; }
}
const rows = async (db, sql, params) => (await db.query(sql, params)).rows;
async function attempt(db, sql, params) {
  try {
    const r = await db.query(sql, params);
    return { ok: true, rows: r.rows };
  } catch (err) {
    try { await db.exec('ROLLBACK'); } catch { /* none open */ }
    return { ok: false, code: sqlState(err), message: err.message };
  }
}
const qty = async (db, batch, location) => {
  const found = await rows(db, 'SELECT quantity::float8 AS quantity FROM public.batch_location_balances WHERE batch_id = $1 AND location_id = $2', [batch, location]);
  return found.length ? found[0].quantity : null;
};
const remainingOf = async (db, batch) => (await rows(db, 'SELECT remaining::float8 AS remaining FROM public.batches WHERE id = $1', [batch]))[0].remaining;
const moveCount = async (db, batch) => (await rows(db, 'SELECT count(*)::int AS n FROM public.batch_moves WHERE batch_id = $1', [batch]))[0].n;
function moveRow(id, batch, from, to, quantity, fromBefore, toBefore) {
  return {
    id, before: null, from_before: fromBefore, to_before: toBefore,
    after: {
      id, batch_id: batch, from_location_id: from, to_location_id: to,
      quantity, moved_at: '2026-12-21', notes: null,
    },
  };
}
const apply = (db, list) => attempt(db, 'SELECT public.connector_apply_batch_moves($1::uuid, $2::jsonb) AS result', [CALL, JSON.stringify(list)]);
async function resetFlags(db) {
  await db.query("UPDATE public.gtho_test_flags SET can_save = true, restore = false, op_id = $1, conn_kind = 'farm_assistant', token_tool = 'insert', token_table = 'batch_moves', token_missing = false", [OP]);
}

const db = await newDb();
const applied = await run(db, migration072);
if (applied) throw new Error('072 apply failed: ' + applied.message);

await check('stamp 72 on every operation', async () => {
  const stamps = await rows(db, 'SELECT schema_version FROM public.operations ORDER BY name');
  assert.deepEqual(stamps.map((r) => r.schema_version), [72, 72]);
});

await check('8. full transfer keeps a 0 row, creates the destination, inserts the move, leaves remaining, and logs', async () => {
  await db.exec('DELETE FROM public.connector_writes');
  const id = uuid(41);
  const r = await apply(db, [moveRow(id, BATCH_FULL, FROM, TO, 16, 16, 0)]);
  assert.equal(r.ok, true, r.message);
  assert.equal(await qty(db, BATCH_FULL, FROM), 0);
  assert.equal(await qty(db, BATCH_FULL, TO), 16);
  assert.equal(await remainingOf(db, BATCH_FULL), 16);
  assert.equal(await moveCount(db, BATCH_FULL), 1);
  const move = (await rows(db, 'SELECT from_location_id, to_location_id, quantity::float8 AS quantity, moved_at::text AS moved_at FROM public.batch_moves WHERE id = $1', [id]))[0];
  assert.deepEqual(move, { from_location_id: FROM, to_location_id: TO, quantity: 16, moved_at: '2026-12-21' });
  const log = await rows(db, 'SELECT entity, op FROM public.connector_writes ORDER BY id');
  assert.deepEqual(log, [
    { entity: 'batch_moves', op: 'create' },
    { entity: 'batch_location_balances', op: 'update' },
    { entity: 'batch_location_balances', op: 'create' },
  ]);
});

await check('8. partial transfer and a fractional-free remaining that already matches', async () => {
  await db.exec('DELETE FROM public.connector_writes');
  const r = await apply(db, [moveRow(uuid(42), BATCH_PART, FROM, TO, 6, 16, 0)]);
  assert.equal(r.ok, true, r.message);
  assert.equal(await qty(db, BATCH_PART, FROM), 10);
  assert.equal(await qty(db, BATCH_PART, TO), 6);
  assert.equal(await remainingOf(db, BATCH_PART), 16);
  const entities = (await rows(db, 'SELECT entity FROM public.connector_writes ORDER BY id')).map((row) => row.entity);
  assert.equal(entities.includes('batches'), false);
});

await check('8. drift repair rewrites remaining to the sum of the places and logs the batch', async () => {
  await db.exec('DELETE FROM public.connector_writes');
  const r = await apply(db, [moveRow(uuid(43), BATCH_DRIFT, FROM, TO, 16, 16, 0)]);
  assert.equal(r.ok, true, r.message);
  assert.equal(await qty(db, BATCH_DRIFT, FROM), 0);
  assert.equal(await qty(db, BATCH_DRIFT, TO), 16);
  assert.equal(await remainingOf(db, BATCH_DRIFT), 16);
  const batchLog = await rows(db, "SELECT op FROM public.connector_writes WHERE entity = 'batches'");
  assert.deepEqual(batchLog, [{ op: 'update' }]);
});

await check('8. a second row in the same call sees the balance after the first row', async () => {
  const r = await apply(db, [
    moveRow(uuid(44), BATCH_CHAIN, FROM, TO, 6, 16, 0),
    moveRow(uuid(45), BATCH_CHAIN, FROM, TO, 10, 10, 6),
  ]);
  assert.equal(r.ok, true, r.message);
  assert.equal(await qty(db, BATCH_CHAIN, FROM), 0);
  assert.equal(await qty(db, BATCH_CHAIN, TO), 16);
  assert.equal(await remainingOf(db, BATCH_CHAIN), 16);
  assert.equal(await moveCount(db, BATCH_CHAIN), 2);
});

await check('9. a failure on the second row rolls back the first row', async () => {
  const beforeFrom = await qty(db, BATCH_ATOM, FROM);
  const r = await apply(db, [
    moveRow(uuid(46), BATCH_ATOM, FROM, TO, 6, 16, 0),
    moveRow(uuid(47), BATCH_ATOM, FROM, MISSING, 6, 10, 0),
  ]);
  assert.equal(r.ok, false);
  assert.match(r.message, /refused/);
  assert.equal(await qty(db, BATCH_ATOM, FROM), beforeFrom);
  assert.equal(await qty(db, BATCH_ATOM, TO), null);
  assert.equal(await moveCount(db, BATCH_ATOM), 0);
  assert.equal(await remainingOf(db, BATCH_ATOM), 16);
});

await check('10. a stale from_before conflicts and writes nothing', async () => {
  await db.query('UPDATE public.batch_location_balances SET quantity = 10 WHERE batch_id = $1 AND location_id = $2', [BATCH_STALE, FROM]);
  const r = await apply(db, [moveRow(uuid(48), BATCH_STALE, FROM, TO, 4, 16, 0)]);
  assert.equal(r.ok, false);
  assert.match(r.message, /connector-conflict/);
  assert.equal(r.code, 'P0001');
  assert.equal(await qty(db, BATCH_STALE, FROM), 10);
  assert.equal(await qty(db, BATCH_STALE, TO), null);
  assert.equal(await moveCount(db, BATCH_STALE), 0);
});

await check('11. lock order is batches then balances, and two transfers cannot overdraw one pile', async () => {
  const src = (await rows(db, "SELECT prosrc FROM pg_proc WHERE proname = 'connector_apply_batch_moves'"))[0].prosrc;
  const batchLock = src.indexOf('ORDER BY b.id');
  const balanceLock = src.indexOf('ORDER BY bl.batch_id, bl.location_id');
  assert.ok(batchLock > 0 && balanceLock > batchLock);
  assert.ok(src.indexOf('FOR UPDATE OF b') > 0);
  assert.ok(src.indexOf('FOR UPDATE OF b') < src.indexOf('FOR UPDATE OF bl'));
  const over = await apply(db, [
    moveRow(uuid(49), BATCH_OVER, FROM, TO, 10, 16, 0),
    moveRow(uuid(50), BATCH_OVER, FROM, TO, 10, 6, 10),
  ]);
  assert.equal(over.ok, false);
  assert.match(over.message, /connector-conflict/);
  assert.equal(await qty(db, BATCH_OVER, FROM), 16);
  assert.equal(await moveCount(db, BATCH_OVER), 0);
  const first = await apply(db, [moveRow(uuid(51), BATCH_RACE, FROM, TO, 16, 16, 0)]);
  assert.equal(first.ok, true, first.message);
  const second = await apply(db, [moveRow(uuid(52), BATCH_RACE, FROM, TO, 1, 16, 16)]);
  assert.equal(second.ok, false);
  assert.match(second.message, /connector-conflict/);
  assert.equal(await qty(db, BATCH_RACE, FROM), 0);
  assert.equal(await qty(db, BATCH_RACE, TO), 16);
  assert.equal(await moveCount(db, BATCH_RACE), 1);
});

await check('12. look-only, restore, onboarding, another farm, and a bad token are refused', async () => {
  const row = () => [moveRow(uuid(53), BATCH_ATOM, FROM, TO, 1, 16, 0)];
  await db.query('UPDATE public.gtho_test_flags SET can_save = false');
  let r = await apply(db, row());
  assert.match(r.message, /look-only/);
  await resetFlags(db);
  await db.query('UPDATE public.gtho_test_flags SET restore = true');
  r = await apply(db, row());
  assert.match(r.message, /restore-in-progress/);
  await resetFlags(db);
  await db.query("UPDATE public.gtho_test_flags SET conn_kind = 'onboarding'");
  r = await apply(db, row());
  assert.match(r.message, /onboarding-connection/);
  await resetFlags(db);
  r = await apply(db, [moveRow(uuid(54), BATCH_B, FROM_B, FROM_B, 1, 16, 0)]);
  assert.equal(r.ok, false);
  assert.equal(await qty(db, BATCH_B, FROM_B), 16);
  assert.equal(await moveCount(db, BATCH_B), 0);
  await db.query("UPDATE public.gtho_test_flags SET token_table = 'locations'");
  r = await apply(db, row());
  assert.match(r.message, /pending token must be an insert of batch_moves/);
  await resetFlags(db);
  await db.query('UPDATE public.gtho_test_flags SET op_id = NULL');
  r = await apply(db, row());
  assert.match(r.message, /one-farm-per-account/);
  await resetFlags(db);
  assert.equal(await qty(db, BATCH_ATOM, FROM), 16);
  assert.equal(await moveCount(db, BATCH_ATOM), 0);
});

await check('14. a direct batch_moves insert does not change balances', async () => {
  const before = await qty(db, BATCH_WEB, FROM);
  const inserted = await attempt(db,
    'INSERT INTO public.batch_moves (id, operation_id, batch_id, from_location_id, to_location_id, quantity, moved_at) VALUES ($1, $2, $3, $4, $5, 4, $6)',
    [uuid(60), OP, BATCH_WEB, FROM, TO, '2026-12-21']);
  assert.equal(inserted.ok, true, inserted.message);
  assert.equal(await qty(db, BATCH_WEB, FROM), before);
  assert.equal(await qty(db, BATCH_WEB, TO), null);
  const triggers = await rows(db, `SELECT count(*)::int AS n FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relname = 'batch_moves' AND NOT t.tgisinternal`);
  assert.equal(triggers[0].n, 0);
});

await check('13. anon cannot execute; authenticated can; rollback drops both functions and restores the stamp', async () => {
  await db.exec('SET ROLE anon');
  const anonCall = await attempt(db, 'SELECT public.connector_apply_batch_moves($1::uuid, $2::jsonb)', [CALL, '[]']);
  await db.exec('RESET ROLE');
  assert.equal(anonCall.ok, false);
  assert.equal(anonCall.code, '42501');
  await db.query('UPDATE public.gtho_test_flags SET can_save = false');
  await db.exec('SET ROLE authenticated');
  const authCall = await attempt(db, 'SELECT public.connector_apply_batch_moves($1::uuid, $2::jsonb)', [CALL, JSON.stringify([moveRow(uuid(61), BATCH_WEB, FROM, TO, 1, 16, 0)])]);
  await db.exec('RESET ROLE');
  await resetFlags(db);
  assert.match(authCall.message, /look-only/);
  const rolled = await run(db, rollback072);
  if (rolled) throw new Error('rollback failed: ' + rolled.message);
  const gone = await rows(db, "SELECT to_regprocedure('public.connector_apply_batch_moves(uuid,jsonb)') AS apply, to_regprocedure('public.connector_batch_transfer_token(uuid)') AS token");
  assert.equal(gone[0].apply, null);
  assert.equal(gone[0].token, null);
  const stamps = await rows(db, 'SELECT schema_version FROM public.operations ORDER BY name');
  assert.deepEqual(stamps.map((r) => r.schema_version), [71, 71]);
});

console.log(passed + ' checks passed');
for (const name of results) console.log('  ' + name);
await db.close();
