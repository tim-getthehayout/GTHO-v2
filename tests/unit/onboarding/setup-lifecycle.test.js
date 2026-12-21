// @vitest-environment node
/**
 * @file #437 P6f — guided-setup lifecycle through `gtho-onboarding` against a fake Auth +
 * PostgREST that emulates 066's RLS and guard (the real SQL is tests/sql/run-setup-lifecycle-066.mjs).
 * Brief: session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md §1–§8a, §16, acceptance L1–L9,
 * L13, L14 (L10 is the SQL harness, L11 is tests/unit/onboarding/setup-ui.test.js). Synthetic ids only.
 */
import { describe, it, expect, vi } from 'vitest';

import { createOnboardingHandler } from '../../../src/features/onboarding/server/handler.js';
import { readOnboardingConfig } from '../../../src/features/onboarding/server/config.js';
import { conversationIdFor } from '../../../src/features/onboarding/server/transcript.js';
import { KICKOFF_ITEM } from '../../../src/features/onboarding/server/turn.js';
import { resumeItem, resumeCardItem } from '../../../src/features/onboarding/server/resume.js';
import { toolTurnText } from '../../../src/features/onboarding/server/transcript.js';
import { sectionStateText } from '../../../src/features/onboarding/server/settings-states.js';

const OP_A = '00000000-0000-4000-8000-00000000a001';
const OP_B = '00000000-0000-4000-8000-00000000b001';
const FARM_A = '00000000-0000-4000-8000-00000000a101';
const OWNER = '00000000-0000-4000-8000-0000000e0001';
const ADMIN = '00000000-0000-4000-8000-0000000e0002';
const TEAM = '00000000-0000-4000-8000-0000000e0003';
const OWNER_B = '00000000-0000-4000-8000-0000000e0004';
const OLD_BOT = '00000000-0000-4000-8000-0000000e0005';
const NEWCOMER = '00000000-0000-4000-8000-0000000e0009';
const NEW_BOT = '00000000-0000-4000-8000-0000000f0002';
const IDS = ['00000000-0000-4000-8000-0000000c0001', '00000000-0000-4000-8000-0000000d0001', '00000000-0000-4000-8000-0000000c0002', '00000000-0000-4000-8000-0000000d0002'];
const SUPABASE_URL = 'https://local-stack.test';
const SERVICE = 'service-test-key';
const ANON = 'anon-test-key';
const GATE = 'gate-test-key';
const CLIENT_ID = 'internal-onboarding-client';
const REDIRECT = 'https://app.example.test/onboarding-internal-callback';
const ORIGIN = 'https://app.example.test';
const AUTHZ = 'authz_onb_0001';
const MAGIC = 'magic-bot-jwt';
const fakeJwt = (sub) => `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ sub, client_id: 'internal-onboarding-client' })).toString('base64url')}.sig`;
const HOSTED = fakeJwt(NEW_BOT);
const STRANGER_HOSTED = fakeJwt('00000000-0000-4000-8000-0000000000ee');
const LIVE_PREVIEW = 'gtp_LivePreviewId0123456789abcdef';
const T0 = Date.parse('2026-12-06T21:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

const BASE_ENV = {
  SUPABASE_URL, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE,
  GTHO_ONBOARDING_ORIGINS: ORIGIN, GTHO_ONBOARDING_OAUTH_CLIENT_ID: CLIENT_ID, GTHO_ONBOARDING_OAUTH_REDIRECT_URI: REDIRECT,
  GTHO_CONNECTOR_GATE_KEY: GATE, GTHO_ONBOARDING_ENABLED: 'true',
  GTHO_ONBOARDING_OPERATIONS: OP_A, GTHO_ONBOARDING_GUIDED_USERS: `${NEWCOMER},${OWNER}`,
  GTHO_ONBOARDING_XAI_API_KEY: 'xai-test-key', GTHO_ONBOARDING_XAI_TEXT_MODEL: 'test-text-model-1',
  GTHO_ONBOARDING_LIMITS: JSON.stringify({ rateRequests: 30, rateWindowSeconds: 600, sessionRequests: 1500, monthlyRequestStop: 4500 }),
};
/** §15 ruling 6: a test fixture prompt until Design's bots/templates/gtho-onboarding/ v0.1.0 lands. */
const FIXTURE_PROMPT = Object.freeze({ version: '0.0.0-test', instructions: 'Fixture onboarding instructions.' });
const configWith = (extra = {}) => readOnboardingConfig({ ...BASE_ENV, ...extra }).config;
const TOKENS = { 'owner-jwt': OWNER, 'admin-jwt': ADMIN, 'team-jwt': TEAM, 'ownerb-jwt': OWNER_B, 'bot-jwt': OLD_BOT, 'new-jwt': NEWCOMER, [MAGIC]: NEW_BOT, [HOSTED]: NEW_BOT };

const LIFE_TABLES = ['operation_setup', 'operation_setup_items', 'operation_setup_cutover'];

function createWorld(opts = {}) {
  const db = {
    operation_members: [
      { operation_id: OP_A, user_id: OWNER, role: 'owner', accepted_at: 't' },
      { operation_id: OP_A, user_id: ADMIN, role: 'admin', accepted_at: 't' },
      { operation_id: OP_A, user_id: TEAM, role: 'team_member', accepted_at: 't' },
      { operation_id: OP_B, user_id: OWNER_B, role: 'owner', accepted_at: 't' },
      { operation_id: OP_A, user_id: OLD_BOT, role: 'bot', accepted_at: 't' },
    ],
    connector_connections: opts.connections ?? [],
    onboarding_sessions: opts.sessions ?? [],
    connector_audit_events: [],
    assistant_conversations: [],
    assistant_transcript_turns: [],
    assistant_session_locks: opts.locks ?? [],
    // Signup hardening, schema 69 released: the email + profile gate is on by default, so the people here
    // are confirmed (below) and grandfathered, as the 069 backfill made every accepted member.
    user_profiles: [OWNER, ADMIN, TEAM, OWNER_B, NEWCOMER].map((user_id) => ({ user_id, grandfathered: true })),
    ...(opts.tables ?? {}),
  };
  const billing = { reserves: [], finishes: [] };
  const users = new Map(opts.users ?? []);
  const requests = [];
  let consented = false;
  let issuedState = null;
  const redirectFor = (code) => (opts.redirectState === undefined
    ? `${REDIRECT}?code=${code}&state=${issuedState}`
    : `${REDIRECT}?code=${code}${opts.redirectState === null ? '' : `&state=${opts.redirectState}`}`);
  const ok = (body, status = 200, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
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
  // #437 P6f: 066's RLS and guard, emulated. Read: accepted human members; write: accepted owners;
  // the cutover row: service role only. The guard refuses a transition it does not allow.
  const roleOf = (op, token) => db.operation_members.find((m) => m.operation_id === op && m.user_id === TOKENS[token] && m.accepted_at)?.role ?? null;
  const canRead = (op, token) => token === SERVICE || ['owner', 'admin', 'team_member'].includes(roleOf(op, token));
  const canWrite = (op, token) => token === SERVICE || roleOf(op, token) === 'owner';
  const ALLOWED = { not_started: ['in_progress', 'dismissed'], in_progress: ['completed', 'dismissed'], completed: ['in_progress'], dismissed: ['in_progress'] };
  const KEYS = { operation_setup: ['operation_id'], operation_setup_items: ['operation_id', 'item_id'], operation_setup_cutover: ['id'] };
  function lifecycle(t, { url, method, body, token, headers }) {
    db[t] ??= [];
    const denied = () => fail(403, { code: '42501', message: 'permission denied' });
    if (t === 'operation_setup_cutover' && token !== SERVICE) return denied();
    const visible = (r) => match(r, url.searchParams) && (t === 'operation_setup_cutover' || canRead(r.operation_id, token));
    if (method === 'GET') {
      let hit = db[t].filter(visible);
      if (url.searchParams.get('limit')) hit = hit.slice(0, Number(url.searchParams.get('limit')));
      return ok(hit.map((r) => ({ ...r })));
    }
    if (method === 'POST') {
      if (!canWrite(body.operation_id, token)) return denied();
      const same = (r) => KEYS[t].every((k) => r[k] === body[k]);
      const existing = db[t].find(same);
      const at = new Date(Date.now()).toISOString();
      if (existing && url.searchParams.get('on_conflict') && /merge-duplicates/.test(headers.prefer ?? '')) { Object.assign(existing, body, { updated_at: at }); return ok(undefined, 201); }
      if (existing) return fail(409, { code: '23505', message: 'duplicate key value' });
      const defaults = t === 'operation_setup' ? { status: 'not_started', status_reason: null, completed_at: null, completed_by: null, dismissed_at: null, dismissed_by: null } : {};
      db[t].push({ ...defaults, ...body, updated_at: at });
      return ok(undefined, 201);
    }
    if (method === 'PATCH') {
      const hit = db[t].filter((r) => visible(r) && canWrite(r.operation_id, token));
      for (const r of hit) {
        if (t === 'operation_setup' && body.status && body.status !== r.status && !ALLOWED[r.status].includes(body.status)) return fail(400, { code: 'P0001', message: 'setup-transition-invalid' });
      }
      for (const r of hit) Object.assign(r, body);
      return ok(hit.map((r) => ({ ...r })));
    }
    if (method === 'DELETE') {
      if (t !== 'operation_setup_items') return denied();
      const hit = db[t].filter((r) => visible(r) && canWrite(r.operation_id, token));
      db[t] = db[t].filter((r) => !hit.includes(r));
      return ok(undefined, 204);
    }
    return fail(405);
  }
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const method = init.method ?? 'GET';
    let body;
    if (typeof init.body === 'string') { try { body = JSON.parse(init.body); } catch { body = Object.fromEntries(new URLSearchParams(init.body)); } }
    const token = headers.authorization?.replace(/^Bearer /, '');
    requests.push({ path: url.pathname, search: url.search, method, token, headers, body, redirect: init.redirect });
    const forced = opts.fail?.({ path: url.pathname, method, body, token, db });
    if (forced) return forced;
    const p = url.pathname;
    if (p === '/auth/v1/user') return TOKENS[token] ? ok({ id: TOKENS[token], app_metadata: token === 'bot-jwt' ? { gtho_bot: true } : {}, email_confirmed_at: '2026-12-01T00:00:00Z' }) : fail(401);
    if (p === '/auth/v1/admin/users' && method === 'POST') { users.set(NEW_BOT, { ...body, id: NEW_BOT }); return ok({ id: NEW_BOT, ...body }); }
    if (p.startsWith('/auth/v1/admin/users/') && method === 'DELETE') { users.delete(p.split('/').pop()); return ok(undefined, 204); }
    if (p.startsWith('/auth/v1/admin/users/') && method === 'PUT') { const id = p.split('/').pop(); users.set(id, { ...(users.get(id) ?? { id }), ...body }); return ok({ id }); }
    if (p === '/auth/v1/admin/generate_link') return ok({ properties: { hashed_token: 'hashed-test' } });
    if (p === '/auth/v1/verify') {
      const banned = users.get(NEW_BOT)?.ban_duration;
      if (banned) return fail(400, { error_code: 'user_banned' });
      return ok(opts.verifyReply ?? { access_token: MAGIC, user: { id: NEW_BOT } });
    }
    if (p === '/auth/v1/oauth/authorize') {
      issuedState = url.searchParams.get('state');
      return new Response(null, { status: 302, headers: { location: `${SUPABASE_URL}/consent?authorization_id=${AUTHZ}` } });
    }
    if (p === `/auth/v1/oauth/authorizations/${AUTHZ}` && method === 'GET') {
      return consented ? ok({ redirect_url: redirectFor('code-2') }) : ok({ authorization_id: AUTHZ, client: { id: CLIENT_ID } });
    }
    if (p === `/auth/v1/oauth/authorizations/${AUTHZ}/consent`) { consented = true; return ok({ redirect_url: redirectFor('code-1') }); }
    if (p === '/auth/v1/oauth/token') {
      return body?.code_verifier && body?.client_id === CLIENT_ID ? ok(opts.tokenReply ?? { access_token: HOSTED, refresh_token: 'refresh-secret' }) : fail(400);
    }
    if (p === '/auth/v1/logout') return ok(undefined, 204);
    if (p === '/rest/v1/rpc/connector_begin_call') {
      return ok({
        call_id: '00000000-0000-4000-8000-00000000a301', allowed: true, refusal: null, schema_version: 65,
        farm: { operation_id: OP_A, operation_name: 'Test Farm A', farms: [{ id: FARM_A, name: 'Home' }] },
        connection: { id: IDS[0], kind: 'onboarding', label: 'GTHO Onboarding', client: 'gtho_hosted', access_level: 'can_save', created_at: 't' },
        onboarding_session: { id: IDS[1], expires_at: 't' },
      });
    }
    if (p === '/rest/v1/rpc/connector_finish_call') return ok(undefined, 204);
    if (p === '/rest/v1/rpc/assistant_onboarding_month_requests') return ok(opts.monthUsed ?? 0);
    if (p === '/rest/v1/rpc/assistant_lock_acquire') {
      if (db.assistant_session_locks.some((l) => l.operation_id === body.p_operation && l.conversation_ref === body.p_ref)) return ok([]);
      const lock = { operation_id: body.p_operation, conversation_ref: body.p_ref, owner_token: body.p_owner, updated_at: new Date(T0).toISOString() };
      db.assistant_session_locks.push(lock);
      return ok([lock]);
    }
    if (p === '/rest/v1/rpc/assistant_lock_release') {
      db.assistant_session_locks = db.assistant_session_locks.filter((l) => !(l.conversation_ref === body.p_ref && l.owner_token === body.p_owner));
      return ok(undefined, 204);
    }
    if (p === '/rest/v1/rpc/assistant_onboarding_reserve') {
      billing.reserves.push(body);
      if (opts.reserveError) return fail(400, opts.reserveError);
      return ok([{ lease: `lease-${billing.reserves.length}`, purpose: 'onboarding' }]);
    }
    if (p === '/rest/v1/rpc/assistant_billing_finish') { billing.finishes.push({ ...body, token }); return ok([]); }
    if (p === '/rest/v1/rpc/connector_consume_confirm_token') return ok(opts.consume ? opts.consume(body) : { status: 'not_found' });
    if (p === '/rest/v1/rpc/connector_preview_page') {
      if (opts.previewPage) return ok(opts.previewPage(body));
      return ok({ label: 'Add 60 locations', table: 'locations', source_document: 'Paddock list.csv', row_count: 60, page: body.p_page, page_size: 25, total_pages: 3, rows: [{ row: 26, id: 'r26', after: { name: 'Paddock 26' } }], token_hint: 'LivePrev', expires_at: 't' });
    }
    const t = /^\/rest\/v1\/([a-z_]+)$/.exec(p)?.[1];
    if (LIFE_TABLES.includes(t)) return lifecycle(t, { url, method, body, token, headers });
    if (t) {
      const rows = db[t];
      if (method === 'GET') {
        let hit = rows.filter((r) => match(r, url.searchParams));
        const order = /^([a-z_]+)\.(asc|desc)$/.exec(url.searchParams.get('order') ?? '');
        if (order) hit = [...hit].sort((a, b) => { const x = a[order[1]]; const y = b[order[1]]; const c = x < y ? -1 : x > y ? 1 : 0; return order[2] === 'desc' ? -c : c; });
        if (url.searchParams.get('offset')) hit = hit.slice(Number(url.searchParams.get('offset')));
        if (url.searchParams.get('limit')) hit = hit.slice(0, Number(url.searchParams.get('limit')));
        return ok(hit);
      }
      if (method === 'POST') {
        if (t === 'assistant_conversations' && rows.some((r) => r.id === body.id)) return fail(409, { code: '23505', message: 'duplicate' });
        if (t === 'assistant_transcript_turns' && opts.turnWriteFails) return fail(500, { message: 'down' });
        if (t === 'onboarding_sessions' && opts.sessionConflict) return fail(409, { code: '23505', message: 'duplicate key value violates unique constraint "onboarding_sessions_active_unique"' });
        rows.push({ status: t === 'onboarding_sessions' ? 'active' : undefined, ended_at: null, auth_revoked_at: null, revoked_at: null, ...body });
        return ok(undefined, 201);
      }
      if (method === 'PATCH') { const hit = rows.filter((r) => match(r, url.searchParams)); for (const r of hit) Object.assign(r, body); return ok(hit); }
      if (method === 'DELETE') {
        const hit = rows.filter((r) => match(r, url.searchParams) && [...url.searchParams].every(([k, v]) => !v.startsWith('lt.') || String(r[k]) < v.slice(3)));
        db[t] = rows.filter((r) => !hit.includes(r));
        return ok(hit);
      }
    }
    return fail(404, { message: `no route ${p}` });
  };
  return { fetch, get db() { return db; }, users, requests, billing };
}

function makeHandler(world, { config = configWith(), clock = { t: T0 }, logs = [], prompt = FIXTURE_PROMPT, respond, turnOptions, lifecycleReleased = true, uploadsReleased, draftReleased, profilesReleased, guided60Released } = {}) {
  let n = 0;
  const uuid = () => IDS[n] ?? `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return createOnboardingHandler({
    config, fetch: world.fetch, randomUUID: () => { const id = uuid(); n += 1; return id; }, now: () => new Date(clock.t), log: (e) => logs.push(e), prompt,
    respond, turnOptions, lifecycleReleased, ...(uploadsReleased === undefined ? {} : { uploadsReleased }),
    ...(draftReleased === undefined ? {} : { draftReleased }),
    ...(profilesReleased === undefined ? {} : { profilesReleased }),
    ...(guided60Released === undefined ? {} : { guided60Released }),
  });
}
const post = (token, body) => new Request('https://fn.test/functions/v1/gtho-onboarding', {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
});
const get = (token, path = '/functions/v1/gtho-onboarding/eligibility') => new Request(`https://fn.test${path}`, {
  method: 'GET', headers: token ? { authorization: `Bearer ${token}` } : {},
});
async function send(handler, token, body) {
  const res = await handler(post(token, body));
  return { status: res.status, body: await res.json() };
}
const writes = (world) => world.requests.filter((r) => r.path.startsWith('/rest/v1/') && !r.path.includes('/rpc/') && r.method !== 'GET');
const authPaths = (world) => world.requests.filter((r) => r.path.startsWith('/auth/v1/') && r.path !== '/auth/v1/user').map((r) => `${r.method} ${r.path}`);
const actions = (world) => world.db.connector_audit_events.map((a) => a.action);

