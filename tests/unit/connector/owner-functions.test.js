/**
 * @file #437 PR B P2b/P2c (#555, #556) — the owner-only connect step (GO-A′ claim-first) and
 * Connected assistants / Disconnect (060 §8.3), against a fake Auth + PostgREST. Synthetic ids.
 * Brief BOT_CONNECTOR_PR_B_2026-12-04.md §5 and §9 tests 7–8; #653 (CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md
 * §2–§3, §8): the owner's Approve is the only client gate (two-step inspect → approve), kind from the
 * redirect host, optional emergency deny list, GTHO_CONNECTOR_ENABLED still the kill switch.
 * #653 follow-up (Design comment 3854): N1 replay-safe Deny/expiry/losing-Approve; N2 real GoTrue
 * authorization shape; N4 a second owner on the same farm.
 * #653 follow-up 2 (Design comments 3893 and 3925): F1 lookup error after insert 409 is a
 * replay refusal (no tearDown); F2 unique-label 409 with no row for this bot is cleanup/ban.
 * #653 follow-up 3 (Design comment 3933): re-check existingConnection before Deny, expiry, and
 * precheck-label-taken tearDown; a row or a failed lookup is a replay (no ban).
 * #653 follow-up 4 (Design comment 3942): Deny rechecks before mint and Auth-deny.
 */
import { describe, it, expect } from 'vitest';
import { createProvisionHandler, normalizeLabel, cleanClientName } from '../../../src/features/connector/server/provision.js';
import { createConnectionsHandler } from '../../../src/features/connector/server/connections.js';
import {
  readAdminConfig, BAN_DURATION, parseClientDeny, isClientDenied, clientKindFor, redirectHostOf,
} from '../../../src/features/connector/server/config.js';
import { OP_A, OP_B, SUPABASE_URL, ANON, SERVICE } from './fake-supabase.js';

const OWNER = '00000000-0000-4000-8000-0000000e0001';
const ADMIN = '00000000-0000-4000-8000-0000000e0002';
const TEAM = '00000000-0000-4000-8000-0000000e0003';
const OWNER_B = '00000000-0000-4000-8000-0000000e0004';
const OWNER2 = '00000000-0000-4000-8000-0000000e0006';
const BOT = '00000000-0000-4000-8000-0000000e0005';
const NEW_CONN = '00000000-0000-4000-8000-0000000f0001';
const NEW_BOT = '00000000-0000-4000-8000-0000000f0002';
const CLIENT_ID = 'client-grok-test';
const AUTH_ID = 'authz_test_0001';
const ORIGIN = 'https://app.example.test';
const forOwner = (extra = {}) => ({ action: 'inspect', operation_id: OP_A, authorization_id: AUTH_ID, member_user_id: OWNER, ...extra });
const CURSOR_CALLBACK = 'https://www.cursor.com/agents/mcp/oauth/callback';

const BASE_ENV = {
  GTHO_CONNECTOR_ENABLED: 'true', SUPABASE_URL, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE,
  GTHO_CONNECTOR_ORIGINS: ORIGIN,
};
// No GTHO_CONNECTOR_CLIENTS at all (#653): the owner functions must start without it.
const configWith = (extra = {}) => readAdminConfig({ ...BASE_ENV, ...extra }).config;
const config = configWith();

const TOKENS = { 'owner-jwt': OWNER, 'owner2-jwt': OWNER2, 'admin-jwt': ADMIN, 'team-jwt': TEAM, 'ownerb-jwt': OWNER_B, 'bot-jwt': BOT, 'minted-bot-jwt': NEW_BOT };

/** In-memory Auth + PostgREST with the few filters these functions use. */
function createWorld(opts = {}) {
  const db = {
    operation_members: [
      { operation_id: OP_A, user_id: OWNER, role: 'owner', accepted_at: 't', display_name: 'Pat Owner' },
      { operation_id: OP_A, user_id: OWNER2, role: 'owner', accepted_at: 't', display_name: 'Sam Owner' },
      { operation_id: OP_A, user_id: ADMIN, role: 'admin', accepted_at: 't', display_name: 'Alex Admin' },
      { operation_id: OP_A, user_id: TEAM, role: 'team_member', accepted_at: 't', display_name: 'Tay Team' },
      { operation_id: OP_B, user_id: OWNER_B, role: 'owner', accepted_at: 't', display_name: 'Bo Owner' },
      { operation_id: OP_A, user_id: BOT, role: 'bot', accepted_at: 't', display_name: 'Old Assistant' },
    ],
    connector_connections: opts.connections ?? [],
    connector_audit_events: [],
  };
  const users = new Map();
  const requests = [];
  const ok = (body, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fail = (status, body = { message: 'nope' }) => ok(body, status);
  const match = (row, params) => {
    for (const [k, v] of params) {
      if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
      if (v === 'is.null' && row[k] != null) return false;
      if (v === 'not.is.null' && row[k] == null) return false;
      if (v.startsWith('eq.') && String(row[k]) !== v.slice(3)) return false;
      if (v.startsWith('in.(') && !v.slice(4, -1).split(',').includes(String(row[k]))) return false;
    }
    return true;
  };
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body ? JSON.parse(init.body) : undefined;
    const method = init.method ?? 'GET';
    const token = headers.authorization?.replace(/^Bearer /, '');
    requests.push({ path: url.pathname, search: url.search, method, token, headers, body });
    const forced = opts.fail?.({ path: url.pathname, method, body, token });
    if (forced) return forced;
    const p = url.pathname;
    if (p === '/auth/v1/user') return TOKENS[token] ? ok({ id: TOKENS[token], app_metadata: token === 'bot-jwt' ? { gtho_bot: true } : {} }) : fail(401);
    if (p === '/auth/v1/admin/users' && method === 'POST') { users.set(NEW_BOT, { ...body, id: NEW_BOT }); return ok({ id: NEW_BOT, ...body }); }
    if (p.startsWith('/auth/v1/admin/users/') && method === 'GET') { const u = users.get(p.split('/').pop()); return u ? ok(u) : fail(404); }
    if (p.startsWith('/auth/v1/admin/users/') && method === 'PUT') {
      const id = p.split('/').pop();
      const prev = users.get(id) ?? { id };
      const next = { ...prev, ...body };
      if (body.app_metadata) {
        // GoTrue merges app_metadata and drops keys set to null.
        next.app_metadata = { ...(prev.app_metadata ?? {}), ...body.app_metadata };
        for (const [k, v] of Object.entries(next.app_metadata)) if (v === null) delete next.app_metadata[k];
      }
      users.set(id, next);
      return ok({ id });
    }
    if (p.startsWith('/auth/v1/admin/oauth/clients/') && method === 'GET') {
      return opts.registered ? ok({ client_id: p.split('/').pop(), ...opts.registered }) : fail(404);
    }
    if (p === '/auth/v1/admin/generate_link') return ok({ properties: { hashed_token: 'hashed-test' } });
    if (p === '/auth/v1/verify') {
      const banned = [...users.values()].some((u) => u.ban_duration && body.token_hash);
      return banned && opts.banBlocksMint !== false ? fail(400, { error_code: 'user_banned' }) : ok({ access_token: 'minted-bot-jwt', user: { id: NEW_BOT } });
    }
    if (p === `/auth/v1/oauth/authorizations/${AUTH_ID}` && method === 'GET') {
      if (opts.noClient) return ok({ authorization_id: AUTH_ID });
      // N2: the real GoTrue shape uses client.id / client.name, not client_id / client_name.
      if (opts.goTrueShape) {
        return ok({
          redirect_uri: opts.redirectUri === null ? undefined : (opts.redirectUri ?? CURSOR_CALLBACK),
          client: { id: opts.clientId ?? CLIENT_ID, name: opts.clientName ?? 'Cursor' },
        });
      }
      const details = { authorization_id: AUTH_ID, client: { client_id: opts.clientId ?? CLIENT_ID, client_name: opts.clientName ?? 'Grok' } };
      if (opts.redirectUri !== null) details.redirect_uri = opts.redirectUri ?? CURSOR_CALLBACK;
      return ok(details);
    }
    if (p === `/auth/v1/oauth/authorizations/${AUTH_ID}/consent`) return ok({ redirect_url: 'https://client.example.test/cb?code=abc' });
    if (p === '/auth/v1/logout') return ok(undefined, 204);
    const t = /^\/rest\/v1\/([a-z_]+)$/.exec(p)?.[1];
    if (t) {
      const rows = db[t];
      if (method === 'GET') return ok(rows.filter((r) => match(r, url.searchParams)));
      if (method === 'POST') { rows.push({ ...body }); return ok(undefined, 201); }
      if (method === 'PATCH') { const hit = rows.filter((r) => match(r, url.searchParams)); for (const r of hit) Object.assign(r, body); return ok(hit); }
      if (method === 'DELETE') { const hit = rows.filter((r) => match(r, url.searchParams)); db[t] = rows.filter((r) => !hit.includes(r)); return ok(hit); }
    }
    return fail(404, { message: `no route ${p}` });
  };
  return { fetch, db, users, requests };
}

