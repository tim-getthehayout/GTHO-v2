// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15 (pgcrypto from its contrib).
// Covers migration 066 (#437 P6f, guided-setup lifecycle): the three tables, their guards (EXECUTE
// FUNCTION triggers), RLS (members read, owners write, bots/anon/strangers nothing), the
// connector_onboarding_live policy on every public base table (AGENTS.md rule 6d), the three audit
// actions, the read-only pre-check, the rollback, and the Q-L3 A backfill (L10).
// Brief: session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md §7 and the SQL appendix
// session_briefs/ONBOARDING_SETUP_LIFECYCLE_066_SQL_2026-12-08.md (copied verbatim).
// Fixtures: the 065 harness chain (copied below). "empty066" is 001–065 with no farms, then 066, then
// the 065 seed (so lifecycle rows are written by the checks themselves); "seeded065" is the 065
// fixture (farms seeded before 061), used for the pre-check and the backfill (L10).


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
const migration065 = readFileSync(new URL('065_onboarding_pr_d.sql', MIGRATIONS), 'utf8');
const rollback065 = readFileSync(new URL('./065-onboarding-pr-d-rollback.sql', import.meta.url), 'utf8');
const precheck065 = readFileSync(new URL('./065-onboarding-pr-d-precheck.sql', import.meta.url), 'utf8');
const migration066 = readFileSync(new URL('066_setup_lifecycle.sql', MIGRATIONS), 'utf8');
const rollback066 = readFileSync(new URL('./066-setup-lifecycle-rollback.sql', import.meta.url), 'utf8');
const precheck066 = readFileSync(new URL('./066-setup-lifecycle-precheck.sql', import.meta.url), 'utf8');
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

async function apply065(db) {
  const err = await asApplier(db, migration065);
  if (err) throw new Error(`065 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`);
}

// ---- 065 markers ----------------------------------------------------------------------------
for (const marker of [
  'BEGIN;', 'COMMIT;', 'WRITTEN ONLY / NOT APPLIED',
  "CHECK (row_count BETWEEN 1 AND 200 OR (tool = 'bulk_insert' AND row_count BETWEEN 1 AND 400))",
  "(tool = 'bulk_insert' AND octet_length(payload::text) <= 1048576)",
  'ADD COLUMN IF NOT EXISTS source_document text',
  'CREATE OR REPLACE FUNCTION public.connector_session_live()',
  'CREATE OR REPLACE FUNCTION public.connector_commit_token(p_commit_call_id uuid)',
  'jsonb_populate_recordset',
  '>>> CONNECTOR ONBOARDING LIVE >>>', '<<< END CONNECTOR ONBOARDING LIVE <<<',
  'ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES public.onboarding_sessions(id)',
  'CREATE POLICY assistant_conversations_onboarding_owner_insert', 'CREATE POLICY assistant_conversations_onboarding_owner_update',
  'CREATE POLICY assistant_transcript_turns_onboarding_owner_insert', 'CREATE POLICY assistant_transcript_turns_onboarding_owner_update',
  'CREATE OR REPLACE FUNCTION public.connector_preview_page(p_preview_id text, p_page integer)',
  'ADD COLUMN IF NOT EXISTS preview_handle_hash text', 'ADD COLUMN IF NOT EXISTS preview_markers jsonb',
  'p_source_document text DEFAULT NULL, p_preview_markers jsonb DEFAULT NULL)',
  'DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb, text);',
  'CREATE OR REPLACE FUNCTION public.connector_consume_confirm_token(',
  "WHERE t.token_hash = v_hash AND t.preview_handle_hash IS NULL",
  "'access_changed','assignee_left','onboarding_extended'",
  'UPDATE public.operations SET schema_version = 65 WHERE schema_version < 65;',
  "IF p_purpose = 'onboarding' THEN RAISE EXCEPTION 'billing-purpose-reserved'; END IF;",
  'CREATE OR REPLACE FUNCTION public.assistant_onboarding_reserve(p_operation uuid, p_session uuid, p_request text,',
  'CREATE OR REPLACE FUNCTION public.assistant_onboarding_month_requests(p_timezone text)',
  "ON public.assistant_billing_reservations (created_at) WHERE purpose = 'onboarding';",
]) assert.ok(migration065.includes(marker), `065 SQL must contain "${marker}"`);
assert.ok(!/CREATE TABLE/i.test(migration065), '065 adds no table');
assert.ok(!/cron\.schedule/i.test(migration065), '065 registers no scheduled job (G2 is in the function)');
for (const marker of [
  'BEGIN;', 'COMMIT;', 'unexpired unconsumed confirm token exists', 'over the 064 caps',
  'DROP FUNCTION IF EXISTS public.connector_session_live()', 'DROP COLUMN IF EXISTS session_id',
  'DROP POLICY IF EXISTS assistant_transcript_turns_onboarding_owner_update',
  'WHERE schema_version = 65',
  'DROP FUNCTION IF EXISTS public.connector_preview_page(text, integer)', 'an onboarding_extended audit row exists',
  'DROP COLUMN IF EXISTS preview_handle_hash', 'DROP COLUMN IF EXISTS preview_markers',
  '-- 064 connector_consume_confirm_token (found by the token only).',
  'DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb, text, jsonb);',
  'DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb, text);',
  'DROP FUNCTION IF EXISTS public.assistant_onboarding_reserve(uuid, uuid, text, integer, integer, integer);',
  'DROP FUNCTION IF EXISTS public.assistant_onboarding_month_requests(text);',
  'DROP INDEX IF EXISTS public.assistant_billing_reservations_onboarding_idx;',
  '-- 040 assistant_billing_reserve (verbatim body).',
]) assert.ok(rollback065.includes(marker), `065 rollback must contain "${marker}"`);

