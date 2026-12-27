// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// Applies supabase/migrations/079_weight_refresh_runs.sql against a stub schema.
// Verifies the table, checks, index, owner/admin RLS, member denial, guard trigger,
// connector_gate plus the look-only trio, the schema stamp, and an idempotent re-run.
// Skips with exit 0 when @electric-sql/pglite is not installed.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite'));
} catch (error) {
  console.log(`SKIP weight-refresh-runs-079 SQL harness: ${error.message}`);
  process.exit(0);
}

const migration = readFileSync(
  new URL('../../supabase/migrations/079_weight_refresh_runs.sql', import.meta.url),
  'utf8',
);

const OP = '00000000-0000-4000-8000-000000000001';
const OP_OLD = '00000000-0000-4000-8000-000000000002';
const OWNER = '00000000-0000-4000-8000-0000000000aa';
const ADMIN = '00000000-0000-4000-8000-0000000000ab';
const MEMBER = '00000000-0000-4000-8000-0000000000ac';
const RUN = '00000000-0000-4000-8000-0000000000b1';
const WIN = '00000000-0000-4000-8000-0000000000c1';

const summary = JSON.stringify({
  groupIds: [], groupNames: [], species: [], classIds: [], classNames: [],
  statuses: [], missingWeight: false, search: '', showArchived: false,
});
const windows = JSON.stringify([{
  window_id: WIN, prev_avg_weight_kg: 500, written_avg_weight_kg: 600,
}]);

const db = new PGlite();
await db.exec(`
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;

  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
  LANGUAGE sql STABLE AS $$
    SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  GRANT USAGE ON SCHEMA auth TO authenticated;
  GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;

  CREATE TABLE public.operations (
    id uuid PRIMARY KEY,
    name text,
    schema_version integer NOT NULL DEFAULT 78
  );
  CREATE TABLE public.operation_members (
    operation_id uuid NOT NULL REFERENCES public.operations(id),
    user_id uuid NOT NULL,
    role text NOT NULL,
    accepted_at timestamptz
  );

  CREATE OR REPLACE FUNCTION public.is_operation_admin(op uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.operation_members m
      WHERE m.operation_id = op
        AND m.user_id = auth.uid()
        AND m.role IN ('owner', 'admin')
        AND m.accepted_at IS NOT NULL
    )
  $$;
  CREATE OR REPLACE FUNCTION public.is_bot() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT false $$;
  CREATE OR REPLACE FUNCTION public.connector_gate_open() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT true $$;
  CREATE OR REPLACE FUNCTION public.connector_can_save() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT true $$;

  INSERT INTO public.operations (id, name, schema_version) VALUES
    ('${OP}', 'Home', 78),
    ('${OP_OLD}', 'Old', 70);
  INSERT INTO public.operation_members (operation_id, user_id, role, accepted_at) VALUES
    ('${OP}', '${OWNER}', 'owner', now()),
    ('${OP}', '${ADMIN}', 'admin', now()),
    ('${OP}', '${MEMBER}', 'team_member', now());
  GRANT USAGE ON SCHEMA public TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
  GRANT EXECUTE ON FUNCTION public.is_operation_admin(uuid) TO authenticated;
`);

await db.exec(migration);

const cols = await db.query(`
  SELECT column_name FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'weight_refresh_runs'
  ORDER BY ordinal_position
`);
const names = cols.rows.map((row) => row.column_name);
for (const name of [
  'id', 'operation_id', 'created_by', 'created_at', 'updated_at', 'date_from', 'date_to',
  'filter_summary', 'affected_windows', 'undone_at', 'undone_by', 'undo_result',
]) {
  assert.ok(names.includes(name), `missing column ${name}`);
}

const index = await db.query(`
  SELECT indexdef FROM pg_indexes
  WHERE schemaname = 'public' AND indexname = 'idx_weight_refresh_runs_op_created'
`);
assert.equal(index.rows.length, 1);
assert.match(index.rows[0].indexdef, /operation_id, created_at DESC/);

const stamp = await db.query('SELECT id, schema_version FROM public.operations ORDER BY name');
assert.equal(stamp.rows.find((row) => row.id === OP).schema_version, 79);
assert.equal(stamp.rows.find((row) => row.id === OP_OLD).schema_version, 79);

async function rejected(sql, label) {
  let failed = false;
  try {
    await db.exec(sql);
  } catch {
    failed = true;
  }
  assert.equal(failed, true, label);
}

const good = `
  INSERT INTO public.weight_refresh_runs
    (id, operation_id, date_from, date_to, filter_summary, affected_windows)
  VALUES ('${RUN}', '${OP}', '2026-01-01', '2026-06-01', '${summary}'::jsonb, '${windows}'::jsonb)
`;
await db.exec(good);