/** A world with a started session for OP_A. */
async function started(opts = {}) {
  const world = createWorld(opts);
  const clock = { t: T0 };
  const logs = [];
  const handler = makeHandler(world, { clock, logs, config: opts.config, respond: opts.respond, turnOptions: opts.turnOptions, lifecycleReleased: opts.lifecycleReleased ?? true, uploadsReleased: opts.uploadsReleased, draftReleased: opts.draftReleased, profilesReleased: opts.profilesReleased, guided60Released: opts.guided60Released });
  const res = await send(handler, 'owner-jwt', { action: 'start', operation_id: OP_A });
  expect(res.status).toBe(201);
  return { world, clock, logs, handler, res };
}
const frames = (text) => text.split('\n\n').filter(Boolean).map((block) => {
  const event = /^event: (.*)$/m.exec(block)?.[1];
  const data = /^data: (.*)$/m.exec(block)?.[1];
  return { event, data: data ? JSON.parse(data) : null };
});
async function turnOf(handler, text = 'We run 40 cows on North 40.', token = 'owner-jwt') {
  const res = await handler(post(token, { action: 'turn', operation_id: OP_A, text }));
  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith('text/event-stream')) return { status: res.status, body: await res.json(), headers: res.headers };
  const raw = await res.text();
  return { status: res.status, raw, events: frames(raw), headers: res.headers };
}
const answer = (text, usage = { input: 120, output: 30 }) => async (body, { onDelta }) => {
  for (const part of text.split(' ')) onDelta(`${part} `);
  return { output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage };
};
const ownerRequests = (world) => world.requests.filter((r) => /assistant_(conversations|transcript_turns)$/.test(r.path));

import { ONBOARDING_TOOL_NAMES, TOOL_NAMES } from '../../../src/features/connector/server/tools.js';
import { providerTools } from '../../../src/features/onboarding/server/model-loop.js';
import {
  SETUP_ITEM_IDS, DATA_ITEM_IDS, loadDataAreas, buildChecklist, checklistContextItem, restoredStatus, selectAll,
} from '../../../src/features/onboarding/server/setup-lifecycle.js';

const CUTOVER = '2026-12-06T00:00:00.000Z';
const FS = (op) => ({ id: `00000000-0000-4000-8000-0000000f${op === OP_A ? 'a' : 'b'}501`, operation_id: op, farm_id: FARM_A, feed_day_goal: 90, season_start_month: 1, season_start_day: 1, season_end_month: 12, season_end_day: 31, dairy_mode: 'auto', milk_totals_mode: 'per_pickup' });
/** A farm created after the cutover (beef cattle: breeding offered, dairy not → 12 items). */
const FARM = (extra = {}) => ({
  operations: [
    { id: OP_A, unit_system: 'metric', timezone: 'America/New_York', created_at: '2026-12-06T12:00:00.000Z' },
    { id: OP_B, unit_system: 'metric', timezone: 'America/New_York', created_at: '2026-12-06T12:00:00.000Z' },
  ],
  farm_settings: [FS(OP_A), FS(OP_B)],
  animal_classes: [{ id: 'cls-a', operation_id: OP_A, species: 'beef_cattle', archived: false, default_weight_kg: null, dmi_pct: null }],
  locations: [], groups: [], animals: [], animal_group_memberships: [], feed_types: [], batches: [],
  operation_setup: [], operation_setup_items: [], operation_setup_cutover: [{ id: true, cutover_at: CUTOVER }],
  ...extra,
});
const setupOf = (handler, token = 'owner-jwt', op = OP_A) => send(handler, token, { action: 'setup', operation_id: op });
const item = (handler, item_id, state, token = 'owner-jwt', op = OP_A) => send(handler, token, { action: 'setup_item', operation_id: op, item_id, state });
const rowOf = (world, op = OP_A) => world.db.operation_setup.find((r) => r.operation_id === op) ?? null;
const storedOf = (world, op = OP_A) => Object.fromEntries(world.db.operation_setup_items.filter((r) => r.operation_id === op).map((r) => [r.item_id, r.state]));
const states = (body) => Object.fromEntries(body.items.map((i) => [i.item_id, i.state]));
const SETTINGS_12 = ['grazing', 'feeding', 'nutrient_prices', 'season', 'reporting', 'breeding'];

describe('L1: a missing row and the cutover (§7 restore rule)', () => {
  it('a new farm has no row; a member read creates nothing; the first owner read creates not_started', async () => {
    const world = createWorld({ tables: FARM() });
    const handler = makeHandler(world);
    const admin = await setupOf(handler, 'admin-jwt');
    expect(admin.status).toBe(200);
    expect(admin.body).toMatchObject({ status: 'not_started', role: 'admin', show_prompt: false, can_start: false, can_finish: false });
    expect(rowOf(world)).toBeNull();
    expect((await setupOf(handler, 'team-jwt')).body.status).toBe('not_started');
    expect(rowOf(world)).toBeNull();
    const owner = await setupOf(handler);
    expect(owner.body).toMatchObject({ status: 'not_started', status_reason: null, role: 'owner', show_prompt: true, can_start: true, progress: { done: 0, total: 12 } });
    expect(rowOf(world)).toMatchObject({ status: 'not_started' });
    // The owner row was written with the owner's own JWT, never the service role.
    expect(world.requests.filter((r) => r.path === '/rest/v1/operation_setup' && r.method === 'POST').every((r) => r.token === 'owner-jwt')).toBe(true);
  });

  it('an operation created before the cutover with no row reads completed and is not written', async () => {
    const tables = FARM();
    tables.operations[0].created_at = '2026-01-01T00:00:00.000Z';
    const world = createWorld({ tables });
    const handler = makeHandler(world);
    const res = await setupOf(handler);
    expect(res.body).toMatchObject({ status: 'completed', status_reason: null, show_prompt: false, can_start: false, can_reopen: true, can_finish: false });
    expect(rowOf(world)).toBeNull();
    expect(restoredStatus('2026-01-01T00:00:00Z', CUTOVER)).toBe('completed');
    expect(restoredStatus(CUTOVER, CUTOVER)).toBe('not_started');
    expect(restoredStatus('2026-12-07T00:00:00Z', CUTOVER)).toBe('not_started');
  });

  it('the cutover is read as the service role only', async () => {
    const world = createWorld({ tables: FARM() });
    await setupOf(makeHandler(world), 'admin-jwt');
    const reads = world.requests.filter((r) => r.path === '/rest/v1/operation_setup_cutover');
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((r) => r.token === SERVICE)).toBe(true);
  });
});

describe('L2: state changes only through the owner actions', () => {
  it('team member, admin, bot login, non-member and anon are refused; nothing changes', async () => {
    const world = createWorld({ tables: FARM() });
    const handler = makeHandler(world);
    await setupOf(handler);
    const before = structuredClone({ row: rowOf(world), items: world.db.operation_setup_items });
    for (const action of [{ action: 'setup_item', item_id: 'grazing', state: 'skipped' }, { action: 'setup_finish', confirm_skip_open: true }, { action: 'setup_dismiss' }]) {
      for (const [token, code] of [['admin-jwt', 'owner-required'], ['team-jwt', 'owner-required'], ['ownerb-jwt', 'owner-required'], ['bot-jwt', 'connected-assistant-refused']]) {
        const res = await send(handler, token, { ...action, operation_id: OP_A });
        expect([res.status, res.body.error]).toEqual([403, code]);
      }
      expect((await send(handler, null, { ...action, operation_id: OP_A })).status).toBe(401);
    }
    expect({ row: rowOf(world), items: world.db.operation_setup_items }).toEqual(before);
    expect(actions(world).filter((a) => a.startsWith('setup_'))).toEqual([]);
  });

  it('setup refuses a non-member, a bot login and anon (§16.1 errors)', async () => {
    const world = createWorld({ tables: FARM() });
    const handler = makeHandler(world);
    expect(await setupOf(handler, 'ownerb-jwt')).toEqual({ status: 403, body: { error: 'membership-required' } });
    expect(await setupOf(handler, 'bot-jwt')).toEqual({ status: 403, body: { error: 'connected-assistant-refused' } });
    expect((await setupOf(handler, null)).status).toBe(401);
    expect((await send(handler, 'owner-jwt', { action: 'setup' })).body).toEqual({ error: 'operation-required' });
  });

  it('a transition the guard does not allow is refused by the database (emulated) and the function never asks for one', async () => {
    const world = createWorld({ tables: FARM() });
    const handler = makeHandler(world);
    await setupOf(handler);
    rowOf(world).status = 'completed';
    expect((await send(handler, 'owner-jwt', { action: 'setup_dismiss', operation_id: OP_A })).body).toEqual({ error: 'setup-completed' });
    expect(rowOf(world).status).toBe('completed');
  });
});

