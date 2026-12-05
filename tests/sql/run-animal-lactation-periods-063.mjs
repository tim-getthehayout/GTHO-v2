/**
 * Disposable PostgreSQL/WASM harness for held migration 063
 * (animal_lactation_periods). Never accepts a database URL.
 * Applies 063 only inside this PGlite fixture.
 * PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15
 * (pgcrypto from its contrib).
 *
 * Test 34: constraints, RLS shape, 060 bot guard, idempotent re-run;
 * the connector_look_only_* trio is present when connector_can_save() exists,
 * and a re-run does not duplicate it.
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const PGLITE_MODULE = process.env.PGLITE_MODULE || '';
const { PGlite } = await import(PGLITE_MODULE || '@electric-sql/pglite');
const { pgcrypto } = await import(PGLITE_MODULE
  ? new URL('./contrib/pgcrypto.js', pathToFileURL(PGLITE_MODULE)).href
  : '@electric-sql/pglite/contrib/pgcrypto');

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const migration = readFileSync(join(root, 'supabase/migrations/063_animal_lactation_periods.sql'), 'utf8');
const rollback = readFileSync(join(root, 'tests/sql/063-animal-lactation-periods-rollback.sql'), 'utf8');

const OP = '00000000-0000-4000-8000-000000000063';
const ANIMAL = '10000000-0000-4000-8000-000000000063';

let passed = 0;
function ok(label) { passed += 1; console.log(`  ok ${label}`); }

async function newDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    DO $roles$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon;
      END IF;
    END
    $roles$;

    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;

    CREATE TABLE public.operations (
      id uuid PRIMARY KEY,
      name text,
      schema_version integer NOT NULL DEFAULT 62
    );
    CREATE TABLE public.animals (
      id uuid PRIMARY KEY,
      operation_id uuid REFERENCES public.operations(id),
      name text
    );
    CREATE TABLE public.operation_members (
      operation_id uuid NOT NULL REFERENCES public.operations(id),
      user_id uuid NOT NULL,
      accepted_at timestamptz,
      PRIMARY KEY (operation_id, user_id)
    );

    CREATE OR REPLACE FUNCTION public.is_operation_member(p_operation_id uuid) RETURNS boolean
    LANGUAGE sql STABLE AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.operation_members
        WHERE operation_id = p_operation_id
          AND user_id = auth.uid()
          AND accepted_at IS NOT NULL
      );
    $$;

    CREATE OR REPLACE FUNCTION public.is_bot() RETURNS boolean
    LANGUAGE sql STABLE AS $$ SELECT false $$;

    CREATE OR REPLACE FUNCTION public.connector_gate_open() RETURNS boolean
    LANGUAGE sql STABLE AS $$ SELECT false $$;

    INSERT INTO public.operations VALUES ('${OP}', 'Op', 62);
    INSERT INTO public.animals VALUES ('${ANIMAL}', '${OP}', 'Ewe lot');
  `);
  return db;
}

async function apply063(db) {
  await db.exec(migration);
}

async function policyNames(db) {
  const r = await db.query(`
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'animal_lactation_periods'
    ORDER BY policyname
  `);
  return r.rows.map((row) => row.policyname);
}

const db = await newDb();
await apply063(db);

{
  const cols = await db.query(`
    SELECT column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'animal_lactation_periods'
    ORDER BY ordinal_position
  `);
  const names = cols.rows.map((r) => r.column_name);
  for (const col of ['id', 'operation_id', 'animal_id', 'head_count', 'start_date', 'end_date', 'calved_on', 'notes', 'created_at', 'updated_at']) {
    assert.ok(names.includes(col), `missing column ${col}`);
  }
  const end = cols.rows.find((r) => r.column_name === 'end_date');
  assert.equal(end.is_nullable, 'YES');
  const start = cols.rows.find((r) => r.column_name === 'start_date');
  assert.equal(start.is_nullable, 'NO');
  ok('table columns and nullability');
}

{
  const stamp = await db.query('SELECT schema_version FROM public.operations');
  assert.equal(stamp.rows[0].schema_version, 63);
  ok('stamp 63');
}

{
  const rls = await db.query(`
    SELECT c.relrowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'animal_lactation_periods'
  `);
  assert.equal(rls.rows[0].relrowsecurity, true);
  ok('RLS enabled');
}

{
  const names = await policyNames(db);
  for (const p of [
    'animal_lactation_periods_select',
    'animal_lactation_periods_insert',
    'animal_lactation_periods_update',
    'animal_lactation_periods_delete',
    'connector_gate',
  ]) {
    assert.ok(names.includes(p), `missing policy ${p}`);
  }
  assert.equal(names.filter((n) => n.startsWith('connector_look_only_')).length, 0);
  ok('RLS shape and 060 bot guard; no look-only trio without connector_can_save');
}

{
  const defs = await db.query(`
    SELECT conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE conrelid = 'public.animal_lactation_periods'::regclass
      AND conname LIKE 'animal_lactation_periods_%'
    ORDER BY conname
  `);
  const byName = Object.fromEntries(defs.rows.map((r) => [r.conname, r.def]));
  assert.match(byName.animal_lactation_periods_head_count_ck, /head_count > 0/);
  assert.match(byName.animal_lactation_periods_end_date_ck, /end_date IS NULL.*end_date > start_date/i);
  assert.match(byName.animal_lactation_periods_calved_on_ck, /calved_on <= start_date/i);
  ok('check constraints');
}

{
  const rowId = '20000000-0000-4000-8000-000000000063';
  await db.query(`
    INSERT INTO public.animal_lactation_periods
      (id, operation_id, animal_id, head_count, start_date, end_date, calved_on)
    VALUES ($1, $2, $3, 20, '2026-03-01', NULL, '2026-03-01')
  `, [rowId, OP, ANIMAL]);

  async function rejected(sql, params, label) {
    let failed = false;
    try {
      await db.query(sql, params);
    } catch {
      failed = true;
    }
    assert.equal(failed, true, label);
  }

  await rejected(
    `INSERT INTO public.animal_lactation_periods
      (id, operation_id, animal_id, head_count, start_date, calved_on)
     VALUES ('20000000-0000-4000-8000-000000000001', $1, $2, 0, '2026-03-01', '2026-03-01')`,
    [OP, ANIMAL],
    'head_count 0 rejected',
  );
  await rejected(
    `INSERT INTO public.animal_lactation_periods
      (id, operation_id, animal_id, head_count, start_date, end_date, calved_on)
     VALUES ('20000000-0000-4000-8000-000000000002', $1, $2, 5, '2026-03-01', '2026-03-01', '2026-03-01')`,
    [OP, ANIMAL],
    'end_date = start_date rejected',
  );
  await rejected(
    `INSERT INTO public.animal_lactation_periods
      (id, operation_id, animal_id, head_count, start_date, calved_on)
     VALUES ('20000000-0000-4000-8000-000000000003', $1, $2, 5, '2026-03-01', '2026-03-02')`,
    [OP, ANIMAL],
    'calved_on after start_date rejected',
  );
  ok('invalid rows rejected');
}

{
  const before = await policyNames(db);
  await apply063(db);
  const after = await policyNames(db);
  assert.deepEqual(after, before);
  const stamp = await db.query('SELECT schema_version FROM public.operations');
  assert.equal(stamp.rows[0].schema_version, 63);
  const count = await db.query('SELECT count(*)::int AS n FROM public.animal_lactation_periods');
  assert.equal(count.rows[0].n, 1);
  ok('idempotent re-run without connector_can_save');
}

{
  await db.exec(`
    CREATE OR REPLACE FUNCTION public.connector_can_save() RETURNS boolean
    LANGUAGE sql STABLE AS $$ SELECT false $$;
  `);
  await apply063(db);
  const names = await policyNames(db);
  for (const p of ['connector_look_only_insert', 'connector_look_only_update', 'connector_look_only_delete']) {
    assert.ok(names.includes(p), `missing ${p} after connector_can_save exists`);
  }
  ok('look-only trio present when connector_can_save() exists');

  const before = names;
  await apply063(db);
  const after = await policyNames(db);
  assert.deepEqual(after, before);
  assert.equal(after.filter((n) => n.startsWith('connector_look_only_')).length, 3);
  ok('re-run does not duplicate the look-only trio');
}

{
  await db.exec(rollback);
  const tables = await db.query(`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename = 'animal_lactation_periods'
  `);
  assert.equal(tables.rows.length, 0);
  const stamp = await db.query('SELECT schema_version FROM public.operations');
  assert.equal(stamp.rows[0].schema_version, 62);
  ok('rollback drops the table and returns the stamp to 62');
}

await db.close();
console.log(`Migration 063 animal_lactation_periods: ${passed} PostgreSQL/WASM checks passed. No live database accessed.`);