const req = (token, body) => new Request('https://fn.test/x', {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
});
async function send(handler, token, body) {
  const res = await handler(req(token, body));
  return { status: res.status, body: await res.json() };
}
const T0 = '2026-12-04T13:00:00Z';
const provisionWith = (world, { cfg = config, at = T0 } = {}) => createProvisionHandler({ config: cfg, fetch: world.fetch, randomUUID: () => NEW_CONN, now: () => new Date(at) });
const confirmBody = (action, extra = {}) => ({ action, operation_id: OP_A, inspect_id: NEW_BOT, ...extra });
const connectionsWith = (world) => createConnectionsHandler({ config, fetch: world.fetch, now: () => new Date('2026-12-04T14:00:00Z') });
const authPaths = (world, token) => world.requests.filter((r) => r.path.startsWith('/auth/v1/oauth/') && (!token || r.token === token));

describe('config (#653: no client allowlist; optional emergency deny list; kill switch)', () => {
  it('starts without GTHO_CONNECTOR_CLIENTS, and ignores a leftover one (valid or not)', () => {
    expect(readAdminConfig(BASE_ENV).ok).toBe(true);
    expect(config).not.toHaveProperty('clients');
    for (const leftover of ['{"client-grok-test":"grok_bot"}', 'not json', '{}', '{"x":"chatgpt"}']) {
      const loaded = readAdminConfig({ ...BASE_ENV, GTHO_CONNECTOR_CLIENTS: leftover });
      expect(loaded.ok).toBe(true);
      expect(loaded.config).not.toHaveProperty('clients');
    }
  });
  it('GTHO_CONNECTOR_ENABLED stays the kill switch; origins are still required and validated', () => {
    expect(readAdminConfig({ ...BASE_ENV, GTHO_CONNECTOR_ENABLED: 'false' }).reason).toBe('disabled');
    expect(readAdminConfig({ ...BASE_ENV, GTHO_CONNECTOR_ENABLED: 'yes' }).reason).toBe('disabled');
    expect(readAdminConfig({ ...BASE_ENV, GTHO_CONNECTOR_ENABLED: undefined }).reason).toBe('missing:GTHO_CONNECTOR_ENABLED');
    expect(readAdminConfig({ ...BASE_ENV, GTHO_CONNECTOR_ORIGINS: undefined }).reason).toBe('missing:GTHO_CONNECTOR_ORIGINS');
    expect(readAdminConfig({ ...BASE_ENV, GTHO_CONNECTOR_ORIGINS: 'http://evil.test' }).reason).toBe('invalid:GTHO_CONNECTOR_ORIGINS');
  });
  it('the deny list is optional: missing, blank or [] denies nobody; an invalid value fails closed (503)', () => {
    for (const value of [undefined, '', '   ', '[]', ' [ ] ']) {
      const loaded = readAdminConfig({ ...BASE_ENV, GTHO_CONNECTOR_CLIENT_DENY: value });
      expect(loaded.ok).toBe(true);
      expect(loaded.config.clientDeny).toEqual([]);
    }
    for (const value of ['not json', '{"a":1}', '"evil.example"', '[1]', '[""]', '["ok", null]', `["${'x'.repeat(201)}"]`]) {
      expect(readAdminConfig({ ...BASE_ENV, GTHO_CONNECTOR_CLIENT_DENY: value }).reason).toBe('invalid:GTHO_CONNECTOR_CLIENT_DENY');
    }
    expect(parseClientDeny('["Evil.Example"," client-x "]')).toEqual([{ raw: 'Evil.Example', host: 'evil.example' }, { raw: 'client-x', host: 'client-x' }]);
  });
  it('a deny entry matches a client id exactly and a redirect host case-insensitively', () => {
    const deny = parseClientDeny('["Evil.Example","client-x"]');
    expect(isClientDenied(deny, { clientId: 'client-x', host: 'ok.test' })).toBe(true);
    expect(isClientDenied(deny, { clientId: 'CLIENT-X', host: 'ok.test' })).toBe(false);
    expect(isClientDenied(deny, { clientId: 'c', host: 'EVIL.example' })).toBe(true);
    expect(isClientDenied(deny, { clientId: 'c', host: 'sub.evil.example' })).toBe(false);
    expect(isClientDenied(deny, { clientId: 'c', host: null })).toBe(false);
    expect(isClientDenied([], { clientId: 'client-x', host: 'evil.example' })).toBe(false);
    expect(isClientDenied(undefined, { clientId: 'client-x' })).toBe(false);
  });
  it('the client kind comes from the redirect host, never the name (§2.4)', () => {
    const origins = [ORIGIN, 'https://getthehayout.com'];
    for (const uri of [CURSOR_CALLBACK, 'https://cursor.com/x', 'http://localhost:8787/callback', 'http://127.0.0.1:9/cb']) {
      expect(clientKindFor(redirectHostOf(uri), origins)).toBe('grok_bot');
    }
    expect(clientKindFor(redirectHostOf('https://app.example.test/mcp/cb'), origins)).toBe('gtho_hosted');
    expect(clientKindFor(redirectHostOf('https://GetTheHayOut.com/cb'), origins)).toBe('gtho_hosted');
    for (const uri of ['https://evil.example/cb', 'https://cursor.com.evil.example/cb', 'https://notcursor.com/cb', 'garbage', '', null, undefined, 'javascript:alert(1)']) {
      expect(clientKindFor(redirectHostOf(uri), origins)).toBe('other');
    }
    expect(redirectHostOf('https://User:pw@Www.Cursor.com:8443/a/b?code=secret#x')).toBe('www.cursor.com');
  });
  it('label defaults to Farm Assistant and is 1–60 characters; the declared client name is cleaned and capped', () => {
    expect(normalizeLabel(undefined)).toBe('Farm Assistant');
    expect(normalizeLabel('  Barn   helper ')).toBe('Barn helper');
    expect(() => normalizeLabel('   ')).toThrow();
    expect(() => normalizeLabel('x'.repeat(61))).toThrow();
    expect(cleanClientName('  Grok\u0007  Bot\n ')).toBe('Grok Bot');
    expect(cleanClientName('n'.repeat(200))).toHaveLength(80);
    expect(cleanClientName('   ')).toBeNull();
    expect(cleanClientName(42)).toBeNull();
  });
});

