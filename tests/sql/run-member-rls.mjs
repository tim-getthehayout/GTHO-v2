// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// PGLITE_MODULE points at a scratch-installed @electric-sql/pglite@0.5.15.
// Covers migration 056 (#536): owner/admin RLS, helpers and the update guard on
// operation_members. Brief: session_briefs/MEMBER_RLS_056_2026-12-01.md §6 matrix rows 1-16,
// plus idempotent re-apply, catalog checks and the §4 rollback.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { create as createOpMember, toSupabaseShape as memberToSb } from '../../src/entities/operation-member.js';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const migration = readFileSync(new URL('../../supabase/migrations/056_operation_members_owner_admin_rls.sql', import.meta.url), 'utf8');
// MEMBER_RLS_BRIEF overrides the brief path (used only to prove the guard below fails loudly).
const briefPath = process.env.MEMBER_RLS_BRIEF || new URL('../../session_briefs/MEMBER_RLS_056_2026-12-01.md', import.meta.url);
const brief = readFileSync(briefPath, 'utf8');
// The brief's "Rollback SQL" section (section 4) is the SQL the apply card will carry, so the test restores
// exactly that. If the heading or its ```sql block is missing or changed, fail loudly: never pass silently.
function extractRollbackSql(text) {
  const lines = text.split('\n');
  const heading = lines.findIndex((line) => /^#{1,6}\s.*Rollback SQL/.test(line));
  if (heading === -1) throw new Error('member-rls harness: no heading containing "Rollback SQL" in session_briefs/MEMBER_RLS_056_2026-12-01.md. The rollback test reads that section; restore the heading or update this harness.');
  let open = -1;
  for (let i = heading + 1; i < lines.length; i++) {
    if (/^#{1,6}\s/.test(lines[i])) break; // next heading: the block must sit under this one
    if (lines[i].startsWith('```sql')) { open = i; break; }
  }
  if (open === -1) throw new Error('member-rls harness: the "Rollback SQL" heading has no ```sql block under it in the brief.');
  const close = lines.findIndex((line, i) => i > open && line.startsWith('```'));
  if (close === -1) throw new Error('member-rls harness: the "Rollback SQL" ```sql block in the brief is not closed.');
  const sql = lines.slice(open + 1, close).join('\n') + '\n';
  for (const marker of ['DROP TRIGGER IF EXISTS operation_members_update_guard', 'CREATE POLICY operation_members_select', 'CREATE POLICY operation_members_delete', 'COMMIT;']) {
    if (!sql.includes(marker)) throw new Error(`member-rls harness: the rollback SQL block in the brief does not contain "${marker}"; it is not the section 4 rollback.`);
  }
  return sql;
}
let rollback;
try {
  rollback = extractRollbackSql(brief);
  // Guard self-check: each broken brief must be refused, so the lookup can never pass silently.
  const noHeading = brief.replace(/^(#{1,6}\s.*)Rollback SQL/m, '$1Undo');
  const noBlock = brief.replace(/^(#{1,6}\s.*Rollback SQL[^\n]*\n)/m, '$1\n## Next\n');
  const wrongBlock = brief.replace(/(Rollback SQL[\s\S]*?```sql\n)[\s\S]*?```/, '$1SELECT 1;\n```');
  for (const [name, text] of [['no heading', noHeading], ['no block under the heading', noBlock], ['wrong block', wrongBlock]]) {
    assert.throws(() => extractRollbackSql(text), /member-rls harness/, `rollback guard must reject: ${name}`);
  }
} catch (error) {
  console.error(`FAIL ${error.message}`);
  process.exit(1);
}

const uuid = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OP = (n) => uuid('0', n); // operations
const U = {
  owner: uuid('1', 1), admin: uuid('1', 2), admin2: uuid('1', 3), tm: uuid('1', 4), tm2: uuid('1', 5),
  owner2: uuid('1', 6), stranger: uuid('1', 7), newcomer: uuid('1', 8), onboarding: uuid('1', 9),
  invitee: uuid('1', 10), invitee2: uuid('1', 11), pendingUser: uuid('1', 12),
};
const M = { // member row ids (all in OP1 unless noted)
  owner: uuid('2', 1), admin: uuid('2', 2), admin2: uuid('2', 3), tm: uuid('2', 4), tm2: uuid('2', 5),
  owner2: uuid('2', 6), pendTm: uuid('2', 7), pendAdmin: uuid('2', 8), stranger: uuid('2', 9), op4Pending: uuid('2', 10),
};
const TOKEN = { pendTm: uuid('3', 1), pendAdmin: uuid('3', 2) };
const OP1 = OP(1), OP2 = OP(2), OP3 = OP(3), OP4 = OP(4), OP5 = OP(5), OP6 = OP(6);
let passed = 0;

async function fixture() {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    CREATE TABLE public.operations(id uuid PRIMARY KEY, name text, schema_version integer NOT NULL DEFAULT 55);
    -- Prod shape of operation_members (brief §1).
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
    -- 016 claim RPCs, created by the superuser (owner postgres), exactly as in migration 016.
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
    -- 020 policies (self-only, TO public).
    ALTER TABLE public.operation_members ENABLE ROW LEVEL SECURITY;
    CREATE POLICY operation_members_select ON public.operation_members FOR SELECT USING (user_id = auth.uid());
    CREATE POLICY operation_members_insert ON public.operation_members FOR INSERT WITH CHECK (user_id = auth.uid());
    CREATE POLICY operation_members_update ON public.operation_members FOR UPDATE USING (user_id = auth.uid());
    CREATE POLICY operation_members_delete ON public.operation_members FOR DELETE USING (user_id = auth.uid());
    -- A 045-style table whose policies subquery operation_members (row 16).
    CREATE TABLE public.historical_feedings(id uuid PRIMARY KEY, operation_id uuid NOT NULL REFERENCES public.operations(id), note text);
    ALTER TABLE public.historical_feedings ENABLE ROW LEVEL SECURITY;
    CREATE POLICY historical_feedings_select ON public.historical_feedings FOR SELECT TO authenticated
      USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL));
    CREATE POLICY historical_feedings_insert ON public.historical_feedings FOR INSERT TO authenticated
      WITH CHECK (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL));
    -- Supabase default privileges: the table keeps today's grants.
    GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;`);
  for (const user of Object.values(U)) await db.query('INSERT INTO auth.users(id) VALUES ($1)', [user]);
  for (let n = 1; n <= 6; n++) await db.query('INSERT INTO public.operations(id, name) VALUES ($1, $2)', [OP(n), `Op ${n}`]);
  const seed = (id, op, user, name, role, { token = null, accepted = true } = {}) => db.query(
    `INSERT INTO public.operation_members(id, operation_id, user_id, display_name, email, role, invite_token, invited_at, accepted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,now(),$8)`,
    [id, op, user, name, `${name.toLowerCase().replace(/ /g, '.')}@example.com`, role, token, accepted && user ? new Date().toISOString() : null]);
  await seed(M.owner, OP1, U.owner, 'Owner One', 'owner');
  await seed(M.admin, OP1, U.admin, 'Admin One', 'admin');
  await seed(M.admin2, OP1, U.admin2, 'Admin Two', 'admin');
  await seed(M.tm, OP1, U.tm, 'Team One', 'team_member');
  await seed(M.tm2, OP1, U.tm2, 'Team Two', 'team_member');
  await seed(M.owner2, OP1, U.owner2, 'Owner Two', 'owner');
  await seed(M.pendTm, OP1, null, 'Pending Team', 'team_member', { token: TOKEN.pendTm });
  await seed(M.pendAdmin, OP1, null, 'Pending Admin', 'admin', { token: TOKEN.pendAdmin });
  await seed(M.stranger, OP2, U.stranger, 'Stranger Owner', 'owner');
  await seed(M.op4Pending, OP4, null, 'Only Pending', 'team_member', { token: uuid('3', 9) });
  await db.exec(migration);
  await db.exec(`INSERT INTO public.historical_feedings VALUES ('${uuid('4', 1)}','${OP1}','op1 row'),('${uuid('4', 2)}','${OP2}','op2 row')`);
  return db;
}

async function check(name, work) {
  const db = await fixture();
  try { await work(db); } finally { await db.close(); }
  passed++;
  console.log(`PASS ${name}`);
}
async function as(db, role, user = null) {
  await db.exec(`RESET ROLE; SET ROLE ${role}; ${user ? `SET request.jwt.claim.sub='${user}';` : `RESET request.jwt.claim.sub;`}`);
}
const rows = async (db, sql, params) => (await db.query(sql, params)).rows;
const count = async (db, sql, params) => (await rows(db, sql, params)).length;
const RLS = /row-level security|operation_members:/i;
async function refused(db, sql, params, pattern = RLS) { await assert.rejects(db.query(sql, params), pattern); }
async function member(db, id) { return (await db.query('SELECT * FROM public.operation_members WHERE id = $1', [id])).rows[0]; }
async function asSuper(db, fn) { await db.exec('RESET ROLE'); const out = await fn(); return out; }
async function insertRow(db, row) {
  const cols = Object.keys(row);
  return db.query(`INSERT INTO public.operation_members (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row));
}
// The sync queue sends .upsert(record, { onConflict: 'id' }); PostgREST turns it into this statement.
async function upsertRow(db, row) {
  const cols = Object.keys(row);
  const sets = cols.filter((c) => c !== 'id').map((c) => `${c} = EXCLUDED.${c}`).join(', ');
  return db.query(
    `INSERT INTO public.operation_members (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')})
     ON CONFLICT (id) DO UPDATE SET ${sets}`, Object.values(row));
}
const update = async (db, id, sets) => {
  const cols = Object.keys(sets);
  return db.query(`UPDATE public.operation_members SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING id`, [id, ...Object.values(sets)]);
};
const remove = async (db, id) => (await db.query('DELETE FROM public.operation_members WHERE id = $1 RETURNING id', [id])).rows.length;
// Exact createInvite row (src/features/settings/member-management.js:324-335).
function inviteRow(operationId, over = {}) {
  const now = new Date().toISOString();
  return {
    operation_id: operationId, display_name: 'Thomas', email: 'thomas@example.com', role: 'team_member',
    invite_token: randomUUID(), invited_at: now, user_id: null, created_at: now, updated_at: now, ...over,
  };
}
const later = () => new Date(Date.now() + 60000).toISOString();

// 1
await check('1 owner creates an invite with the exact createInvite row shape, then reads it back', async (db) => {
  const row = inviteRow(OP1);
  assert.deepEqual(Object.keys(row).sort(), ['created_at', 'display_name', 'email', 'invite_token', 'invited_at', 'operation_id', 'role', 'updated_at', 'user_id']);
  await as(db, 'authenticated', U.owner);
  await insertRow(db, row);
  const back = await rows(db, 'SELECT * FROM public.operation_members WHERE invite_token = $1', [row.invite_token]);
  assert.equal(back.length, 1);
  assert.equal(back[0].user_id, null);
  assert.equal(back[0].accepted_at, null);
  assert.equal(back[0].role, 'team_member');
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP1]), 9); // every row of the operation
});

