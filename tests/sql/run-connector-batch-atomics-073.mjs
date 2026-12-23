// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// 073 (Farm Assistant stored-feed atomics): connector_apply_batch_placements and
// connector_apply_feed_deliveries. Reuses connector_batch_transfer_token from 072.
// Brief: session_briefs/OI-0355_F1_F3_MCP_BATCH_ATOMICS_2026-12-23.md §9 items 5–7.
// Stubs stand in for the connector functions 073 calls. No trigger is added.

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
const migration073 = readFileSync(new URL('073_connector_batch_atomics.sql', MIGRATIONS), 'utf8');
const rollback073 = readFileSync(new URL('./073-connector-batch-atomics-rollback.sql', import.meta.url), 'utf8');

for (const marker of [
  'BEGIN;', 'COMMIT;',
  "FILE ONLY until Tim's apply card with a verified backup.",
  'SECURITY INVOKER',
  'SET search_path = public, pg_temp',
  'CREATE OR REPLACE FUNCTION public.connector_apply_batch_placements(p_commit_call_id uuid, p_rows jsonb)',
  'CREATE OR REPLACE FUNCTION public.connector_apply_feed_deliveries(p_commit_call_id uuid, p_op text, p_rows jsonb)',
  'REVOKE ALL ON FUNCTION public.connector_apply_batch_placements(uuid, jsonb) FROM PUBLIC, anon;',
  'GRANT EXECUTE ON FUNCTION public.connector_apply_batch_placements(uuid, jsonb) TO authenticated;',
  'REVOKE ALL ON FUNCTION public.connector_apply_feed_deliveries(uuid, text, jsonb) FROM PUBLIC, anon;',
  'GRANT EXECUTE ON FUNCTION public.connector_apply_feed_deliveries(uuid, text, jsonb) TO authenticated;',
  'ORDER BY b.id',
  'ORDER BY bl.batch_id, bl.location_id',
  'FOR UPDATE OF b',
  'FOR UPDATE OF bl',
  'UPDATE public.operations SET schema_version = 73 WHERE schema_version < 73;',
]) assert.ok(migration073.includes(marker), '073 SQL must contain "' + marker + '"');
assert.equal(migration073.includes('CREATE TRIGGER'), false, '073 must not add a trigger');
assert.equal(migration073.includes('CREATE TABLE'), false, '073 must not add a table');
assert.equal(migration073.includes('connector_batch_transfer_token'), true, '073 reuses the 072 token helper');
assert.equal(migration073.includes('CREATE OR REPLACE FUNCTION public.connector_batch_transfer_token'), false, '073 must not replace the token helper');
assert.match(rollback073, /DROP FUNCTION IF EXISTS public\.connector_apply_batch_placements\(uuid, jsonb\)/);
assert.match(rollback073, /DROP FUNCTION IF EXISTS public\.connector_apply_feed_deliveries\(uuid, text, jsonb\)/);
assert.match(rollback073, /schema_version = 72 WHERE schema_version = 73/);
assert.equal(/DROP FUNCTION[^;]*connector_batch_transfer_token/.test(rollback073), false);