describe('provisioning, step 1: inspect (GO-A′ claim-first, owner only, #653)', () => {
  const inspect = (world, extra = {}, opts) => send(provisionWith(world, opts), 'owner-jwt', forOwner(extra));

  it('claims as the bot and returns only the declared client; no connection, member row, audit or Auth-approve yet', async () => {
    const world = createWorld();
    const { status, body } = await inspect(world, { label: 'Barn Helper', access_level: 'can_save' });
    expect(status).toBe(200);
    expect(body).toEqual({ inspect_id: NEW_BOT, client_name: 'Grok', redirect_host: 'www.cursor.com', client: 'grok_bot' });

    const created = world.requests.find((r) => r.path === '/auth/v1/admin/users');
    expect(created.body).toEqual({
      email: `bot-${NEW_CONN}@gtho-bot.invalid`, email_confirm: true,
      app_metadata: { gtho_bot: true, connection_id: NEW_CONN, operation_id: OP_A },
      user_metadata: { display_name: 'Barn Helper' },
    });
    expect(created.body).not.toHaveProperty('password');
    expect(created.token).toBe(SERVICE);
    // Only the owner's identity check uses the owner token; only the bot session reads the authorization.
    expect(world.requests.filter((r) => r.token === 'owner-jwt').map((r) => r.path)).toEqual(['/auth/v1/user']);
    expect(authPaths(world).map((r) => [r.method, r.token])).toEqual([['GET', 'minted-bot-jwt']]);
    for (const r of authPaths(world)) expect(r.headers).not.toHaveProperty('origin');
    expect(world.requests.filter((r) => r.path === '/auth/v1/logout').map((r) => [r.search, r.token])).toEqual([['?scope=local', 'minted-bot-jwt']]);

    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.db.operation_members.some((m) => m.user_id === NEW_BOT)).toBe(false);
    expect(world.db.connector_audit_events).toHaveLength(0);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');

    // The pending authorization is only in the bot user's app_metadata, for 10 minutes.
    expect(world.users.get(NEW_BOT).app_metadata).toEqual({
      gtho_bot: true, connection_id: NEW_CONN, operation_id: OP_A,
      pending: {
        authorization_id: AUTH_ID, expires_at: '2026-12-04T13:10:00.000Z', owner_user_id: OWNER,
        label: 'Barn Helper', access_level: 'can_save', member_user_id: OWNER,
        client: 'grok_bot', oauth_client_id: CLIENT_ID, client_name: 'Grok', redirect_host: 'www.cursor.com',
      },
    });
    // No token, password or authorization id in the reply or in any table.
    expect(JSON.stringify(body)).not.toMatch(/jwt|hashed|service|authz/);
    expect(JSON.stringify(world.db)).not.toContain(AUTH_ID);
  });

  it('an OAuth client in no list at all can be approved: kind other, a "Grok Bot" name on a non-Cursor host is still other (S3, S4, S6)', async () => {
    const world = createWorld({ clientId: 'someone-else', clientName: 'Grok Bot', redirectUri: 'https://evil.example/cb?code=secret' });
    const { status, body } = await inspect(world);
    expect(status).toBe(200);
    expect(body).toEqual({ inspect_id: NEW_BOT, client_name: 'Grok Bot', redirect_host: 'evil.example', client: 'other' });
    expect(JSON.stringify(body)).not.toContain('secret');
    expect((await send(provisionWith(world), 'owner-jwt', confirmBody('approve'))).status).toBe(200);
    expect(world.db.connector_connections[0]).toMatchObject({ oauth_client_id: 'someone-else', client: 'other' });
  });

  it('reads the real GoTrue authorization shape { redirect_uri, client: { id, name } } (N2)', async () => {
    const world = createWorld({ goTrueShape: true, clientId: 'gottrue-client', clientName: 'Cursor', redirectUri: CURSOR_CALLBACK });
    const { status, body } = await send(provisionWith(world), 'owner-jwt', forOwner());
    expect(status).toBe(200);
    expect(body).toEqual({ inspect_id: NEW_BOT, client_name: 'Cursor', redirect_host: 'www.cursor.com', client: 'grok_bot' });
    expect(world.users.get(NEW_BOT).app_metadata.pending).toMatchObject({
      oauth_client_id: 'gottrue-client', client_name: 'Cursor', redirect_host: 'www.cursor.com', client: 'grok_bot',
    });
    expect(world.requests.some((r) => r.path.startsWith('/auth/v1/admin/oauth/clients/'))).toBe(false);
  });

  it('derives the kind from the redirect host: localhost → grok_bot, a GTHO origin host → gtho_hosted', async () => {
    const local = await inspect(createWorld({ redirectUri: 'http://localhost:8787/callback' }));
    expect(local.body).toMatchObject({ redirect_host: 'localhost', client: 'grok_bot' });
    const hosted = await inspect(createWorld({ redirectUri: 'https://app.example.test/mcp/callback' }));
    expect(hosted.body).toMatchObject({ redirect_host: 'app.example.test', client: 'gtho_hosted' });
  });

  it('with no redirect on the authorization it reads the registered client; with none anywhere the host is unknown and the kind other', async () => {
    const registered = await inspect(createWorld({ redirectUri: null, registered: { client_name: 'Registered', redirect_uris: ['http://localhost:8787/callback', 'https://x.test/cb'] } }));
    expect(registered.body).toMatchObject({ client_name: 'Grok', redirect_host: 'localhost', client: 'grok_bot' });
    const none = await inspect(createWorld({ redirectUri: null }));
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({ redirect_host: null, client: 'other' });
  });

  it('an authorization that names no client cannot be stored: denied as the bot, login banned, nothing connected', async () => {
    const world = createWorld({ noClient: true });
    const { status, body } = await inspect(world);
    expect([status, body.error]).toEqual([403, 'client-not-allowed']);
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get', 'deny']);
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
  });

  for (const [what, deny, extra] of [
    ['client id', '["client-grok-test"]', {}],
    ['redirect host (case-insensitive)', '["WWW.Cursor.com"]', {}],
    ['redirect host of an unknown client', '["evil.example"]', { clientId: 'someone-else', redirectUri: 'https://Evil.Example/cb' }],
  ]) {
    it(`the emergency deny list blocks by ${what}: 403 client-not-allowed, Auth deny, login banned, no connection row, approve_failed (S5)`, async () => {
      const world = createWorld(extra);
      const { status, body } = await inspect(world, {}, { cfg: configWith({ GTHO_CONNECTOR_CLIENT_DENY: deny }) });
      expect([status, body.error]).toEqual([403, 'client-not-allowed']);
      expect(authPaths(world).map((r) => [r.method, r.token, r.body?.action ?? 'get'])).toEqual([['GET', 'minted-bot-jwt', 'get'], ['POST', 'minted-bot-jwt', 'deny']]);
      expect(world.db.connector_connections).toHaveLength(0);
      expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
      expect(world.users.get(NEW_BOT)).not.toHaveProperty('banned_until');
      expect(world.db.connector_audit_events.map((a) => [a.action, a.connection_id])).toEqual([['approve_failed', null]]);
      expect(world.requests.filter((r) => r.path === '/auth/v1/logout').map((r) => r.token)).toEqual(['minted-bot-jwt']);
    });
  }

  it('an empty or non-matching deny list still allows a normal connect', async () => {
    for (const deny of ['[]', '["other.example","client-y"]']) {
      const { status } = await inspect(createWorld(), {}, { cfg: configWith({ GTHO_CONNECTOR_CLIENT_DENY: deny }) });
      expect(status).toBe(200);
    }
  });

  for (const [who, token, audited] of [['admin', 'admin-jwt', true], ['team member', 'team-jwt', true], ['owner of farm B', 'ownerb-jwt', false], ['bot', 'bot-jwt', false]]) {
    it(`refuses the ${who}${audited ? ' (audited refused)' : ''}; creates nothing; never touches OAuth`, async () => {
      const world = createWorld();
      const { status } = await send(provisionWith(world), token, { action: 'inspect', operation_id: OP_A, authorization_id: AUTH_ID });
      expect(status).toBe(403);
      expect(world.requests.some((r) => r.path.startsWith('/auth/v1/admin/'))).toBe(false);
      expect(authPaths(world)).toHaveLength(0);
      expect(world.db.connector_connections).toHaveLength(0);
      expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(audited ? ['refused'] : []);
    });
  }

  it('refuses signed-out and bad-token callers with 401; an unknown or missing action is 400', async () => {
    const world = createWorld();
    expect((await send(provisionWith(world), null, { action: 'inspect', operation_id: OP_A, authorization_id: AUTH_ID })).status).toBe(401);
    expect((await send(provisionWith(world), 'junk', { action: 'inspect', operation_id: OP_A, authorization_id: AUTH_ID })).status).toBe(401);
    expect(world.db.connector_audit_events).toHaveLength(0);
    for (const action of [undefined, 'connect', 'bogus']) {
      const reply = await send(provisionWith(world), 'owner-jwt', { ...forOwner(), action });
      expect([reply.status, reply.body.error]).toEqual([400, 'action-invalid']);
    }
    expect(world.requests.some((r) => r.path === '/auth/v1/admin/users')).toBe(false);
  });

  it('refuses a taken label before creating a login; a second Farm Assistant with its own label is allowed', async () => {
    const existing = [{ id: '00000000-0000-4000-8000-0000000f0009', operation_id: OP_A, kind: 'farm_assistant', label: 'Farm Assistant', revoked_at: null }];
    let world = createWorld({ connections: existing });
    expect((await inspect(world, { label: 'farm assistant ' })).body.error).toBe('label-taken');
    expect(world.requests.some((r) => r.path === '/auth/v1/admin/users')).toBe(false);
    world = createWorld({ connections: existing });
    expect((await inspect(world, { label: 'Second' })).status).toBe(200);
    expect((await send(provisionWith(world), 'owner-jwt', confirmBody('approve'))).body).toEqual({ redirect_url: 'https://client.example.test/cb?code=abc', label: 'Second' });
    expect(world.db.connector_connections.map((c) => c.label).sort()).toEqual(['Farm Assistant', 'Second']);
  });

  it('a claim that fails (authorization gone or already bound) is 409 and leaves a banned, unconnected login', async () => {
    const world = createWorld({ fail: ({ path, method }) => (path === `/auth/v1/oauth/authorizations/${AUTH_ID}` && method === 'GET' ? new Response('{"msg":"not found"}', { status: 404 }) : null) });
    const { status, body } = await inspect(world);
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
  });

  it('rejects a malformed authorization id or label', async () => {
    const world = createWorld();
    expect((await inspect(world, { authorization_id: 'a b' })).body.error).toBe('authorization-required');
    expect((await inspect(world, { label: ' ' })).body.error).toBe('label-invalid');
  });

  it('refuses a farm-assistant connect with no member, a bot member, or a member of another farm; creates nothing', async () => {
    for (const body of [
      { action: 'inspect', operation_id: OP_A, authorization_id: AUTH_ID, label: 'Barn Helper' },
      forOwner({ member_user_id: BOT }),
      forOwner({ member_user_id: OWNER_B }),
    ]) {
      const world = createWorld();
      const { status, body: reply } = await send(provisionWith(world), 'owner-jwt', body);
      expect(status).toBe(400);
      expect(['member-required', 'member-invalid']).toContain(reply.error);
      expect(world.requests.some((r) => r.path === '/auth/v1/admin/users')).toBe(false);
      expect(world.db.connector_connections).toHaveLength(0);
    }
  });
});

