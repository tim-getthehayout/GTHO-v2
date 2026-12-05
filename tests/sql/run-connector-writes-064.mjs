// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15 (pgcrypto from its contrib).
// Covers migration 064 (#437 PR C1): write-tool RPCs, access levels, the member link, and the
// look-only policy trio. Brief: session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md §6 and §8 T1–T10, T12, T13, T16–T22.
// Rollback SQL is tests/sql/064-connector-writes-rollback.sql.
// Fixture: the 060 harness base (migrations 001–059 replayed as a NOSUPERUSER applier that owns the
// public tables, then 060), the same synthetic farms, people, bots and gate key, then 061, then
// 062 and 063 when those files exist on this branch, then 064. Fixture connections get an
// explicit access_level after 064 (they are not left to the column default). The 060 and 061
// harnesses are unchanged. 062 and 063 are applied or skipped as on this tree.
// The fixture helpers below are copied from tests/sql/run-connector-share-members-061.mjs.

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
const rollback060 = readFileSync(new URL('./060-bot-connector-rollback.sql', import.meta.url), 'utf8');
const migration061 = readFileSync(new URL('061_connector_share_member_names.sql', MIGRATIONS), 'utf8');
const rollback061 = readFileSync(new URL('./061-connector-share-member-names-rollback.sql', import.meta.url), 'utf8');
const migration062Path = new URL('062_todo_assign_to_all.sql', MIGRATIONS);
const migration062 = existsSync(fileURLToPath(migration062Path)) ? readFileSync(migration062Path, 'utf8') : null;
const migration063File = process.env.GTHO_063_SQL || fileURLToPath(new URL('063_animal_lactation_periods.sql', MIGRATIONS));
const migration063 = existsSync(migration063File) ? readFileSync(migration063File, 'utf8') : null;
const migration064 = readFileSync(new URL('064_connector_writes.sql', MIGRATIONS), 'utf8');
const rollback064 = readFileSync(new URL('./064-connector-writes-rollback.sql', import.meta.url), 'utf8');
const priorFiles = readdirSync(MIGRATIONS).filter((f) => /^\d{3}_.*\.sql$/.test(f) && Number(f.slice(0, 3)) < 60).sort();
assert.ok(!priorFiles.some((f) => f.startsWith('058')), '058 stays an empty reserved slot');

// The connector gate is a separable block (pending Tim's ack). With the blocks removed, the gate
// checks below assert it is fully absent instead.
const GATE_BUILT = migration060.includes('>>> CONNECTOR GATE');
// 063 (Part 2) adds public.animal_lactation_periods when the file is present or
// supplied via GTHO_063_SQL. 064 itself still adds no table.
const PUBLIC_TABLE_COUNT = 93 + (migration063 ? 1 : 0);

const NEW_TABLES = [
  'connector_connections', 'connector_audit_events', 'onboarding_sessions', 'connector_calls',
  'connector_confirm_tokens', 'connector_writes', 'connector_gaps', 'connector_weekly_summaries',
  'connector_capture_optins', 'connector_capture_optin_log', 'connector_reviewers',
];
const ASSISTANT_18 = [
  'assistant_billing_policies', 'assistant_billing_reservations', 'assistant_billing_settlements',
  'assistant_billing_usage', 'assistant_conversations', 'assistant_execution_results',
  'assistant_field_mappings', 'assistant_proposal_revisions', 'assistant_proposals',
  'assistant_restore_fences', 'assistant_review_cards', 'assistant_review_confirmations',
  'assistant_session_checkpoints', 'assistant_session_locks', 'assistant_testing_audio',
  'assistant_testing_consents', 'assistant_transcript_turns', 'app_logs',
];
const GUARDED_6 = [
  'claim_invite_by_token', 'claim_pending_invite', 'assistant_restore_prepare',
  'assistant_restore_finish', 'assistant_restore_abort', 'assistant_discard_empty_start',
];
const REPLACED_7 = [...GUARDED_6, 'guard_operation_member_update'];
const HELPERS_056 = ['is_operation_member', 'is_operation_admin', 'is_operation_owner', 'operation_has_members', 'operation_member_row_exists'];
const RPCS = [
  'connector_begin_call', 'connector_finish_call', 'connector_issue_confirm_token',
  'connector_consume_confirm_token', 'connector_finish_commit', 'connector_log_writes',
  'connector_log_gap', 'connector_review_calls',
];
const SERVICE_ONLY_040 = [
  'assistant_lock_acquire', 'assistant_lock_release', 'assistant_billing_reserve', 'assistant_billing_finish',
  'assistant_billing_reconcile', 'assistant_billing_settle', 'assistant_cleanup_finished', 'assistant_assert_restore_unfenced',
];
const FARM_TABLES = ['events', 'animals', 'locations', 'batches', 'event_feed_checks', 'milk_pickups'];

for (const marker of [
  'BEGIN;', 'COMMIT;',
  "CHECK (role IN ('owner','admin','team_member','bot'))",
  'CREATE OR REPLACE FUNCTION public.is_bot()',
  'UPDATE public.operations SET schema_version = 60 WHERE schema_version < 60;',
]) assert.ok(migration060.includes(marker), `060 SQL must contain "${marker}"`);
for (const marker of ['BEGIN;', 'COMMIT;', "CHECK (role IN ('owner','admin','team_member'))", 'UPDATE public.operations SET schema_version = 59;']) {
  assert.ok(rollback060.includes(marker), `060 rollback must contain "${marker}"`);
}
const gateBlocks = (sql) => (sql.match(/>>> CONNECTOR GATE/g) || []).length;
assert.equal(gateBlocks(migration060), (migration060.match(/<<< END CONNECTOR GATE <<</g) || []).length, 'gate blocks are balanced in 060');
assert.equal(gateBlocks(rollback060), (rollback060.match(/<<< END CONNECTOR GATE <<</g) || []).length, 'gate blocks are balanced in the rollback');

// ---- synthetic ids and actors -------------------------------------------------------------
const uuid = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OPA = uuid('0', 1), OPB = uuid('0', 2), OPX = uuid('0', 3);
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
  pendA: 'pending.a@example.com', pendB: 'pending.b@example.com', stranger: 'stranger@example.com',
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
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const HASH1 = sha256('payload-1'), HASH2 = sha256('payload-2');
// Seeded farm rows: per farm, one of each FARM_TABLES row plus parents.
const ROW = (farm, n) => uuid(farm === OPA ? '6' : '7', n);

let passed = 0;
const results = [];
function sqlState(err) {
  return err?.code || err?.sqlState || err?.cause?.code || err?.fields?.code || '';
}

// ---- SQL splitter for the statement-level replay -----------------------------------------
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

// ---- base: Supabase-like roles and auth, then 001–059 ----------------------------------------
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
    -- Supabase default privileges for objects the applier creates in public.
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
    for (const p of pending) {
      const err = await asApplier(db, p.stmt);
      if (err) still.push({ ...p, code: sqlState(err), message: err.message });
    }
    pending = still;
  }
  assert.deepEqual(pending.map((p) => `${p.file} ${p.code} ${p.message}`), [], 'every forward reference resolves');
  const unexpected = tolerated.filter((t) => !(t.code === '42710' && /^01[78]_/.test(t.file)));
  assert.deepEqual(unexpected.map((t) => `${t.file} ${t.code} ${t.message}`), [], 'only 017/018 duplicate-policy errors are tolerated');
  return { statementMode, tolerated: tolerated.length };
}

