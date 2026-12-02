// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15.
// Covers migration 057 (#388 / OI-0233): member-scoped INSERT RLS, anon write
// revoke, claim-RPC hardening, and the _bak drop. Brief:
// session_briefs/SYNC_SERVER_GUARDS_2026-11-18.md I.5 and I.7, plus T1–T3
// from #388 comment 2654. Rollback SQL is tests/sql/057-insert-rls-rollback.sql.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const migration056 = readFileSync(new URL('../../supabase/migrations/056_operation_members_owner_admin_rls.sql', import.meta.url), 'utf8');
const migration057 = readFileSync(new URL('../../supabase/migrations/057_insert_rls_anon_revoke.sql', import.meta.url), 'utf8');
const rollback = readFileSync(new URL('./057-insert-rls-rollback.sql', import.meta.url), 'utf8');

const TABLES_47 = [
  'ai_bulls', 'amendment_locations', 'amendments', 'animal_bcs_scores', 'animal_breeding_records',
  'animal_calving_records', 'animal_classes', 'animal_group_memberships', 'animal_heat_records',
  'animal_notes', 'animal_treatments', 'animal_weight_records', 'animals', 'batch_adjustments',
  'batch_location_balances', 'batch_moves', 'batch_nutritional_profiles', 'batches',
  'event_feed_check_items', 'event_feed_checks', 'event_feed_entries', 'event_group_windows',
  'event_paddock_windows', 'events', 'farm_settings', 'farms', 'feed_types', 'forage_types',
  'groups', 'harvest_event_fields', 'harvest_events', 'input_product_categories', 'input_products',
  'locations', 'manure_batch_transactions', 'manure_batches', 'npk_price_history',
  'paddock_observations', 'soil_tests', 'spreaders', 'submissions', 'survey_draft_entries',
  'surveys', 'todo_assignments', 'todos', 'treatment_categories', 'treatment_types',
];
assert.equal(TABLES_47.length, 47);
const TABLES_49 = [...TABLES_47, 'operations', 'app_logs'];

for (const marker of [
  'DROP TABLE IF EXISTS public._bak_t1171_alfalfa_20261122',
  'WITH CHECK (public.is_operation_member(operation_id))',
  'SET search_path = public, pg_temp',
  'UPDATE public.operations SET schema_version = 57 WHERE schema_version < 57',
  'COMMIT;',
]) {
  if (!migration057.includes(marker)) {
    console.error(`FAIL 057 SQL does not contain "${marker}"`);
    process.exit(1);
  }
}
for (const marker of [
  'CREATE POLICY operations_insert ON public.operations FOR INSERT WITH CHECK (true)',
  'CREATE OR REPLACE FUNCTION public.claim_invite_by_token',
  'UPDATE public.operations SET schema_version = 56',
  'COMMIT;',
]) {
  if (!rollback.includes(marker)) {
    console.error(`FAIL 057 rollback SQL does not contain "${marker}"`);
    process.exit(1);
  }
}
if (rollback.includes('_bak_t1171_alfalfa_20261122') && /CREATE TABLE[\s\S]*_bak_t1171_alfalfa_20261122/.test(rollback)) {
  console.error('FAIL rollback must not recreate the dropped _bak table');
  process.exit(1);
}

const uuid = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OP = (n) => uuid('0', n);
const U = {
  owner: uuid('1', 1), admin: uuid('1', 2), tm: uuid('1', 4),
  stranger: uuid('1', 7), newcomer: uuid('1', 8), invitee: uuid('1', 10),
  bot: uuid('1', 13), mismatch: uuid('1', 14), pendingUser: uuid('1', 12),
};
const EMAIL = {
  owner: 'owner.one@example.com',
  admin: 'admin.one@example.com',
  tm: 'team.one@example.com',
  stranger: 'stranger.owner@example.com',
  newcomer: 'newcomer@example.com',
  invitee: 'invitee@example.com',
  bot: `${U.bot}@bot.invalid`,
  mismatch: 'mismatch@example.com',
  pendingUser: 'pending.user@example.com',
  pendTm: 'pending.team@example.com',
  op2Pending: 'op2.pending@example.com',
};
const M = {
  owner: uuid('2', 1), admin: uuid('2', 2), tm: uuid('2', 4),
  stranger: uuid('2', 9), pendTm: uuid('2', 7), op2Pending: uuid('2', 11),
  pendingAssigned: uuid('2', 12),
};
const TOKEN = { pendTm: uuid('3', 1), extra: uuid('3', 3) };
const OP1 = OP(1), OP2 = OP(2), OP3 = OP(3);
let passed = 0;

