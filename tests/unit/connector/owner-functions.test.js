/**
 * @file #437 PR B P2b/P2c (#555, #556) — the owner-only connect step (GO-A′ claim-first) and
 * Connected assistants / Disconnect (060 §8.3), against a fake Auth + PostgREST. Synthetic ids.
 * Brief BOT_CONNECTOR_PR_B_2026-12-04.md §5 and §9 tests 7–8.
 */
import { describe, it, expect } from 'vitest';
import { createProvisionHandler, normalizeLabel } from '../../../src/features/connector/server/provision.js';
import { createConnectionsHandler } from '../../../src/features/connector/server/connections.js';
import { readAdminConfig, BAN_DURATION } from '../../../src/features/connector/server/config.js';
import { OP_A, OP_B, SUPABASE_URL, ANON, SERVICE } from './fake-supabase.js';

const OWNER = '00000000-0000-4000-8000-0000000e0001';
const ADMIN = '00000000-0000-4000-8000-0000000e0002';
const TEAM = '00000000-0000-4000-8000-0000000e0003';
const OWNER_B = '00000000-0000-4000-8000-0000000e0004';
const BOT = '00000000-0000-4000-8000-0000000e0005';
const NEW_CONN = '00000000-0000-4000-8000-0000000f0001';
const NEW_BOT = '00000000-0000-4000-8000-0000000f0002';
const CLIENT_ID = 'client-grok-test';
const AUTH_ID = 'authz_test_0001';
const ORIGIN = 'https://app.example.test';
const forOwner = (extra = {}) => ({ operation_id: OP_A, authorization_id: AUTH_ID, member_user_id: OWNER, ...extra });

const config = readAdminConfig({
  GTHO_CONNECTOR_ENABLED: 'true', SUPABASE_URL, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE,
  GTHO_CONNECTOR_CLIENTS: JSON.stringify({ [CLIENT_ID]: 'grok_bot' }), GTHO_CONNECTOR_ORIGINS: ORIGIN,
}).config;

const TOKENS = { 'owner-jwt': OWNER, 'admin-jwt': ADMIN, 'team-jwt': TEAM, 'ownerb-jwt': OWNER_B, 'bot-jwt': BOT, 'minted-bot-jwt': NEW_BOT };