const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const OP = uuid(1);
const OPB = uuid(2);
const FROM = uuid(11);
const TO = uuid(12);
const OTHER = uuid(13);
const MISSING = uuid(19);
const FROM_B = uuid(14);
const PLACE = uuid(31);
const SPLIT = uuid(32);
const STALE_P = uuid(33);
const ATOM_P = uuid(34);
const RACE_P = uuid(35);
const ALREADY = uuid(36);
const FEED = uuid(37);
const LOOSE = uuid(38);
const EDIT = uuid(39);
const FEED_STALE = uuid(40);
const FEED_OVER = uuid(41);
const FEED_RACE = uuid(42);
const FEED_ATOM = uuid(43);
const FEED_B = uuid(44);
const WEB = uuid(45);
const CALL = uuid(90);
const EVENT = uuid(70);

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
    CREATE TABLE public.event_feed_entries(
      id uuid PRIMARY KEY, operation_id uuid NOT NULL, event_id uuid, batch_id uuid, location_id uuid,
      date date, time text, quantity numeric, entry_type text, destination_type text,
      destination_event_id uuid, source_event_id uuid, source_location_id uuid, feed_type_id uuid,
      unit_snapshot text, weight_per_unit_kg_snapshot numeric, dm_pct_snapshot numeric, kind text,
      transfer_id uuid, return_batch_id uuid, return_storage_location_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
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
  const batch = async (id, name, remaining, op = OP) => {
    await db.query(
      'INSERT INTO public.batches (id, operation_id, name, remaining, unit, archived) VALUES ($1, $2, $3, $4, $5, false)',
      [id, op, name, remaining, 'bales'],
    );
  };
  const pile = async (id, name, remaining, qty, loc = FROM, op = OP) => {
    await batch(id, name, remaining, op);
    await db.query(
      'INSERT INTO public.batch_location_balances (operation_id, batch_id, location_id, quantity) VALUES ($1, $2, $3, $4)',
      [op, id, loc, qty],
    );
  };
  await batch(PLACE, 'Place', 16);
  await batch(SPLIT, 'Split', 16);
  await batch(STALE_P, 'Stale place', 16);
  await batch(ATOM_P, 'Atom place', 16);
  await batch(RACE_P, 'Race place', 16);
  await pile(ALREADY, 'Already', 16, 16, TO);
  await pile(FEED, 'Feed', 16, 16);
  await batch(LOOSE, 'Loose', 16);
  await pile(EDIT, 'Edit', 10, 10);
  await pile(FEED_STALE, 'Feed stale', 16, 16);
  await pile(FEED_OVER, 'Feed over', 16, 16);
  await pile(FEED_RACE, 'Feed race', 16, 16);
  await pile(FEED_ATOM, 'Feed atom', 16, 16);
  await pile(FEED_B, 'Other feed', 16, 16, FROM_B, OPB);
  await pile(WEB, 'Web', 16, 16);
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
const feedCount = async (db, batch) => (await rows(db, 'SELECT count(*)::int AS n FROM public.event_feed_entries WHERE batch_id = $1', [batch]))[0].n;
const balanceCount = async (db, batch) => (await rows(db, 'SELECT count(*)::int AS n FROM public.batch_location_balances WHERE batch_id = $1', [batch]))[0].n;

function placeRow(id, batch, to, quantity, remainingBefore) {
  return {
    id, before: null, place_mode: 'create', remaining_before: remainingBefore,
    after: {
      id, batch_id: batch, from_location_id: null, to_location_id: to,
      quantity, moved_at: '2026-12-21', notes: null,
    },
  };
}
function feedRow(id, batch, quantity, stockBefore, placed, source) {
  const after = {
    id, event_id: EVENT, batch_id: batch, location_id: TO, date: '2026-12-21',
    time: '08:00', quantity, entry_type: 'delivery', source_location_id: source ?? null,
  };
  return { id, before: null, placed, stock_before: stockBefore, after };
}
const place = (db, list) => attempt(db, 'SELECT public.connector_apply_batch_placements($1::uuid, $2::jsonb) AS result', [CALL, JSON.stringify(list)]);
const feed = (db, op, list) => attempt(db, 'SELECT public.connector_apply_feed_deliveries($1::uuid, $2, $3::jsonb) AS result', [CALL, op, JSON.stringify(list)]);

async function resetFlags(db) {
  await db.query("UPDATE public.gtho_test_flags SET can_save = true, restore = false, op_id = $1, conn_kind = 'farm_assistant', token_tool = 'insert', token_table = 'batch_moves', token_missing = false", [OP]);
}
async function feedToken(db, tool = 'insert') {
  await db.query('UPDATE public.gtho_test_flags SET token_tool = $1, token_table = $2', [tool, 'event_feed_entries']);
}

const db = await newDb();
const applied072 = await run(db, migration072);
if (applied072) throw new Error('072 apply failed: ' + applied072.message);
await check('072 stamps 72 before 073', async () => {
  const stamps = await rows(db, 'SELECT schema_version FROM public.operations ORDER BY name');
  assert.deepEqual(stamps.map((r) => r.schema_version), [72, 72]);
});
const applied073 = await run(db, migration073);
if (applied073) throw new Error('073 apply failed: ' + applied073.message);

await check('stamp 73 on every operation', async () => {
  const stamps = await rows(db, 'SELECT schema_version FROM public.operations ORDER BY name');
  assert.deepEqual(stamps.map((r) => r.schema_version), [73, 73]);
});

await check('5. a first placement creates the balance and the move and leaves remaining', async () => {
  await db.exec('DELETE FROM public.connector_writes');
  const id = uuid(101);
  const r = await place(db, [placeRow(id, PLACE, TO, 16, 16)]);
  assert.equal(r.ok, true, r.message);
  assert.equal(await qty(db, PLACE, TO), 16);
  assert.equal(await balanceCount(db, PLACE), 1);
  assert.equal(await remainingOf(db, PLACE), 16);
  assert.equal(await moveCount(db, PLACE), 1);
  const move = (await rows(db, 'SELECT from_location_id, to_location_id, quantity::float8 AS quantity FROM public.batch_moves WHERE id = $1', [id]))[0];
  assert.deepEqual(move, { from_location_id: null, to_location_id: TO, quantity: 16 });
  const log = await rows(db, 'SELECT entity, op FROM public.connector_writes ORDER BY id');
  assert.deepEqual(log, [
    { entity: 'batch_location_balances', op: 'create' },
    { entity: 'batch_moves', op: 'create' },
  ]);
});

await check('5. a split placement writes both places and keeps remaining', async () => {
  const r = await place(db, [
    placeRow(uuid(102), SPLIT, TO, 10, 16),
    placeRow(uuid(103), SPLIT, OTHER, 6, 16),
  ]);
  assert.equal(r.ok, true, r.message);
  assert.equal(await qty(db, SPLIT, TO), 10);
  assert.equal(await qty(db, SPLIT, OTHER), 6);
  assert.equal(await remainingOf(db, SPLIT), 16);
  assert.equal(await moveCount(db, SPLIT), 2);
});

await check('5. a stale remaining_before conflicts and writes nothing', async () => {
  await db.query('UPDATE public.batches SET remaining = 10 WHERE id = $1', [STALE_P]);
  const r = await place(db, [placeRow(uuid(104), STALE_P, TO, 16, 16)]);
  assert.equal(r.ok, false);
  assert.match(r.message, /connector-conflict/);
  assert.equal(r.code, 'P0001');
  assert.equal(await balanceCount(db, STALE_P), 0);
  assert.equal(await moveCount(db, STALE_P), 0);
  assert.equal(await remainingOf(db, STALE_P), 10);
});

await check('5. a failure on the second placement rolls back the first', async () => {
  const r = await place(db, [
    placeRow(uuid(105), ATOM_P, TO, 10, 16),
    placeRow(uuid(106), ATOM_P, MISSING, 6, 16),
  ]);
  assert.equal(r.ok, false);
  assert.match(r.message, /refused/);
  assert.equal(await balanceCount(db, ATOM_P), 0);
  assert.equal(await moveCount(db, ATOM_P), 0);
  assert.equal(await remainingOf(db, ATOM_P), 16);
});

await check('5. a batch that already has a balance conflicts, and a second placement cannot double-place', async () => {
  const already = await place(db, [placeRow(uuid(107), ALREADY, OTHER, 16, 16)]);
  assert.equal(already.ok, false);
  assert.match(already.message, /connector-conflict/);
  assert.equal(await qty(db, ALREADY, TO), 16);
  assert.equal(await moveCount(db, ALREADY), 0);
  const first = await place(db, [placeRow(uuid(108), RACE_P, TO, 16, 16)]);
  assert.equal(first.ok, true, first.message);
  const second = await place(db, [placeRow(uuid(109), RACE_P, OTHER, 16, 16)]);
  assert.equal(second.ok, false);
  assert.match(second.message, /connector-conflict/);
  assert.equal(await qty(db, RACE_P, TO), 16);
  assert.equal(await qty(db, RACE_P, OTHER), null);
  assert.equal(await moveCount(db, RACE_P), 1);
});

await check('6. a delivery deducts the balance and syncs remaining', async () => {
  await feedToken(db);
  await db.exec('DELETE FROM public.connector_writes');
  const id = uuid(120);
  const r = await feed(db, 'insert', [feedRow(id, FEED, 6, 16, true, FROM)]);
  assert.equal(r.ok, true, r.message);
  assert.equal(await qty(db, FEED, FROM), 10);
  assert.equal(await remainingOf(db, FEED), 10);
  assert.equal(await feedCount(db, FEED), 1);
  const entry = (await rows(db, 'SELECT quantity::float8 AS quantity, source_location_id FROM public.event_feed_entries WHERE id = $1', [id]))[0];
  assert.deepEqual(entry, { quantity: 6, source_location_id: FROM });
  const entities = (await rows(db, 'SELECT entity, op FROM public.connector_writes ORDER BY id')).map((row) => row.entity + ':' + row.op);
  assert.deepEqual(entities, ['batch_location_balances:update', 'batches:update', 'event_feed_entries:create']);
});

await check('6. an unplaced delivery lowers remaining and creates no balance', async () => {
  await feedToken(db);
  const r = await feed(db, 'insert', [feedRow(uuid(121), LOOSE, 6, 16, false, null)]);
  assert.equal(r.ok, true, r.message);
  assert.equal(await remainingOf(db, LOOSE), 10);
  assert.equal(await balanceCount(db, LOOSE), 0);
  assert.equal(await feedCount(db, LOOSE), 1);
});

await check('6. a stale stock_before conflicts and writes nothing', async () => {
  await feedToken(db);
  await db.query('UPDATE public.batch_location_balances SET quantity = 10 WHERE batch_id = $1 AND location_id = $2', [FEED_STALE, FROM]);
  const r = await feed(db, 'insert', [feedRow(uuid(122), FEED_STALE, 4, 16, true, FROM)]);
  assert.equal(r.ok, false);
  assert.match(r.message, /connector-conflict/);
  assert.equal(r.code, 'P0001');
  assert.equal(await qty(db, FEED_STALE, FROM), 10);
  assert.equal(await feedCount(db, FEED_STALE), 0);
  assert.equal(await remainingOf(db, FEED_STALE), 16);
});

await check('6. two deliveries cannot together overdraw one pile, and a later delivery sees the first', async () => {
  await feedToken(db);
  const over = await feed(db, 'insert', [
    feedRow(uuid(123), FEED_OVER, 10, 16, true, FROM),
    feedRow(uuid(124), FEED_OVER, 10, 16, true, FROM),
  ]);
  assert.equal(over.ok, false);
  assert.match(over.message, /connector-conflict/);
  assert.equal(await qty(db, FEED_OVER, FROM), 16);
  assert.equal(await feedCount(db, FEED_OVER), 0);
  const honest = await feed(db, 'insert', [
    feedRow(uuid(125), FEED_OVER, 10, 16, true, FROM),
    feedRow(uuid(126), FEED_OVER, 10, 6, true, FROM),
  ]);
  assert.equal(honest.ok, false);
  assert.match(honest.message, /connector-conflict/);
  assert.equal(await qty(db, FEED_OVER, FROM), 16);
  assert.equal(await feedCount(db, FEED_OVER), 0);
  const first = await feed(db, 'insert', [feedRow(uuid(127), FEED_RACE, 16, 16, true, FROM)]);
  assert.equal(first.ok, true, first.message);
  const second = await feed(db, 'insert', [feedRow(uuid(128), FEED_RACE, 1, 16, true, FROM)]);
  assert.equal(second.ok, false);
  assert.match(second.message, /connector-conflict/);
  assert.equal(await qty(db, FEED_RACE, FROM), 0);
  assert.equal(await remainingOf(db, FEED_RACE), 0);
  assert.equal(await feedCount(db, FEED_RACE), 1);
});

await check('6. a feeding edit puts the old quantity back and then deducts the new one', async () => {
  await feedToken(db, 'update');
  const feedId = uuid(129);
  await db.query(
    `INSERT INTO public.event_feed_entries (id, operation_id, event_id, batch_id, location_id, source_location_id, date, quantity, entry_type)
     VALUES ($1, $2, $3, $4, $5, $6, '2026-12-21', 4, 'delivery')`,
    [feedId, OP, EVENT, EDIT, TO, FROM],
  );
  const row = {
    id: feedId,
    stock_edit: true,
    placed: true,
    stock_before: 14,
    restore: { batch_id: EDIT, source_location_id: FROM, quantity: 4, placed: true, stock_before: 10 },
    after: {
      id: feedId, event_id: EVENT, batch_id: EDIT, location_id: TO, source_location_id: FROM,
      date: '2026-12-21', quantity: 6, entry_type: 'delivery',
    },
  };
  const r = await feed(db, 'update', [row]);
  assert.equal(r.ok, true, r.message);
  assert.equal(await qty(db, EDIT, FROM), 8);
  assert.equal(await remainingOf(db, EDIT), 8);
  const entry = (await rows(db, 'SELECT quantity::float8 AS quantity FROM public.event_feed_entries WHERE id = $1', [feedId]))[0];
  assert.equal(entry.quantity, 6);
});

await check('6. a failure on the second delivery rolls back the first', async () => {
  await feedToken(db, 'insert');
  const before = await qty(db, FEED_ATOM, FROM);
  const r = await feed(db, 'insert', [
    feedRow(uuid(130), FEED_ATOM, 4, 16, true, FROM),
    feedRow(uuid(131), FEED_ATOM, 4, 12, true, MISSING),
  ]);
  assert.equal(r.ok, false);
  assert.match(r.message, /refused|connector-conflict/);
  assert.equal(await qty(db, FEED_ATOM, FROM), before);
  assert.equal(await feedCount(db, FEED_ATOM), 0);
  assert.equal(await remainingOf(db, FEED_ATOM), 16);
});

await check('7. lock order is batches then balances', async () => {
  for (const name of ['connector_apply_batch_placements', 'connector_apply_feed_deliveries']) {
    const src = (await rows(db, 'SELECT prosrc FROM pg_proc WHERE proname = $1', [name]))[0].prosrc;
    const batchLock = src.indexOf('ORDER BY b.id');
    const balanceLock = src.indexOf('ORDER BY bl.batch_id, bl.location_id');
    assert.ok(batchLock > 0 && balanceLock > batchLock, name);
    assert.ok(src.indexOf('FOR UPDATE OF b') > 0 && src.indexOf('FOR UPDATE OF b') < src.indexOf('FOR UPDATE OF bl'), name);
  }
});

await check('7. look-only, restore, onboarding, another farm, and a bad token are refused', async () => {
  const row = () => [placeRow(uuid(140), ATOM_P, TO, 16, 16)];
  await db.query('UPDATE public.gtho_test_flags SET can_save = false');
  let r = await place(db, row());
  assert.match(r.message, /look-only/);
  await resetFlags(db);
  await db.query('UPDATE public.gtho_test_flags SET restore = true');
  r = await place(db, row());
  assert.match(r.message, /restore-in-progress/);
  await resetFlags(db);
  await db.query("UPDATE public.gtho_test_flags SET conn_kind = 'onboarding'");
  r = await place(db, row());
  assert.match(r.message, /onboarding-connection/);
  await resetFlags(db);
  await feedToken(db);
  await db.query("UPDATE public.gtho_test_flags SET conn_kind = 'onboarding'");
  r = await feed(db, 'insert', [feedRow(uuid(141), FEED_ATOM, 1, 16, true, FROM)]);
  assert.match(r.message, /onboarding-connection/);
  await resetFlags(db);
  r = await place(db, [placeRow(uuid(142), FEED_B, FROM_B, 16, 16)]);
  assert.equal(r.ok, false);
  assert.equal(await qty(db, FEED_B, FROM_B), 16);
  assert.equal(await moveCount(db, FEED_B), 0);
  await feedToken(db);
  r = await feed(db, 'insert', [feedRow(uuid(143), FEED_B, 1, 16, true, FROM_B)]);
  assert.equal(r.ok, false);
  assert.equal(await qty(db, FEED_B, FROM_B), 16);
  assert.equal(await feedCount(db, FEED_B), 0);
  await db.query("UPDATE public.gtho_test_flags SET token_table = 'locations'");
  r = await place(db, row());
  assert.match(r.message, /pending token must be an insert of batch_moves/);
  await resetFlags(db);
  await feedToken(db);
  await db.query("UPDATE public.gtho_test_flags SET token_tool = 'archive'");
  r = await feed(db, 'insert', [feedRow(uuid(144), FEED_ATOM, 1, 16, true, FROM)]);
  assert.match(r.message, /pending token must match the feeding/);
  await resetFlags(db);
  r = await feed(db, 'upsert', [feedRow(uuid(145), FEED_ATOM, 1, 16, true, FROM)]);
  assert.equal(r.code, '22023');
  await db.query('UPDATE public.gtho_test_flags SET op_id = NULL');
  r = await place(db, row());
  assert.match(r.message, /one-farm-per-account/);
  await resetFlags(db);
  assert.equal(await balanceCount(db, ATOM_P), 0);
  assert.equal(await qty(db, FEED_ATOM, FROM), 16);
});

await check('7. a direct move or feeding insert does not change balances', async () => {
  const before = await qty(db, WEB, FROM);
  const inserted = await attempt(db,
    'INSERT INTO public.batch_moves (id, operation_id, batch_id, from_location_id, to_location_id, quantity, moved_at) VALUES ($1, $2, $3, $4, $5, 4, $6)',
    [uuid(160), OP, WEB, FROM, TO, '2026-12-21']);
  assert.equal(inserted.ok, true, inserted.message);
  const fed = await attempt(db,
    `INSERT INTO public.event_feed_entries (id, operation_id, event_id, batch_id, location_id, source_location_id, date, quantity, entry_type)
     VALUES ($1, $2, $3, $4, $5, $6, '2026-12-21', 4, 'delivery')`,
    [uuid(161), OP, EVENT, WEB, TO, FROM]);
  assert.equal(fed.ok, true, fed.message);
  assert.equal(await qty(db, WEB, FROM), before);
  assert.equal(await qty(db, WEB, TO), null);
  assert.equal(await remainingOf(db, WEB), 16);
  const triggers = await rows(db, `SELECT c.relname FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relname IN ('batch_moves', 'batch_location_balances', 'event_feed_entries') AND NOT t.tgisinternal`);
  assert.equal(triggers.length, 0);
});

await check('7. anon cannot execute; authenticated can; rollback drops the two functions and restores stamp 72', async () => {
  await db.exec('SET ROLE anon');
  const anonPlace = await attempt(db, 'SELECT public.connector_apply_batch_placements($1::uuid, $2::jsonb)', [CALL, '[]']);
  const anonFeed = await attempt(db, 'SELECT public.connector_apply_feed_deliveries($1::uuid, $2, $3::jsonb)', [CALL, 'insert', '[]']);
  await db.exec('RESET ROLE');
  assert.equal(anonPlace.ok, false);
  assert.equal(anonPlace.code, '42501');
  assert.equal(anonFeed.ok, false);
  assert.equal(anonFeed.code, '42501');
  await db.query('UPDATE public.gtho_test_flags SET can_save = false');
  await db.exec('SET ROLE authenticated');
  const authCall = await attempt(db, 'SELECT public.connector_apply_batch_placements($1::uuid, $2::jsonb)', [CALL, JSON.stringify([placeRow(uuid(162), ATOM_P, TO, 16, 16)])]);
  await db.exec('RESET ROLE');
  await resetFlags(db);
  assert.match(authCall.message, /look-only/);
  const rolled = await run(db, rollback073);
  if (rolled) throw new Error('rollback failed: ' + rolled.message);
  const gone = await rows(db, `SELECT
      to_regprocedure('public.connector_apply_batch_placements(uuid,jsonb)') AS place,
      to_regprocedure('public.connector_apply_feed_deliveries(uuid,text,jsonb)') AS feed,
      to_regprocedure('public.connector_batch_transfer_token(uuid)') AS token,
      to_regprocedure('public.connector_apply_batch_moves(uuid,jsonb)') AS moves`);
  assert.equal(gone[0].place, null);
  assert.equal(gone[0].feed, null);
  assert.ok(gone[0].token);
  assert.ok(gone[0].moves);
  const stamps = await rows(db, 'SELECT schema_version FROM public.operations ORDER BY name');
  assert.deepEqual(stamps.map((r) => r.schema_version), [72, 72]);
});

console.log(passed + ' checks passed');
for (const name of results) console.log('  ' + name);
await db.close();
