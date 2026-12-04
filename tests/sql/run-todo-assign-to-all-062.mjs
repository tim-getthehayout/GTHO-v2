/**
 * Disposable PostgreSQL/WASM harness for held migration 062 (todos.assign_to_all).
 * Never accepts a database URL. Applies 062 only inside this PGlite fixture.
 * PGLITE_MODULE points at a scratch install when needed.
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const migration = readFileSync(join(root, 'supabase/migrations/062_todo_assign_to_all.sql'), 'utf8');
const rollback = readFileSync(join(root, 'tests/sql/062-todo-assign-to-all-rollback.sql'), 'utf8');

let passed = 0;
function ok(label) { passed += 1; console.log(`  ok ${label}`); }

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE public.operations (
      id uuid PRIMARY KEY,
      name text,
      schema_version integer NOT NULL DEFAULT 60
    );
    CREATE TABLE public.todos (
      id uuid PRIMARY KEY,
      operation_id uuid REFERENCES public.operations(id),
      title text NOT NULL,
      status text NOT NULL DEFAULT 'open'
    );
    INSERT INTO public.operations VALUES
      ('00000000-0000-4000-8000-000000000062', 'Op', 60);
    INSERT INTO public.todos VALUES
      ('10000000-0000-4000-8000-000000000061', '00000000-0000-4000-8000-000000000062', 'Unassigned fixture', 'open'),
      ('10000000-0000-4000-8000-000000000062', '00000000-0000-4000-8000-000000000062', 'Closed fixture', 'closed');
  `);
  await db.exec(migration);
  return db;
}

const db = await fixture();

{
  const cols = await db.query(`
    SELECT column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'todos' AND column_name = 'assign_to_all'
  `);
  assert.equal(cols.rows.length, 1);
  assert.equal(cols.rows[0].data_type, 'boolean');
  assert.equal(cols.rows[0].is_nullable, 'NO');
  assert.match(String(cols.rows[0].column_default), /false/i);
  ok('column exists boolean NOT NULL DEFAULT false');
}

{
  const stamp = await db.query('SELECT schema_version FROM public.operations');
  assert.equal(stamp.rows[0].schema_version, 62);
  ok('stamp 62');
}

{
  const rows = await db.query('SELECT title, assign_to_all FROM public.todos ORDER BY title');
  assert.equal(rows.rows.length, 2);
  assert.equal(rows.rows[0].assign_to_all, false);
  assert.equal(rows.rows[1].assign_to_all, false);
  ok('existing rows stay false (no backfill to All)');
}

{
  await db.query(`UPDATE public.todos SET assign_to_all = true WHERE title = 'Unassigned fixture'`);
  const row = await db.query(`SELECT assign_to_all FROM public.todos WHERE title = 'Unassigned fixture'`);
  assert.equal(row.rows[0].assign_to_all, true);
  ok('true is allowed');
}

{
  await db.exec(rollback);
  const cols = await db.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'todos' AND column_name = 'assign_to_all'
  `);
  assert.equal(cols.rows.length, 0);
  const stamp = await db.query('SELECT schema_version FROM public.operations');
  assert.equal(stamp.rows[0].schema_version, 60);
  ok('rollback drops the column and returns the stamp to 60 (isolated fixture; 61 when 061 is applied)');
}

await db.close();
console.log(`Migration 062 todo assign_to_all: ${passed} PostgreSQL/WASM checks passed. No live database accessed.`);
