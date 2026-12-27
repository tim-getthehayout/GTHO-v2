// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// Replays migrations 001–076, then applies 077 with and without a storage stub.
// Skips with exit 0 when @electric-sql/pglite is not installed (PGLITE_MODULE may point at a build).
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const PGLITE_MODULE = process.env.PGLITE_MODULE || '';
let PGlite;
let pgcrypto;
try {
  ({ PGlite } = await import(PGLITE_MODULE || '@electric-sql/pglite'));
  ({ pgcrypto } = await import(PGLITE_MODULE
    ? new URL('./contrib/pgcrypto.js', pathToFileURL(PGLITE_MODULE)).href
    : '@electric-sql/pglite/contrib/pgcrypto'));
} catch (error) {
  console.log(`SKIP cert-standards-077 SQL harness: ${error.message}`);
  process.exit(0);
}

const MIGRATIONS = new URL('../../supabase/migrations/', import.meta.url);
const migration077 = readFileSync(new URL('077_certification_seasons_supplements_attachments.sql', MIGRATIONS), 'utf8');
const priorFiles = readdirSync(MIGRATIONS).filter((f) => /^\d{3}_.*\.sql$/.test(f) && Number(f.slice(0, 3)) < 77).sort();
assert.ok(!priorFiles.some((f) => f.startsWith('058')), '058 stays an empty reserved slot');
assert.ok(priorFiles.some((f) => f.startsWith('076_')), '076 is in the replay');

const TABLES = ['grazing_seasons', 'supplement_logs', 'certification_attachments'];
const uuid = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OPA = uuid('a', 1);
const OPB = uuid('b', 1);
const U = { ownerA: uuid('1', 1), adminA: uuid('1', 2), teamA: uuid('1', 3), botA: uuid('1', 4), stranger: uuid('1', 5) };
const EMAIL = {
  ownerA: 'owner.a@example.com', adminA: 'admin.a@example.com', teamA: 'team.a@example.com', botA: 'bot.a@example.com',
};
const FARM = uuid('c', 1);
const FEED = uuid('d', 1);
const BATCH = uuid('e', 1);
const ANIMAL = uuid('f', 1);
const ANIMAL_B = uuid('f', 2);
const GROUP = uuid('9', 1);
const TREAT = uuid('8', 1);

function sqlState(err) {
  return err?.code || err?.sqlState || err?.cause?.code || err?.fields?.code || '';
}

function splitSql(sql) {
  const out = [];
  let i = 0;
  let start = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') { const e = sql.indexOf('\n', i); i = e < 0 ? n : e + 1; continue; }
    if (c === '/' && sql[i + 1] === '*') { const e = sql.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === "'") {
      i += 1;
      while (i < n) { if (sql[i] === "'") { if (sql[i + 1] === "'") { i += 2; continue; } break; } i += 1; }
      i += 1;
      continue;
    }
    if (c === '"') { const e = sql.indexOf('"', i + 1); i = e < 0 ? n : e + 1; continue; }
    if (c === '$') {
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 64));
      if (m) { const e = sql.indexOf(m[0], i + m[0].length); i = e < 0 ? n : e + m[0].length; continue; }
    }
    if (c === ';') { out.push(sql.slice(start, i).trim()); start = i + 1; }
    i += 1;
  }
  out.push(sql.slice(start).trim());
  return out.filter((s) => s.replace(/--.*$/gm, '').trim());
}

