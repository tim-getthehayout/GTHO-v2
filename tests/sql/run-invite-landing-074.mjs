// Disposable PostgreSQL/WASM only. Never accepts a database URL.
// 074 (invite landing): get_invite_preview and case-insensitive claim_pending_invite.
// Brief: session_briefs/ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md §2 and §4.
// Do not run this against a live database. PGlite only.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const PGLITE_MODULE = process.env.PGLITE_MODULE || '';
const { PGlite } = await import(PGLITE_MODULE || '@electric-sql/pglite');
const { pgcrypto } = await import(PGLITE_MODULE
  ? new URL('./contrib/pgcrypto.js', pathToFileURL(PGLITE_MODULE)).href
  : '@electric-sql/pglite/contrib/pgcrypto');

const MIGRATIONS = new URL('../../supabase/migrations/', import.meta.url);
const migration074 = readFileSync(new URL('074_invite_landing_rpc.sql', MIGRATIONS), 'utf8');
const rollback074 = readFileSync(new URL('./074-invite-landing-rollback.sql', import.meta.url), 'utf8');

for (const marker of [
  'BEGIN;',
  'COMMIT;',
  "FILE ONLY until Tim's apply card with a verified backup.",
  'CREATE OR REPLACE FUNCTION public.get_invite_preview(p_token uuid)',
  'RETURNS TABLE(operation_name text, invited_email text, invited_name text, role text)',
  'STABLE',
  'SECURITY DEFINER',
  "SET search_path TO ''",
  "RAISE EXCEPTION 'get_invite_preview: not available to a connected assistant'",
  "USING ERRCODE = '42501'",
  'IF p_token IS NULL THEN',
  'AND om.user_id IS NULL',
  'AND om.accepted_at IS NULL',
  'REVOKE ALL ON FUNCTION public.get_invite_preview(uuid) FROM PUBLIC;',
  'GRANT EXECUTE ON FUNCTION public.get_invite_preview(uuid) TO anon, authenticated;',
  'CREATE OR REPLACE FUNCTION public.claim_pending_invite(p_email text, p_user_id uuid)',
  'WHERE lower(email) = lower(p_email)',
  "SET search_path TO 'public', 'pg_temp'",
  'UPDATE public.operations SET schema_version = 74 WHERE schema_version < 74;',
]) assert.ok(migration074.includes(marker), '074 SQL must contain "' + marker + '"');

assert.equal(migration074.includes('WHERE email = p_email'), false, '074 must not keep the case-sensitive email match');
assert.equal(migration074.includes('claim_invite_by_token'), false, '074 must not touch claim_invite_by_token');
assert.equal(/CREATE POLICY/i.test(migration074), false, '074 must not add a policy');
assert.equal(/ALTER TABLE/i.test(migration074), false, '074 must not alter a table');
assert.equal(/GRANT SELECT/i.test(migration074), false, '074 must not grant table select');
assert.equal(migration074.includes('GRANT EXECUTE ON FUNCTION public.claim_pending_invite'), false, '074 must not re-grant claim_pending_invite');
assert.equal(/REVOKE ALL ON FUNCTION public\.claim_pending_invite/i.test(migration074), false, '074 must not revoke claim_pending_invite');
assert.match(rollback074, /DROP FUNCTION IF EXISTS public\.get_invite_preview\(uuid\)/);
assert.match(rollback074, /WHERE email = p_email/);
assert.match(rollback074, /schema_version = 73 WHERE schema_version = 74/);

const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const OP = uuid(1);
const TOKEN_OPEN = uuid(11);
const TOKEN_CLAIMED = uuid(12);
const TOKEN_CANCELLED = uuid(13);
const TOKEN_PETE = uuid(14);
const TOKEN_OTHER = uuid(15);
const TOKEN_EXACT = uuid(16);
const USER_CLAIMED = uuid(21);
const USER_PETE = uuid(22);
const USER_OTHER = uuid(23);
const USER_EXACT = uuid(24);
const UNKNOWN = uuid(99);

let passed = 0;
const sqlState = (err) => err?.code || err?.sqlState || err?.cause?.code || '';

async function check(name, fn) {
  await fn();
  passed += 1;
  console.log('ok ' + name);
}