function tableDdl() {
  const scoped = TABLES_47.map((t) => `
    CREATE TABLE public.${t}(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      operation_id uuid NOT NULL REFERENCES public.operations(id)
    );
    ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;
    CREATE POLICY ${t}_insert ON public.${t} FOR INSERT WITH CHECK (true);
    CREATE POLICY ${t}_select ON public.${t} FOR SELECT USING (true);
    CREATE POLICY ${t}_update ON public.${t} FOR UPDATE USING (true) WITH CHECK (true);
    CREATE POLICY ${t}_delete ON public.${t} FOR DELETE USING (true);
  `).join('\n');
  return `
    ${scoped}
    CREATE TABLE public.app_logs(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid,
      operation_id uuid REFERENCES public.operations(id)
    );
    ALTER TABLE public.app_logs ENABLE ROW LEVEL SECURITY;
    CREATE POLICY app_logs_insert ON public.app_logs FOR INSERT WITH CHECK (true);
    CREATE POLICY app_logs_select ON public.app_logs FOR SELECT USING (true);
    CREATE TABLE public.user_preferences(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL
    );
    ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
    CREATE POLICY user_preferences_insert ON public.user_preferences FOR INSERT WITH CHECK (user_id = auth.uid());
    CREATE POLICY user_preferences_select ON public.user_preferences FOR SELECT USING (true);
    -- Already-scoped 045-style table (I.1.6 unchanged).
    CREATE TABLE public.historical_feedings(id uuid PRIMARY KEY, operation_id uuid NOT NULL REFERENCES public.operations(id), note text);
    ALTER TABLE public.historical_feedings ENABLE ROW LEVEL SECURITY;
    CREATE POLICY historical_feedings_insert ON public.historical_feedings FOR INSERT TO authenticated
      WITH CHECK (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL));
    -- 041 as checked in: fixed search_path, REVOKE PUBLIC/anon, NULL uid refused.
    -- Stubbed body so the fixture does not need assistant_* tables; T3 records grants and search_path.
    CREATE OR REPLACE FUNCTION public.assistant_discard_empty_start(p_operation uuid, p_conversation uuid)
    RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $f$
    BEGIN
      IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'discard-empty-auth-required' USING ERRCODE = '42501';
      END IF;
      RETURN 'discarded';
    END; $f$;
    REVOKE ALL ON FUNCTION public.assistant_discard_empty_start(uuid, uuid) FROM PUBLIC, anon, service_role;
    GRANT EXECUTE ON FUNCTION public.assistant_discard_empty_start(uuid, uuid) TO authenticated;
  `;
}

async function fixture({ withBak = false, apply057 = true } = {}) {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT COALESCE(
        NULLIF(current_setting('request.jwt.claims', true), '')::jsonb,
        jsonb_strip_nulls(jsonb_build_object(
          'sub', NULLIF(current_setting('request.jwt.claim.sub', true), ''),
          'email', NULLIF(current_setting('request.jwt.claim.email', true), '')
        ))
      );
    $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    CREATE TABLE public.operations(id uuid PRIMARY KEY, name text, schema_version integer NOT NULL DEFAULT 55);
    ALTER TABLE public.operations ENABLE ROW LEVEL SECURITY;
    CREATE POLICY operations_insert ON public.operations FOR INSERT WITH CHECK (true);
    CREATE POLICY operations_select ON public.operations FOR SELECT USING (true);
    CREATE TABLE public.operation_members(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      operation_id uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
      user_id uuid REFERENCES auth.users(id),
      display_name text NOT NULL,
      email text NOT NULL,
      phone text,
      role text NOT NULL DEFAULT 'team_member',
      invited_at timestamptz,
      accepted_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      invite_token uuid UNIQUE,
      is_dev boolean NOT NULL DEFAULT false,
      CONSTRAINT operation_members_role_check CHECK (role IN ('owner','admin','team_member')));
    CREATE OR REPLACE FUNCTION claim_invite_by_token(p_token uuid, p_user_id uuid)
    RETURNS void AS $f$ BEGIN
      UPDATE operation_members SET user_id = p_user_id, accepted_at = now(), invite_token = NULL, updated_at = now()
      WHERE invite_token = p_token AND user_id IS NULL;
    END; $f$ LANGUAGE plpgsql SECURITY DEFINER;
    CREATE OR REPLACE FUNCTION claim_pending_invite(p_email text, p_user_id uuid)
    RETURNS void AS $f$ BEGIN
      UPDATE operation_members SET user_id = p_user_id, accepted_at = now(), invite_token = NULL, updated_at = now()
      WHERE email = p_email AND user_id IS NULL;
    END; $f$ LANGUAGE plpgsql SECURITY DEFINER;
    ALTER TABLE public.operation_members ENABLE ROW LEVEL SECURITY;
    CREATE POLICY operation_members_select ON public.operation_members FOR SELECT USING (user_id = auth.uid());
    CREATE POLICY operation_members_insert ON public.operation_members FOR INSERT WITH CHECK (user_id = auth.uid());
    CREATE POLICY operation_members_update ON public.operation_members FOR UPDATE USING (user_id = auth.uid());
    CREATE POLICY operation_members_delete ON public.operation_members FOR DELETE USING (user_id = auth.uid());
    ${tableDdl()}
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;
    REVOKE ALL ON FUNCTION public.assistant_discard_empty_start(uuid, uuid) FROM PUBLIC, anon, service_role;
    GRANT EXECUTE ON FUNCTION public.assistant_discard_empty_start(uuid, uuid) TO authenticated;
  `);
  if (withBak) {
    await db.exec(`CREATE TABLE public._bak_t1171_alfalfa_20261122(id int);
      ALTER TABLE public._bak_t1171_alfalfa_20261122 ENABLE ROW LEVEL SECURITY;
      GRANT ALL ON TABLE public._bak_t1171_alfalfa_20261122 TO anon, authenticated, service_role;
      INSERT INTO public._bak_t1171_alfalfa_20261122 VALUES (1);`);
  }
  for (const user of Object.values(U)) await db.query('INSERT INTO auth.users(id) VALUES ($1)', [user]);
  for (let n = 1; n <= 3; n++) await db.query('INSERT INTO public.operations(id, name) VALUES ($1, $2)', [OP(n), `Op ${n}`]);
  const seed = (id, op, user, name, role, email, { token = null, accepted = true } = {}) => db.query(
    `INSERT INTO public.operation_members(id, operation_id, user_id, display_name, email, role, invite_token, invited_at, accepted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,now(),$8)`,
    [id, op, user, name, email, role, token, accepted && user ? new Date().toISOString() : null]);
  await seed(M.owner, OP1, U.owner, 'Owner One', 'owner', EMAIL.owner);
  await seed(M.admin, OP1, U.admin, 'Admin One', 'admin', EMAIL.admin);
  await seed(M.tm, OP1, U.tm, 'Team One', 'team_member', EMAIL.tm);
  await seed(M.stranger, OP2, U.stranger, 'Stranger Owner', 'owner', EMAIL.stranger);
  await seed(M.pendTm, OP1, null, 'Pending Team', 'team_member', EMAIL.pendTm, { token: TOKEN.pendTm, accepted: false });
  await seed(M.op2Pending, OP2, null, 'Op2 Pending', 'team_member', EMAIL.op2Pending, { accepted: false });
  await seed(M.pendingAssigned, OP1, U.pendingUser, 'Pending User', 'team_member', EMAIL.pendingUser, { accepted: false });
  await db.exec(migration056);
  if (apply057) await db.exec(migration057);
  return db;
}

async function check(name, work, opts) {
  const db = await fixture(opts);
  try { await work(db); } finally { await db.close(); }
  passed++;
  console.log(`PASS ${name}`);
}
async function as(db, role, user = null, email = null) {
  const claims = [];
  if (user) claims.push(`SET request.jwt.claim.sub='${user}'`);
  else claims.push('RESET request.jwt.claim.sub');
  if (email) claims.push(`SET request.jwt.claim.email='${email}'`);
  else claims.push('RESET request.jwt.claim.email');
  claims.push('RESET request.jwt.claims');
  await db.exec(`RESET ROLE; SET ROLE ${role}; ${claims.join('; ')};`);
}
const rows = async (db, sql, params) => (await db.query(sql, params)).rows;
const count = async (db, sql, params) => Number((await rows(db, sql, params))[0]?.n ?? (await rows(db, sql, params)).length);
async function privilegedCount(db, sql, params) {
  await db.exec('RESET ROLE');
  const result = await db.query(sql, params);
  return Number(result.rows[0].n);
}
async function superQuery(db, sql, params) {
  await db.exec('RESET ROLE');
  return (await db.query(sql, params)).rows;
}
function sqlState(err) {
  return err?.code || err?.sqlState || err?.cause?.code || err?.fields?.code || '';
}
async function insertAndCount(db, table, vals, session = null) {
  if (session) await as(db, session.role, session.user, session.email);
  const id = vals.id;
  let threw = null;
  try {
    const cols = Object.keys(vals);
    await db.query(
      `INSERT INTO public.${table} (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')})`,
      Object.values(vals),
    );
  } catch (err) {
    threw = err;
  }
  const n = await privilegedCount(db, `SELECT count(*)::int AS n FROM public.${table} WHERE id = $1`, [id]);
  if (session) await as(db, session.role, session.user, session.email);
  return { threw, n, id };
}