// 2
await check('2 admin creates a team_member invite and an admin invite', async (db) => {
  await as(db, 'authenticated', U.admin);
  await insertRow(db, inviteRow(OP1, { role: 'team_member' }));
  await insertRow(db, inviteRow(OP1, { role: 'admin', email: 'a2@example.com' }));
  assert.equal(await count(db, "SELECT 1 FROM public.operation_members WHERE email IN ('thomas@example.com','a2@example.com')"), 2);
});

// 3
await check('3 team member creates an invite: refused', async (db) => {
  await as(db, 'authenticated', U.tm);
  await refused(db, ...sqlInsert(inviteRow(OP1)));
  await refused(db, ...sqlInsert(inviteRow(OP1, { role: 'admin' })));
});
function sqlInsert(row) {
  const cols = Object.keys(row);
  return [`INSERT INTO public.operation_members (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row)];
}

// 4
await check('4 invite with role owner, non-NULL user_id or accepted_at set: refused, even for the owner', async (db) => {
  for (const actor of [U.owner, U.admin]) {
    await as(db, 'authenticated', actor);
    await refused(db, ...sqlInsert(inviteRow(OP1, { role: 'owner' })));
    await refused(db, ...sqlInsert(inviteRow(OP1, { user_id: U.newcomer })));
    await refused(db, ...sqlInsert(inviteRow(OP1, { accepted_at: new Date().toISOString() })));
  }
  await as(db, 'service_role');
  assert.equal(await count(db, "SELECT 1 FROM public.operation_members WHERE email = 'thomas@example.com'"), 0);
});

// 5
await check('5 stranger (member of OP2 only): sees 0 rows of OP1 and cannot insert into OP1', async (db) => {
  await as(db, 'authenticated', U.stranger);
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP1]), 0);
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members'), 1); // only own row
  const now = new Date().toISOString();
  const self = { operation_id: OP1, user_id: U.stranger, display_name: 'S', email: 's@example.com', accepted_at: now };
  await refused(db, ...sqlInsert({ ...self, role: 'team_member' }));
  await refused(db, ...sqlInsert({ ...self, role: 'owner' }));
  await refused(db, ...sqlInsert(inviteRow(OP1)));
  assert.equal((await update(db, M.tm, { display_name: 'hacked' })).rows.length, 0);
  assert.equal(await remove(db, M.tm), 0);
  // Upsert onto an existing OP1 row with the stranger's own user_id gets past INSERT but not UPDATE.
  await refused(db, ...sqlUpsert({ id: M.owner, operation_id: OP1, user_id: U.stranger, display_name: 'S', email: 's@example.com', role: 'owner' }));
  await refused(db, ...sqlUpsert({ id: M.tm, operation_id: OP1, user_id: U.stranger, display_name: 'S', email: 's@example.com', role: 'team_member' }));
  await as(db, 'service_role');
  assert.equal((await member(db, M.owner)).user_id, U.owner);
});
function sqlUpsert(row) {
  const cols = Object.keys(row);
  const sets = cols.filter((c) => c !== 'id').map((c) => `${c} = EXCLUDED.${c}`).join(', ');
  return [`INSERT INTO public.operation_members (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) ON CONFLICT (id) DO UPDATE SET ${sets}`, Object.values(row)];
}

// 6
await check('6 bootstrap: self as owner of an empty operation only', async (db) => {
  const now = new Date().toISOString();
  const self = (op, role, user = U.newcomer) => ({ operation_id: op, user_id: user, display_name: 'New', email: 'new@example.com', role, accepted_at: now });
  await as(db, 'authenticated', U.newcomer);
  await insertRow(db, self(OP3, 'owner')); // empty operation
  await refused(db, ...sqlInsert(self(OP1, 'owner'))); // has accepted rows
  await refused(db, ...sqlInsert(self(OP4, 'owner'))); // has only a pending row
  await refused(db, ...sqlInsert(self(OP5, 'team_member'))); // empty, wrong role
  await refused(db, ...sqlInsert(self(OP5, 'admin')));
  await refused(db, ...sqlInsert(self(OP5, 'owner', U.owner))); // not self
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP3]), 1);
  // Once OP3 has a row, a second user can no longer bootstrap it.
  await as(db, 'authenticated', U.onboarding);
  await refused(db, ...sqlInsert(self(OP3, 'owner', U.onboarding)));
});

// 7
await check('7 onboarding createOpMember row sent as an upsert passes; a replay passes and changes nothing', async (db) => {
  const record = createOpMember({
    operationId: OP6, userId: U.onboarding, displayName: 'onb', email: 'onb@example.com',
    role: 'owner', acceptedAt: new Date().toISOString(),
  });
  const sb = memberToSb(record);
  await as(db, 'authenticated', U.onboarding);
  await upsertRow(db, sb); // branch (b)
  const first = await member(db, record.id);
  assert.equal(first.role, 'owner');
  await upsertRow(db, sb); // retry: branch (c)
  assert.deepEqual(await member(db, record.id), first);
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP6]), 1);
});

// 8
await check('8 owner upserts another member row with is_dev flipped; a team member upserting another row is refused', async (db) => {
  await as(db, 'service_role');
  const sbTm = memberToSb({
    id: M.tm, operationId: OP1, userId: U.tm, displayName: 'Team One', email: 'team.one@example.com', phone: null,
    role: 'team_member', inviteToken: null, invitedAt: null, acceptedAt: (await member(db, M.tm)).accepted_at.toISOString(),
    isDev: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  await as(db, 'authenticated', U.owner);
  await upsertRow(db, sbTm);
  await as(db, 'service_role');
  assert.equal((await member(db, M.tm)).is_dev, true);
  await as(db, 'authenticated', U.tm2);
  await refused(db, ...sqlUpsert({ ...sbTm, is_dev: false }));
  await as(db, 'service_role');
  assert.equal((await member(db, M.tm)).is_dev, true);
});

// 9
await check('9 admin cannot set owner or edit the owner row (updated_at-only replay passes); owner cannot demote an owner', async (db) => {
  await as(db, 'authenticated', U.admin);
  await refused(db, ...sqlUpdate(M.tm, { role: 'owner' }));
  await refused(db, ...sqlUpdate(M.admin, { role: 'owner' }));
  await refused(db, ...sqlUpdate(M.owner, { display_name: 'Boss' }));
  await refused(db, ...sqlUpdate(M.owner, { is_dev: true }));
  await refused(db, ...sqlUpdate(M.owner, { role: 'admin' }));
  assert.equal((await update(db, M.owner, { updated_at: later() })).rows.length, 1);
  const owner = await asSuper(db, () => member(db, M.owner));
  await as(db, 'authenticated', U.admin);
  const replay = { id: owner.id, operation_id: OP1, user_id: owner.user_id, display_name: owner.display_name, email: owner.email, phone: owner.phone, role: 'owner', invite_token: null, invited_at: owner.invited_at, accepted_at: owner.accepted_at, is_dev: owner.is_dev, created_at: owner.created_at, updated_at: later() };
  await upsertRow(db, replay);
  // The owner cannot demote themselves or another owner, or grant owner.
  await as(db, 'authenticated', U.owner);
  await refused(db, ...sqlUpdate(M.owner, { role: 'admin' }));
  await refused(db, ...sqlUpdate(M.owner, { role: 'team_member' }));
  await refused(db, ...sqlUpdate(M.owner2, { role: 'admin' }));
  await refused(db, ...sqlUpdate(M.tm, { role: 'owner' }));
  // Admin <-> team_member is allowed for the owner and for an admin.
  assert.equal((await update(db, M.tm, { role: 'admin' })).rows.length, 1);
  assert.equal((await update(db, M.tm, { role: 'team_member' })).rows.length, 1);
  await as(db, 'authenticated', U.admin);
  assert.equal((await update(db, M.tm2, { role: 'admin' })).rows.length, 1);
  await as(db, 'service_role');
  assert.equal((await member(db, M.owner)).role, 'owner');
  assert.equal((await member(db, M.owner2)).role, 'owner');
  assert.equal((await member(db, M.owner)).display_name, 'Owner One');
});
function sqlUpdate(id, sets) {
  const cols = Object.keys(sets);
  return [`UPDATE public.operation_members SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING id`, [id, ...Object.values(sets)]];
}

// 10
await check('10 team member changes own display_name/email/phone, never role/is_dev/invite fields or another row', async (db) => {
  await as(db, 'authenticated', U.tm);
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP1]), 1); // Mv0: own row only
  await update(db, M.tm, { display_name: 'Renamed', email: 'renamed@example.com', phone: '555-0100', updated_at: later() });
  const mine = await member(db, M.tm);
  assert.deepEqual([mine.display_name, mine.email, mine.phone], ['Renamed', 'renamed@example.com', '555-0100']);
  await refused(db, ...sqlUpdate(M.tm, { role: 'admin' }));
  await refused(db, ...sqlUpdate(M.tm, { role: 'owner' }));
  await refused(db, ...sqlUpdate(M.tm, { is_dev: true }));
  await refused(db, ...sqlUpdate(M.tm, { invite_token: randomUUID() }));
  await refused(db, ...sqlUpdate(M.tm, { invited_at: later() }));
  assert.equal((await update(db, M.tm2, { display_name: 'nope' })).rows.length, 0);
  assert.equal((await update(db, M.pendTm, { display_name: 'nope' })).rows.length, 0);
  const after = await member(db, M.tm);
  assert.equal(after.role, 'team_member');
  assert.equal(after.is_dev, false);
});

// 11
await check('11 no client caller changes operation_id, user_id or accepted_at, the owner included', async (db) => {
  for (const actor of [U.owner, U.admin, U.tm]) {
    await as(db, 'authenticated', actor);
    const own = actor === U.owner ? M.owner : actor === U.admin ? M.admin : M.tm;
    await refused(db, ...sqlUpdate(own, { operation_id: OP2 }));
    await refused(db, ...sqlUpdate(own, { user_id: U.stranger }));
    await refused(db, ...sqlUpdate(own, { user_id: null }));
    await refused(db, ...sqlUpdate(own, { accepted_at: null }));
    await refused(db, ...sqlUpdate(own, { accepted_at: later() }));
    if (actor !== U.tm) {
      await refused(db, ...sqlUpdate(M.tm2, { operation_id: OP2 }));
      await refused(db, ...sqlUpdate(M.tm2, { user_id: actor }));
      await refused(db, ...sqlUpdate(M.pendTm, { user_id: actor })); // cannot self-claim a pending invite
      await refused(db, ...sqlUpdate(M.pendTm, { accepted_at: later() }));
    }
  }
  await as(db, 'service_role');
  assert.equal((await member(db, M.pendTm)).user_id, null);
  assert.equal((await member(db, M.tm2)).operation_id, OP1);
});

// 12
await check('12 Regenerate: invite_token changes on a pending row, refused on an accepted row', async (db) => {
  for (const actor of [U.admin, U.owner]) {
    await as(db, 'authenticated', actor);
    const next = randomUUID();
    assert.equal((await update(db, M.pendTm, { invite_token: next, updated_at: later() })).rows.length, 1);
    assert.equal((await member(db, M.pendTm)).invite_token, next);
    await refused(db, ...sqlUpdate(M.tm, { invite_token: randomUUID() }));
    await refused(db, ...sqlUpdate(M.admin2, { invite_token: randomUUID() }));
  }
});

// 13
await check('13 delete rules: owner, admin and team member', async (db) => {
  await as(db, 'authenticated', U.owner);
  assert.equal(await remove(db, M.admin), 1);
  assert.equal(await remove(db, M.tm), 1);
  assert.equal(await remove(db, M.pendTm), 1);
  assert.equal(await remove(db, M.owner), 0); // not their own row
  assert.equal(await remove(db, M.owner2), 1); // any row except their own (another owner included)
  await as(db, 'service_role');
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE id = $1', [M.owner]), 1);
});
await check('13 delete rules: admin removes team members and pending invites only', async (db) => {
  await as(db, 'authenticated', U.admin);
  assert.equal(await remove(db, M.tm), 1);
  assert.equal(await remove(db, M.pendAdmin), 1); // D2: pending admin invite
  assert.equal(await remove(db, M.pendTm), 1);
  assert.equal(await remove(db, M.owner), 0);
  assert.equal(await remove(db, M.owner2), 0);
  assert.equal(await remove(db, M.admin2), 0); // another accepted admin
  assert.equal(await remove(db, M.admin), 0); // their own row
  assert.equal(await remove(db, M.tm2), 1);
  await as(db, 'service_role');
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP1]), 4);
});
await check('13 delete rules: team member deletes nothing (not even their own row)', async (db) => {
  await as(db, 'authenticated', U.tm);
  for (const id of [M.tm, M.tm2, M.pendTm, M.admin, M.owner]) assert.equal(await remove(db, id), 0);
  await as(db, 'service_role');
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP1]), 8);
});

// 14
await check('14 claim_invite_by_token end to end: the trigger lets the claim through, the new team member then sees only their own row (Mv0)', async (db) => {
  await as(db, 'authenticated', U.owner);
  const row = inviteRow(OP1, { email: 'invitee@example.com' });
  await insertRow(db, row);
  await as(db, 'authenticated', U.invitee);
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP1]), 0); // not yet a member
  await db.query('SELECT claim_invite_by_token($1, $2)', [row.invite_token, U.invitee]);
  const mine = (await rows(db, 'SELECT * FROM public.operation_members WHERE user_id = $1', [U.invitee]))[0];
  assert.equal(mine.user_id, U.invitee);
  assert.ok(mine.accepted_at);
  assert.equal(mine.invite_token, null);
  assert.equal(mine.role, 'team_member');
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP1]), 1); // Mv0: a team member sees only their own row, not the member list
  assert.equal(await count(db, 'SELECT 1 FROM public.historical_feedings'), 1); // row 16 path for the new member
  // The claimed token is spent: a second claim changes nothing.
  await as(db, 'authenticated', U.invitee2);
  await db.query('SELECT claim_invite_by_token($1, $2)', [row.invite_token, U.invitee2]);
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE user_id = $1', [U.invitee2]), 0);
});
await check('14 claim_pending_invite end to end', async (db) => {
  await as(db, 'authenticated', U.admin);
  const row = inviteRow(OP1, { email: 'invitee2@example.com', role: 'admin' });
  await insertRow(db, row);
  await as(db, 'authenticated', U.invitee2);
  await db.query('SELECT claim_pending_invite($1, $2)', ['invitee2@example.com', U.invitee2]);
  const mine = (await rows(db, 'SELECT * FROM public.operation_members WHERE user_id = $1', [U.invitee2]))[0];
  assert.equal(mine.accepted_at != null, true);
  assert.equal(mine.invite_token, null);
  assert.equal(mine.role, 'admin');
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members WHERE operation_id = $1', [OP1]), 9); // an admin sees the whole list
  // As an accepted admin the new member can now create an invite.
  await insertRow(db, inviteRow(OP1, { email: 'next@example.com' }));
});

// 15
await check('15 anon sees nothing and every write is refused without a helper permission error; service_role updates any column', async (db) => {
  await as(db, 'anon');
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members'), 0);
  const leak = /permission denied for function/i;
  for (const [sql, params] of [sqlInsert(inviteRow(OP1)), sqlUpsert({ id: M.tm, operation_id: OP1, display_name: 'x', email: 'x@example.com' })]) {
    await assert.rejects(db.query(sql, params), (e) => RLS.test(e.message) && !leak.test(e.message));
  }
  assert.equal((await update(db, M.tm, { display_name: 'anon' })).rows.length, 0);
  assert.equal(await remove(db, M.tm), 0);
  for (const fn of ['is_operation_member(uuid)', 'is_operation_admin(uuid)', 'is_operation_owner(uuid)', 'operation_has_members(uuid)', 'operation_member_row_exists(uuid,uuid)']) {
    assert.equal((await rows(db, `SELECT has_function_privilege('anon', 'public.${fn}', 'EXECUTE') AS ok`))[0].ok, false);
    assert.equal((await rows(db, `SELECT has_function_privilege('authenticated', 'public.${fn}', 'EXECUTE') AS ok`))[0].ok, true);
  }
  await as(db, 'service_role');
  await update(db, M.owner, { role: 'admin', is_dev: true, display_name: 'svc', invite_token: randomUUID() });
  await update(db, M.tm, { operation_id: OP2 });
  const svc = await member(db, M.owner);
  assert.deepEqual([svc.role, svc.is_dev, svc.display_name], ['admin', true, 'svc']);
  assert.equal((await member(db, M.tm)).operation_id, OP2);
});

// 16
await check('16 other tables\' member subqueries (045 pattern) resolve for an accepted member, with no recursion', async (db) => {
  for (const [actor, expected] of [[U.owner, 1], [U.admin, 1], [U.tm, 1], [U.stranger, 1], [U.newcomer, 0]]) {
    await as(db, 'authenticated', actor);
    assert.equal(await count(db, 'SELECT 1 FROM public.historical_feedings'), expected);
  }
  await as(db, 'authenticated', U.tm);
  await db.query(`INSERT INTO public.historical_feedings VALUES ('${uuid('4', 3)}','${OP1}','new')`);
  await refused(db, `INSERT INTO public.historical_feedings VALUES ('${uuid('4', 4)}','${OP2}','nope')`);
});

// Extras: catalog proofs, idempotent re-apply, stamp, rollback.
await check('catalog: four TO authenticated policies, five SECURITY DEFINER helpers with fixed search_path, trigger present, stamp 56', async (db) => {
  const policies = await rows(db, "SELECT policyname, cmd, roles::text AS roles FROM pg_policies WHERE tablename = 'operation_members' ORDER BY cmd");
  assert.deepEqual(policies.map((p) => [p.policyname, p.cmd]), [
    ['operation_members_delete', 'DELETE'], ['operation_members_insert', 'INSERT'],
    ['operation_members_select', 'SELECT'], ['operation_members_update', 'UPDATE']]);
  for (const p of policies) assert.equal(p.roles, '{authenticated}');
  const procs = await rows(db, `SELECT proname, prosecdef, provolatile, proconfig::text AS cfg FROM pg_proc
    WHERE proname IN ('is_operation_member','is_operation_admin','is_operation_owner','operation_has_members','operation_member_row_exists') ORDER BY proname`);
  assert.equal(procs.length, 5);
  for (const p of procs) { assert.equal(p.prosecdef, true); assert.equal(p.provolatile, 's'); assert.match(p.cfg, /search_path=public/); }
  const guard = await rows(db, "SELECT prosecdef FROM pg_proc WHERE proname = 'guard_operation_member_update'");
  assert.equal(guard[0].prosecdef, false); // SECURITY INVOKER on purpose
  assert.equal((await rows(db, "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'operation_members_update_guard' AND NOT tgisinternal"))[0].n, 1);
  assert.deepEqual((await rows(db, 'SELECT DISTINCT schema_version FROM public.operations')).map((r) => r.schema_version), [56]);
  assert.equal((await rows(db, "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'operation_members'"))[0].relrowsecurity, true);
});
await check('re-applying 056 is idempotent', async (db) => {
  await db.exec(migration);
  assert.equal((await rows(db, "SELECT count(*)::int AS n FROM pg_policies WHERE tablename = 'operation_members'"))[0].n, 4);
  await as(db, 'authenticated', U.owner);
  await insertRow(db, inviteRow(OP1));
});
await check('§4 rollback restores the four 020 policies exactly and removes the trigger and helpers', async (db) => {
  await db.exec(rollback);
  const policies = await rows(db, "SELECT policyname, cmd, roles::text AS roles, qual, with_check FROM pg_policies WHERE tablename = 'operation_members' ORDER BY cmd");
  assert.deepEqual(policies.map((p) => [p.policyname, p.cmd, p.roles, p.qual, p.with_check]), [
    ['operation_members_delete', 'DELETE', '{public}', '(user_id = auth.uid())', null],
    ['operation_members_insert', 'INSERT', '{public}', null, '(user_id = auth.uid())'],
    ['operation_members_select', 'SELECT', '{public}', '(user_id = auth.uid())', null],
    ['operation_members_update', 'UPDATE', '{public}', '(user_id = auth.uid())', null]]);
  assert.equal((await rows(db, "SELECT count(*)::int AS n FROM pg_proc WHERE proname IN ('is_operation_member','is_operation_admin','is_operation_owner','operation_has_members','operation_member_row_exists','guard_operation_member_update')"))[0].n, 0);
  assert.equal((await rows(db, "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'operation_members_update_guard'"))[0].n, 0);
  await as(db, 'authenticated', U.owner);
  assert.equal(await count(db, 'SELECT 1 FROM public.operation_members'), 1); // 020: own row only
});

console.log(`Member RLS 056: ${passed} PostgreSQL/WASM check groups passed. No live database accessed.`);
