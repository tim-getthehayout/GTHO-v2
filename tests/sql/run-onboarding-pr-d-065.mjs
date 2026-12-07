// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15 (pgcrypto from its contrib).
// Covers migration 065 (#437 PR D, Phase 1): bulk_insert caps keyed by tool, the set-based
// all-or-nothing bulk insert, source_document tagging, the G1 onboarding-live check and the G5
// transcript session link. Brief: session_briefs/ONBOARDING_PR_D_2026-12-06.md §3.6, §4 and §9 and the
// S0 rulings in §12 (2026-12-06 ~8:10 PM ET).
// Rollback SQL is tests/sql/065-onboarding-pr-d-rollback.sql; the read-only apply pre-check is
// tests/sql/065-onboarding-pr-d-precheck.sql (§13 ruling 9). §13 ruling 2 (2026-12-06 8:55 PM ET):
// owner-only insert / update on session transcripts. §14 rulings 5 and 6 (D1b): onboarding preview
// ids and stored markers (P3). §13 ruling 4 (D1b): connector_preview_page
// pages the stored bulk payload for the issuing onboarding login only (P1); the
// onboarding_extended audit action (P2).
// Fixture: the 064 harness fixture (copied below: 001–059, 060, seed, 061, 062/063 when present,
// 064), then 065.
// The 400-row fixture runs with statement_timeout = 8s (the prod authenticated role's setting).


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

// ---- build: 001–059, 060, seed, 061, 062/063 if present, 064, 065 ---------------------------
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
const pre065 = await pre064.clone();
await apply064(pre065);
await pinFixtureAccessLevels(pre065);
const catalogPre065 = await catalog(pre065);
const fixtureDb = await pre065.clone();
await apply065(fixtureDb);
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

// ---- 065 helpers ----------------------------------------------------------------------------
const FARM_A = ROW(OPA, 1);
const onb = (db) => setBot(db, U.onbA, CLIENT.onb);
const locRow = (n, extra = {}) => {
  const id = uuid('9', n);
  return { id, before: null, after: { id, operation_id: OPA, farm_id: FARM_A, name: `Paddock ${n}`, type: 'land', ...extra } };
};
const locRows = (count, from = 1) => Array.from({ length: count }, (_, i) => locRow(from + i));

async function issue(db, { tool, table = 'locations', rows: list, label = 'preview', source = null, pad = null, markers = null }) {
  const preview = await openCall(db, tool);
  assert.equal(preview.allowed, true, `begin_call ${tool} allowed`);
  const payload = { operation_id: OPA, actor_user_id: null, tool, table, rows: list, read_versions: {}, ...(pad ? { pad } : {}) };
  const hash = sha256(JSON.stringify(payload));
  const r = await attempt(db, `SELECT public.connector_issue_confirm_token($1::uuid, $2, $3, $4, '{}'::jsonb, $5, $6, $7::jsonb, $8, $9::jsonb) AS r`,
    [preview.call_id, tool, table, hash, list.length, label, JSON.stringify(payload), source, markers ? JSON.stringify(markers) : null]);
  await attempt(db, `SELECT public.connector_finish_call($1, 'ok', '{}'::jsonb, $2, NULL, NULL, 1)`, [preview.call_id, list.length]);
  return { preview, r, payload };
}
async function commit(db, { token, idem, op, table = 'locations', rows: list }) {
  const c = await openCall(db, 'commit');
  const consumed = (await one(db, 'SELECT public.connector_consume_confirm_token($1::uuid, $2, $3) AS r', [c.call_id, token, idem])).r;
  assert.equal(consumed.status, 'ok', 'consume ok');
  const t = Date.now();
  const applied = await attempt(db, 'SELECT public.connector_apply_rows($1::uuid, $2, $3, $4::jsonb) AS r', [c.call_id, op, table, JSON.stringify(list)]);
  const ms = Date.now() - t;
  return { call: c, consumed, applied, ms };
}
/** What the caller commits or pages with: the token (farm assistant) or the preview id (onboarding, §14 ruling 5). */
const ref = (res) => res.rows[0].r.token ?? res.rows[0].r.preview_id;
const countLoc = (db, from = 1, to = 9999) => privCount(db,
  `SELECT count(*)::int AS n FROM public.locations WHERE id::text >= $1 AND id::text <= $2`, [uuid('9', from), uuid('9', to)]);

// ---- catalog ----------------------------------------------------------------------------------
await check('C1 every public base table has the connector_onboarding_live restrictive policy; 065 adds no table', async (db) => {
  const [t] = await priv(db, "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'");
  assert.equal(t.n, PUBLIC_TABLE_COUNT);
  const missing = await priv(db, `SELECT t.tablename FROM pg_tables t WHERE t.schemaname = 'public' AND NOT EXISTS (
    SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.tablename
      AND p.policyname = 'connector_onboarding_live' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL')`);
  assert.deepEqual(missing, []);
});

await check('C2 new functions: definer helpers with a fixed search_path, no anon grant; apply_rows stays SECURITY INVOKER', async (db) => {
  const fns = await priv(db, `SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef, p.proconfig::text AS config,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
      AND p.proname IN ('connector_session_live', 'connector_commit_token', 'assistant_conversation_is_onboarding',
                        'connector_issue_confirm_token', 'connector_apply_rows', 'connector_can_save', 'connector_preview_page') ORDER BY 1`);
  const by = Object.fromEntries(fns.map((f) => [f.proname, f]));
  for (const name of ['connector_session_live', 'connector_commit_token', 'assistant_conversation_is_onboarding', 'connector_issue_confirm_token', 'connector_can_save', 'connector_preview_page']) {
    assert.equal(by[name].prosecdef, true, `${name} SECURITY DEFINER`);
    assert.match(by[name].config, /search_path=public, pg_temp/, `${name} search_path`);
    assert.equal(by[name].anon, false, `${name} no anon`);
    assert.equal(by[name].auth, true, `${name} authenticated`);
  }
  assert.equal(by.connector_apply_rows.prosecdef, false);
  assert.equal(fns.filter((f) => f.proname === 'connector_issue_confirm_token').length, 1, 'one issue signature');
  assert.match(by.connector_issue_confirm_token.args, /p_source_document text, p_preview_markers jsonb/);
  assert.match(by.connector_preview_page.args, /^p_preview_id text, p_page integer$/);
});

await check('C3 applying 065 twice is safe and leaves the catalog unchanged', async (db) => {
  const before = await catalog(db);
  await apply065(db);
  assert.deepEqual(await catalog(db), before);
});

await check('C3b (Design N3) 065 drops a leftover D1a 9-argument issue signature; one signature remains', async (db) => {
  await priv(db, `CREATE FUNCTION public.connector_issue_confirm_token(a uuid, b text, c text, d text, e jsonb, f integer, g text, h jsonb, i text)
    RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$`);
  const count = () => privCount(db, `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'connector_issue_confirm_token'`);
  assert.equal(await count(), 2);
  await apply065(db);
  assert.equal(await count(), 1);
  const args = (await priv(db, `SELECT pg_get_function_identity_arguments(p.oid) AS a FROM pg_proc p
    WHERE p.proname = 'connector_issue_confirm_token'`))[0].a;
  assert.match(args, /p_source_document text, p_preview_markers jsonb$/);
});