const APPLIER = 'rls057_applier';
const FOREIGN_GRANTOR = 'rls057_foreign_grantor';

async function defaultAcls(db) {
  return rows(db, `
    SELECT defaclrole::regrole::text AS grantor, defaclacl::text AS acl
    FROM pg_default_acl
    WHERE defaclnamespace = 'public'::regnamespace AND defaclobjtype = 'r'
    ORDER BY 1`);
}

function aclHasAnonWrite(acl) {
  return /anon[^=]*=[^/]*[awdDxt]/.test(String(acl));
}

// Prepare a non-superuser applier that owns public objects, plus a foreign
// default-privilege grantor it is not a member of (prod: postgres vs supabase_admin).
async function prepareNonSuperApplier(db) {
  await db.exec('RESET ROLE');
  await db.exec(`
    CREATE ROLE ${APPLIER} NOSUPERUSER NOBYPASSRLS;
    CREATE ROLE ${FOREIGN_GRANTOR} NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE, CREATE ON SCHEMA public TO ${APPLIER};
    -- Prod postgres is not a superuser (comment 2694) but can resolve auth.uid()/auth.jwt()
    -- when rewriting app_logs/user_preferences policies and the claim RPCs.
    GRANT USAGE ON SCHEMA auth TO ${APPLIER};
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO ${APPLIER};
    ALTER DEFAULT PRIVILEGES FOR ROLE ${FOREIGN_GRANTOR} IN SCHEMA public GRANT ALL ON TABLES TO anon;
  `);
  await db.exec(`
    DO $own$
    DECLARE
      r record;
    BEGIN
      FOR r IN
        SELECT c.relname, c.relkind
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'S', 'v', 'm')
      LOOP
        IF r.relkind = 'S' THEN
          EXECUTE format('ALTER SEQUENCE public.%I OWNER TO ${APPLIER}', r.relname);
        ELSE
          EXECUTE format('ALTER TABLE public.%I OWNER TO ${APPLIER}', r.relname);
        END IF;
      END LOOP;
      FOR r IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
      LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO ${APPLIER}', r.sig);
      END LOOP;
    END;
    $own$;
  `);
  await db.exec(`SET ROLE ${APPLIER}; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon; RESET ROLE;`);
  const membership = (await db.query(
    `SELECT pg_has_role($1, $2, 'MEMBER') AS applier_is_foreign, pg_has_role($1, $1, 'MEMBER') AS applier_is_self`,
    [APPLIER, FOREIGN_GRANTOR],
  )).rows[0];
  assert.equal(membership.applier_is_foreign, false);
  assert.equal(membership.applier_is_self, true);
}

