/* global process */
/* eslint-disable no-console -- harness prints PASS/FAIL the same way the other SQL runners do */
// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite (pgcrypto from its contrib).
// Migration 080 is applied only inside this disposable database.
// 065–079 are not replayed: 070's CREATE EXTENSION pg_net fails on PGlite, and those
// files do not replace connector_log_gap. The fixture is stamped 79 before 080 so a
// rollback returns to the released ceiling. Brief: session_briefs/MCP_GAPS_TO_TEAM_2026-12-29.md §8.1.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const PGLITE_MODULE = process.env.PGLITE_MODULE || '';
const { PGlite } = await import(PGLITE_MODULE || '@electric-sql/pglite');
const { pgcrypto } = await import(PGLITE_MODULE
  ? new URL('./contrib/pgcrypto.js', pathToFileURL(PGLITE_MODULE)).href
  : '@electric-sql/pglite/contrib/pgcrypto');

const MIGRATIONS = new URL('../../supabase/migrations/', import.meta.url);
const migration060 = readFileSync(new URL('060_bot_connector.sql', MIGRATIONS), 'utf8');
const migration061 = readFileSync(new URL('061_connector_share_member_names.sql', MIGRATIONS), 'utf8');
const migration062Path = new URL('062_todo_assign_to_all.sql', MIGRATIONS);
const migration062 = existsSync(fileURLToPath(migration062Path)) ? readFileSync(migration062Path, 'utf8') : null;
const migration063File = fileURLToPath(new URL('063_animal_lactation_periods.sql', MIGRATIONS));
const migration063 = existsSync(migration063File) ? readFileSync(migration063File, 'utf8') : null;
const migration064 = readFileSync(new URL('064_connector_writes.sql', MIGRATIONS), 'utf8');
const migration080 = readFileSync(new URL('080_connector_gaps_to_feedback.sql', MIGRATIONS), 'utf8');
const rollback080 = readFileSync(new URL('./080-connector-gaps-to-feedback-rollback.sql', import.meta.url), 'utf8');
const priorFiles = readdirSync(MIGRATIONS).filter((f) => /^\d{3}_.*\.sql$/.test(f) && Number(f.slice(0, 3)) < 60).sort();

const GATE_BUILT = migration060.includes('>>> CONNECTOR GATE');
const AREA = "Assistant couldn't do";

for (const marker of [
  'BEGIN;', 'COMMIT;',
  'LOCK TABLE public.connector_gaps IN SHARE ROW EXCLUSIVE MODE',
  'connector_private.connector_gap_to_feedback',
  '080: copies gaps to Feedback',
  'REVOKE ALL ON FUNCTION connector_private.connector_gap_to_feedback(uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated',
  'UPDATE public.operations SET schema_version = 80 WHERE schema_version < 80;',
]) assert.ok(migration080.includes(marker), `080 SQL must contain "${marker}"`);
for (const marker of [
  'BEGIN;', 'COMMIT;',
  'connector_log_gap: call is not this assistant',
  'COMMENT ON FUNCTION public.connector_log_gap(uuid, text, text, text) IS NULL',
  'DROP FUNCTION IF EXISTS connector_private.connector_gap_to_feedback(uuid, uuid, text, text, timestamptz)',
  'UPDATE public.operations SET schema_version = 79 WHERE schema_version = 80;',
]) assert.ok(rollback080.includes(marker), `080 rollback must contain "${marker}"`);
assert.ok(!/CREATE TABLE/i.test(migration080), '080 adds no table');

const uuid = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OPA = uuid('0', 1), OPB = uuid('0', 2);
const U = {
  ownerA: uuid('1', 1), adminA: uuid('1', 2), teamA: uuid('1', 3),
  ownerB: uuid('1', 4), adminB: uuid('1', 5), teamB: uuid('1', 6),
  botA: uuid('1', 7), botB: uuid('1', 8), botC: uuid('1', 9),
  stranger: uuid('1', 10), reviewer: uuid('1', 11),
  onbA: uuid('1', 12), onbEnded1: uuid('1', 13), onbEnded2: uuid('1', 14),
};
const EMAIL = {
  ownerA: 'owner.a@example.com', adminA: 'admin.a@example.com', teamA: 'team.a@example.com',
  ownerB: 'owner.b@example.com', adminB: 'admin.b@example.com', teamB: 'team.b@example.com',
  pendA: 'pending.a@example.com', pendB: 'pending.b@example.com',
};
const M = {
  ownerA: uuid('2', 1), adminA: uuid('2', 2), teamA: uuid('2', 3), pendA: uuid('2', 4),
  ownerB: uuid('2', 5), adminB: uuid('2', 6), teamB: uuid('2', 7), pendB: uuid('2', 8),
  botA: uuid('2', 9), botB: uuid('2', 10), onbA: uuid('2', 11),
};
const TOKEN = { pendA: uuid('3', 1), pendB: uuid('3', 2) };
const CONN = { a: uuid('4', 1), b: uuid('4', 2), c: uuid('4', 3), onbA: uuid('4', 4), ended1: uuid('4', 5), ended2: uuid('4', 6) };
const SESSION = { onbA: uuid('5', 1), ended1: uuid('5', 2), ended2: uuid('5', 3) };
const CLIENT = { a: 'oauth-client-a', b: 'oauth-client-b', c: 'oauth-client-c', onb: 'oauth-client-onboarding' };
const GATE_KEY = 'synthetic-gate-key-for-pglite-only';
const GATE_HASH = createHash('sha256').update(GATE_KEY).digest('hex');
const ROW = (farm, n) => uuid(farm === OPA ? '6' : '7', n);

