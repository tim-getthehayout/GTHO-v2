// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// 069 (signup hardening, Refs OI-0342): user_profiles. The fixture down to the 068 apply is copied from
// run-onboarding-draft-068.mjs (its 068 checks stay there); the 069 checks follow at the end.
// 068 (#437 PR D Phase 2 D3-M1): the draft table. The fixture down to seedFileA is copied from
// run-onboarding-documents-067.mjs (its 067 checks stay there).
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15 (pgcrypto from its contrib).
// Covers migration 067 (#437 PR D Phase 2 D3a, document import storage): onboarding_files and
// onboarding_file_mappings (owner-only RLS, connector_onboarding_live, guards, cascade), the
// upload-notice columns on operation_setup (owner only, set once), the private bucket and its
// storage.objects policies (against a stub storage schema), the read-only pre-check and the rollback.
// Brief: session_briefs/PR_D_PHASE2_DOCUMENT_IMPORT_OI-0313_2026-12-12.md §4.7, §14; Design rulings 1, 7, 16.
// The fixture below (down to setupRow) is copied verbatim from run-setup-lifecycle-066.mjs.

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
const migration067 = readFileSync(new URL('067_onboarding_documents.sql', MIGRATIONS), 'utf8');
const rollback067 = readFileSync(new URL('./067-onboarding-documents-rollback.sql', import.meta.url), 'utf8');
const precheck067 = readFileSync(new URL('./067-onboarding-documents-precheck.sql', import.meta.url), 'utf8');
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

// ==== 067: guided-setup document import storage (#437 PR D Phase 2 D3a, Design rulings 1, 7, 16) ====
// Everything above is the 066 harness fixture, copied verbatim (065 harness chain, then 066).
// The storage stub stands in for Supabase's storage schema: buckets, objects (RLS on), foldername().
async function stubStorage(db) {
  await db.exec(String.raw`
    CREATE SCHEMA IF NOT EXISTS storage; GRANT USAGE ON SCHEMA storage TO PUBLIC;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text NOT NULL, owner uuid);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$
      SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $f$;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated, service_role;
    GRANT SELECT ON storage.buckets TO authenticated, service_role;
    GRANT INSERT, UPDATE, SELECT ON storage.buckets TO applier;
    ALTER TABLE storage.objects OWNER TO applier;
  `);
}
async function apply067(db) {
  const err = await asApplier(db, migration067);
  if (err) throw Object.assign(new Error('067 apply failed: ' + err.code + ' ' + err.message + (err.where ? ' (' + err.where + ')' : '')), { code: sqlState(err) });
}
for (const marker of [
  'BEGIN;', 'COMMIT;', 'UPDATE public.operations SET schema_version = 67 WHERE schema_version < 67;',
  'connector_onboarding_live', "'onboarding-documents'", '8388608',
]) assert.ok(migration067.includes(marker), '067 SQL must contain "' + marker + '"');
assert.ok(!migration067.includes('connector_audit_events_action_check'), '067 adds no audit action (ruling 16)');
assert.ok(rollback067.includes('WHERE schema_version = 67;'), '067 rollback restamps 66');

const docsNoStorage = await lifecycleDb.clone();
await apply067(docsNoStorage);
const docsDb = await lifecycleDb.clone();
await stubStorage(docsDb);
await apply067(docsDb);
const FILE_A = uuid('6', 1), MAP_A = uuid('7', 1);
const HASH = 'a'.repeat(64);
async function seedFileA(db) {
  await priv(db, "INSERT INTO public.onboarding_files (id, operation_id, session_id, label, kind, byte_size, row_count, status, created_by) VALUES ($1, $2, $3, 'Herd.xlsx', 'spreadsheet', 1200, 12, 'ready', $4)", [FILE_A, OPA, SESSION.onbA, U.ownerA]);
}