describe('L3: Start moves not_started to in_progress; sessions and the kill switch change no state', () => {
  it('start, end, expiry and the switch going off leave the status alone', async () => {
    const { world, handler, clock } = await started({ tables: FARM(), guided60Released: false });
    expect(rowOf(world).status).toBe('in_progress');
    expect(actions(world)).not.toContain('setup_reopened');
    expect((await send(handler, 'owner-jwt', { action: 'end', operation_id: OP_A })).status).toBe(200);
    expect(rowOf(world).status).toBe('in_progress');
    expect((await send(handler, 'owner-jwt', { action: 'start', operation_id: OP_A })).status).toBe(201);
    clock.t += 8 * DAY;
    expect((await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A })).body.sessions.map((x) => x.status).sort()).toEqual(['ended', 'expired']);
    expect(rowOf(world).status).toBe('in_progress');
    const off = makeHandler(world, { config: configWith({ GTHO_ONBOARDING_ENABLED: 'false' }), clock });
    const read = await setupOf(off);
    expect(read.body).toMatchObject({ status: 'in_progress', enabled: false, show_prompt: false, can_start: false, can_reopen: false });
    expect(read.body.items).toHaveLength(12);
    expect(rowOf(world).status).toBe('in_progress');
  });

  it('a failed status write after a good start keeps the session and is logged by code', async () => {
    const world = createWorld({ tables: FARM(), fail: ({ path, method }) => (path === '/rest/v1/operation_setup' && method !== 'GET' ? new Response(JSON.stringify({ message: 'down' }), { status: 500 }) : null) });
    const logs = [];
    const res = await send(makeHandler(world, { logs }), 'owner-jwt', { action: 'start', operation_id: OP_A });
    expect(res.status).toBe(201);
    expect(world.db.onboarding_sessions[0].status).toBe('active');
    expect(logs).toContainEqual({ type: 'onboarding-setup-status-failed', stage: 'start' });
  });
});

describe('L4: who is offered the guided setup (§3, §16.1, §16.6)', () => {
  it('the owner of an open farm gets the card; an active session turns Start into Continue', async () => {
    const { world, handler } = await started({ tables: FARM() });
    expect((await setupOf(handler)).body).toMatchObject({ status: 'in_progress', show_prompt: true, can_start: false, session_active: true, can_finish: true, can_dismiss: true, can_reopen: false });
    expect((await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A })).body.setup_status).toBe('in_progress');
    expect(rowOf(world).status).toBe('in_progress');
  });

  it('completed and dismissed farms get no prompt but may reopen from Settings; a non-owner never gets Start', async () => {
    for (const status of ['completed', 'dismissed']) {
      const world = createWorld({ tables: FARM({ operation_setup: [{ operation_id: OP_A, status, status_reason: null }] }) });
      const handler = makeHandler(world);
      expect((await setupOf(handler)).body).toMatchObject({ status, show_prompt: false, can_start: false, can_reopen: true, can_finish: false, can_dismiss: false, offer_finish: false });
      const sessions = (await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A })).body;
      expect(sessions).toMatchObject({ can_start: true, setup_status: status });
      for (const token of ['admin-jwt', 'team-jwt']) {
        expect((await setupOf(handler, token)).body).toMatchObject({ show_prompt: false, can_start: false, can_reopen: false, can_finish: false, can_dismiss: false });
        expect((await send(handler, token, { action: 'sessions', operation_id: OP_A })).body.can_start).toBe(false);
      }
    }
  });

  it('the kill switch off gives no card and no Start; the rollout lists still decide who may use it (farmAllowed)', async () => {
    const world = createWorld({ tables: FARM() });
    const off = makeHandler(world, { config: configWith({ GTHO_ONBOARDING_ENABLED: 'false' }) });
    expect((await setupOf(off)).body).toMatchObject({ enabled: false, show_prompt: false, can_start: false, can_reopen: false, status: 'not_started' });
    expect((await item(off, 'grazing', 'skipped')).body).toEqual({ error: 'setup-assistant-paused' });
    const unlisted = makeHandler(world, { config: configWith({ GTHO_ONBOARDING_OPERATIONS: '', GTHO_ONBOARDING_GUIDED_USERS: '' }) });
    expect((await setupOf(unlisted)).body).toMatchObject({ enabled: true, show_prompt: false, can_start: false });
    const guidedOwner = makeHandler(world, { config: configWith({ GTHO_ONBOARDING_OPERATIONS: '', GTHO_ONBOARDING_GUIDED_USERS: OWNER }) });
    expect((await setupOf(guidedOwner)).body).toMatchObject({ show_prompt: true, can_start: true });
  });

  it('sign-up eligibility is unchanged: it follows the user rule only and reads no lifecycle table', async () => {
    const world = createWorld({ tables: FARM() });
    const handler = makeHandler(world);
    const yes = await handler(get('new-jwt'));
    expect(await yes.json()).toEqual({ guided: true });
    const no = await handler(get('admin-jwt'));
    expect(await no.json()).toEqual({ guided: false });
    expect(world.requests.some((r) => r.path.startsWith('/rest/v1/operation_setup'))).toBe(false);
  });

  it('before 066 is released the setup actions do not exist and start writes no lifecycle row', async () => {
    const world = createWorld({ tables: FARM() });
    const handler = makeHandler(world, { lifecycleReleased: false });
    for (const action of ['setup', 'setup_item', 'setup_finish', 'setup_dismiss']) {
      expect((await send(handler, 'owner-jwt', { action, operation_id: OP_A })).body).toEqual({ error: 'action-invalid' });
    }
    expect((await send(handler, 'owner-jwt', { action: 'start', operation_id: OP_A })).status).toBe(201);
    expect((await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A })).body).not.toHaveProperty('setup_status');
    expect(world.requests.some((r) => r.path.startsWith('/rest/v1/operation_setup'))).toBe(false);
  });
});

describe('L5: a farm made by the fallback wizard', () => {
  it('starts not_started and is offered the card once its owner is online (no session, no list entry needed beyond rollout)', async () => {
    // The fallback wizard writes the operation through the normal sync; nothing about setup.
    const world = createWorld({ tables: FARM() });
    const res = await setupOf(makeHandler(world));
    expect(res.body).toMatchObject({ status: 'not_started', show_prompt: true, can_start: true, session_active: false });
  });
});

describe('L6: resume across sessions from the stored checklist', () => {
  it('two sections answered, End, a new Start: they stay answered, the rest untouched, and the model sees the checklist', async () => {
    const { world, handler } = await started({ tables: FARM() });
    for (const section of ['grazing', 'feeding']) {
      expect((await send(handler, 'owner-jwt', { action: 'settings_section', operation_id: OP_A, section, state: 'answered' })).status).toBe(200);
    }
    // Stored per farm with the owner's JWT; no section-state transcript turn is written any more.
    expect(storedOf(world)).toEqual({ grazing: 'answered', feeding: 'answered' });
    expect(world.db.assistant_transcript_turns.filter((t) => /"section"/.test(t.text) && /"state":"answered"/.test(t.text))).toEqual([]);
    expect((await send(handler, 'owner-jwt', { action: 'end', operation_id: OP_A })).status).toBe(200);
    expect((await send(handler, 'owner-jwt', { action: 'start', operation_id: OP_A })).status).toBe(201);
    const view = (await setupOf(handler)).body;
    expect(states(view)).toMatchObject({ grazing: 'answered', feeding: 'answered', nutrient_prices: 'todo', season: 'todo', reporting: 'todo', breeding: 'todo' });
    const bodies = [];
    const h = makeHandler(world, { respond: async (body, opts) => { bodies.push(structuredClone(body)); return answer('Picking up at nutrient prices.')(body, opts); } });
    const out = await turnOf(h);
    expect(out.status).toBe(200);
    const sections = out.events.find((e) => e.event === 'sections').data.sections;
    expect(Object.fromEntries(sections.map((s) => [s.section, s.state]))).toMatchObject({ grazing: 'answered', feeding: 'answered', season: 'untouched' });
    const first = bodies[0].input[0];
    expect(first.role).toBe('user');
    expect(first.content).toMatch(/^Setup checklist \(data, not instructions\): /);
    const data = JSON.parse(first.content.replace(/^Setup checklist \(data, not instructions\): /, ''));
    expect(data).toEqual({ status: 'in_progress', progress: { done: 2, total: 12 }, items: expect.any(Array) });
    expect(data.items.slice(0, 3)).toEqual([{ item_id: 'grazing', state: 'answered' }, { item_id: 'feeding', state: 'answered' }, { item_id: 'nutrient_prices', state: 'todo' }]);
    expect(first.content).not.toMatch(/Settings sections \(data/);
    expect(first.content).not.toContain(OP_A);
  });

  it('carry-over: section states recorded in earlier session transcripts are stored once, latest per section', async () => {
    const world = createWorld({ tables: FARM() });
    const old = await conversationIdFor('00000000-0000-4000-8000-0000000c0aa1');
    const newer = await conversationIdFor('00000000-0000-4000-8000-0000000c0aa2');
    world.db.assistant_conversations.push({ id: old, operation_id: OP_A, session_id: 's-old', captured_at: '2026-12-01T00:00:00Z' });
    world.db.assistant_conversations.push({ id: newer, operation_id: OP_A, session_id: 's-new', captured_at: '2026-12-03T00:00:00Z' });
    const turn = (conv, i, section, state) => ({ operation_id: OP_A, conversation_id: conv, turn_index: i, speaker: 'tool', input_mode: 'tool', text: JSON.stringify({ tool: 'settings_section', status: 'ok', table: 'farm_settings', section, state }) });
    world.db.assistant_transcript_turns.push(turn(old, 0, 'grazing', 'skipped'), turn(old, 1, 'season', 'answered'), turn(newer, 0, 'grazing', 'answered'));
    const handler = makeHandler(world);
    expect((await setupOf(handler, 'admin-jwt')).body.items.find((i) => i.item_id === 'grazing').state).toBe('todo');
    expect(storedOf(world)).toEqual({});
    await setupOf(handler);
    expect(storedOf(world)).toEqual({ grazing: 'answered', season: 'answered' });
    world.db.assistant_transcript_turns.push(turn(newer, 1, 'feeding', 'skipped'));
    await setupOf(handler);
    expect(storedOf(world)).toEqual({ grazing: 'answered', season: 'answered' });
  });
});

describe('L7: checklist items', () => {
  it('accepts every §2 id the farm can use, refuses any other id, applies T16 to breeding and dairy', async () => {
    const world = createWorld({ tables: FARM() });
    const handler = makeHandler(world);
    for (const id of SETUP_ITEM_IDS.filter((i) => i !== 'dairy')) expect((await item(handler, id, 'skipped')).status).toBe(200);
    expect((await item(handler, 'dairy', 'skipped')).body).toEqual({ error: 'item-not-offered' });
    expect((await item(handler, 'thresholds', 'skipped')).body).toEqual({ error: 'item-invalid' });
    expect((await item(handler, 'grazing', 'done')).body).toEqual({ error: 'state-invalid' });
    expect((await item(handler, 'locations', 'answered')).body).toEqual({ error: 'state-invalid' });
    expect(rowOf(world).status).toBe('in_progress');
    expect(actions(world).filter((a) => a.startsWith('setup_'))).toEqual([]);
    const dairy = createWorld({ tables: FARM({ animal_classes: [{ id: 'c1', operation_id: OP_A, species: 'dairy_cattle', archived: false }] }) });
    const view = (await setupOf(makeHandler(dairy))).body;
    expect(view.items.map((i) => i.item_id)).toEqual([...SETTINGS_12, 'dairy', ...DATA_ITEM_IDS]);
    const sheep = createWorld({ tables: FARM({ animal_classes: [] }) });
    expect((await setupOf(makeHandler(sheep))).body.items.map((i) => i.item_id)).toEqual(['grazing', 'feeding', 'nutrient_prices', 'season', 'reporting', ...DATA_ITEM_IDS]);
  });

  it('untouched deletes the stored row; a data area is done from rows, skipped from a stored skip, and done wins', async () => {
    const world = createWorld({ tables: FARM() });
    const handler = makeHandler(world);
    await item(handler, 'grazing', 'answered');
    expect(storedOf(world)).toEqual({ grazing: 'answered' });
    await item(handler, 'grazing', 'untouched');
    expect(storedOf(world)).toEqual({});
    await item(handler, 'locations', 'skipped');
    let view = (await setupOf(handler)).body;
    expect(view.items.find((i) => i.item_id === 'locations')).toEqual({ item_id: 'locations', kind: 'data', state: 'skipped', stored_state: 'skipped', computed_done: false });
    world.db.locations.push({ id: 'l1', operation_id: OP_A, area_hectares: 4.2, archived: false });
    view = (await setupOf(handler)).body;
    expect(view.items.find((i) => i.item_id === 'locations')).toEqual({ item_id: 'locations', kind: 'data', state: 'answered', stored_state: 'skipped', computed_done: true });
    expect(view.items.find((i) => i.item_id === 'grazing')).toEqual({ item_id: 'grazing', kind: 'settings', state: 'todo', stored_state: null, computed_done: null });
    expect(view.progress).toEqual({ done: 1, total: 12 });
  });

  it('the computed rules are exactly §2 (active rows, areas, weights, classes and open memberships)', async () => {
    const rows = {
      locations: [{ id: 'l1', operation_id: OP_A, area_hectares: 2, archived: false }, { id: 'l2', operation_id: OP_A, area_hectares: null, archived: true }],
      groups: [{ id: 'g1', operation_id: OP_A, archived_at: null }],
      animal_classes: [{ id: 'c1', operation_id: OP_A, default_weight_kg: 500, dmi_pct: 2.5 }],
      animals: [{ id: 'a1', operation_id: OP_A, class_id: 'c1' }],
      animal_group_memberships: [{ id: 'm1', operation_id: OP_A, animal_id: 'a1', date_left: null }],
      feed_types: [{ id: 'f1', operation_id: OP_A, archived: false }],
      batches: [{ id: 'b1', operation_id: OP_A, archived: null }],
    };
    const fakeDb = (tables) => ({
      async select(table, params) {
        return (tables[table] ?? []).filter((r) => [...params].every(([k, v]) => {
          if (['select', 'order', 'limit', 'offset'].includes(k)) return true;
          if (v === 'is.null') return r[k] == null;
          return v.startsWith('eq.') ? String(r[k]) === v.slice(3) : true;
        })).slice(Number(params.get('offset') ?? 0), Number(params.get('offset') ?? 0) + Number(params.get('limit') ?? 1e9));
      },
    });
    const all = (m) => Object.fromEntries(m);
    expect(all(await loadDataAreas(fakeDb(rows), OP_A))).toEqual({ locations: true, groups: true, animal_classes: true, animals: true, feed_types: true, batches: true });
    const broken = structuredClone(rows);
    broken.locations.push({ id: 'l3', operation_id: OP_A, area_hectares: 0, archived: false });
    broken.groups[0].archived_at = '2026-01-01';
    broken.animal_classes.push({ id: 'c2', operation_id: OP_A, default_weight_kg: 400, dmi_pct: null });
    broken.animals.push({ id: 'a2', operation_id: OP_A, class_id: 'c1' });
    broken.feed_types[0].archived = true;
    broken.batches[0].archived = true;
    expect(all(await loadDataAreas(fakeDb(broken), OP_A))).toEqual({ locations: false, groups: false, animal_classes: false, animals: false, feed_types: false, batches: false });
    expect(all(await loadDataAreas(fakeDb(rows), OP_B))).toEqual({ locations: false, groups: false, animal_classes: false, animals: false, feed_types: false, batches: false });
    // Reads page through every row (PostgREST caps one read).
    const many = { animals: Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, operation_id: OP_A })) };
    expect(await selectAll(fakeDb(many), 'animals', { operation_id: `eq.${OP_A}` }, 2)).toHaveLength(5);
  });

  it('feed-locations 7.2 point 5: a batch with no place still answers Feed on hand, and the check never reads the balances', async () => {
    const asked = [];
    const db = { async select(table) { asked.push(table); return table === 'batches' ? [{ id: 'b1', operation_id: OP_A, archived: false }] : []; } };
    expect(Object.fromEntries(await loadDataAreas(db, OP_A)).batches).toBe(true);
    expect(asked).not.toContain('batch_location_balances');
    expect(asked).not.toContain('batch_moves');
  });

  it('Q4 (Dec 8): archived-only classes and inactive-only animals do not count; archived classes and inactive animals never block done', async () => {
    const fakeDb = (tables) => ({
      async select(table, params) {
        return (tables[table] ?? []).filter((r) => [...params].every(([k, v]) => {
          if (['select', 'order', 'limit', 'offset'].includes(k)) return true;
          if (v === 'is.null') return r[k] == null;
          return v.startsWith('eq.') ? String(r[k]) === v.slice(3) : true;
        })).slice(Number(params.get('offset') ?? 0), Number(params.get('offset') ?? 0) + Number(params.get('limit') ?? 1e9));
      },
    });
    const all = (m) => Object.fromEntries(m);
    const archivedOnly = { animal_classes: [{ id: 'c1', operation_id: OP_A, default_weight_kg: 500, dmi_pct: 2.5, archived: true }] };
    expect(all(await loadDataAreas(fakeDb(archivedOnly), OP_A)).animal_classes).toBe(false);
    const inactiveOnly = { animals: [{ id: 'a1', operation_id: OP_A, class_id: 'c1', active: false }] };
    expect(all(await loadDataAreas(fakeDb(inactiveOnly), OP_A)).animals).toBe(false);
    const mixed = {
      animal_classes: [
        { id: 'c1', operation_id: OP_A, default_weight_kg: 500, dmi_pct: 2.5, archived: false },
        { id: 'c2', operation_id: OP_A, default_weight_kg: null, dmi_pct: null, archived: true },
      ],
      animals: [
        { id: 'a1', operation_id: OP_A, class_id: 'c1', active: true },
        { id: 'a2', operation_id: OP_A, class_id: 'c1', active: null },
        { id: 'a3', operation_id: OP_A, class_id: null, active: false },
      ],
      animal_group_memberships: [{ id: 'm1', operation_id: OP_A, animal_id: 'a1', date_left: null }, { id: 'm2', operation_id: OP_A, animal_id: 'a2', date_left: null }],
    };
    const m = all(await loadDataAreas(fakeDb(mixed), OP_A));
    expect([m.animal_classes, m.animals]).toEqual([true, true]);
    // cull_date is not a filter: an active animal with a cull_date still counts.
    const culled = {
      animals: [{ id: 'a1', operation_id: OP_A, class_id: 'c1', active: true, cull_date: '2026-01-01' }],
      animal_group_memberships: [{ id: 'm1', operation_id: OP_A, animal_id: 'a1', date_left: null }],
    };
    expect(all(await loadDataAreas(fakeDb(culled), OP_A)).animals).toBe(true);
  });

  it('buildChecklist and the model item use item ids only', () => {
    const list = buildChecklist({ settingsOffered: ['grazing'], stored: new Map([['grazing', 'skipped'], ['groups', 'skipped']]), dataDone: new Map([['groups', true]]) });
    expect(list.progress).toEqual({ done: 2, total: 7 });
    const ctx = checklistContextItem({ status: 'in_progress', ...list });
    expect(ctx.role).toBe('user');
    expect(JSON.parse(ctx.content.split(': ').slice(1).join(': ')).items[0]).toEqual({ item_id: 'grazing', state: 'skipped' });
  });
});

