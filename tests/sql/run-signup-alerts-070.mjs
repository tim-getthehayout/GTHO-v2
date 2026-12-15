// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// 070 (signup alert, Refs OI-0348): signup_alerts, its trigger on user_profiles, the Vault-keyed pg_net call,
// the secret check, the self-test and requeue. Brief: design-scratch/SIGNUP_ALERT_2026-12-14.md §3, §4, §8
// tests 1–10.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15 (pgcrypto from its contrib).
// Fixture: a minimal Supabase-like base (roles, auth.users, auth.uid(), extensions.pgcrypto) plus stubs for
// what 069 and 070 reference (operations, operation_members, is_bot, connector_session_live), then the real
// 069 and 070 files. The full 001–069 replay stays in run-user-profiles-069.mjs. pg_net and Vault do not
// exist in PGlite, so net.http_post and vault.decrypted_secrets are stubs that record calls; 070's
// CREATE EXTENSION pg_net line is the only line swapped out (asserted below).

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const PGLITE_MODULE = process.env.PGLITE_MODULE || '';
const { PGlite } = await import(PGLITE_MODULE || '@electric-sql/pglite');
const { pgcrypto } = await import(PGLITE_MODULE
  ? new URL('./contrib/pgcrypto.js', pathToFileURL(PGLITE_MODULE)).href
  : '@electric-sql/pglite/contrib/pgcrypto');

const MIGRATIONS = new URL('../../supabase/migrations/', import.meta.url);
const migration069 = readFileSync(new URL('069_user_profiles.sql', MIGRATIONS), 'utf8');
const migration070File = readFileSync(new URL('070_signup_alerts.sql', MIGRATIONS), 'utf8');
const rollback070 = readFileSync(new URL('./070-signup-alerts-rollback.sql', import.meta.url), 'utf8');
const precheck070 = readFileSync(new URL('./070-signup-alerts-precheck.sql', import.meta.url), 'utf8');

const PG_NET_LINE = 'CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;';
assert.equal(migration070File.split(PG_NET_LINE).length, 2, '070 installs pg_net exactly once');
const migration070 = migration070File.replace(PG_NET_LINE, '-- (harness: pg_net stubbed)');
for (const marker of [
  'BEGIN;', 'COMMIT;', 'SECURITY DEFINER SET search_path = public, pg_temp',
  "WHEN (NEW.profile_completed_at IS NOT NULL AND NEW.grandfathered IS NOT TRUE)",
  'ON CONFLICT (user_id) DO NOTHING', 'timeout_milliseconds := 5000',
  'UPDATE public.operations SET schema_version = 70 WHERE schema_version < 70;',
]) assert.ok(migration070.includes(marker), '070 SQL must contain "' + marker + '"');