await check('C4 rollback returns the catalog to the pre-065 snapshot; refuses while a bulk token or onboarding conversation exists', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  const big = await issue(db, { tool: 'bulk_insert', rows: locRows(201), source: 'Herd sheet.xlsx' });
  assert.ok(big.r.ok, big.r.message);
  await priv(db, `UPDATE public.connector_confirm_tokens SET created_at = now() - interval '11 minutes', expires_at = now() - interval '10 minutes'`);
  let refused = await asApplier(db, rollback065);
  assert.match(refused?.message ?? '', /over the 064 caps/);
  await priv(db, `DELETE FROM public.connector_confirm_tokens WHERE tool = 'bulk_insert'`);
  await priv(db, `DELETE FROM public.connector_calls WHERE tool = 'bulk_insert'`);
  await priv(db, `UPDATE public.assistant_conversations SET session_id = $1 WHERE id = $2`, [SESSION.onbA, ROW(OPA, 10)]);
  refused = await asApplier(db, rollback065);
  assert.match(refused?.message ?? '', /onboarding conversation exists/);
  await priv(db, `UPDATE public.assistant_conversations SET session_id = NULL`);
  const err = await asApplier(db, rollback065);
  if (err) throw err;
  // The fixture rows touched above (calls, tokens) are data, not catalog.
  const after = await catalog(db);
  for (const key of Object.keys(catalogPre065)) assert.deepEqual(after[key], catalogPre065[key], `catalog.${key} matches pre-065`);
  const [stamp] = await priv(db, 'SELECT max(schema_version)::int AS n FROM public.operations');
  assert.equal(stamp.n, 64);
});

await check('C5 columns, CHECKs and stamp 65', async (db) => {
  const cons = Object.fromEntries((await priv(db, `SELECT c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid WHERE t.relname IN ('connector_confirm_tokens', 'connector_calls')`)).map((r) => [r.conname, r.def]));
  assert.match(cons.connector_confirm_tokens_row_count_check, /400/);
  assert.match(cons.connector_confirm_tokens_payload_check, /1048576/);
  assert.match(cons.connector_calls_args_check, /1048576/);
  assert.match(cons.connector_confirm_tokens_source_document_check, /120/);
  const [col] = await priv(db, `SELECT is_nullable, data_type FROM information_schema.columns WHERE table_name = 'assistant_conversations' AND column_name = 'session_id'`);
  assert.deepEqual(col, { is_nullable: 'YES', data_type: 'uuid' });
  const [stamp] = await priv(db, 'SELECT min(schema_version)::int AS lo, max(schema_version)::int AS hi FROM public.operations');
  assert.deepEqual(stamp, { lo: 65, hi: 65 });
});

// ---- bulk_insert (B-ids; brief T34, T36, T39, T55 at SQL level) -----------------------------------------------------------------
await check('B1 bulk_insert is onboarding-only: a farm assistant token is refused (42501)', async (db) => {
  await setLevel(db, CONN.a, 'can_save');
  await setBot(db, U.botA, CLIENT.a);
  const { r } = await issue(db, { tool: 'bulk_insert', rows: locRows(2), source: 'Sheet' });
  denied(r, 'farm assistant bulk_insert', /bulk-insert-onboarding-only/);
  // insert without a source document still works for a farm assistant
  const ok = await issue(db, { tool: 'insert', rows: locRows(1) });
  assert.ok(ok.r.ok, ok.r.message);
});

await check('B2 (brief T39) an onboarding connection must name a source document (1–120) on every token', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  for (const [tool, source] of [['insert', null], ['bulk_insert', '   '], ['update', null]]) {
    const { r } = await issue(db, { tool, rows: locRows(1), source });
    assert.equal(r.ok, false, `${tool} without source refused`);
    assert.equal(r.code, '22023');
    assert.match(r.message, /source-document-required/);
  }
  const long = await issue(db, { tool: 'insert', rows: locRows(1), source: 'x'.repeat(121) });
  assert.equal(long.r.code, '22023');
  const ok = await issue(db, { tool: 'insert', rows: locRows(1), source: '  Herd sheet.xlsx ' });
  assert.ok(ok.r.ok, ok.r.message);
  const [tok] = await priv(db, `SELECT source_document FROM public.connector_confirm_tokens WHERE preview_call_id = $1`, [ok.preview.call_id]);
  assert.equal(tok.source_document, 'Herd sheet.xlsx');
});

await check('B3 (brief T36, T55) caps keyed by tool: bulk_insert 1..400 and 1 MiB; insert stays 200 and 256 KiB', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  const b400 = await issue(db, { tool: 'bulk_insert', rows: locRows(400), source: 'Sheet' });
  assert.ok(b400.r.ok, b400.r.message);
  const b401 = await issue(db, { tool: 'bulk_insert', rows: locRows(401), source: 'Sheet' });
  assert.equal(b401.r.code, '23514', 'row_count 401 refused by the CHECK');
  const i201 = await issue(db, { tool: 'insert', rows: locRows(201), source: 'Sheet' });
  assert.equal(i201.r.code, '23514', 'insert row_count 201 refused');
  const pad = 'p'.repeat(300 * 1024);
  const bigBulk = await issue(db, { tool: 'bulk_insert', rows: locRows(1), source: 'Sheet', pad });
  assert.ok(bigBulk.r.ok, `bulk_insert payload over 256 KiB is allowed: ${bigBulk.r.message}`);
  const bigIns = await issue(db, { tool: 'insert', rows: locRows(1), source: 'Sheet', pad });
  assert.equal(bigIns.r.code, '23514', 'insert payload over 256 KiB refused');
  const huge = await issue(db, { tool: 'bulk_insert', rows: locRows(1), source: 'Sheet', pad: 'p'.repeat(1100 * 1024) });
  assert.equal(huge.r.code, '23514', 'bulk_insert payload over 1 MiB refused');
  // full args are stored on the call row for bulk_insert (up to 1 MiB), not for other tools
  const args = { rows: 'a'.repeat(400 * 1024) };
  const bulkCall = await attempt(db, `SELECT public.connector_begin_call('bulk_insert', '1', '0.1.0', 'i', 'i', $1::jsonb, NULL) AS r`, [JSON.stringify(args)]);
  assert.ok(bulkCall.ok, bulkCall.message);
  const insCall = await attempt(db, `SELECT public.connector_begin_call('insert', '1', '0.1.0', 'i', 'i', $1::jsonb, NULL) AS r`, [JSON.stringify(args)]);
  assert.equal(insCall.code, '23514');
});

