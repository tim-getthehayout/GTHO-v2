// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15 (pgcrypto from its contrib).
// Covers migration 061 (#437 PR B, §14 Q-T3 B, Tim card t1966s7823): farm_settings.
// connector_share_member_names (owner/admin switch, off by default, no backfill) and the
// connector_begin_call members list. Rollback SQL is tests/sql/061-connector-share-member-names-rollback.sql.
// Also checks the connector table catalog (src/features/connector/table-catalog.js) against the
// replayed 001–063 schema (061 fixture plus held 062 and 063). Set CONNECTOR_CATALOG_WRITE=1 to rewrite
// that file from the fixture. Q/I/C checks still run on the 061-only fixture.
//
// Fixture: the 060 harness base (migrations 001–059 replayed as a NOSUPERUSER applier that owns the
// public tables, then 060), the same synthetic farms, people, bots and gate key, then 061.
// T1 additionally applies 062 then 063 so the catalog check covers todos.assign_to_all and
// animal_lactation_periods (catalog 63). 064 is not applied here: it adds no offered table or column.
// T1 is stamp-aware: a committed catalog column staged by a migration above 63 (STAGED_COLUMNS)
// may be absent from this 001-063 schema. Any other catalog difference still fails.
// The fixture helpers below are copied from tests/sql/run-bot-connector-060.mjs, which stays the
// 060 matrix (M1–M27, C1–C7).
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
const migration061 = readFileSync(new URL('061_connector_share_member_names.sql', MIGRATIONS), 'utf8');
const rollback061 = readFileSync(new URL('./061-connector-share-member-names-rollback.sql', import.meta.url), 'utf8');
const migration062 = readFileSync(new URL('062_todo_assign_to_all.sql', MIGRATIONS), 'utf8');
const migration063 = readFileSync(new URL('063_animal_lactation_periods.sql', MIGRATIONS), 'utf8');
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
const { STAGED_COLUMNS } = await import('../../src/data/schema-release.js');
const CATALOG_FILE = new URL('../../src/features/connector/table-catalog.js', import.meta.url);