// ==== 068: the guided-setup draft table (#437 PR D Phase 2 D3-M1, M1 / #565) ====
// Brief: session_briefs/PR_D_PHASE2_D3M1_DRAFT_TABLE_OI-0313_2026-12-13.md §3, §10 DM1, DM2, §15.1.
// Everything above is the 067 harness fixture (copied from run-onboarding-documents-067.mjs).
const migration068 = readFileSync(new URL('068_onboarding_draft_rows.sql', MIGRATIONS), 'utf8');
const rollback068 = readFileSync(new URL('./068-onboarding-draft-rows-rollback.sql', import.meta.url), 'utf8');
const precheck068 = readFileSync(new URL('./068-onboarding-draft-rows-precheck.sql', import.meta.url), 'utf8');
async function apply068(db) {
  const err = await asApplier(db, migration068);
  if (err) throw Object.assign(new Error('068 apply failed: ' + err.code + ' ' + err.message + (err.where ? ' (' + err.where + ')' : '')), { code: sqlState(err) });
}
for (const marker of [
  'BEGIN;', 'COMMIT;', 'UPDATE public.operations SET schema_version = 68 WHERE schema_version < 68;',
  'connector_onboarding_live', 'storage_location_name', "'pdf'", 'page_count',
]) assert.ok(migration068.includes(marker), '068 SQL must contain "' + marker + '"');
assert.ok(!migration068.includes('connector_audit_events_action_check'), '068 adds no audit action');
assert.ok(rollback068.includes('WHERE schema_version = 68;'), '068 rollback restamps 67');

const DRAFT_TABLES = ['onboarding_drafts', 'onboarding_draft_imports', 'onboarding_draft_rows'];
const draftDb = await docsDb.clone();
await apply068(draftDb);


// ==== 069: user_profiles (signup hardening, Refs OI-0342) ====
// Brief: design-scratch/SIGNUP_HARDENING_2026-12-14.md §5, §7, §11 tests 12, 19 and 24.
// Everything above is the 068 harness fixture (copied from run-onboarding-draft-068.mjs, its 068 checks
// stay there); the 069 checks follow. Accepted human members in the seed: owner, admin and team on farms
// A and B (6 people). Bots (farm A, farm B, the hosted onboarding login) and the two pending invites
// are not people with a profile.
const migration069 = readFileSync(new URL('069_user_profiles.sql', MIGRATIONS), 'utf8');
const rollback069 = readFileSync(new URL('./069-user-profiles-rollback.sql', import.meta.url), 'utf8');
const precheck069 = readFileSync(new URL('./069-user-profiles-precheck.sql', import.meta.url), 'utf8');
async function apply069(db) {
  const err = await asApplier(db, migration069);
  if (err) throw Object.assign(new Error('069 apply failed: ' + err.code + ' ' + err.message + (err.where ? ' (' + err.where + ')' : '')), { code: sqlState(err) });
}
for (const marker of [
  'BEGIN;', 'COMMIT;', 'UPDATE public.operations SET schema_version = 69 WHERE schema_version < 69;',
  'connector_onboarding_live', 'ENABLE ROW LEVEL SECURITY', '(SELECT auth.uid())', 'ON DELETE CASCADE',
]) assert.ok(migration069.includes(marker), '069 SQL must contain "' + marker + '"');
assert.ok(!/ALTER TABLE public\.(?!user_profiles)/.test(migration069), '069 alters no existing table (additive only)');
assert.ok(!migration069.includes('connector_audit_events_action_check'), '069 adds no audit action');
assert.ok(rollback069.includes('WHERE schema_version = 69;'), '069 rollback restamps 68');

const PEOPLE = ['ownerA', 'adminA', 'teamA', 'ownerB', 'adminB', 'teamB'];
const NEWBIE = uuid('1', 20);
const profilesDb = await draftDb.clone();
// The pre-check's expected count, read before the apply on the same fixture (test 24).
let expectedGrandfathered = null;
{
  const pre = await draftDb.clone();
  for (const stmt of splitSql(precheck069)) {
    if (!stmt) continue;
    const r = await pre.query(stmt);
    if (r.rows?.[0] && 'expected_grandfathered' in r.rows[0]) expectedGrandfathered = Number(r.rows[0].expected_grandfathered);
  }
  await pre.close();
}
await apply069(profilesDb);
const COMPLETE = { full_name: 'Owner A', country: 'US', region: 'NC', how_heard: 'friend', intended_use: 'own_farm', herd_size_band: '25_100' };
const upd = (db, who, vals, target = U[who]) => {
  const cols = Object.keys(vals);
  return attempt(db, 'UPDATE public.user_profiles SET ' + cols.map((c, i) => c + ' = $' + (i + 1)).join(', ') + ' WHERE user_id = $' + (cols.length + 1), [...Object.values(vals), target]);
};