// I.5.1 + T1: member insert allowed (privileged count 1, no RETURNING).
await check('I.5.1 member insert into each of the 47 tables is allowed (T1 privileged count)', async (db) => {
  for (const table of TABLES_47) {
    const id = randomUUID();
    const { threw, n } = await insertAndCount(db, table, { id, operation_id: OP1 }, { role: 'authenticated', user: U.owner, email: EMAIL.owner });
    assert.equal(threw, null, `${table} member insert threw: ${threw && threw.message}`);
    assert.equal(n, 1, `${table} privileged count after member insert`);
  }
});

// I.5.1 + T1: non-member (other farm) refused; row absent.
await check('I.5.1 non-member insert into each of the 47 tables is refused and the row is absent (T1)', async (db) => {
  for (const table of TABLES_47) {
    const id = randomUUID();
    const { threw, n } = await insertAndCount(db, table, { id, operation_id: OP2 }, { role: 'authenticated', user: U.owner, email: EMAIL.owner });
    assert.ok(threw, `${table} cross-farm insert should throw`);
    assert.equal(sqlState(threw), '42501', `${table} expected 42501, got ${sqlState(threw)}: ${threw.message}`);
    assert.equal(n, 0, `${table} row must be absent after refused insert`);
  }
});

// I.5.1 anon insert/update/delete permission denied; T1 row absent.
await check('I.5.1 anon insert/update/delete is refused and the row is absent (T1)', async (db) => {
  const id = randomUUID();
  await db.exec('RESET ROLE');
  await db.query('INSERT INTO public.farms(id, operation_id) VALUES ($1, $2)', [id, OP1]);
  const ins = await insertAndCount(db, 'farms', { id: randomUUID(), operation_id: OP1 }, { role: 'anon' });
  assert.ok(ins.threw, 'anon insert should throw');
  assert.equal(ins.n, 0, 'anon insert must not land a row');
  let updErr, delErr;
  await as(db, 'anon');
  try { await db.query('UPDATE public.farms SET operation_id = $1 WHERE id = $2', [OP1, id]); } catch (e) { updErr = e; }
  const afterUpd = await privilegedCount(db, 'SELECT count(*)::int AS n FROM public.farms WHERE id = $1', [id]);
  await as(db, 'anon');
  try { await db.query('DELETE FROM public.farms WHERE id = $1', [id]); } catch (e) { delErr = e; }
  const afterDel = await privilegedCount(db, 'SELECT count(*)::int AS n FROM public.farms WHERE id = $1', [id]);
  assert.ok(updErr, 'anon update should throw');
  assert.ok(delErr, 'anon delete should throw');
  assert.equal(afterUpd, 1, 'anon update must not remove the row');
  assert.equal(afterDel, 1, 'anon delete must not remove the row');
});

// I.5.2 onboarding end to end in I.3 order.
await check('I.5.2 onboarding as a fresh user in I.3 order: every row lands', async (db) => {
  const opId = randomUUID();
  const memberId = randomUUID();
  const farmId = randomUUID();
  const settingsId = randomUUID();
  const prefsId = randomUUID();
  const classId = randomUUID();
  const ownerSess = { role: 'authenticated', user: U.newcomer, email: EMAIL.newcomer };
  const op = await insertAndCount(db, 'operations', { id: opId, name: 'New Farm' }, ownerSess);
  assert.equal(op.threw, null, op.threw && op.threw.message);
  assert.equal(op.n, 1);
  const member = await insertAndCount(db, 'operation_members', {
    id: memberId, operation_id: opId, user_id: U.newcomer, display_name: 'Newcomer',
    email: EMAIL.newcomer, role: 'owner', accepted_at: new Date().toISOString(),
  }, ownerSess);
  assert.equal(member.threw, null, member.threw && member.threw.message);
  assert.equal(member.n, 1);
  for (const [table, vals] of [
    ['farms', { id: farmId, operation_id: opId }],
    ['farm_settings', { id: settingsId, operation_id: opId }],
    ['animal_classes', { id: classId, operation_id: opId }],
  ]) {
    const r = await insertAndCount(db, table, vals, ownerSess);
    assert.equal(r.threw, null, `${table}: ${r.threw && r.threw.message}`);
    assert.equal(r.n, 1, table);
  }
  const prefs = await insertAndCount(db, 'user_preferences', { id: prefsId, user_id: U.newcomer }, ownerSess);
  assert.equal(prefs.threw, null, prefs.threw && prefs.threw.message);
  assert.equal(prefs.n, 1);
});

// I.5.4 / I.5.9 (a)(f) claim RPCs still add an invited member with the same two arguments.
await check('I.5.9a claim_invite_by_token works for the signed-in invitee with their own id', async (db) => {
  await as(db, 'authenticated', U.invitee, EMAIL.invitee);
  await db.query('SELECT claim_invite_by_token($1, $2)', [TOKEN.pendTm, U.invitee]);
  const n = await privilegedCount(db, `SELECT count(*)::int AS n FROM public.operation_members WHERE id = $1 AND user_id = $2 AND accepted_at IS NOT NULL AND invite_token IS NULL`, [M.pendTm, U.invitee]);
  assert.equal(n, 1);
});