const URL_ = 'https://example.invalid/functions/v1/gtho-signup-alert';
const SECRET = 'synthetic-trigger-secret-for-pglite-only';
const uuid = (kind, n) => kind + '0000000-0000-4000-8000-' + String(n).padStart(12, '0');
const OP = uuid('0', 1);
const U = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'm'].map((k, i) => [k, uuid('1', i + 1)]));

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
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions; GRANT USAGE ON SCHEMA extensions TO PUBLIC;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, created_at timestamptz NOT NULL DEFAULT now());
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO PUBLIC;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    -- Supabase default privileges for objects created in public (070 must revoke them itself).
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
    -- Stubs for what 069 and 070 reference.
    CREATE TABLE public.operations(id uuid PRIMARY KEY, name text, schema_version integer);
    CREATE TABLE public.operation_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), operation_id uuid, user_id uuid,
      role text, accepted_at timestamptz);
    CREATE FUNCTION public.is_bot() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.connector_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    -- Vault stub: only the definer (postgres) can read it, as on Supabase.
    CREATE SCHEMA vault;
    CREATE TABLE vault.secrets(name text PRIMARY KEY, secret text NOT NULL);
    CREATE VIEW vault.decrypted_secrets AS SELECT name, secret AS decrypted_secret FROM vault.secrets;
    REVOKE ALL ON SCHEMA vault FROM PUBLIC;
    -- pg_net stub: records each call; net.fail = true makes it raise.
    CREATE SCHEMA net;
    CREATE TABLE net.calls(n bigserial PRIMARY KEY, url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer);
    CREATE TABLE net.mode(fail boolean NOT NULL DEFAULT false); INSERT INTO net.mode VALUES (false);
    CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb,
      headers jsonb DEFAULT '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer DEFAULT 5000)
    RETURNS bigint LANGUAGE plpgsql AS $$
    DECLARE v bigint;
    BEGIN
      IF (SELECT fail FROM net.mode) THEN RAISE EXCEPTION 'stub-net-down'; END IF;
      INSERT INTO net.calls(url, body, params, headers, timeout_milliseconds) VALUES (url, body, params, headers, timeout_milliseconds) RETURNING n INTO v;
      RETURN v;
    END $$;
    REVOKE ALL ON SCHEMA net FROM PUBLIC;
  `);
  await db.query("INSERT INTO public.operations VALUES ($1, 'Farm', 69)", [OP]);
  const err = await run(db, migration069);
  if (err) throw new Error('069 apply failed: ' + err.message);
  return db;
}
async function run(db, sql) {
  try { await db.exec(sql); return null; } catch (err) { try { await db.exec('ROLLBACK'); } catch { /* none open */ } return err; }
}
const rows = async (db, sql, params) => (await db.query(sql, params)).rows;
async function apply070(db) {
  const err = await run(db, migration070);
  if (err) throw new Error('070 apply failed: ' + (err.code || '') + ' ' + err.message + (err.where ? ' (' + err.where + ')' : ''));
}
async function configure(db, { url = URL_, secret = SECRET } = {}) {
  await db.exec('DELETE FROM vault.secrets');
  if (url) await db.query("INSERT INTO vault.secrets VALUES ('signup_alert_function_url', $1)", [url]);
  if (secret) await db.query("INSERT INTO vault.secrets VALUES ('signup_alert_trigger_secret', $1)", [secret]);
}
async function addUser(db, id, n) {
  await db.query('INSERT INTO auth.users(id, email) VALUES ($1, $2)', [id, 'person' + n + '@example.com']);
}
const COMPLETE = "full_name = 'Pat', country = 'US', region = 'NC', how_heard = 'friend', intended_use = 'own_farm', profile_completed_at = now()";
const completeInsert = (id, extra = '') => "INSERT INTO public.user_profiles (user_id, full_name, country, region, how_heard, intended_use, profile_completed_at" + (extra ? ', grandfathered' : '') + ") VALUES ('" + id + "', 'Pat', 'US', 'NC', 'friend', 'own_farm', now()" + (extra ? ', ' + extra : '') + ')';
async function as(db, role, user = null) {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claims', $1, false)", [user ? JSON.stringify({ sub: user, role }) : '']);
  await db.exec('SET ROLE ' + role);
}
async function attempt(db, sql, params) {
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, affected: r.affectedRows ?? 0 }; } catch (err) { return { ok: false, code: sqlState(err), message: err.message }; }
}
const calls = (db) => rows(db, 'SELECT url, body, headers, timeout_milliseconds FROM net.calls ORDER BY n');
const alerts = (db) => rows(db, 'SELECT * FROM public.signup_alerts ORDER BY queued_at, user_id');
const alertFor = async (db, user) => (await rows(db, 'SELECT * FROM public.signup_alerts WHERE user_id = $1', [user]))[0];

// ---- precheck runs read-only on a 069 database ---------------------------------------------
const db = await newDb();
await check('pre-check is read only and reports stamp 69, no table yet', async () => {
  const err = await run(db, precheck070.replace(/SELECT EXISTS \(SELECT 1 FROM pg_available_extensions[^;]*;/, 'SELECT 1;'));
  assert.equal(err, null, 'pre-check runs: ' + err?.message);
  assert.match(precheck070, /BEGIN TRANSACTION READ ONLY;/);
  assert.match(precheck070, /ROLLBACK;\s*$/);
  assert.doesNotMatch(precheck070.replace(/--.*$/gm, ''), /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)\b/i);
  assert.equal((await rows(db, "SELECT to_regclass('public.signup_alerts') AS t"))[0].t, null);
});

// ---- test 7: backfill on the creating apply only ----------------------------------------------
for (const [k, n] of [['g', 7], ['h', 8], ['i', 9]]) await addUser(db, U[k], n);
await db.exec(completeInsert(U.g)); // finished before 070, not grandfathered
await db.exec(completeInsert(U.h, 'true')); // grandfathered
await db.query('INSERT INTO public.user_profiles (user_id, full_name) VALUES ($1, $2)', [U.i, 'Seed only']); // incomplete
await configure(db);
await apply070(db);
await check('7. backfill: completed non-grandfathered rows get a skipped row, no http call; a second apply changes nothing', async () => {
  const a = await alerts(db);
  assert.deepEqual(a.map((r) => [r.user_id, r.email_status, r.orch_status]), [[U.g, 'skipped', 'skipped']]);
  assert.equal((await calls(db)).length, 0);
  // A person who finished after the first apply but has no alert row (their enqueue failed) is never
  // marked skipped by a second apply: the backfill runs only on the apply that creates the table.
  await addUser(db, U.k, 11);
  await db.exec('ALTER TABLE public.user_profiles DISABLE TRIGGER signup_alert_on_profile_complete');
  await db.exec(completeInsert(U.k));
  await db.exec('ALTER TABLE public.user_profiles ENABLE TRIGGER signup_alert_on_profile_complete');
  await apply070(db);
  assert.equal(await alertFor(db, U.k), undefined, 'no skipped row on the second apply');
  assert.deepEqual((await alerts(db)).map((r) => [r.user_id, r.email_status, r.queued_at.toISOString()]), a.map((r) => [r.user_id, r.email_status, r.queued_at.toISOString()]));
  assert.equal((await calls(db)).length, 0);
  // a skipped person's later edit never alerts
  await db.query("UPDATE public.user_profiles SET phone = '555' WHERE user_id = $1", [U.g]);
  assert.equal((await calls(db)).length, 0);
});

await check('10. stamp 70; the restrictive onboarding-live policy is on signup_alerts (AGENTS.md rule 6d)', async () => {
  assert.deepEqual((await rows(db, 'SELECT schema_version FROM public.operations')).map((r) => r.schema_version), [70]);
  const pol = await rows(db, "SELECT policyname, permissive FROM pg_policies WHERE schemaname = 'public' AND tablename = 'signup_alerts'");
  assert.deepEqual(pol, [{ policyname: 'connector_onboarding_live', permissive: 'RESTRICTIVE' }]);
  for (const t of ['user_profiles', 'signup_alerts']) {
    const n = await rows(db, "SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 AND policyname = 'connector_onboarding_live' AND permissive = 'RESTRICTIVE'", [t]);
    assert.equal(n[0].n, 1, t + ' carries connector_onboarding_live');
  }
  assert.equal((await rows(db, "SELECT relrowsecurity FROM pg_class WHERE oid = 'public.signup_alerts'::regclass"))[0].relrowsecurity, true);
});

// ---- tests 1–6 --------------------------------------------------------------------------------
await check('1. completing by UPDATE (as the person, under RLS) makes one row and one http_post with the Vault URL, secret header and {alert_id, user_id}', async () => {
  await addUser(db, U.a, 1);
  await db.query('INSERT INTO public.user_profiles (user_id, full_name) VALUES ($1, $2)', [U.a, 'Pat']);
  await as(db, 'authenticated', U.a);
  const r = await attempt(db, 'UPDATE public.user_profiles SET ' + COMPLETE + ' WHERE user_id = $1', [U.a]);
  await db.exec('RESET ROLE');
  assert.equal(r.ok, true, r.message);
  assert.equal(r.affected, 1);
  const row = await alertFor(db, U.a);
  assert.ok(row, 'one alert row');
  assert.equal(row.email_status, 'pending');
  assert.equal(row.orch_status, 'pending');
  const c = await calls(db);
  assert.equal(c.length, 1);
  assert.equal(c[0].url, URL_);
  assert.deepEqual(c[0].body, { alert_id: row.id, user_id: U.a });
  assert.deepEqual(c[0].headers, { 'Content-Type': 'application/json', 'x-gtho-signup-alert-secret': SECRET });
  assert.equal(c[0].timeout_milliseconds, 5000);
});

await check('2. a row inserted already complete alerts once; an upsert that conflicts into an UPDATE alerts once', async () => {
  await addUser(db, U.b, 2);
  await db.exec(completeInsert(U.b));
  assert.ok(await alertFor(db, U.b));
  assert.equal((await calls(db)).length, 2);
  await addUser(db, U.c, 3);
  await db.query('INSERT INTO public.user_profiles (user_id, full_name) VALUES ($1, $2)', [U.c, 'Pat']);
  assert.equal((await calls(db)).length, 2, 'the incomplete seed insert does not alert');
  const up = completeInsert(U.c) + " ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name, country = 'US', region = 'NC', how_heard = 'friend', intended_use = 'own_farm', profile_completed_at = EXCLUDED.profile_completed_at";
  await db.exec(up);
  assert.equal((await calls(db)).length, 3);
  await db.exec(up); // offline retry of the same upsert
  assert.equal((await calls(db)).length, 3);
  assert.equal((await rows(db, 'SELECT count(*)::int AS n FROM public.signup_alerts WHERE user_id = $1', [U.c]))[0].n, 1);
});

await check('3. later edits, clearing and re-completing: no second row, no second call', async () => {
  await db.query("UPDATE public.user_profiles SET phone = '555-0100' WHERE user_id = $1", [U.a]);
  await db.query("UPDATE public.user_profiles SET herd_size_band = '101_500' WHERE user_id = $1", [U.a]);
  await db.query('UPDATE public.user_profiles SET profile_completed_at = NULL WHERE user_id = $1', [U.a]);
  await db.query('UPDATE public.user_profiles SET profile_completed_at = now() WHERE user_id = $1', [U.a]);
  assert.equal((await calls(db)).length, 3);
  assert.equal((await rows(db, 'SELECT count(*)::int AS n FROM public.signup_alerts WHERE user_id = $1', [U.a]))[0].n, 1);
});

await check('4. a grandfathered person completing the prompt: no alert; an incomplete row: no alert', async () => {
  await db.query('UPDATE public.user_profiles SET ' + COMPLETE + ' WHERE user_id = $1', [U.h]);
  await addUser(db, U.d, 4);
  await db.query('INSERT INTO public.user_profiles (user_id, grandfathered) VALUES ($1, true)', [U.d]);
  await db.query('UPDATE public.user_profiles SET ' + COMPLETE + ' WHERE user_id = $1', [U.d]);
  await db.query("UPDATE public.user_profiles SET full_name = 'Still seeding' WHERE user_id = $1", [U.i]);
  assert.equal((await calls(db)).length, 3);
  for (const u of [U.h, U.d, U.i]) assert.equal(await alertFor(db, u), undefined);
});

await check('5. Vault URL or secret missing: no http call, the profile write succeeds, row not_configured', async () => {
  for (const [who, n, cfg] of [['e', 5, { url: null }], ['f', 6, { secret: null }]]) {
    await configure(db, cfg);
    await addUser(db, U[who], n);
    await db.exec(completeInsert(U[who]));
    const row = await alertFor(db, U[who]);
    assert.equal(row.email_status, 'not_configured');
    assert.equal(row.orch_status, 'not_configured');
    assert.ok((await rows(db, 'SELECT profile_completed_at FROM public.user_profiles WHERE user_id = $1', [U[who]]))[0].profile_completed_at);
  }
  assert.equal((await calls(db)).length, 3);
  await configure(db);
});

await check('6. net.http_post raising: the profile write still succeeds (a warning only); the row records the failure', async () => {
  await db.exec('UPDATE net.mode SET fail = true');
  await addUser(db, U.j, 10);
  await as(db, 'authenticated', U.j);
  const r = await attempt(db, completeInsert(U.j));
  await db.exec('RESET ROLE');
  await db.exec('UPDATE net.mode SET fail = false');
  assert.equal(r.ok, true, r.message);
  const row = await alertFor(db, U.j);
  assert.equal(row.email_status, 'failed');
  assert.equal(row.orch_status, 'failed');
  assert.match(row.email_error, /^queue failed \(\w+\)$/);
  assert.equal((await calls(db)).length, 3);
});

// ---- tests 8 and 9 ----------------------------------------------------------------------------
const FUNCS = ['signup_alert_enqueue()', 'signup_alert_verify_secret(text)', 'signup_alert_selftest()', 'signup_alert_requeue(uuid)'];
await check('8. anon and authenticated cannot read or change signup_alerts or execute the four functions; service_role can; deleting the auth user removes the row', async () => {
  for (const [role, user] of [['anon', null], ['authenticated', U.a]]) {
    await as(db, role, user);
    for (const [sql, params] of [
      ['SELECT * FROM public.signup_alerts', []],
      ['INSERT INTO public.signup_alerts (user_id) VALUES ($1)', [U.k]],
      ["UPDATE public.signup_alerts SET email_status = 'sent'", []],
      ['DELETE FROM public.signup_alerts', []],
      ['SELECT public.signup_alert_verify_secret($1)', [SECRET]],
      ['SELECT public.signup_alert_selftest()', []],
      ['SELECT public.signup_alert_requeue($1)', [uuid('9', 1)]],
    ]) {
      const r = await attempt(db, sql, params);
      assert.equal(r.ok, false, role + ': ' + sql + ' must be refused');
      assert.equal(r.code, '42501', role + ': ' + sql + ' gave ' + r.code + ' ' + r.message);
    }
    await db.exec('RESET ROLE');
    for (const f of FUNCS) {
      assert.equal((await rows(db, 'SELECT has_function_privilege($1, $2, $3) AS ok', [role, 'public.' + f, 'EXECUTE']))[0].ok, false, role + ' ' + f);
    }
  }
  for (const f of FUNCS.slice(1)) assert.equal((await rows(db, "SELECT has_function_privilege('service_role', $1, 'EXECUTE') AS ok", ['public.' + f]))[0].ok, true, f);
  assert.equal((await rows(db, "SELECT has_function_privilege('service_role', 'public.signup_alert_enqueue()', 'EXECUTE') AS ok"))[0].ok, false);
  for (const f of FUNCS) {
    const [{ secdef, owner, cfg }] = await rows(db, "SELECT p.prosecdef AS secdef, pg_get_userbyid(p.proowner) AS owner, array_to_string(p.proconfig, ',') AS cfg FROM pg_proc p WHERE p.oid = $1::regprocedure", ['public.' + f]);
    assert.equal(secdef, true, f + ' is SECURITY DEFINER');
    assert.equal(owner, 'postgres', f + ' is owned by postgres');
    assert.equal(cfg, 'search_path=public, pg_temp', f + ' pins search_path');
  }
  await as(db, 'service_role');
  assert.ok((await rows(db, 'SELECT count(*)::int AS n FROM public.signup_alerts'))[0].n >= 1);
  await db.exec('RESET ROLE');
  await db.query('DELETE FROM auth.users WHERE id = $1', [U.b]);
  assert.equal(await alertFor(db, U.b), undefined);
});

await check('9. signup_alert_verify_secret: right value true; wrong, empty and NULL false; false without a Vault secret', async () => {
  await as(db, 'service_role');
  const v = async (s) => (await rows(db, 'SELECT public.signup_alert_verify_secret($1) AS ok', [s]))[0].ok;
  assert.equal(await v(SECRET), true);
  assert.equal(await v(SECRET + 'x'), false);
  assert.equal(await v(''), false);
  assert.equal(await v(null), false);
  await db.exec('RESET ROLE');
  await configure(db, { secret: null });
  await as(db, 'service_role');
  assert.equal(await v(SECRET), false);
  assert.equal(await v(''), false);
  await db.exec('RESET ROLE');
  await configure(db);
});

await check('selftest posts {"test": true} with the secret header and makes no row; refuses when Vault is not configured', async () => {
  const before = (await alerts(db)).length;
  const n0 = (await calls(db)).length;
  await as(db, 'service_role');
  const [{ id }] = await rows(db, 'SELECT public.signup_alert_selftest() AS id');
  await db.exec('RESET ROLE');
  assert.ok(Number(id) > 0);
  const c = await calls(db);
  assert.equal(c.length, n0 + 1);
  assert.deepEqual(c.at(-1).body, { test: true });
  assert.equal(c.at(-1).headers['x-gtho-signup-alert-secret'], SECRET);
  assert.equal((await alerts(db)).length, before);
  await configure(db, { url: null });
  await as(db, 'service_role');
  const r = await attempt(db, 'SELECT public.signup_alert_selftest()');
  await db.exec('RESET ROLE');
  assert.equal(r.ok, false);
  assert.match(r.message, /signup-alert-not-configured/);
  await configure(db);
});

await check('requeue: a failed or not_configured channel goes back to pending and is posted again; sent and skipped are never touched', async () => {
  const j = await alertFor(db, U.j); // failed / failed
  await db.query("UPDATE public.signup_alerts SET email_status = 'sent', email_sent_at = now(), email_error = NULL WHERE id = $1", [j.id]);
  const n0 = (await calls(db)).length;
  await as(db, 'service_role');
  const [{ id }] = await rows(db, 'SELECT public.signup_alert_requeue($1) AS id', [j.id]);
  await db.exec('RESET ROLE');
  assert.ok(Number(id) > 0);
  const after = await alertFor(db, U.j);
  assert.equal(after.email_status, 'sent');
  assert.equal(after.orch_status, 'pending');
  assert.equal(after.orch_error, null);
  const c = await calls(db);
  assert.equal(c.length, n0 + 1);
  assert.deepEqual(c.at(-1).body, { alert_id: j.id, user_id: U.j });
  const g = await alertFor(db, U.g); // skipped
  await as(db, 'service_role');
  const [{ id: none }] = await rows(db, 'SELECT public.signup_alert_requeue($1) AS id', [g.id]);
  await db.exec('RESET ROLE');
  assert.equal(none, null);
  assert.equal((await calls(db)).length, n0 + 1);
  assert.equal((await alertFor(db, U.g)).email_status, 'skipped');
});

await check('table checks: one row per person, statuses and error length are constrained', async () => {
  await addUser(db, U.m, 12);
  let r = await attempt(db, "INSERT INTO public.signup_alerts (user_id, email_status) VALUES ($1, 'bogus')", [U.m]);
  assert.equal(r.code, '23514');
  r = await attempt(db, 'INSERT INTO public.signup_alerts (user_id, email_error) VALUES ($1, $2)', [U.m, 'x'.repeat(201)]);
  assert.equal(r.code, '23514');
  r = await attempt(db, 'INSERT INTO public.signup_alerts (user_id) VALUES ($1)', [U.a]);
  assert.equal(r.code, '23505');
});

await check('rollback drops the trigger, functions and table and stamps back to 69; profiles stay', async () => {
  const profiles = (await rows(db, 'SELECT count(*)::int AS n FROM public.user_profiles'))[0].n;
  const err = await run(db, rollback070);
  assert.equal(err, null, err?.message);
  assert.equal((await rows(db, "SELECT to_regclass('public.signup_alerts') AS t"))[0].t, null);
  for (const f of FUNCS) assert.equal((await rows(db, 'SELECT to_regprocedure($1) AS p', ['public.' + f]))[0].p, null, f);
  assert.equal((await rows(db, "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'signup_alert_on_profile_complete'"))[0].n, 0);
  assert.deepEqual((await rows(db, 'SELECT schema_version FROM public.operations')).map((r) => r.schema_version), [69]);
  assert.equal((await rows(db, 'SELECT count(*)::int AS n FROM public.user_profiles'))[0].n, profiles);
  await db.query("UPDATE public.user_profiles SET phone = '1' WHERE user_id = $1", [U.a]);
});

await db.close();
console.log('070 signup alert harness: ' + passed + ' checks passed');
for (const r of results) console.log('  ok  ' + r);
