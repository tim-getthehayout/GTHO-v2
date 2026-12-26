// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// Applies supabase/migrations/076_certification_standards_capture.sql against a stub schema
// and checks the D5 disqualification guard and the D8 delete guard.
// Skips with exit 0 when @electric-sql/pglite is not installed (PGLITE_MODULE may point at a build).
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite'));
} catch (error) {
  console.log(`SKIP cert-standards-076 SQL harness: ${error.message}`);
  process.exit(0);
}

const migration = readFileSync(new URL('../../supabase/migrations/076_certification_standards_capture.sql', import.meta.url), 'utf8');
const OP = '00000000-0000-4000-8000-000000000001';
const ADMIN = '00000000-0000-4000-8000-0000000000aa';
const MEMBER = '00000000-0000-4000-8000-0000000000bb';
const BATCH = '00000000-0000-4000-8000-000000000010';
const BAL = '00000000-0000-4000-8000-000000000011';
const MOVE = '00000000-0000-4000-8000-000000000012';
const ANIMAL = '00000000-0000-4000-8000-000000000020';
const TREAT = '00000000-0000-4000-8000-000000000030';

function sqlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    CREATE FUNCTION public.is_bot() RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT current_setting('gtho.is_bot', true) = 'on'
    $$;
    CREATE FUNCTION public.is_operation_admin(op uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT current_setting('gtho.admin_op', true) = op::text
    $$;
    CREATE TABLE public.operations (
      id uuid PRIMARY KEY,
      name text,
      schema_version integer NOT NULL DEFAULT 75
    );
    CREATE TABLE public.batches (
      id uuid PRIMARY KEY,
      operation_id uuid NOT NULL REFERENCES public.operations(id),
      archived boolean NOT NULL DEFAULT false
    );
    CREATE TABLE public.batch_location_balances (
      id uuid PRIMARY KEY,
      batch_id uuid NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
      quantity numeric NOT NULL
    );
    CREATE TABLE public.batch_moves (
      id uuid PRIMARY KEY,
      batch_id uuid NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
      quantity numeric NOT NULL
    );
    CREATE TABLE public.animals (
      id uuid PRIMARY KEY,
      operation_id uuid NOT NULL REFERENCES public.operations(id),
      sex text,
      active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE public.animal_treatments (
      id uuid PRIMARY KEY,
      operation_id uuid NOT NULL REFERENCES public.operations(id),
      animal_id uuid
    );
    CREATE TABLE public.event_paddock_windows (
      id uuid PRIMARY KEY,
      operation_id uuid
    );
    CREATE TABLE public.assistant_restore_fences (
      operation_id uuid NOT NULL
    );
    INSERT INTO public.operations (id, name, schema_version) VALUES (${sqlQuote(OP)}, 'Home', 75);
    INSERT INTO public.batches (id, operation_id) VALUES (${sqlQuote(BATCH)}, ${sqlQuote(OP)});
    INSERT INTO public.batch_location_balances (id, batch_id, quantity) VALUES (${sqlQuote(BAL)}, ${sqlQuote(BATCH)}, 4);
    INSERT INTO public.batch_moves (id, batch_id, quantity) VALUES (${sqlQuote(MOVE)}, ${sqlQuote(BATCH)}, 1);
    INSERT INTO public.animals (id, operation_id, sex) VALUES (${sqlQuote(ANIMAL)}, ${sqlQuote(OP)}, 'female');
    INSERT INTO public.animal_treatments (id, operation_id, animal_id) VALUES (${sqlQuote(TREAT)}, ${sqlQuote(OP)}, ${sqlQuote(ANIMAL)});
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, anon;
    GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role;
    GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
    GRANT EXECUTE ON FUNCTION public.is_bot() TO authenticated, anon;
    GRANT EXECUTE ON FUNCTION public.is_operation_admin(uuid) TO authenticated, anon;
    GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;
  `);
  await db.exec(migration);
  return db;
}

async function asUser(db, { role, uid, admin = false, bot = false }) {
  await db.exec(`RESET ROLE`);
  await db.exec(`SELECT set_config('request.jwt.claim.sub', ${uid ? sqlQuote(uid) : "''"}, false)`);
  await db.exec(`SELECT set_config('gtho.admin_op', ${admin ? sqlQuote(OP) : "''"}, false)`);
  await db.exec(`SELECT set_config('gtho.is_bot', ${bot ? "'on'" : "'off'"}, false)`);
  if (role) await db.exec(`SET ROLE ${role}`);
}

async function expect42501(db, sql) {
  let failed = false;
  try {
    await db.exec(sql);
  } catch (error) {
    failed = true;
    const text = `${error.code || ''} ${error.message || error}`;
    assert.match(text, /42501/);
  }
  assert.equal(failed, true, `expected 42501 for: ${sql}`);
}

const db = await fixture();
let passed = 0;

const version = await db.query(`SELECT schema_version FROM public.operations WHERE id = ${sqlQuote(OP)}`);
assert.equal(Number(version.rows[0].schema_version), 76);
passed += 1;

await asUser(db, { role: 'authenticated', uid: ADMIN, admin: true });
await db.exec(`UPDATE public.animals SET disqualified_standards = ARRAY['aga']::text[], disqualified_at = '2026-12-26T12:00:00Z', disqualification_reason = 'Antibiotic', certifier_notified_at = NULL WHERE id = ${sqlQuote(ANIMAL)}`);
passed += 1;

await asUser(db, { role: 'authenticated', uid: MEMBER, admin: false });
await db.exec(`UPDATE public.animals SET sex = 'female' WHERE id = ${sqlQuote(ANIMAL)}`);
passed += 1;
await expect42501(db, `UPDATE public.animals SET disqualified_standards = ARRAY['opt']::text[] WHERE id = ${sqlQuote(ANIMAL)}`);
passed += 1;
await expect42501(db, `INSERT INTO public.animals (id, operation_id, sex, disqualified_standards) VALUES ('00000000-0000-4000-8000-000000000021', ${sqlQuote(OP)}, 'male', ARRAY['nop']::text[])`);
passed += 1;

await asUser(db, { role: 'authenticated', uid: MEMBER, admin: false, bot: true });
await expect42501(db, `UPDATE public.animals SET disqualification_reason = 'bot' WHERE id = ${sqlQuote(ANIMAL)}`);
passed += 1;

await asUser(db, { role: null, uid: null, admin: false });
await db.exec(`INSERT INTO public.animals (id, operation_id, sex, disqualified_standards, disqualified_at) VALUES ('00000000-0000-4000-8000-000000000022', ${sqlQuote(OP)}, 'female', ARRAY['opt']::text[], '2026-12-26T12:00:00Z')`);
passed += 1;

await asUser(db, { role: 'authenticated', uid: MEMBER, admin: false });
for (const sql of [
  `DELETE FROM public.batches WHERE id = ${sqlQuote(BATCH)}`,
  `DELETE FROM public.animals WHERE id = ${sqlQuote(ANIMAL)}`,
  `DELETE FROM public.animal_treatments WHERE id = ${sqlQuote(TREAT)}`,
]) {
  await expect42501(db, sql);
  passed += 1;
}
const still = await db.query(`SELECT
  (SELECT count(*) FROM public.batches) AS batches,
  (SELECT count(*) FROM public.batch_location_balances) AS balances,
  (SELECT count(*) FROM public.batch_moves) AS moves,
  (SELECT count(*) FROM public.animals) AS animals,
  (SELECT count(*) FROM public.animal_treatments) AS treatments`);
assert.equal(Number(still.rows[0].batches), 1);
assert.equal(Number(still.rows[0].balances), 1);
assert.equal(Number(still.rows[0].moves), 1);
assert.ok(Number(still.rows[0].animals) >= 1);
assert.equal(Number(still.rows[0].treatments), 1);
passed += 1;

await asUser(db, { role: null, uid: null });
await db.exec(`INSERT INTO public.assistant_restore_fences (operation_id) VALUES (${sqlQuote(OP)})`);
await asUser(db, { role: 'authenticated', uid: MEMBER, admin: false });
await db.exec(`DELETE FROM public.animal_treatments WHERE id = ${sqlQuote(TREAT)}`);
const gone = await db.query(`SELECT count(*)::int AS n FROM public.animal_treatments WHERE id = ${sqlQuote(TREAT)}`);
assert.equal(Number(gone.rows[0].n), 0);
await db.exec(`DELETE FROM public.assistant_restore_fences WHERE operation_id = ${sqlQuote(OP)}`);
passed += 1;

await asUser(db, { role: null, uid: null });
await db.exec(`DELETE FROM public.batch_moves WHERE id = ${sqlQuote(MOVE)}`);
await db.exec(`DELETE FROM public.batch_location_balances WHERE id = ${sqlQuote(BAL)}`);
await db.exec(`DELETE FROM public.batches WHERE id = ${sqlQuote(BATCH)}`);
passed += 1;

await asUser(db, { role: 'authenticated', uid: MEMBER, admin: true });
await db.exec(`UPDATE public.animals SET archived_at = now() WHERE id = ${sqlQuote(ANIMAL)}`);
passed += 1;

await asUser(db, { role: 'authenticated', uid: MEMBER });
const trunc = await db.query(`SELECT has_table_privilege('authenticated', 'public.batches', 'TRUNCATE') AS batches,
  has_table_privilege('authenticated', 'public.animals', 'TRUNCATE') AS animals,
  has_table_privilege('authenticated', 'public.animal_treatments', 'TRUNCATE') AS treatments`);
assert.equal(trunc.rows[0].batches, false);
assert.equal(trunc.rows[0].animals, false);
assert.equal(trunc.rows[0].treatments, false);
passed += 1;

console.log(`PASS cert-standards-076 SQL harness (${passed} checks)`);