let passed = 0;
const results = [];
function sqlState(err) {
  return err?.code || err?.sqlState || err?.cause?.code || err?.fields?.code || '';
}

function splitSql(sql) {
  const out = [];
  let i = 0, start = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') { const e = sql.indexOf('\n', i); i = e < 0 ? n : e + 1; continue; }
    if (c === '/' && sql[i + 1] === '*') { const e = sql.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === "'") {
      i++;
      while (i < n) { if (sql[i] === "'") { if (sql[i + 1] === "'") { i += 2; continue; } break; } i++; }
      i++; continue;
    }
    if (c === '"') { const e = sql.indexOf('"', i + 1); i = e < 0 ? n : e + 1; continue; }
    if (c === '$') {
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 64));
      if (m) { const e = sql.indexOf(m[0], i + m[0].length); i = e < 0 ? n : e + m[0].length; continue; }
    }
    if (c === ';') { out.push(sql.slice(start, i).trim()); start = i + 1; }
    i++;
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
  const tolerated = [];
  let pending = [];
  for (const file of priorFiles) {
    const sql = readFileSync(new URL(file, MIGRATIONS), 'utf8');
    const whole = await asApplier(db, sql);
    if (whole) {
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
    for (const p of pending) {
      const err = await asApplier(db, p.stmt);
      if (err) still.push({ ...p, code: sqlState(err), message: err.message });
    }
    pending = still;
  }
  assert.deepEqual(pending.map((p) => `${p.file} ${p.code} ${p.message}`), [], 'every forward reference resolves');
  const unexpected = tolerated.filter((t) => !(t.code === '42710' && /^01[78]_/.test(t.file)));
  assert.deepEqual(unexpected.map((t) => `${t.file} ${t.code} ${t.message}`), [], 'only 017/018 duplicate-policy errors are tolerated');
}