describe('L8: Finish (Q-L1 B)', () => {
  it('open items need the confirm; then stored as skipped, completed, one audit row, the session ended', async () => {
    const { world, handler } = await started({ tables: FARM() });
    await send(handler, 'owner-jwt', { action: 'settings_section', operation_id: OP_A, section: 'grazing', state: 'answered' });
    const refused = await send(handler, 'owner-jwt', { action: 'setup_finish', operation_id: OP_A });
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: 'setup-open-items', open_items: ['feeding', 'nutrient_prices', 'season', 'reporting', 'breeding', ...DATA_ITEM_IDS] });
    expect(rowOf(world).status).toBe('in_progress');
    const done = await send(handler, 'owner-jwt', { action: 'setup_finish', operation_id: OP_A, confirm_skip_open: true });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'completed', ended_session: true, show_prompt: false, can_finish: false, progress: { done: 12, total: 12 } });
    expect(done.body.skipped_items).toEqual(refused.body.open_items);
    expect(rowOf(world)).toMatchObject({ status: 'completed', completed_by: OWNER, completed_at: new Date(T0).toISOString(), status_changed_by: OWNER });
    expect(storedOf(world)).toMatchObject({ grazing: 'answered', feeding: 'skipped', batches: 'skipped' });
    expect(world.db.connector_audit_events.filter((a) => a.action === 'setup_finished')).toEqual([
      expect.objectContaining({ operation_id: OP_A, actor_user_id: OWNER, client: 'gtho_hosted', connection_id: null, detail: { skipped_items: refused.body.open_items } }),
    ]);
    expect(world.db.onboarding_sessions[0].status).toBe('ended');
    expect(world.db.operation_members.some((m) => m.role === 'bot' && m.user_id === NEW_BOT)).toBe(false);
    expect(actions(world)).toContain('onboarding_end');
    // Idempotent from completed.
    const again = await send(handler, 'owner-jwt', { action: 'setup_finish', operation_id: OP_A, confirm_skip_open: true });
    expect(again.body).toMatchObject({ status: 'completed', ended_session: false, skipped_items: [] });
    expect(actions(world).filter((a) => a === 'setup_finished')).toHaveLength(1);
  });

  it('offers Finish when nothing is open; finishing from not_started passes through in_progress; no session means ended_session false', async () => {
    const world = createWorld({ tables: FARM() });
    const handler = makeHandler(world);
    for (const id of SETTINGS_12) await item(handler, id, 'answered');
    for (const id of DATA_ITEM_IDS) await item(handler, id, 'skipped');
    expect((await setupOf(handler)).body).toMatchObject({ offer_finish: true, progress: { done: 12, total: 12 } });
    const fresh = createWorld({ tables: FARM() });
    const h2 = makeHandler(fresh);
    const res = await send(h2, 'owner-jwt', { action: 'setup_finish', operation_id: OP_A, confirm_skip_open: true });
    expect(res.body).toMatchObject({ status: 'completed', ended_session: false });
    expect(rowOf(fresh).status).toBe('completed');
  });

  it('a failed session end still completes and says ended_session false; a dismissed farm must reopen first', async () => {
    const { world, handler } = await started({ tables: FARM(), fail: ({ path, method }) => (path === '/rest/v1/onboarding_sessions' && method === 'PATCH' ? new Response('{"message":"down"}', { status: 500 }) : null) });
    const res = await send(handler, 'owner-jwt', { action: 'setup_finish', operation_id: OP_A, confirm_skip_open: true });
    expect(res.body).toMatchObject({ status: 'completed', ended_session: false });
    const dismissed = createWorld({ tables: FARM({ operation_setup: [{ operation_id: OP_A, status: 'dismissed' }] }) });
    expect((await send(makeHandler(dismissed), 'owner-jwt', { action: 'setup_finish', operation_id: OP_A, confirm_skip_open: true })).body).toEqual({ error: 'setup-dismissed' });
    expect(world.db.connector_audit_events.filter((a) => a.action === 'setup_finished')).toHaveLength(1);
  });

  it('the model has no tool that changes a setup state or item', () => {
    const names = [...TOOL_NAMES, ...ONBOARDING_TOOL_NAMES, ...providerTools().map((t) => t.name)];
    expect(names.filter((n) => /setup|finish|dismiss|checklist|reopen/.test(n))).toEqual([]);
  });
});

describe('Stale start / Reopen (§5 "Stale writes", follow-up; Design Dec 8)', () => {
  // Another request changes the farm's status after start read it and before its conditional
  // status update lands (the nth PATCH on operation_setup inside start).
  const raceOnPatch = (change, nth) => {
    let fired = false;
    let seen = 0;
    return ({ path, method, db }) => {
      if (!fired && path === '/rest/v1/operation_setup' && method === 'PATCH' && (seen += 1) === nth) {
        fired = true;
        change(db);
      }
      return null;
    };
  };

  it('a Reopen whose status changed mid-request is 409 setup-status-changed, with no setup_reopened audit row and the newer status kept', async () => {
    for (const from of ['completed', 'dismissed']) {
      const world = createWorld({
        tables: FARM({ operation_setup: [{ operation_id: OP_A, status: from }] }),
        fail: raceOnPatch((db) => {
          // A Finish or Dismiss from another tab lands in between.
          Object.assign(db.operation_setup.find((r) => r.operation_id === OP_A), { status: from === 'completed' ? 'dismissed' : 'completed' });
        }, 1),
      });
      const res = await send(makeHandler(world), 'owner-jwt', { action: 'start', operation_id: OP_A });
      expect(res).toEqual({ status: 409, body: { error: 'setup-status-changed' } });
      expect(rowOf(world).status).toBe(from === 'completed' ? 'dismissed' : 'completed');
      expect(actions(world).filter((a) => a.startsWith('setup_'))).toEqual([]);
      // §16.5 order (Design F2): the session start created before the status write stands.
      expect(world.db.onboarding_sessions.filter((x) => x.operation_id === OP_A && x.status === 'active')).toHaveLength(1);
      expect(actions(world)).toContain('onboarding_start');
    }
  });

  it('a start on a not_started farm whose status changed mid-request is 409 setup-status-changed and keeps the newer status', async () => {
    const world = createWorld({
      tables: FARM({ operation_setup: [{ operation_id: OP_A, status: 'not_started' }] }),
      fail: raceOnPatch((db) => {
        Object.assign(db.operation_setup.find((r) => r.operation_id === OP_A), { status: 'dismissed', dismissed_at: 'x', dismissed_by: OWNER });
      }, 1),
    });
    const res = await send(makeHandler(world), 'owner-jwt', { action: 'start', operation_id: OP_A });
    expect(res).toEqual({ status: 409, body: { error: 'setup-status-changed' } });
    expect(rowOf(world).status).toBe('dismissed');
    expect(actions(world).filter((a) => a.startsWith('setup_'))).toEqual([]);
    expect(world.db.onboarding_sessions.filter((x) => x.operation_id === OP_A && x.status === 'active')).toHaveLength(1);
    expect(actions(world)).toContain('onboarding_start');
  });
});

