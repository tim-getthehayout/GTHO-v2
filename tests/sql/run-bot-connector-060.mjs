// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15 (pgcrypto from its contrib).
// Covers migration 060 (#437 PR A, P1b #552): bot role, is_bot(), one-farm pin, connector gate,
// bot guards, the 11 connector/onboarding tables, capture/token RPCs, reviewer read, retention
// sweep. Brief: session_briefs/BOT_CONNECTOR_060_2026-12-03.md §11 (M1–M27, C1–C7) and the §12.5
// smoke S1–S8. Rollback SQL is tests/sql/060-bot-connector-rollback.sql (§12.6).
//
// Fixture (§11.1): migrations 001–059 as on main, then 060, applied as a NOSUPERUSER role that owns
// the public tables. Several early files were rewritten after they were applied (001/012 now hold
// policy names that 017/018 create again, and 001 creates policies before operation_members exists),
// so a file that fails as a whole is replayed statement by statement: forward references are retried
// after later statements, and the only tolerated error is 42710 (duplicate policy) in 017/018. The
// replayed catalog must equal the prod precheck (§12.3): 82 tables, 296 policies, 0 restrictive,
// one open INSERT policy (operations).
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const PGLITE_MODULE = process.env.PGLITE_MODULE || '';
const { PGlite } = await import(PGLITE_MODULE || '@electric-sql/pglite');
const { pgcrypto } = await import(PGLITE_MODULE
  ? new URL('./contrib/pgcrypto.js', pathToFileURL(PGLITE_MODULE)).href
  : '@electric-sql/pglite/contrib/pgcrypto');

const MIGRATIONS = new URL('../../supabase/migrations/', import.meta.url);
const migration060 = readFileSync(new URL('060_bot_connector.sql', MIGRATIONS), 'utf8');
const rollback060 = readFileSync(new URL('./060-bot-connector-rollback.sql', import.meta.url), 'utf8');
const priorFiles = readdirSync(MIGRATIONS).filter((f) => /^\d{3}_.*\.sql$/.test(f) && Number(f.slice(0, 3)) < 60).sort();
assert.ok(!priorFiles.some((f) => f.startsWith('058')), '058 stays an empty reserved slot');

// The connector gate is a separable block (pending Tim's ack). With the blocks removed, the gate
// checks below assert it is fully absent instead.
const GATE_BUILT = migration060.includes('>>> CONNECTOR GATE');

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

// ---- build the base once; clone per check ---------------------------------------------------
const t0 = Date.now();
const base059 = await newDb();
const replay = await replayPriorMigrations(base059);
{
  const [t] = await priv(base059, "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'");
  const [p] = await priv(base059, "SELECT count(*)::int AS n, count(*) FILTER (WHERE permissive = 'RESTRICTIVE')::int AS r FROM pg_policies WHERE schemaname = 'public'");
  const open = await priv(base059, "SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND cmd = 'INSERT' AND permissive = 'PERMISSIVE' AND with_check = 'true'");
  const owners = await priv(base059, "SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'public'");
  assert.equal(t.n, 82, '059 fixture: 82 public tables (prod precheck §12.3)');
  assert.equal(p.n, 296, '059 fixture: 296 policies');
  assert.equal(p.r, 0, '059 fixture: 0 restrictive policies');
  assert.deepEqual(open.map((r) => r.tablename), ['operations'], '059 fixture: one open INSERT policy');
  assert.deepEqual(owners.map((r) => r.tableowner), ['applier'], 'public tables are owned by the NOSUPERUSER applier');
  const present = await priv(base059, "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND (tablename LIKE 'assistant\\_%' OR tablename = 'app_logs') ORDER BY 1");
  assert.deepEqual(present.map((r) => r.tablename), [...ASSISTANT_18].sort(), 'the 18 assistant_no_bot tables match the fixture');
  console.log(`PASS fixture 001–059 replayed (${priorFiles.length} files; statement mode: ${replay.statementMode.join(', ')}; ${replay.tolerated} tolerated 42710 in 017/018): 82 tables, 296 policies, 0 restrictive`);
}
const md5Before = await fnMd5s(base059);
const catalog059 = await catalog(base059);
const withSchema = await base059.clone();
await apply060(withSchema);
const md5After = await fnMd5s(withSchema);
const fixtureDb = await withSchema.clone();
await seed(fixtureDb);
console.log(`INFO fixture built in ${Math.round((Date.now() - t0) / 1000)} s; connector gate ${GATE_BUILT ? 'built' : 'removed'}`);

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
const call = (db, extra = {}) => rows(db, "SELECT public.connector_begin_call('list', '1', '1', 'what is on farm', 'what is on farm', '{}'::jsonb, $1) AS r", [extra.preview ?? null]).then((r) => r[0].r);

// RPC calls with valid argument shapes (M16 runs every one of them as people and anon).
const RPC_SQL = {
  connector_begin_call: ["SELECT public.connector_begin_call('list', '1', '1', 'i', 'i', '{}'::jsonb, NULL)"],
  connector_finish_call: ["SELECT public.connector_finish_call($1, 'ok', '{}'::jsonb, 0, NULL, NULL, 1)", [ROW(OPA, 99)]],
  connector_issue_confirm_token: ["SELECT public.connector_issue_confirm_token($1, 'insert', 'animals', $2, '{}'::jsonb, 1, 'l')", [ROW(OPA, 99), HASH1]],
  connector_consume_confirm_token: ["SELECT public.connector_consume_confirm_token($1, 'gtc_x', $2, 'k')", [ROW(OPA, 99), HASH1]],
  connector_finish_commit: ["SELECT public.connector_finish_commit($1, 'committed', '{}'::jsonb)", [ROW(OPA, 99)]],
  connector_log_writes: ["SELECT public.connector_log_writes($1, '[]'::jsonb)", [ROW(OPA, 99)]],
  connector_log_gap: ["SELECT public.connector_log_gap($1, 'a', 'a', 'r')", [ROW(OPA, 99)]],
};
const one = async (db, sql, params) => (await rows(db, sql, params))[0];
const callAs = async (db, fn, extra = {}) => {
  const r = await one(db, "SELECT public.connector_begin_call($1, '1', '1', 'intent', 'intent', '{}'::jsonb, $2) AS r", [extra.tool ?? 'list', extra.preview ?? null]);
  return r.r;
};

// ---- M1–M5: farm tables and the gate ------------------------------------------------------
await check('M1 bot A (gate open) reads farm A rows only', async (db) => {
  await botA(db);
  for (const t of FARM_TABLES) {
    const r = await rows(db, `SELECT operation_id FROM public.${t}`);
    assert.ok(r.length > 0, `${t}: bot A sees farm A`);
    assert.ok(r.every((x) => x.operation_id === OPA), `${t}: only farm A`);
    assert.equal(r.length, await privCount(db, `SELECT count(*)::int AS n FROM public.${t} WHERE operation_id = $1`, [OPA]), `${t}: all of farm A`);
  }
});