await check('I.5.9a claim_pending_invite works for the signed-in invitee with matching JWT email', async (db) => {
  await as(db, 'authenticated', U.invitee, EMAIL.op2Pending);
  await db.query('SELECT claim_pending_invite($1, $2)', [EMAIL.op2Pending, U.invitee]);
  const n = await privilegedCount(db, `SELECT count(*)::int AS n FROM public.operation_members WHERE id = $1 AND user_id = $2 AND accepted_at IS NOT NULL`, [M.op2Pending, U.invitee]);
  assert.equal(n, 1);
});

// I.5.9 (b) uid mismatch refused; row unchanged. T1 count.
await check('I.5.9b claim with a uid mismatch is refused (42501) and the invite row is unchanged', async (db) => {
  const before = (await db.query('SELECT user_id, accepted_at, invite_token, email FROM public.operation_members WHERE id = $1', [M.pendTm])).rows[0];
  await as(db, 'authenticated', U.invitee, EMAIL.invitee);
  let threw = null;
  try { await db.query('SELECT claim_invite_by_token($1, $2)', [TOKEN.pendTm, U.owner]); } catch (err) { threw = err; }
  assert.ok(threw, 'uid mismatch should throw');
  assert.equal(sqlState(threw), '42501', threw.message);
  const after = (await superQuery(db, 'SELECT user_id, accepted_at, invite_token, email FROM public.operation_members WHERE id = $1', [M.pendTm]))[0];
  assert.deepEqual(after, before);
  const n = await privilegedCount(db, `SELECT count(*)::int AS n FROM public.operation_members WHERE id = $1 AND user_id IS NULL AND invite_token = $2`, [M.pendTm, TOKEN.pendTm]);
  assert.equal(n, 1);
});

// T2 / I.5.9 (c)(h): JWT email does not match p_email (including .invalid).
await check('T2 / I.5.9h claim_pending_invite with a non-matching email returns 42501 and leaves the invite unchanged', async (db) => {
  const before = (await db.query('SELECT user_id, accepted_at, invite_token, email FROM public.operation_members WHERE id = $1', [M.op2Pending])).rows[0];
  await as(db, 'authenticated', U.mismatch, EMAIL.mismatch);
  let threw = null;
  try { await db.query('SELECT claim_pending_invite($1, $2)', [EMAIL.op2Pending, U.mismatch]); } catch (err) { threw = err; }
  assert.ok(threw, 'non-matching email should throw');
  assert.equal(sqlState(threw), '42501', threw.message);
  const after = (await superQuery(db, 'SELECT user_id, accepted_at, invite_token, email FROM public.operation_members WHERE id = $1', [M.op2Pending]))[0];
  assert.deepEqual(after, before);
});

await check('T2 claim_pending_invite with a <uuid>@bot.invalid JWT email returns 42501 and leaves the invite unchanged', async (db) => {
  const before = (await db.query('SELECT user_id, accepted_at, invite_token, email FROM public.operation_members WHERE id = $1', [M.op2Pending])).rows[0];
  await as(db, 'authenticated', U.bot, EMAIL.bot);
  let threw = null;
  try { await db.query('SELECT claim_pending_invite($1, $2)', [EMAIL.op2Pending, U.bot]); } catch (err) { threw = err; }
  assert.ok(threw, 'bot.invalid email should throw');
  assert.equal(sqlState(threw), '42501', threw.message);
  const after = (await superQuery(db, 'SELECT user_id, accepted_at, invite_token, email FROM public.operation_members WHERE id = $1', [M.op2Pending]))[0];
  assert.deepEqual(after, before);
});

// I.5.9 (d) anon and unauthenticated session.
await check('I.5.9d claim RPCs refuse anon (permission denied) and an unauthenticated session (42501)', async (db) => {
  await as(db, 'anon');
  let anonErr = null;
  try { await db.query('SELECT claim_invite_by_token($1, $2)', [TOKEN.pendTm, U.invitee]); } catch (err) { anonErr = err; }
  assert.ok(anonErr, 'anon execute should fail');
  const still = await privilegedCount(db, `SELECT count(*)::int AS n FROM public.operation_members WHERE id = $1 AND user_id IS NULL`, [M.pendTm]);
  assert.equal(still, 1);
  await as(db, 'authenticated'); // signed-in role but no jwt sub
  let unauth = null;
  try { await db.query('SELECT claim_invite_by_token($1, $2)', [TOKEN.pendTm, U.invitee]); } catch (err) { unauth = err; }
  assert.ok(unauth);
  assert.equal(sqlState(unauth), '42501', unauth.message);
  const still2 = await privilegedCount(db, `SELECT count(*)::int AS n FROM public.operation_members WHERE id = $1 AND user_id IS NULL`, [M.pendTm]);
  assert.equal(still2, 1);
});

// I.5.9 (e) second claim does nothing.
await check('I.5.9e a second claim does nothing (user_id is no longer NULL)', async (db) => {
  await as(db, 'authenticated', U.invitee, EMAIL.invitee);
  await db.query('SELECT claim_invite_by_token($1, $2)', [TOKEN.pendTm, U.invitee]);
  const accepted = (await superQuery(db, 'SELECT user_id, accepted_at FROM public.operation_members WHERE id = $1', [M.pendTm]))[0];
  await as(db, 'authenticated', U.invitee, EMAIL.invitee);
  await db.query('SELECT claim_invite_by_token($1, $2)', [TOKEN.pendTm, U.invitee]);
  const again = (await superQuery(db, 'SELECT user_id, accepted_at FROM public.operation_members WHERE id = $1', [M.pendTm]))[0];
  assert.equal(String(again.user_id), String(accepted.user_id));
  assert.equal(String(again.accepted_at), String(accepted.accepted_at));
});