await check('B4 (brief T34, T55) 400-row bulk_insert commits all-or-nothing in one multi-row INSERT under 8 s; writes tagged from the token', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  await db.exec("SET statement_timeout = '8s'");
  const list = locRows(400);
  const { r, payload } = await issue(db, { tool: 'bulk_insert', rows: list, source: 'Paddock list.csv' });
  assert.ok(r.ok, r.message);
  const done = await commit(db, { token: ref(r), idem: 'idem-b37-0001', op: 'bulk_insert', rows: payload.rows });
  assert.ok(done.applied.ok, done.applied.message);
  assert.equal(done.applied.rows[0].r.row_count, 400);
  assert.equal(done.applied.rows[0].r.ids.length, 400);
  assert.equal(done.applied.rows[0].r.ids[399], list[399].id);
  assert.ok(done.ms < 8000, `400-row apply ${done.ms} ms`);
  console.log(`INFO B4 PGlite 400-row apply_rows ${done.ms} ms (statement_timeout 8s)`);
  assert.equal(await countLoc(db), 400);
  const w = await priv(db, `SELECT count(*)::int AS n, count(DISTINCT source_document)::int AS docs, min(source_document) AS doc,
      min(onboarding_session_id::text) AS sess FROM public.connector_writes WHERE call_id = $1`, [done.call.call_id]);
  assert.deepEqual(w[0], { n: 400, docs: 1, doc: 'Paddock list.csv', sess: SESSION.onbA });
});

await check('B5 (brief T36, T55) per-row checks run first and name the row (22023): missing id, mixed columns, other farm', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  const cases = [
    [(l) => { delete l[41].after.id; delete l[41].id; }, /connector-bulk-row 42: needs a UUID id/, '22023'],
    [(l) => { l[99].after.notes_extra = 'x'; }, /connector-bulk-row 100: has different columns from row 1/, '22023'],
    [(l) => { l[7].after.operation_id = OPB; }, /connector-bulk-row 8: operation_id is not this farm's/, '42501'],
  ];
  let k = 0;
  for (const [mutate, message, code] of cases) {
    const list = locRows(120, 1000 + k * 200);
    const { r } = await issue(db, { tool: 'bulk_insert', rows: list, source: 'Sheet' });
    mutate(list);
    const done = await commit(db, { token: ref(r), idem: `idem-b38-${k++}xx`, op: 'bulk_insert', rows: list });
    assert.equal(done.applied.ok, false);
    assert.equal(done.applied.code, code, done.applied.message);
    assert.match(done.applied.message, message);
  }
  assert.equal(await privCount(db, `SELECT count(*)::int AS n FROM public.connector_writes WHERE onboarding_session_id = $1`, [SESSION.onbA]), 0);
});

await check('B6 (brief T55) the database refuses the batch: whole call fails, nothing written, the failing row is named', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  // FK violation on row 250 (a farm that does not exist).
  const list = locRows(400, 2000);
  list[249].after.farm_id = uuid('6', 999);
  const { r } = await issue(db, { tool: 'bulk_insert', rows: list, source: 'Sheet' });
  const done = await commit(db, { token: ref(r), idem: 'idem-b39-0001', op: 'bulk_insert', rows: list });
  assert.equal(done.applied.ok, false);
  assert.equal(done.applied.code, '23503');
  assert.match(done.applied.message, /connector-bulk-row 250:/);
  assert.equal(await countLoc(db, 2000, 2399), 0, 'nothing written');
  // Duplicate id inside the batch: the later row is named.
  const dup = locRows(300, 3000);
  dup[299] = { ...dup[1], after: { ...dup[1].after, name: 'Dup' } };
  const second = await issue(db, { tool: 'bulk_insert', rows: dup, source: 'Sheet' });
  const failed = await commit(db, { token: ref(second.r), idem: 'idem-b39-0002', op: 'bulk_insert', rows: dup });
  assert.equal(failed.applied.code, '23505');
  assert.match(failed.applied.message, /connector-bulk-row 300:/);
  assert.equal(await countLoc(db, 3000, 3299), 0);
  assert.equal(await privCount(db, `SELECT count(*)::int AS n FROM public.connector_writes WHERE onboarding_session_id = $1`, [SESSION.onbA]), 0);
});

await check('B7 bulk_insert apply needs its own pending bulk_insert token for that table; insert stays capped at 200', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  const ins = await issue(db, { tool: 'insert', rows: locRows(1, 4000), source: 'Sheet' });
  const asBulk = await commit(db, { token: ref(ins.r), idem: 'idem-b40-0001', op: 'bulk_insert', rows: locRows(1, 4000) });
  denied(asBulk.applied, 'insert token used as bulk', /pending bulk_insert token/);
  const bulk = await issue(db, { tool: 'bulk_insert', rows: locRows(2, 4100), source: 'Sheet' });
  const wrongTable = await commit(db, { token: ref(bulk.r), idem: 'idem-b40-0002', op: 'bulk_insert', table: 'animals', rows: locRows(2, 4100) });
  denied(wrongTable.applied, 'bulk token for another table', /pending bulk_insert token/);
  const ins2 = await issue(db, { tool: 'insert', rows: locRows(1, 4200), source: 'Sheet' });
  const over = await commit(db, { token: ref(ins2.r), idem: 'idem-b40-0003', op: 'insert', rows: locRows(201, 4200) });
  assert.equal(over.applied.code, '22023');
  assert.match(over.applied.message, /1 to 200 entries/);
  // log_writes keeps the 200 cap for a plain insert commit
  const logged = await attempt(db, 'SELECT public.connector_log_writes($1::uuid, $2::jsonb)', [over.call.call_id,
    JSON.stringify(Array.from({ length: 201 }, (_, i) => ({ entity: 'locations', row_id: uuid('9', 4200 + i), op: 'create', after: {} })))]);
  assert.equal(logged.code, '22023');
  assert.match(logged.message, /at most 200 entries/);
});

await check('B8 a plain insert commit on an onboarding connection is tagged from the token, not the caller rows', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  const list = locRows(1, 4300);
  const { r } = await issue(db, { tool: 'insert', rows: list, source: 'Walkthrough: farm settings' });
  const c = await openCall(db, 'commit');
  await one(db, 'SELECT public.connector_consume_confirm_token($1::uuid, $2, $3) AS r', [c.call_id, ref(r), 'idem-b41-0001']);
  const logged = await attempt(db, 'SELECT public.connector_log_writes($1::uuid, $2::jsonb)', [c.call_id,
    JSON.stringify([{ entity: 'locations', row_id: list[0].id, op: 'create', after: {}, source_document: 'forged by the caller' }])]);
  assert.ok(logged.ok, logged.message);
  const [w] = await priv(db, 'SELECT source_document FROM public.connector_writes WHERE call_id = $1', [c.call_id]);
  assert.equal(w.source_document, 'Walkthrough: farm settings');
});

await check('B9 a look-only onboarding login cannot bulk_insert', async (db) => {
  await setLevel(db, CONN.onbA, 'look_only');
  await onb(db);
  const { r } = await issue(db, { tool: 'bulk_insert', rows: locRows(2, 4400), source: 'Sheet' });
  denied(r, 'look-only bulk', /look-only/);
});