async function apply066(db) {
  const err = await asApplier(db, migration066);
  if (err) throw Object.assign(new Error(`066 apply failed: ${err.code} ${err.message}${err.where ? ` (${err.where})` : ''}`), { code: sqlState(err) });
}

// ---- 066 markers ----------------------------------------------------------------------------
for (const marker of [
  'BEGIN;', 'COMMIT;', "FILE ONLY until Tim's apply card",
  'FOR EACH ROW EXECUTE FUNCTION public.operation_setup_guard();',
  'FOR EACH ROW EXECUTE FUNCTION public.operation_setup_items_guard();',
  "'setup_finished','setup_dismissed','setup_reopened'",
  'UPDATE public.operations SET schema_version = 66 WHERE schema_version < 66;',
]) assert.ok(migration066.includes(marker), `066 SQL must contain "${marker}"`);
for (const marker of ['BEGIN;', 'COMMIT;', 'DROP TABLE IF EXISTS public.operation_setup;', 'WHERE schema_version = 66;']) {
  assert.ok(rollback066.includes(marker), `066 rollback must contain "${marker}"`);
}
const SETUP_TABLES = ['operation_setup', 'operation_setup_items', 'operation_setup_cutover'];
const ACTIONS_065 = ['provision', 'reuse', 'approve', 'approve_failed', 'refused', 'disconnect', 'auth_revoked',
  'owner_left', 'member_removed', 'onboarding_start', 'onboarding_end', 'onboarding_expired',
  'access_changed', 'assignee_left', 'onboarding_extended'];
const ACTIONS_066 = [...ACTIONS_065, 'setup_finished', 'setup_dismissed', 'setup_reopened'];

// ---- build ----------------------------------------------------------------------------------
const t0 = Date.now();
const base059 = await newDb();
await replayPriorMigrations(base059);
await apply060(base059);
// Empty chain: 061–065 with no farms, then 066 (the backfill inserts nothing), then the seed.
const empty065 = await base059.clone();
await apply061(empty065);
await applyHeldAfter061(empty065);
await apply064(empty065);
await apply065(empty065);
const catalogPre066 = await catalog(empty065);
const empty066 = await empty065.clone();
let executeFunctionError = null;
try { await apply066(empty066); } catch (err) { executeFunctionError = err; }
if (executeFunctionError) throw executeFunctionError;
const catalog066 = await catalog(empty066);
const lifecycleDb = await empty066.clone();
await seed(lifecycleDb);
await pinFixtureAccessLevels(lifecycleDb);
// The 065 fixture: farms seeded before 061, then 061–065 (pre-check and backfill).
const seeded065 = await base059.clone();
await seed(seeded065);
await apply061(seeded065);
await applyHeldAfter061(seeded065);
await apply064(seeded065);
await pinFixtureAccessLevels(seeded065);
await apply065(seeded065);
console.log(`INFO fixtures built in ${Math.round((Date.now() - t0) / 1000)} s; 062 ${migration062 ? 'applied' : 'absent'}; 063 ${migration063 ? 'applied' : 'absent'}`);