async function newDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE applier NOLOGIN NOSUPERUSER; GRANT anon, authenticated, service_role TO applier;
    CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions; GRANT USAGE ON SCHEMA extensions TO PUBLIC;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, email text);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''),
                      NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
    GRANT USAGE ON SCHEMA auth TO PUBLIC; GRANT SELECT, REFERENCES ON auth.users TO applier;
    ALTER SCHEMA public OWNER TO applier; GRANT CREATE ON DATABASE postgres TO applier;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE applier IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE applier IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE applier IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
  `);
  return db;
}

async function asApplier(db, sql) {
  try {
    await db.exec(`SET ROLE applier;\n${sql}`);
    return null;
  } catch (err) {
    return err;
  } finally {
    try { await db.exec('ROLLBACK'); } catch { /* no open transaction */ }
    await db.exec('RESET ROLE');
  }
}

async function replayPriorMigrations(db) {
  const statementMode = [];
  const tolerated = [];
  let pending = [];
  for (const file of priorFiles) {
    const sql = readFileSync(new URL(file, MIGRATIONS), 'utf8');
    const whole = await asApplier(db, sql);
    if (whole) {
      statementMode.push(file);
      for (const stmt of splitSql(sql)) {
        if (/^(BEGIN|COMMIT|END|START TRANSACTION|BEGIN TRANSACTION|BEGIN WORK|COMMIT WORK)$/i.test(stmt)) continue;
        const err = await asApplier(db, stmt);
        if (!err) continue;
        const code = sqlState(err);
        if (code === '42P01' || code === '42883') pending.push({ file, stmt, code, message: err.message });
        else tolerated.push({ file, code, message: err.message });
      }
    }
    const still = [];
    for (const item of pending) {
      const err = await asApplier(db, item.stmt);
      if (err) still.push({ ...item, code: sqlState(err), message: err.message });
    }
    pending = still;
  }
  assert.deepEqual(pending.map((p) => `${p.file} ${p.code} ${p.message}`), [], 'every forward reference resolves');
  const unexpected = tolerated.filter((t) => !((t.code === '42710' && /^01[78]_/.test(t.file)) || ((t.code === '0A000' || t.code === '42501') && /^070_/.test(t.file))));
  assert.deepEqual(unexpected.map((t) => `${t.file} ${t.code} ${t.message}`), [], 'only 017/018 duplicate-policy errors are tolerated');
  return { statementMode, tolerated: tolerated.length };
}

async function priv(db, sql, params) {
  const [{ u }] = (await db.query('SELECT current_user AS u')).rows;
  await db.exec('RESET ROLE');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    if (u !== 'postgres') await db.exec(`SET ROLE ${u}`);
  }
}

async function privCount(db, sql, params) {
  return Number((await priv(db, sql, params))[0].n);
}

async function as(db, role, { user = null, email = undefined } = {}) {
  await db.exec('RESET ROLE');
  const claims = user ? { sub: user, role, ...(email ? { email } : {}) } : null;
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)", [
    user || '',
    claims ? JSON.stringify(claims) : '',
  ]);
  await db.exec(`SET ROLE ${role}`);
}

async function attempt(db, sql, params) {
  try {
    const r = await db.query(sql, params);
    return { ok: true, rows: r.rows, affected: r.affectedRows ?? r.rowCount ?? 0 };
  } catch (err) {
    return { ok: false, code: sqlState(err), message: err.message };
  }
}

async function stubStorage(db) {
  await db.exec(String.raw`
    CREATE SCHEMA IF NOT EXISTS storage; GRANT USAGE ON SCHEMA storage TO PUBLIC;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY, bucket_id text REFERENCES storage.buckets(id), name text NOT NULL, owner uuid);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
      SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $f$;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated, service_role;
    GRANT SELECT ON storage.buckets TO authenticated, service_role;
    GRANT INSERT, UPDATE, SELECT ON storage.buckets TO applier;
    ALTER TABLE storage.objects OWNER TO applier;
  `);
}

async function apply077(db) {
  const err = await asApplier(db, migration077);
  if (err) throw new Error(`077 apply failed: ${err.code || ''} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}