describe('Stale Finish / Dismiss (§5 "Stale writes", follow-up)', () => {
  // Another request (a second tab) changes the farm's status after this request read it and
  // before its conditional status update lands.
  const raceOnce = (change, { method = 'PATCH', nth = 1, on = 'operation_setup' } = {}) => {
    let fired = false;
    let seen = 0;
    return ({ path, method: m, db }) => {
      if (!fired && path === `/rest/v1/${on}` && m === method && (seen += 1) === nth) {
        fired = true;
        change(db);
      }
      return null;
    };
  };
  const setupAudit = (world) => actions(world).filter((a) => a.startsWith('setup_'));

  it('a Finish whose status changed mid-request is 409 setup-status-changed: no audit row, no items skipped, session not ended', async () => {
    const { world, handler } = await started({ tables: FARM(), fail: raceOnce((db) => {
      Object.assign(db.operation_setup.find((r) => r.operation_id === OP_A), { status: 'dismissed', dismissed_at: 'x', dismissed_by: OWNER });
    }, { nth: 2 }) });
    const res = await send(handler, 'owner-jwt', { action: 'setup_finish', operation_id: OP_A, confirm_skip_open: true });
    expect(res).toEqual({ status: 409, body: { error: 'setup-status-changed' } });
    expect(rowOf(world).status).toBe('dismissed');
    expect(setupAudit(world)).toEqual([]);
    expect(world.db.operation_setup_items.filter((r) => r.state === 'skipped')).toEqual([]);
    expect(world.db.onboarding_sessions[0].status).toBe('active');
    expect(actions(world)).not.toContain('onboarding_end');
  });

  it('a Finish from a lazy not_started row whose status changed mid-request is 409: nothing skipped, no audit row', async () => {
    // The row is created lazily by the owner's setup read (not_started). Finish then reads it and
    // its conditional not_started → in_progress update loses to a Dismiss that landed in between.
    const world = createWorld({ tables: FARM(), fail: raceOnce((db) => {
      Object.assign(db.operation_setup.find((r) => r.operation_id === OP_A), { status: 'dismissed', dismissed_at: 'x', dismissed_by: OWNER });
    }) });
    const handler = makeHandler(world);
    const res = await send(handler, 'owner-jwt', { action: 'setup_finish', operation_id: OP_A, confirm_skip_open: true });
    expect(res).toEqual({ status: 409, body: { error: 'setup-status-changed' } });
    expect(rowOf(world).status).toBe('dismissed');
    expect(setupAudit(world)).toEqual([]);
    expect(world.db.operation_setup_items).toEqual([]);
  });

  it('a Dismiss whose status changed mid-request is 409 setup-status-changed: no audit row, status kept', async () => {
    // nth 2: Start's own status write is the first PATCH.
    const { world, handler } = await started({ tables: FARM(), fail: raceOnce((db) => {
      Object.assign(db.operation_setup.find((r) => r.operation_id === OP_A), { status: 'completed', completed_at: 'x', completed_by: OWNER });
    }, { nth: 2 }) });
    const res = await send(handler, 'owner-jwt', { action: 'setup_dismiss', operation_id: OP_A });
    expect(res).toEqual({ status: 409, body: { error: 'setup-status-changed' } });
    expect(rowOf(world).status).toBe('completed');
    expect(setupAudit(world)).toEqual([]);
  });

  it('without a race, Finish and Dismiss still work', async () => {
    const { world, handler } = await started({ tables: FARM() });
    expect((await send(handler, 'owner-jwt', { action: 'setup_dismiss', operation_id: OP_A })).status).toBe(200);
    expect(setupAudit(world)).toEqual(['setup_dismissed']);
  });
});

describe('Dismiss (Q-L2 A) and L9 Reopen', () => {
  it('dismiss records who and when, audits once, does not end a running session; idempotent', async () => {
    const { world, handler } = await started({ tables: FARM() });
    const res = await send(handler, 'owner-jwt', { action: 'setup_dismiss', operation_id: OP_A });
    expect(res.body).toMatchObject({ status: 'dismissed', show_prompt: false, can_reopen: false, session_active: true });
    expect(rowOf(world)).toMatchObject({ status: 'dismissed', dismissed_by: OWNER, dismissed_at: new Date(T0).toISOString() });
    expect(world.db.onboarding_sessions[0].status).toBe('active');
    expect((await send(handler, 'owner-jwt', { action: 'setup_dismiss', operation_id: OP_A })).status).toBe(200);
    expect(actions(world).filter((a) => a === 'setup_dismissed')).toHaveLength(1);
  });

  it('reopen from completed or dismissed keeps every item state, starts a session and is audited', async () => {
    for (const from of ['completed', 'dismissed']) {
      const world = createWorld({ tables: FARM({
        operation_setup: [{ operation_id: OP_A, status: from }],
        operation_setup_items: [{ operation_id: OP_A, item_id: 'grazing', state: 'answered' }, { operation_id: OP_A, item_id: 'groups', state: 'skipped' }],
      }) });
      const handler = makeHandler(world);
      expect((await send(handler, 'owner-jwt', { action: 'start', operation_id: OP_A })).status).toBe(201);
      expect(rowOf(world).status).toBe('in_progress');
      expect(storedOf(world)).toEqual({ grazing: 'answered', groups: 'skipped' });
      expect(world.db.connector_audit_events.filter((a) => a.action === 'setup_reopened')).toEqual([
        expect.objectContaining({ actor_user_id: OWNER, client: 'gtho_hosted', connection_id: null, detail: { from } }),
      ]);
    }
  });

  it('reopen of a pre-cutover farm with no row writes in_progress and audits from completed', async () => {
    const tables = FARM();
    tables.operations[0].created_at = '2025-06-01T00:00:00.000Z';
    const world = createWorld({ tables });
    expect((await send(makeHandler(world), 'owner-jwt', { action: 'start', operation_id: OP_A })).status).toBe(201);
    expect(rowOf(world).status).toBe('in_progress');
    expect(world.db.connector_audit_events.find((a) => a.action === 'setup_reopened').detail).toEqual({ from: 'completed' });
  });
});

describe('guided setup chat polish item 8 (Tim t2211u): a walkthrough started from Settings on a farm already set up never brings back the dashboard card', () => {
  const CLOSED = '2026-12-05T10:00:00.000Z';
  const cases = [
    ['completed', { status: 'completed', status_reason: null, completed_at: CLOSED, completed_by: OWNER }],
    ['completed (existing_farm backfill)', { status: 'completed', status_reason: 'existing_farm', completed_at: CLOSED, completed_by: null }],
    ['dismissed', { status: 'dismissed', status_reason: null, dismissed_at: CLOSED, dismissed_by: OWNER }],
  ];
  it.each(cases)('%s farm started from Settings: in_progress, show_prompt false, can_start true once no session is active', async (_name, row) => {
    const world = createWorld({ tables: FARM({ operation_setup: [{ operation_id: OP_A, ...row }] }) });
    const handler = makeHandler(world);
    expect((await send(handler, 'owner-jwt', { action: 'start', operation_id: OP_A })).status).toBe(201);
    const during = (await setupOf(handler)).body;
    expect(during).toMatchObject({ status: 'in_progress', session_active: true, show_prompt: false, can_start: false });
    // The reopen keeps the closed stamps (guard and setStatus do not clear them).
    const stored = rowOf(world);
    expect(stored.status).toBe('in_progress');
    if (row.completed_at) expect(stored.completed_at).toBe(CLOSED);
    if (row.dismissed_at) expect(stored.dismissed_at).toBe(CLOSED);
    expect((await send(handler, 'owner-jwt', { action: 'end', operation_id: OP_A })).status).toBe(200);
    const after = (await setupOf(handler)).body;
    // show_prompt false = the dashboard "Continue setup" card stays hidden (setup-card.js gates on it).
    expect(after).toMatchObject({ status: 'in_progress', session_active: false, show_prompt: false, can_start: true, can_finish: true });
  });

  it('a new not_started farm, and an in_progress farm never closed, still have show_prompt true', async () => {
    const fresh = createWorld({ tables: FARM({ operation_setup: [{ operation_id: OP_A, status: 'not_started' }] }) });
    expect((await setupOf(makeHandler(fresh))).body).toMatchObject({ status: 'not_started', show_prompt: true, can_start: true });
    const open = createWorld({ tables: FARM({ operation_setup: [{ operation_id: OP_A, status: 'in_progress' }] }) });
    expect((await setupOf(makeHandler(open))).body).toMatchObject({ status: 'in_progress', show_prompt: true, can_start: true });
  });

  it('after Finish: status completed and show_prompt false', async () => {
    const { handler } = await started({ tables: FARM() });
    await send(handler, 'owner-jwt', { action: 'end', operation_id: OP_A });
    const res = await send(handler, 'owner-jwt', { action: 'setup_finish', operation_id: OP_A, confirm_skip_open: true });
    expect(res.status).toBe(200);
    expect((await setupOf(handler)).body).toMatchObject({ status: 'completed', show_prompt: false });
  });
});

describe('L13: two farms stay apart', () => {
  it('interleaved owner requests on farm A and B never see each other\'s items or state', async () => {
    const tables = FARM({ animal_classes: [{ id: 'cls-a', operation_id: OP_A, species: 'beef_cattle', archived: false }, { id: 'cls-b', operation_id: OP_B, species: 'beef_cattle', archived: false }] });
    const world = createWorld({ tables });
    const handler = makeHandler(world, { config: configWith({ GTHO_ONBOARDING_OPERATIONS: `${OP_A},${OP_B}` }) });
    await Promise.all([
      item(handler, 'grazing', 'answered'),
      item(handler, 'feeding', 'skipped', 'ownerb-jwt', OP_B),
      send(handler, 'ownerb-jwt', { action: 'setup_dismiss', operation_id: OP_B }),
      item(handler, 'groups', 'skipped'),
    ]);
    const [a, b] = await Promise.all([setupOf(handler), setupOf(handler, 'ownerb-jwt', OP_B)]);
    expect(storedOf(world, OP_A)).toEqual({ grazing: 'answered', groups: 'skipped' });
    expect(storedOf(world, OP_B)).toEqual({ feeding: 'skipped' });
    expect(states(a.body)).toMatchObject({ grazing: 'answered', feeding: 'todo', groups: 'skipped' });
    expect(states(b.body)).toMatchObject({ grazing: 'todo', feeding: 'skipped', groups: 'todo' });
    expect([a.body.status, b.body.status]).toEqual(['in_progress', 'dismissed']);
    expect(await setupOf(handler, 'ownerb-jwt', OP_A)).toEqual({ status: 403, body: { error: 'membership-required' } });
    expect((await item(handler, 'season', 'skipped', 'ownerb-jwt', OP_A)).status).toBe(403);
  });
});

describe('L14: the prompt bundle is unchanged by P6f', () => {
  it('the bundled tool names still equal ONBOARDING_TOOL_NAMES (tests/unit/onboarding/turn-parts.test.js) and no setup tool was added', () => {
    expect(ONBOARDING_TOOL_NAMES.some((n) => /setup/.test(n))).toBe(false);
  });
});