const failures = [];
async function check(name, work, { from = lifecycleDb } = {}) {
  const db = await from.clone();
  try {
    await work(db);
    passed++;
    results.push(name);
    console.log(`PASS ${name}`);
  } catch (err) {
    failures.push(name);
    console.error(`FAIL ${name}\n  ${err.message}`);
  } finally {
    await db.close();
  }
}
const one = async (db, sql, params) => (await rows(db, sql, params))[0];
const asService = async (db) => { await db.exec('RESET ROLE; SET ROLE service_role'); await db.query("SELECT set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false)"); };
const setupRow = (db, op) => priv(db, 'SELECT * FROM public.operation_setup WHERE operation_id = $1', [op]);

// ---- catalog --------------------------------------------------------------------------------
await check('E1 066 applies whole (EXECUTE FUNCTION accepted); two triggers; one cutover row; nothing else written', async (db) => {
  const trg = await priv(db, `SELECT c.relname, pg_get_triggerdef(t.oid) AS def FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relname = ANY($1) AND NOT t.tgisinternal ORDER BY 1`, [SETUP_TABLES]);
  assert.deepEqual(trg.map((t) => t.relname), ['operation_setup', 'operation_setup_items']);
  for (const t of trg) assert.match(t.def, /BEFORE INSERT OR (DELETE OR UPDATE|UPDATE) ON public\.\w+ FOR EACH ROW EXECUTE FUNCTION (public\.)?operation_setup(_items)?_guard\(\)/);
  assert.equal((await priv(db, 'SELECT count(*)::int AS n FROM public.operation_setup_cutover'))[0].n, 1);
  assert.equal((await priv(db, 'SELECT count(*)::int AS n FROM public.operation_setup'))[0].n, 0, 'no farms before the seed: the backfill inserts nothing');
}, { from: empty066 });

await check('C1 every public base table has the connector_onboarding_live restrictive policy; 066 adds exactly three tables', async (db) => {
  const [t] = await priv(db, "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'");
  assert.equal(t.n, PUBLIC_TABLE_COUNT + 3);
  const missing = await priv(db, `SELECT t.tablename FROM pg_tables t WHERE t.schemaname = 'public' AND NOT EXISTS (
    SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.tablename
      AND p.policyname = 'connector_onboarding_live' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL')`);
  assert.deepEqual(missing, []);
  const added = catalog066.tables.filter((x) => x.nspname === 'public' && !catalogPre066.tables.some((y) => y.relname === x.relname)).map((x) => x.relname).sort();
  assert.deepEqual(added, [...SETUP_TABLES].sort());
  for (const x of catalog066.tables.filter((x) => SETUP_TABLES.includes(x.relname))) assert.equal(x.relrowsecurity, true, `${x.relname} has RLS on`);
});

await check('C2 guards: SECURITY DEFINER, fixed search_path, no EXECUTE for anon or authenticated', async (db) => {
  const fns = await priv(db, `SELECT p.proname, p.prosecdef, p.proconfig::text AS config,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'operation_setup%' ORDER BY 1`);
  assert.deepEqual(fns.map((f) => f.proname), ['operation_setup_guard', 'operation_setup_items_guard']);
  for (const f of fns) {
    assert.equal(f.prosecdef, true);
    assert.equal(f.config, '{"search_path=public, pg_temp"}');
    assert.equal(f.anon, false);
    assert.equal(f.auth, false);
  }
});

await check('C3 grants: authenticated S/I/U on operation_setup (no DELETE), S/I/U/D on items, nothing on cutover; anon nothing', async (db) => {
  const priv3 = async (role, table, p) => (await priv(db, 'SELECT has_table_privilege($1, $2, $3) AS ok', [role, `public.${table}`, p]))[0].ok;
  for (const p of ['SELECT', 'INSERT', 'UPDATE']) assert.equal(await priv3('authenticated', 'operation_setup', p), true, p);
  assert.equal(await priv3('authenticated', 'operation_setup', 'DELETE'), false);
  for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) assert.equal(await priv3('authenticated', 'operation_setup_items', p), true, p);
  for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) assert.equal(await priv3('authenticated', 'operation_setup_cutover', p), false, p);
  for (const t of SETUP_TABLES) for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) assert.equal(await priv3('anon', t, p), false, `anon ${t} ${p}`);
});