async function seed(db) {
  await db.exec('RESET ROLE');
  for (const [id, email] of Object.entries(U).map(([key, id]) => [id, EMAIL[key] || null])) {
    await db.query('INSERT INTO auth.users (id, email) VALUES ($1, $2)', [id, email]);
  }
  await db.query('INSERT INTO public.operations (id, name, schema_version) VALUES ($1, $2, 76), ($3, $4, 76)', [OPA, 'Farm A', OPB, 'Farm B']);
  await db.query('INSERT INTO public.farms (id, operation_id, name) VALUES ($1, $2, $3)', [FARM, OPA, 'Home']);
  await db.query("INSERT INTO public.feed_types (id, operation_id, name, category, unit) VALUES ($1, $2, 'Hay', 'hay', 'bale')", [FEED, OPA]);
  await db.query("INSERT INTO public.batches (id, operation_id, feed_type_id, name, quantity, remaining, unit) VALUES ($1, $2, $3, 'Lot 1', 10, 10, 'bale')", [BATCH, OPA, FEED]);
  await db.query("INSERT INTO public.animals (id, operation_id, sex) VALUES ($1, $2, 'female'), ($3, $4, 'female')", [ANIMAL, OPA, ANIMAL_B, OPB]);
  await db.query('INSERT INTO public.groups (id, operation_id, name) VALUES ($1, $2, $3)', [GROUP, OPA, 'Cows']);
  await db.query('INSERT INTO public.animal_treatments (id, operation_id, animal_id, treated_at) VALUES ($1, $2, $3, $4)', [TREAT, OPA, ANIMAL, '2026-06-01T15:00:00Z']);
  const members = [
    [uuid('2', 1), OPA, U.ownerA, 'Owner A', EMAIL.ownerA, 'owner'],
    [uuid('2', 2), OPA, U.adminA, 'Admin A', EMAIL.adminA, 'admin'],
    [uuid('2', 3), OPA, U.teamA, 'Team A', EMAIL.teamA, 'team_member'],
    [uuid('2', 4), OPA, U.botA, 'Bot A', EMAIL.botA, 'bot'],
  ];
  for (const row of members) {
    await db.query(`INSERT INTO public.operation_members
      (id, operation_id, user_id, display_name, email, role, invite_token, accepted_at)
      VALUES ($1, $2, $3, $4, $5, $6, NULL, now())`, row);
  }
}

const gateCountSql = `SELECT count(*)::int AS n FROM pg_policies
  WHERE schemaname = 'public' AND policyname = 'connector_gate' AND permissive = 'RESTRICTIVE'`;

const t0 = Date.now();
const base = await newDb();
const replay = await replayPriorMigrations(base);
console.log(`replay done (${priorFiles.length} files; statement mode: ${replay.statementMode.join(', ') || 'none'}; ${replay.tolerated} tolerated 42710)`);
const gatesBefore = await privCount(base, gateCountSql);
await seed(base);
console.log('seed done');

const noStorage = await base.clone();
await apply077(noStorage);
console.log('077 applied without storage');
const withStorage = await base.clone();
await stubStorage(withStorage);
await apply077(withStorage);
console.log(`077 applied in ${Math.round((Date.now() - t0) / 1000)} s`);

const failures = [];
const results = [];
async function check(name, work, { from = withStorage } = {}) {
  const db = await from.clone();
  try {
    await work(db);
    results.push(name);
    console.log(`PASS ${name}`);
  } catch (err) {
    failures.push(name);
    console.error(`FAIL ${name}\n  ${err.message}`);
  } finally {
    await db.close();
  }
}

async function rowCount(db, table, id) {
  const rows = await priv(db, `SELECT count(*)::int AS n FROM public.${table} WHERE id = $1`, [id]);
  return rows[0].n;
}

await check('077 applies with and without storage, stamps 77, and adds three RLS tables', async (db) => {
  for (const table of TABLES) {
    const rel = await priv(db, `SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = $1`, [table]);
    assert.equal(rel[0]?.relrowsecurity, true, `${table} has RLS`);
  }
  const versions = await priv(db, 'SELECT DISTINCT schema_version FROM public.operations ORDER BY 1');
  assert.deepEqual(versions.map((row) => row.schema_version), [77]);
  const gates = await privCount(db, gateCountSql);
  assert.equal(gates, gatesBefore + 3, 'connector_gate rises by exactly 3');
  const look = await privCount(db, `SELECT count(*)::int AS n FROM pg_policies
    WHERE schemaname = 'public' AND tablename = ANY($1) AND policyname LIKE 'connector_look_only_%'`, [TABLES]);
  assert.equal(look, 9, 'look-only trio on each new table');
  assert.equal((await priv(db, "SELECT to_regclass('storage.buckets') IS NULL AS missing"))[0].missing, true);
}, { from: noStorage });