await check('UP1 069 stamps 69 and adds user_profiles with RLS on, own-row policies, the restrictive live policy and no delete policy', async (db) => {
  const v = await priv(db, 'SELECT DISTINCT schema_version FROM public.operations');
  assert.deepEqual(v.map((r) => r.schema_version), [69]);
  const [{ rls }] = await priv(db, "SELECT relrowsecurity AS rls FROM pg_class WHERE oid = 'public.user_profiles'::regclass");
  assert.equal(rls, true, 'RLS on');
  const pols = await priv(db, "SELECT policyname, cmd, permissive FROM pg_policies WHERE tablename = 'user_profiles' ORDER BY 1");
  assert.deepEqual(pols.map((p) => p.policyname), ['connector_onboarding_live', 'user_profiles_own_insert', 'user_profiles_own_select', 'user_profiles_own_update']);
  assert.equal(pols.find((p) => p.policyname === 'connector_onboarding_live').permissive, 'RESTRICTIVE');
  assert.ok(!pols.some((p) => p.cmd === 'DELETE'), 'no delete policy');
  for (const p of pols.filter((x) => x.policyname.startsWith('user_profiles_own'))) {
    const [{ q }] = await priv(db, "SELECT coalesce(qual, '') || ' ' || coalesce(with_check, '') AS q FROM pg_policies WHERE tablename = 'user_profiles' AND policyname = $1", [p.policyname]);
    assert.match(q, /SELECT auth\.uid\(\)/, p.policyname + ' wraps auth.uid() in a sub-select');
  }
  // AGENTS.md 6d: every public base table carries connector_onboarding_live.
  const missing = await priv(db, "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'connector_onboarding_live') ORDER BY 1");
  assert.deepEqual(missing.map((r) => r.relname), [], 'every public table has the live policy');
}, { from: profilesDb });

await check('UP2 (test 24) grandfather marking: exactly the accepted human members of existing farms, equal to the pre-check count; no bot, hosted login or pending invite', async (db) => {
  const rowsGf = await priv(db, 'SELECT user_id, grandfathered, full_name, profile_completed_at, prompt_seen_at FROM public.user_profiles ORDER BY user_id');
  assert.equal(expectedGrandfathered, PEOPLE.length, 'pre-check count');
  assert.equal(rowsGf.length, expectedGrandfathered, 'row count equals the pre-check');
  assert.deepEqual(rowsGf.map((r) => r.user_id).sort(), PEOPLE.map((p) => U[p]).sort());
  for (const r of rowsGf) {
    assert.equal(r.grandfathered, true);
    assert.equal(r.full_name, null);
    assert.equal(r.profile_completed_at, null);
    assert.equal(r.prompt_seen_at, null);
  }
  for (const bot of [U.botA, U.botB, U.onbA, U.stranger, U.reviewer]) {
    assert.equal(await privCount(db, 'SELECT count(*) AS n FROM public.user_profiles WHERE user_id = $1', [bot]), 0, 'no row for ' + bot);
  }
}, { from: profilesDb });