await check('C4 applying 066 twice is safe and leaves the catalog unchanged', async (db) => {
  await apply066(db);
  assert.deepEqual(await catalog(db), catalog066);
}, { from: empty066 });

await check('C5 the audit CHECK allows the 065 list plus setup_finished, setup_dismissed, setup_reopened', async (db) => {
  const [{ def }] = await priv(db, "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'connector_audit_events_action_check'");
  assert.deepEqual([...def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]), ACTIONS_066);
  await asService(db);
  for (const action of ['setup_finished', 'setup_dismissed', 'setup_reopened']) {
    await db.query("INSERT INTO public.connector_audit_events (operation_id, connection_id, actor_user_id, action, client) VALUES ($1, NULL, $2, $3, 'gtho_hosted')", [OPA, U.ownerA, action]);
  }
  const bad = await attempt(db, "INSERT INTO public.connector_audit_events (operation_id, actor_user_id, action, client) VALUES ($1, $2, 'setup_bogus', 'gtho_hosted')", [OPA, U.ownerA]);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, '23514');
});

// ---- RLS and guards -------------------------------------------------------------------------
await check('R1 an owner inserts the not_started row; members of that farm read it; others, bots and anon see nothing', async (db) => {
  await person(db, 'ownerA');
  const ins1 = await ins(db, 'operation_setup', { operation_id: OPA, status: 'not_started', status_changed_by: U.ownerA });
  assert.ok(ins1.ok, ins1.message);
  for (const who of ['ownerA', 'adminA', 'teamA']) {
    await person(db, who);
    assert.deepEqual((await rows(db, 'SELECT operation_id, status FROM public.operation_setup')).map((r) => [r.operation_id, r.status]), [[OPA, 'not_started']], who);
  }
  for (const who of ['ownerB', 'adminB', 'stranger']) {
    await person(db, who);
    assert.deepEqual(await rows(db, 'SELECT operation_id FROM public.operation_setup'), [], who);
  }
  await botA(db);
  assert.deepEqual(await rows(db, 'SELECT operation_id FROM public.operation_setup'), [], 'a farm assistant reads nothing');
  await as(db, 'anon');
  denied(await attempt(db, 'SELECT * FROM public.operation_setup'), 'anon select');
  denied(await attempt(db, 'SELECT * FROM public.operation_setup_items'), 'anon select items');
});

await check('R2 admins, team members, bots and other-farm owners cannot insert a lifecycle row', async (db) => {
  for (const who of ['adminA', 'teamA', 'ownerB']) {
    await person(db, who);
    denied(await ins(db, 'operation_setup', { operation_id: OPA }), `${who} insert`);
  }
  await botA(db);
  denied(await ins(db, 'operation_setup', { operation_id: OPA }), 'bot insert');
  assert.deepEqual(await setupRow(db, OPA), []);
});

await check('R3 owner transitions follow the guard; status_changed_at is stamped; invalid ones raise setup-transition-invalid', async (db) => {
  await person(db, 'ownerA');
  assert.ok((await ins(db, 'operation_setup', { operation_id: OPA })).ok);
  await priv(db, "UPDATE public.operation_setup SET status_changed_at = now() - interval '1 day', updated_at = now() - interval '1 day'");
  await person(db, 'ownerA');
  const bad1 = await attempt(db, "UPDATE public.operation_setup SET status = 'completed', completed_at = now(), completed_by = $1 WHERE operation_id = $2", [U.ownerA, OPA]);
  assert.equal(bad1.code, 'P0001');
  assert.match(bad1.message, /setup-transition-invalid/);
  const up = await attempt(db, "UPDATE public.operation_setup SET status = 'in_progress' WHERE operation_id = $1 RETURNING status_changed_at > now() - interval '1 minute' AS fresh", [OPA]);
  assert.deepEqual(up.rows, [{ fresh: true }]);
  assert.equal((await attempt(db, "UPDATE public.operation_setup SET status = 'not_started' WHERE operation_id = $1", [OPA])).code, 'P0001');
  assert.ok((await attempt(db, "UPDATE public.operation_setup SET status = 'completed', completed_at = now(), completed_by = $1 WHERE operation_id = $2", [U.ownerA, OPA])).ok);
  assert.equal((await attempt(db, "UPDATE public.operation_setup SET status = 'dismissed', dismissed_at = now(), dismissed_by = $1 WHERE operation_id = $2", [U.ownerA, OPA])).code, 'P0001');
  assert.ok((await attempt(db, "UPDATE public.operation_setup SET status = 'in_progress' WHERE operation_id = $1", [OPA])).ok, 'Reopen: completed -> in_progress');
  assert.ok((await attempt(db, "UPDATE public.operation_setup SET status = 'dismissed', dismissed_at = now(), dismissed_by = $1 WHERE operation_id = $2", [U.ownerA, OPA])).ok);
  assert.ok((await attempt(db, "UPDATE public.operation_setup SET status = 'in_progress' WHERE operation_id = $1", [OPA])).ok, 'Reopen: dismissed -> in_progress');
  const pair = await attempt(db, 'UPDATE public.operation_setup SET completed_by = NULL WHERE operation_id = $1', [OPA]);
  assert.equal(pair.code, '23514', 'completed_at needs completed_by');
  denied(await attempt(db, 'DELETE FROM public.operation_setup WHERE operation_id = $1', [OPA]), 'owner delete (no grant)');
  assert.equal((await setupRow(db, OPA))[0].status, 'in_progress');
});