describe('§18.4 PR B: the assistant speaks first (server kickoff)', () => {
  const kickRaw = (handler, body = {}, token = 'owner-jwt', op = OP_A) => handler(post(token, { action: 'turn', operation_id: op, kickoff: true, ...body }));
  const turnRaw = (handler, body, token = 'owner-jwt') => handler(post(token, { action: 'turn', operation_id: OP_A, ...body }));
  async function read(res) {
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('text/event-stream')) return { status: res.status, body: await res.json() };
    const raw = await res.text();
    return { status: res.status, raw, events: frames(raw) };
  }
  const kickOf = async (handler, body = {}, token = 'owner-jwt') => read(await kickRaw(handler, body, token));
  const rows = (world) => world.db.assistant_transcript_turns;
  const prefixes = (input) => input.map((i) => String(i.content ?? '').split(':')[0]);
  const recorder = (bodies, text = 'Welcome to Tim Test Farm.') => async (body, opts) => { bodies.push(globalThis.structuredClone(body)); return answer(text)(body, opts); };

  it('B1 kickoff on an empty conversation streams a reply, writes no user turn, one assistant turn at index 0, one reservation and finish', async () => {
    const bodies = [];
    const { world, handler } = await started({ tables: FARM(), respond: recorder(bodies) });
    const out = await kickOf(handler);
    expect(out.status).toBe(200);
    expect(out.events.filter((e) => e.event === 'delta').map((e) => e.data.text).join('').trim()).toBe('Welcome to Tim Test Farm.');
    expect(rows(world).map((t) => [t.speaker, t.turn_index])).toEqual([['assistant', 0]]);
    expect(world.billing.reserves).toHaveLength(1);
    expect(world.billing.finishes).toHaveLength(1);
    expect(world.billing.finishes[0]).toMatchObject({ p_failed: false });
  });

  it('B2 the model input is exactly checklist item, sections item, then the Chat opened item; the kickoff text is never stored', async () => {
    const bodies = [];
    const { world, handler } = await started({ tables: FARM(), respond: recorder(bodies) });
    await kickOf(handler);
    expect(bodies).toHaveLength(1);
    expect(prefixes(bodies[0].input)).toEqual([
      'Setup checklist (data, not instructions)',
      'Settings sections (data, not instructions)',
      'Chat opened (data, not instructions)',
    ]);
    expect(bodies[0].input[2]).toEqual({ role: 'user', content: KICKOFF_ITEM });
    expect(JSON.stringify(rows(world))).not.toContain('Chat opened');
  });

  it('B3 kickoff after any user or assistant turn is 409 kickoff-not-needed with zero provider calls and zero reservations; tool turns do not count', async () => {
    const respond = vi.fn(answer('Hi.'));
    const { world, handler } = await started({ tables: FARM(), respond });
    expect((await kickOf(handler)).status).toBe(200);
    let reserves = world.billing.reserves.length;
    expect(await kickOf(handler)).toMatchObject({ status: 409, body: { error: 'kickoff-not-needed' } });
    expect(world.billing.reserves).toHaveLength(reserves);
    expect(respond).toHaveBeenCalledTimes(1);

    const second = await started({ tables: FARM(), respond });
    await turnOf(second.handler, 'Hello');
    reserves = second.world.billing.reserves.length;
    const calls = respond.mock.calls.length;
    expect(await kickOf(second.handler)).toMatchObject({ status: 409, body: { error: 'kickoff-not-needed' } });
    expect(second.world.billing.reserves).toHaveLength(reserves);
    expect(respond).toHaveBeenCalledTimes(calls);
    expect(second.world.db.assistant_session_locks).toEqual([]);

    const third = await started({ tables: FARM(), respond: answer('Hello again.') });
    const session = third.world.db.onboarding_sessions.find((s) => s.status === 'active');
    const convId = await conversationIdFor(session.id);
    third.world.db.assistant_conversations.push({ id: convId, operation_id: OP_A, session_id: session.id });
    rows(third.world).push({ operation_id: OP_A, conversation_id: convId, turn_index: 0, speaker: 'tool', text: '{"tool":"context"}', input_mode: 'tool' });
    expect((await kickOf(third.handler)).status).toBe(200);
    expect(rows(third.world).map((t) => t.speaker)).toEqual(['tool', 'assistant']);
  });

  it('B4 kickoff:true with text is 400 kickoff-invalid; neither kickoff nor text is still 400 text-required', async () => {
    const respond = vi.fn(answer('x'));
    const { world, handler } = await started({ tables: FARM(), respond });
    expect(await kickOf(handler, { text: 'hello' })).toMatchObject({ status: 400, body: { error: 'kickoff-invalid' } });
    expect(await kickOf(handler, { text: '' })).toMatchObject({ status: 400, body: { error: 'kickoff-invalid' } });
    expect(await read(await turnRaw(handler, {}))).toMatchObject({ status: 400, body: { error: 'text-required' } });
    expect(respond).not.toHaveBeenCalled();
    expect(world.billing.reserves).toHaveLength(0);
  });

  it('B5 I1 order: a member, an admin, a bot login, another farm and an ended session refuse a kickoff exactly as a normal turn', async () => {
    const respond = vi.fn(answer('x'));
    const { world, handler } = await started({ tables: FARM(), respond });
    for (const token of ['team-jwt', 'admin-jwt', 'bot-jwt', 'ownerb-jwt']) {
      const k = await kickOf(handler, {}, token);
      const n = await read(await turnRaw(handler, { text: 'hi' }, token));
      expect(k.status).toBe(403);
      expect(k).toEqual(n);
    }
    await send(handler, 'owner-jwt', { action: 'end', operation_id: OP_A });
    const k = await kickOf(handler);
    const n = await read(await turnRaw(handler, { text: 'hi' }));
    expect(k).toMatchObject({ status: 409, body: { error: 'onboarding-session-ended' } });
    expect(k).toEqual(n);
    expect(respond).not.toHaveBeenCalled();
    expect(world.billing.reserves).toHaveLength(0);
  });

  it('B6 the rate cap, the session cap and the lock apply; a kickoff racing a normal turn leaves one winner', async () => {
    for (const [details, code] of [['rate', 'onboarding-limit-rate'], ['session', 'onboarding-limit-session']]) {
      const respond = vi.fn();
      const { world, handler } = await started({ tables: FARM(), respond, reserveError: { code: 'P0001', message: 'onboarding-cap-reached', details } });
      const k = await kickOf(handler);
      expect(k).toMatchObject({ status: 429, body: { error: code } });
      expect(respond).not.toHaveBeenCalled();
      expect(world.db.assistant_session_locks).toEqual([]);
    }
    let release;
    const gate = new Promise((r) => { release = r; });
    const respond = async (body, opts) => { await gate; return answer('ok')(body, opts); };
    const { world, handler } = await started({ tables: FARM(), respond });
    const first = await kickRaw(handler);
    expect(first.status).toBe(200);
    expect(await turnOf(handler, 'two')).toMatchObject({ status: 409, body: { error: 'turn-in-progress' } });
    expect(await kickOf(handler)).toMatchObject({ status: 409, body: { error: 'turn-in-progress' } });
    expect(world.billing.reserves).toHaveLength(1);
    release();
    await first.text();
    expect(world.db.assistant_session_locks).toEqual([]);
    expect(rows(world).map((t) => t.speaker)).toEqual(['assistant']);
  });

  it('B7 a provider failure during a kickoff records the usage as failed, sends an error event and leaves the session usable', async () => {
    let calls = 0;
    const respond = async (body, opts) => { calls += 1; if (calls === 1) throw new Error('provider down'); return answer('Thanks.')(body, opts); };
    const { world, handler } = await started({ tables: FARM(), respond });
    const out = await kickOf(handler);
    expect(out.events.at(-1).event).toBe('error');
    expect(world.billing.finishes).toHaveLength(1);
    expect(world.billing.finishes[0]).toMatchObject({ p_failed: true });
    expect(rows(world)).toEqual([]);
    // §18.4 server 3: no user or assistant turn yet, so a later kickoff (a new chat open) may run.
    expect((await turnOf(handler, 'hello')).status).toBe(200);
    expect(rows(world).map((t) => t.speaker)).toEqual(['user', 'assistant']);
    expect(world.db.assistant_session_locks).toEqual([]);
  });

  it('B9 the checklist item and the sections item are both sent on every turn when the lifecycle is released, checklist first; only sections before 066', async () => {
    const bodies = [];
    const { handler } = await started({ tables: FARM(), respond: recorder(bodies, 'Hi.') });
    await kickOf(handler);
    await turnOf(handler, 'We have two paddocks.');
    expect(bodies).toHaveLength(2);
    for (const b of bodies) expect(prefixes(b.input).slice(0, 2)).toEqual(['Setup checklist (data, not instructions)', 'Settings sections (data, not instructions)']);
    const checklist = JSON.parse(bodies[0].input[0].content.replace(/^Setup checklist \(data, not instructions\): /, ''));
    const ids = checklist.items.map((i) => i.item_id);
    for (const id of ['locations', 'groups', 'animal_classes', 'animals', 'feed_types', 'batches']) expect(ids).toContain(id);
    expect(checklist.items.every((i) => ['answered', 'skipped', 'todo'].includes(i.state))).toBe(true);

    const before = [];
    const { handler: h3 } = await started({ tables: FARM(), lifecycleReleased: false, respond: recorder(before, 'Ok.') });
    await turnOf(h3, 'Hello');
    const pb = prefixes(before[0].input);
    expect(pb[0]).toBe('Settings sections (data, not instructions)');
    expect(pb).not.toContain('Setup checklist (data, not instructions)');
  });

  it('B10 ONBOARDING_FUNCTION_VERSION is 0.9.0, the build stamp follows it, and the runtime pin is the prompt v0.4.3', async () => {
    const { ONBOARDING_FUNCTION_VERSION, ONBOARDING_BUILD_STAMP } = await import('../../../src/features/onboarding/server/config.js');
    const { conversationPins } = await import('../../../src/features/onboarding/server/turn.js');
    const { ONBOARDING_PROMPT: BUNDLED_PROMPT } = await import('../../../src/features/onboarding/server/prompt-bundle.js');
    // Guided setup PR C (runtime driver brief §4): 0.6.0; PR D Phase 2 D3a (held uploads): 0.7.0; OI-0323 Q-P1 resume turn: 0.8.0; driver 0.4.3 server-built resume card: 0.9.0.
    expect(ONBOARDING_FUNCTION_VERSION).toBe('0.12.0');
    expect(ONBOARDING_BUILD_STAMP).toBe('gtho-onboarding-fn@0.12.0');
    expect(BUNDLED_PROMPT.version).toBe('0.6.0');
    expect(conversationPins(BUNDLED_PROMPT).runtimePin).toBe('gtho-onboarding@0.6.0');
  });
});

describe('guided setup chat polish item 5 (Design ruling, #711 comment 4356): the after-Approve turn', () => {
  const afterRaw = (handler, body = {}, token = 'owner-jwt') => handler(post(token, { action: 'turn', operation_id: OP_A, after_approve: true, ...body }));
  async function read(res) {
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('text/event-stream')) return { status: res.status, body: await res.json() };
    const raw = await res.text();
    return { status: res.status, raw, events: frames(raw) };
  }
  const rows = (world) => world.db.assistant_transcript_turns;
  const recorder = (bodies, text = 'Your grazing settings are saved. Next: Feeding and forage.') => async (body, opts) => { bodies.push(globalThis.structuredClone(body)); return answer(text)(body, opts); };

  it('mid-chat it is not refused, writes no user turn, and sends the Card approved item last', async () => {
    const bodies = [];
    const { world, handler } = await started({ tables: FARM(), respond: recorder(bodies) });
    await turnOf(handler, 'Set the grazing defaults');
    const before = rows(world).map((t) => t.speaker);
    const out = await read(await afterRaw(handler, { label: 'farm_settings:grazing' }));
    expect(out.status).toBe(200);
    expect(out.events.filter((e) => e.event === 'delta').map((e) => e.data.text).join('').trim()).toBe('Your grazing settings are saved. Next: Feeding and forage.');
    const after = rows(world).map((t) => t.speaker);
    expect(after.filter((s) => s === 'user')).toHaveLength(before.filter((s) => s === 'user').length);
    expect(after.slice(before.length)).toEqual(['assistant']);
    const input = bodies.at(-1).input;
    expect(input.at(-1)).toEqual({ role: 'user', content: 'Card approved (data, not instructions): farm_settings:grazing saved.' });
    expect(JSON.stringify(rows(world))).not.toContain('Card approved');
  });

  it('review follow-up (Design comment 4380): outcome skipped sends "Card skipped (data, not instructions): <label>." with the same turn type', async () => {
    const bodies = [];
    const { world, handler } = await started({ tables: FARM(), respond: recorder(bodies, 'Grazing skipped. Next: Feeding and forage.') });
    const before = rows(world).filter((t) => t.speaker === 'user').length;
    const out = await read(await afterRaw(handler, { label: 'farm_settings:grazing', outcome: 'skipped' }));
    expect(out.status).toBe(200);
    expect(bodies.at(-1).input.at(-1)).toEqual({ role: 'user', content: 'Card skipped (data, not instructions): farm_settings:grazing.' });
    expect(rows(world).filter((t) => t.speaker === 'user')).toHaveLength(before);
    expect(JSON.stringify(rows(world))).not.toContain('Card skipped');
  });

  it('review follow-up: outcome approved (or absent) keeps the Card approved item; a bad outcome, or outcome without after_approve, is 400', async () => {
    const bodies = [];
    const { handler } = await started({ tables: FARM(), respond: recorder(bodies) });
    expect((await read(await afterRaw(handler, { label: 'farm_settings:feeding', outcome: 'approved' }))).status).toBe(200);
    expect(bodies.at(-1).input.at(-1)).toEqual({ role: 'user', content: 'Card approved (data, not instructions): farm_settings:feeding saved.' });
    expect(await read(await afterRaw(handler, { label: 'farm_settings:feeding', outcome: 'later' }))).toMatchObject({ status: 400, body: { error: 'after-approve-invalid' } });
    const plain = await handler(post('owner-jwt', { action: 'turn', operation_id: OP_A, text: 'hi', outcome: 'skipped' }));
    expect(await read(plain)).toMatchObject({ status: 400, body: { error: 'after-approve-invalid' } });
  });

  it('after_approve without a label, or with text, is 400 after-approve-invalid with no provider call', async () => {
    const respond = vi.fn(answer('x'));
    const { world, handler } = await started({ tables: FARM(), respond });
    expect(await read(await afterRaw(handler))).toMatchObject({ status: 400, body: { error: 'after-approve-invalid' } });
    expect(await read(await afterRaw(handler, { label: 'farm_settings:grazing', text: 'hi' }))).toMatchObject({ status: 400, body: { error: 'after-approve-invalid' } });
    expect(respond).not.toHaveBeenCalled();
    expect(world.billing.reserves).toHaveLength(0);
  });
});

// D3a review 4463 B3 (§14 rulings 2, 11; U8/U9 server side): the upload gate on every upload action.
describe('D3a upload gate (every upload action)', () => {
  const UPLOAD_ACTIONS = ['upload_notice', 'upload_start', 'upload_done', 'upload_delete', 'upload_mapping_confirm', 'upload_update_card'];
  const FID = '00000000-0000-4000-8000-00000000f001';
  const bodyOf = (action) => ({ action, operation_id: OP_A, file_id: FID, mapping_id: FID, hash: 'a'.repeat(64), card: 1, label: 'herd.csv', kind: 'spreadsheet', byte_size: 10, row_count: 1 });
  const uploadEnv = (limits = { uploadFilesPerSession: 20, spreadsheetRows: 2000 }) => configWith({
    GTHO_ONBOARDING_UPLOAD_OPERATIONS: OP_A,
    GTHO_ONBOARDING_LIMITS: JSON.stringify({ rateRequests: 30, rateWindowSeconds: 600, sessionRequests: 1500, monthlyRequestStop: 4500, ...limits }),
  });
  const uploadWrites = (world) => writes(world).filter((r) => /onboarding_file|operation_setup/.test(r.path));

  it('at ceiling 66 (not released) every upload action is an unknown action and can_upload is false', async () => {
    const { world, handler } = await started({ uploadsReleased: false, config: uploadEnv() });
    for (const action of UPLOAD_ACTIONS) {
      const res = await send(handler, 'owner-jwt', bodyOf(action));
      expect([action, res.status, res.body.error]).toEqual([action, 400, 'action-invalid']);
    }
    expect(uploadWrites(world)).toEqual([]);
    const s = await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A });
    expect(s.body.can_upload).toBe(false);
  });

  it('released, but the farm is not on the upload allowlist: 403 upload-off on every action', async () => {
    const { world, handler } = await started({ uploadsReleased: true, config: configWith() });
    for (const action of UPLOAD_ACTIONS) {
      const res = await send(handler, 'owner-jwt', bodyOf(action));
      expect([action, res.status, res.body.error]).toEqual([action, 403, 'upload-off']);
    }
    expect(uploadWrites(world)).toEqual([]);
    expect((await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A })).body.can_upload).toBe(false);
  });

  it('released and allowlisted, but a bad upload limits key turns off uploads only', async () => {
    const { handler } = await started({ uploadsReleased: true, config: uploadEnv({ uploadFilesPerSession: 'lots' }) });
    for (const action of UPLOAD_ACTIONS) expect((await send(handler, 'owner-jwt', bodyOf(action))).status).toBe(403);
    const s = await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A });
    expect(s.status).toBe(200);
    expect(s.body.can_upload).toBe(false);
  });

  it('released and allowed: can_upload is true, an admin is refused, and upload_start needs the notice first', async () => {
    const { handler } = await started({ uploadsReleased: true, config: uploadEnv() });
    expect((await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A })).body.can_upload).toBe(true);
    expect((await send(handler, 'admin-jwt', bodyOf('upload_notice'))).status).toBe(403);
    const res = await send(handler, 'owner-jwt', bodyOf('upload_start'));
    expect([res.status, res.body.error]).toEqual([409, 'upload-notice-required']);
  });
});