await rejected(`
  INSERT INTO public.weight_refresh_runs
    (operation_id, date_from, date_to, filter_summary, affected_windows)
  VALUES ('${OP}', '2026-06-01', '2026-01-01', '${summary}'::jsonb, '${windows}'::jsonb)
`, 'date_to before date_from');
await rejected(`
  INSERT INTO public.weight_refresh_runs
    (operation_id, date_from, date_to, filter_summary, affected_windows)
  VALUES ('${OP}', '2026-01-01', '2026-06-01', '[]'::jsonb, '${windows}'::jsonb)
`, 'filter_summary must be an object');
await rejected(`
  INSERT INTO public.weight_refresh_runs
    (operation_id, date_from, date_to, filter_summary, affected_windows)
  VALUES ('${OP}', '2026-01-01', '2026-06-01', '${summary}'::jsonb, '[]'::jsonb)
`, 'empty affected_windows');
await rejected(`
  INSERT INTO public.weight_refresh_runs
    (operation_id, date_from, date_to, filter_summary, affected_windows)
  VALUES ('${OP}', '2026-01-01', '2026-06-01', '${summary}'::jsonb,
    '[{"window_id":"not-a-uuid","prev_avg_weight_kg":1,"written_avg_weight_kg":1}]'::jsonb)
`, 'non-uuid window');
await rejected(`
  INSERT INTO public.weight_refresh_runs
    (operation_id, date_from, date_to, filter_summary, affected_windows)
  VALUES ('${OP}', '2026-01-01', '2026-06-01', '${summary}'::jsonb,
    '[{"window_id":"${WIN}","prev_avg_weight_kg":"1","written_avg_weight_kg":1}]'::jsonb)
`, 'string weight');
await rejected(`
  INSERT INTO public.weight_refresh_runs
    (operation_id, date_from, date_to, filter_summary, affected_windows)
  VALUES ('${OP}', '2026-01-01', '2026-06-01', '${summary}'::jsonb,
    '[{"window_id":"${WIN}","prev_avg_weight_kg":0,"written_avg_weight_kg":1}]'::jsonb)
`, 'non-positive weight');

await rejected(`
  UPDATE public.weight_refresh_runs SET date_from = '2026-02-01' WHERE id = '${RUN}'
`, 'immutable date_from');
await rejected(`
  UPDATE public.weight_refresh_runs SET undone_at = now() WHERE id = '${RUN}'
`, 'undone_at without undone_by');
await db.exec(`
  UPDATE public.weight_refresh_runs
  SET undone_at = now(), undone_by = '${OWNER}', undo_result = '{"restored":[],"skipped_changed":[],"skipped_missing":[]}'::jsonb
  WHERE id = '${RUN}'
`);
await rejected(`
  UPDATE public.weight_refresh_runs SET undone_at = NULL, undone_by = NULL WHERE id = '${RUN}'
`, 'clearing undone_at');

const policies = await db.query(`
  SELECT policyname FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'weight_refresh_runs'
  ORDER BY policyname
`);
const policyNames = policies.rows.map((row) => row.policyname);
for (const name of [
  'weight_refresh_runs_select', 'weight_refresh_runs_insert', 'weight_refresh_runs_update', 'weight_refresh_runs_delete',
  'connector_gate', 'connector_look_only_insert', 'connector_look_only_update', 'connector_look_only_delete',
]) {
  assert.ok(policyNames.includes(name), `missing policy ${name}`);
}

await db.exec('ALTER TABLE public.weight_refresh_runs FORCE ROW LEVEL SECURITY');

async function asUser(userId, sql) {
  await db.exec('RESET ROLE');
  await db.exec(`SELECT set_config('request.jwt.claim.sub', '${userId}', false)`);
  await db.exec('SET ROLE authenticated');
  try {
    return await db.exec(sql);
  } finally {
    await db.exec('RESET ROLE');
  }
}

const ownerInsert = `
  INSERT INTO public.weight_refresh_runs
    (id, operation_id, date_from, date_to, filter_summary, affected_windows)
  VALUES ('00000000-0000-4000-8000-0000000000b2', '${OP}', '2026-01-01', '2026-02-01',
    '${summary}'::jsonb, '${windows}'::jsonb)
`;
await asUser(OWNER, ownerInsert);
await asUser(ADMIN, `
  INSERT INTO public.weight_refresh_runs
    (id, operation_id, date_from, date_to, filter_summary, affected_windows)
  VALUES ('00000000-0000-4000-8000-0000000000b3', '${OP}', '2026-01-01', '2026-02-01',
    '${summary}'::jsonb, '${windows}'::jsonb)
`);
let memberDenied = false;
try {
  await asUser(MEMBER, `
    INSERT INTO public.weight_refresh_runs
      (operation_id, date_from, date_to, filter_summary, affected_windows)
    VALUES ('${OP}', '2026-01-01', '2026-02-01', '${summary}'::jsonb, '${windows}'::jsonb)
  `);
} catch {
  memberDenied = true;
}
assert.equal(memberDenied, true, 'member insert denied');

await db.exec('SET ROLE authenticated');
await db.exec(`SELECT set_config('request.jwt.claim.sub', '${MEMBER}', false)`);
const memberSeen = await db.query(`SELECT id FROM public.weight_refresh_runs`);
assert.equal(memberSeen.rows.length, 0, 'member cannot read runs');
await db.exec('RESET ROLE');
await db.exec(`SELECT set_config('request.jwt.claim.sub', '${OWNER}', false)`);
await db.exec('SET ROLE authenticated');
const ownerSeen = await db.query(`SELECT id FROM public.weight_refresh_runs`);
assert.ok(ownerSeen.rows.length >= 2, 'owner can read runs');
await db.exec('RESET ROLE');

const before = policyNames.slice();
await db.exec(migration);
const after = await db.query(`
  SELECT policyname FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'weight_refresh_runs'
  ORDER BY policyname
`);
assert.deepEqual(after.rows.map((row) => row.policyname), before);
const restamp = await db.query(`SELECT schema_version FROM public.operations WHERE id = '${OP}'`);
assert.equal(restamp.rows[0].schema_version, 79);

console.log('weight-refresh-runs-079 SQL harness passed');