await check('R4 admins and team members cannot change status; an operation id cannot move', async (db) => {
  await person(db, 'ownerA');
  assert.ok((await ins(db, 'operation_setup', { operation_id: OPA })).ok);
  for (const who of ['adminA', 'teamA', 'ownerB']) {
    await person(db, who);
    deniedOrNone(await attempt(db, "UPDATE public.operation_setup SET status = 'dismissed', dismissed_at = now(), dismissed_by = $1 WHERE operation_id = $2", [U[who], OPA]), who);
  }
  await person(db, 'ownerA');
  const moved = await attempt(db, 'UPDATE public.operation_setup SET operation_id = $1 WHERE operation_id = $2', [OPB, OPA]);
  assert.equal(moved.ok, false);
  assert.equal((await setupRow(db, OPA))[0].status, 'not_started');
});

await check('R5 the server (service_role, no JWT subject) writes any farm; the transition rule still holds', async (db) => {
  await asService(db);
  await db.query('INSERT INTO public.operation_setup (operation_id) VALUES ($1)', [OPB]);
  assert.equal((await attempt(db, "UPDATE public.operation_setup SET status = 'completed', completed_at = now(), completed_by = $1 WHERE operation_id = $2", [U.ownerB, OPB])).code, 'P0001');
  await db.query("UPDATE public.operation_setup SET status = 'dismissed', dismissed_at = now(), dismissed_by = $1 WHERE operation_id = $2", [U.ownerB, OPB]);
  assert.deepEqual((await rows(db, 'SELECT cutover_at IS NOT NULL AS ok FROM public.operation_setup_cutover')), [{ ok: true }]);
  await person(db, 'ownerA');
  denied(await attempt(db, 'SELECT * FROM public.operation_setup_cutover'), 'owner reads cutover');
});