describe('provisioning, step 2: the owner\'s Approve or Deny after the declared client is shown (#653)', () => {
  const inspected = async (opts = {}, label) => {
    const world = createWorld(opts);
    const first = await send(provisionWith(world), 'owner-jwt', forOwner({ label, access_level: label ? 'can_save' : undefined }));
    expect(first.status).toBe(200);
    return world;
  };

  it('Approve remints as that bot, writes the rows in 060 §3.4 order, Auth-approves as the bot only, audits name and host, clears the pending state', async () => {
    const world = await inspected({}, 'Barn Helper');
    const before = world.requests.length;
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect(status).toBe(200);
    expect(body).toEqual({ redirect_url: 'https://client.example.test/cb?code=abc', label: 'Barn Helper' });

    const after = world.requests.slice(before);
    // The owner's token is used for nothing but identifying the caller (GO-A′).
    expect(world.requests.filter((r) => r.token === 'owner-jwt').map((r) => r.path)).toEqual(['/auth/v1/user', '/auth/v1/user']);
    const oauth = after.filter((r) => r.path.startsWith('/auth/v1/oauth/'));
    expect(oauth.map((r) => [r.method, r.token])).toEqual([['POST', 'minted-bot-jwt']]);
    expect(oauth[0].body).toEqual({ action: 'approve' });
    expect(after.filter((r) => r.path === '/auth/v1/logout').map((r) => [r.search, r.token])).toEqual([['?scope=local', 'minted-bot-jwt']]);
    expect(after.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/')).map((r) => r.path.replace('/rest/v1/', ''))).toEqual(
      ['connector_connections', 'operation_members', 'connector_audit_events', 'connector_audit_events'],
    );
    expect(world.db.connector_connections).toEqual([{
      id: NEW_CONN, operation_id: OP_A, kind: 'farm_assistant', bot_user_id: NEW_BOT, oauth_client_id: CLIENT_ID,
      client: 'grok_bot', label: 'Barn Helper', created_by: OWNER, access_level: 'can_save', member_user_id: OWNER,
    }]);
    expect(world.db.operation_members.find((m) => m.user_id === NEW_BOT)).toEqual({
      operation_id: OP_A, user_id: NEW_BOT, role: 'bot', display_name: 'Barn Helper', email: `bot-${NEW_CONN}@gtho-bot.invalid`, accepted_at: '2026-12-04T13:00:00.000Z',
    });
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['provision', 'approve']);
    expect(world.db.connector_audit_events[0].detail).toEqual({
      kind: 'farm_assistant', label: 'Barn Helper', access_level: 'can_save', member_user_id: OWNER, client_name: 'Grok', redirect_host: 'www.cursor.com',
    });
    expect(world.db.connector_audit_events[1].detail).toEqual({ client_name: 'Grok', redirect_host: 'www.cursor.com' });
    expect(JSON.stringify(world.db.connector_audit_events)).not.toContain(AUTH_ID);
    expect(world.users.get(NEW_BOT).app_metadata).toEqual({ gtho_bot: true, connection_id: NEW_CONN, operation_id: OP_A });
    expect(JSON.stringify(body)).not.toMatch(/jwt|hashed|service/);
    // Replay: the pending state is gone, so a second Approve is refused and the live login is left alone.
    const again = await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect([again.status, again.body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections[0].revoked_at).toBeUndefined();
  });

  async function approveThenRestorePending(world, at = T0) {
    const pending = { ...world.users.get(NEW_BOT).app_metadata.pending };
    expect((await send(provisionWith(world, { at }), 'owner-jwt', confirmBody('approve'))).status).toBe(200);
    world.users.get(NEW_BOT).app_metadata.pending = pending;
    return pending;
  }

  function assertLive(world) {
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections[0].id).toBe(NEW_CONN);
    expect(world.db.connector_connections[0].revoked_at == null).toBe(true);
    expect(world.db.operation_members.some((m) => m.user_id === NEW_BOT)).toBe(true);
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['provision', 'approve']);
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get', 'approve']);
  }

  it('Deny after a finished Approve, with pending still present, is a replay: no ban, no Auth-deny (N1)', async () => {
    const world = await inspected();
    await approveThenRestorePending(world);
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('deny'));
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    assertLive(world);
  });

  it('an expired Approve or Deny after a finished Approve, with pending still present, is a replay: no ban, no Auth-deny (N1)', async () => {
    for (const action of ['approve', 'deny']) {
      const world = await inspected();
      await approveThenRestorePending(world);
      const { status, body } = await send(provisionWith(world, { at: '2026-12-04T13:11:00Z' }), 'owner-jwt', confirmBody(action));
      expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
      assertLive(world);
    }
  });

  it('a losing Approve 409, when the connection row already exists, is a replay: no ban, no Auth-deny (N1)', async () => {
    const bag = {};
    const world = createWorld({
      fail: ({ path, method }) => {
        if (method === 'POST' && path === '/rest/v1/connector_connections') {
          bag.world.db.connector_connections.push({
            id: NEW_CONN, operation_id: OP_A, kind: 'farm_assistant', bot_user_id: NEW_BOT,
            oauth_client_id: CLIENT_ID, client: 'grok_bot', label: 'Farm Assistant', created_by: OWNER,
            access_level: 'look_only', member_user_id: OWNER, revoked_at: null,
          });
          return new Response(JSON.stringify({ message: 'duplicate', code: '23505' }), {
            status: 409, headers: { 'Content-Type': 'application/json' },
          });
        }
      },
    });
    bag.world = world;
    expect((await send(provisionWith(world), 'owner-jwt', forOwner())).status).toBe(200);
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections).toEqual([expect.objectContaining({ id: NEW_CONN, revoked_at: null })]);
    expect(world.db.operation_members.some((m) => m.user_id === NEW_BOT)).toBe(false);
    expect(world.db.connector_audit_events).toHaveLength(0);
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get']);
  });

  it('an insert 409 that leaves a row for this bot, then a failed lookup, is a replay: no ban, no approve_failed (F1)', async () => {
    const bag = { inserted: false };
    const world = createWorld({
      fail: ({ path, method }) => {
        if (method === 'POST' && path === '/rest/v1/connector_connections') {
          bag.world.db.connector_connections.push({
            id: NEW_CONN, operation_id: OP_A, kind: 'farm_assistant', bot_user_id: NEW_BOT,
            oauth_client_id: CLIENT_ID, client: 'grok_bot', label: 'Farm Assistant', created_by: OWNER,
            access_level: 'look_only', member_user_id: OWNER, revoked_at: null,
          });
          bag.inserted = true;
          return new Response(JSON.stringify({ message: 'duplicate', code: '23505' }), {
            status: 409, headers: { 'Content-Type': 'application/json' },
          });
        }
        if (bag.inserted && method === 'GET' && path === '/rest/v1/connector_connections') {
          return new Response(JSON.stringify({ message: 'select failed' }), {
            status: 500, headers: { 'Content-Type': 'application/json' },
          });
        }
      },
    });
    bag.world = world;
    expect((await send(provisionWith(world), 'owner-jwt', forOwner())).status).toBe(200);
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections).toEqual([expect.objectContaining({ id: NEW_CONN, revoked_at: null })]);
    expect(world.db.operation_members.some((m) => m.user_id === NEW_BOT)).toBe(false);
    expect(world.db.connector_audit_events).toHaveLength(0);
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get']);
  });

  it('an insert 409 from another connection\'s label, with no row for this bot, is cleanup and ban, not a replay (F2)', async () => {
    const other = {
      id: '00000000-0000-4000-8000-0000000f000a', operation_id: OP_A, kind: 'farm_assistant',
      bot_user_id: '00000000-0000-4000-8000-0000000f000b', oauth_client_id: CLIENT_ID, client: 'grok_bot',
      label: 'Farm Assistant', created_by: OWNER, access_level: 'look_only', member_user_id: OWNER, revoked_at: null,
    };
    const world = createWorld({
      fail: ({ path, method }) => {
        if (method === 'POST' && path === '/rest/v1/connector_connections') {
          // Race: another connection took the unique label after assertLabelFree.
          world.db.connector_connections.push(other);
          return new Response(JSON.stringify({ message: 'duplicate', code: '23505' }), {
            status: 409, headers: { 'Content-Type': 'application/json' },
          });
        }
      },
    });
    expect((await send(provisionWith(world), 'owner-jwt', forOwner())).status).toBe(200);
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect([status, body.error]).toEqual([409, 'label-taken']);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
    expect(world.db.connector_connections).toEqual([expect.objectContaining({ id: other.id, revoked_at: null })]);
    expect(world.db.operation_members.some((m) => m.user_id === NEW_BOT)).toBe(false);
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['approve_failed']);
    expect(world.db.connector_audit_events[0].detail).toMatchObject({ stage: 'connection', error: '23505' });
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get']);
  });

  const thisBotConn = () => ({
    id: NEW_CONN, operation_id: OP_A, kind: 'farm_assistant', bot_user_id: NEW_BOT,
    oauth_client_id: CLIENT_ID, client: 'grok_bot', label: 'Farm Assistant', created_by: OWNER,
    access_level: 'look_only', member_user_id: OWNER, revoked_at: null,
  });

  /** After inspect: the first two confirm-time connection GETs are the start-of-confirm lookup. */
  function afterFirstConfirmLookup(world, { insert, insertAfter = 2, failAfter } = {}) {
    const inner = world.fetch;
    let selects = 0;
    world.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? 'GET';
      const isConnGet = method === 'GET' && url.pathname === '/rest/v1/connector_connections';
      if (isConnGet && failAfter != null && selects >= failAfter) {
        return new Response(JSON.stringify({ message: 'select failed' }), {
          status: 500, headers: { 'Content-Type': 'application/json' },
        });
      }
      const res = await inner(input, init);
      if (isConnGet) {
        selects += 1;
        if (insert && selects === insertAfter) world.db.connector_connections.push(insert);
      }
      return res;
    };
  }

  const since = (world, before) => world.requests.slice(before);
  const mintsSince = (reqs) => reqs.filter((r) => r.path === '/auth/v1/admin/generate_link' || r.path === '/auth/v1/verify');
  const logoutsSince = (reqs) => reqs.filter((r) => r.path === '/auth/v1/logout');
  const authDeniesSince = (reqs) => reqs.filter((r) => r.path.includes('/oauth/authorizations/') && r.path.endsWith('/consent') && r.body?.action === 'deny');

  it('Deny is a replay when a row appears after the start-of-confirm lookup: no mint, no Auth-deny, no ban (comment 3942)', async () => {
    const world = await inspected();
    afterFirstConfirmLookup(world, { insert: thisBotConn() });
    const before = world.requests.length;
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('deny'));
    const after = since(world, before);
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(mintsSince(after)).toHaveLength(0);
    expect(logoutsSince(after)).toHaveLength(0);
    expect(authDeniesSince(after)).toHaveLength(0);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections).toEqual([expect.objectContaining({ id: NEW_CONN, revoked_at: null })]);
    expect(world.db.connector_audit_events).toHaveLength(0);
  });

  it('Deny that mints then finds a row before tearDown skips the ban and signs the mint out (comment 3942)', async () => {
    const world = await inspected();
    // Start-of-confirm lookup is two GETs; the pre-mint recheck is the next two. Insert after those four.
    afterFirstConfirmLookup(world, { insert: thisBotConn(), insertAfter: 4 });
    const before = world.requests.length;
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('deny'));
    const after = since(world, before);
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(mintsSince(after).map((r) => r.path)).toEqual(['/auth/v1/admin/generate_link', '/auth/v1/verify']);
    expect(authDeniesSince(after)).toHaveLength(1);
    expect(logoutsSince(after).map((r) => [r.search, r.token])).toEqual([['?scope=local', 'minted-bot-jwt']]);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections).toEqual([expect.objectContaining({ id: NEW_CONN, revoked_at: null })]);
    expect(world.db.connector_audit_events).toHaveLength(0);
  });

  it('an expired confirm is a replay when a row appears after the start-of-confirm lookup: no ban, no approve_failed (comment 3933)', async () => {
    const world = await inspected();
    afterFirstConfirmLookup(world, { insert: thisBotConn() });
    const { status, body } = await send(provisionWith(world, { at: '2026-12-04T13:11:00Z' }), 'owner-jwt', confirmBody('approve'));
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections).toEqual([expect.objectContaining({ id: NEW_CONN, revoked_at: null })]);
    expect(world.db.connector_audit_events).toHaveLength(0);
  });

  it('precheck label-taken is a replay when a row for this bot appears after the start-of-confirm lookup: no ban, no approve_failed (comment 3933)', async () => {
    const world = await inspected();
    afterFirstConfirmLookup(world, { insert: thisBotConn() });
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections).toEqual([expect.objectContaining({ id: NEW_CONN, revoked_at: null })]);
    expect(world.db.connector_audit_events).toHaveLength(0);
  });

  it('Deny whose pre-mint recheck lookup errors is a replay: no mint, no Auth-deny, no ban (comment 3942)', async () => {
    const world = await inspected();
    afterFirstConfirmLookup(world, { failAfter: 2 });
    const before = world.requests.length;
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('deny'));
    const after = since(world, before);
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(mintsSince(after)).toHaveLength(0);
    expect(logoutsSince(after)).toHaveLength(0);
    expect(authDeniesSince(after)).toHaveLength(0);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.db.connector_audit_events).toHaveLength(0);
  });

  it('an expired confirm whose recheck lookup errors is a replay: no ban, no approve_failed (comment 3933)', async () => {
    const world = await inspected();
    afterFirstConfirmLookup(world, { failAfter: 2 });
    const { status, body } = await send(provisionWith(world, { at: '2026-12-04T13:11:00Z' }), 'owner-jwt', confirmBody('approve'));
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.db.connector_audit_events).toHaveLength(0);
  });

  it('precheck label-taken whose recheck lookup errors is a replay: no ban, no approve_failed (comment 3933)', async () => {
    const other = {
      id: '00000000-0000-4000-8000-0000000f000c', operation_id: OP_A, kind: 'farm_assistant',
      bot_user_id: '00000000-0000-4000-8000-0000000f000d', oauth_client_id: CLIENT_ID, client: 'grok_bot',
      label: 'Farm Assistant', created_by: OWNER, access_level: 'look_only', member_user_id: OWNER, revoked_at: null,
    };
    const world = await inspected();
    afterFirstConfirmLookup(world, { insert: other, failAfter: 3 });
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.db.connector_connections).toEqual([expect.objectContaining({ id: other.id, revoked_at: null })]);
    expect(world.db.connector_audit_events).toHaveLength(0);
  });

  it('a second owner of the same farm cannot finish another owner\'s inspect, and can run their own (N4)', async () => {
    const world = await inspected();
    const refused = await send(provisionWith(world), 'owner2-jwt', confirmBody('approve'));
    expect([refused.status, refused.body.error]).toEqual([409, 'authorization-unavailable']);
    const denied = await send(provisionWith(world), 'owner2-jwt', confirmBody('deny'));
    expect([denied.status, denied.body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.users.get(NEW_BOT).app_metadata.pending).toBeDefined();
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.db.connector_audit_events).toHaveLength(0);
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get']);

    const own = createWorld();
    expect((await send(provisionWith(own), 'owner2-jwt', forOwner({ member_user_id: OWNER2, label: 'Farm Assistant' }))).status).toBe(200);
    const done = await send(provisionWith(own), 'owner2-jwt', confirmBody('approve'));
    expect(done.status).toBe(200);
    expect(own.db.connector_connections[0]).toMatchObject({
      created_by: OWNER2, member_user_id: OWNER2, label: 'Farm Assistant', access_level: 'look_only',
    });
  });

  it('Disconnect (unchanged) still ends a connection that came through Approve (S8)', async () => {
    const world = await inspected({}, 'Barn Helper');
    await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    const { status, body } = await send(connectionsWith(world), 'owner-jwt', { action: 'disconnect', operation_id: OP_A, connection_id: NEW_CONN });
    expect([status, body]).toEqual([200, { disconnected: true, auth_revoked: true }]);
    expect(world.db.connector_connections[0]).toMatchObject({ revoke_reason: 'disconnect', revoked_by: OWNER });
    expect(world.db.operation_members.some((m) => m.user_id === NEW_BOT)).toBe(false);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
  });

  it('an omitted access level fails safe to look_only through both steps; an invalid level is refused at Continue', async () => {
    const world = await inspected();
    await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect(world.db.connector_connections[0]).toMatchObject({ access_level: 'look_only', member_user_id: OWNER, label: 'Farm Assistant' });
    const bad = await send(provisionWith(createWorld()), 'owner-jwt', forOwner({ access_level: 'admin' }));
    expect([bad.status, bad.body.error]).toEqual([400, 'access-invalid']);
  });

  it('Deny after Continue remints, Auth-denies as the bot, bans the login, audits approve_failed, leaves no connected row', async () => {
    const world = await inspected();
    const before = world.requests.length;
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('deny'));
    expect([status, body]).toEqual([200, { denied: true }]);
    const after = world.requests.slice(before);
    expect(after.filter((r) => r.path.startsWith('/auth/v1/oauth/')).map((r) => [r.method, r.token, r.body?.action])).toEqual([['POST', 'minted-bot-jwt', 'deny']]);
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.db.operation_members.some((m) => m.user_id === NEW_BOT)).toBe(false);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
    expect(world.db.connector_audit_events.map((a) => [a.action, a.connection_id])).toEqual([['approve_failed', null]]);
    expect(world.db.connector_audit_events[0].detail).toMatchObject({ stage: 'deny', error: 'denied', client_name: 'Grok', redirect_host: 'www.cursor.com' });
    expect(after.filter((r) => r.path === '/auth/v1/logout').map((r) => r.token)).toEqual(['minted-bot-jwt']);
  });

  it('after the 10 minutes, Approve and Deny both refuse and ban; Auth is never approved', async () => {
    for (const action of ['approve', 'deny']) {
      const world = await inspected();
      const late = '2026-12-04T13:11:00Z';
      const { status, body } = await send(provisionWith(world, { at: late }), 'owner-jwt', confirmBody(action));
      expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
      expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get']);
      expect(world.db.connector_connections).toHaveLength(0);
      expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
      expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['approve_failed']);
      expect(world.db.connector_audit_events[0].detail.stage).toBe('expired');
    }
  });

  it('a deny-list entry added after Continue still blocks at Approve (emergency brake): denied as the bot, banned, nothing connected', async () => {
    const world = await inspected({ clientId: 'someone-else', redirectUri: 'https://evil.example/cb' });
    const cfg = configWith({ GTHO_CONNECTOR_CLIENT_DENY: '["evil.example"]' });
    const { status, body } = await send(provisionWith(world, { cfg }), 'owner-jwt', confirmBody('approve'));
    expect([status, body.error]).toEqual([403, 'client-not-allowed']);
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get', 'deny']);
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['approve_failed']);
  });

  it('only the owner who pressed Continue can finish it: other owners, admins, team members, bots, strangers and bad ids touch nothing', async () => {
    const world = await inspected();
    const refuse = async (token, body, expected) => {
      const reply = await send(provisionWith(world), token, body);
      expect([reply.status, reply.body.error]).toEqual(expected);
    };
    await refuse('ownerb-jwt', confirmBody('approve', { operation_id: OP_B }), [409, 'authorization-unavailable']);
    await refuse('admin-jwt', confirmBody('approve'), [403, 'owner-required']);
    await refuse('team-jwt', confirmBody('deny'), [403, 'owner-required']);
    await refuse('bot-jwt', confirmBody('approve'), [403, 'connected-assistant-refused']);
    await refuse(null, confirmBody('approve'), [401, 'unauthenticated']);
    await refuse('owner-jwt', confirmBody('approve', { inspect_id: 'nope' }), [400, 'inspect-required']);
    await refuse('owner-jwt', confirmBody('approve', { inspect_id: '00000000-0000-4000-8000-0000000fffff' }), [409, 'authorization-unavailable']);
    await refuse('owner-jwt', confirmBody('approve', { inspect_id: BOT }), [409, 'authorization-unavailable']);
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('ban_duration');
    expect(world.users.get(NEW_BOT).app_metadata.pending).toBeDefined();
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get']);
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['refused', 'refused']);
  });

  it('a label taken between Continue and Approve fails with label-taken and ends the pending login', async () => {
    const world = await inspected();
    world.db.connector_connections.push({ id: '00000000-0000-4000-8000-0000000f0009', operation_id: OP_A, kind: 'farm_assistant', label: 'farm assistant', revoked_at: null });
    const { status, body } = await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect([status, body.error]).toEqual([409, 'label-taken']);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get']);
  });

  it('an approve failure after the rows exist ends the connection, drops the member row and bans the login', async () => {
    const world = createWorld({ fail: ({ path, body }) => (path.endsWith('/consent') && body?.action === 'approve' ? new Response('{"msg":"expired"}', { status: 400 }) : null) });
    expect((await send(provisionWith(world), 'owner-jwt', forOwner())).status).toBe(200);
    const { status } = await send(provisionWith(world), 'owner-jwt', confirmBody('approve'));
    expect(status).toBe(502);
    const conn = world.db.connector_connections[0];
    expect(conn).toMatchObject({ revoke_reason: 'disconnect', revoked_by: OWNER, revoked_at: '2026-12-04T13:00:00.000Z', auth_revoked_at: '2026-12-04T13:00:00.000Z' });
    expect(world.db.operation_members.some((m) => m.user_id === NEW_BOT)).toBe(false);
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['provision', 'approve_failed']);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
  });
});