await check('077 creates checks, indexes, triggers, the private bucket, and no storage update or delete policy', async (db) => {
  const constraints = await priv(db, `SELECT conname FROM pg_constraint WHERE conname = ANY($1) ORDER BY 1`, [[
    'grazing_seasons_season_year_ck', 'grazing_seasons_dates_ck', 'supplement_logs_target_ck',
    'supplement_logs_amount_ck', 'certification_attachments_storage_path_ck', 'certification_attachments_storage_path_uq',
  ]]);
  assert.equal(constraints.length, 6);
  const indexes = await priv(db, `SELECT indexname FROM pg_indexes WHERE indexname = ANY($1)`, [[
    'idx_grazing_seasons_op_year', 'idx_supplement_logs_op_fed_on', 'idx_supplement_logs_animal',
    'idx_supplement_logs_group', 'idx_supplement_logs_batch', 'idx_certification_attachments_subject',
  ]]);
  assert.equal(indexes.length, 6);
  const triggers = await priv(db, `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname = ANY($1)`, [[
    'grazing_seasons_certification_retention_guard', 'supplement_logs_certification_retention_guard',
    'certification_attachments_certification_retention_guard', 'certification_attachments_subject_guard',
    'supplement_logs_refs_guard', 'grazing_seasons_updated_at',
  ]]);
  assert.equal(triggers.length, 6);
  const bucket = await priv(db, `SELECT public, file_size_limit FROM storage.buckets WHERE id = 'certification-attachments'`);
  assert.equal(bucket[0].public, false);
  assert.equal(Number(bucket[0].file_size_limit), 10485760);
  const storagePolicies = await priv(db, `SELECT policyname, cmd FROM pg_policies
    WHERE schemaname = 'storage' AND policyname LIKE 'certification_attachments_member_%' ORDER BY 1`);
  assert.deepEqual(storagePolicies.map((row) => `${row.policyname}:${row.cmd}`), [
    'certification_attachments_member_insert:INSERT',
    'certification_attachments_member_select:SELECT',
  ]);
  const trunc = await priv(db, `SELECT
    has_table_privilege('authenticated', 'public.grazing_seasons', 'TRUNCATE') AS g_auth,
    has_table_privilege('anon', 'public.grazing_seasons', 'TRUNCATE') AS g_anon,
    has_table_privilege('authenticated', 'public.supplement_logs', 'TRUNCATE') AS s_auth,
    has_table_privilege('anon', 'public.supplement_logs', 'TRUNCATE') AS s_anon,
    has_table_privilege('authenticated', 'public.certification_attachments', 'TRUNCATE') AS a_auth,
    has_table_privilege('anon', 'public.certification_attachments', 'TRUNCATE') AS a_anon`);
  for (const value of Object.values(trunc[0])) assert.equal(value, false);
});