await check('UP3 (test 12) RLS: a person reads and writes only their own row; another person, anon and a bot get nothing', async (db) => {
  await person(db, 'ownerA');
  const own = await rows(db, 'SELECT user_id FROM public.user_profiles');
  assert.deepEqual(own.map((r) => r.user_id), [U.ownerA], 'select returns only the own row');
  assert.equal((await rows(db, 'SELECT user_id FROM public.user_profiles WHERE user_id = $1', [U.ownerB])).length, 0, 'B invisible to A');
  const okOwn = await upd(db, 'ownerA', { full_name: 'Owner A' });
  assert.equal(okOwn.ok, true, okOwn.message);
  assert.equal(okOwn.affected, 1);
  deniedOrNone(await upd(db, 'ownerA', { full_name: 'Hijack' }, U.ownerB), 'A updates B');
  denied(await ins(db, 'user_profiles', { user_id: U.stranger, full_name: 'Fake' }), 'A inserts for the stranger');
  assert.equal(await privCount(db, "SELECT count(*) AS n FROM public.user_profiles WHERE full_name = 'Hijack' OR full_name = 'Fake'"), 0);
  // A new person (no row yet) creates their own.
  await person(db, 'stranger');
  const mine = await ins(db, 'user_profiles', { user_id: U.stranger, full_name: 'Stranger', country: 'CA' });
  assert.equal(mine.ok, true, mine.message);
  assert.equal((await rows(db, 'SELECT user_id FROM public.user_profiles')).length, 1, 'the stranger sees only their row');
  // Delete: no grant, no policy.
  denied(await attempt(db, 'DELETE FROM public.user_profiles WHERE user_id = $1', [U.stranger]), 'delete own row');
  // Anon: no privilege at all.
  await as(db, 'anon');
  denied(await attempt(db, 'SELECT * FROM public.user_profiles'), 'anon select');
  // A bot (farm A's assistant, with the gate key) reads and writes nothing, even its own id.
  await botA(db);
  assert.equal((await attempt(db, 'SELECT user_id FROM public.user_profiles')).rows?.length ?? 0, 0, 'bot reads nothing');
  const botIns = await ins(db, 'user_profiles', { user_id: U.botA, full_name: 'Bot' });
  assert.equal(botIns.ok, false, 'bot insert refused');
  // The hosted onboarding login likewise.
  await as(db, 'authenticated', { user: U.onbA, client: CLIENT.onb, header: GATE_KEY });
  assert.equal((await attempt(db, 'SELECT user_id FROM public.user_profiles')).rows?.length ?? 0, 0, 'hosted login reads nothing');
}, { from: profilesDb });

await check('UP4 grandfathered, created_at and updated_at are not client-writable; the person is fixed; updated_at is stamped', async (db) => {
  await person(db, 'stranger');
  denied(await ins(db, 'user_profiles', { user_id: U.stranger, grandfathered: true }), 'self-grandfather on insert');
  assert.equal((await ins(db, 'user_profiles', { user_id: U.stranger })).ok, true);
  denied(await upd(db, 'stranger', { grandfathered: true }), 'self-grandfather on update');
  denied(await upd(db, 'stranger', { created_at: '2000-01-01T00:00:00Z' }), 'created_at');
  const moved = await upd(db, 'stranger', { user_id: U.ownerA });
  assert.equal(moved.ok, false, 'user_id fixed');
  const before = (await priv(db, 'SELECT updated_at FROM public.user_profiles WHERE user_id = $1', [U.stranger]))[0].updated_at;
  await priv(db, "SELECT pg_sleep(0.01)");
  await upd(db, 'stranger', { phone: '555 0100' });
  const after = (await priv(db, 'SELECT updated_at, grandfathered FROM public.user_profiles WHERE user_id = $1', [U.stranger]))[0];
  assert.ok(new Date(after.updated_at) >= new Date(before), 'updated_at stamped');
  assert.equal(after.grandfathered, false);
}, { from: profilesDb });

await check('UP5 checks: a completed profile needs name, country, US state, how found (with text for Other) and intended use; enums and lengths', async (db) => {
  await person(db, 'ownerA');
  const now = new Date().toISOString();
  const code = async (vals) => (await upd(db, 'ownerA', vals)).code;
  assert.equal(await code({ profile_completed_at: now }), '23514', 'empty profile cannot be completed');
  assert.equal(await code({ ...COMPLETE, region: null, profile_completed_at: now }), '23514', 'US needs a state');
  assert.equal(await code({ ...COMPLETE, how_heard: 'other', how_heard_other: '  ', profile_completed_at: now }), '23514', 'Other needs text');
  assert.equal(await code({ ...COMPLETE, intended_use: null, profile_completed_at: now }), '23514', 'intended use required');
  assert.equal(await code({ how_heard: 'tv' }), '23514', 'how_heard list');
  assert.equal(await code({ intended_use: 'farming' }), '23514', 'intended_use list');
  assert.equal(await code({ herd_size_band: '1000' }), '23514', 'herd band list');
  assert.equal(await code({ country: 'usa' }), '23514', 'country is ISO alpha-2');
  assert.equal(await code({ full_name: 'x'.repeat(121) }), '23514', 'name 120');
  assert.equal(await code({ website: 'x'.repeat(301) }), '23514', 'website 300');
  assert.equal(await code({ phone: 'x'.repeat(41) }), '23514', 'phone 40');
  assert.equal(await code({ how_heard_other: 'x'.repeat(201) }), '23514', 'other 200');
  const done = await upd(db, 'ownerA', { ...COMPLETE, profile_completed_at: now });
  assert.equal(done.ok, true, done.message);
  const intl = await upd(db, 'ownerA', { country: 'CA', region: null });
  assert.equal(intl.ok, true, 'a non-US country needs no state');
}, { from: profilesDb });