await check('R6 items: an owner upserts and deletes; members read; others cannot write; unknown items and "untouched" are refused', async (db) => {
  await person(db, 'ownerA');
  assert.ok((await ins(db, 'operation_setup_items', { operation_id: OPA, item_id: 'grazing', state: 'answered', updated_by: U.ownerA })).ok);
  const up = await attempt(db, `INSERT INTO public.operation_setup_items (operation_id, item_id, state, updated_by) VALUES ($1, 'grazing', 'skipped', $2)
    ON CONFLICT (operation_id, item_id) DO UPDATE SET state = EXCLUDED.state, updated_by = EXCLUDED.updated_by`, [OPA, U.ownerA]);
  assert.ok(up.ok, up.message);
  assert.equal((await attempt(db, "INSERT INTO public.operation_setup_items (operation_id, item_id, state) VALUES ($1, 'weather', 'answered')", [OPA])).code, '23514');
  assert.equal((await attempt(db, "INSERT INTO public.operation_setup_items (operation_id, item_id, state) VALUES ($1, 'season', 'untouched')", [OPA])).code, '23514');
  assert.ok((await ins(db, 'operation_setup_items', { operation_id: OPA, item_id: 'animals', state: 'skipped' })).ok);
  for (const who of ['adminA', 'teamA']) {
    await person(db, who);
    assert.deepEqual((await rows(db, 'SELECT item_id, state FROM public.operation_setup_items ORDER BY item_id')).map((r) => `${r.item_id}:${r.state}`), ['animals:skipped', 'grazing:skipped'], who);
    denied(await ins(db, 'operation_setup_items', { operation_id: OPA, item_id: 'season', state: 'answered' }), `${who} insert`);
    deniedOrNone(await attempt(db, 'DELETE FROM public.operation_setup_items WHERE operation_id = $1', [OPA]), `${who} delete`);
  }
  await botA(db);
  denied(await ins(db, 'operation_setup_items', { operation_id: OPA, item_id: 'season', state: 'answered' }), 'bot insert');
  assert.deepEqual(await rows(db, 'SELECT * FROM public.operation_setup_items'), [], 'bot reads nothing');
  await person(db, 'ownerA');
  const del = await attempt(db, "DELETE FROM public.operation_setup_items WHERE operation_id = $1 AND item_id = 'animals'", [OPA]);
  assert.equal(del.affected, 1, 'untouched = delete');
  assert.equal((await priv(db, 'SELECT count(*)::int AS n FROM public.operation_setup_items'))[0].n, 1);
});

await check('L13 farm A and farm B owners, interleaved, only ever read and write their own farm', async (db) => {
  const steps = [
    ['ownerA', "INSERT INTO public.operation_setup (operation_id) VALUES ($1)", [OPA]],
    ['ownerB', "INSERT INTO public.operation_setup (operation_id) VALUES ($1)", [OPB]],
    ['ownerA', "INSERT INTO public.operation_setup_items (operation_id, item_id, state) VALUES ($1, 'groups', 'skipped')", [OPA]],
    ['ownerB', "UPDATE public.operation_setup SET status = 'dismissed', dismissed_at = now(), dismissed_by = $2 WHERE operation_id = $1", [OPB, U.ownerB]],
    ['ownerA', "UPDATE public.operation_setup SET status = 'in_progress' WHERE operation_id = $1", [OPA]],
    ['ownerB', "INSERT INTO public.operation_setup_items (operation_id, item_id, state) VALUES ($1, 'dairy', 'answered')", [OPB]],
  ];
  for (const [who, sql, params] of steps) {
    await person(db, who);
    const r = await attempt(db, sql, params);
    assert.ok(r.ok, `${who}: ${r.message}`);
  }
  await person(db, 'ownerA');
  denied(await ins(db, 'operation_setup_items', { operation_id: OPB, item_id: 'season', state: 'answered' }), 'A writes B item');
  deniedOrNone(await attempt(db, "UPDATE public.operation_setup SET status = 'in_progress' WHERE operation_id = $1", [OPB]), 'A reopens B');
  assert.deepEqual((await rows(db, 'SELECT operation_id, status FROM public.operation_setup')).map((r) => [r.operation_id, r.status]), [[OPA, 'in_progress']]);
  assert.deepEqual((await rows(db, 'SELECT item_id FROM public.operation_setup_items')).map((r) => r.item_id), ['groups']);
  await person(db, 'ownerB');
  assert.deepEqual((await rows(db, 'SELECT operation_id, status FROM public.operation_setup')).map((r) => [r.operation_id, r.status]), [[OPB, 'dismissed']]);
  assert.deepEqual((await rows(db, 'SELECT item_id FROM public.operation_setup_items')).map((r) => r.item_id), ['dairy']);
});

await check('L10b a farm created after 066 has no lifecycle row (the server creates it lazily)', async (db) => {
  await priv(db, "INSERT INTO public.operations (id, name, schema_version) VALUES ($1, 'Farm X', 66)", [OPX]);
  assert.deepEqual(await setupRow(db, OPX), []);
});

await check('RB the rollback returns the catalog to the pre-066 snapshot and the stamp to 65', async (db) => {
  await db.exec('RESET ROLE');
  await db.exec(rollback066);
  assert.deepEqual(await catalog(db), catalogPre066);
}, { from: empty066 });