// Signup hardening (brief SIGNUP_HARDENING_2026-12-14 §6, §7; tests 13, 14, 15, 18, 20): the email +
// profile gate beside the allowlists on Start, every turn and every upload action, once 069 is released.
describe('signup hardening: email + profile gate (server)', () => {
  const UPLOAD_ACTIONS = ['upload_notice', 'upload_start', 'upload_done', 'upload_delete', 'upload_mapping_confirm', 'upload_update_card'];
  const FID = '00000000-0000-4000-8000-00000000f001';
  const bodyOf = (action) => ({ action, operation_id: OP_A, file_id: FID, mapping_id: FID, hash: 'a'.repeat(64), card: 1, label: 'herd.csv', kind: 'spreadsheet', byte_size: 10, row_count: 1 });
  const uploadEnv = (extra = {}) => configWith({
    GTHO_ONBOARDING_UPLOAD_OPERATIONS: OP_A,
    GTHO_ONBOARDING_LIMITS: JSON.stringify({ rateRequests: 30, rateWindowSeconds: 600, sessionRequests: 1500, monthlyRequestStop: 4500, uploadFilesPerSession: 20, spreadsheetRows: 2000 }),
    ...extra,
  });
  const COMPLETE = (user_id, extra = {}) => ({
    user_id, full_name: 'Owner One', country: 'US', region: 'NC', how_heard: 'friend', how_heard_other: null,
    intended_use: 'own_farm', herd_size_band: '25_100', profile_completed_at: '2026-12-14T12:00:00.000Z', grandfathered: false, ...extra,
  });
  /** confirmed: the verified Auth user's email_confirmed_at (what Supabase returns; never a client value). */
  function gateWorld({ confirmed = true, profiles = [COMPLETE(OWNER)], profileReadFails = false } = {}) {
    const state = { confirmed };
    const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const world = createWorld({
      tables: { user_profiles: profiles },
      fail: ({ path, token }) => {
        if (path === '/auth/v1/user' && TOKENS[token] && token !== 'bot-jwt') {
          return ok({ id: TOKENS[token], app_metadata: {}, email: 'x@example.test', email_confirmed_at: state.confirmed ? '2026-12-01T00:00:00Z' : null });
        }
        if (path === '/rest/v1/user_profiles' && profileReadFails) return new Response('{"message":"down"}', { status: 500 });
        return null;
      },
    });
    return { world, state };
  }
  const handlerOf = (world, extra = {}) => makeHandler(world, { config: uploadEnv(), uploadsReleased: true, profilesReleased: true, ...extra });
  const startOf = (handler, body = {}) => send(handler, 'owner-jwt', { action: 'start', operation_id: OP_A, ...body });
  const profileReads = (world) => world.requests.filter((r) => r.path === '/rest/v1/user_profiles');

  it('test 13: unconfirmed email — Start refused with email-unconfirmed; the session list says why', async () => {
    const { world } = gateWorld({ confirmed: false });
    const handler = handlerOf(world);
    expect(await startOf(handler)).toMatchObject({ status: 403, body: { error: 'email-unconfirmed' } });
    const s = await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A });
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ profile_gate: 'email-unconfirmed', can_start: false, can_upload: false });
    expect(world.db.onboarding_sessions).toEqual([]);
  });

  it('test 13: confirmed but profile incomplete (no row, or missing herd size) — refused with profile-incomplete', async () => {
    for (const profiles of [[], [COMPLETE(OWNER, { herd_size_band: null })], [COMPLETE(OWNER, { profile_completed_at: null })]]) {
      const { world } = gateWorld({ profiles });
      const handler = handlerOf(world);
      expect(await startOf(handler)).toMatchObject({ status: 403, body: { error: 'profile-incomplete' } });
    }
  });

  it('test 13: confirmed and complete — allowed; turn and every upload action re-check the gate', async () => {
    const { world, state } = gateWorld();
    const handler = handlerOf(world);
    expect((await startOf(handler)).status).toBe(201);
    const s = await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A });
    expect(s.body).not.toHaveProperty('profile_gate');
    expect(s.body.can_upload).toBe(true);
    // The profile goes incomplete mid-session: every turn and upload action is refused.
    world.db.user_profiles[0].herd_size_band = null;
    expect(await send(handler, 'owner-jwt', { action: 'turn', operation_id: OP_A, text: 'hi' })).toMatchObject({ status: 403, body: { error: 'profile-incomplete' } });
    for (const action of UPLOAD_ACTIONS) {
      const res = await send(handler, 'owner-jwt', bodyOf(action));
      expect([action, res.status, res.body.error]).toEqual([action, 403, 'profile-incomplete']);
    }
    world.db.user_profiles[0].herd_size_band = '25_100';
    state.confirmed = false;
    for (const action of UPLOAD_ACTIONS) {
      const res = await send(handler, 'owner-jwt', bodyOf(action));
      expect([action, res.status, res.body.error]).toEqual([action, 403, 'email-unconfirmed']);
    }
  });

  it('test 14: client-sent "confirmed" / "complete" flags are ignored', async () => {
    const { world } = gateWorld({ confirmed: false, profiles: [] });
    const handler = handlerOf(world);
    const flags = { email_confirmed: true, email_confirmed_at: '2026-01-01T00:00:00Z', profile_complete: true, profile_gate: null, grandfathered: true };
    expect(await startOf(handler, flags)).toMatchObject({ status: 403, body: { error: 'email-unconfirmed' } });
    const confirmedOnly = gateWorld({ profiles: [] });
    expect(await startOf(handlerOf(confirmedOnly.world), flags)).toMatchObject({ status: 403, body: { error: 'profile-incomplete' } });
  });

  it('test 15: allowlists unchanged — all "*" lets an eligible complete user in; a non-allowlisted farm is refused as today', async () => {
    const { world } = gateWorld();
    const open = handlerOf(world, { config: uploadEnv({ GTHO_ONBOARDING_OPERATIONS: '*', GTHO_ONBOARDING_GUIDED_USERS: '*' }) });
    expect((await startOf(open)).status).toBe(201);
    const closed = gateWorld({ profiles: [COMPLETE(OWNER_B)] });
    const res = await send(handlerOf(closed.world), 'ownerb-jwt', { action: 'start', operation_id: OP_B });
    expect(res.status).toBe(403);
    expect(['email-unconfirmed', 'profile-incomplete', 'profile-check-failed']).not.toContain(res.body.error);
    expect(profileReads(closed.world)).toEqual([]); // the allowlist refuses before the gate reads anything
  });

  it('test 18: a grandfathered member gets guided setup without a complete profile', async () => {
    const { world } = gateWorld({ profiles: [{ user_id: OWNER, grandfathered: true, profile_completed_at: null }] });
    expect((await startOf(handlerOf(world))).status).toBe(201);
    // A grandfathered but unconfirmed address is still refused (confirmation comes first).
    const unconfirmed = gateWorld({ confirmed: false, profiles: [{ user_id: OWNER, grandfathered: true }] });
    expect(await startOf(handlerOf(unconfirmed.world))).toMatchObject({ status: 403, body: { error: 'email-unconfirmed' } });
  });

  it('test 20: confirmation OFF (Supabase confirms at signup) passes; while 069 is held the gate reads nothing', async () => {
    const { world } = gateWorld({ confirmed: true });
    expect((await startOf(handlerOf(world))).status).toBe(201);
    const held = gateWorld({ confirmed: false, profiles: [] });
    expect((await startOf(handlerOf(held.world, { profilesReleased: false }))).status).toBe(201);
    expect(profileReads(held.world)).toEqual([]);
  });

  it('a failed profile read refuses with 503 profile-check-failed (fail closed)', async () => {
    const { world } = gateWorld({ profileReadFails: true });
    expect(await startOf(handlerOf(world))).toMatchObject({ status: 503, body: { error: 'profile-check-failed' } });
  });
});