await check('grazing seasons: a team member cannot write; owner and admin can; overlap is allowed', async (db) => {
  await as(db, 'authenticated', { user: U.teamA, email: EMAIL.teamA });
  const denied = await attempt(db, `INSERT INTO public.grazing_seasons (operation_id, season_year, start_date, end_date)
    VALUES ($1, 2026, '2026-04-01', '2026-10-01')`, [OPA]);
  assert.equal(denied.ok, false);
  assert.equal(denied.code, '42501');
  await as(db, 'authenticated', { user: U.ownerA, email: EMAIL.ownerA });
  const year = await attempt(db, `INSERT INTO public.grazing_seasons (operation_id, season_year, start_date, end_date)
    VALUES ($1, 1999, '2026-04-01', '2026-10-01')`, [OPA]);
  assert.equal(year.code, '23514');
  const dates = await attempt(db, `INSERT INTO public.grazing_seasons (operation_id, season_year, start_date, end_date)
    VALUES ($1, 2026, '2026-10-01', '2026-04-01')`, [OPA]);
  assert.equal(dates.code, '23514');
  const first = uuid('7', 1);
  const second = uuid('7', 2);
  assert.equal((await attempt(db, `INSERT INTO public.grazing_seasons (id, operation_id, season_year, start_date, end_date)
    VALUES ($1, $2, 2026, '2026-04-01', '2026-06-01')`, [first, OPA])).ok, true);
  assert.equal((await attempt(db, `INSERT INTO public.grazing_seasons (id, operation_id, season_year, start_date, end_date, notes)
    VALUES ($1, $2, 2026, '2026-06-01', '2026-10-01', 'Late')`, [second, OPA])).ok, true);
  await as(db, 'authenticated', { user: U.teamA, email: EMAIL.teamA });
  const update = await attempt(db, `UPDATE public.grazing_seasons SET notes = 'changed' WHERE id = $1`, [first]);
  if (update.ok) assert.equal(update.affected, 0);
  else assert.equal(update.code, '42501');
  const notes = await priv(db, 'SELECT notes FROM public.grazing_seasons WHERE id = $1', [first]);
  assert.equal(notes[0].notes, null);
  await as(db, 'authenticated', { user: U.adminA, email: EMAIL.adminA });
  const admin = await attempt(db, `UPDATE public.grazing_seasons SET notes = 'Admin note' WHERE id = $1`, [second]);
  assert.equal(admin.ok, true);
  assert.ok(admin.affected >= 1);
});

await check('supplement log: a member can record one, and a cross-operation animal is refused', async (db) => {
  await as(db, 'authenticated', { user: U.teamA, email: EMAIL.teamA });
  const missing = await attempt(db, `INSERT INTO public.supplement_logs
    (operation_id, fed_on, supplement_name, amount, unit) VALUES ($1, '2026-06-01', 'Mineral', 1, 'kg')`, [OPA]);
  assert.equal(missing.code, '23514');
  const cross = await attempt(db, `INSERT INTO public.supplement_logs
    (operation_id, fed_on, animal_id, supplement_name, amount, unit)
    VALUES ($1, '2026-06-01', $2, 'Mineral', 1, 'kg')`, [OPA, ANIMAL_B]);
  assert.equal(cross.code, '23503');
  const id = uuid('7', 3);
  const ok = await attempt(db, `INSERT INTO public.supplement_logs
    (id, operation_id, fed_on, fed_time, animal_id, supplement_name, amount, unit, head_count)
    VALUES ($1, $2, '2026-06-01', '08:15', $3, 'Mineral', 2.5, 'kg', 4)`, [id, OPA, ANIMAL]);
  assert.equal(ok.ok, true, ok.message);
  const qty = await priv(db, 'SELECT remaining FROM public.batches WHERE id = $1', [BATCH]);
  assert.equal(Number(qty[0].remaining), 10);
});