describe('Connected assistants and Disconnect (060 §8.3)', () => {
  const C1 = '00000000-0000-4000-8000-0000000f0101';
  const active = () => [{ id: C1, operation_id: OP_A, kind: 'farm_assistant', label: 'Old Assistant', client: 'grok_bot', oauth_client_id: CLIENT_ID, bot_user_id: BOT, created_by: OWNER, created_at: '2026-12-01T00:00:00Z', last_used_at: null, revoked_at: null, revoke_reason: null, auth_revoked_at: null }];

  it('owner and admin can list; team member, bot and other farm are refused', async () => {
    for (const token of ['owner-jwt', 'admin-jwt']) {
      const world = createWorld({ connections: active() });
      const { status, body } = await send(connectionsWith(world), token, { action: 'list', operation_id: OP_A });
      expect(status).toBe(200);
      expect(body.connections).toEqual([expect.objectContaining({ id: C1, kind: 'farm_assistant', label: 'Old Assistant', client: 'grok_bot', created_by_name: 'Pat Owner', revoked_at: null })]);
      expect(body.connections[0]).not.toHaveProperty('bot_user_id');
    }
    for (const token of ['team-jwt', 'bot-jwt', 'ownerb-jwt']) {
      const world = createWorld({ connections: active() });
      expect((await send(connectionsWith(world), token, { action: 'list', operation_id: OP_A })).status).toBe(403);
    }
  });

  it('Disconnect runs the steps in order and bans with ban_duration, never banned_until', async () => {
    const world = createWorld({ connections: active() });
    const { status, body } = await send(connectionsWith(world), 'admin-jwt', { action: 'disconnect', operation_id: OP_A, connection_id: C1 });
    expect(status).toBe(200);
    expect(body).toEqual({ disconnected: true, auth_revoked: true });
    const steps = world.requests.filter((r) => r.token === SERVICE && r.method !== 'GET').map((r) => `${r.method} ${r.path}`);
    expect(steps).toEqual([
      'PATCH /rest/v1/connector_connections',
      'DELETE /rest/v1/operation_members',
      `PUT /auth/v1/admin/users/${BOT}`,
      'POST /auth/v1/admin/generate_link',
      'PATCH /rest/v1/connector_connections',
      'POST /rest/v1/connector_audit_events',
      'POST /rest/v1/connector_audit_events',
    ]);
    const ban = world.requests.find((r) => r.method === 'PUT');
    expect(ban.body).toEqual({ ban_duration: '876000h' });
    expect(world.db.connector_connections[0]).toMatchObject({ revoke_reason: 'disconnect', revoked_by: ADMIN, auth_revoked_at: '2026-12-04T14:00:00.000Z' });
    expect(world.db.operation_members.some((m) => m.user_id === BOT)).toBe(false);
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['disconnect', 'auth_revoked']);
  });

  it('when Auth is still mintable the best-effort global sign-out runs', async () => {
    const world = createWorld({ connections: active(), banBlocksMint: false });
    await send(connectionsWith(world), 'owner-jwt', { action: 'disconnect', operation_id: OP_A, connection_id: C1 });
    expect(world.requests.filter((r) => r.path === '/auth/v1/logout').map((r) => r.search)).toEqual(['?scope=global']);
    expect(world.db.connector_audit_events.at(-1).detail).toEqual({ signed_out: true });
  });

  it('a failed ban leaves auth_revoked_at null; the next list load retries and finishes it', async () => {
    let failBan = true;
    const world = createWorld({ connections: active(), fail: ({ method }) => (method === 'PUT' && failBan ? new Response('{}', { status: 500 }) : null) });
    const first = await send(connectionsWith(world), 'owner-jwt', { action: 'disconnect', operation_id: OP_A, connection_id: C1 });
    expect(first.body).toEqual({ disconnected: true, auth_revoked: false });
    expect(world.db.connector_connections[0].auth_revoked_at).toBeNull();
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['disconnect']);

    const stillFailing = await send(connectionsWith(world), 'owner-jwt', { action: 'list', operation_id: OP_A });
    expect(stillFailing.body.auth_revoke_pending).toBe(1);
    failBan = false;
    const list = await send(connectionsWith(world), 'owner-jwt', { action: 'list', operation_id: OP_A });
    expect(list.body.auth_revoke_pending).toBe(0);
    expect(list.body.connections[0].auth_revoked_at).toBe('2026-12-04T14:00:00.000Z');
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['disconnect', 'auth_revoked']);
  });

  it('the list sweep also finishes trigger revokes (owner_left / member_removed) for this farm only', async () => {
    const other = { ...active()[0], id: '00000000-0000-4000-8000-0000000f0102', operation_id: OP_B, revoked_at: 't', revoke_reason: 'owner_left' };
    const mine = { ...active()[0], revoked_at: 't', revoke_reason: 'member_removed' };
    const world = createWorld({ connections: [mine, other] });
    await send(connectionsWith(world), 'owner-jwt', { action: 'list', operation_id: OP_A });
    expect(world.db.connector_connections.find((c) => c.id === C1).auth_revoked_at).toBeTruthy();
    expect(world.db.connector_connections.find((c) => c.id === other.id).auth_revoked_at).toBeNull();
  });

  it('a connection on another farm is not found; a second Disconnect only retries the Auth revoke', async () => {
    const world = createWorld({ connections: active() });
    expect((await send(connectionsWith(world), 'ownerb-jwt', { action: 'disconnect', operation_id: OP_B, connection_id: C1 })).status).toBe(404);
    await send(connectionsWith(world), 'owner-jwt', { action: 'disconnect', operation_id: OP_A, connection_id: C1 });
    const again = await send(connectionsWith(world), 'owner-jwt', { action: 'disconnect', operation_id: OP_A, connection_id: C1 });
    expect(again.body).toEqual({ disconnected: true, auth_revoked: true });
    expect(world.db.connector_audit_events.filter((a) => a.action === 'disconnect')).toHaveLength(1);
  });

  it('owner and admin set_access and audit access_changed; team members cannot; revoked rows are not found', async () => {
    const base = () => [{
      id: C1, operation_id: OP_A, kind: 'farm_assistant', label: 'Old Assistant', client: 'grok_bot',
      oauth_client_id: CLIENT_ID, bot_user_id: BOT, created_by: OWNER, created_at: '2026-12-01T00:00:00Z',
      last_used_at: null, revoked_at: null, revoke_reason: null, auth_revoked_at: null,
      access_level: 'look_only', member_user_id: TEAM,
    }];
    for (const token of ['owner-jwt', 'admin-jwt']) {
      const world = createWorld({ connections: base() });
      const { status, body } = await send(connectionsWith(world), token, {
        action: 'set_access', operation_id: OP_A, connection_id: C1, access_level: 'can_save',
      });
      expect(status).toBe(200);
      expect(body).toEqual({ access_level: 'can_save' });
      expect(world.db.connector_connections[0].access_level).toBe('can_save');
      expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['access_changed']);
      expect(world.db.connector_audit_events[0].detail).toEqual({ from: 'look_only', to: 'can_save' });
    }
    const team = createWorld({ connections: base() });
    expect((await send(connectionsWith(team), 'team-jwt', {
      action: 'set_access', operation_id: OP_A, connection_id: C1, access_level: 'can_save',
    })).status).toBe(403);
    expect(team.db.connector_connections[0].access_level).toBe('look_only');

    const bad = await send(connectionsWith(createWorld({ connections: base() })), 'owner-jwt', {
      action: 'set_access', operation_id: OP_A, connection_id: C1, access_level: 'admin',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('access-invalid');

    const listed = await send(connectionsWith(createWorld({ connections: base() })), 'owner-jwt', { action: 'list', operation_id: OP_A });
    expect(listed.body.connections[0]).toMatchObject({
      access_level: 'look_only', member_user_id: TEAM, member_name: 'Tay Team',
    });

    const revoked = base();
    revoked[0].revoked_at = 't';
    const gone = await send(connectionsWith(createWorld({ connections: revoked })), 'owner-jwt', {
      action: 'set_access', operation_id: OP_A, connection_id: C1, access_level: 'can_save',
    });
    expect(gone.status).toBe(404);
  });
});