// ---- pre-check ------------------------------------------------------------------------------
function precheckSets(out) {
  return out.filter((x) => Array.isArray(x.fields) && x.fields.length).map((x) => x.rows);
}
await check('P1 the read-only pre-check on the 065 fixture: 2 farms, max 65, three NULLs, the 15-action CHECK', async (db) => {
  for (const kw of [/\bINSERT\b/i, /\bUPDATE\b/i, /\bDELETE\b/i, /\bALTER\b/i, /\bCREATE\b/i, /\bDROP\b/i, /\bTRUNCATE\b/i, /\bGRANT\b/i]) {
    assert.ok(!kw.test(precheck066.replace(/--.*$/gm, '')), `pre-check has no ${kw}`);
  }
  assert.ok(precheck066.includes('BEGIN TRANSACTION READ ONLY;') && precheck066.trim().endsWith('ROLLBACK;'));
  await db.exec('RESET ROLE');
  const [count, max, regs, check] = precheckSets(await db.exec(precheck066));
  assert.equal(Number(count[0].operations_to_backfill), 2);
  assert.equal(max[0].max_schema_version, 65);
  assert.deepEqual(regs[0], { operation_setup: null, operation_setup_items: null, operation_setup_cutover: null });
  assert.deepEqual([...check[0].audit_action_check.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]), ACTIONS_065);
}, { from: seeded065 });

// ---- L10: the backfill (Q-L3 A) -------------------------------------------------------------
await check('L10 (on a DB that has farms) applying 066 marks each existing farm completed, existing_farm, completed_at set, completed_by NULL, and stamps 66', async (db) => {
  const before = (await priv(db, 'SELECT count(*)::int AS n FROM public.operations'))[0].n;
  assert.ok(before >= 2, 'the fixture has farms before 066 runs');
  assert.equal((await priv(db, "SELECT to_regclass('public.operation_setup') AS t"))[0].t, null);
  await apply066(db);
  const r = await priv(db, 'SELECT operation_id, status, status_reason, completed_at IS NOT NULL AS has_at, completed_by FROM public.operation_setup ORDER BY operation_id');
  assert.equal(r.length, before, 'one lifecycle row per existing farm');
  assert.deepEqual(r.map((x) => [x.operation_id, x.status, x.status_reason, x.has_at, x.completed_by]),
    [[OPA, 'completed', 'existing_farm', true, null], [OPB, 'completed', 'existing_farm', true, null]]);
  assert.deepEqual((await priv(db, 'SELECT DISTINCT schema_version FROM public.operations')).map((x) => x.schema_version), [66]);
}, { from: seeded065 });

await check('L10c the completed_pair CHECK: a backfill row may have completed_by NULL; a non-backfill row (status_reason NULL or other) may not', async (db) => {
  const def = (await priv(db, "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'operation_setup_completed_pair'"))[0].def;
  // Postgres prints `x IS NOT DISTINCT FROM y` as `NOT (x IS DISTINCT FROM y)`.\n  assert.match(def, /\(NOT \(status_reason IS DISTINCT FROM 'existing_farm'::text\)\) AND \(completed_at IS NOT NULL\) AND \(completed_by IS NULL\)/);
  await person(db, 'ownerA');
  assert.ok((await ins(db, 'operation_setup', { operation_id: OPA, status: 'not_started' })).ok);
  await priv(db, "UPDATE public.operation_setup SET status = 'in_progress' WHERE operation_id = $1", [OPA]);
  const bad = await priv(db, "SELECT status_reason FROM public.operation_setup WHERE operation_id = $1", [OPA]);
  assert.equal(bad[0].status_reason, null);
  let code = null;
  try {
    await priv(db, "UPDATE public.operation_setup SET status = 'completed', completed_at = now(), completed_by = NULL WHERE operation_id = $1", [OPA]);
  } catch (err) { code = sqlState(err); }
  assert.equal(code, '23514', 'a non-backfill row needs completed_by with completed_at');
  await priv(db, "UPDATE public.operation_setup SET status_reason = 'existing_farm', status = 'completed', completed_at = now(), completed_by = NULL WHERE operation_id = $1", [OPA]);
});

// ---- report ---------------------------------------------------------------------------------
for (const db of [lifecycleDb, seeded065, empty066, empty065, base059]) await db.close();
if (failures.length) {
  console.error(`FAILED ${failures.length} of ${passed + failures.length} checks: ${failures.join(' | ')}`);
  process.exit(1);
}
console.log(`OK ${passed} checks (066 setup lifecycle)`);
process.exit(0);