await check('attachments: cross-operation subject is 23503; storage_path is immutable; label and archive can change', async (db) => {
  await as(db, 'authenticated', { user: U.ownerA, email: EMAIL.ownerA });
  const badId = uuid('8', 2);
  const badPath = `${OPA}/${badId}/cert.pdf`;
  const cross = await attempt(db, `INSERT INTO public.certification_attachments
    (id, operation_id, subject_type, subject_id, kind, file_name, storage_path, mime_type, byte_size)
    VALUES ($1, $2, 'animal', $3, 'other', 'cert.pdf', $4, 'application/pdf', 1200)`, [badId, OPA, ANIMAL_B, badPath]);
  assert.equal(cross.code, '23503');
  const id = uuid('8', 3);
  const path = `${OPA}/${id}/cert.pdf`;
  const ok = await attempt(db, `INSERT INTO public.certification_attachments
    (id, operation_id, subject_type, subject_id, kind, file_name, storage_path, mime_type, byte_size)
    VALUES ($1, $2, 'operation', $2, 'other', 'cert.pdf', $3, 'application/pdf', 1200)`, [id, OPA, path]);
  assert.equal(ok.ok, true, ok.message);
  const frozen = await attempt(db, `UPDATE public.certification_attachments SET storage_path = $2 WHERE id = $1`, [id, `${OPA}/${id}/other.pdf`]);
  assert.equal(frozen.code, '42501');
  const kept = await priv(db, 'SELECT storage_path FROM public.certification_attachments WHERE id = $1', [id]);
  assert.equal(kept[0].storage_path, path);
  const edit = await attempt(db, `UPDATE public.certification_attachments
    SET kind = 'pasture_plan', label = 'Plan', archived_at = now() WHERE id = $1`, [id]);
  assert.equal(edit.ok, true, edit.message);
  const row = await priv(db, 'SELECT kind, label, archived_at, storage_path FROM public.certification_attachments WHERE id = $1', [id]);
  assert.equal(row[0].kind, 'pasture_plan');
  assert.equal(row[0].label, 'Plan');
  assert.ok(row[0].archived_at);
  assert.equal(row[0].storage_path, path);
});

await check('D8: signed-in DELETE raises 42501 when the row is visible, a fence or service_role can delete, and the row otherwise remains', async (db) => {
  await as(db, 'authenticated', { user: U.ownerA, email: EMAIL.ownerA });
  const season = uuid('7', 4);
  assert.equal((await attempt(db, `INSERT INTO public.grazing_seasons (id, operation_id, season_year, start_date, end_date)
    VALUES ($1, $2, 2026, '2026-01-01', '2026-01-02')`, [season, OPA])).ok, true);
  await as(db, 'authenticated', { user: U.teamA, email: EMAIL.teamA });
  const supplement = uuid('7', 5);
  assert.equal((await attempt(db, `INSERT INTO public.supplement_logs
    (id, operation_id, fed_on, group_id, supplement_name, amount, unit)
    VALUES ($1, $2, '2026-06-02', $3, 'Salt', 1, 'kg')`, [supplement, OPA, GROUP])).ok, true);
  const attachment = uuid('8', 4);
  const path = `${OPA}/${attachment}/note.pdf`;
  assert.equal((await attempt(db, `INSERT INTO public.certification_attachments
    (id, operation_id, subject_type, subject_id, kind, file_name, storage_path, mime_type, byte_size)
    VALUES ($1, $2, 'treatment', $3, 'other', 'note.pdf', $4, 'application/pdf', 800)`, [attachment, OPA, TREAT, path])).ok, true);

  await as(db, 'authenticated', { user: U.teamA, email: EMAIL.teamA });
  const teamSeason = await attempt(db, 'DELETE FROM public.grazing_seasons WHERE id = $1', [season]);
  if (teamSeason.ok) assert.equal(teamSeason.affected, 0);
  else assert.equal(teamSeason.code, '42501');
  assert.equal(await rowCount(db, 'grazing_seasons', season), 1);

  const teamSupplement = await attempt(db, 'DELETE FROM public.supplement_logs WHERE id = $1', [supplement]);
  assert.equal(teamSupplement.ok, false);
  assert.equal(teamSupplement.code, '42501');
  assert.equal(await rowCount(db, 'supplement_logs', supplement), 1);
  const teamFile = await attempt(db, 'DELETE FROM public.certification_attachments WHERE id = $1', [attachment]);
  assert.equal(teamFile.ok, false);
  assert.equal(teamFile.code, '42501');
  assert.equal(await rowCount(db, 'certification_attachments', attachment), 1);

  await as(db, 'authenticated', { user: U.ownerA, email: EMAIL.ownerA });
  const ownerSeason = await attempt(db, 'DELETE FROM public.grazing_seasons WHERE id = $1', [season]);
  assert.equal(ownerSeason.ok, false);
  assert.equal(ownerSeason.code, '42501');
  assert.equal(await rowCount(db, 'grazing_seasons', season), 1);

  await db.exec('RESET ROLE');
  await db.query('INSERT INTO public.assistant_restore_fences (operation_id) VALUES ($1)', [OPA]);
  await as(db, 'authenticated', { user: U.ownerA, email: EMAIL.ownerA });
  const fenced = await attempt(db, 'DELETE FROM public.grazing_seasons WHERE id = $1', [season]);
  assert.equal(fenced.ok, true, fenced.message);
  assert.equal(await rowCount(db, 'grazing_seasons', season), 0);
  await db.exec('RESET ROLE');
  await db.query('DELETE FROM public.assistant_restore_fences WHERE operation_id = $1', [OPA]);

  await as(db, 'service_role');
  const service = await attempt(db, 'DELETE FROM public.supplement_logs WHERE id = $1', [supplement]);
  assert.equal(service.ok, true, service.message);
  assert.equal(await rowCount(db, 'supplement_logs', supplement), 0);
  assert.equal(await rowCount(db, 'certification_attachments', attachment), 1);
});

