// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// Applies supabase/migrations/078_farm_settings_unweaned_adg.sql against a stub schema
// modeling post-077 farm_settings, operations, and animal_weight_records.
// Verifies nullable columns with no default, CHECK bounds (> 0 and <= 5), unchanged
// farm_settings RLS policy list, operations.schema_version = 78 stamp, idempotency,
// and animal_weight_records accepting source = 'adg_estimate'.
// Skips with exit 0 when @electric-sql/pglite is not installed (PGLITE_MODULE may point at a build).
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite'));
} catch (error) {
  console.log(`SKIP unweaned-adg-078 SQL harness: ${error.message}`);
  process.exit(0);
}

const migration = readFileSync(
  new URL('../../supabase/migrations/078_farm_settings_unweaned_adg.sql', import.meta.url),
  'utf8',
);

const OP1 = '00000000-0000-4000-8000-000000000001';
const OP2 = '00000000-0000-4000-8000-000000000002';
const FARM1 = '00000000-0000-4000-8000-000000000011';
const FS1 = '00000000-0000-4000-8000-000000000021';
const ANIMAL1 = '00000000-0000-4000-8000-000000000031';
const WR1 = '00000000-0000-4000-8000-000000000041';

const db = new PGlite();

await db.exec(`
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE ROLE service_role;

  CREATE FUNCTION public.is_operation_member(op uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT true
  $$;

  CREATE TABLE public.operations (
    id uuid PRIMARY KEY,
    name text,
    schema_version integer NOT NULL DEFAULT 77
  );

  CREATE TABLE public.farm_settings (
    id uuid PRIMARY KEY,
    operation_id uuid NOT NULL REFERENCES public.operations(id),
    farm_id uuid NOT NULL UNIQUE
  );

  ALTER TABLE public.farm_settings ENABLE ROW LEVEL SECURITY;

  CREATE POLICY farm_settings_select ON public.farm_settings
    FOR SELECT TO authenticated USING (public.is_operation_member(operation_id));
  CREATE POLICY farm_settings_insert ON public.farm_settings
    FOR INSERT TO authenticated WITH CHECK (public.is_operation_member(operation_id));
  CREATE POLICY farm_settings_update ON public.farm_settings
    FOR UPDATE TO authenticated USING (public.is_operation_member(operation_id));
  CREATE POLICY farm_settings_delete ON public.farm_settings
    FOR DELETE TO authenticated USING (public.is_operation_member(operation_id));

  CREATE TABLE public.animal_weight_records (
    id uuid PRIMARY KEY,
    operation_id uuid NOT NULL REFERENCES public.operations(id),
    animal_id uuid NOT NULL,
    recorded_at timestamptz NOT NULL,
    weight_kg numeric NOT NULL,
    source text NOT NULL,
    notes text NULL
  );

  INSERT INTO public.operations (id, name, schema_version) VALUES
    ('${OP1}', 'Home Farm', 77),
    ('${OP2}', 'North Ranch', 76);

  INSERT INTO public.farm_settings (id, operation_id, farm_id) VALUES
    ('${FS1}', '${OP1}', '${FARM1}');
`);

const policiesBefore = await db.query(
  `SELECT policyname, cmd, roles FROM pg_policies WHERE schemaname = 'public' AND tablename = 'farm_settings' ORDER BY policyname`,
);

// Apply migration 078
await db.exec(migration);

// 1. Three columns exist, nullable, no default
const cols = await db.query(`
  SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'farm_settings'
    AND column_name IN (
      'unweaned_adg_calf_kg_day',
      'unweaned_adg_lamb_kg_day',
      'unweaned_adg_kid_kg_day'
    )
  ORDER BY column_name
`);
assert.equal(cols.rows.length, 3, 'all 3 unweaned_adg_* columns must exist');
for (const col of cols.rows) {
  assert.equal(col.data_type, 'numeric', `${col.column_name} must be numeric`);
  assert.equal(col.is_nullable, 'YES', `${col.column_name} must be nullable`);
  assert.equal(col.column_default, null, `${col.column_name} must have no DB default`);
}

// 2. Existing row values stay NULL
const existing = await db.query(
  `SELECT unweaned_adg_calf_kg_day, unweaned_adg_lamb_kg_day, unweaned_adg_kid_kg_day FROM public.farm_settings WHERE id = '${FS1}'`,
);
assert.equal(existing.rows[0].unweaned_adg_calf_kg_day, null);
assert.equal(existing.rows[0].unweaned_adg_lamb_kg_day, null);
assert.equal(existing.rows[0].unweaned_adg_kid_kg_day, null);

// 3. CHECK bounds: accept NULL, 0.9072, 5; reject 0, -1, 5.1 on every column
for (const colName of ['unweaned_adg_calf_kg_day', 'unweaned_adg_lamb_kg_day', 'unweaned_adg_kid_kg_day']) {
  for (const goodVal of ['NULL', '0.9072', '5']) {
    await db.exec(`UPDATE public.farm_settings SET ${colName} = ${goodVal} WHERE id = '${FS1}'`);
  }
  for (const badVal of ['0', '-1', '5.1']) {
    await assert.rejects(
      () => db.exec(`UPDATE public.farm_settings SET ${colName} = ${badVal} WHERE id = '${FS1}'`),
      /check constraint/i,
      `${colName} = ${badVal} must fail CHECK`,
    );
  }
}

// 4. Policy list on farm_settings is unchanged
const policiesAfter = await db.query(
  `SELECT policyname, cmd, roles FROM pg_policies WHERE schemaname = 'public' AND tablename = 'farm_settings' ORDER BY policyname`,
);
assert.deepEqual(policiesAfter.rows, policiesBefore.rows, 'farm_settings RLS policies must be unchanged');

// 5. All operations stamped to schema_version = 78
const ops = await db.query(`SELECT id, schema_version FROM public.operations ORDER BY id`);
assert.equal(ops.rows.length, 2);
for (const row of ops.rows) {
  assert.equal(row.schema_version, 78, `operation ${row.id} must be at schema_version 78`);
}

// 6. Re-running migration 078 is idempotent
await db.exec(migration);
const opsAfterRerun = await db.query(`SELECT schema_version FROM public.operations`);
for (const row of opsAfterRerun.rows) assert.equal(row.schema_version, 78);

// 7. animal_weight_records accepts source = 'adg_estimate'
await db.exec(`
  INSERT INTO public.animal_weight_records (id, operation_id, animal_id, recorded_at, weight_kg, source, notes)
  VALUES ('${WR1}', '${OP1}', '${ANIMAL1}', '2026-12-26T17:00:00Z', 88.5, 'adg_estimate', 'Estimated via ADG (2.00 lb/day × 45 days)')
`);
const wr = await db.query(`SELECT source, weight_kg FROM public.animal_weight_records WHERE id = '${WR1}'`);
assert.equal(wr.rows[0].source, 'adg_estimate');

console.log('PASS unweaned-adg-078 SQL harness: 3 nullable columns, CHECK bounds, unchanged policies, schema_version=78, idempotency, adg_estimate source');