// The same writes as bot A and as team A must have the same outcome (existing member rules).
async function farmWrites(db, actor) {
  await actor(db);
  const out = {};
  out.insertLocation = await ins(db, 'locations', { id: ROW(OPA, 50), operation_id: OPA, farm_id: ROW(OPA, 1), name: 'South', type: 'land' });
  for (const t of FARM_TABLES) out[`update ${t}`] = await attempt(db, `UPDATE public.${t} SET operation_id = operation_id WHERE operation_id = $1`, [OPA]);
  for (const t of ['event_feed_checks', 'milk_pickups', 'batches', 'animals', 'locations', 'events']) {
    out[`delete ${t}`] = await attempt(db, `DELETE FROM public.${t} WHERE operation_id = $1`, [OPA]);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.ok ? `ok ${v.affected}` : v.code]));
}
await check('M2 bot A (gate open) writes farm A rows exactly as a team member can', async (db) => {
  const asBot = await farmWrites(db, botA);
  const db2 = await fixtureDb.clone();
  const asTeam = await farmWrites(db2, (d) => person(d, 'teamA'));
  await db2.close();
  assert.deepEqual(asBot, asTeam);
  assert.equal(asBot.insertLocation, 'ok 1', 'insert allowed');
  for (const t of FARM_TABLES) assert.match(asBot[`update ${t}`], /^ok [1-9]/, `update ${t} allowed`);
});
await check('M3 bot A cannot insert into farm B (plain insert, no RETURNING); farm B count unchanged', async (db) => {
  const before = await privCount(db, 'SELECT count(*)::int AS n FROM public.locations WHERE operation_id = $1', [OPB]);
  await botA(db);
  denied(await ins(db, 'locations', { id: ROW(OPB, 50), operation_id: OPB, farm_id: ROW(OPB, 1), name: 'X', type: 'land' }), 'cross-farm insert');
  denied(await ins(db, 'animals', { id: ROW(OPB, 51), operation_id: OPB, sex: 'female' }), 'cross-farm animal');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.locations WHERE operation_id = $1', [OPB]), before);
});
await check(`M4 bot A with no header or a wrong header: ${GATE_BUILT ? '0 rows, INSERT 42501' : 'gate removed, rows visible'}`, async (db) => {
  for (const header of [undefined, 'wrong-key', '']) {
    await botA(db, { header });
    for (const t of FARM_TABLES) {
      const n = (await rows(db, `SELECT 1 FROM public.${t}`)).length;
      if (GATE_BUILT) assert.equal(n, 0, `${t} header=${header}`);
      else assert.ok(n > 0, `${t} visible without the gate`);
    }
    const r = await ins(db, 'locations', { id: ROW(OPA, 52), operation_id: OPA, farm_id: ROW(OPA, 1), name: 'Gate', type: 'land' });
    if (GATE_BUILT) denied(r, `insert header=${header}`);
    else { assert.equal(r.ok, true); await db.exec('RESET ROLE'); await db.query('DELETE FROM public.locations WHERE id = $1', [ROW(OPA, 52)]); }
    if (GATE_BUILT) denied(await attempt(db, RPC_SQL.connector_begin_call[0]), 'begin_call without the gate', /connector-gate-closed/);
  }
  if (GATE_BUILT) {
    await db.exec('RESET ROLE');
    await db.query('UPDATE connector_private.gate_keys SET revoked_at = now()');
    await botA(db);
    assert.equal((await rows(db, 'SELECT 1 FROM public.events')).length, 0, 'a revoked gate key closes the gate');
  }
});
await check('M5 owner A with no header reads and writes farm A unchanged (people are not gated)', async (db) => {
  await person(db, 'ownerA');
  for (const t of FARM_TABLES) assert.ok((await rows(db, `SELECT 1 FROM public.${t}`)).length > 0, t);
  const r = await ins(db, 'locations', { id: ROW(OPA, 53), operation_id: OPA, farm_id: ROW(OPA, 1), name: 'Owner', type: 'land' });
  assert.equal(r.ok, true, r.message);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.locations WHERE id = $1', [ROW(OPA, 53)]), 1);
  await person(db, 'teamA');
  assert.equal((await ins(db, 'animals', { id: ROW(OPA, 54), operation_id: OPA, sex: 'male' })).ok, true, 'team member insert unchanged');
});

// ---- M6–M12: guards on existing objects -----------------------------------------------------
await check('M6 bot A: operations read-only, own farm only (Q-T1 default A)', async (db) => {
  await botA(db);
  assert.deepEqual((await rows(db, 'SELECT id FROM public.operations')).map((r) => r.id), [OPA]);
  denied(await ins(db, 'operations', { id: OPX, name: 'Bot farm' }), 'insert operation');
  deniedOrNone(await attempt(db, 'UPDATE public.operations SET schema_version = 61 WHERE id = $1', [OPA]), 'update stamp');
  deniedOrNone(await attempt(db, "UPDATE public.operations SET name = 'Renamed' WHERE id = $1", [OPA]), 'update name');
  deniedOrNone(await attempt(db, 'DELETE FROM public.operations WHERE id = $1', [OPA]), 'delete');
  const [op] = await priv(db, 'SELECT name, schema_version FROM public.operations WHERE id = $1', [OPA]);
  assert.deepEqual(op, { name: 'Farm A', schema_version: 60 });
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.operations WHERE id = $1', [OPX]), 0);
});
await check('M7 bot A: operation_members shows its own row only; no insert, update or delete', async (db) => {
  await botA(db);
  assert.deepEqual((await rows(db, 'SELECT id FROM public.operation_members')).map((r) => r.id), [M.botA]);
  deniedByPinOrPolicy(await ins(db, 'operation_members', { id: uuid('2', 90), operation_id: OPX, user_id: U.botA, display_name: 'Boot', email: 'boot@example.com', role: 'owner', accepted_at: new Date().toISOString() }), 'bootstrap owner row');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.operation_members WHERE user_id = $1', [U.botA]), 1);
  deniedOrNone(await attempt(db, "UPDATE public.operation_members SET display_name = 'New name' WHERE id = $1", [M.botA]), 'update display_name');
  deniedOrNone(await attempt(db, 'DELETE FROM public.operation_members WHERE id = $1', [M.botA]), 'delete own row');
  const [m] = await priv(db, 'SELECT display_name FROM public.operation_members WHERE id = $1', [M.botA]);
  assert.equal(m?.display_name, 'Farm A assistant', 'bot row unchanged and present');
});
await check('M8 admin A cannot make, rename or insert a bot row (42501 each)', async (db) => {
  await person(db, 'adminA');
  denied(await attempt(db, "UPDATE public.operation_members SET role = 'bot' WHERE id = $1", [M.teamA]), 'team member -> bot');
  denied(await attempt(db, "UPDATE public.operation_members SET display_name = 'Renamed bot' WHERE id = $1", [M.botA]), 'rename bot');
  denied(await ins(db, 'operation_members', { id: uuid('2', 91), operation_id: OPA, user_id: U.stranger, display_name: 'Fake bot', email: 'fake@example.com', role: 'bot', accepted_at: new Date().toISOString() }), 'insert bot row');
  const [t] = await priv(db, 'SELECT role FROM public.operation_members WHERE id = $1', [M.teamA]);
  assert.equal(t.role, 'team_member');
});
await check('M9 service role: second membership for bot A gives bot-login-one-farm; a person row gives bot-login-not-a-person', async (db) => {
  await db.exec('RESET ROLE; SET ROLE service_role');
  const now = new Date().toISOString();
  for (const op of [OPB, OPA]) {
    const r = await ins(db, 'operation_members', { id: uuid('2', op === OPB ? 92 : 93), operation_id: op, user_id: U.botA, display_name: 'Second', email: 'second@gtho-bot.invalid', role: 'bot', accepted_at: now });
    assert.equal(r.code, '23514', r.message);
    assert.match(r.message, /bot-login-one-farm/);
  }
  const p = await ins(db, 'operation_members', { id: uuid('2', 94), operation_id: OPB, user_id: U.botA, display_name: 'Person', email: 'person@example.com', role: 'team_member', accepted_at: now });
  assert.equal(p.code, '23514', p.message);
  assert.match(p.message, /bot-login-not-a-person/);
  // Bot C has no member row but a connection: still never a person.
  const c = await ins(db, 'operation_members', { id: uuid('2', 95), operation_id: OPB, user_id: U.botC, display_name: 'C', email: 'c@example.com', role: 'team_member', accepted_at: now });
  assert.match(c.message ?? '', /bot-login-not-a-person/);
});
await check('M10 bot A cannot claim farm B invites (token or email); invite rows unchanged', async (db) => {
  const before = await priv(db, 'SELECT * FROM public.operation_members WHERE id = $1', [M.pendB]);
  await botA(db);
  denied(await attempt(db, 'SELECT public.claim_invite_by_token($1, $2)', [TOKEN.pendB, U.botA]), 'claim by token', /connected assistant/);
  denied(await attempt(db, 'SELECT public.claim_pending_invite($1, $2)', [EMAIL.pendB, U.botA]), 'claim by email', /connected assistant/);
  assert.deepEqual(await priv(db, 'SELECT * FROM public.operation_members WHERE id = $1', [M.pendB]), before);
});
await check('M11 bot A: restore and discard RPCs give 42501', async (db) => {
  await botA(db);
  const x = uuid('9', 1);
  for (const [fn, sql, params] of [
    ['assistant_restore_prepare', 'SELECT * FROM public.assistant_restore_prepare($1)', [OPA]],
    ['assistant_restore_finish', 'SELECT * FROM public.assistant_restore_finish($1, $2)', [OPA, x]],
    ['assistant_restore_abort', 'SELECT * FROM public.assistant_restore_abort($1, $2)', [OPA, x]],
    ['assistant_discard_empty_start', 'SELECT public.assistant_discard_empty_start($1, $2)', [OPA, x]],
  ]) denied(await attempt(db, sql, params), fn, new RegExp(`${fn}: not available to a connected assistant`));
});
await check('M12 bot A: the 18 assistant_* / app_logs tables give 0 rows; writes 42501 (Q-T2 default A)', async (db) => {
  await person(db, 'teamA');
  assert.equal((await rows(db, 'SELECT 1 FROM public.assistant_conversations')).length, 1, 'team A sees the seeded conversation');
  await botA(db);
  for (const t of ASSISTANT_18) {
    const r = await attempt(db, `SELECT 1 FROM public.${t}`);
    if (r.ok) assert.equal(r.rows.length, 0, t);
    else assert.equal(r.code, '42501', `${t}: ${r.message}`);
  }
  denied(await ins(db, 'app_logs', { operation_id: OPA, user_id: U.botA, source: 'bot', message: 'x' }), 'app_logs insert');
  deniedOrNone(await attempt(db, 'DELETE FROM public.assistant_conversations'), 'conversation delete');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.assistant_conversations'), 2);
});