const rows = async (db, sql, params) => (await db.query(sql, params)).rows;
// Privileged read (superuser, bypasses RLS); the caller's role and claims are restored afterwards.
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
async function apply060(db) {
  const err = await asApplier(db, migration060);
  if (err) throw new Error(`060 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}

// Session: role, JWT claims (request.jwt.claims) and the gate header (request.headers).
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
const person = (db, who, extra = {}) => as(db, 'authenticated', { user: U[who], email: EMAIL[who], ...extra });

async function attempt(db, sql, params) {
  try {
    const r = await db.query(sql, params);
    return { ok: true, rows: r.rows, affected: r.affectedRows ?? 0 };
  } catch (err) {
    return { ok: false, code: sqlState(err), message: err.message };
  }
}
function denied(r, label, message) {
  assert.equal(r.ok, false, `${label}: expected an error, got ${JSON.stringify(r.rows)}`);
  assert.equal(r.code, '42501', `${label}: expected 42501, got ${r.code} ${r.message}`);
  if (message) assert.match(r.message, message, label);
}
// A bot inserting a member row for its own login hits the §5.2 pin trigger (BEFORE INSERT, which
// fires before RLS WITH CHECK) and gets 23514 bot-login-not-a-person rather than the policy's 42501.
// Either is a refusal; the caller also checks that nothing was written.
function deniedByPinOrPolicy(r, label) {
  assert.equal(r.ok, false, `${label}: expected an error`);
  if (r.code === '23514') assert.match(r.message, /bot-login-(not-a-person|one-farm)/, label);
  else assert.equal(r.code, '42501', `${label}: ${r.code} ${r.message}`);
}
function deniedOrNone(r, label) {
  if (r.ok) assert.equal(r.affected, 0, `${label}: expected 0 rows or 42501`);
  else assert.equal(r.code, '42501', `${label}: ${r.code} ${r.message}`);
}
function insertSql(table, vals) {
  const cols = Object.keys(vals);
  return [`INSERT INTO public.${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(vals)];
}
const ins = (db, table, vals) => attempt(db, ...insertSql(table, vals));

// ---- fixture ------------------------------------------------------------------------------
async function seedFarm(db, op, name) {
  // Stamped 60, as 060's final UPDATE leaves every existing operation.
  await db.query('INSERT INTO public.operations (id, name, schema_version) VALUES ($1, $2, 60)', [op, name]);
  await db.query('INSERT INTO public.farms (id, operation_id, name) VALUES ($1, $2, $3)', [ROW(op, 1), op, `${name} home`]);
  await db.query("INSERT INTO public.locations (id, operation_id, farm_id, name, type) VALUES ($1, $2, $3, 'North', 'land')", [ROW(op, 2), op, ROW(op, 1)]);
  // 061: one farm_settings row per seeded farm, written before 061 so the no-backfill default is checked.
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

// §3.4 shape, as the service-role provisioning function does it: connection first, then the member row.
async function provisionBot(db, { conn, op, botUser, memberId, client, label, kind = 'farm_assistant', createdBy, revoked = null }) {
  await db.exec('RESET ROLE; SET ROLE service_role');
  await db.query(`INSERT INTO public.connector_connections (id, operation_id, kind, bot_user_id, oauth_client_id, client, label, created_by, revoked_at, revoke_reason)
    VALUES ($1, $2, $3, $4, $5, 'grok_bot', $6, $7, $8, $9)`, [conn, op, kind, botUser, client, label, createdBy, revoked?.at ?? null, revoked?.reason ?? null]);
  if (memberId) {
    await db.query(`INSERT INTO public.operation_members (id, operation_id, user_id, display_name, email, role, accepted_at)
      VALUES ($1, $2, $3, $4, $5, 'bot', now())`, [memberId, op, botUser, label, `bot-${conn}@gtho-bot.invalid`]);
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
  // Bot C: connected once to farm A, then disconnected (connection revoked, member row removed).
  await provisionBot(db, { conn: CONN.c, op: OPA, botUser: U.botC, memberId: null, client: CLIENT.c, label: 'Old assistant', createdBy: U.ownerA,
    revoked: { at: new Date(Date.now() - 86400000).toISOString(), reason: 'disconnect' } });
  // Onboarding: one active session on farm A (7-day default, Q-T4), and two ended sessions.
  await provisionBot(db, { conn: CONN.onbA, op: OPA, botUser: U.onbA, memberId: M.onbA, client: CLIENT.onb, label: 'Onboarding', kind: 'onboarding', createdBy: U.ownerA });
  await db.query(`INSERT INTO public.onboarding_sessions (id, operation_id, connection_id, bot_user_id, client, started_by, expires_at)
    VALUES ($1, $2, $3, $4, 'grok_bot', $5, now() + interval '7 days')`, [SESSION.onbA, OPA, CONN.onbA, U.onbA, U.ownerA]);
  for (const [conn, sess, user] of [[CONN.ended1, SESSION.ended1, U.onbEnded1], [CONN.ended2, SESSION.ended2, U.onbEnded2]]) {
    await provisionBot(db, { conn, op: OPA, botUser: user, memberId: null, client: CLIENT.onb, label: `Ended ${sess.slice(-1)}`, kind: 'onboarding', createdBy: U.ownerA,
      revoked: { at: new Date(Date.now() - 120 * 86400000).toISOString(), reason: 'onboarding_ended' } });
    await db.query(`INSERT INTO public.onboarding_sessions (id, operation_id, connection_id, bot_user_id, client, started_by, started_at, expires_at, status, ended_at)
      VALUES ($1, $2, $3, $4, 'grok_bot', $5, now() - interval '130 days', now() - interval '125 days', 'ended', now() - interval '125 days')`, [sess, OPA, conn, user, U.ownerA]);
  }
  // Telemetry rows on both farms (for M13/M15), one gate key (fail closed without it), one reviewer.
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

// ---- catalog snapshot (C6, C7, §12 V-checks) -------------------------------------------------
async function catalog(db) {
  const q = (sql) => priv(db, sql);
  return {
    schemas: await q("SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' ORDER BY 1"),
    tables: await q(`SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity, c.relacl::text AS acl, pg_get_userbyid(c.relowner) AS owner
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public', 'connector_private') AND c.relkind IN ('r', 'v', 'S') ORDER BY 1, 2`),
    columns: await q(`SELECT table_schema, table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema IN ('public', 'connector_private') ORDER BY 1, 2, 3`),
    constraints: await q(`SELECT n.nspname, t.relname, c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname IN ('public', 'connector_private') ORDER BY 1, 2, 3`),
    indexes: await q("SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes WHERE schemaname IN ('public', 'connector_private') ORDER BY 1, 2, 3"),
    policies: await q('SELECT schemaname, tablename, policyname, permissive, roles::text, cmd, qual, with_check FROM pg_policies ORDER BY 1, 2, 3'),
    triggers: await q(`SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid) AS def FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal ORDER BY 1, 2`),
    functions: await q(`SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, md5(pg_get_functiondef(p.oid)) AS md5,
      p.proacl::text AS acl, p.prosecdef, p.proconfig::text AS config FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' ORDER BY 1, 2`),
  };
}
async function fnMd5s(db) {
  const r = await priv(db, `SELECT p.proname, md5(pg_get_functiondef(p.oid)) AS md5 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = ANY($1) ORDER BY 1`, [REPLACED_7]);
  return Object.fromEntries(r.map((x) => [x.proname, x.md5]));
}

// ---- 061 markers ----------------------------------------------------------------------------
for (const marker of [
  'BEGIN;', 'COMMIT;',
  'ADD COLUMN IF NOT EXISTS connector_share_member_names boolean NOT NULL DEFAULT false',
  'DROP INDEX IF EXISTS public.connector_connections_farm_assistant_unique',
  'CREATE OR REPLACE FUNCTION public.connector_begin_call(',
  'UPDATE public.operations SET schema_version = 61 WHERE schema_version < 61;',
]) assert.ok(migration061.includes(marker), `061 SQL must contain "${marker}"`);
assert.equal(gateBlocks(migration061), 0, '061 adds no table and touches no connector gate block');
for (const marker of [
  'BEGIN;', 'COMMIT;', 'DROP COLUMN IF EXISTS connector_share_member_names',
  'UPDATE public.operations SET schema_version = 60;',
  'CREATE UNIQUE INDEX IF NOT EXISTS connector_connections_farm_assistant_unique',
  'more than one active Farm Assistant',
]) {
  assert.ok(rollback061.includes(marker), `061 rollback must contain "${marker}"`);
}
// The rollback restores the exact 060 begin_call body.
{
  const body = (sql) => { const s = sql.indexOf('CREATE OR REPLACE FUNCTION public.connector_begin_call('); return sql.slice(s, sql.indexOf('$$;', s) + 3); };
  assert.equal(body(rollback061), body(migration060), '061 rollback carries the 060 connector_begin_call body verbatim');
}

const { isOfferedTable, ARCHIVE_COLUMNS } = await import('../../src/features/connector/table-rules.js');
const CATALOG_FILE = new URL('../../src/features/connector/table-catalog.js', import.meta.url);

async function apply061(db) {
  const err = await asApplier(db, migration061);
  if (err) throw new Error(`061 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}
async function apply062(db) {
  const err = await asApplier(db, migration062);
  if (err) throw new Error(`062 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}


for (const marker of [
  'BEGIN;', 'COMMIT;',
  'WRITTEN ONLY',
  'ADD COLUMN IF NOT EXISTS payload jsonb',
  "ADD COLUMN IF NOT EXISTS access_level text NOT NULL DEFAULT 'look_only'",
  'ADD COLUMN IF NOT EXISTS member_user_id uuid',
  'CREATE OR REPLACE FUNCTION public.connector_can_save()',
  'CREATE OR REPLACE FUNCTION public.connector_restore_in_progress()',
  'CREATE OR REPLACE FUNCTION public.connector_apply_rows(',
  'SECURITY INVOKER',
  '>>> CONNECTOR LOOK-ONLY >>>',
  '<<< END CONNECTOR LOOK-ONLY <<<',
  'UPDATE public.operations SET schema_version = 64 WHERE schema_version < 64;',
]) assert.ok(migration064.includes(marker), `064 SQL must contain "${marker}"`);
assert.ok(!/CREATE TABLE/i.test(migration064), '064 adds no table');
for (const marker of [
  'BEGIN;', 'COMMIT;',
  'unexpired unconsumed confirm token exists',
  '>>> CONNECTOR LOOK-ONLY >>>',
  '<<< END CONNECTOR LOOK-ONLY <<<',
  'DROP FUNCTION IF EXISTS public.connector_apply_rows',
  'DROP FUNCTION IF EXISTS public.connector_can_save()',
  'WHERE schema_version = 64',
]) assert.ok(rollback064.includes(marker), `064 rollback must contain "${marker}"`);
assert.equal((migration064.match(/>>> CONNECTOR LOOK-ONLY >>>/g) || []).length,
  (migration064.match(/<<< END CONNECTOR LOOK-ONLY <<</g) || []).length, 'look-only blocks are balanced in 064');
assert.equal((rollback064.match(/>>> CONNECTOR LOOK-ONLY >>>/g) || []).length,
  (rollback064.match(/<<< END CONNECTOR LOOK-ONLY <<</g) || []).length, 'look-only blocks are balanced in the rollback');

async function apply063(db) {
  if (!migration063) return;
  const err = await asApplier(db, migration063);
  if (err) throw new Error(`063 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}
async function apply064(db) {
  const err = await asApplier(db, migration064);
  if (err) throw new Error(`064 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}
async function applyHeldAfter061(db) {
  if (migration062) {
    const err = await asApplier(db, migration062);
    if (err) throw new Error(`062 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
  }
  await apply063(db);
}

/** After 064, set every fixture connection's level explicitly (do not rely on the default). */
async function pinFixtureAccessLevels(db) {
  await priv(db, `UPDATE public.connector_connections SET access_level = 'look_only'`);
}

// ---- build: 001–059, 060, seed, 061, 062/063 if present, 064 --------------------------------
const t0 = Date.now();
const base059 = await newDb();
await replayPriorMigrations(base059);
await apply060(base059);
const seeded060 = await base059.clone();
await seed(seeded060);
const after061 = await seeded060.clone();
await apply061(after061);
const pre064 = await after061.clone();
await applyHeldAfter061(pre064);
const catalogPre064 = await catalog(pre064);
const fixtureDb = await pre064.clone();
await apply064(fixtureDb);
await pinFixtureAccessLevels(fixtureDb);
console.log(`INFO fixture built in ${Math.round((Date.now() - t0) / 1000)} s; connector gate ${GATE_BUILT ? 'built' : 'removed'}; 062 ${migration062 ? 'applied' : 'absent'}; 063 ${migration063 ? 'applied' : 'absent'}`);

async function check(name, work, { from = fixtureDb } = {}) {
  const db = await from.clone();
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
const one = async (db, sql, params) => (await rows(db, sql, params))[0];

async function setBot(db, botUser, client) {
  return as(db, 'authenticated', { user: botUser, client, header: GATE_KEY });
}

async function setLevel(db, connId, level) {
  await priv(db, `UPDATE public.connector_connections SET access_level = $2, updated_at = now() WHERE id = $1`, [connId, level]);
}

async function openCall(db, tool = 'insert') {
  const [row] = await rows(db, `SELECT public.connector_begin_call($1, '1', '0.1.0', 'test intent', 'test intent', '{}'::jsonb, NULL) AS r`, [tool]);
  return row.r;
}

// ---- C1 / C1b / C2 / C3 / C4 and T16 SQL ----------------------------------------------------
await check('C1 connector_gate restrictive count is unchanged (93 of 93); 064 adds no table', async (db) => {
  const [t] = await priv(db, "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'");
  assert.equal(t.n, PUBLIC_TABLE_COUNT);
  const [g] = await priv(db, "SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public' AND policyname = 'connector_gate' AND permissive = 'RESTRICTIVE'");
  assert.equal(g.n, GATE_BUILT ? PUBLIC_TABLE_COUNT : 0);
});

await check('C1b every public base table has the three connector_look_only_* restrictive policies', async (db) => {
  const tables = (await priv(db, "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")).map((r) => r.tablename);
  const policies = await priv(db, `SELECT tablename, policyname, permissive, cmd
    FROM pg_policies
    WHERE schemaname = 'public' AND policyname LIKE 'connector_look_only_%'
    ORDER BY tablename, policyname`);
  const byTable = {};
  for (const p of policies) (byTable[p.tablename] ??= []).push(p);
  assert.equal(tables.length, PUBLIC_TABLE_COUNT);
  for (const t of tables) {
    const list = byTable[t] || [];
    const names = list.map((p) => p.policyname).sort();
    assert.deepEqual(names, ['connector_look_only_delete', 'connector_look_only_insert', 'connector_look_only_update'], t);
    assert.ok(list.every((p) => p.permissive === 'RESTRICTIVE'), `${t} policies are RESTRICTIVE`);
    const cmds = Object.fromEntries(list.map((p) => [p.policyname, p.cmd]));
    assert.equal(cmds.connector_look_only_insert, 'INSERT', t);
    assert.equal(cmds.connector_look_only_update, 'UPDATE', t);
    assert.equal(cmds.connector_look_only_delete, 'DELETE', t);
  }
});

await check('C2 allow-list gains restore_in_progress, can_save, replaced RPCs; apply_rows is SECURITY INVOKER', async (db) => {
  const fns = (await catalog(db)).functions;
  const by = Object.fromEntries(fns.map((f) => [`${f.proname}(${f.args})`, f]));
  const can = fns.filter((f) => f.proname === 'connector_can_save');
  const rest = fns.filter((f) => f.proname === 'connector_restore_in_progress');
  const apply = fns.filter((f) => f.proname === 'connector_apply_rows');
  const issue = fns.filter((f) => f.proname === 'connector_issue_confirm_token');
  const consume = fns.filter((f) => f.proname === 'connector_consume_confirm_token');
  assert.equal(can.length, 1);
  assert.equal(can[0].prosecdef, true, 'connector_can_save is SECURITY DEFINER');
  assert.equal(rest.length, 1);
  assert.equal(rest[0].prosecdef, true, 'connector_restore_in_progress is SECURITY DEFINER');
  assert.equal(apply.length, 1);
  assert.equal(apply[0].prosecdef, false, 'connector_apply_rows is SECURITY INVOKER');
  assert.match(apply[0].args, /uuid.*text.*text.*jsonb/);
  assert.equal(issue.length, 1, 'only the 8-argument issue remains');
  assert.match(issue[0].args, /jsonb/);
  assert.equal(consume.length, 1, 'only the 3-argument consume remains');
  // Grants: authenticated yes, anon no, for the new and replaced RPCs.
  for (const sig of [
    'public.connector_can_save()',
    'public.connector_restore_in_progress()',
    'public.connector_apply_rows(uuid, text, text, jsonb)',
    'public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb)',
    'public.connector_consume_confirm_token(uuid, text, text)',
  ]) {
    const [g] = await priv(db, `SELECT has_function_privilege('anon', $1, 'EXECUTE') AS anon,
      has_function_privilege('authenticated', $1, 'EXECUTE') AS auth`, [sig]);
    assert.deepEqual(g, { anon: false, auth: true }, sig);
  }
  // The dropped 060 signatures must not be executable (they should not exist).
  const gone = await priv(db, `SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('connector_issue_confirm_token','connector_consume_confirm_token')`);
  assert.deepEqual(gone.map((r) => `${r.proname}(${r.args})`).sort(), [
    'connector_consume_confirm_token(p_commit_call_id uuid, p_token text, p_idempotency_key text)',
    'connector_issue_confirm_token(p_preview_call_id uuid, p_tool text, p_target_table text, p_payload_hash text, p_read_versions jsonb, p_row_count integer, p_label text, p_payload jsonb)',
  ].sort());
});

await check('C3 applying 064 twice is safe and leaves the catalog unchanged', async (db) => {
  const before = await catalog(db);
  await apply064(db);
  assert.deepEqual(await catalog(db), before);
});

await check('C4 rollback returns the catalog to the pre-064 snapshot; refuses while an unexpired unconsumed token exists', async (db) => {
  // First: rollback is refused while a live token exists.
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const started = await openCall(db, 'insert');
  assert.equal(started.allowed, true);
  assert.equal(started.connection.access_level, 'can_save');
  const payload = { operation_id: OPA, actor_user_id: U.botA, tool: 'insert', table: 'locations', rows: [{ id: uuid('8', 1), before: null, after: { id: uuid('8', 1) } }], read_versions: {} };
  const hash = sha256(JSON.stringify(payload));
  const issued = await one(db, `SELECT public.connector_issue_confirm_token($1::uuid, 'insert', 'locations', $2, '{}'::jsonb, 1, 'preview', $3::jsonb) AS r`,
    [started.call_id, hash, JSON.stringify(payload)]);
  assert.ok(issued.r.token);
  const [live] = await priv(db, `SELECT count(*)::int AS n FROM public.connector_confirm_tokens WHERE consumed_at IS NULL AND expires_at > now()`);
  assert.equal(live.n, 1);
  const refused = await asApplier(db, rollback064);
  assert.ok(refused, 'rollback must refuse');
  assert.match(refused.message, /unexpired unconsumed confirm token exists/);
  // Expire the token as the privileged fixture, then rollback succeeds.
  await priv(db, `UPDATE public.connector_confirm_tokens
    SET created_at = now() - interval '11 minutes', expires_at = now() - interval '10 minutes'
    WHERE consumed_at IS NULL`);
  const err = await asApplier(db, rollback064);
  if (err) throw err;
  const after = await catalog(db);
  for (const key of Object.keys(catalogPre064)) {
    assert.deepEqual(after[key], catalogPre064[key], `catalog.${key} matches pre-064`);
  }
  const [stamp] = await priv(db, 'SELECT max(schema_version)::int AS n FROM public.operations');
  assert.equal(stamp.n, migration063 ? 63 : 62);
});

await check('T16 columns, defaults, CHECKs and stamp 64', async (db) => {
  const [payload] = await priv(db, `SELECT data_type, is_nullable FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'connector_confirm_tokens' AND column_name = 'payload'`);
  assert.deepEqual(payload, { data_type: 'jsonb', is_nullable: 'YES' });
  const [level] = await priv(db, `SELECT data_type, is_nullable, column_default FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'connector_connections' AND column_name = 'access_level'`);
  assert.equal(level.data_type, 'text');
  assert.equal(level.is_nullable, 'NO');
  assert.match(level.column_default, /look_only/);
  const [member] = await priv(db, `SELECT data_type, is_nullable FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'connector_connections' AND column_name = 'member_user_id'`);
  assert.deepEqual(member, { data_type: 'uuid', is_nullable: 'YES' });
  const checks = await priv(db, `SELECT c.conname, pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND c.conname IN (
      'connector_connections_access_level_check',
      'connector_connections_revoke_reason_check',
      'connector_audit_events_action_check',
      'connector_confirm_tokens_payload_check')
    ORDER BY c.conname`);
  const byName = Object.fromEntries(checks.map((r) => [r.conname, r.def]));
  assert.match(byName.connector_connections_access_level_check, /look_only/);
  assert.match(byName.connector_connections_access_level_check, /can_save/);
  assert.match(byName.connector_connections_revoke_reason_check, /assignee_left/);
  assert.match(byName.connector_audit_events_action_check, /access_changed/);
  assert.match(byName.connector_audit_events_action_check, /assignee_left/);
  assert.match(byName.connector_confirm_tokens_payload_check, /262144/);
  const [stamp] = await priv(db, 'SELECT min(schema_version)::int AS n FROM public.operations');
  assert.equal(stamp.n, 64);
  // Default fail-safe: a connection inserted without access_level is look_only.
  const id = uuid('4', 90);
  await priv(db, `INSERT INTO public.connector_connections
    (id, operation_id, kind, bot_user_id, oauth_client_id, client, label, created_by)
    VALUES ($1, $2, 'farm_assistant', $3, 'oauth-default', 'other', 'Default Level', $4)`,
    [id, OPA, uuid('1', 90), U.ownerA]);
  const [row] = await priv(db, 'SELECT access_level FROM public.connector_connections WHERE id = $1', [id]);
  assert.equal(row.access_level, 'look_only');
});

await check('issue and apply refuse a look-only caller (42501); begin_call reports access_level; raise then issue works', async (db) => {
  await setBot(db, U.botA, CLIENT.a);
  const look = await openCall(db, 'context');
  assert.equal(look.connection.access_level, 'look_only');
  const started = await openCall(db, 'insert');
  const payload = { operation_id: OPA, tool: 'insert', table: 'locations', rows: [] };
  const hash = sha256(JSON.stringify(payload));
  const issueLook = await attempt(db, `SELECT public.connector_issue_confirm_token($1::uuid, 'insert', 'locations', $2, '{}'::jsonb, 1, 'preview', $3::jsonb)`,
    [started.call_id, hash, JSON.stringify(payload)]);
  denied(issueLook, 'look-only issue', /look-only/);
  const applyLook = await attempt(db, `SELECT public.connector_apply_rows($1::uuid, 'insert', 'locations', '[]'::jsonb)`, [started.call_id]);
  denied(applyLook, 'look-only apply', /look-only/);
  await setLevel(db, CONN.a, 'can_save');
  const raised = await openCall(db, 'insert');
  assert.equal(raised.connection.access_level, 'can_save');
  const issued = await one(db, `SELECT public.connector_issue_confirm_token($1::uuid, 'insert', 'locations', $2, '{}'::jsonb, 1, 'preview', $3::jsonb) AS r`,
    [raised.call_id, hash, JSON.stringify(payload)]);
  assert.ok(issued.r.token);
  assert.equal(issued.r.token_hint.length, 8);
});

await check('consume on ok returns the stored payload and stamps preview_call_id on the commit call', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const preview = await openCall(db, 'insert');
  const payload = { operation_id: OPA, actor_user_id: U.botA, tool: 'insert', table: 'locations', rows: [{ id: uuid('8', 2), before: null, after: { name: 'x' } }], read_versions: {} };
  const hash = sha256(JSON.stringify(payload));
  const issued = await one(db, `SELECT public.connector_issue_confirm_token($1::uuid, 'insert', 'locations', $2, '{"v":1}'::jsonb, 1, 'preview', $3::jsonb) AS r`,
    [preview.call_id, hash, JSON.stringify(payload)]);
  const commit = await openCall(db, 'commit');
  const consumed = await one(db, `SELECT public.connector_consume_confirm_token($1::uuid, $2, 'idem-key-64') AS r`,
    [commit.call_id, issued.r.token]);
  assert.equal(consumed.r.status, 'ok');
  assert.equal(consumed.r.tool, 'insert');
  assert.equal(consumed.r.target_table, 'locations');
  assert.equal(consumed.r.payload_hash, hash);
  assert.deepEqual(consumed.r.payload, payload);
  const [link] = await priv(db, 'SELECT preview_call_id FROM public.connector_calls WHERE id = $1', [commit.call_id]);
  assert.equal(link.preview_call_id, preview.call_id);
});

// ---- isolation helpers (T1–T10, T12, T13, T17–T22) ----------------------------------------
const FARM_A = ROW(OPA, 1);
const LOC_NORTH = ROW(OPA, 2);
function locAfter(id, name = 'South paddock') {
  return { id, operation_id: OPA, farm_id: FARM_A, name, type: 'land' };
}
async function issuePreview(db, { tool = 'insert', table = 'locations', rows, label = 'preview' }) {
  const preview = await openCall(db, tool === 'commit' ? 'insert' : tool);
  const payload = { operation_id: OPA, actor_user_id: U.botA, tool, table, rows, read_versions: {} };
  const hash = sha256(JSON.stringify(payload));
  const issued = await one(db, `SELECT public.connector_issue_confirm_token($1::uuid, $2, $3, $4, '{}'::jsonb, $5, $6, $7::jsonb) AS r`,
    [preview.call_id, tool, table, hash, rows.length, label, JSON.stringify(payload)]);
  await attempt(db, `SELECT public.connector_finish_call($1, 'ok', '{}'::jsonb, $2, NULL, NULL, 1)`, [preview.call_id, rows.length]);
  return { preview, issued, payload, hash };
}
async function consumeApply(db, { token, idem, tool, table, rows }) {
  const commit = await openCall(db, 'commit');
  const consumed = await one(db, `SELECT public.connector_consume_confirm_token($1::uuid, $2, $3) AS r`, [commit.call_id, token, idem]);
  let applied = null;
  let applyErr = null;
  if (consumed.r.status === 'ok') {
    const r = await attempt(db, `SELECT public.connector_apply_rows($1::uuid, $2, $3, $4::jsonb) AS r`,
      [commit.call_id, tool, table, JSON.stringify(rows)]);
    if (r.ok) applied = r.rows[0].r;
    else applyErr = r;
  }
  if (consumed.r.status === 'ok' && consumed.r.token_id) {
    await attempt(db, `SELECT public.connector_finish_commit($1::uuid, $2, '{}'::jsonb)`,
      [consumed.r.token_id, applyErr ? 'failed' : 'committed']);
  }
  await attempt(db, `SELECT public.connector_finish_call($1, $2, '{}'::jsonb, $3, $4, $5, 1)`,
    [commit.call_id, applyErr || consumed.r.status !== 'ok' ? 'error' : 'ok', applied?.row_count ?? 0,
      applyErr ? 'conflict' : (consumed.r.status !== 'ok' ? consumed.r.status : null),
      applyErr ? String(applyErr.message).slice(0, 200) : null]);
  return { commit, consumed: consumed.r, applied, applyErr };
}

await check('T1 preview writes nothing; commit then inserts the stored row', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const before = await privCount(db, 'SELECT count(*)::int AS n FROM public.locations WHERE operation_id = $1', [OPA]);
  const id = uuid('8', 11);
  const { issued, payload } = await issuePreview(db, { rows: [{ id, before: null, after: locAfter(id) }] });
  assert.ok(issued.r.token);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.locations WHERE operation_id = $1', [OPA]), before);
  const done = await consumeApply(db, { token: issued.r.token, idem: 'idem-t1-a', tool: 'insert', table: 'locations', rows: payload.rows });
  assert.equal(done.consumed.status, 'ok');
  assert.equal(done.applied.row_count, 1);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.locations WHERE operation_id = $1', [OPA]), before + 1);
  const [row] = await priv(db, 'SELECT name, farm_id FROM public.locations WHERE id = $1', [id]);
  assert.equal(row.name, 'South paddock');
  assert.equal(row.farm_id, FARM_A);
});

await check('T2 token binding: expired, used, replay, other connection, payload alter', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const mk = async (n, name) => {
    const id = uuid('8', 20 + n);
    return issuePreview(db, { rows: [{ id, before: null, after: locAfter(id, name) }], label: name });
  };
  const expired = await mk(1, 'Expired');
  await priv(db, `UPDATE public.connector_confirm_tokens SET created_at = now() - interval '11 minutes', expires_at = now() - interval '10 minutes' WHERE id = $1`, [expired.issued.r.token_id]);
  assert.equal((await consumeApply(db, { token: expired.issued.r.token, idem: 'idem-t2-exp', tool: 'insert', table: 'locations', rows: expired.payload.rows })).consumed.status, 'expired');

  const first = await mk(2, 'Once');
  assert.equal((await consumeApply(db, { token: first.issued.r.token, idem: 'idem-t2-ok', tool: 'insert', table: 'locations', rows: first.payload.rows })).consumed.status, 'ok');
  assert.equal((await consumeApply(db, { token: first.issued.r.token, idem: 'idem-t2-other', tool: 'insert', table: 'locations', rows: first.payload.rows })).consumed.status, 'used');
  assert.equal((await consumeApply(db, { token: first.issued.r.token, idem: 'idem-t2-ok', tool: 'insert', table: 'locations', rows: first.payload.rows })).consumed.status, 'replay');

  const other = await mk(3, 'Other farm token');
  await setBot(db, U.botB, CLIENT.b);
  assert.equal((await consumeApply(db, { token: other.issued.r.token, idem: 'idem-t2-cross', tool: 'insert', table: 'locations', rows: other.payload.rows })).consumed.status, 'not_found');

  await setBot(db, U.botA, CLIENT.a);
  const mismatch = await mk(4, 'Mismatch');
  await priv(db, `UPDATE public.connector_confirm_tokens SET payload = payload || '{"tampered":true}'::jsonb WHERE id = $1`, [mismatch.issued.r.token_id]);
  const consumed = await consumeApply(db, { token: mismatch.issued.r.token, idem: 'idem-t2-mis', tool: 'insert', table: 'locations', rows: mismatch.payload.rows });
  assert.equal(consumed.consumed.status, 'ok');
  assert.equal(consumed.consumed.payload.tampered, true);
  assert.notEqual(sha256(JSON.stringify(consumed.consumed.payload)), mismatch.hash);
});

await check('T3 stale write (updated_at and no updated_at) conflicts and writes nothing', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const [before] = await priv(db, 'SELECT to_jsonb(t) AS row FROM public.locations t WHERE id = $1', [LOC_NORTH]);
  const preview = await issuePreview(db, {
    tool: 'update', table: 'locations',
    rows: [{ id: LOC_NORTH, before: before.row, after: { ...before.row, name: 'Renamed North' } }],
  });
  await priv(db, `UPDATE public.locations SET name = 'Changed under us', updated_at = now() WHERE id = $1`, [LOC_NORTH]);
  const failed = await consumeApply(db, { token: preview.issued.r.token, idem: 'idem-t3-loc', tool: 'update', table: 'locations', rows: preview.payload.rows });
  assert.ok(failed.applyErr);
  assert.match(failed.applyErr.message, /connector-conflict/);
  const [loc] = await priv(db, 'SELECT name FROM public.locations WHERE id = $1', [LOC_NORTH]);
  const [tok] = await priv(db, 'SELECT commit_status FROM public.connector_confirm_tokens WHERE id = $1', [preview.issued.r.token_id]);
  assert.equal(loc.name, 'Changed under us');
  assert.equal(tok.commit_status, 'failed');

  const itemId = uuid('8', 31);
  await priv(db, `INSERT INTO public.event_feed_check_items (id, operation_id, feed_check_id, location_id, batch_id, remaining_quantity) VALUES ($1, $2, $3, $4, $5, 5)`,
    [itemId, OPA, ROW(OPA, 6), LOC_NORTH, ROW(OPA, 4)]);
  const [item] = await priv(db, 'SELECT to_jsonb(t) AS row FROM public.event_feed_check_items t WHERE id = $1', [itemId]);
  const itemPreview = await issuePreview(db, {
    tool: 'update', table: 'event_feed_check_items',
    rows: [{ id: itemId, before: item.row, after: { ...item.row, remaining_quantity: 1 } }],
  });
  await priv(db, 'UPDATE public.event_feed_check_items SET remaining_quantity = 9 WHERE id = $1', [itemId]);
  const itemFail = await consumeApply(db, { token: itemPreview.issued.r.token, idem: 'idem-t3-item', tool: 'update', table: 'event_feed_check_items', rows: itemPreview.payload.rows });
  assert.ok(itemFail.applyErr);
  assert.match(itemFail.applyErr.message, /connector-conflict/);
  const [itemNow] = await priv(db, 'SELECT remaining_quantity FROM public.event_feed_check_items WHERE id = $1', [itemId]);
  assert.equal(Number(itemNow.remaining_quantity), 9);

  // jsonb per-key compare: a later key under geojson must conflict. `@>` would
  // miss this because the locked value still contains the preview subset.
  await priv(db, `UPDATE public.locations SET geojson = '{"type":"Point"}'::jsonb, name = 'Geo North' WHERE id = $1`, [LOC_NORTH]);
  const [geoBefore] = await priv(db, 'SELECT to_jsonb(t) AS row FROM public.locations t WHERE id = $1', [LOC_NORTH]);
  const geoPreview = await issuePreview(db, {
    tool: 'update', table: 'locations',
    rows: [{ id: LOC_NORTH, before: geoBefore.row, after: { ...geoBefore.row, name: 'Geo Renamed' } }],
  });
  await priv(db, `UPDATE public.locations SET geojson = '{"type":"Point","coordinates":[0,0]}'::jsonb WHERE id = $1`, [LOC_NORTH]);
  const geoFail = await consumeApply(db, { token: geoPreview.issued.r.token, idem: 'idem-t3-geo', tool: 'update', table: 'locations', rows: geoPreview.payload.rows });
  assert.ok(geoFail.applyErr);
  assert.match(geoFail.applyErr.message, /connector-conflict/);
  const [geoNow] = await priv(db, 'SELECT name, geojson FROM public.locations WHERE id = $1', [LOC_NORTH]);
  assert.equal(geoNow.name, 'Geo North');
  assert.deepEqual(geoNow.geojson, { type: 'Point', coordinates: [0, 0] });
});

await check('T4 a 200-row batch that fails on the last row writes nothing and logs no writes', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const before = await privCount(db, 'SELECT count(*)::int AS n FROM public.locations WHERE operation_id = $1', [OPA]);
  const writesBefore = await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_writes');
  const batch = [];
  for (let i = 0; i < 199; i++) {
    const id = uuid('9', i + 1);
    batch.push({ id, before: null, after: locAfter(id, `Batch ${i}`) });
  }
  const badId = uuid('9', 200);
  batch.push({ id: badId, before: null, after: { ...locAfter(badId, 'Bad'), operation_id: OPB } });
  const preview = await issuePreview(db, { rows: batch, label: 'batch-200' });
  const failed = await consumeApply(db, { token: preview.issued.r.token, idem: 'idem-t4-batch', tool: 'insert', table: 'locations', rows: preview.payload.rows });
  assert.ok(failed.applyErr, 'last row must fail');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.locations WHERE operation_id = $1', [OPA]), before);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_writes'), writesBefore);
});

await check('T5 events and paddock windows accept preview-commit inserts', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const eventId = uuid('8', 40);
  const ev = await issuePreview(db, {
    table: 'events',
    rows: [{ id: eventId, before: null, after: { id: eventId, operation_id: OPA, farm_id: FARM_A } }],
  });
  assert.equal((await consumeApply(db, { token: ev.issued.r.token, idem: 'idem-t5-ev', tool: 'insert', table: 'events', rows: ev.payload.rows })).applied.row_count, 1);
  const pwId = uuid('8', 41);
  const pw = await issuePreview(db, {
    table: 'event_paddock_windows',
    rows: [{ id: pwId, before: null, after: { id: pwId, operation_id: OPA, event_id: eventId, location_id: LOC_NORTH, date_opened: '2026-12-01' } }],
  });
  const pwDone = await consumeApply(db, { token: pw.issued.r.token, idem: 'idem-t5-pw', tool: 'insert', table: 'event_paddock_windows', rows: pw.payload.rows });
  assert.equal(pwDone.applied.row_count, 1);
});

await check('T6 apply_rows has no delete op; archive of locations is reversible by update', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const commit = await openCall(db, 'commit');
  const del = await attempt(db, `SELECT public.connector_apply_rows($1::uuid, 'delete', 'locations', '[]'::jsonb)`, [commit.call_id]);
  assert.equal(del.ok, false);
  assert.match(del.message, /op must be insert, update or archive/);
  const [before] = await priv(db, 'SELECT to_jsonb(t) AS row FROM public.locations t WHERE id = $1', [LOC_NORTH]);
  const archived = { ...before.row, archived: true };
  const preview = await issuePreview(db, { tool: 'archive', table: 'locations', rows: [{ id: LOC_NORTH, before: before.row, after: archived }] });
  const done = await consumeApply(db, { token: preview.issued.r.token, idem: 'idem-t6-arch', tool: 'archive', table: 'locations', rows: preview.payload.rows });
  assert.equal(done.applied.row_count, 1);
  const [row] = await priv(db, 'SELECT archived FROM public.locations WHERE id = $1', [LOC_NORTH]);
  assert.equal(row.archived, true);
  const [cur] = await priv(db, 'SELECT to_jsonb(t) AS row FROM public.locations t WHERE id = $1', [LOC_NORTH]);
  const rev = await issuePreview(db, { tool: 'update', table: 'locations', rows: [{ id: LOC_NORTH, before: cur.row, after: { ...cur.row, archived: false } }] });
  assert.equal((await consumeApply(db, { token: rev.issued.r.token, idem: 'idem-t6-rev', tool: 'update', table: 'locations', rows: rev.payload.rows })).applied.row_count, 1);
  const [back] = await priv(db, 'SELECT archived FROM public.locations WHERE id = $1', [LOC_NORTH]);
  assert.equal(back.archived, false);
});

await check('T9 restore fence is reported by the helper and again from apply_rows', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  await priv(db, 'INSERT INTO public.assistant_restore_fences (operation_id) VALUES ($1)', [OPA]);
  const flag = await one(db, 'SELECT public.connector_restore_in_progress() AS r');
  assert.equal(flag.r, true);
  const id = uuid('8', 51);
  const preview = await issuePreview(db, { rows: [{ id, before: null, after: locAfter(id, 'Fenced') }] });
  const failed = await consumeApply(db, { token: preview.issued.r.token, idem: 'idem-t9-fence', tool: 'insert', table: 'locations', rows: preview.payload.rows });
  assert.ok(failed.applyErr);
  assert.match(failed.applyErr.message, /restore-in-progress/);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.locations WHERE id = $1', [id]), 0);
});

await check('T10 capture links, workflow_key, and retention sweep (called directly)', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const eventId = uuid('8', 60);
  await priv(db, 'INSERT INTO public.events (id, operation_id, farm_id) VALUES ($1, $2, $3)', [eventId, OPA, FARM_A]);
  const pwId = uuid('8', 61);
  const pw = await issuePreview(db, {
    table: 'event_paddock_windows',
    rows: [{ id: pwId, before: null, after: { id: pwId, operation_id: OPA, event_id: eventId, location_id: LOC_NORTH, date_opened: '2026-12-02' } }],
  });
  const done = await consumeApply(db, { token: pw.issued.r.token, idem: 'idem-t10-partial', tool: 'insert', table: 'event_paddock_windows', rows: pw.payload.rows });
  assert.equal(done.applied.row_count, 1);
  const [link] = await priv(db, 'SELECT preview_call_id, workflow_key FROM public.connector_calls WHERE id = $1', [done.commit.call_id]);
  assert.equal(link.preview_call_id, pw.preview.call_id);
  assert.equal(link.workflow_key, 'move_close');
  const writes = await priv(db, 'SELECT entity, op FROM public.connector_writes WHERE call_id = $1', [done.commit.call_id]);
  assert.ok(writes.some((w) => w.entity === 'event_paddock_windows' && w.op === 'create'));
  await priv(db, `UPDATE public.connector_calls SET created_at = now() - interval '11 minutes', finished_at = now() - interval '11 minutes' WHERE id = $1`, [done.commit.call_id]);
  await priv(db, `UPDATE public.connector_writes SET created_at = now() - interval '11 minutes' WHERE call_id = $1`, [done.commit.call_id]);
  await db.exec('RESET ROLE');
  const sweep = await one(db, 'SELECT public.connector_retention_sweep(now()) AS r');
  assert.ok(sweep.r.partial_sequences_flagged >= 1);
  const [flagged] = await priv(db, 'SELECT partial_sequence FROM public.connector_calls WHERE id = $1', [done.commit.call_id]);
  assert.equal(flagged.partial_sequence, true);

  // A complete move_close (create + update within 10 minutes) is not flagged.
  const pw2 = uuid('8', 62);
  const create = await issuePreview(db, {
    table: 'event_paddock_windows',
    rows: [{ id: pw2, before: null, after: { id: pw2, operation_id: OPA, event_id: eventId, location_id: LOC_NORTH, date_opened: '2026-12-03' } }],
  });
  const created = await consumeApply(db, { token: create.issued.r.token, idem: 'idem-t10-c', tool: 'insert', table: 'event_paddock_windows', rows: create.payload.rows });
  const [cur] = await priv(db, 'SELECT to_jsonb(t) AS row FROM public.event_paddock_windows t WHERE id = $1', [pw2]);
  await setBot(db, U.botA, CLIENT.a);
  const upd = await issuePreview(db, {
    tool: 'update', table: 'event_paddock_windows',
    rows: [{ id: pw2, before: cur.row, after: { ...cur.row, date_closed: '2026-12-04' } }],
  });
  const updated = await consumeApply(db, { token: upd.issued.r.token, idem: 'idem-t10-u', tool: 'update', table: 'event_paddock_windows', rows: upd.payload.rows });
  await priv(db, `UPDATE public.connector_calls SET created_at = now() - interval '11 minutes', finished_at = now() - interval '11 minutes', workflow_key = 'move_close' WHERE id = ANY($1)`,
    [[created.commit.call_id, updated.commit.call_id]]);
  // Give the later update the same 10-minute window by dating it 1 minute after the create.
  await priv(db, `UPDATE public.connector_calls SET created_at = now() - interval '10 minutes' WHERE id = $1`, [updated.commit.call_id]);
  await db.exec('RESET ROLE');
  await one(db, 'SELECT public.connector_retention_sweep(now()) AS r');
  const flags = await priv(db, 'SELECT id, partial_sequence FROM public.connector_calls WHERE id = ANY($1)', [[created.commit.call_id, updated.commit.call_id]]);
  // The create call may still be flagged if update is a *later call* — completion is "this call or a later call of the same connection within 10 minutes".
  // So the create should NOT be flagged when the update write exists in the window.
  const byId = Object.fromEntries(flags.map((r) => [r.id, r.partial_sequence]));
  assert.equal(byId[created.commit.call_id], false);
});

await check('T12 bot cannot set connector_share_member_names (apply or direct)', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const settingsId = ROW(OPA, 20);
  const [before] = await priv(db, 'SELECT to_jsonb(t) AS row, connector_share_member_names AS flag FROM public.farm_settings t WHERE id = $1', [settingsId]);
  const preview = await issuePreview(db, {
    tool: 'update', table: 'farm_settings',
    rows: [{ id: settingsId, before: before.row, after: { ...before.row, connector_share_member_names: true } }],
  });
  const failed = await consumeApply(db, { token: preview.issued.r.token, idem: 'idem-t12', tool: 'update', table: 'farm_settings', rows: preview.payload.rows });
  assert.ok(failed.applyErr);
  assert.match(failed.applyErr.message, /42501|share.member|connector_share|not allowed|look-only|refuse/i);
  const direct = await attempt(db, 'UPDATE public.farm_settings SET connector_share_member_names = true WHERE id = $1', [settingsId]);
  denied(direct, 'direct PATCH of Q-T3 column');
  const [after] = await priv(db, 'SELECT connector_share_member_names AS flag FROM public.farm_settings WHERE id = $1', [settingsId]);
  assert.equal(after.flag, before.flag);
});

await check('T13 two-assistant isolation on one farm; a second farm is unseen', async (db) => {
  const botA2 = uuid('1', 21);
  const connA2 = uuid('4', 21);
  const memA2 = uuid('2', 21);
  await db.exec('RESET ROLE');
  await db.query('INSERT INTO auth.users (id) VALUES ($1)', [botA2]);
  await provisionBot(db, { conn: connA2, op: OPA, botUser: botA2, memberId: memA2, client: 'oauth-client-a2', label: 'Farm A second', createdBy: U.ownerA });
  await setLevel(db, CONN.a, 'can_save');
  await setLevel(db, connA2, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const id = uuid('8', 70);
  const preview = await issuePreview(db, { rows: [{ id, before: null, after: locAfter(id, 'Shared paddock') }] });
  assert.equal((await consumeApply(db, { token: preview.issued.r.token, idem: 'idem-t13', tool: 'insert', table: 'locations', rows: preview.payload.rows })).applied.row_count, 1);
  await as(db, 'authenticated', { user: botA2, client: 'oauth-client-a2', header: GATE_KEY });
  const seen = await attempt(db, 'SELECT name FROM public.locations WHERE id = $1', [id]);
  assert.equal(seen.ok, true);
  assert.equal(seen.rows[0].name, 'Shared paddock');
  const otherFarm = await attempt(db, 'SELECT count(*)::int AS n FROM public.locations WHERE operation_id = $1', [OPB]);
  assert.equal(otherFarm.ok ? otherFarm.rows[0].n : 0, 0);
  const ctx = await openCall(db, 'context');
  assert.equal(ctx.farm.operation_id, OPA);
  const stolen = await consumeApply(db, { token: preview.issued.r.token, idem: 'idem-t13-steal', tool: 'insert', table: 'locations', rows: preview.payload.rows });
  assert.equal(stolen.consumed.status, 'not_found');
});

await check('T17 064 does not register cron, a delete op, or a go-live setting', async () => {
  assert.equal(migration064.includes('cron.schedule'), false);
  assert.equal(migration064.includes('pg_cron'), false);
  assert.equal(/CREATE.*FUNCTION public\.connector_delete/i.test(migration064), false);
  assert.equal(migration064.includes('GTHO_CONNECTOR_ENABLED'), false);
}, { from: fixtureDb });

await check('T18 fixture connections are explicitly look_only until raised; default is look_only', async (db) => {
  const [a] = await priv(db, 'SELECT access_level FROM public.connector_connections WHERE id = $1', [CONN.a]);
  // pinFixtureAccessLevels set look_only on the fixture; this clone starts that way
  assert.equal(a.access_level, 'look_only');
  await setBot(db, U.botA, CLIENT.a);
  const look = await openCall(db, 'context');
  assert.equal(look.connection.access_level, 'look_only');
  await setLevel(db, CONN.a, 'can_save');
  const raised = await openCall(db, 'context');
  assert.equal(raised.connection.access_level, 'can_save');
});

await check('T19 look-only: issue and apply refused; direct writes refused on ten tables; report_gap works', async (db) => {
  await setLevel(db, CONN.a, 'look_only');
  await setBot(db, U.botA, CLIENT.a);
  const started = await openCall(db, 'insert');
  const payload = { operation_id: OPA, tool: 'insert', table: 'locations', rows: [] };
  const hash = sha256(JSON.stringify(payload));
  denied(await attempt(db, `SELECT public.connector_issue_confirm_token($1::uuid, 'insert', 'locations', $2, '{}'::jsonb, 1, 'preview', $3::jsonb)`,
    [started.call_id, hash, JSON.stringify(payload)]), 'T19 issue', /look-only/);
  denied(await attempt(db, `SELECT public.connector_apply_rows($1::uuid, 'insert', 'locations', '[]'::jsonb)`, [started.call_id]), 'T19 apply', /look-only/);
  const tables = ['locations', 'events', 'animals', 'farm_settings', 'batches', 'event_feed_checks', 'feed_types', 'milk_pickups', 'operations', 'farms'];
  for (const table of tables) {
    const ins = await attempt(db, `INSERT INTO public.${table} DEFAULT VALUES`);
    assert.equal(ins.ok, false, `${table} insert should fail`);
    const upd = await attempt(db, `UPDATE public.${table} SET id = id`);
    if (upd.ok) assert.equal(upd.affected, 0, `${table} update should be empty or 42501`);
    else assert.equal(upd.code, '42501', `${table} update ${upd.code} ${upd.message}`);
    const del = await attempt(db, `DELETE FROM public.${table}`);
    if (del.ok) assert.equal(del.affected, 0, `${table} delete should be empty or 42501`);
    else assert.equal(del.code, '42501', `${table} delete ${del.code} ${del.message}`);
  }
  const gapCall = await openCall(db, 'report_gap');
  const gap = await one(db, `SELECT public.connector_log_gap($1, 'asked', 'asked', 'no tool') AS id`, [gapCall.call_id]);
  assert.ok(gap.id);
});

await check('T20 lowering voids a token until the level is raised again', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const id = uuid('8', 80);
  const preview = await issuePreview(db, { rows: [{ id, before: null, after: locAfter(id, 'Held token') }] });
  await setLevel(db, CONN.a, 'look_only');
  const commit = await openCall(db, 'commit');
  // Tool layer refuses before consume; apply also refuses if called.
  const apply = await attempt(db, `SELECT public.connector_apply_rows($1::uuid, 'insert', 'locations', $2::jsonb)`,
    [commit.call_id, JSON.stringify(preview.payload.rows)]);
  denied(apply, 'T20 apply after lower', /look-only/);
  const [tok] = await priv(db, 'SELECT consumed_at FROM public.connector_confirm_tokens WHERE id = $1', [preview.issued.r.token_id]);
  assert.equal(tok.consumed_at, null);
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const done = await consumeApply(db, { token: preview.issued.r.token, idem: 'idem-t20', tool: 'insert', table: 'locations', rows: preview.payload.rows });
  assert.equal(done.consumed.status, 'ok');
  assert.equal(done.applied.row_count, 1);
});

await check('T21 mixed levels: look-only A1 cannot write; can-save A2 can; A1 reads A2\'s row', async (db) => {
  const botA2 = uuid('1', 22);
  const connA2 = uuid('4', 22);
  const memA2 = uuid('2', 22);
  await db.exec('RESET ROLE');
  await db.query('INSERT INTO auth.users (id) VALUES ($1)', [botA2]);
  await provisionBot(db, { conn: connA2, op: OPA, botUser: botA2, memberId: memA2, client: 'oauth-client-a2', label: 'A2 can-save', createdBy: U.ownerA });
  await setLevel(db, CONN.a, 'look_only');
  await setLevel(db, connA2, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const started = await openCall(db, 'insert');
  const payload = { operation_id: OPA, tool: 'insert', table: 'locations', rows: [] };
  denied(await attempt(db, `SELECT public.connector_issue_confirm_token($1::uuid, 'insert', 'locations', $2, '{}'::jsonb, 1, 'preview', $3::jsonb)`,
    [started.call_id, sha256(JSON.stringify(payload)), JSON.stringify(payload)]), 'T21 A1 issue', /look-only/);
  await as(db, 'authenticated', { user: botA2, client: 'oauth-client-a2', header: GATE_KEY });
  const id = uuid('8', 81);
  // issuePreview hard-codes U.botA in the payload actor; build this one as A2.
  const preview = await openCall(db, 'insert');
  const rows = [{ id, before: null, after: locAfter(id, 'Written by A2') }];
  const a2payload = { operation_id: OPA, actor_user_id: botA2, tool: 'insert', table: 'locations', rows, read_versions: {} };
  const issued = await one(db, `SELECT public.connector_issue_confirm_token($1::uuid, 'insert', 'locations', $2, '{}'::jsonb, 1, 'a2', $3::jsonb) AS r`,
    [preview.call_id, sha256(JSON.stringify(a2payload)), JSON.stringify(a2payload)]);
  const commit = await openCall(db, 'commit');
  const consumed = await one(db, `SELECT public.connector_consume_confirm_token($1::uuid, $2, 'idem-t21') AS r`, [commit.call_id, issued.r.token]);
  assert.equal(consumed.r.status, 'ok');
  const applied = await one(db, `SELECT public.connector_apply_rows($1::uuid, 'insert', 'locations', $2::jsonb) AS r`, [commit.call_id, JSON.stringify(rows)]);
  assert.equal(applied.r.row_count, 1);
  await setBot(db, U.botA, CLIENT.a);
  const seen = await attempt(db, 'SELECT name FROM public.locations WHERE id = $1', [id]);
  assert.equal(seen.rows[0].name, 'Written by A2');
});

await check('T22 member leave revokes only the linked connection (assignee_left)', async (db) => {
  await priv(db, `UPDATE public.connector_connections SET member_user_id = $2 WHERE id = $1`, [CONN.a, U.teamA]);
  await setLevel(db, CONN.b, 'look_only');
  const [beforeB] = await priv(db, 'SELECT revoked_at FROM public.connector_connections WHERE id = $1', [CONN.b]);
  await db.exec('RESET ROLE');
  await person(db, 'ownerA');
  // Leaving: delete the accepted member row (the 064 follow trigger writes assignee_left).
  await db.query('DELETE FROM public.operation_members WHERE operation_id = $1 AND user_id = $2 AND role = $3', [OPA, U.teamA, 'team_member']);
  const [a] = await priv(db, 'SELECT revoked_at, revoke_reason FROM public.connector_connections WHERE id = $1', [CONN.a]);
  assert.ok(a.revoked_at);
  assert.equal(a.revoke_reason, 'assignee_left');
  const [b] = await priv(db, 'SELECT revoked_at FROM public.connector_connections WHERE id = $1', [CONN.b]);
  assert.equal(b.revoked_at, beforeB.revoked_at);
  const audit = await priv(db, `SELECT count(*)::int AS n FROM public.connector_audit_events WHERE connection_id = $1 AND action = 'assignee_left'`, [CONN.a]);
  assert.ok(audit[0].n >= 1);
});

// ---- report ------------------------------------------------------------------------------------
console.log(`OK ${passed} checks (${results.filter((r) => /^C/.test(r)).length} catalog, ${results.filter((r) => /^T/.test(r)).length} T-id); connector gate ${GATE_BUILT ? 'built' : 'removed'}`);
for (const db of [fixtureDb, pre064, after061, seeded060, base059]) await db.close();
process.exit(0);