async function newDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto SCHEMA extensions;
    GRANT USAGE ON SCHEMA extensions TO PUBLIC;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
    GRANT USAGE ON SCHEMA auth TO PUBLIC;
    GRANT USAGE ON SCHEMA public TO anon, authenticated;

    CREATE TABLE public.operations(
      id uuid PRIMARY KEY, name text, schema_version integer);
    CREATE TABLE public.operation_members(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      operation_id uuid NOT NULL,
      user_id uuid,
      display_name text,
      email text,
      role text,
      accepted_at timestamptz,
      invite_token uuid,
      updated_at timestamptz);
    CREATE TABLE public.gtho_test_flags(is_bot boolean NOT NULL DEFAULT false);
    INSERT INTO public.gtho_test_flags (is_bot) VALUES (false);
    CREATE FUNCTION public.is_bot() RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
      AS $$ SELECT is_bot FROM public.gtho_test_flags $$;

    CREATE OR REPLACE FUNCTION public.claim_pending_invite(p_email text, p_user_id uuid)
     RETURNS void
     LANGUAGE plpgsql
     SECURITY DEFINER
     SET search_path TO 'public', 'pg_temp'
    AS $function$
    BEGIN
      IF public.is_bot() THEN RAISE EXCEPTION 'claim_pending_invite: not available to a connected assistant' USING ERRCODE = '42501'; END IF;
      IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'claim_pending_invite: not authorized' USING ERRCODE = '42501';
      END IF;
      IF lower(auth.jwt() ->> 'email') IS DISTINCT FROM lower(p_email) THEN
        RAISE EXCEPTION 'claim_pending_invite: not authorized' USING ERRCODE = '42501';
      END IF;
      UPDATE public.operation_members
      SET user_id = p_user_id,
          accepted_at = now(),
          invite_token = NULL,
          updated_at = now()
      WHERE email = p_email
        AND user_id IS NULL;
    END;
    $function$;
    REVOKE ALL ON FUNCTION public.claim_pending_invite(text, uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.claim_pending_invite(text, uuid) TO authenticated;
  `);
  return db;
}

async function asRole(db, role, fn) {
  await db.exec('BEGIN');
  await db.exec('SET LOCAL ROLE ' + role);
  try {
    const out = await fn();
    await db.exec('COMMIT');
    return out;
  } catch (err) {
    try { await db.exec('ROLLBACK'); } catch { /* aborted */ }
    throw err;
  }
}

async function preview(db, role, token) {
  return asRole(db, role, () => db.query(
    'SELECT operation_name, invited_email, invited_name, role FROM public.get_invite_preview($1)',
    [token],
  ));
}

const db = await newDb();
try {
  await db.query(
    `INSERT INTO public.operations (id, name, schema_version) VALUES ($1, 'North Pasture', 73)`,
    [OP],
  );
  await db.query(
    `INSERT INTO public.operation_members
       (operation_id, display_name, email, role, invite_token)
     VALUES
       ($1, 'Invited Person', 'invited@example.com', 'member', $2),
       ($1, 'Already In', 'used@example.com', 'member', $3),
       ($1, 'Pete Example', 'Pete@Example.com', 'member', $4),
       ($1, 'Other Example', 'Other@Example.com', 'editor', $5)`,
    [OP, TOKEN_OPEN, TOKEN_CLAIMED, TOKEN_PETE, TOKEN_OTHER],
  );
  await db.query(
    `UPDATE public.operation_members
        SET user_id = $1, accepted_at = now()
      WHERE invite_token = $2`,
    [USER_CLAIMED, TOKEN_CLAIMED],
  );
  await db.query(
    `INSERT INTO public.operation_members
       (operation_id, display_name, email, role, invite_token)
     VALUES ($1, 'Cancelled', 'gone@example.com', 'member', $2)`,
    [OP, TOKEN_CANCELLED],
  );
  await db.query('DELETE FROM public.operation_members WHERE invite_token = $1', [TOKEN_CANCELLED]);

  await db.exec(migration074);

  await check('anon preview of an unclaimed token', async () => {
    const res = await preview(db, 'anon', TOKEN_OPEN);
    assert.equal(res.rows.length, 1);
    assert.deepEqual(res.rows[0], {
      operation_name: 'North Pasture',
      invited_email: 'invited@example.com',
      invited_name: 'Invited Person',
      role: 'member',
    });
  });

  await check('authenticated preview of an unclaimed token', async () => {
    const res = await preview(db, 'authenticated', TOKEN_OPEN);
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].operation_name, 'North Pasture');
  });

  await check('unknown uuid returns 0 rows', async () => {
    const res = await preview(db, 'anon', UNKNOWN);
    assert.equal(res.rows.length, 0);
  });

  await check('claimed row returns 0 rows', async () => {
    const res = await preview(db, 'anon', TOKEN_CLAIMED);
    assert.equal(res.rows.length, 0);
  });

  await check('cancelled row returns 0 rows', async () => {
    const res = await preview(db, 'anon', TOKEN_CANCELLED);
    assert.equal(res.rows.length, 0);
  });

  await check('null token returns 0 rows', async () => {
    const res = await asRole(db, 'anon', () => db.query(
      'SELECT * FROM public.get_invite_preview($1::uuid)',
      [null],
    ));
    assert.equal(res.rows.length, 0);
  });

  await check('bot is rejected 42501', async () => {
    await db.exec('UPDATE public.gtho_test_flags SET is_bot = true');
    await db.exec('BEGIN');
    await db.exec('SET LOCAL ROLE anon');
    let err = null;
    try {
      await db.query('SELECT * FROM public.get_invite_preview($1)', [TOKEN_OPEN]);
    } catch (e) {
      err = e;
    }
    try { await db.exec('ROLLBACK'); } catch { /* aborted by the exception */ }
    await db.exec('UPDATE public.gtho_test_flags SET is_bot = false');
    assert.ok(err, 'bot call must throw');
    assert.equal(sqlState(err), '42501');
    assert.match(String(err.message), /not available to a connected assistant/);
  });

  await check('PUBLIC has no execute; anon and authenticated do', async () => {
    const res = await db.query(`
      SELECT p.proacl::text AS acl
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'get_invite_preview'`);
    assert.equal(res.rows.length, 1);
    const acl = res.rows[0].acl;
    assert.doesNotMatch(acl, /(^\{|,)=X\//);
    assert.match(acl, /anon=X\//);
    assert.match(acl, /authenticated=X\//);
    const select = await db.query(
      `SELECT has_table_privilege('anon', 'public.operation_members', 'SELECT') AS ok`,
    );
    assert.equal(select.rows[0].ok, false);
  });

  async function claimAs(userId, authEmail, pEmail) {
    await db.exec('BEGIN');
    await db.query(
      `SELECT set_config('request.jwt.claims', $1, true)`,
      [JSON.stringify({ sub: userId, email: authEmail })],
    );
    await db.exec('SET LOCAL ROLE authenticated');
    try {
      await db.query('SELECT public.claim_pending_invite($1, $2)', [pEmail, userId]);
      await db.exec('COMMIT');
    } catch (err) {
      try { await db.exec('ROLLBACK'); } catch { /* aborted */ }
      throw err;
    }
  }

  await check('claim matches mixed-case invite email against a lowercase auth email', async () => {
    await claimAs(USER_PETE, 'pete@example.com', 'pete@example.com');
    const res = await db.query(
      `SELECT user_id, invite_token, accepted_at IS NOT NULL AS accepted
         FROM public.operation_members WHERE lower(email) = 'pete@example.com'`,
    );
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].user_id, USER_PETE);
    assert.equal(res.rows[0].invite_token, null);
    assert.equal(res.rows[0].accepted, true);
  });

  await check('claim matches mixed-case invite email against an uppercase auth email', async () => {
    await claimAs(USER_OTHER, 'OTHER@EXAMPLE.COM', 'OTHER@EXAMPLE.COM');
    const res = await db.query(
      `SELECT user_id, invite_token, accepted_at IS NOT NULL AS accepted, role
         FROM public.operation_members WHERE lower(email) = 'other@example.com'`,
    );
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].user_id, USER_OTHER);
    assert.equal(res.rows[0].invite_token, null);
    assert.equal(res.rows[0].accepted, true);
    assert.equal(res.rows[0].role, 'editor');
  });

  await check('stamp is 74', async () => {
    const res = await db.query('SELECT schema_version FROM public.operations WHERE id = $1', [OP]);
    assert.equal(res.rows[0].schema_version, 74);
  });

  await db.exec(rollback074);

  await check('rollback drops the preview and restores the case-sensitive claim', async () => {
    const gone = await db.query(`SELECT to_regprocedure('public.get_invite_preview(uuid)') AS sig`);
    assert.equal(gone.rows[0].sig, null);
    const src = await db.query(`SELECT prosrc FROM pg_proc WHERE proname = 'claim_pending_invite'`);
    assert.match(src.rows[0].prosrc, /WHERE email = p_email/);
    assert.equal(src.rows[0].prosrc.includes('lower(email) = lower(p_email)'), false);
    const stamp = await db.query('SELECT schema_version FROM public.operations WHERE id = $1', [OP]);
    assert.equal(stamp.rows[0].schema_version, 73);
  });

  await check('after rollback a lowercase auth email does not bind a mixed-case invite', async () => {
    await db.query(
      `INSERT INTO public.operation_members
         (operation_id, display_name, email, role, invite_token)
       VALUES ($1, 'Pete Again', 'Pete@Example.com', 'member', $2)`,
      [OP, TOKEN_EXACT],
    );
    await claimAs(USER_EXACT, 'pete@example.com', 'pete@example.com');
    const res = await db.query(
      `SELECT user_id FROM public.operation_members WHERE invite_token = $1`,
      [TOKEN_EXACT],
    );
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].user_id, null);
  });

  await check('after rollback an exact-case auth email still binds', async () => {
    await claimAs(USER_EXACT, 'Pete@Example.com', 'Pete@Example.com');
    const res = await db.query(
      `SELECT user_id, invite_token, accepted_at IS NOT NULL AS accepted
         FROM public.operation_members WHERE email = 'Pete@Example.com' AND user_id = $1`,
      [USER_EXACT],
    );
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].invite_token, null);
    assert.equal(res.rows[0].accepted, true);
  });

  console.log('invite landing 074: ' + passed + ' passed');
} finally {
  await db.close();
}