await check('storage: a member can read and upload a valid path; a non-member, bot, and bad path are refused; update and delete affect 0 rows', async (db) => {
  const objectId = uuid('5', 1);
  const path = `${OPA}/${uuid('8', 5)}/cert.pdf`;
  await as(db, 'authenticated', { user: U.teamA, email: EMAIL.teamA });
  const inserted = await attempt(db, `INSERT INTO storage.objects (id, bucket_id, name, owner)
    VALUES ($1, 'certification-attachments', $2, $3)`, [objectId, path, U.teamA]);
  assert.equal(inserted.ok, true, inserted.message);
  const seen = await attempt(db, 'SELECT id FROM storage.objects WHERE id = $1', [objectId]);
  assert.equal(seen.ok, true);
  assert.equal(seen.rows.length, 1);

  await as(db, 'authenticated', { user: U.stranger, email: 'stranger@example.com' });
  const stranger = await attempt(db, 'SELECT id FROM storage.objects WHERE id = $1', [objectId]);
  assert.ok(!stranger.ok || stranger.rows.length === 0);
  const strangerWrite = await attempt(db, `INSERT INTO storage.objects (id, bucket_id, name)
    VALUES ($1, 'certification-attachments', $2)`, [uuid('5', 2), path]);
  assert.equal(strangerWrite.ok, false);
  assert.equal(strangerWrite.code, '42501');

  await as(db, 'authenticated', { user: U.botA, email: EMAIL.botA });
  const bot = await attempt(db, `INSERT INTO storage.objects (id, bucket_id, name)
    VALUES ($1, 'certification-attachments', $2)`, [uuid('5', 3), path]);
  assert.equal(bot.ok, false);
  assert.equal(bot.code, '42501');

  await as(db, 'authenticated', { user: U.teamA, email: EMAIL.teamA });
  const bad = await attempt(db, `INSERT INTO storage.objects (id, bucket_id, name)
    VALUES ($1, 'certification-attachments', $2)`, [uuid('5', 4), `${OPA}/not-a-uuid/cert.pdf`]);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, '42501');
  const updated = await attempt(db, 'UPDATE storage.objects SET name = name WHERE id = $1', [objectId]);
  if (updated.ok) assert.equal(updated.affected, 0);
  else assert.equal(updated.code, '42501');
  const deleted = await attempt(db, 'DELETE FROM storage.objects WHERE id = $1', [objectId]);
  if (deleted.ok) assert.equal(deleted.affected, 0);
  else assert.equal(deleted.code, '42501');
  const still = await priv(db, 'SELECT id FROM storage.objects WHERE id = $1', [objectId]);
  assert.equal(still.length, 1);
});

if (failures.length) {
  console.error(`cert-standards-077 SQL harness: ${failures.length} failed, ${results.length} passed`);
  process.exit(1);
}
console.log(`cert-standards-077 SQL harness: ${results.length} passed`);

process.exit(0);