// ---- G1 ---------------------------------------------------------------------------------------
async function g1Probe(db) {
  await onb(db);
  const read = await attempt(db, 'SELECT count(*)::int AS n FROM public.locations');
  const write = await ins(db, 'locations', locRow(4500).after);
  const save = await one(db, 'SELECT public.connector_can_save() AS ok');
  const live = await one(db, 'SELECT public.connector_session_live() AS ok');
  return { read, write, save: save.ok, live: live.ok };
}
await check('G1 onboarding login: active session reads and writes; past expires_at (before the sweep) reads and writes nothing', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  const live = await g1Probe(db);
  assert.ok(live.read.ok && live.read.rows[0].n > 0, 'live session reads');
  assert.ok(live.write.ok, `live session writes: ${live.write.message}`);
  assert.equal(live.save, true);
  // Expire only expires_at: status stays active, connection and member row stay (the sweep has not run).
  await priv(db, `UPDATE public.onboarding_sessions SET started_at = now() - interval '8 days', expires_at = now() - interval '1 minute' WHERE id = $1`, [SESSION.onbA]);
  const expired = await g1Probe(db);
  assert.equal(expired.live, false);
  assert.equal(expired.save, false);
  assert.ok(expired.read.ok);
  assert.equal(expired.read.rows[0].n, 0, 'expired session reads nothing');
  denied(expired.write, 'expired session direct insert');
  const begin = await attempt(db, `SELECT public.connector_begin_call('list', '1', '0.1.0', 'i', 'i', '{}'::jsonb, NULL)`);
  denied(begin, 'expired session RPC', /onboarding-session-ended/);
  // People and the farm assistant on the same farm are unaffected.
  await person(db, 'teamA');
  const team = await attempt(db, 'SELECT count(*)::int AS n FROM public.locations');
  assert.ok(team.rows[0].n > 0);
  await setBot(db, U.botA, CLIENT.a);
  const fa = await attempt(db, 'SELECT count(*)::int AS n FROM public.locations');
  assert.ok(fa.rows[0].n > 0, 'farm assistant still reads');
});

await check('G1b an ended session (status ended) is refused the same way', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await priv(db, `UPDATE public.onboarding_sessions SET status = 'ended', ended_at = now() WHERE id = $1`, [SESSION.onbA]);
  const ended = await g1Probe(db);
  assert.equal(ended.live, false);
  assert.equal(ended.read.rows[0].n, 0);
  denied(ended.write, 'ended session direct insert');
});