/** In-memory Auth + PostgREST with the few filters these functions use. */
function createWorld(opts = {}) {
  const db = {
    operation_members: [
      { operation_id: OP_A, user_id: OWNER, role: 'owner', accepted_at: 't', display_name: 'Pat Owner' },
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
    if (p.startsWith('/auth/v1/admin/users/') && method === 'PUT') { const id = p.split('/').pop(); users.set(id, { ...(users.get(id) ?? { id }), ...body }); return ok({ id }); }
    if (p === '/auth/v1/admin/generate_link') return ok({ properties: { hashed_token: 'hashed-test' } });
    if (p === '/auth/v1/verify') {
      const banned = [...users.values()].some((u) => u.ban_duration && body.token_hash);
      return banned && opts.banBlocksMint !== false ? fail(400, { error_code: 'user_banned' }) : ok({ access_token: 'minted-bot-jwt', user: { id: NEW_BOT } });
    }
    if (p === `/auth/v1/oauth/authorizations/${AUTH_ID}` && method === 'GET') return ok({ authorization_id: AUTH_ID, client: { client_id: opts.clientId ?? CLIENT_ID, client_name: 'Grok' } });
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
const provisionWith = (world) => createProvisionHandler({ config, fetch: world.fetch, randomUUID: () => NEW_CONN, now: () => new Date('2026-12-04T13:00:00Z') });
const connectionsWith = (world) => createConnectionsHandler({ config, fetch: world.fetch, now: () => new Date('2026-12-04T14:00:00Z') });
const authPaths = (world, token) => world.requests.filter((r) => r.path.startsWith('/auth/v1/oauth/') && (!token || r.token === token));

describe('config', () => {
  it('needs the client list and app origins; client kinds are the 060 enum', () => {
    expect(config.clients.get(CLIENT_ID)).toBe('grok_bot');
    const base = { GTHO_CONNECTOR_ENABLED: 'true', SUPABASE_URL, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, GTHO_CONNECTOR_ORIGINS: ORIGIN };
    expect(readAdminConfig(base).reason).toBe('missing:GTHO_CONNECTOR_CLIENTS');
    expect(readAdminConfig({ ...base, GTHO_CONNECTOR_CLIENTS: '{"x":"chatgpt"}' }).reason).toBe('invalid:GTHO_CONNECTOR_CLIENTS');
    expect(readAdminConfig({ ...base, GTHO_CONNECTOR_CLIENTS: '{"x":"grok_bot"}', GTHO_CONNECTOR_ORIGINS: 'http://evil.test' }).reason).toBe('invalid:GTHO_CONNECTOR_ORIGINS');
  });
  it('label defaults to Farm Assistant and is 1–60 characters', () => {
    expect(normalizeLabel(undefined)).toBe('Farm Assistant');
    expect(normalizeLabel('  Barn   helper ')).toBe('Barn helper');
    expect(() => normalizeLabel('   ')).toThrow();
    expect(() => normalizeLabel('x'.repeat(61))).toThrow();
  });
});

describe('provisioning (GO-A′ claim-first, owner only)', () => {
  it('owner of farm A connects: login shape, rows in 060 §3.4 order, only the bot session claims/approves, mint signed out', async () => {
    const world = createWorld();
    const { status, body } = await send(provisionWith(world), 'owner-jwt', forOwner({ label: 'Barn Helper', access_level: 'can_save' }));
    expect(status).toBe(200);
    expect(body).toEqual({ redirect_url: 'https://client.example.test/cb?code=abc', label: 'Barn Helper' });

    const created = world.requests.find((r) => r.path === '/auth/v1/admin/users');
    expect(created.body).toEqual({
      email: `bot-${NEW_CONN}@gtho-bot.invalid`, email_confirm: true,
      app_metadata: { gtho_bot: true, connection_id: NEW_CONN, operation_id: OP_A },
      user_metadata: { display_name: 'Barn Helper' },
    });
    expect(created.body).not.toHaveProperty('password');
    expect(created.token).toBe(SERVICE);

    // The owner's token is used only for /auth/v1/user.
    expect(world.requests.filter((r) => r.token === 'owner-jwt').map((r) => r.path)).toEqual(['/auth/v1/user']);
    const oauth = authPaths(world);
    expect(oauth.map((r) => [r.method, r.token])).toEqual([['GET', 'minted-bot-jwt'], ['POST', 'minted-bot-jwt']]);
    expect(oauth[1].body).toEqual({ action: 'approve' });
    for (const r of oauth) expect(r.headers).not.toHaveProperty('origin');
    const logout = world.requests.filter((r) => r.path === '/auth/v1/logout');
    expect(logout.map((r) => [r.search, r.token])).toEqual([['?scope=local', 'minted-bot-jwt']]);

    const order = world.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/')).map((r) => r.path.replace('/rest/v1/', ''));
    expect(order).toEqual(['connector_connections', 'operation_members', 'connector_audit_events', 'connector_audit_events']);
    expect(world.db.connector_connections).toEqual([{
      id: NEW_CONN, operation_id: OP_A, kind: 'farm_assistant', bot_user_id: NEW_BOT, oauth_client_id: CLIENT_ID,
      client: 'grok_bot', label: 'Barn Helper', created_by: OWNER,
      access_level: 'can_save', member_user_id: OWNER,
    }]);
    expect(world.db.operation_members.find((m) => m.user_id === NEW_BOT)).toEqual({
      operation_id: OP_A, user_id: NEW_BOT, role: 'bot', display_name: 'Barn Helper', email: `bot-${NEW_CONN}@gtho-bot.invalid`, accepted_at: '2026-12-04T13:00:00.000Z',
    });
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['provision', 'approve']);
    expect(JSON.stringify(world.db.connector_audit_events)).not.toContain(AUTH_ID);
    // No token or secret in the reply.
    expect(JSON.stringify(body)).not.toMatch(/jwt|hashed|service/);
  });

  for (const [who, token, audited] of [['admin', 'admin-jwt', true], ['team member', 'team-jwt', true], ['owner of farm B', 'ownerb-jwt', false], ['bot', 'bot-jwt', false]]) {
    it(`refuses the ${who}${audited ? ' (audited refused)' : ''}; creates nothing; never touches OAuth`, async () => {
      const world = createWorld();
      const { status } = await send(provisionWith(world), token, { operation_id: OP_A, authorization_id: AUTH_ID });
      expect(status).toBe(403);
      expect(world.requests.some((r) => r.path.startsWith('/auth/v1/admin/'))).toBe(false);
      expect(authPaths(world)).toHaveLength(0);
      expect(world.db.connector_connections).toHaveLength(0);
      expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(audited ? ['refused'] : []);
    });
  }

  it('refuses signed-out and bad-token callers with 401', async () => {
    const world = createWorld();
    expect((await send(provisionWith(world), null, { operation_id: OP_A, authorization_id: AUTH_ID })).status).toBe(401);
    expect((await send(provisionWith(world), 'junk', { operation_id: OP_A, authorization_id: AUTH_ID })).status).toBe(401);
    expect(world.db.connector_audit_events).toHaveLength(0);
  });

  it('refuses a taken label before creating a login; a second Farm Assistant with its own label is allowed', async () => {
    const existing = [{ id: '00000000-0000-4000-8000-0000000f0009', operation_id: OP_A, kind: 'farm_assistant', label: 'Farm Assistant', revoked_at: null }];
    let world = createWorld({ connections: existing });
    expect((await send(provisionWith(world), 'owner-jwt', forOwner({ label: 'farm assistant ' }))).body.error).toBe('label-taken');
    expect(world.requests.some((r) => r.path === '/auth/v1/admin/users')).toBe(false);
    world = createWorld({ connections: existing });
    const { status, body } = await send(provisionWith(world), 'owner-jwt', forOwner({ label: 'Second' }));
    expect(status).toBe(200);
    expect(body).toEqual({ redirect_url: 'https://client.example.test/cb?code=abc', label: 'Second' });
    expect(world.db.connector_connections).toHaveLength(2);
    expect(world.db.connector_connections.map((c) => c.label).sort()).toEqual(['Farm Assistant', 'Second']);
  });

  it('an unlisted OAuth client is denied as the bot, the login banned, nothing left connected', async () => {
    const world = createWorld({ clientId: 'someone-else' });
    const { status, body } = await send(provisionWith(world), 'owner-jwt', forOwner());
    expect([status, body.error]).toEqual([403, 'client-not-allowed']);
    expect(authPaths(world).map((r) => r.body?.action ?? 'get')).toEqual(['get', 'deny']);
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
    expect(world.users.get(NEW_BOT)).not.toHaveProperty('banned_until');
    expect(world.db.connector_audit_events.map((a) => [a.action, a.connection_id])).toEqual([['approve_failed', null]]);
    expect(world.requests.filter((r) => r.path === '/auth/v1/logout').map((r) => r.token)).toEqual(['minted-bot-jwt']);
  });

  it('an approve failure after the rows exist ends the connection, drops the member row and bans the login', async () => {
    const world = createWorld({ fail: ({ path, body }) => (path.endsWith('/consent') && body?.action === 'approve' ? new Response('{"msg":"expired"}', { status: 400 }) : null) });
    const { status } = await send(provisionWith(world), 'owner-jwt', forOwner());
    expect(status).toBe(502);
    const conn = world.db.connector_connections[0];
    expect(conn).toMatchObject({ revoke_reason: 'disconnect', revoked_by: OWNER, revoked_at: '2026-12-04T13:00:00.000Z', auth_revoked_at: '2026-12-04T13:00:00.000Z' });
    expect(world.db.operation_members.some((m) => m.user_id === NEW_BOT)).toBe(false);
    expect(world.db.connector_audit_events.map((a) => a.action)).toEqual(['provision', 'approve_failed']);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
  });

  it('a claim that fails (authorization gone or already bound) is 409 and leaves a banned, unconnected login', async () => {
    const world = createWorld({ fail: ({ path, method }) => (path === `/auth/v1/oauth/authorizations/${AUTH_ID}` && method === 'GET' ? new Response('{"msg":"not found"}', { status: 404 }) : null) });
    const { status, body } = await send(provisionWith(world), 'owner-jwt', forOwner());
    expect([status, body.error]).toEqual([409, 'authorization-unavailable']);
    expect(world.db.connector_connections).toHaveLength(0);
    expect(world.users.get(NEW_BOT).ban_duration).toBe(BAN_DURATION);
  });

  it('rejects a malformed authorization id or label', async () => {
    const world = createWorld();
    expect((await send(provisionWith(world), 'owner-jwt', { operation_id: OP_A, authorization_id: 'a b' })).body.error).toBe('authorization-required');
    expect((await send(provisionWith(world), 'owner-jwt', { operation_id: OP_A, authorization_id: AUTH_ID, label: ' ' })).body.error).toBe('label-invalid');
  });
});


  it('refuses a farm-assistant connect with no member, a bot member, or a member of another farm; creates nothing', async () => {
    for (const body of [
      { operation_id: OP_A, authorization_id: AUTH_ID, label: 'Barn Helper' },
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

  it('an omitted access_level fails safe to look_only; an invalid level is refused', async () => {
    const world = createWorld();
    const ok = await send(provisionWith(world), 'owner-jwt', forOwner({ label: 'Safe' }));
    expect(ok.status).toBe(200);
    expect(world.db.connector_connections[0].access_level).toBe('look_only');
    expect(world.db.connector_connections[0].member_user_id).toBe(OWNER);

    const bad = await send(provisionWith(createWorld()), 'owner-jwt', forOwner({ access_level: 'admin' }));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('access-invalid');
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