// ---- M13–M16: new tables and RPC access ------------------------------------------------------
await check('M13 bot A reads 0 rows from all 11 connector tables', async (db) => {
  await botA(db);
  for (const t of NEW_TABLES) {
    const r = await attempt(db, `SELECT 1 FROM public.${t}`);
    if (r.ok) assert.equal(r.rows.length, 0, t);
    else assert.equal(r.code, '42501', `${t}: ${r.message}`);
  }
});
await check('M14 connector_connections: owner and admin see farm A rows; team member sees 0', async (db) => {
  const n = await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_connections WHERE operation_id = $1', [OPA]);
  assert.equal(n, 5);
  for (const who of ['ownerA', 'adminA']) {
    await person(db, who);
    const r = await rows(db, 'SELECT operation_id FROM public.connector_connections');
    assert.equal(r.length, n, who);
    assert.ok(r.every((x) => x.operation_id === OPA), who);
  }
  await person(db, 'teamA');
  assert.equal((await rows(db, 'SELECT 1 FROM public.connector_connections')).length, 0);
  assert.equal((await rows(db, 'SELECT 1 FROM public.connector_audit_events')).length, 0, 'audit is admin-only too');
});
await check('M15 team A reads farm A calls / writes / gaps / summaries / onboarding sessions; farm B 0', async (db) => {
  await person(db, 'teamA');
  for (const t of ['connector_calls', 'connector_writes', 'connector_gaps', 'connector_weekly_summaries', 'onboarding_sessions']) {
    const r = await rows(db, `SELECT operation_id FROM public.${t}`);
    assert.ok(r.length > 0, t);
    assert.ok(r.every((x) => x.operation_id === OPA), `${t}: no farm B rows`);
    assert.equal(r.length, await privCount(db, `SELECT count(*)::int AS n FROM public.${t} WHERE operation_id = $1`, [OPA]), t);
  }
  assert.ok(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_calls WHERE operation_id = $1', [OPB]) > 0, 'farm B rows exist');
});
await check('M16 owner / team / stranger / anon: every bot RPC refused', async (db) => {
  for (const who of ['ownerA', 'teamA', 'stranger']) {
    await (who === 'stranger' ? as(db, 'authenticated', { user: U.stranger, header: GATE_KEY }) : person(db, who, { header: GATE_KEY }));
    for (const [fn, [sql, params]] of Object.entries(RPC_SQL)) denied(await attempt(db, sql, params), `${who} ${fn}`, /not-a-connected-assistant/);
  }
  await as(db, 'anon');
  for (const [fn, [sql, params]] of Object.entries(RPC_SQL)) denied(await attempt(db, sql, params), `anon ${fn}`, /permission denied/);
  denied(await attempt(db, 'SELECT * FROM public.connector_review_calls($1, NULL, NULL)', [OPA]), 'anon review', /permission denied/);
});

// ---- M17–M21: caller gate, rate limit, tokens, finish ----------------------------------------
await check('M17 bot C (revoked, no membership) with a valid JWT: begin_call, bootstrap and claims all 42501', async (db) => {
  await as(db, 'authenticated', { user: U.botC, client: CLIENT.c, header: GATE_KEY });
  denied(await attempt(db, RPC_SQL.connector_begin_call[0]), 'begin_call', /one-farm-per-account/);
  denied(await ins(db, 'operations', { id: OPX, name: 'Bot C farm' }), 'bootstrap operation');
  deniedByPinOrPolicy(await ins(db, 'operation_members', { id: uuid('2', 96), operation_id: OPX, user_id: U.botC, display_name: 'C', email: 'c@example.com', role: 'owner', accepted_at: new Date().toISOString() }), 'bootstrap owner row');
  denied(await attempt(db, 'SELECT public.claim_invite_by_token($1, $2)', [TOKEN.pendA, U.botC]), 'claim token');
  denied(await attempt(db, 'SELECT public.claim_pending_invite($1, $2)', [EMAIL.pendA, U.botC]), 'claim email');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.operations WHERE id = $1', [OPX]), 0);
  // Ended onboarding logins are the same: refused everywhere.
  await as(db, 'authenticated', { user: U.onbEnded1, client: CLIENT.onb, header: GATE_KEY });
  denied(await attempt(db, RPC_SQL.connector_begin_call[0]), 'ended onboarding begin_call');
  denied(await ins(db, 'operations', { id: OPX, name: 'Ended farm' }), 'ended onboarding bootstrap');
});
await check('M18 bot A with a wrong client_id claim: wrong-client', async (db) => {
  await botA(db, { client: 'some-other-client' });
  denied(await attempt(db, RPC_SQL.connector_begin_call[0]), 'wrong client', /wrong-client/);
  await botA(db, { client: null });
  denied(await attempt(db, RPC_SQL.connector_begin_call[0]), 'no client', /wrong-client/);
  await botA(db);
  const ok = await callAs(db);
  assert.equal(ok.allowed, true);
  assert.equal(ok.farm.operation_id, OPA);
  assert.equal(ok.schema_version, 60);
  assert.equal('members' in ok.farm || 'members' in ok, false, 'Q-T3 default A: no members list');
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.onboarding_sessions SET status = 'ended', ended_at = now() WHERE id = $1", [SESSION.onbA]);
  await as(db, 'authenticated', { user: U.onbA, client: CLIENT.onb, header: GATE_KEY });
  denied(await attempt(db, RPC_SQL.connector_begin_call[0]), 'onboarding after its session ended', /onboarding-session-ended/);
});
await check('M19 bot A: the 61st call within 60 s is refused (rate_limited_minute) and logged refused', async (db) => {
  const seeded = await privCount(db, "SELECT count(*)::int AS n FROM public.connector_calls WHERE connection_id = $1 AND created_at > now() - interval '60 seconds'", [CONN.a]);
  await db.exec('RESET ROLE');
  await db.query(`INSERT INTO public.connector_calls (operation_id, connection_id, actor_user_id, client, oauth_client_id, tool, tool_version, connector_version, schema_version, intent, intent_redacted)
    SELECT $1, $2, $3, 'grok_bot', $4, 'list', '1', '1', 60, 'fill', 'fill' FROM generate_series(1, $5::int)`, [OPA, CONN.a, U.botA, CLIENT.a, 59 - seeded]);
  await botA(db);
  const sixtieth = await callAs(db);
  assert.equal(sixtieth.allowed, true, '60th call allowed');
  const r = await callAs(db);
  assert.equal(r.allowed, false);
  assert.equal(r.refusal, 'rate_limited_minute');
  const [row] = await priv(db, 'SELECT status, error_code, finished_at IS NOT NULL AS done FROM public.connector_calls WHERE id = $1', [r.call_id]);
  assert.deepEqual(row, { status: 'refused', error_code: 'rate_limited_minute', done: true });
  // Day limit: 5000 in 24 h (rows older than a minute, so the minute limit does not fire first).
  await db.exec('RESET ROLE');
  await db.query(`INSERT INTO public.connector_calls (operation_id, connection_id, actor_user_id, client, oauth_client_id, tool, tool_version, connector_version, schema_version, intent, intent_redacted, created_at)
    SELECT $1, $2, $3, 'grok_bot', $4, 'list', '1', '1', 60, 'fill', 'fill', now() - interval '2 hours' FROM generate_series(1, 5000)`, [OPB, CONN.b, U.botB, CLIENT.b]);
  await botB(db);
  assert.equal((await callAs(db)).refusal, 'rate_limited_day');
});
await check('M20 bot A token lifecycle: mismatch, ok, replay, used, expired, not_found', async (db) => {
  await botA(db);
  const consume = async (commit, token, hash, key) => (await one(db, 'SELECT public.connector_consume_confirm_token($1, $2, $3, $4) AS r', [commit, token, hash, key])).r;
  const preview = await callAs(db, null, { tool: 'preview' });
  const issued = (await one(db, "SELECT public.connector_issue_confirm_token($1, 'insert', 'animals', $2, '{\"animals\":1}'::jsonb, 1, 'Add 1 animal') AS r", [preview.call_id, HASH1])).r;
  assert.match(issued.token, /^gtc_[A-Za-z0-9_-]{43}$/);
  assert.equal(issued.token_hint, issued.token.slice(4, 12));
  const [stored] = await priv(db, 'SELECT token_hash FROM public.connector_confirm_tokens WHERE id = $1', [issued.token_id]);
  assert.equal(stored.token_hash, sha256(issued.token), 'only the hash is stored');
  const commit = await callAs(db, null, { tool: 'commit', preview: preview.call_id });
  assert.equal((await consume(commit.call_id, issued.token, HASH2, 'idem-key-1')).status, 'mismatch');
  const ok = await consume(commit.call_id, issued.token, HASH1, 'idem-key-1');
  assert.equal(ok.status, 'ok');
  assert.deepEqual(ok.read_versions, { animals: 1 });
  await db.query("SELECT public.connector_finish_commit($1, 'committed', '{\"rows\":1}'::jsonb)", [issued.token_id]);
  const replay = await consume(commit.call_id, issued.token, HASH1, 'idem-key-1');
  assert.equal(replay.status, 'replay');
  assert.deepEqual(replay.commit_result, { rows: 1 });
  assert.equal((await consume(commit.call_id, issued.token, HASH1, 'idem-key-2')).status, 'used');
  denied(await attempt(db, "SELECT public.connector_finish_commit($1, 'committed', '{}'::jsonb)", [issued.token_id]), 'finish_commit twice');
  const second = (await one(db, "SELECT public.connector_issue_confirm_token($1, 'insert', 'animals', $2, '{}'::jsonb, 1, 'l') AS r", [preview.call_id, HASH1])).r;
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.connector_confirm_tokens SET created_at = now() - interval '20 minutes', expires_at = now() - interval '15 minutes' WHERE id = $1", [second.token_id]);
  await botA(db);
  assert.equal((await consume(commit.call_id, second.token, HASH1, 'idem-key-3')).status, 'expired');
  await botB(db);
  const bPreview = await callAs(db, null, { tool: 'preview' });
  const bToken = (await one(db, "SELECT public.connector_issue_confirm_token($1, 'insert', 'animals', $2, '{}'::jsonb, 1, 'l') AS r", [bPreview.call_id, HASH1])).r;
  await botA(db);
  assert.equal((await consume(commit.call_id, bToken.token, HASH1, 'idem-key-4')).status, 'not_found');
  denied(await attempt(db, "SELECT public.connector_issue_confirm_token($1, 'insert', 'animals', $2, '{}'::jsonb, 1, 'l')", [bPreview.call_id, HASH1]), 'token for farm B preview');
});
await check('M21 bot A finish_call: twice, on another actor\'s call, after 5 min → 42501', async (db) => {
  await botA(db);
  const fin = (id) => attempt(db, "SELECT public.connector_finish_call($1, 'ok', '{\"n\":1}'::jsonb, 1, NULL, NULL, 12)", [id]);
  const c = await callAs(db);
  assert.equal((await fin(c.call_id)).ok, true);
  denied(await fin(c.call_id), 'second finish');
  await botB(db);
  const b = await callAs(db);
  await botA(db);
  denied(await fin(b.call_id), 'other actor');
  const late = await callAs(db);
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.connector_calls SET created_at = now() - interval '6 minutes' WHERE id = $1", [late.call_id]);
  await botA(db);
  denied(await fin(late.call_id), 'after 5 minutes');
  const r = await attempt(db, "SELECT public.connector_finish_call($1, 'weird', NULL, 0, NULL, NULL, 1)", [c.call_id]);
  assert.equal(r.code, '22023', 'unknown status');
  const [row] = await priv(db, 'SELECT status, row_count, latency_ms FROM public.connector_calls WHERE id = $1', [c.call_id]);
  assert.deepEqual(row, { status: 'ok', row_count: 1, latency_ms: 12 });
});

// ---- M22–M24: membership follow and append-only -----------------------------------------------
await check('M22 owner A removed: A\'s connections end (owner_left), bot rows gone, audit written, bot A refused', async (db) => {
  await db.exec('RESET ROLE');
  await db.query('DELETE FROM public.operation_members WHERE id = $1', [M.ownerA]);
  const conns = await priv(db, 'SELECT id, revoke_reason FROM public.connector_connections WHERE id = ANY($1) ORDER BY id', [[CONN.a, CONN.onbA]]);
  assert.deepEqual(conns.map((c) => c.revoke_reason), ['owner_left', 'owner_left']);
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM public.operation_members WHERE operation_id = $1 AND role = 'bot'", [OPA]), 0);
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM public.connector_audit_events WHERE connection_id = $1 AND action = 'owner_left'", [CONN.a]), 1);
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM public.connector_audit_events WHERE connection_id = $1 AND action = 'member_removed'", [CONN.a]), 0, 'only the owner_left row');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_connections WHERE id = $1 AND revoke_reason = $2', [CONN.b, null]), 0);
  const [b] = await priv(db, 'SELECT revoked_at FROM public.connector_connections WHERE id = $1', [CONN.b]);
  assert.equal(b.revoked_at, null, 'farm B untouched');
  await botA(db);
  denied(await attempt(db, RPC_SQL.connector_begin_call[0]), 'bot A after owner left');
  denied(await ins(db, 'operations', { id: OPX, name: 'After' }), 'bot A cannot bootstrap after removal');
});
await check('M23 owner A deletes bot A\'s member row: connection member_removed, audit row', async (db) => {
  await person(db, 'ownerA');
  const r = await attempt(db, 'DELETE FROM public.operation_members WHERE id = $1', [M.botA]);
  assert.equal(r.ok, true, r.message);
  const [c] = await priv(db, 'SELECT revoke_reason, revoked_by FROM public.connector_connections WHERE id = $1', [CONN.a]);
  assert.deepEqual(c, { revoke_reason: 'member_removed', revoked_by: U.ownerA });
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM public.connector_audit_events WHERE connection_id = $1 AND action = 'member_removed' AND actor_user_id = $2", [CONN.a, U.ownerA]), 1);
  await botA(db);
  denied(await attempt(db, RPC_SQL.connector_begin_call[0]), 'bot A after removal');
});
await check('M24 no DELETE on connections; no UPDATE/DELETE on audit or opt-in log (service role included)', async (db) => {
  await db.exec('RESET ROLE');
  await db.query('INSERT INTO public.connector_capture_optins (operation_id, opted_in, decided_by) VALUES ($1, true, $2)', [OPA, U.ownerA]);
  for (const role of ['service_role', 'authenticated']) {
    if (role === 'authenticated') await person(db, 'ownerA'); else await db.exec('RESET ROLE; SET ROLE service_role');
    for (const [sql, label] of [
      ['DELETE FROM public.connector_connections', 'delete connections'],
      ["UPDATE public.connector_audit_events SET action = 'x'", 'update audit'],
      ['DELETE FROM public.connector_audit_events', 'delete audit'],
      ['UPDATE public.connector_capture_optin_log SET opted_in = false', 'update optin log'],
      ['DELETE FROM public.connector_capture_optin_log', 'delete optin log'],
    ]) denied(await attempt(db, sql), `${role} ${label}`);
  }
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_connections'), 6, 'all 6 fixture connections remain');
  assert.ok(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_capture_optin_log') >= 1);
});

// ---- M25–M26: opt-in and the reviewer view -----------------------------------------------------
await check('M25 reviewer (not a member of B): redacted, full after B opts in, redacted after withdraw', async (db) => {
  const review = async () => {
    await as(db, 'authenticated', { user: U.reviewer });
    return (await rows(db, 'SELECT r FROM public.connector_review_calls($1, NULL, NULL) r', [OPB])).map((x) => x.r);
  };
  let r = await review();
  assert.equal(r.length, 1);
  assert.equal(r[0].intent, 'seed call [redacted]', 'redacted intent');
  assert.equal(r[0].operation_id, OPB);
  await person(db, 'adminB');
  assert.equal((await ins(db, 'connector_capture_optins', { operation_id: OPB, opted_in: true, decided_by: U.adminB })).ok, true);
  r = await review();
  assert.equal(r[0].intent, 'seed call with full detail', 'full after opt-in');
  await person(db, 'adminB');
  assert.equal((await attempt(db, 'UPDATE public.connector_capture_optins SET opted_in = false, decided_at = now() WHERE operation_id = $1', [OPB])).affected, 1);
  r = await review();
  assert.equal(r[0].intent, 'seed call [redacted]', 'redacted after withdraw');
  await as(db, 'authenticated', { user: U.stranger });
  denied(await attempt(db, 'SELECT * FROM public.connector_review_calls($1, NULL, NULL)', [OPB]), 'non-reviewer non-member');
  await person(db, 'teamB');
  assert.equal((await rows(db, 'SELECT r FROM public.connector_review_calls($1, NULL, NULL) r', [OPB]))[0].r.intent, 'seed call with full detail', 'a member sees full');
  await botB(db);
  denied(await attempt(db, 'SELECT * FROM public.connector_review_calls($1, NULL, NULL)', [OPB]), 'bot B review');
  const shape = (await one(db, `SELECT public.connector_shape('{"a":1,"b":"x","c":[{"d":true}],"e":null}'::jsonb) AS s`)).s;
  assert.deepEqual(shape, { a: '<number>', b: '<text>', c: { d: '<bool>', __count: 1 }, e: null });
  const scalars = (await one(db, `SELECT public.connector_shape('["x","y"]'::jsonb) AS s`)).s;
  assert.deepEqual(scalars, { __item: '<text>', __count: 2 }, 'provisional: a scalar array keeps its first element under __item');
});
await check('M26 admin B opts in and withdraws (log rows appended); team B 42501', async (db) => {
  await person(db, 'teamB');
  denied(await ins(db, 'connector_capture_optins', { operation_id: OPB, opted_in: true, decided_by: U.teamB }), 'team B opt in');
  await person(db, 'adminB');
  assert.equal((await ins(db, 'connector_capture_optins', { operation_id: OPB, opted_in: true, decided_by: U.adminB })).ok, true);
  denied(await attempt(db, 'UPDATE public.connector_capture_optins SET opted_in = false, decided_by = $2 WHERE operation_id = $1', [OPB, U.ownerB]), 'decided_by must be the caller');
  assert.equal((await attempt(db, 'UPDATE public.connector_capture_optins SET opted_in = false WHERE operation_id = $1', [OPB])).affected, 1);
  await person(db, 'teamB');
  deniedOrNone(await attempt(db, 'UPDATE public.connector_capture_optins SET opted_in = true, decided_by = $2 WHERE operation_id = $1', [OPB, U.teamB]), 'team B withdraw/opt in');
  const log = await priv(db, 'SELECT opted_in, decided_by FROM public.connector_capture_optin_log WHERE operation_id = $1 ORDER BY created_at, id', [OPB]);
  assert.deepEqual(log.map((l) => l.opted_in), [true, false]);
  assert.ok(log.every((l) => l.decided_by === U.adminB));
  await person(db, 'teamB');
  assert.equal((await rows(db, 'SELECT 1 FROM public.connector_capture_optin_log')).length, 2, 'members read the log');
});

// ---- M27: retention sweep -----------------------------------------------------------------------
await check('M27 service role retention sweep: deletes, keeps, rolls up, flags and expires as §8.2; a second run changes nothing', async (db) => {
  await db.exec('RESET ROLE');
  const DAY = 86400000;
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const d = new Date(now);
  const week0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * DAY;
  const prevWeek = iso(week0 - 7 * DAY).slice(0, 10);
  const insCall = async (o) => (await rows(db, `INSERT INTO public.connector_calls (operation_id, connection_id, actor_user_id, client, oauth_client_id, onboarding_session_id,
      tool, tool_version, connector_version, schema_version, intent, intent_redacted, status, latency_ms, workflow_key, created_at)
    VALUES ($1, $2, $3, 'grok_bot', $4, $5, $6, '1', '1', 60, 'i', 'i', $7, $8, $9, $10) RETURNING id`,
  [o.op ?? OPA, o.conn ?? CONN.a, o.actor ?? U.botA, o.client ?? CLIENT.a, o.session ?? null, o.tool ?? 'list', o.status ?? 'ok', o.latency ?? 10, o.workflow ?? null, iso(o.at)]))[0].id;
  const write = (call, entity, op) => db.query(`INSERT INTO public.connector_writes (call_id, operation_id, connection_id, entity, row_id, op, "after")
    VALUES ($1, $2, $3, $4, gen_random_uuid(), $5, '{}')`, [call, OPA, CONN.a, entity, op]);

  const old = await insCall({ at: now - 100 * DAY });
  await db.query("UPDATE public.onboarding_sessions SET audit_signed_off_at = now() - interval '100 days', audit_signed_off_by = $2 WHERE id = $1", [SESSION.ended1, U.ownerA]);
  const signedOff = await insCall({ conn: CONN.ended1, actor: U.onbEnded1, client: CLIENT.onb, session: SESSION.ended1, at: now - 100 * DAY });
  const unsigned = await insCall({ conn: CONN.ended2, actor: U.onbEnded2, client: CLIENT.onb, session: SESSION.ended2, at: now - 100 * DAY });
  const weekAt = week0 - 6 * DAY; // Tuesday of the previous ISO week
  for (const [status, latency] of [['ok', 10], ['ok', 30], ['error', 50]]) await insCall({ at: weekAt, status, latency });
  const partial = await insCall({ tool: 'commit', workflow: 'move_close', at: now - 20 * 60000 });
  await write(partial, 'event_paddock_windows', 'update');
  const complete = await insCall({ tool: 'commit', workflow: 'move_close', at: now - 30 * 60000 });
  await write(complete, 'event_paddock_windows', 'update');
  const follow = await insCall({ tool: 'commit', at: now - 25 * 60000 });
  await write(follow, 'event_paddock_windows', 'create');
  const fresh = await insCall({ tool: 'commit', workflow: 'feed_check', at: now - 2 * 60000 });
  const recentPreview = await insCall({ tool: 'preview', at: now - 60000 });
  await db.query(`INSERT INTO public.connector_confirm_tokens (operation_id, connection_id, actor_user_id, preview_call_id, tool, target_table, payload_hash, token_hash, token_hint, label, row_count, created_at, expires_at)
    VALUES ($1, $2, $3, $4, 'insert', 'animals', $5, $6, 'abcdefgh', 'old', 1, now() - interval '100 days', now() - interval '100 days' + interval '10 minutes')`,
  [OPA, CONN.a, U.botA, recentPreview, HASH1, sha256('old-token')]);
  await db.query("UPDATE public.onboarding_sessions SET started_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE id = $1", [SESSION.onbA]);

  await db.exec('SET ROLE service_role');
  const first = (await one(db, 'SELECT public.connector_retention_sweep() AS r')).r;
  await db.exec('RESET ROLE');
  assert.equal(first.partial_sequences_flagged, 1, JSON.stringify(first));
  assert.equal(first.calls_deleted, 2, JSON.stringify(first));
  assert.equal(first.confirm_tokens_deleted, 1, JSON.stringify(first));
  assert.equal(first.onboarding_sessions_expired, 1, JSON.stringify(first));
  const alive = async (id) => (await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_calls WHERE id = $1', [id])) === 1;
  assert.equal(await alive(old), false, '100-day-old call deleted');
  assert.equal(await alive(signedOff), false, 'signed-off onboarding call deleted');
  assert.equal(await alive(unsigned), true, 'unsigned onboarding call kept');
  const flags = Object.fromEntries((await priv(db, 'SELECT id, partial_sequence FROM public.connector_calls WHERE id = ANY($1)', [[partial, complete, fresh]])).map((r) => [r.id, r.partial_sequence]));
  assert.deepEqual([flags[partial], flags[complete], flags[fresh]], [true, false, false], 'incomplete move_close flagged; complete and too-recent ones not');
  const [week] = await priv(db, "SELECT calls, ok, errors, refused, p50_latency_ms, p95_latency_ms FROM public.connector_weekly_summaries WHERE operation_id = $1 AND week_start = $2 AND tool = 'list'", [OPA, prevWeek]);
  assert.deepEqual(week, { calls: 3, ok: 2, errors: 1, refused: 0, p50_latency_ms: 30, p95_latency_ms: 48 });
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM public.connector_weekly_summaries WHERE week_start >= $1::date + 7 AND tool <> 'list'", [prevWeek]), 0, 'the current week is not rolled up');
  const [sess] = await priv(db, 'SELECT status, ended_at IS NOT NULL AS ended FROM public.onboarding_sessions WHERE id = $1', [SESSION.onbA]);
  assert.deepEqual(sess, { status: 'expired', ended: true });
  const [conn] = await priv(db, 'SELECT revoke_reason FROM public.connector_connections WHERE id = $1', [CONN.onbA]);
  assert.equal(conn.revoke_reason, 'onboarding_expired');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.operation_members WHERE id = $1', [M.onbA]), 0, 'onboarding bot row removed');
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM public.connector_audit_events WHERE connection_id = $1 AND action = 'onboarding_expired'", [CONN.onbA]), 1);

  const snap = async () => JSON.stringify(await Promise.all(NEW_TABLES.map((t) => priv(db, `SELECT * FROM public.${t} ORDER BY 1, 2`))));
  const before = await snap();
  await db.exec('SET ROLE service_role');
  const second = (await one(db, 'SELECT public.connector_retention_sweep() AS r')).r;
  await db.exec('RESET ROLE');
  assert.deepEqual([second.partial_sequences_flagged, second.calls_deleted, second.confirm_tokens_deleted, second.onboarding_sessions_expired], [0, 0, 0, 0], JSON.stringify(second));
  assert.equal(await snap(), before, 'second run leaves every connector table unchanged');
});

// ---- 056/057 regression with 060 applied (R) and farm deletion ---------------------------------
await check('R 056/057 member rules unchanged with 060: invite, admin edit, self edit, role change denied, delete, bot replay', async (db) => {
  await person(db, 'ownerA');
  assert.equal((await ins(db, 'operation_members', { id: uuid('2', 80), operation_id: OPA, display_name: 'Invitee', email: 'invitee@example.com', role: 'team_member', invite_token: uuid('3', 80), invited_at: new Date().toISOString() })).ok, true, 'owner invites');
  await person(db, 'adminA');
  assert.equal((await attempt(db, "UPDATE public.operation_members SET display_name = 'Team A2' WHERE id = $1", [M.teamA])).affected, 1, 'admin edits a team member');
  assert.equal((await attempt(db, "UPDATE public.operation_members SET display_name = display_name, updated_at = now() WHERE id = $1", [M.botA])).affected, 1, 'admin sync replay of an unchanged bot row passes');
  await person(db, 'teamA');
  assert.equal((await attempt(db, "UPDATE public.operation_members SET display_name = 'Me' WHERE id = $1", [M.teamA])).affected, 1, 'team member edits self');
  denied(await attempt(db, "UPDATE public.operation_members SET role = 'admin' WHERE id = $1", [M.teamA]), 'team member cannot change role');
  await person(db, 'ownerA');
  const visible = (await rows(db, 'SELECT id FROM public.operation_members')).map((r) => r.id);
  assert.ok(visible.includes(M.botA), 'the owner can read the bot row (the app hides it)');
  assert.equal((await attempt(db, 'DELETE FROM public.operation_members WHERE id = $1', [uuid('2', 80)])).affected, 1, 'owner deletes a pending row');
  await as(db, 'authenticated', { user: U.stranger, email: EMAIL.stranger });
  assert.equal((await ins(db, 'operations', { id: OPX, name: 'New farm' })).ok, true, 'a person still bootstraps a farm');
  assert.equal((await ins(db, 'operation_members', { id: uuid('2', 81), operation_id: OPX, user_id: U.stranger, display_name: 'Me', email: EMAIL.stranger, role: 'owner', accepted_at: new Date().toISOString() })).ok, true, 'and its owner row');
});
await check('R farm deletion cascades into the opt-in log only as the table owner postgres (prod ownership)', async (db) => {
  // RI cascades run as the referencing table's owner. In prod that is postgres, which the
  // append-only trigger lets through; the fixture's applier would be refused, so this check
  // gives the log table the prod owner first.
  await db.exec('RESET ROLE');
  await db.query("INSERT INTO public.operations (id, name, schema_version) VALUES ($1, 'Empty farm', 60)", [OPX]);
  await db.query('INSERT INTO public.connector_capture_optins (operation_id, opted_in, decided_by) VALUES ($1, true, $2)', [OPX, U.stranger]);
  const refused = await attempt(db, 'DELETE FROM public.operations WHERE id = $1', [OPX]);
  assert.equal(refused.code, '42501', 'applier-owned log: the cascade is refused');
  await db.exec('ALTER TABLE public.connector_capture_optin_log OWNER TO postgres');
  assert.equal((await attempt(db, 'DELETE FROM public.operations WHERE id = $1', [OPX])).ok, true, 'postgres-owned log: the cascade goes through');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_capture_optin_log WHERE operation_id = $1', [OPX]), 0);
});

// ---- C1–C7: catalog ----------------------------------------------------------------------------
const PUBLIC_TABLES = "SELECT tablename FROM pg_tables WHERE schemaname = 'public'";
await check(`C1 connector_gate restrictive policy on every public table (${GATE_BUILT ? '93 of 93' : 'gate removed: 0'})`, async (db) => {
  const total = await privCount(db, `SELECT count(*)::int AS n FROM (${PUBLIC_TABLES}) t`);
  assert.equal(total, 93, '82 + 11 public tables');
  const gated = await privCount(db, `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public' AND policyname = 'connector_gate'
    AND permissive = 'RESTRICTIVE' AND cmd = 'ALL' AND roles = '{authenticated}'`);
  assert.equal(gated, GATE_BUILT ? 93 : 0);
  const schema = await privCount(db, "SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = 'connector_private'");
  assert.equal(schema, GATE_BUILT ? 1 : 0);
  if (GATE_BUILT) {
    for (const role of ['anon', 'authenticated']) {
      assert.equal((await priv(db, `SELECT has_schema_privilege('${role}', 'connector_private', 'USAGE') AS u`))[0].u, false, `${role} has no USAGE on connector_private`);
    }
    await person(db, 'ownerA');
    assert.equal((await attempt(db, 'SELECT * FROM connector_private.gate_keys')).code, '42501', 'gate keys unreadable by people');
  }
  const restrictive = await priv(db, "SELECT policyname, count(*)::int AS n FROM pg_policies WHERE schemaname = 'public' AND permissive = 'RESTRICTIVE' GROUP BY 1 ORDER BY 1");
  assert.deepEqual(Object.fromEntries(restrictive.map((r) => [r.policyname, r.n])), {
    assistant_no_bot: 18, ...(GATE_BUILT ? { connector_gate: 93 } : {}),
    operation_members_no_bot_delete: 1, operation_members_no_bot_insert: 1, operation_members_no_bot_update: 1,
    operations_no_bot_delete: 1, operations_no_bot_insert: 1, operations_no_bot_update: 1,
  });
  const ab = await priv(db, "SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'assistant_no_bot' ORDER BY 1");
  assert.deepEqual(ab.map((r) => r.tablename), [...ASSISTANT_18].sort());
}, { from: withSchema });
await check('C2 / V6 definer functions: anon EXECUTE false; authenticated only on the allow-list; 040 service-only unchanged', async (db) => {
  const defs = await priv(db, `SELECT p.proname, p.oid::regprocedure::text AS sig, pg_get_functiondef(p.oid) AS body, p.proconfig::text AS config,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosecdef ORDER BY 1`);
  const anonExec = defs.filter((f) => f.anon && f.proname !== 'rls_auto_enable').map((f) => f.sig);
  assert.deepEqual(anonExec, [], 'no definer function is executable by anon');
  const allow = new Set([...HELPERS_056, 'is_bot', 'bot_operation_id', ...(GATE_BUILT ? ['connector_gate_open'] : []), ...RPCS, ...GUARDED_6]);
  const authExec = defs.filter((f) => f.auth).map((f) => f.proname);
  assert.deepEqual(authExec.filter((n) => !allow.has(n)), [], 'authenticated executes only allow-listed definer functions');
  assert.deepEqual([...allow].filter((n) => !authExec.includes(n)).sort(), [], 'every allow-listed function is executable');
  // In the fixture only assistant_assert_restore_unfenced of these is SECURITY DEFINER; the lock,
  // billing and cleanup functions are invoker functions. All of them stay without authenticated.
  const svc = await priv(db, `SELECT p.proname, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = ANY($1)`, [SERVICE_ONLY_040]);
  assert.deepEqual(svc.map((f) => f.proname).sort(), [...SERVICE_ONLY_040].sort(), 'the 040 service-only functions exist');
  assert.deepEqual(svc.filter((f) => f.auth).map((f) => f.proname), [], 'and stay without an authenticated grant');
  for (const fn of GUARDED_6) assert.match(defs.find((x) => x.proname === fn).body, /IF public\.is_bot\(\) THEN/, `${fn} carries the guard`);
  for (const fn of ['is_bot', 'bot_operation_id', ...RPCS, 'connector_caller', 'connector_retention_sweep', ...(GATE_BUILT ? ['connector_gate_open'] : [])]) {
    assert.equal(defs.find((x) => x.proname === fn).config, '{"search_path=public, pg_temp"}', `${fn} search_path`);
  }
  const before = Object.fromEntries(catalog059.functions.map((f) => [`${f.proname}(${f.args})`, f]));
  for (const f of await catalog(db).then((c) => c.functions)) {
    const b = before[`${f.proname}(${f.args})`];
    if (b && REPLACED_7.includes(f.proname)) {
      assert.equal(f.config, b.config, `${f.proname}: search_path kept`);
      assert.equal(f.acl, b.acl, `${f.proname}: grants kept`);
      assert.equal(f.prosecdef, b.prosecdef, `${f.proname}: SECURITY DEFINER kept`);
    }
  }
  const gm = (await priv(db, "SELECT pg_get_functiondef('public.guard_operation_member_update()'::regprocedure) AS b"))[0].b;
  assert.ok(gm.includes("IF OLD.role = 'bot' OR NEW.role = 'bot' THEN"), 'guard_operation_member_update carries the bot block (V7)');
  const trig = await priv(db, "SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.operation_members'::regclass AND NOT tgisinternal ORDER BY 1");
  for (const t of ['operation_members_bot_pin', 'operation_members_bot_insert_guard', 'operation_members_connector_follow']) assert.ok(trig.some((r) => r.tgname === t), t);
}, { from: withSchema });
await check('C3 connector_caller and connector_retention_sweep are not executable by authenticated', async (db) => {
  const r = (await priv(db, `SELECT has_function_privilege('authenticated', 'public.connector_caller()', 'EXECUTE') AS caller,
    has_function_privilege('authenticated', 'public.connector_retention_sweep(timestamptz)', 'EXECUTE') AS sweep,
    has_function_privilege('anon', 'public.connector_retention_sweep(timestamptz)', 'EXECUTE') AS anon_sweep,
    has_function_privilege('service_role', 'public.connector_retention_sweep(timestamptz)', 'EXECUTE') AS service_sweep`))[0];
  assert.deepEqual(r, { caller: false, sweep: false, anon_sweep: false, service_sweep: true });
  await botA(db);
  denied(await attempt(db, 'SELECT public.connector_caller()'), 'bot calls connector_caller', /permission denied/);
  denied(await attempt(db, 'SELECT public.connector_retention_sweep()'), 'bot runs the sweep', /permission denied/);
});
await check('C4 the 11 new tables: RLS on, no anon privilege; reviewers and confirm_tokens have no policy of their own', async (db) => {
  for (const t of NEW_TABLES) {
    const [r] = await priv(db, `SELECT c.relrowsecurity AS rls, has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('anon', c.oid, 'INSERT')
      OR has_table_privilege('anon', c.oid, 'UPDATE') OR has_table_privilege('anon', c.oid, 'DELETE') OR has_table_privilege('anon', c.oid, 'TRUNCATE') AS anon
      FROM pg_class c WHERE c.oid = $1::regclass`, [`public.${t}`]);
    assert.deepEqual(r, { rls: true, anon: false }, t);
  }
  const own = await priv(db, "SELECT tablename, policyname FROM pg_policies WHERE tablename IN ('connector_reviewers', 'connector_confirm_tokens') AND policyname <> 'connector_gate'");
  assert.deepEqual(own, []);
  for (const t of ['connector_reviewers', 'connector_confirm_tokens']) {
    assert.equal((await priv(db, "SELECT has_table_privilege('authenticated', $1, 'SELECT') AS s", [`public.${t}`]))[0].s, false, `${t}: no authenticated grant`);
  }
  await as(db, 'authenticated', { user: U.reviewer });
  denied(await attempt(db, 'SELECT * FROM public.connector_reviewers'), 'reviewers table unreadable');
}, { from: withSchema });
await check('C5 / V5 057 invariants: one open INSERT policy (operations); 0 anon-writable tables', async (db) => {
  const open = await priv(db, "SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND cmd = 'INSERT' AND permissive = 'PERMISSIVE' AND (with_check IS NULL OR with_check = 'true')");
  assert.deepEqual(open.map((r) => r.tablename), ['operations']);
  const anonWritable = await privCount(db, `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND (has_table_privilege('anon', c.oid, 'INSERT') OR has_table_privilege('anon', c.oid, 'UPDATE')
      OR has_table_privilege('anon', c.oid, 'DELETE') OR has_table_privilege('anon', c.oid, 'TRUNCATE'))`);
  assert.equal(anonWritable, 0);
  const now = await catalog(db);
  const perm = (c) => c.policies.filter((p) => p.tablename === 'operation_members' && p.permissive === 'PERMISSIVE');
  assert.deepEqual(perm(now), perm(catalog059), 'V9: operation_members permissive policies identical to 059');
  const [v3] = await priv(db, `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'operation_members_role_check'`);
  assert.match(v3.d, /'bot'/);
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM pg_constraint WHERE conname = 'operation_members_bot_shape'"), 1);
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM pg_indexes WHERE indexname = 'operation_members_bot_user_unique'"), 1);
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM public.operation_members WHERE role = 'bot'"), 0, 'V8: 0 bot rows');
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_connections'), 0, 'V8: 0 connections');
  if (GATE_BUILT) assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM connector_private.gate_keys'), 0, 'V8: 0 gate keys (fail closed)');
}, { from: withSchema });
await check('C6 applying 060 twice is safe and leaves the catalog unchanged', async (db) => {
  const once = await catalog(db);
  await apply060(db);
  assert.deepEqual(await catalog(db), once);
}, { from: withSchema });
await check('C7 rollback returns the catalog to the 059 snapshot (stamp 59); refuses while a bot or connection exists', async (db) => {
  await db.exec('RESET ROLE');
  await db.query("INSERT INTO public.operations (id, name, schema_version) VALUES ($1, 'Stamped', 60)", [OPA]);
  await db.exec(rollback060);
  assert.deepEqual(await catalog(db), catalog059);
  assert.deepEqual(await fnMd5s(db), md5Before, 'the 7 replaced functions are back byte for byte');
  assert.equal((await priv(db, 'SELECT schema_version FROM public.operations WHERE id = $1', [OPA]))[0].schema_version, 59);
  const busy = await fixtureDb.clone();
  const r = await attempt(busy, rollback060);
  await busy.exec('ROLLBACK').catch(() => {});
  assert.equal(r.ok, false, 'rollback refuses with bot rows present');
  assert.equal(await privCount(busy, "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'"), 93, 'nothing dropped');
  await busy.close();
}, { from: withSchema });

// ---- §12.5 smoke S1–S8 (people only, no bot; one transaction, rolled back, 0 residue) ------------
await check('S1–S8 smoke with no bot present (rolled back; 0 residue)', async (db) => {
  await db.exec('RESET ROLE');
  for (const id of [U.ownerA, U.teamA, U.stranger]) await db.query('INSERT INTO auth.users (id) VALUES ($1)', [id]);
  await seedFarm(db, OPA, 'Farm A');
  await member(db, M.ownerA, OPA, U.ownerA, 'Owner A', 'owner', EMAIL.ownerA);
  await member(db, M.teamA, OPA, U.teamA, 'Team A', 'team_member', EMAIL.teamA);
  const counts = async () => JSON.stringify(await priv(db, `SELECT (SELECT count(*) FROM public.locations) AS l, (SELECT count(*) FROM public.operation_members) AS m,
    (SELECT count(*) FROM public.connector_calls) AS c, (SELECT count(*) FROM public.operations) AS o`));
  const before = await counts();
  await db.exec('BEGIN');
  // Each statement in a savepoint, so an expected refusal does not abort the smoke transaction.
  const sp = async (run) => {
    await db.exec('SAVEPOINT smoke');
    const r = await run();
    await db.exec(r.ok ? 'RELEASE SAVEPOINT smoke' : 'ROLLBACK TO SAVEPOINT smoke');
    return r;
  };
  await person(db, 'ownerA');
  assert.equal((await sp(() => ins(db, 'locations', { id: ROW(OPA, 70), operation_id: OPA, farm_id: ROW(OPA, 1), name: 'Smoke', type: 'land' }))).ok, true, 'S1 insert');
  assert.equal((await rows(db, 'SELECT name FROM public.locations WHERE id = $1', [ROW(OPA, 70)]))[0].name, 'Smoke', 'S1 read back');
  assert.equal((await sp(() => attempt(db, "UPDATE public.locations SET name = 'Smoke 2' WHERE id = $1", [ROW(OPA, 70)]))).affected, 1, 'S1 update');
  await as(db, 'authenticated', { user: U.stranger, email: EMAIL.stranger });
  denied(await sp(() => ins(db, 'locations', { id: ROW(OPA, 71), operation_id: OPA, farm_id: ROW(OPA, 1), name: 'X', type: 'land' })), 'S2 non-member insert');
  await person(db, 'ownerA');
  assert.equal((await one(db, 'SELECT public.is_bot() AS b')).b, false, 'S3');
  denied(await sp(() => attempt(db, RPC_SQL.connector_begin_call[0])), 'S4', /not-a-connected-assistant/);
  assert.equal((await sp(() => attempt(db, 'SELECT public.claim_pending_invite($1, $2)', [EMAIL.ownerA, U.ownerA]))).ok, true, 'S5 claim_pending_invite');
  assert.equal((await sp(() => attempt(db, 'SELECT public.claim_invite_by_token($1, $2)', [uuid('3', 70), U.ownerA]))).ok, true, 'S5 claim_invite_by_token');
  await as(db, 'anon');
  denied(await sp(() => attempt(db, 'SELECT public.claim_invite_by_token($1, $2)', [uuid('3', 70), U.ownerA])), 'S6 anon claim');
  await person(db, 'ownerA');
  assert.equal((await rows(db, 'SELECT 1 FROM public.connector_connections')).length, 0, 'S7');
  await person(db, 'teamA');
  assert.equal((await rows(db, 'SELECT 1 FROM public.connector_connections')).length, 0, 'S8');
  await db.exec('RESET ROLE; ROLLBACK');
  assert.equal(await counts(), before, '0 residue rows');
}, { from: withSchema });

// ---- report ------------------------------------------------------------------------------------
console.log('INFO assistant_no_bot tables (18, checked against the fixture):', ASSISTANT_18.join(', '));
for (const fn of REPLACED_7) console.log(`INFO md5 ${fn}: before ${md5Before[fn]} after ${md5After[fn]}`);
console.log(`OK ${passed} checks (${results.filter((r) => /^M\d/.test(r)).length} matrix, ${results.filter((r) => /^C\d/.test(r)).length} catalog); connector gate ${GATE_BUILT ? 'built' : 'removed'}`);
for (const db of [fixtureDb, withSchema, base059]) await db.close();
// Clones keep the WASM runtime's handles alive; exit explicitly once every check has passed.
process.exit(0);