// I.5.9 (g) proconfig.
await check('I.5.9g / V7 claim RPCs: two-arg signatures, SECURITY DEFINER, search_path public, pg_temp, no anon EXECUTE', async (db) => {
  const list = (await db.query(`
    SELECT proname, pg_get_function_identity_arguments(oid) AS args, prosecdef, proconfig,
           has_function_privilege('anon', oid, 'EXECUTE') AS anon_exec,
           has_function_privilege('authenticated', oid, 'EXECUTE') AS auth_exec
    FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('claim_invite_by_token', 'claim_pending_invite')
    ORDER BY 1`)).rows;
  assert.equal(list.length, 2);
  for (const row of list) {
    assert.equal(row.prosecdef, true, row.proname);
    assert.equal(row.anon_exec, false, row.proname);
    assert.equal(row.auth_exec, true, row.proname);
    const cfg = Array.isArray(row.proconfig) ? row.proconfig.join(',') : String(row.proconfig || '');
    assert.match(cfg, /search_path=public,\s*pg_temp/, `${row.proname} proconfig=${cfg}`);
  }
  assert.equal(list.find((r) => r.proname === 'claim_invite_by_token').args, 'p_token uuid, p_user_id uuid');
  assert.equal(list.find((r) => r.proname === 'claim_pending_invite').args, 'p_email text, p_user_id uuid');
});

// I.5.5 CP-56 restore path: owner can insert farm-scoped rows.
await check('I.5.5 owner restore inserts into the 47 tables succeed (insert path)', async (db) => {
  const ownerSess = { role: 'authenticated', user: U.owner, email: EMAIL.owner };
  for (const table of TABLES_47) {
    const { threw, n } = await insertAndCount(db, table, { id: randomUUID(), operation_id: OP1 }, ownerSess);
    assert.equal(threw, null, `${table}: ${threw && threw.message}`);
    assert.equal(n, 1, table);
  }
});

// I.5.6 app_logs.
await check('I.5.6 app_logs insert with own user_id and NULL operation is allowed; another user_id is refused (T1)', async (db) => {
  const okId = randomUUID();
  const badId = randomUUID();
  const memberId = randomUUID();
  const ownerSess = { role: 'authenticated', user: U.owner, email: EMAIL.owner };
  const ok = await insertAndCount(db, 'app_logs', { id: okId, user_id: U.owner, operation_id: null }, ownerSess);
  assert.equal(ok.threw, null, ok.threw && ok.threw.message);
  assert.equal(ok.n, 1);
  const member = await insertAndCount(db, 'app_logs', { id: memberId, user_id: U.owner, operation_id: OP1 }, ownerSess);
  assert.equal(member.threw, null, member.threw && member.threw.message);
  assert.equal(member.n, 1);
  const bad = await insertAndCount(db, 'app_logs', { id: badId, user_id: U.stranger, operation_id: null }, ownerSess);
  assert.ok(bad.threw);
  assert.equal(sqlState(bad.threw), '42501', bad.threw.message);
  assert.equal(bad.n, 0);
  const otherFarm = await insertAndCount(db, 'app_logs', { id: randomUUID(), user_id: U.owner, operation_id: OP2 }, ownerSess);
  assert.ok(otherFarm.threw);
  assert.equal(otherFarm.n, 0);
});