async function apply061(db) {
  const err = await asApplier(db, migration061);
  if (err) throw new Error(`061 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}
async function apply062(db) {
  const err = await asApplier(db, migration062);
  if (err) throw new Error(`062 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}

async function apply063(db) {
  const err = await asApplier(db, migration063);
  if (err) throw new Error(`063 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}

// ---- build: 001–059, 060, seed (pre-061 rows), 061 ------------------------------------------
const t0 = Date.now();
const base059 = await newDb();
await replayPriorMigrations(base059);
await apply060(base059);
const seeded060 = await base059.clone();
await seed(seeded060);
const catalog060 = await catalog(seeded060);
const fixtureDb = await seeded060.clone();
await apply061(fixtureDb);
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
const one = async (db, sql, params) => (await rows(db, sql, params))[0];
const beginCall = (db) => rows(db, "SELECT public.connector_begin_call('context', '1', '0.1.0', 'who am i', 'who am i', '{}'::jsonb, NULL) AS r").then((r) => r[0].r);
const flag = async (db, op) => (await priv(db, 'SELECT connector_share_member_names AS f FROM public.farm_settings WHERE operation_id = $1 ORDER BY id', [op])).map((r) => r.f);
const setFlag = (db, id, value) => attempt(db, 'UPDATE public.farm_settings SET connector_share_member_names = $2 WHERE id = $1', [id, value]);
const REPLY_060_KEYS = ['call_id', 'allowed', 'refusal', 'farm', 'connection', 'onboarding_session', 'schema_version'].sort();

// ---- Q: the switch --------------------------------------------------------------------------
await check('Q1 column: boolean NOT NULL DEFAULT false; rows written before 061 read false (no backfill); stamp 61', async (db) => {
  const [c] = await priv(db, `SELECT data_type, is_nullable, column_default FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'farm_settings' AND column_name = 'connector_share_member_names'`);
  assert.deepEqual(c, { data_type: 'boolean', is_nullable: 'NO', column_default: 'false' });
  assert.deepEqual(await flag(db, OPA), [false]);
  assert.deepEqual(await flag(db, OPB), [false]);
  assert.deepEqual((await priv(db, 'SELECT DISTINCT schema_version AS v FROM public.operations')).map((r) => r.v), [61]);
});

await check('Q2 off: begin_call reply has exactly the 060 keys and no members', async (db) => {
  await botA(db);
  const r = await beginCall(db);
  assert.equal(r.allowed, true);
  assert.deepEqual(Object.keys(r).sort(), REPLY_060_KEYS);
  assert.equal(r.schema_version, 61);
});

await check('Q3 on (owner): accepted non-bot members only, {user_id, display_name, role}, no email or phone', async (db) => {
  await person(db, 'ownerA');
  const r = await setFlag(db, ROW(OPA, 20), true);
  assert.equal(r.affected, 1, 'owner sets the switch');
  assert.deepEqual(await flag(db, OPA), [true]);
  await botA(db);
  const reply = await beginCall(db);
  assert.deepEqual(Object.keys(reply).sort(), [...REPLY_060_KEYS, 'members'].sort());
  assert.deepEqual(reply.members, [
    { user_id: U.adminA, display_name: 'Admin A', role: 'admin' },
    { user_id: U.ownerA, display_name: 'Owner A', role: 'owner' },
    { user_id: U.teamA, display_name: 'Team A', role: 'team_member' },
  ], 'no pending invite, no farm assistant, no onboarding bot, no other farm');
  for (const m of reply.members) assert.deepEqual(Object.keys(m).sort(), ['display_name', 'role', 'user_id']);
  assert.ok(!JSON.stringify(reply).includes('@example.com'), 'no email in the reply');
  // Farm B stays off and never sees farm A's people.
  await botB(db);
  const b = await beginCall(db);
  assert.equal(b.members, undefined);
  // Turning the switch off omits the key again.
  await person(db, 'ownerA');
  assert.equal((await setFlag(db, ROW(OPA, 20), false)).affected, 1);
  await botA(db);
  assert.deepEqual(Object.keys(await beginCall(db)).sort(), REPLY_060_KEYS);
});

await check('Q10 no bot path to operation_members: with the switch on, a direct select as the bot returns no person row', async (db) => {
  await person(db, 'ownerA');
  await setFlag(db, ROW(OPA, 20), true);
  await botA(db);
  const r = await attempt(db, 'SELECT user_id, role FROM public.operation_members');
  const seen = r.ok ? r.rows : [];
  assert.ok(!seen.some((m) => m.role !== 'bot'), `bot saw people: ${JSON.stringify(seen)}`);
});

await check('Q4 admin may switch; team member change keeps the stored value; unchanged team push passes', async (db) => {
  await person(db, 'adminA');
  assert.equal((await setFlag(db, ROW(OPA, 20), true)).affected, 1);
  assert.deepEqual(await flag(db, OPA), [true]);
  await person(db, 'teamA');
  const off = await setFlag(db, ROW(OPA, 20), false);
  assert.equal(off.ok, true, 'a team member push is not an error (sync safety)');
  assert.deepEqual(await flag(db, OPA), [true], 'team member cannot turn it off');
  const other = await attempt(db, 'UPDATE public.farm_settings SET feed_day_goal = 120, connector_share_member_names = true WHERE id = $1', [ROW(OPA, 20)]);
  assert.equal(other.affected, 1, 'a full-row push with the stored value passes');
  assert.equal((await priv(db, 'SELECT feed_day_goal AS g FROM public.farm_settings WHERE id = $1', [ROW(OPA, 20)]))[0].g, 120);
  await person(db, 'adminA');
  await setFlag(db, ROW(OPA, 20), false);
  await person(db, 'teamA');
  await setFlag(db, ROW(OPA, 20), true);
  assert.deepEqual(await flag(db, OPA), [false], 'team member cannot turn it on');
});

await check('Q5 bot: changing the switch is refused (42501); other farm_settings edits still work and leave it unchanged', async (db) => {
  await botA(db);
  denied(await setFlag(db, ROW(OPA, 20), true), 'bot sets the switch', /connector_share_member_names/);
  const other = await attempt(db, 'UPDATE public.farm_settings SET feed_day_goal = 75 WHERE id = $1', [ROW(OPA, 20)]);
  assert.equal(other.affected, 1, 'farm_settings is farm data for the bot (gate open)');
  assert.deepEqual(await flag(db, OPA), [false]);
  await botA(db, { header: 'wrong-key' });
  deniedOrNone(await setFlag(db, ROW(OPA, 20), true), 'bot, gate closed');
  assert.deepEqual(await flag(db, OPA), [false]);
});

await check('Q6 another farm: owner B and bot B cannot touch farm A; service role can', async (db) => {
  await person(db, 'ownerB');
  deniedOrNone(await setFlag(db, ROW(OPA, 20), true), 'owner B on farm A');
  await botB(db);
  deniedOrNone(await setFlag(db, ROW(OPA, 20), true), 'bot B on farm A');
  assert.deepEqual(await flag(db, OPA), [false]);
  await db.exec('RESET ROLE; SET ROLE service_role');
  assert.equal((await setFlag(db, ROW(OPA, 20), true)).affected, 1, 'service role');
  await db.exec('RESET ROLE');
  assert.deepEqual(await flag(db, OPA), [true]);
});

await check('Q7 inserts: a team member insert with true is stored false; an owner insert keeps true', async (db) => {
  await db.exec('RESET ROLE');
  await db.query("INSERT INTO public.farms (id, operation_id, name) VALUES ($1, $2, 'Second'), ($3, $2, 'Third')", [ROW(OPA, 30), OPA, ROW(OPA, 31)]);
  await person(db, 'teamA');
  assert.equal((await ins(db, 'farm_settings', { id: ROW(OPA, 32), farm_id: ROW(OPA, 30), operation_id: OPA, connector_share_member_names: true })).ok, true);
  await person(db, 'ownerA');
  assert.equal((await ins(db, 'farm_settings', { id: ROW(OPA, 33), farm_id: ROW(OPA, 31), operation_id: OPA, connector_share_member_names: true })).ok, true);
  const got = await priv(db, 'SELECT id, connector_share_member_names AS f FROM public.farm_settings WHERE id = ANY($1) ORDER BY id', [[ROW(OPA, 32), ROW(OPA, 33)]]);
  assert.deepEqual(got.map((r) => r.f), [false, true]);
  await botA(db);
  denied(await ins(db, 'farm_settings', { id: ROW(OPA, 34), farm_id: ROW(OPA, 1), operation_id: OPA, connector_share_member_names: true }), 'bot insert with true');
});

// Design ruling 2026-12-04: on only when every farm_settings row of the operation is on;
// no rows means off. The mixed case (one farm on, one off) must omit members.
await check('Q8 several farms in one operation: members only when every farm_settings row is on (fail closed)', async (db) => {
  await db.exec('RESET ROLE');
  await db.query("INSERT INTO public.farms (id, operation_id, name) VALUES ($1, $2, 'Second')", [ROW(OPA, 30), OPA]);
  await db.query('INSERT INTO public.farm_settings (id, farm_id, operation_id) VALUES ($1, $2, $3)', [ROW(OPA, 32), ROW(OPA, 30), OPA]);
  await person(db, 'ownerA');
  await setFlag(db, ROW(OPA, 20), true);
  await botA(db);
  assert.equal((await beginCall(db)).members, undefined, 'one of two farms on: hidden');
  await person(db, 'ownerA');
  await setFlag(db, ROW(OPA, 32), true);
  await botA(db);
  assert.equal((await beginCall(db)).members.length, 3, 'both on: shown');
  // An operation with no farm_settings row stays off.
  await db.exec('RESET ROLE');
  await db.query('DELETE FROM public.farm_settings WHERE operation_id = $1', [OPA]);
  await botA(db);
  assert.equal((await beginCall(db)).members, undefined, 'no settings row: hidden');
});

await check('Q9 begin_call refusals are unchanged by 061 (people, wrong client, revoked bot, gate closed)', async (db) => {
  await person(db, 'ownerA');
  denied(await attempt(db, "SELECT public.connector_begin_call('context', '1', '1', 'x', 'x', '{}'::jsonb, NULL)"), 'owner', /not-a-connected-assistant/);
  await botA(db, { client: CLIENT.b });
  denied(await attempt(db, "SELECT public.connector_begin_call('context', '1', '1', 'x', 'x', '{}'::jsonb, NULL)"), 'wrong client', /wrong-client/);
  await as(db, 'authenticated', { user: U.botC, client: CLIENT.c, header: GATE_KEY });
  denied(await attempt(db, "SELECT public.connector_begin_call('context', '1', '1', 'x', 'x', '{}'::jsonb, NULL)"), 'revoked bot C');
  if (GATE_BUILT) {
    await botA(db, { header: 'wrong-key' });
    denied(await attempt(db, "SELECT public.connector_begin_call('context', '1', '1', 'x', 'x', '{}'::jsonb, NULL)"), 'gate closed', /connector-gate-closed/);
  }
});

// ---- C: catalog --------------------------------------------------------------------------------
// Tim t1979s7875 / Design review of #605: 061 drops the one-assistant unique index.
await check('I1 two active Farm Assistants on one farm succeed; a duplicate label is refused', async (db) => {
  const gone = await priv(db, "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'connector_connections_farm_assistant_unique'");
  assert.deepEqual(gone, [], '061 dropped connector_connections_farm_assistant_unique');
  const bot2 = uuid('1', 15), mem2 = uuid('2', 12), conn2 = uuid('4', 7);
  await db.exec('RESET ROLE');
  await db.query('INSERT INTO auth.users (id) VALUES ($1)', [bot2]);
  await provisionBot(db, { conn: conn2, op: OPA, botUser: bot2, memberId: mem2, client: CLIENT.a, label: 'Second assistant', createdBy: U.ownerA });
  const live = await priv(db, `SELECT label FROM public.connector_connections
    WHERE operation_id = $1 AND kind = 'farm_assistant' AND revoked_at IS NULL ORDER BY label`, [OPA]);
  assert.deepEqual(live.map((r) => r.label), ['Farm A assistant', 'Second assistant']);
  const bot3 = uuid('1', 16), conn3 = uuid('4', 8);
  await db.query('INSERT INTO auth.users (id) VALUES ($1)', [bot3]);
  await db.exec('SET ROLE service_role');
  const dup = await attempt(db, `INSERT INTO public.connector_connections (id, operation_id, kind, bot_user_id, oauth_client_id, client, label, created_by)
    VALUES ($1, $2, 'farm_assistant', $3, $4, 'grok_bot', 'second assistant', $5)`, [conn3, OPA, bot3, CLIENT.a, U.ownerA]);
  await db.exec('RESET ROLE');
  assert.equal(dup.ok, false, 'duplicate label must be refused');
  assert.equal(dup.code, '23505', `expected unique_violation, got ${dup.code} ${dup.message}`);
});

await check('I2 rollback refuses while a farm has more than one active Farm Assistant', async (db) => {
  const bot2 = uuid('1', 15), mem2 = uuid('2', 12), conn2 = uuid('4', 7);
  await db.exec('RESET ROLE');
  await db.query('INSERT INTO auth.users (id) VALUES ($1)', [bot2]);
  await provisionBot(db, { conn: conn2, op: OPA, botUser: bot2, memberId: mem2, client: CLIENT.a, label: 'Second assistant', createdBy: U.ownerA });
  const err = await asApplier(db, rollback061);
  assert.ok(err, 'rollback must refuse');
  assert.match(err.message, /more than one active Farm Assistant/);
  // The failed rollback is one transaction; 061 state (column + no unique index) stays.
  const [col] = await priv(db, `SELECT 1 AS ok FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'farm_settings' AND column_name = 'connector_share_member_names'`);
  assert.ok(col, 'column still present after refused rollback');
  const gone = await priv(db, "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'connector_connections_farm_assistant_unique'");
  assert.deepEqual(gone, [], 'unique index stays dropped after refused rollback');
  assert.deepEqual((await priv(db, 'SELECT DISTINCT schema_version AS v FROM public.operations')).map((r) => r.v), [61]);
});

await check('I3 rollback with one active Farm Assistant recreates the 060 unique index', async (db) => {
  const expected = catalog060.indexes.find((i) => i.indexname === 'connector_connections_farm_assistant_unique');
  assert.ok(expected, '060 catalog includes the unique index');
  const before = await priv(db, "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'connector_connections_farm_assistant_unique'");
  assert.deepEqual(before, [], 'index is absent under 061');
  const err = await asApplier(db, rollback061);
  if (err) throw err;
  const after = await priv(db, "SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'connector_connections_farm_assistant_unique'");
  assert.deepEqual(after, [expected], 'recreated index matches the 060 definition');
  assert.deepEqual((await priv(db, 'SELECT DISTINCT schema_version AS v FROM public.operations')).map((r) => r.v), [60]);
});

await check('C1 connector_gate restrictive on every public table (93 of 93); no table added by 061', async (db) => {
  const [t] = await priv(db, "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'");
  assert.equal(t.n, 93);
  const [g] = await priv(db, "SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public' AND policyname = 'connector_gate' AND permissive = 'RESTRICTIVE'");
  assert.equal(g.n, GATE_BUILT ? 93 : 0);
});

await check('C2 grants: begin_call keeps anon false / authenticated true; the guard is not SECURITY DEFINER and not executable by authenticated', async (db) => {
  const [b] = await priv(db, `SELECT has_function_privilege('anon', 'public.connector_begin_call(text, text, text, text, text, jsonb, uuid)', 'EXECUTE') AS anon,
    has_function_privilege('authenticated', 'public.connector_begin_call(text, text, text, text, text, jsonb, uuid)', 'EXECUTE') AS auth,
    (SELECT prosecdef FROM pg_proc WHERE proname = 'connector_begin_call') AS def`);
  assert.deepEqual(b, { anon: false, auth: true, def: true });
  const [g] = await priv(db, `SELECT prosecdef AS def, has_function_privilege('authenticated', 'public.guard_farm_settings_connector_share()', 'EXECUTE') AS auth,
    has_function_privilege('anon', 'public.guard_farm_settings_connector_share()', 'EXECUTE') AS anon
    FROM pg_proc WHERE proname = 'guard_farm_settings_connector_share'`);
  assert.deepEqual(g, { def: false, auth: false, anon: false });
  const defs060 = catalog060.functions.filter((f) => f.prosecdef).map((f) => `${f.proname}(${f.args}) ${f.acl}`);
  const defs061 = (await catalog(db)).functions.filter((f) => f.prosecdef).map((f) => `${f.proname}(${f.args}) ${f.acl}`);
  assert.deepEqual(defs061, defs060, 'the SECURITY DEFINER set and its grants are unchanged');
});

await check('C3 applying 061 twice is safe and leaves the catalog unchanged', async (db) => {
  const before = await catalog(db);
  await apply061(db);
  assert.deepEqual(await catalog(db), before);
});

await check('C4 rollback returns the catalog to the 060 snapshot (stamp 60)', async (db) => {
  const err = await asApplier(db, rollback061);
  if (err) throw err;
  const after = await catalog(db);
  for (const key of Object.keys(catalog060)) assert.deepEqual(after[key], catalog060[key], `catalog.${key} matches 060`);
  assert.deepEqual((await priv(db, 'SELECT DISTINCT schema_version AS v FROM public.operations')).map((r) => r.v), [60]);
});

// ---- T: connector table catalog (src/features/connector/table-catalog.js) -------------------------
await check('T1 the committed connector table catalog matches the 001–063 schema', async (db) => {
  await apply062(db);
  await apply063(db);
  const cols = await priv(db, `SELECT c.table_name AS t, c.column_name AS c, c.udt_name AS ty, c.is_nullable AS n, c.column_default IS NOT NULL AS d
    FROM information_schema.columns c JOIN pg_tables p ON p.tablename = c.table_name AND p.schemaname = 'public'
    WHERE c.table_schema = 'public' ORDER BY c.table_name, c.ordinal_position`);
  const byTable = {};
  for (const r of cols) (byTable[r.t] ??= []).push([r.c, r.ty, r.n === 'YES', r.d]);
  const offered = Object.keys(byTable).filter((t) => isOfferedTable(t, byTable[t].map((c) => c[0]))).sort();
  const live = Object.fromEntries(offered.map((t) => [t, byTable[t]]));
  if (process.env.CONNECTOR_CATALOG_WRITE === '1') {
    const { writeFileSync } = await import('node:fs');
    const lines = offered.map((t) => `  ${t}: [\n${live[t].map((c) => `    ${JSON.stringify(c)},`).join('\n')}\n  ],`);
    writeFileSync(CATALOG_FILE, `/**
 * @file GENERATED by tests/sql/run-connector-share-members-061.mjs (CONNECTOR_CATALOG_WRITE=1) from
 * migrations 001–063. Do not edit by hand; the harness fails when this file and the schema differ.
 * The tables the farm connector offers (table-rules.js) and their columns, in table order:
 * [column, postgres type, nullable, has a database default].
 */
export const CATALOG_SCHEMA_VERSION = 63;

export const TABLE_COLUMNS = {
${lines.join('\n')}
};
`);
    console.log(`INFO wrote ${offered.length} tables to src/features/connector/table-catalog.js`);
  }
  const { TABLE_COLUMNS, CATALOG_SCHEMA_VERSION } = await import(`${CATALOG_FILE.href}?t=${Date.now()}`);
  assert.equal(CATALOG_SCHEMA_VERSION, 63);
  // Stamp-aware comparison. The fixture schema is 001-063, so a catalog column whose
  // STAGED_COLUMNS version is above 63 is not in it yet and is left out of the comparison.
  // Columns with no staged version, or staged at or below 63, are compared exactly.
  const CATALOG_FIXTURE_SCHEMA = 63;
  const stagedVersion = (table, column) => {
    const versions = Object.entries(STAGED_COLUMNS)
      .filter(([, tables]) => (tables[table] || []).includes(column))
      .map(([version]) => Number(version));
    return versions.length ? Math.max(...versions) : null;
  };
  const catalogAtFixtureSchema = (columns) => Object.fromEntries(Object.entries(columns).map(([table, cols]) => [
    table,
    cols.filter(([column]) => {
      const version = stagedVersion(table, column);
      return version === null || version <= CATALOG_FIXTURE_SCHEMA;
    }),
  ]));
  const catalogMatchesFixture = (columns) => {
    try {
      assert.deepEqual(catalogAtFixtureSchema(columns), live);
      return true;
    } catch (error) {
      if (error?.code === 'ERR_ASSERTION') return false;
      throw error;
    }
  };
  assert.ok(catalogMatchesFixture(TABLE_COLUMNS), 'regenerate with CONNECTOR_CATALOG_WRITE=1 after a schema change');
  const withExtraColumn = (column) => ({
    ...TABLE_COLUMNS,
    paddock_observations: [...TABLE_COLUMNS.paddock_observations, [column, 'numeric', true, false]],
  });
  assert.equal(catalogMatchesFixture(withExtraColumn('unstamped_fixture_column')), false,
    'an unstamped extra catalog column must fail the catalog check');
  assert.ok(stagedVersion('todos', 'assign_to_all') !== null && stagedVersion('todos', 'assign_to_all') <= CATALOG_FIXTURE_SCHEMA,
    'todos.assign_to_all is staged at or below the fixture schema');
  assert.equal(catalogMatchesFixture({
    ...TABLE_COLUMNS,
    todos: [...TABLE_COLUMNS.todos, ['assign_to_all', 'boolean', true, false]],
  }), false, 'an extra catalog column stamped at or below the fixture schema must fail the catalog check');
  assert.equal(offered.length, 62, '61 farm-data tables plus operations (read-only)');
  for (const t of ['operation_members', 'user_preferences', 'release_notes', 'app_logs', 'connector_calls', 'assistant_conversations']) {
    assert.ok(!offered.includes(t), `${t} is never offered`);
  }
  assert.ok(offered.includes('animal_lactation_periods'), 'animal_lactation_periods is offered (063)');
  assert.deepEqual(
    live.animal_lactation_periods.map((c) => c[0]),
    ['id', 'operation_id', 'animal_id', 'head_count', 'start_date', 'end_date', 'calved_on', 'notes', 'created_at', 'updated_at'],
    'animal_lactation_periods exposes its ten columns',
  );
  const archivable = offered.filter((t) => live[t].some((c) => ARCHIVE_COLUMNS.includes(c[0])));
  assert.ok(!archivable.includes('animal_lactation_periods'), 'animal_lactation_periods is not archivable');
  console.log(`INFO offered tables: ${offered.length}; archivable: ${archivable.length} (${archivable.join(', ')})`);
});

// ---- report ------------------------------------------------------------------------------------
console.log(`OK ${passed} checks (${results.filter((r) => /^Q\d/.test(r)).length} switch, ${results.filter((r) => /^I\d/.test(r)).length} assistants, ${results.filter((r) => /^C\d/.test(r)).length} catalog, ${results.filter((r) => /^T\d/.test(r)).length} table catalog); connector gate ${GATE_BUILT ? 'built' : 'removed'}`);
for (const db of [fixtureDb, seeded060, base059]) await db.close();
process.exit(0);