const rows = async (db, sql, params) => (await db.query(sql, params)).rows;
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
async function applyFile(db, sql, label) {
  const err = await asApplier(db, sql);
  if (err) throw new Error(`${label} apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}

async function as(db, role, { user = null, client = undefined, email = undefined, header = undefined } = {}) {
  await db.exec('RESET ROLE');
  const claims = user ? { sub: user, role, ...(client ? { client_id: client } : {}), ...(email ? { email } : {}) } : null;
  const headers = header === undefined ? null : { 'x-gtho-connector-key': header };
  await db.query("SELECT set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', $1, false), set_config('request.headers', $2, false)",
    [claims ? JSON.stringify(claims) : '', headers ? JSON.stringify(headers) : '']);
  await db.exec(`SET ROLE ${role}`);
}
const botA = (db, extra = {}) => as(db, 'authenticated', { user: U.botA, client: CLIENT.a, header: GATE_KEY, ...extra });
const botB = (db, extra = {}) => as(db, 'authenticated', { user: U.botB, client: CLIENT.b, header: GATE_KEY, ...extra });
const botOnb = (db) => as(db, 'authenticated', { user: U.onbA, client: CLIENT.onb, header: GATE_KEY });
const person = (db, who) => as(db, 'authenticated', { user: U[who], email: EMAIL[who] });

async function attempt(db, sql, params) {
  try {
    const r = await db.query(sql, params);
    return { ok: true, rows: r.rows, affected: r.affectedRows ?? 0 };
  } catch (err) {
    try { await db.exec('ROLLBACK'); } catch { /* clear an aborted transaction */ }
    return { ok: false, code: sqlState(err), message: err.message };
  }
}

async function seedFarm(db, op, name) {
  await db.query('INSERT INTO public.operations (id, name, schema_version) VALUES ($1, $2, 60)', [op, name]);
  await db.query('INSERT INTO public.farms (id, operation_id, name) VALUES ($1, $2, $3)', [ROW(op, 1), op, `${name} home`]);
  await db.query("INSERT INTO public.locations (id, operation_id, farm_id, name, type) VALUES ($1, $2, $3, 'North', 'land')", [ROW(op, 2), op, ROW(op, 1)]);
  await db.query('INSERT INTO public.farm_settings (id, farm_id, operation_id) VALUES ($1, $2, $3)', [ROW(op, 20), ROW(op, 1), op]);
  await db.query("INSERT INTO public.feed_types (id, operation_id, name, category, unit) VALUES ($1, $2, 'Hay', 'hay', 'bale')", [ROW(op, 3), op]);
  await db.query("INSERT INTO public.batches (id, operation_id, feed_type_id, name, quantity, remaining, unit) VALUES ($1, $2, $3, 'Lot 1', 10, 10, 'bale')", [ROW(op, 4), op, ROW(op, 3)]);
  await db.query('INSERT INTO public.events (id, operation_id, farm_id) VALUES ($1, $2, $3)', [ROW(op, 5), op, ROW(op, 1)]);
  await db.query("INSERT INTO public.event_feed_checks (id, operation_id, event_id, date) VALUES ($1, $2, $3, '2026-11-01')", [ROW(op, 6), op, ROW(op, 5)]);
  await db.query("INSERT INTO public.animals (id, operation_id, sex) VALUES ($1, $2, 'female')", [ROW(op, 7), op]);
  await db.query("INSERT INTO public.milk_pickups (id, operation_id, farm_id, picked_up_at, weight_kg) VALUES ($1, $2, $3, '2026-11-01T08:00:00Z', 100)", [ROW(op, 8), op, ROW(op, 1)]);
  await db.query("INSERT INTO public.app_logs (id, operation_id, source, message) VALUES ($1, $2, 'test', 'seed')", [ROW(op, 9), op]);
  await db.query("INSERT INTO public.assistant_conversations (id, operation_id, captured_at, feedback_module_pin, conversation_runtime_pin) VALUES ($1, $2, now(), 'pin', 'pin')", [ROW(op, 10), op]);
}
const member = (db, id, op, user, name, role, email, { token = null, accepted = true } = {}) => db.query(
  `INSERT INTO public.operation_members (id, operation_id, user_id, display_name, email, role, invite_token, invited_at, accepted_at)
   VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8)`,
  [id, op, user, name, email, role, token, accepted && user ? new Date().toISOString() : null]);

async function provisionBot(db, { conn, op, botUser, memberId, client, label, kind = 'farm_assistant', createdBy, revoked = null }) {
  await db.exec('RESET ROLE; SET ROLE service_role');
  await db.query(`INSERT INTO public.connector_connections (id, operation_id, kind, bot_user_id, oauth_client_id, client, label, created_by, revoked_at, revoke_reason)
    VALUES ($1, $2, $3, $4, $5, 'grok_bot', $6, $7, $8, $9)`, [conn, op, kind, botUser, client, label, createdBy, revoked?.at ?? null, revoked?.reason ?? null]);
  if (memberId) {
    await db.query(`INSERT INTO public.operation_members (id, operation_id, user_id, display_name, email, role, accepted_at)
      VALUES ($1, $2, $3, $4, $5, 'bot', now())`, [memberId, op, botUser, label, `bot-${conn}@example.com`]);
  }
  await db.query("INSERT INTO public.connector_audit_events (operation_id, connection_id, actor_user_id, action, client, oauth_client_id) VALUES ($1, $2, $3, 'provision', 'grok_bot', $4)",
    [op, conn, createdBy, client]);
  await db.exec('RESET ROLE');
}

async function seed(db) {
  await db.exec('RESET ROLE');
  for (const id of Object.values(U)) await db.query('INSERT INTO auth.users (id) VALUES ($1)', [id]);
  await seedFarm(db, OPA, 'Farm A');
  await seedFarm(db, OPB, 'Farm B');
  await member(db, M.ownerA, OPA, U.ownerA, 'Owner A', 'owner', EMAIL.ownerA);
  await member(db, M.adminA, OPA, U.adminA, 'Admin A', 'admin', EMAIL.adminA);
  await member(db, M.teamA, OPA, U.teamA, 'Team A', 'team_member', EMAIL.teamA);
  await member(db, M.pendA, OPA, null, 'Pending A', 'team_member', EMAIL.pendA, { token: TOKEN.pendA, accepted: false });
  await member(db, M.ownerB, OPB, U.ownerB, 'Owner B', 'owner', EMAIL.ownerB);
  await member(db, M.adminB, OPB, U.adminB, 'Admin B', 'admin', EMAIL.adminB);
  await member(db, M.teamB, OPB, U.teamB, 'Team B', 'team_member', EMAIL.teamB);
  await member(db, M.pendB, OPB, null, 'Pending B', 'team_member', EMAIL.pendB, { token: TOKEN.pendB, accepted: false });
  await provisionBot(db, { conn: CONN.a, op: OPA, botUser: U.botA, memberId: M.botA, client: CLIENT.a, label: 'Farm A assistant', createdBy: U.ownerA });
  await provisionBot(db, { conn: CONN.b, op: OPB, botUser: U.botB, memberId: M.botB, client: CLIENT.b, label: 'Farm B assistant', createdBy: U.ownerB });
  await provisionBot(db, { conn: CONN.c, op: OPA, botUser: U.botC, memberId: null, client: CLIENT.c, label: 'Old assistant', createdBy: U.ownerA,
    revoked: { at: new Date(Date.now() - 86400000).toISOString(), reason: 'disconnect' } });
  await provisionBot(db, { conn: CONN.onbA, op: OPA, botUser: U.onbA, memberId: M.onbA, client: CLIENT.onb, label: 'Onboarding', kind: 'onboarding', createdBy: U.ownerA });
  await db.query(`INSERT INTO public.onboarding_sessions (id, operation_id, connection_id, bot_user_id, client, started_by, expires_at)
    VALUES ($1, $2, $3, $4, 'grok_bot', $5, now() + interval '7 days')`, [SESSION.onbA, OPA, CONN.onbA, U.onbA, U.ownerA]);
  for (const [conn, sess, user] of [[CONN.ended1, SESSION.ended1, U.onbEnded1], [CONN.ended2, SESSION.ended2, U.onbEnded2]]) {
    await provisionBot(db, { conn, op: OPA, botUser: user, memberId: null, client: CLIENT.onb, label: `Ended ${sess.slice(-1)}`, kind: 'onboarding', createdBy: U.ownerA,
      revoked: { at: new Date(Date.now() - 120 * 86400000).toISOString(), reason: 'onboarding_ended' } });
    await db.query(`INSERT INTO public.onboarding_sessions (id, operation_id, connection_id, bot_user_id, client, started_by, started_at, expires_at, status, ended_at)
      VALUES ($1, $2, $3, $4, 'grok_bot', $5, now() - interval '130 days', now() - interval '125 days', 'ended', now() - interval '125 days')`, [sess, OPA, conn, user, U.ownerA]);
  }
  for (const [op, conn, client, bot] of [[OPA, CONN.a, CLIENT.a, U.botA], [OPB, CONN.b, CLIENT.b, U.botB]]) {
    const [{ id }] = await rows(db, `INSERT INTO public.connector_calls (operation_id, connection_id, actor_user_id, client, oauth_client_id, tool, tool_version, connector_version, schema_version, intent, intent_redacted, status)
      VALUES ($1, $2, $3, 'grok_bot', $4, 'commit', '1', '1', 60, 'seed call with full detail', 'seed call [redacted]', 'ok') RETURNING id`, [op, conn, bot, client]);
    await db.query(`INSERT INTO public.connector_writes (call_id, operation_id, connection_id, entity, row_id, op, "after") VALUES ($1, $2, $3, 'animals', $4, 'create', '{}')`, [id, op, conn, ROW(op, 7)]);
    await db.query("INSERT INTO public.connector_gaps (call_id, operation_id, connection_id, asked, asked_redacted, reason) VALUES ($1, $2, $3, 'q', 'q', 'r')", [id, op, conn]);
    await db.query("INSERT INTO public.connector_weekly_summaries (operation_id, week_start, tool, client, calls) VALUES ($1, '2026-01-05', 'list', 'grok_bot', 1)", [op]);
  }
  if (GATE_BUILT) await db.query("INSERT INTO connector_private.gate_keys (key_hash, label) VALUES ($1, 'pglite')", [GATE_HASH]);
  await db.exec('SET ROLE service_role');
  await db.query("INSERT INTO public.connector_reviewers (user_id, note) VALUES ($1, 'synthetic reviewer')", [U.reviewer]);
  await db.exec('RESET ROLE');
}

const t0 = Date.now();
const base = await newDb();
await replayPriorMigrations(base);
await applyFile(base, migration060, '060');
await seed(base);
await applyFile(base, migration061, '061');
if (migration062) await applyFile(base, migration062, '062');
if (migration063) await applyFile(base, migration063, '063');
await applyFile(base, migration064, '064');
await priv(base, `UPDATE public.connector_connections SET access_level = 'look_only'`);
await priv(base, 'DELETE FROM public.connector_gaps');
const [callA] = await priv(base, 'SELECT id, connection_id FROM public.connector_calls WHERE operation_id = $1 AND actor_user_id = $2', [OPA, U.botA]);
await priv(base, `INSERT INTO public.connector_gaps (id, call_id, operation_id, connection_id, asked, asked_redacted, reason, created_at)
  VALUES ($1, $2, $3, $4, 'backfill question', 'backfill question', 'old reason', '2026-01-15T12:00:00Z')`, [uuid('9', 1), callA.id, OPA, callA.connection_id]);
await priv(base, `INSERT INTO public.connector_gaps (id, call_id, operation_id, connection_id, asked, asked_redacted, reason, created_at)
  VALUES ($1, $2, $3, $4, '  Backfill   Question  ', 'backfill', 'later reason', '2026-01-16T12:00:00Z')`, [uuid('9', 2), callA.id, OPA, callA.connection_id]);
await priv(base, `INSERT INTO public.connector_gaps (id, call_id, operation_id, connection_id, asked, asked_redacted, reason, created_at)
  VALUES ($1, NULL, $2, $3, 'orphan gap', 'orphan gap', 'no call actor', '2026-01-17T12:00:00Z')`, [uuid('9', 3), OPA, CONN.a]);
await priv(base, 'UPDATE public.operations SET schema_version = 79');
const pre080 = await base.clone();
await applyFile(base, migration080, '080');
const fixtureDb = base;
console.log(`INFO fixture built in ${Math.round((Date.now() - t0) / 1000)} s; 065-079 not replayed; 080 applied in PGlite only`);

async function check(name, work) {
  const db = await fixtureDb.clone();
  try {
    await work(db);
  } catch (err) {
    console.error(`FAIL ${name}`);
    throw err;
  } finally {
    await db.close();
  }
  passed++;
  results.push(name);
  console.log(`PASS ${name}`);
}

function callIdOf(value) {
  if (value && typeof value === 'object') return value.call_id;
  return JSON.parse(value).call_id;
}
async function openCall(db, tool = 'report_gap') {
  const [row] = await rows(db, `SELECT public.connector_begin_call($1, '1', '0.1.0', 'test intent', 'test intent', '{}'::jsonb, NULL) AS r`, [tool]);
  return callIdOf(row.r);
}
async function logGap(db, callId, asked, reason) {
  const [row] = await rows(db, 'SELECT public.connector_log_gap($1, $2, $3, $4) AS id', [callId, asked, asked, reason]);
  return row.id;
}
const gapN = (db, op) => privCount(db, 'SELECT count(*)::int AS n FROM public.connector_gaps WHERE operation_id = $1', [op]);
const itemN = (db, op) => privCount(db, 'SELECT count(*)::int AS n FROM public.submissions WHERE operation_id = $1 AND area = $2', [op, AREA]);
async function items(db, op, askedNorm) {
  return priv(db, `SELECT * FROM public.submissions
    WHERE operation_id = $1 AND area = $2
      AND ($3::text IS NULL OR lower(btrim(regexp_replace(COALESCE(first_note, ''), '[[:space:]]+', ' ', 'g'), ' ')) = $3)
    ORDER BY created_at, id`, [op, AREA, askedNorm]);
}
const iso = (v) => new Date(v).toISOString();

await check('insert: one gap and one labeled Feedback row, full text, bot submitter, returns the gap id', async (db) => {
  const [level] = await priv(db, 'SELECT access_level FROM public.connector_connections WHERE id = $1', [CONN.a]);
  assert.equal(level.access_level, 'look_only');
  await botA(db);
  const callId = await openCall(db);
  const asked = '  Move the herd tomorrow  ';
  const reason = '  no move tool yet  ';
  const gapId = await logGap(db, callId, asked, reason);
  assert.equal(await gapN(db, OPA), 4);
  const [gap] = await priv(db, 'SELECT * FROM public.connector_gaps WHERE id = $1', [gapId]);
  assert.equal(gap.asked, asked);
  assert.equal(gap.operation_id, OPA);
  assert.equal(gap.connection_id, CONN.a);
  const found = await items(db, OPA, 'move the herd tomorrow');
  assert.equal(found.length, 1);
  const row = found[0];
  assert.equal(row.operation_id, OPA);
  assert.equal(row.submitter_id, U.botA);
  assert.equal(row.app, 'gthy');
  assert.equal(row.type, 'feedback');
  assert.equal(row.area, AREA);
  assert.equal(row.title, 'Move the herd tomorrow');
  assert.equal(row.note, 'Move the herd tomorrow\n\nReason: no move tool yet');
  assert.equal(row.first_note, 'Move the herd tomorrow');
  assert.equal(row.status, 'open');
  assert.equal(row.priority, 'normal');
  assert.deepEqual(row.thread, []);
  assert.equal(iso(row.filed_at), iso(gap.created_at));
  assert.equal(iso(row.created_at), iso(gap.created_at));
  assert.equal(iso(row.updated_at), iso(gap.created_at));
  for (const col of ['category', 'screen', 'version', 'feedback_kind', 'linked_to', 'dev_response', 'expected', 'actual', 'severity', 'conversation_id', 'review_confirmation_id', 'contract_version', 'oi_number', 'resolution_note']) {
    assert.equal(row[col], null, col);
  }
  assert.equal(await privCount(db, `SELECT has_function_privilege('authenticated', 'public.connector_log_gap(uuid,text,text,text)', 'execute')::int AS n`), 1);
  assert.equal(await privCount(db, `SELECT has_function_privilege('anon', 'public.connector_log_gap(uuid,text,text,text)', 'execute')::int AS n`), 0);
  assert.equal(await privCount(db, `SELECT has_function_privilege('authenticated', 'connector_private.connector_gap_to_feedback(uuid,uuid,text,text,timestamptz)', 'execute')::int AS n`), 0);
  const [comment] = await priv(db, `SELECT obj_description('public.connector_log_gap(uuid,text,text,text)'::regprocedure) AS c`);
  assert.equal(comment.c, '080: copies gaps to Feedback');
  const stamps = await priv(db, 'SELECT DISTINCT schema_version FROM public.operations ORDER BY 1');
  assert.deepEqual(stamps.map((s) => s.schema_version), [80]);
});

await check('merge: case and whitespace, and open, planned, and resolved', async (db) => {
  await botA(db);
  const callId = await openCall(db);
  await logGap(db, callId, '  Move the herd tomorrow  ', 'no move tool yet');
  const [first] = await items(db, OPA, 'move the herd tomorrow');
  await priv(db, `UPDATE public.submissions SET updated_at = '2020-01-01T00:00:00Z' WHERE id = $1`, [first.id]);
  const beforeGaps = await gapN(db, OPA);
  await logGap(db, callId, 'move   THE   herd tomorrow', 'still cannot');
  assert.equal(await gapN(db, OPA), beforeGaps + 1);
  assert.equal(await itemN(db, OPA), 3);
  let [row] = await items(db, OPA, 'move the herd tomorrow');
  assert.equal(row.id, first.id);
  assert.equal(row.status, 'open');
  assert.equal(row.first_note, 'Move the herd tomorrow');
  assert.equal(row.submitter_id, U.botA);
  assert.equal(row.thread.length, 1);
  assert.equal(row.thread[0].role, 'assistant');
  assert.equal(row.thread[0].author, U.botA);
  assert.match(row.thread[0].ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(row.thread[0].text, `Asked again at ${row.thread[0].ts}. Reason: still cannot`);
  assert.ok(iso(row.updated_at) > '2020-01-02');
  const [secondGap] = await priv(db, 'SELECT created_at FROM public.connector_gaps WHERE asked = $1', ['move   THE   herd tomorrow']);
  assert.equal(row.thread[0].ts, new Date(secondGap.created_at).toISOString().replace(/\.\d{3}Z$/, 'Z'));

  await priv(db, `UPDATE public.submissions SET status = 'planned' WHERE id = $1`, [first.id]);
  await logGap(db, callId, 'MOVE the herd tomorrow', 'planned reason');
  [row] = await items(db, OPA, 'move the herd tomorrow');
  assert.equal(row.status, 'planned');
  assert.equal(row.thread.length, 2);
  assert.match(row.thread[1].text, /planned reason$/);

  await priv(db, `UPDATE public.submissions SET status = 'resolved' WHERE id = $1`, [first.id]);
  await logGap(db, callId, 'move the herd tomorrow', 'resolved reason');
  [row] = await items(db, OPA, 'move the herd tomorrow');
  assert.equal(row.status, 'resolved');
  assert.equal(row.thread.length, 3);
  assert.equal(await itemN(db, OPA), 3);
});

await check('two long requests that share the first 80 characters stay two items', async (db) => {
  const head = 'A'.repeat(80);
  const a1 = `${head} alpha request that differs`;
  const a2 = `${head} beta request that differs`;
  await botA(db);
  const callId = await openCall(db);
  await logGap(db, callId, a1, 'first reason');
  await logGap(db, callId, a2, 'second reason');
  const both = await priv(db, 'SELECT title, first_note FROM public.submissions WHERE operation_id = $1 AND first_note LIKE $2 ORDER BY first_note', [OPA, `${head}%`]);
  assert.equal(both.length, 2);
  assert.equal(both[0].title, `${'A'.repeat(77)}...`);
  assert.equal(both[1].title, both[0].title);
  assert.notEqual(both[0].first_note, both[1].first_note);
});

await check('closed and done start a new item; a further repeat merges into the new item', async (db) => {
  await botA(db);
  const callId = await openCall(db);
  await logGap(db, callId, 'close me', 'first');
  const [closed] = await items(db, OPA, 'close me');
  await priv(db, `UPDATE public.submissions SET status = 'closed', thread = '[]'::jsonb WHERE id = $1`, [closed.id]);
  await logGap(db, callId, 'Close Me', 'after close');
  let found = await items(db, OPA, 'close me');
  assert.equal(found.length, 2);
  const stillClosed = found.find((r) => r.id === closed.id);
  const opened = found.find((r) => r.id !== closed.id);
  assert.equal(stillClosed.status, 'closed');
  assert.deepEqual(stillClosed.thread, []);
  assert.equal(opened.status, 'open');
  await logGap(db, callId, 'close me', 'third');
  found = await items(db, OPA, 'close me');
  assert.equal(found.length, 2);
  const again = found.find((r) => r.id === opened.id);
  assert.equal(again.thread.length, 1);
  assert.match(again.thread[0].text, /third$/);
  assert.deepEqual(found.find((r) => r.id === closed.id).thread, []);

  await logGap(db, callId, 'done me', 'first done');
  const [done] = await items(db, OPA, 'done me');
  await priv(db, `UPDATE public.submissions SET status = 'done' WHERE id = $1`, [done.id]);
  await logGap(db, callId, 'done me', 'after done');
  let dones = await items(db, OPA, 'done me');
  assert.equal(dones.length, 2);
  assert.equal(dones.find((r) => r.id === done.id).status, 'done');
  const fresh = dones.find((r) => r.id !== done.id);
  await logGap(db, callId, 'DONE me', 'merged after done');
  dones = await items(db, OPA, 'done me');
  assert.equal(dones.length, 2);
  assert.equal(dones.find((r) => r.id === fresh.id).thread.length, 1);
  assert.equal(dones.find((r) => r.id === done.id).status, 'done');
});

await check('the same request from another farm is its own item', async (db) => {
  await botA(db);
  const callAId = await openCall(db);
  await logGap(db, callAId, 'shared wording', 'farm A reason');
  const beforeA = await itemN(db, OPA);
  await botB(db);
  const callBId = await openCall(db);
  await logGap(db, callBId, 'shared wording', 'farm B reason');
  assert.equal(await itemN(db, OPA), beforeA);
  const [b] = await items(db, OPB, 'shared wording');
  assert.equal(b.submitter_id, U.botB);
  assert.equal(b.note, 'shared wording\n\nReason: farm B reason');
  assert.deepEqual(b.thread, []);
  const [a] = await items(db, OPA, 'shared wording');
  assert.deepEqual(a.thread, []);
});

await check('look-only and onboarding assistants, and a too_large named read, create and merge Feedback', async (db) => {
  await botA(db);
  const lookCall = await openCall(db);
  await logGap(db, lookCall, 'look only request', 'cannot save');
  const [look] = await items(db, OPA, 'look only request');
  assert.equal(look.submitter_id, U.botA);
  await botOnb(db);
  const onbCall = await openCall(db);
  await logGap(db, onbCall, 'onboarding request', 'not in setup');
  const [onb] = await items(db, OPA, 'onboarding request');
  assert.equal(onb.submitter_id, U.onbA);

  await botA(db);
  const readCall = await openCall(db, 'open_animal_set');
  const asked = 'named read open_animal_set';
  const reason = 'too_large: animals has more than 10000 rows on this farm';
  await logGap(db, readCall, asked, reason);
  await logGap(db, readCall, asked, 'too_large: animals has more than 10000 rows on this farm again');
  const reads = await items(db, OPA, 'named read open_animal_set');
  assert.equal(reads.length, 1);
  assert.equal(reads[0].thread.length, 1);
  assert.match(reads[0].thread[0].text, /again$/);
  assert.equal(reads[0].note, `${asked}\n\nReason: ${reason}`);
});

await check('another assistant\'s call id is 42501 and writes nothing', async (db) => {
  await botB(db);
  const foreign = await openCall(db);
  const gapsBefore = await gapN(db, OPB);
  const itemsBefore = await privCount(db, 'SELECT count(*)::int AS n FROM public.submissions');
  await botA(db);
  const refused = await attempt(db, 'SELECT public.connector_log_gap($1, $2, $2, $3)', [foreign, 'stolen', 'no']);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, '42501');
  assert.equal(await gapN(db, OPB), gapsBefore);
  assert.equal(await gapN(db, OPA), 3);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.submissions'), itemsBefore);
});

await check('RLS: each farm sees only its item; neither can update the other; anon sees nothing; a different area is not merged', async (db) => {
  await botA(db);
  const callAId = await openCall(db);
  await logGap(db, callAId, 'farm A only', 'reason A');
  await botB(db);
  const callBId = await openCall(db);
  await logGap(db, callBId, 'farm B only', 'reason B');
  await person(db, 'ownerA');
  const seenA = await rows(db, 'SELECT operation_id, area FROM public.submissions');
  assert.ok(seenA.every((r) => r.operation_id === OPA));
  assert.ok(seenA.some((r) => r.area === AREA));
  await person(db, 'ownerB');
  const seenB = await rows(db, 'SELECT operation_id FROM public.submissions');
  assert.ok(seenB.length > 0);
  assert.ok(seenB.every((r) => r.operation_id === OPB));
  const [bItem] = await priv(db, 'SELECT id, note FROM public.submissions WHERE operation_id = $1 AND area = $2 AND first_note = $3', [OPB, AREA, 'farm B only']);
  await person(db, 'ownerA');
  const upd = await attempt(db, `UPDATE public.submissions SET note = 'hijack' WHERE id = $1`, [bItem.id]);
  if (upd.ok) assert.equal(upd.affected, 0);
  else assert.equal(upd.code, '42501');
  const [still] = await priv(db, 'SELECT note FROM public.submissions WHERE id = $1', [bItem.id]);
  assert.equal(still.note, bItem.note);
  await as(db, 'anon');
  const anon = await attempt(db, 'SELECT id FROM public.submissions');
  if (anon.ok) assert.equal(anon.rows.length, 0);
  else assert.equal(anon.code, '42501');

  await priv(db, `INSERT INTO public.submissions (operation_id, type, area, first_note, note, status, app)
    VALUES ($1, 'feedback', 'Locations', 'same words', 'same words', 'open', 'gthy')`, [OPA]);
  await botA(db);
  const callId = await openCall(db);
  await logGap(db, callId, 'same words', 'gap reason');
  const locations = await priv(db, `SELECT thread, area FROM public.submissions WHERE operation_id = $1 AND area = 'Locations' AND first_note = 'same words'`, [OPA]);
  assert.equal(locations.length, 1);
  assert.deepEqual(locations[0].thread, []);
  const gaps = await items(db, OPA, 'same words');
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].area, AREA);
});

await check('a non-array thread raises and leaves neither the new gap nor the old row', async (db) => {
  await botA(db);
  const callId = await openCall(db);
  await logGap(db, callId, 'atomic ask', 'first');
  const [row] = await items(db, OPA, 'atomic ask');
  await priv(db, `UPDATE public.submissions SET thread = '{"not":"array"}'::jsonb, note = 'kept' WHERE id = $1`, [row.id]);
  const gapsBefore = await gapN(db, OPA);
  const failed = await attempt(db, 'SELECT public.connector_log_gap($1, $2, $2, $3)', [callId, 'atomic ask', 'should roll back']);
  assert.equal(failed.ok, false);
  assert.match(failed.message, /thread is not an array/);
  assert.equal(await gapN(db, OPA), gapsBefore);
  const [after] = await priv(db, 'SELECT note, thread, status FROM public.submissions WHERE id = $1', [row.id]);
  assert.equal(after.note, 'kept');
  assert.equal(after.status, 'open');
  assert.equal(after.thread.not, 'array');
});

await check('retention deletes old gaps and leaves the Feedback copy', async (db) => {
  const [{ id: oldCall }] = await priv(db, `INSERT INTO public.connector_calls
    (operation_id, connection_id, actor_user_id, client, oauth_client_id, tool, tool_version, connector_version, schema_version, intent, intent_redacted, status, latency_ms, created_at)
    VALUES ($1, $2, $3, 'grok_bot', $4, 'list', '1', '1', 64, 'old read', 'old read', 'ok', 10, now() - interval '120 days')
    RETURNING id`, [OPA, CONN.a, U.botA, CLIENT.a]);
  await priv(db, `INSERT INTO public.connector_gaps (call_id, operation_id, connection_id, asked, asked_redacted, reason, created_at)
    VALUES ($1, $2, $3, 'aged request', 'aged request', 'aged reason', now() - interval '120 days')`, [oldCall, OPA, CONN.a]);
  await priv(db, `SELECT connector_private.connector_gap_to_feedback($1, $2, 'aged request', 'aged reason', now() - interval '120 days')`, [OPA, U.botA]);
  const [kept] = await items(db, OPA, 'aged request');
  assert.ok(kept);
  await db.exec('RESET ROLE');
  await rows(db, 'SELECT public.connector_retention_sweep(now()) AS r');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_calls WHERE id = $1', [oldCall]), 0);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_gaps WHERE call_id = $1', [oldCall]), 0);
  const [still] = await priv(db, 'SELECT id, note FROM public.submissions WHERE id = $1', [kept.id]);
  assert.equal(still.note, 'aged request\n\nReason: aged reason');
});

await check('backfill copies existing gaps once, and applying 080 again does not duplicate them', async (db) => {
  const backfill = await items(db, OPA, 'backfill question');
  assert.equal(backfill.length, 1);
  assert.equal(backfill[0].submitter_id, U.botA);
  assert.equal(backfill[0].first_note, 'backfill question');
  assert.equal(backfill[0].title, 'backfill question');
  assert.equal(backfill[0].note, 'backfill question\n\nReason: old reason');
  assert.equal(backfill[0].thread.length, 1);
  assert.equal(backfill[0].thread[0].ts, '2026-01-16T12:00:00Z');
  assert.equal(backfill[0].thread[0].text, 'Asked again at 2026-01-16T12:00:00Z. Reason: later reason');
  assert.equal(backfill[0].thread[0].author, U.botA);
  assert.equal(iso(backfill[0].filed_at), '2026-01-15T12:00:00.000Z');
  assert.equal(iso(backfill[0].updated_at), '2026-01-16T12:00:00.000Z');
  const [orphan] = await items(db, OPA, 'orphan gap');
  assert.equal(orphan.submitter_id, U.botA);
  assert.deepEqual(orphan.thread, []);
  assert.equal(await itemN(db, OPB), 0);
  const before = await privCount(db, 'SELECT count(*)::int AS n FROM public.submissions');
  await applyFile(db, migration080, '080 again');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.submissions'), before);
  const stamps = await priv(db, 'SELECT DISTINCT schema_version FROM public.operations');
  assert.deepEqual(stamps.map((s) => s.schema_version), [80]);
});

await check('rollback restores the 060 function, keeps Feedback, and returns the stamp to 79', async (db) => {
  const [beforeDef] = await priv(pre080, `SELECT pg_get_functiondef('public.connector_log_gap(uuid,text,text,text)'::regprocedure) AS def`);
  const beforeItems = await privCount(db, 'SELECT count(*)::int AS n FROM public.submissions');
  assert.ok(beforeItems >= 2);
  await applyFile(db, rollback080, '080 rollback');
  const [afterDef] = await priv(db, `SELECT pg_get_functiondef('public.connector_log_gap(uuid,text,text,text)'::regprocedure) AS def`);
  assert.equal(afterDef.def, beforeDef.def);
  const [comment] = await priv(db, `SELECT obj_description('public.connector_log_gap(uuid,text,text,text)'::regprocedure) AS c`);
  assert.equal(comment.c, null);
  assert.equal(await privCount(db, `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'connector_private' AND p.proname = 'connector_gap_to_feedback'`), 0);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.submissions'), beforeItems);
  const stamps = await priv(db, 'SELECT DISTINCT schema_version FROM public.operations');
  assert.deepEqual(stamps.map((s) => s.schema_version), [79]);
  await botA(db);
  const callId = await openCall(db);
  const gapId = await logGap(db, callId, 'after rollback', 'no feedback copy');
  assert.ok(gapId);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.submissions WHERE first_note = $1', ['after rollback']), 0);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_gaps WHERE id = $1', [gapId]), 1);
});

console.log(`OK ${passed} checks`);
await pre080.close();
await fixtureDb.close();
process.exit(0);