// I.5.7 / V2 / V3 / V5 catalog.
await check('I.5.7 / V2–V5 catalog: only operations has WITH CHECK (true); 47 member-scoped; anon has no writes', async (db) => {
  const open = (await db.query(`
    SELECT tablename, roles, with_check FROM pg_policies
    WHERE schemaname = 'public' AND cmd = 'INSERT' AND (with_check IS NULL OR with_check = 'true')
    ORDER BY 1`)).rows;
  assert.equal(open.length, 1, JSON.stringify(open));
  assert.equal(open[0].tablename, 'operations');
  const roles = open[0].roles;
  assert.deepEqual(Array.isArray(roles) ? roles : [roles], ['authenticated']);
  const memberScoped = await privilegedCount(db, `
    SELECT count(*)::int AS n FROM pg_policies
    WHERE schemaname = 'public' AND cmd = 'INSERT'
      AND roles = ARRAY['authenticated']::name[]
      AND with_check LIKE '%is_operation_member(operation_id)%'`);
  // 47 plus app_logs (V3/V4)
  assert.equal(memberScoped, 48);
  const prefs = (await db.query(`
    SELECT tablename, roles, with_check FROM pg_policies
    WHERE schemaname = 'public' AND cmd = 'INSERT' AND tablename IN ('app_logs', 'user_preferences')
    ORDER BY 1`)).rows;
  assert.equal(prefs.length, 2);
  for (const row of prefs) {
    const r = Array.isArray(row.roles) ? row.roles : [row.roles];
    assert.deepEqual(r, ['authenticated'], row.tablename);
  }
  const appLogsCheck = prefs.find((r) => r.tablename === 'app_logs').with_check;
  const prefsCheck = prefs.find((r) => r.tablename === 'user_preferences').with_check;
  assert.match(appLogsCheck, /user_id = \(\s*SELECT auth\.uid\(\)/i);
  assert.match(appLogsCheck, /operation_id IS NULL/i);
  assert.match(appLogsCheck, /is_operation_member\(operation_id\)/i);
  assert.match(prefsCheck, /user_id = \(\s*SELECT auth\.uid\(\)/i);
  const anonWritable = await privilegedCount(db, `
    SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND (has_table_privilege('anon', c.oid, 'INSERT') OR has_table_privilege('anon', c.oid, 'UPDATE')
        OR has_table_privilege('anon', c.oid, 'DELETE') OR has_table_privilege('anon', c.oid, 'TRUNCATE'))`);
  assert.equal(anonWritable, 0);
});

// I.5.8 pending invite cannot write; after claim, can.
await check('I.5.8 a pending invite cannot insert into the 47 tables; after claim the same insert is allowed (T1)', async (db) => {
  const pendingId = randomUUID();
  const pendingSess = { role: 'authenticated', user: U.pendingUser, email: EMAIL.pendingUser };
  const refused = await insertAndCount(db, 'farms', { id: pendingId, operation_id: OP1 }, pendingSess);
  assert.ok(refused.threw);
  assert.equal(refused.n, 0);
  // Also a caller with no member row at all already covered; now claim the pending assigned row via email.
  // The pending row has user_id already set, so claim_pending_invite will not bind it (user_id is not NULL).
  // Accept it as a privileged update to model a completed claim, then retry the insert.
  await db.exec('RESET ROLE');
  await db.query('UPDATE public.operation_members SET accepted_at = now() WHERE id = $1', [M.pendingAssigned]);
  const ok = await insertAndCount(db, 'farms', { id: pendingId, operation_id: OP1 }, pendingSess);
  assert.equal(ok.threw, null, ok.threw && ok.threw.message);
  assert.equal(ok.n, 1);
});

// I.5.10 default privileges.
await check('I.5.10 / V6 a table created after the migration does not give anon INSERT, UPDATE or DELETE', async (db) => {
  await db.exec('RESET ROLE; CREATE TABLE public.t_057_new(id int PRIMARY KEY);');
  const flags = (await db.query(`
    SELECT has_table_privilege('anon', 'public.t_057_new', 'INSERT') AS i,
           has_table_privilege('anon', 'public.t_057_new', 'UPDATE') AS u,
           has_table_privilege('anon', 'public.t_057_new', 'DELETE') AS d`)).rows[0];
  assert.equal(flags.i, false);
  assert.equal(flags.u, false);
  assert.equal(flags.d, false);
  const def = (await db.query(`SELECT defaclrole::regrole::text AS grantor, defaclacl::text AS acl
    FROM pg_default_acl WHERE defaclnamespace = 'public'::regnamespace`)).rows;
  for (const row of def) {
    // Write letters a w d D x t must not be granted to anon (aclitem group name = anon).
    assert.doesNotMatch(String(row.acl), /anon[^=]*=[^/]*[awdDxt]/, `grantor ${row.grantor} acl=${row.acl}`);
  }
});

// I.5.11 drop is safe when absent and twice; V10.
await check('I.5.11 / V10 DROP TABLE IF EXISTS is safe when the bak table is absent', async (db) => {
  const present = (await db.query(`SELECT to_regclass('public._bak_t1171_alfalfa_20261122') AS c`)).rows[0].c;
  assert.equal(present, null);
  await db.exec('DROP TABLE IF EXISTS public._bak_t1171_alfalfa_20261122;');
  await db.exec('DROP TABLE IF EXISTS public._bak_t1171_alfalfa_20261122;');
  const stamp = (await db.query('SELECT DISTINCT schema_version AS v FROM public.operations')).rows;
  assert.deepEqual(stamp.map((r) => Number(r.v)), [57]);
});

await check('I.5.11 drop removes a present bak table and is safe to run twice (idempotent 057)', async (db) => {
  const gone = (await db.query(`SELECT to_regclass('public._bak_t1171_alfalfa_20261122') AS c`)).rows[0].c;
  assert.equal(gone, null);
  const countBefore = (await db.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows[0].n;
  await db.exec(migration057); // idempotent re-apply
  const countAfter = (await db.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows[0].n;
  assert.equal(countAfter, countBefore);
}, { withBak: true });

// V9 operation_members policies untouched (names/cmds/roles stay the 056 set).
await check('V9 operation_members policies are the 056 set (057 does not touch them)', async (db) => {
  const pols = (await db.query(`
    SELECT policyname, cmd, roles
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'operation_members'
    ORDER BY 1`)).rows;
  assert.deepEqual(pols.map((p) => p.policyname).sort(), [
    'operation_members_delete', 'operation_members_insert', 'operation_members_select', 'operation_members_update',
  ]);
  for (const p of pols) {
    const roles = Array.isArray(p.roles) ? p.roles : [p.roles];
    assert.deepEqual(roles, ['authenticated'], p.policyname);
  }
});

// T3 record-only listing.
await check('T3 record every public SECURITY DEFINER function with anon EXECUTE and search_path', async (db) => {
  const list = (await db.query(`
    SELECT p.proname,
           pg_get_function_identity_arguments(p.oid) AS args,
           p.prosecdef,
           p.proconfig,
           has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
           has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef
    ORDER BY 1, 2`)).rows;
  console.log('T3 SECURITY DEFINER functions in public (PGlite catalog after 057; prod was not queried):');
  for (const row of list) {
    const cfg = Array.isArray(row.proconfig) ? row.proconfig.join(',') : String(row.proconfig || '');
    console.log(`  ${row.proname}(${row.args}) anon_exec=${row.anon_exec} auth_exec=${row.auth_exec} proconfig=${cfg}`);
  }
  const claims = list.filter((r) => r.proname === 'claim_invite_by_token' || r.proname === 'claim_pending_invite');
  assert.equal(claims.length, 2);
  for (const row of claims) {
    assert.equal(row.anon_exec, false, row.proname);
    assert.equal(row.auth_exec, true, row.proname);
    const cfg = Array.isArray(row.proconfig) ? row.proconfig.join(',') : String(row.proconfig || '');
    assert.match(cfg, /search_path=public,\s*pg_temp/);
  }
  const assistant = list.find((r) => r.proname === 'assistant_discard_empty_start');
  assert.ok(assistant, 'fixture includes the 041 function so T3 can record it');
  assert.equal(assistant.anon_exec, false);
  const aCfg = Array.isArray(assistant.proconfig) ? assistant.proconfig.join(',') : String(assistant.proconfig || '');
  assert.match(aCfg, /search_path=/);
});

// I.7.6 rollback, then stamp 56, open INSERT policies restored, 016 RPCs restored.
await check('I.7.6 rollback restores pre-057 INSERT policies, anon grants, 016 RPCs and stamp 56', async (db) => {
  await db.exec(rollback);
  const stamp = (await db.query('SELECT DISTINCT schema_version AS v FROM public.operations')).rows.map((r) => Number(r.v));
  assert.deepEqual(stamp, [56]);
  const open = (await db.query(`
    SELECT tablename FROM pg_policies
    WHERE schemaname = 'public' AND cmd = 'INSERT' AND (with_check IS NULL OR with_check = 'true')
    ORDER BY 1`)).rows.map((r) => r.tablename);
  for (const t of TABLES_49) assert.ok(open.includes(t), `rollback missing open INSERT on ${t}`);
  const bak = (await db.query(`SELECT to_regclass('public._bak_t1171_alfalfa_20261122') AS c`)).rows[0].c;
  assert.equal(bak, null, 'rollback must not recreate the bak table');
  const rpc = (await db.query(`
    SELECT proname, proconfig, has_function_privilege('anon', oid, 'EXECUTE') AS anon_exec
    FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace AND proname IN ('claim_invite_by_token', 'claim_pending_invite')`)).rows;
  for (const row of rpc) {
    const cfg = Array.isArray(row.proconfig) ? row.proconfig.join(',') : String(row.proconfig || '');
    assert.ok(!/search_path=public,\s*pg_temp/.test(cfg), `${row.proname} should not keep the 057 search_path after rollback`);
    assert.equal(row.anon_exec, true, row.proname);
  }
  await as(db, 'anon');
  const id = randomUUID();
  const landed = await insertAndCount(db, 'farms', { id, operation_id: OP1 }, { role: 'anon' });
  assert.equal(landed.threw, null, landed.threw && landed.threw.message);
  assert.equal(landed.n, 1, 'anon insert should work again after rollback');
});


// B1 (#388 comment 2694): applying as a non-superuser must skip a foreign grantor
// (prod: postgres is not a member of supabase_admin) instead of aborting 057.
await check('B1 non-superuser applier skips a foreign default-privilege grantor; 057 and rollback succeed', async (db) => {
  await prepareNonSuperApplier(db);
  const before = await defaultAcls(db);
  const foreignBefore = before.find((r) => r.grantor === FOREIGN_GRANTOR);
  assert.ok(foreignBefore, 'foreign grantor should have a default ACL');
  assert.equal(aclHasAnonWrite(foreignBefore.acl), true);
  const applierBefore = before.find((r) => r.grantor === APPLIER);
  assert.ok(applierBefore, 'applier should have a default ACL');
  assert.equal(aclHasAnonWrite(applierBefore.acl), true);

  await db.exec(`SET ROLE ${APPLIER}`);
  await db.exec(migration057);
  await db.exec('RESET ROLE');

  const after057 = await defaultAcls(db);
  const foreignAfter057 = after057.find((r) => r.grantor === FOREIGN_GRANTOR);
  assert.ok(foreignAfter057);
  assert.equal(foreignAfter057.acl, foreignBefore.acl, 'foreign grantor default ACL must be unchanged after 057');
  const applierAfter057 = after057.find((r) => r.grantor === APPLIER);
  assert.ok(applierAfter057);
  assert.equal(aclHasAnonWrite(applierAfter057.acl), false, 'applier default ACL must no longer grant anon writes');

  await db.exec(`SET ROLE ${APPLIER}`);
  await db.exec(rollback);
  await db.exec('RESET ROLE');

  const afterRb = await defaultAcls(db);
  const foreignAfterRb = afterRb.find((r) => r.grantor === FOREIGN_GRANTOR);
  assert.ok(foreignAfterRb);
  assert.equal(foreignAfterRb.acl, foreignBefore.acl, 'foreign grantor default ACL must be unchanged after rollback');
  const applierAfterRb = afterRb.find((r) => r.grantor === APPLIER);
  assert.ok(applierAfterRb);
  assert.equal(aclHasAnonWrite(applierAfterRb.acl), true, 'rollback should restore applier anon writes');
}, { apply057: false });

console.log(`OK ${passed} checks`);