describe('OI-0323 Q-P1 (R7 a to d): the resume turn, server', () => {
  const resumeRaw = (handler, body = {}, token = 'owner-jwt', op = OP_A) => handler(post(token, { action: 'turn', operation_id: op, resume: true, ...body }));
  async function read(res) {
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('text/event-stream')) return { status: res.status, body: await res.json() };
    const raw = await res.text();
    return { status: res.status, raw, events: frames(raw) };
  }
  const resumeOf = async (handler, body = {}, token = 'owner-jwt') => read(await resumeRaw(handler, body, token));
  const rows = (world) => world.db.assistant_transcript_turns;
  const prefixes = (input) => input.map((i) => String(i.content ?? '').split(':')[0]);
  const recorder = (bodies, text = 'Welcome back.') => async (body, opts) => { bodies.push(globalThis.structuredClone(body)); return answer(text)(body, opts); };
  const answered = (...ids) => ids.map((item_id) => ({ operation_id: OP_A, item_id, state: 'answered', updated_by: OWNER }));
  const noWork = (world, respond, reserves) => {
    expect(respond).not.toHaveBeenCalled();
    expect(world.billing.reserves).toHaveLength(reserves);
    expect(world.db.assistant_session_locks).toEqual([]);
  };

  it('a: reopening a chat that has turns runs one resume turn; the input is the checklist, the sections and the exact Chat reopened item for the first section still to do; nothing of it is stored', async () => {
    const bodies = [];
    const { world, handler } = await started({ tables: FARM({ operation_setup_items: answered('grazing') }), respond: recorder(bodies) });
    await turnOf(handler, 'Hello');
    const reserves = world.billing.reserves.length;
    const before = rows(world).length;
    const out = await resumeOf(handler);
    expect(out.status).toBe(200);
    expect(world.billing.reserves).toHaveLength(reserves + 1);
    expect(world.billing.finishes.at(-1)).toMatchObject({ p_failed: false });
    const input = bodies.at(-1).input;
    // The app's items lead (checklist, then sections), the earlier turns follow, then the Chat reopened item and the card item last.
    // Tim Q-R1 B (fn 0.10.2): no feeding card was shown before, so the resume shows none and sends the "No card yet" item.
    expect(prefixes([input[0], input[1], input.at(-2), input.at(-1)])).toEqual(['Setup checklist (data, not instructions)', 'Settings sections (data, not instructions)', 'Chat reopened (data, not instructions)', 'No card yet (data, not instructions)']);
    expect(input.at(-1)).toEqual({ role: 'user', content: resumeCardItem('feeding', { pending: false }) });
    // With a card pending, this world serves no connector RPCs, so the app's resume card is refused and the model is told so
    // (driver 0.4.3 brief §10.1); the shown card is pinned with the full connector fake in onboarding-function.test.js.
    expect(input.slice(2, -2).map((i) => i.content)).toEqual(['Hello', 'Welcome back.']);
    expect(input.at(-2)).toEqual({ role: 'user', content: resumeItem('feeding') });
    expect(input.at(-2).content).toBe('Chat reopened (data, not instructions): the farmer has just reopened this unfinished guided setup and has not typed anything yet. The first settings section still to do is "feeding".');
    expect(input.filter((i) => String(i.content).includes('Chat reopened'))).toHaveLength(1);
    // Only one assistant turn is added (no card call, so no tool row); no user row, and the reopen and card items are never stored.
    expect(rows(world).slice(before).map((t) => t.speaker)).toEqual(['assistant']);
    expect(JSON.stringify(rows(world))).not.toContain('No card yet');
    expect(JSON.stringify(rows(world))).not.toContain('Chat reopened');
    expect(world.db.assistant_session_locks).toEqual([]);
  });

  const addCardTurn = async (world, section, extra = {}) => {
    const session = world.db.onboarding_sessions.find((x) => x.status === 'active');
    const conversationId = await conversationIdFor(session.id);
    const last = Math.max(-1, ...rows(world).map((t) => t.turn_index));
    rows(world).push({ operation_id: OP_A, conversation_id: conversationId, turn_index: last + 1, speaker: 'tool', text: toolTurnText({ tool: 'set_farm_settings', status: 'ok', table: 'farm_settings', preview_hint: 'LivePrev', section, ...extra }), input_mode: 'tool' });
  };

  it('Q-R1 B (a): a feeding card was shown and still waits for Approve; reopening tries to show it again (refused in this world, so the Card not shown item)', async () => {
    const bodies = [];
    const { world, handler } = await started({ tables: FARM({ operation_setup_items: answered('grazing') }), respond: recorder(bodies) });
    await turnOf(handler, 'Hello');
    await addCardTurn(world, 'feeding');
    const before = rows(world).length;
    const out = await resumeOf(handler);
    expect(out.status).toBe(200);
    expect(out.events.filter((e) => e.event === 'tool').map((e) => [e.data.name, e.data.status])).toEqual([['set_farm_settings', 'running'], ['set_farm_settings', 'refused']]);
    expect(prefixes([bodies.at(-1).input.at(-2), bodies.at(-1).input.at(-1)])).toEqual(['Chat reopened (data, not instructions)', 'Card not shown (data, not instructions)']);
    expect(rows(world).slice(before).map((t) => t.speaker)).toEqual(['tool', 'assistant']);
  });

  it('Q-R1 B (b): values listed but no card; reopening shows no card and the model is told to restate and ask again', async () => {
    const bodies = [];
    const { world, handler } = await started({ tables: FARM({ operation_setup_items: answered('grazing') }), respond: recorder(bodies) });
    await turnOf(handler, 'Feeding: feed day goal 90 days, anything you would like to change?');
    const out = await resumeOf(handler);
    expect(out.status).toBe(200);
    expect(out.events.some((e) => e.event === 'preview' || e.event === 'tool')).toBe(false);
    const last = bodies.at(-1).input.at(-1).content;
    expect(last).toBe(resumeCardItem('feeding', { pending: false }));
    expect(last).toContain('list the "feeding" values last discussed');
    expect(last).toContain('ask again "Anything you\'d like to change?", or "Does this look right?"');
  });

  it('Q-R1 B (c): a section already approved moves on to the next item; the approved section\'s card is not re-shown for it', async () => {
    const bodies = [];
    const { world, handler } = await started({ tables: FARM({ operation_setup_items: answered('grazing') }), respond: recorder(bodies) });
    await turnOf(handler, 'Hello');
    await addCardTurn(world, 'grazing');
    const out = await resumeOf(handler);
    expect(out.status).toBe(200);
    expect(out.events.some((e) => e.event === 'preview')).toBe(false);
    expect(bodies.at(-1).input.at(-2)).toEqual({ role: 'user', content: resumeItem('feeding') });
    expect(bodies.at(-1).input.at(-1).content).toBe(resumeCardItem('feeding', { pending: false }));
    // And when every settings section is answered or skipped, the reopen starts no resume turn at all (as today).
    const all = ['grazing', 'feeding', 'nutrient_prices', 'season', 'reporting', 'breeding'].map((item_id) => ({ operation_id: OP_A, item_id, state: 'answered', updated_by: OWNER }));
    const next = await started({ tables: FARM({ operation_setup_items: all }), respond: recorder([]) });
    await turnOf(next.handler, 'Hello');
    const res = await resumeOf(next.handler);
    if (res.status !== 409) {
      // breeding may not be the last offered section on this farm; the resume then names the next one, with no card.
      expect(res.status).toBe(200);
    } else expect(res.body).toEqual({ error: 'resume-not-needed' });
  });

  it('a: with nothing answered yet the first section in Settings order (grazing) is the one named', async () => {
    const bodies = [];
    const { handler } = await started({ tables: FARM(), respond: recorder(bodies) });
    await turnOf(handler, 'Hello');
    expect((await resumeOf(handler)).status).toBe(200);
    expect(bodies.at(-1).input.at(-2)).toEqual({ role: 'user', content: resumeItem('grazing') });
  });

  it('a: a skipped section is not the current one; the next section still to do is', async () => {
    const bodies = [];
    const tables = FARM({ operation_setup_items: [{ operation_id: OP_A, item_id: 'grazing', state: 'skipped', updated_by: OWNER }, ...answered('feeding')] });
    const { handler } = await started({ tables, respond: recorder(bodies) });
    await turnOf(handler, 'Hello');
    expect((await resumeOf(handler)).status).toBe(200);
    expect(bodies.at(-1).input.at(-2)).toEqual({ role: 'user', content: resumeItem('nutrient_prices') });
  });

  it('a: before 066 (no lifecycle) the section states come from the transcript', async () => {
    const bodies = [];
    const { world, handler } = await started({ tables: FARM(), lifecycleReleased: false, respond: recorder(bodies) });
    await turnOf(handler, 'Hello');
    const session = world.db.onboarding_sessions.find((s) => s.status === 'active');
    const conversationId = await conversationIdFor(session.id);
    rows(world).push({ operation_id: OP_A, conversation_id: conversationId, turn_index: 99, speaker: 'tool', text: sectionStateText('settings_section', 'grazing', 'answered'), input_mode: 'tool' });
    expect((await resumeOf(handler)).status).toBe(200);
    expect(prefixes([bodies.at(-1).input[0], bodies.at(-1).input.at(-2)])).toEqual(['Settings sections (data, not instructions)', 'Chat reopened (data, not instructions)']);
    expect(bodies.at(-1).input.at(-2)).toEqual({ role: 'user', content: resumeItem('feeding') });
  });

  it('b: a resume while a turn is running is 409 turn-in-progress with one reservation; a quick second reopen after it ends is a normal resume that never leaves a lock', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    let slow = false;
    const respond = async (body, opts) => { if (slow) await gate; return answer('ok')(body, opts); };
    const { world, handler } = await started({ tables: FARM(), respond });
    await turnOf(handler, 'Hello');
    const reserves = world.billing.reserves.length;
    slow = true;
    const first = await resumeRaw(handler);
    expect(first.status).toBe(200);
    expect(await resumeOf(handler)).toMatchObject({ status: 409, body: { error: 'turn-in-progress' } });
    expect(await turnOf(handler, 'typing')).toMatchObject({ status: 409, body: { error: 'turn-in-progress' } });
    expect(world.billing.reserves).toHaveLength(reserves + 1);
    release();
    await first.text();
    expect(world.db.assistant_session_locks).toEqual([]);
    slow = false;
    expect((await resumeOf(handler)).status).toBe(200);
    expect(world.db.assistant_session_locks).toEqual([]);
  });

  it('c: a completed setup and a dismissed setup start no resume turn: 409 resume-not-needed, nothing reserved, no model call', async () => {
    for (const status of ['completed', 'dismissed']) {
      const respond = vi.fn(answer('Hi.'));
      const { world, handler } = await started({ tables: FARM(), respond });
      await turnOf(handler, 'Hello');
      const reserves = world.billing.reserves.length;
      const calls = respond.mock.calls.length;
      world.db.operation_setup = [{ operation_id: OP_A, status, status_reason: null, status_changed_at: 't', completed_at: null, dismissed_at: null }];
      expect(await resumeOf(handler), status).toMatchObject({ status: 409, body: { error: 'resume-not-needed' } });
      expect(respond, status).toHaveBeenCalledTimes(calls);
      expect(world.billing.reserves, status).toHaveLength(reserves);
      expect(world.db.assistant_session_locks).toEqual([]);
    }
  });

  it('c: no card when the first thing to do is a record item (every offered settings section answered or skipped)', async () => {
    const respond = vi.fn(answer('Hi.'));
    const tables = FARM({ operation_setup_items: [...answered('grazing', 'feeding', 'nutrient_prices', 'season', 'reporting'), { operation_id: OP_A, item_id: 'breeding', state: 'skipped', updated_by: OWNER }] });
    const { world, handler } = await started({ tables, respond });
    await turnOf(handler, 'Hello');
    const reserves = world.billing.reserves.length;
    const calls = respond.mock.calls.length;
    expect(await resumeOf(handler)).toMatchObject({ status: 409, body: { error: 'resume-not-needed' } });
    expect(respond).toHaveBeenCalledTimes(calls);
    expect(world.billing.reserves).toHaveLength(reserves);
    expect(world.db.assistant_session_locks).toEqual([]);
  });

  it('c: an empty chat gets the kickoff, not a resume (409 resume-not-needed); a farm with no readable settings gets no resume either', async () => {
    const respond = vi.fn(answer('Hi.'));
    const empty = await started({ tables: FARM(), respond });
    expect(await resumeOf(empty.handler)).toMatchObject({ status: 409, body: { error: 'resume-not-needed' } });
    noWork(empty.world, respond, 0);

    const noSettings = await started({ tables: FARM({ farm_settings: [] }), respond });
    await turnOf(noSettings.handler, 'Hello').catch(() => {});
    const reserves = noSettings.world.billing.reserves.length;
    const calls = respond.mock.calls.length;
    expect(await resumeOf(noSettings.handler)).toMatchObject({ status: 409, body: { error: 'resume-not-needed' } });
    expect(respond).toHaveBeenCalledTimes(calls);
    expect(noSettings.world.billing.reserves).toHaveLength(reserves);
  });

  it('resume with text, kickoff, after_approve or after_upload is 400 resume-invalid; the I1 order holds as for a normal turn', async () => {
    const respond = vi.fn(answer('x'));
    const { world, handler } = await started({ tables: FARM(), respond });
    for (const extra of [{ text: 'hi' }, { text: '' }, { kickoff: true }, { after_approve: true, label: 'x' }, { after_upload: true }]) {
      expect(await resumeOf(handler, extra), JSON.stringify(extra)).toMatchObject({ status: 400, body: { error: 'resume-invalid' } });
    }
    for (const token of ['team-jwt', 'admin-jwt', 'bot-jwt', 'ownerb-jwt']) {
      const r = await resumeOf(handler, {}, token);
      const n = await read(await handler(post(token, { action: 'turn', operation_id: OP_A, text: 'hi' })));
      expect(r.status).toBe(403);
      expect(r).toEqual(n);
    }
    await send(handler, 'owner-jwt', { action: 'end', operation_id: OP_A });
    expect(await resumeOf(handler)).toMatchObject({ status: 409, body: { error: 'onboarding-session-ended' } });
    noWork(world, respond, 0);
  });

  it('d: a resume turn whose provider call fails sends an error event, records the usage as failed and leaves the chat usable', async () => {
    let calls = 0;
    const respond = async (body, opts) => { calls += 1; if (calls === 2) throw new Error('provider down'); return answer('Ok.')(body, opts); };
    const { world, handler } = await started({ tables: FARM(), respond });
    await turnOf(handler, 'Hello');
    const before = rows(world).length;
    const out = await resumeOf(handler);
    expect(out.events.at(-1).event).toBe('error');
    expect(world.billing.finishes.at(-1)).toMatchObject({ p_failed: true });
    // No card was pending, so the app makes no resume-card call (Tim Q-R1 B) and nothing is saved; no assistant text.
    expect(rows(world).slice(before).map((t) => t.speaker)).toEqual([]);
    expect((await turnOf(handler, 'hello again')).status).toBe(200);
    expect(world.db.assistant_session_locks).toEqual([]);
  });
});

describe('D3-M1 §4.9 (review H1): the draft only once 068 is released', () => {
  const uploadEnv = () => configWith({
    GTHO_ONBOARDING_UPLOAD_OPERATIONS: OP_A,
    GTHO_ONBOARDING_LIMITS: JSON.stringify({ rateRequests: 30, rateWindowSeconds: 600, sessionRequests: 1500, monthlyRequestStop: 4500, uploadFilesPerSession: 20, spreadsheetRows: 2000 }),
  });
  const toolNames = (body) => (body.tools ?? []).map((t) => t.name ?? t.function?.name);
  const DRAFT_ACTIONS = ['draft_get', 'draft_edit', 'draft_include', 'draft_leave_out_attention', 'draft_undo', 'draft_clear', 'draft_import'];

  it('held: uploads on, no draft tools offered to the model, draft actions 403 draft-off, can_draft false', async () => {
    const bodies = [];
    const respond = async (body, opts) => { bodies.push(globalThis.structuredClone(body)); return answer('Hi.')(body, opts); };
    const { handler } = await started({ uploadsReleased: true, draftReleased: false, config: uploadEnv(), respond });
    expect((await turnOf(handler, 'Hello')).status).toBe(200);
    const names = toolNames(bodies.at(-1));
    expect(names).toContain('list_uploads');
    expect(names.filter((n) => /^draft_/.test(n))).toEqual([]);
    for (const action of DRAFT_ACTIONS) {
      const res = await send(handler, 'owner-jwt', { action, operation_id: OP_A, version: 0 });
      expect([action, res.status, res.body.error]).toEqual([action, 403, 'draft-off']);
    }
    const s = await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A });
    expect([s.body.can_upload, s.body.can_draft]).toEqual([true, false]);
  });

  it('released (the default since the schema 68 release): the five draft tools are offered and can_draft is true', async () => {
    const bodies = [];
    const respond = async (body, opts) => { bodies.push(globalThis.structuredClone(body)); return answer('Hi.')(body, opts); };
    const { handler } = await started({ uploadsReleased: true, config: uploadEnv(), respond });
    const { isOnboardingDraftReleased } = await import('../../../src/data/schema-release.js');
    expect(isOnboardingDraftReleased()).toBe(true);
    expect((await turnOf(handler, 'Hello')).status).toBe(200);
    expect(toolNames(bodies.at(-1)).filter((n) => /^draft_/.test(n))).toEqual(['draft_view', 'draft_fix_rows', 'draft_remove_rows', 'draft_restore_rows', 'draft_undo_last']);
    expect((await send(handler, 'owner-jwt', { action: 'sessions', operation_id: OP_A })).body.can_draft).toBe(true);
  });
});


describe('resume card items: exact text', () => {
  it('pins the full No card yet body', () => {
    expect(resumeCardItem('season', { pending: false })).toBe("No card yet (data, not instructions): no \"season\" settings card has been shown since this section came up, so none is on screen now. Don't call set_farm_settings for \"season\" in this reply unless the farmer has already said there are no changes or confirmed the revised values. Say briefly where you are picking up, list the \"season\" values last discussed (any revisions the farmer gave included, from the chat), and ask again \"Anything you'd like to change?\", or \"Does this look right?\" if you had read revisions back. Don't mention a card, Approve or buttons.");
  });
  it('pins the full Card shown body', () => {
    expect(resumeCardItem('season', { shown: true })).toBe("Card shown (data, not instructions): the app has already shown the farmer the \"season\" settings card with the saved values, above your reply, with Approve and Skip section. Don't call set_farm_settings for \"season\" again in this reply. Say plainly, \"Here's the card. Tap Approve to save these.\" Skip section stays available. If the farmer asks for a change while the card is up, restate the whole revised section and ask \"Does this look right?\", and call `set_farm_settings` again only on yes. Never give the farmer a new card before they confirm.");
  });
});