await check('UP6 (test 19) idempotent: a second apply changes nothing and does not grandfather a person who joined after the first', async (db) => {
  await db.query('INSERT INTO auth.users (id) VALUES ($1)', [NEWBIE]);
  await member(db, uuid('2', 30), OPA, NEWBIE, 'New member', 'team_member', 'new.member@example.com');
  const snap = async () => JSON.stringify({
    cols: await priv(db, "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_profiles' ORDER BY 1"),
    pols: await priv(db, "SELECT policyname FROM pg_policies WHERE tablename = 'user_profiles' ORDER BY 1"),
    gf: await priv(db, 'SELECT user_id FROM public.user_profiles WHERE grandfathered ORDER BY 1'),
    stamp: await priv(db, 'SELECT DISTINCT schema_version FROM public.operations'),
  });
  const before = await snap();
  await apply069(db);
  assert.equal(await snap(), before);
  assert.equal(await privCount(db, 'SELECT count(*) AS n FROM public.user_profiles WHERE user_id = $1', [NEWBIE]), 0, 'the new member has no grandfathered row');
  // Joining an existing farm later: the new person writes their own row, never grandfathered.
  await as(db, 'authenticated', { user: NEWBIE, email: 'new.member@example.com' });
  assert.equal((await ins(db, 'user_profiles', { user_id: NEWBIE, full_name: 'New member', country: 'GB' })).ok, true);
  assert.equal((await priv(db, 'SELECT grandfathered FROM public.user_profiles WHERE user_id = $1', [NEWBIE]))[0].grandfathered, false);
}, { from: profilesDb });

await check('UP7 deleting the auth user removes the profile (ON DELETE CASCADE)', async (db) => {
  await db.exec('RESET ROLE');
  await db.query('DELETE FROM public.operation_members WHERE user_id = $1', [U.teamB]);
  await db.query('DELETE FROM auth.users WHERE id = $1', [U.teamB]);
  assert.equal(await privCount(db, 'SELECT count(*) AS n FROM public.user_profiles WHERE user_id = $1', [U.teamB]), 0);
}, { from: profilesDb });

await check('UP8 (test 24) the pre-check is read-only and the rollback returns to 68 with the table gone', async (db) => {
  await db.exec('RESET ROLE');
  const pre = await draftDb.clone();
  const tablesBefore = await pre.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'");
  for (const stmt of splitSql(precheck069)) if (stmt) await pre.query(stmt);
  const tablesAfter = await pre.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'");
  assert.equal(tablesAfter.rows[0].n, tablesBefore.rows[0].n, 'pre-check creates nothing');
  await pre.close();
  const err = await asApplier(db, rollback069);
  assert.equal(err, null, err && err.message);
  assert.equal((await priv(db, "SELECT to_regclass('public.user_profiles') AS t"))[0].t, null);
  const v = await priv(db, 'SELECT DISTINCT schema_version FROM public.operations');
  assert.deepEqual(v.map((r) => r.schema_version), [68]);
  // And forward again on the rolled-back copy: the backfill runs (the table is new again).
  await apply069(db);
  assert.equal(await privCount(db, 'SELECT count(*) AS n FROM public.user_profiles WHERE grandfathered'), PEOPLE.length);
}, { from: profilesDb });

for (const db of [profilesDb, draftDb, docsDb, docsNoStorage, lifecycleDb, seeded065, empty066, empty065, base059]) await db.close();
if (failures.length) {
  console.error('FAILED ' + failures.length + ' of ' + (passed + failures.length) + ' checks: ' + failures.join(' | '));
  process.exit(1);
}
console.log('OK ' + passed + ' checks (069 user_profiles)');
process.exit(0);