// ---- G5 ---------------------------------------------------------------------------------------
await check('G5 onboarding transcripts are owner-only to read and delete; other transcripts unchanged', async (db) => {
  const onbConv = uuid('8', 501), plainConv = ROW(OPA, 10);
  await priv(db, `INSERT INTO public.assistant_conversations (id, operation_id, captured_at, feedback_module_pin, conversation_runtime_pin, session_id)
    VALUES ($1, $2, now(), 'pin', 'pin', $3)`, [onbConv, OPA, SESSION.onbA]);
  const turnCols = await priv(db, `SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'assistant_transcript_turns' ORDER BY ordinal_position`);
  const required = turnCols.filter((c) => c.is_nullable === 'NO' && c.column_default == null).map((c) => c.column_name);
  const turnVals = (id, conv) => {
    const base = { id, operation_id: OPA, conversation_id: conv };
    for (const c of required) if (!(c in base)) base[c] = c === 'turn_index' || c === 'sequence' ? 1 : (c.endsWith('_at') ? new Date().toISOString() : 'x');
    return base;
  };
  for (const [id, conv] of [[uuid('8', 511), onbConv], [uuid('8', 512), plainConv]]) {
    const v = turnVals(id, conv);
    await priv(db, `INSERT INTO public.assistant_transcript_turns (${Object.keys(v).join(', ')}) VALUES (${Object.keys(v).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(v));
  }
  const seen = async (who) => {
    await person(db, who);
    const conv = (await rows(db, 'SELECT id FROM public.assistant_conversations ORDER BY id')).map((r) => r.id);
    const turns = (await rows(db, 'SELECT conversation_id FROM public.assistant_transcript_turns ORDER BY id')).map((r) => r.conversation_id);
    return { conv, turns };
  };
  const owner = await seen('ownerA');
  assert.ok(owner.conv.includes(onbConv) && owner.conv.includes(plainConv));
  assert.ok(owner.turns.includes(onbConv) && owner.turns.includes(plainConv));
  for (const who of ['adminA', 'teamA']) {
    const s = await seen(who);
    assert.ok(!s.conv.includes(onbConv), `${who} cannot read the onboarding conversation`);
    assert.ok(!s.turns.includes(onbConv), `${who} cannot read its turns`);
    assert.ok(s.conv.includes(plainConv) && s.turns.includes(plainConv), `${who} still reads other transcripts`);
    const del = await attempt(db, 'DELETE FROM public.assistant_transcript_turns WHERE conversation_id = $1', [onbConv]);
    assert.equal(del.affected ?? 0, 0, `${who} cannot delete onboarding turns`);
  }
  await person(db, 'ownerB');
  assert.equal((await rows(db, 'SELECT id FROM public.assistant_conversations WHERE operation_id = $1', [OPA])).length, 0, 'other farm owner sees nothing');
  await person(db, 'ownerA');
  const delTurns = await attempt(db, 'DELETE FROM public.assistant_transcript_turns WHERE conversation_id = $1', [onbConv]);
  assert.equal(delTurns.affected, 1, 'owner deletes onboarding turns');
  const delConv = await attempt(db, 'DELETE FROM public.assistant_conversations WHERE id = $1', [onbConv]);
  assert.equal(delConv.affected, 1, 'owner deletes the onboarding conversation');
  const fk = await attempt(db, `UPDATE public.assistant_conversations SET session_id = $1 WHERE id = $2`, [uuid('5', 99), plainConv]);
  assert.equal(fk.code, '23503', 'session_id must name a real onboarding session');
});

await check('G5b (§13 ruling 2) session transcripts are owner-only to insert and update too; the hosted login stays refused', async (db) => {
  const onbConv = uuid('8', 601), plainConv = ROW(OPA, 10);
  const convIns = (id, session) => attempt(db, `INSERT INTO public.assistant_conversations (id, operation_id, captured_at, feedback_module_pin, conversation_runtime_pin, session_id)
    VALUES ($1, $2, now(), 'pin', 'pin', $3)`, [id, OPA, session]);
  const turnCols = await priv(db, `SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'assistant_transcript_turns' ORDER BY ordinal_position`);
  const required = turnCols.filter((c) => c.is_nullable === 'NO' && c.column_default == null).map((c) => c.column_name);
  const turnIns = (id, conv, idx = 1) => {
    const v = { id, operation_id: OPA, conversation_id: conv };
    for (const c of required) if (!(c in v)) v[c] = c === 'turn_index' || c === 'sequence' ? idx : (c.endsWith('_at') ? new Date().toISOString() : 'x');
    return attempt(db, `INSERT INTO public.assistant_transcript_turns (${Object.keys(v).join(', ')}) VALUES (${Object.keys(v).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(v));
  };
  for (const who of ['adminA', 'teamA']) {
    await person(db, who);
    const r = await convIns(uuid('8', who === 'adminA' ? 602 : 603), SESSION.onbA);
    assert.equal(r.ok, false, `${who} cannot create a session conversation`);
    assert.equal(r.code, '42501');
    const plain = await convIns(uuid('8', who === 'adminA' ? 604 : 605), null);
    assert.ok(plain.ok, `${who} still creates a plain conversation: ${plain.message}`);
    const move = await attempt(db, 'UPDATE public.assistant_conversations SET session_id = $1 WHERE id = $2', [SESSION.onbA, plainConv]);
    assert.equal(move.ok, false, `${who} cannot move a conversation into a session`);
  }
  // A session conversation already exists (created by the service role) for the null-out checks.
  const seeded = uuid('8', 620);
  await priv(db, `INSERT INTO public.assistant_conversations (id, operation_id, captured_at, feedback_module_pin, conversation_runtime_pin, session_id)
    VALUES ($1, $2, now(), 'pin', 'pin', $3)`, [seeded, OPA, SESSION.onbA]);
  for (const who of ['adminA', 'teamA']) {
    await person(db, who);
    // No WHERE clause: every row the member may update. The session row must not be among them.
    const nullAll = await attempt(db, 'UPDATE public.assistant_conversations SET session_id = NULL');
    assert.ok(nullAll.ok, nullAll.message);
    const nullOne = await attempt(db, 'UPDATE public.assistant_conversations SET session_id = NULL WHERE id = $1', [seeded]);
    assert.equal(nullOne.affected ?? 0, 0, `${who} cannot null out session_id by id`);
    const [still] = await priv(db, 'SELECT session_id FROM public.assistant_conversations WHERE id = $1', [seeded]);
    assert.equal(still.session_id, SESSION.onbA, `${who} cannot null out session_id (no WHERE clause)`);
    await person(db, who);
  }
  await onb(db);
  const bot = await convIns(uuid('8', 606), SESSION.onbA);
  assert.equal(bot.ok, false, 'the hosted onboarding login cannot write transcripts');
  await person(db, 'ownerA');
  const own = await convIns(onbConv, SESSION.onbA);
  assert.ok(own.ok, `owner creates a session conversation: ${own.message}`);
  const ownTurn = await turnIns(uuid('8', 611), onbConv);
  assert.ok(ownTurn.ok, `owner adds a turn: ${ownTurn.message}`);
  for (const who of ['adminA', 'teamA']) {
    await person(db, who);
    const t = await turnIns(uuid('8', who === 'adminA' ? 612 : 613), onbConv, 2);
    assert.equal(t.ok, false, `${who} cannot add a turn to a session conversation`);
    const up = await attempt(db, 'UPDATE public.assistant_transcript_turns SET operation_id = operation_id WHERE conversation_id = $1', [onbConv]);
    assert.equal(up.affected ?? 0, 0, `${who} cannot change session turns`);
    const upc = await attempt(db, 'UPDATE public.assistant_conversations SET captured_at = now() WHERE id = $1', [onbConv]);
    assert.equal(upc.affected ?? 0, 0, `${who} cannot change the session conversation`);
    const plainTurn = await turnIns(uuid('8', who === 'adminA' ? 614 : 615), plainConv, who === 'adminA' ? 7 : 8);
    assert.ok(plainTurn.ok, `${who} still adds turns to other transcripts: ${plainTurn.message}`);
  }
  await person(db, 'ownerA');
  const upOwn = await attempt(db, 'UPDATE public.assistant_conversations SET captured_at = now() WHERE id = $1', [onbConv]);
  assert.equal(upOwn.affected, 1, 'owner updates the session conversation');
  await db.exec('RESET ROLE; SET ROLE service_role');
  const svc = await attempt(db, 'UPDATE public.assistant_conversations SET captured_at = now() WHERE id = $1', [onbConv]);
  assert.equal(svc.affected, 1, 'service role is unaffected');
  await db.exec('RESET ROLE');
});

// ---- §13 ruling 9: read-only apply pre-check -------------------------------------------------
function precheckResults(out) {
  const sets = out.filter((x) => Array.isArray(x.fields) && x.fields.length);
  return { summary: sets[0].rows[0], failing: sets[1].rows };
}
await check('P1 (§13 ruling 4) preview_page: 25-row pages of the stored bulk payload, only for the issuing onboarding login; nothing once used or expired', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  const list = locRows(60, 3001);
  const { r, payload } = await issue(db, { tool: 'bulk_insert', rows: list, source: 'Paddock list.csv', label: 'Add 60 locations' });
  assert.ok(r.ok, r.message);
  const token = ref(r);
  assert.match(token, /^gtp_/, 'an onboarding login gets a preview id');
  const page = async (t, n) => attempt(db, 'SELECT public.connector_preview_page($1, $2) AS r', [t, n]);
  const p1 = (await page(token, 1)).rows[0].r;
  assert.equal(p1.row_count, 60);
  assert.equal(p1.total_pages, 3);
  assert.equal(p1.page_size, 25);
  assert.equal(p1.table, 'locations');
  assert.equal(p1.source_document, 'Paddock list.csv');
  assert.equal(p1.label, 'Add 60 locations');
  assert.deepEqual(p1.rows.map((x) => x.row), Array.from({ length: 25 }, (_, i) => i + 1));
  assert.equal(p1.rows[0].id, list[0].id);
  assert.equal(p1.rows[0].after.name, list[0].after.name);
  const p3 = (await page(token, 3)).rows[0].r;
  assert.deepEqual(p3.rows.map((x) => x.row), Array.from({ length: 10 }, (_, i) => i + 51));
  assert.equal(p3.rows[9].id, list[59].id);
  assert.deepEqual((await page(token, 4)).rows[0].r.rows, [], 'a page past the end is empty');
  for (const bad of [0, -1, 17, null]) assert.equal((await page(token, bad)).code, '22023', `page ${bad} refused`);
  assert.equal((await page('gtp_not-a-real-preview-id', 1)).rows[0].r, null, 'unknown preview id pages nothing');
  assert.equal((await page(null, 1)).rows[0].r, null, 'no token pages nothing');
  // An insert token (not bulk) is not pageable.
  const small = await issue(db, { tool: 'insert', rows: locRows(2, 3101), source: 'Typed by the farmer' });
  assert.equal((await page(ref(small.r), 1)).rows[0].r, null, 'insert token pages nothing');
  // Read-only: paging wrote nothing and left the token unconsumed.
  assert.equal(await countLoc(db, 3001, 3200), 0);
  assert.equal(await privCount(db, 'SELECT count(*)::int AS n FROM public.connector_confirm_tokens WHERE consumed_at IS NULL AND tool = $1', ['bulk_insert']), 1);
  // Farm assistant, persons and another farm's bot are refused by the caller checks.
  await setBot(db, U.botA, CLIENT.a);
  denied(await page(token, 1), 'farm assistant', /preview-page-onboarding-only/);
  await setBot(db, U.botB, CLIENT.b);
  denied(await page(token, 1), 'other farm bot');
  await person(db, 'ownerA');
  const owner = await page(token, 1);
  assert.equal(owner.ok, false, 'a person calls preview_page only through the hosted login');
  // Session past expires_at: refused before any lookup.
  await priv(db, `UPDATE public.onboarding_sessions SET started_at = now() - interval '8 days', expires_at = now() - interval '1 minute' WHERE id = $1`, [SESSION.onbA]);
  await onb(db);
  denied(await page(token, 1), 'expired session', /onboarding-session-ended/);
  await priv(db, `UPDATE public.onboarding_sessions SET started_at = now(), expires_at = now() + interval '7 days' WHERE id = $1`, [SESSION.onbA]);
  await onb(db);
  // Expired token: nothing.
  await priv(db, `UPDATE public.connector_confirm_tokens SET created_at = now() - interval '11 minutes', expires_at = now() - interval '1 minute' WHERE tool = 'bulk_insert'`);
  assert.equal((await page(token, 1)).rows[0].r, null, 'expired token pages nothing');
  // Used token: nothing.
  const fresh = await issue(db, { tool: 'bulk_insert', rows: locRows(30, 3201), source: 'Paddock list.csv' });
  const freshToken = ref(fresh.r);
  assert.equal((await page(freshToken, 2)).rows[0].r.rows.length, 5);
  const done = await commit(db, { token: freshToken, idem: 'idem-p1-0001', op: 'bulk_insert', rows: fresh.payload.rows });
  assert.ok(done.applied.ok, done.applied.message);
  assert.equal((await page(freshToken, 1)).rows[0].r, null, 'used token pages nothing');
  void payload;
});

await check('P2 (§3.3, T8) onboarding_extended is an allowed audit action; the rollback refuses while one exists', async (db) => {
  await priv(db, `INSERT INTO public.connector_audit_events (operation_id, connection_id, actor_user_id, action, client, oauth_client_id, detail)
    VALUES ($1, $2, $3, 'onboarding_extended', 'gtho_hosted', $4, '{}'::jsonb)`, [OPA, CONN.onbA, U.ownerA, CLIENT.onb]);
  const bad = await attempt(db, `INSERT INTO public.connector_audit_events (operation_id, action, detail) VALUES ($1, 'onboarding_renamed', '{}'::jsonb)`, [OPA]);
  assert.equal(bad.ok, false);
  const refused = await asApplier(db, rollback065);
  assert.match(refused?.message ?? '', /onboarding_extended audit row exists/);
});

await check('P3 (§14 rulings 5, 6) preview ids: an onboarding login never gets the confirm token, commits only by preview id; markers page with the rows', async (db) => {
  await setLevel(db, CONN.onbA, 'can_save');
  await onb(db);
  const list = locRows(30, 3301);
  const markers = list.map((_, i) => ({ defaulted: [{ column: 'farm_id', source: 'farm' }], left_blank: i % 2 ? ['notes'] : [] }));
  const { r, payload } = await issue(db, { tool: 'bulk_insert', rows: list, source: 'Paddock list.csv', markers });
  assert.ok(r.ok, r.message);
  const out = r.rows[0].r;
  assert.equal(out.token, undefined, 'no confirm token in the onboarding reply');
  assert.match(out.preview_id, /^gtp_[A-Za-z0-9_-]{40,}$/);
  assert.equal(out.token_hint, out.preview_id.slice(4, 12), 'the hint is the preview id hint');
  const [row] = await priv(db, 'SELECT preview_handle_hash, token_hash, token_hint, preview_markers, payload FROM public.connector_confirm_tokens WHERE id = $1', [out.token_id]);
  assert.equal(row.preview_handle_hash, sha256(out.preview_id));
  assert.notEqual(row.token_hash, row.preview_handle_hash);
  assert.equal(row.preview_markers.length, 30);
  assert.deepEqual(row.payload, payload, 'markers are not in the hashed payload');
  // Pages show the markers (beside the token).
  await onb(db);
  const p2 = (await attempt(db, 'SELECT public.connector_preview_page($1, 2) AS r', [out.preview_id])).rows[0].r;
  assert.deepEqual(p2.rows[0].defaulted, [{ column: 'farm_id', source: 'farm' }]);
  assert.deepEqual(p2.rows[0].left_blank, ['notes'], 'row 26 is index 25 (odd)');
  assert.deepEqual(p2.rows[1].left_blank, []);
  // The onboarding login cannot read the token row directly.
  const direct = await attempt(db, 'SELECT preview_handle_hash FROM public.connector_confirm_tokens');
  assert.ok(!direct.ok || direct.rows.length === 0, 'no direct read of token rows');
  // Bad markers: wrong length, or on a non-bulk tool.
  const short = await issue(db, { tool: 'bulk_insert', rows: locRows(3, 3401), source: 'Sheet', markers: [{}] });
  assert.equal(short.r.code, '22023');
  assert.match(short.r.message, /preview-markers-invalid/, 'markers length');
  const onInsert = await issue(db, { tool: 'insert', rows: locRows(1, 3411), source: 'Sheet', markers: [{}] });
  assert.equal(onInsert.r.code, '22023');
  assert.match(onInsert.r.message, /preview-markers-invalid/, 'markers on insert');
  // A farm assistant gets a token and no preview id, and cannot commit by an onboarding preview id.
  await setLevel(db, CONN.a, 'can_save');
  await botA(db);
  const farm = await issue(db, { tool: 'insert', rows: locRows(1, 3421) });
  assert.ok(farm.r.ok, farm.r.message);
  assert.match(farm.r.rows[0].r.token, /^gtc_/);
  assert.equal(farm.r.rows[0].r.preview_id, undefined);
  const [farmRow] = await priv(db, 'SELECT preview_handle_hash FROM public.connector_confirm_tokens WHERE id = $1', [farm.r.rows[0].r.token_id]);
  assert.equal(farmRow.preview_handle_hash, null);
  await botA(db);
  const fc = await openCall(db, 'commit');
  assert.equal((await one(db, 'SELECT public.connector_consume_confirm_token($1::uuid, $2, $3) AS r', [fc.call_id, out.preview_id, 'idem-p3-0001'])).r.status, 'not_found');
  // The onboarding login commits by preview id; its replay works by preview id too.
  await onb(db);
  const done = await commit(db, { token: out.preview_id, idem: 'idem-p3-0002', op: 'bulk_insert', rows: list });
  assert.ok(done.applied.ok, done.applied.message);
  await priv(db, `UPDATE public.connector_confirm_tokens SET commit_status = 'committed', commit_result = '{"row_count":30}'::jsonb WHERE id = $1`, [out.token_id]);
  await onb(db);
  const rc = await openCall(db, 'commit');
  assert.equal((await one(db, 'SELECT public.connector_consume_confirm_token($1::uuid, $2, $3) AS r', [rc.call_id, out.preview_id, 'idem-p3-0002'])).r.status, 'replay');
  assert.equal(await countLoc(db, 3301, 3330), 30);
});

await check('C6 (§13 ruling 9) the read-only pre-check: zero on the 064 catalog, lists rows that would fail, flags an applied 065', async (db) => {
  for (const kw of [/\bINSERT\b/i, /\bUPDATE\b/i, /\bDELETE\b/i, /\bALTER\b/i, /\bCREATE\b/i, /\bDROP\b/i, /\bTRUNCATE\b/i, /\bGRANT\b/i]) {
    assert.ok(!kw.test(precheck065.replace(/--.*$/gm, '')), `pre-check has no ${kw}`);
  }
  assert.ok(precheck065.includes('BEGIN TRANSACTION READ ONLY;') && precheck065.trim().endsWith('ROLLBACK;'));
  await db.exec('RESET ROLE');
  let { summary, failing } = precheckResults(await db.exec(precheck065));
  assert.equal(Number(summary.tokens_failing_row_count_check), 0);
  assert.equal(Number(summary.tokens_failing_payload_check), 0);
  assert.equal(Number(summary.calls_failing_args_check), 0);
  assert.equal(Number(summary.onboarding_reservations_expect_0), 0);
  for (const k of ['already_has_source_document', 'already_has_session_id', 'already_has_onboarding_live_policy', 'already_has_065_functions']) assert.equal(summary[k], false, k);
  assert.equal(summary.max_schema_version, 64);
  assert.equal(summary.current_row_count_check, 'CHECK (((row_count >= 1) AND (row_count <= 200)))');
  assert.deepEqual(failing, []);
  // A row the new CHECK would reject (only possible if the live CHECK drifted from 060).
  await botA(db);
  const c = await openCall(db, 'insert');
  await db.exec('RESET ROLE');
  await priv(db, 'ALTER TABLE public.connector_confirm_tokens DROP CONSTRAINT connector_confirm_tokens_row_count_check');
  await priv(db, `INSERT INTO public.connector_confirm_tokens (operation_id, connection_id, actor_user_id, preview_call_id, tool, target_table,
      payload_hash, token_hash, token_hint, label, row_count, expires_at)
    VALUES ($1, $2, $3, $4, 'insert', 'locations', $5, $6, 'abcdefgh', 'preview', 300, now() + interval '5 minutes')`,
    [OPA, CONN.a, U.botA, c.call_id, HASH1, HASH2]);
  await db.exec('RESET ROLE');
  ({ summary, failing } = precheckResults(await db.exec(precheck065)));
  assert.equal(Number(summary.tokens_failing_row_count_check), 1);
  assert.equal(failing.length, 1);
  assert.equal(failing[0].source, 'connector_confirm_tokens');
  assert.equal(failing[0].row_count, 300);
  assert.equal(summary.current_row_count_check, null, 'the drifted CHECK is reported');
}, { from: pre065 });

await check('C7 the pre-check run after 065 reports it as already applied', async (db) => {
  await db.exec('RESET ROLE');
  const { summary } = precheckResults(await db.exec(precheck065));
  for (const k of ['already_has_source_document', 'already_has_session_id', 'already_has_onboarding_live_policy', 'already_has_065_functions']) assert.equal(summary[k], true, k);
  assert.equal(summary.max_schema_version, 65);
});

// ---- §15 ruling 1: onboarding limits (purpose 'onboarding' in the 040 billing tables) ----------
const LIM = { rate: 30, window: 600, session: 1500 };
async function asService(db) { await db.exec('RESET ROLE; SET ROLE service_role'); }
async function sqlTry(db, sql, params) {
  try { return { ok: true, rows: (await db.query(sql, params)).rows }; }
  catch (err) { return { ok: false, code: sqlState(err), message: err.message, detail: err.detail ?? null }; }
}
const onbReserve = (db, { op = OPA, session = SESSION.onbA, ref, rate = LIM.rate, window = LIM.window, cap = LIM.session } = {}) =>
  sqlTry(db, 'SELECT * FROM public.assistant_onboarding_reserve($1, $2, $3, $4, $5, $6)', [op, session, ref, rate, window, cap]);
const entryReserve = (db, { op = OPA, purpose = 'conversation', ref }) =>
  sqlTry(db, "SELECT * FROM public.assistant_billing_reserve($1, $2, $3, 'request')", [op, purpose, ref]);
async function limitsFixture(db) {
  await priv(db, "UPDATE public.operations SET timezone = 'America/New_York' WHERE id IN ($1, $2)", [OPA, OPB]);
  await asService(db);
}
const capDetail = (r, detail, label) => {
  assert.equal(r.ok, false, `${label}: expected a refusal`);
  assert.match(r.message, /onboarding-cap-reached/, label);
  assert.equal(r.detail, detail, label);
};

await check('L1 40 onboarding reservations (and their audio) leave the entry caps untouched (T31)', async (db) => {
  await limitsFixture(db);
  for (let i = 0; i < 40; i++) assert.ok((await onbReserve(db, { ref: `onb-${i}`, rate: 100 })).ok, `onb ${i}`);
  const [lease] = await priv(db, "SELECT lease FROM public.assistant_billing_reservations WHERE operation_id = $1 AND purpose = 'onboarding' LIMIT 1", [OPA]);
  await priv(db, `INSERT INTO public.assistant_billing_usage (operation_id, lease, purpose, request_count, audio_minutes, bill_shared, failed)
    VALUES ($1, $2, 'onboarding', 5000, 10000, true, false)`, [OPA, lease.lease]);
  await priv(db, 'UPDATE public.assistant_billing_policies SET rate_requests = 1, monthly_requests = 1, monthly_audio_minutes = 1 WHERE operation_id = $1', [OPA]);
  const first = await entryReserve(db, { ref: 'entry-1' });
  assert.ok(first.ok, `entry reserve after 40 onboarding rows: ${first.message}`);
  const second = await entryReserve(db, { ref: 'entry-2' });
  assert.match(second.message ?? '', /billing-cap-reached/, 'the entry cap still counts entry rows');
});

await check('L2 entry reservations leave the onboarding rate and session caps untouched', async (db) => {
  await limitsFixture(db);
  for (let i = 0; i < 30; i++) assert.ok((await entryReserve(db, { ref: `entry-${i}` })).ok, `entry ${i}`);
  assert.match((await entryReserve(db, { ref: 'entry-30' })).message ?? '', /billing-cap-reached/);
  assert.ok((await onbReserve(db, { ref: 'onb-1', rate: 1, cap: 1 })).ok, 'onboarding still has its own caps');
});

await check('L3 the entry reserve refuses purpose onboarding (only the onboarding reserve may use it)', async (db) => {
  await limitsFixture(db);
  const r = await entryReserve(db, { purpose: 'onboarding', ref: 'x-1' });
  assert.equal(r.ok, false);
  assert.match(r.message, /billing-purpose-reserved/);
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM public.assistant_billing_reservations WHERE purpose = 'onboarding'"), 0);
});

await check('L4 the onboarding reserve refuses an ended, expired, other-farm or missing session, and bad limits', async (db) => {
  await limitsFixture(db);
  for (const [label, args] of [
    ['ended', { session: SESSION.ended1, ref: 'e-1' }],
    ['other farm', { op: OPB, ref: 'e-2' }],
    ['missing', { session: uuid('5', 99), ref: 'e-3' }],
  ]) {
    const r = await onbReserve(db, args);
    assert.equal(r.ok, false, label);
    assert.match(r.message, /onboarding-session-not-live/, label);
  }
  for (const bad of [{ rate: 0 }, { window: -1 }, { cap: 0 }, { rate: null }]) {
    assert.match((await onbReserve(db, { ref: 'bad', ...bad })).message ?? '', /invalid-onboarding-limits/, JSON.stringify(bad));
  }
  await priv(db, "UPDATE public.onboarding_sessions SET expires_at = now() - interval '1 second' WHERE id = $1", [SESSION.onbA]);
  assert.match((await onbReserve(db, { ref: 'e-4' })).message ?? '', /onboarding-session-not-live/, 'expired');
  assert.equal(await privCount(db, "SELECT count(*)::int AS n FROM public.assistant_billing_reservations WHERE purpose = 'onboarding'"), 0);
});

await check('L5 the rate cap and the session cap (since started_at, counting usage request_count) each trip; a replay is refused', async (db) => {
  await limitsFixture(db);
  for (let i = 0; i < 3; i++) assert.ok((await onbReserve(db, { ref: `r-${i}`, rate: 3 })).ok);
  capDetail(await onbReserve(db, { ref: 'r-3', rate: 3 }), 'rate', 'rate cap');
  // Session cap: the 3 rows above, one with usage request_count 4, count 1 + 1 + 4 = 6.
  const [lease] = await priv(db, "SELECT lease FROM public.assistant_billing_reservations WHERE request_ref = 'r-0'");
  await priv(db, `INSERT INTO public.assistant_billing_usage (operation_id, lease, purpose, request_count, bill_shared, failed)
    VALUES ($1, $2, 'onboarding', 4, true, false)`, [OPA, lease.lease]);
  // A row from before this session started does not count.
  await priv(db, `INSERT INTO public.assistant_billing_reservations (operation_id, purpose, request_ref, kind, routing, created_at)
    VALUES ($1, 'onboarding', 'old-1', 'request', 'shared', now() - interval '30 days')`, [OPA]);
  assert.ok((await onbReserve(db, { ref: 's-1', rate: 100, cap: 7 })).ok, 'session total 6 < 7');
  capDetail(await onbReserve(db, { ref: 's-2', rate: 100, cap: 7 }), 'session', 'session cap');
  const replay = await onbReserve(db, { ref: 's-1', rate: 100, cap: 100 });
  assert.match(replay.message ?? '', /billing-request-already-reserved/);
  const [row] = await priv(db, "SELECT purpose, kind, routing FROM public.assistant_billing_reservations WHERE request_ref = 's-1'");
  assert.deepEqual(row, { purpose: 'onboarding', kind: 'request', routing: 'shared' });
});

await check('L6 the monthly count adds every farm this calendar month (America/New_York) and nothing older', async (db) => {
  await limitsFixture(db);
  assert.ok((await onbReserve(db, { ref: 'm-1' })).ok);
  assert.ok((await onbReserve(db, { ref: 'm-2' })).ok);
  const [lease] = await priv(db, "SELECT lease FROM public.assistant_billing_reservations WHERE request_ref = 'm-1'");
  await priv(db, `INSERT INTO public.assistant_billing_usage (operation_id, lease, purpose, request_count, bill_shared, failed)
    VALUES ($1, $2, 'onboarding', 4, true, false)`, [OPA, lease.lease]);
  await priv(db, `INSERT INTO public.assistant_billing_reservations (operation_id, purpose, request_ref, kind, routing)
    VALUES ($1, 'onboarding', 'm-b', 'request', 'shared')`, [OPB]);
  await priv(db, `INSERT INTO public.assistant_billing_reservations (operation_id, purpose, request_ref, kind, routing, created_at)
    VALUES ($1, 'onboarding', 'm-old', 'request', 'shared', now() - interval '45 days')`, [OPB]);
  assert.ok((await entryReserve(db, { ref: 'entry-1' })).ok);
  const [{ n }] = (await db.query("SELECT public.assistant_onboarding_month_requests('America/New_York') AS n")).rows;
  assert.equal(Number(n), 4 + 1 + 1, 'OPA (4 + 1) + OPB (1); the old row and the entry row are left out');
});

await check('L7 authenticated and anon cannot execute the onboarding reserve or the monthly count; the partial index exists', async (db) => {
  await limitsFixture(db);
  for (const role of ['authenticated', 'anon']) {
    if (role === 'authenticated') await person(db, 'ownerA'); else await as(db, 'anon');
    for (const sql of ["SELECT * FROM public.assistant_onboarding_reserve($1, $2, 'p-1', 30, 600, 1500)", "SELECT public.assistant_onboarding_month_requests('America/New_York')"]) {
      const r = await sqlTry(db, sql, sql.includes('$1') ? [OPA, SESSION.onbA] : []);
      assert.equal(r.ok, false, `${role}: ${sql}`);
      assert.equal(r.code, '42501', `${role}: ${r.code} ${r.message}`);
    }
  }
  const [idx] = await priv(db, "SELECT indexdef FROM pg_indexes WHERE indexname = 'assistant_billing_reservations_onboarding_idx'");
  assert.match(idx.indexdef, /\(created_at\) WHERE \(purpose = 'onboarding'::text\)/);
  const fns = await priv(db, `SELECT p.proname, p.prosecdef, pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('assistant_billing_reserve', 'assistant_onboarding_reserve', 'assistant_onboarding_month_requests') ORDER BY 1`);
  assert.deepEqual(fns.map((f) => [f.proname, f.prosecdef]), [['assistant_billing_reserve', false], ['assistant_onboarding_month_requests', false], ['assistant_onboarding_reserve', false]]);
  assert.equal(fns.find((f) => f.proname === 'assistant_billing_reserve').args, 'p_operation uuid, p_purpose text, p_request text, p_kind text');
});

// ---- report ------------------------------------------------------------------------------------
console.log(`OK ${passed} checks (${results.filter((r) => /^C/.test(r)).length} catalog, ${results.filter((r) => /^[BGLP]/.test(r)).length} B/G/L/P-id); connector gate ${GATE_BUILT ? 'built' : 'removed'}`);
for (const db of [fixtureDb, pre065, pre064, after061, seeded060, base059]) await db.close();
process.exit(0);
