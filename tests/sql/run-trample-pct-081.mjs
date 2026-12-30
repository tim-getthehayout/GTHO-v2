// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// Applies supabase/migrations/081_paddock_observation_trample_pct.sql against a stub schema
// modeling post-080 paddock_observations and operations.
// Verifies trample_pct is a nullable numeric with no default, the CHECK allows NULL or 0..100,
// existing rows stay NULL, operations are stamped 81, and a re-run is idempotent.
// Skips with exit 0 when @electric-sql/pglite is not installed (PGLITE_MODULE may point at a build).
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite'));
} catch (error) {
  console.log('SKIP trample-pct-081 SQL harness: ' + error.message);
  process.exit(0);
}

const migration = readFileSync(
  new URL('../../supabase/migrations/081_paddock_observation_trample_pct.sql', import.meta.url),
  'utf8',
);

const OP1 = '00000000-0000-4000-8000-000000000001';
const OP2 = '00000000-0000-4000-8000-000000000002';
const LOC1 = '00000000-0000-4000-8000-000000000011';
const OBS1 = '00000000-0000-4000-8000-000000000021';
const OBS2 = '00000000-0000-4000-8000-000000000022';

const db = new PGlite();

await db.exec(
  'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;' +
  'CREATE TABLE public.operations (id uuid PRIMARY KEY, name text, schema_version integer NOT NULL DEFAULT 80);' +
  'CREATE TABLE public.locations (id uuid PRIMARY KEY, operation_id uuid NOT NULL REFERENCES public.operations(id));' +
  'CREATE TABLE public.paddock_observations (' +
  ' id uuid PRIMARY KEY,' +
  ' operation_id uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,' +
  ' location_id uuid NOT NULL REFERENCES public.locations(id),' +
  ' observed_at timestamptz NOT NULL,' +
  " type text NOT NULL CHECK (type IN ('open', 'close'))," +
  " source text NOT NULL CHECK (source IN ('event', 'survey'))," +
  ' residual_height_cm numeric' +
  ');' +
  'ALTER TABLE public.paddock_observations ENABLE ROW LEVEL SECURITY;' +
  'CREATE POLICY paddock_observations_select ON public.paddock_observations FOR SELECT TO authenticated USING (true);' +
  "INSERT INTO public.operations (id, name, schema_version) VALUES ('" + OP1 + "', 'Home Farm', 80), ('" + OP2 + "', 'North Ranch', 79);" +
  "INSERT INTO public.locations (id, operation_id) VALUES ('" + LOC1 + "', '" + OP1 + "');" +
  "INSERT INTO public.paddock_observations (id, operation_id, location_id, observed_at, type, source, residual_height_cm) VALUES" +
  " ('" + OBS1 + "', '" + OP1 + "', '" + LOC1 + "', '2026-12-01T12:00:00Z', 'close', 'event', 8)," +
  " ('" + OBS2 + "', '" + OP1 + "', '" + LOC1 + "', '2026-12-02T12:00:00Z', 'open', 'event', NULL);"
);

const policiesBefore = await db.query(
  "SELECT policyname, cmd, roles FROM pg_policies WHERE schemaname = 'public' AND tablename = 'paddock_observations' ORDER BY policyname",
);

await db.exec(migration);

const cols = await db.query(
  "SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'paddock_observations' AND column_name = 'trample_pct'",
);
assert.equal(cols.rows.length, 1, 'trample_pct must exist');
assert.equal(cols.rows[0].data_type, 'numeric', 'trample_pct must be numeric');
assert.equal(cols.rows[0].is_nullable, 'YES', 'trample_pct must be nullable');
assert.equal(cols.rows[0].column_default, null, 'trample_pct must have no DB default');

const existing = await db.query('SELECT id, trample_pct FROM public.paddock_observations ORDER BY id');
assert.equal(existing.rows.length, 2);
for (const row of existing.rows) assert.equal(row.trample_pct, null, 'existing row ' + row.id + ' must stay NULL');

for (const good of ['NULL', '0', '33', '33.5', '100']) {
  await db.exec('UPDATE public.paddock_observations SET trample_pct = ' + good + " WHERE id = '" + OBS1 + "'");
}
for (const bad of ['-0.1', '-1', '100.1', '101']) {
  await assert.rejects(
    () => db.exec('UPDATE public.paddock_observations SET trample_pct = ' + bad + " WHERE id = '" + OBS1 + "'"),
    /check constraint/i,
    'trample_pct = ' + bad + ' must fail CHECK',
  );
}
await assert.rejects(
  () => db.exec("INSERT INTO public.paddock_observations (id, operation_id, location_id, observed_at, type, source, trample_pct) VALUES ('00000000-0000-4000-8000-000000000023', '" + OP1 + "', '" + LOC1 + "', '2026-12-03T12:00:00Z', 'close', 'event', 150)"),
  /check constraint/i,
  'insert with trample_pct 150 must fail CHECK',
);
const check = await db.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'paddock_observations_trample_pct_check'");
assert.equal(check.rows.length, 1, 'trample_pct CHECK constraint must exist');

const policiesAfter = await db.query(
  "SELECT policyname, cmd, roles FROM pg_policies WHERE schemaname = 'public' AND tablename = 'paddock_observations' ORDER BY policyname",
);
assert.deepEqual(policiesAfter.rows, policiesBefore.rows, 'paddock_observations RLS policies must be unchanged');

const ops = await db.query('SELECT id, schema_version FROM public.operations ORDER BY id');
assert.equal(ops.rows.length, 2);
for (const row of ops.rows) assert.equal(Number(row.schema_version), 81, 'operation ' + row.id + ' must be stamped 81');

await db.exec("UPDATE public.paddock_observations SET trample_pct = 33 WHERE id = '" + OBS1 + "'");
await db.exec(migration);
const kept = await db.query("SELECT trample_pct FROM public.paddock_observations WHERE id = '" + OBS1 + "'");
assert.equal(Number(kept.rows[0].trample_pct), 33, 're-run must not reset a recorded trample_pct');
const opsAgain = await db.query('SELECT schema_version FROM public.operations');
for (const row of opsAgain.rows) assert.equal(Number(row.schema_version), 81);

console.log('PASS trample-pct-081 SQL harness: nullable numeric trample_pct, CHECK NULL or 0..100, existing rows NULL, schema_version=81, idempotency');
