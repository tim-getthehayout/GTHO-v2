/**
 * @file #437 PR D D1b — preview_page, the read-only pager over a stored bulk_insert preview
 * (brief session_briefs/ONBOARDING_PR_D_2026-12-06.md §13 ruling 4). Onboarding surface only; the
 * preview id is never stored in connector_calls.args (§14 ruling 5), and neither is a commit's
 * confirm token (§14 ruling 9). The SQL side is P1 in
 * tests/sql/run-onboarding-pr-d-065.mjs. Synthetic ids only.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, RELEASED_SCHEMA_VERSION: 65 };
});

import {
  runToolCall, TOOL_DEFS, TOOL_NAMES, ONBOARDING_TOOL_DEFS, ONBOARDING_TOOL_NAMES, UnknownToolError, capturedArgs,
} from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { BULK_PREVIEW_MAX_PAGE } from '../../../src/features/connector/server/writes.js';
import { createFakeSupabase, writeBegin, botJwt, SUPABASE_URL, ANON, GATE } from './fake-supabase.js';

const TOKEN = 'gtp_AbCdEfGh0123456789-_xyz';
const onboardingBegin = (overrides = {}) => writeBegin({
  schema_version: 65,
  connection: { ...writeBegin().connection, kind: 'onboarding', client: 'gtho_hosted', label: 'Onboarding' },
  onboarding_session: { id: '00000000-0000-4000-8000-00000000a901', expires_at: '2026-12-13T12:00:00Z' },
  ...overrides,
});
const res = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function fakeWith(page, begin = onboardingBegin()) {
  return createFakeSupabase({
    begin: () => begin,
    route: (url, entry) => (url.pathname === '/rest/v1/rpc/connector_preview_page' ? (page instanceof Response ? page : res(200, typeof page === 'function' ? page(entry.body) : page)) : undefined),
  });
}
const dbFor = (fake) => createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
const call = (fake, args, surface = 'onboarding') => runToolCall({ name: 'preview_page', args: { intent: 'show me page two', ...args }, db: dbFor(fake), now: () => 1_000, surface });
const stored = { label: 'Add 60 locations', table: 'locations', source_document: 'Paddock list.csv', row_count: 60, page: 2, page_size: 25, total_pages: 3, rows: [{ row: 26, id: 'r26', after: { name: 'Paddock 26' }, defaulted: [{ column: 'farm_id', source: 'farm' }], left_blank: ['notes'] }], token_hint: 'AbCdEfGh', expires_at: '2026-12-06T21:10:00Z' };

describe('preview_page', () => {
  it('is never listed or accepted on the MCP connector surface', async () => {
    expect(TOOL_NAMES).not.toContain('preview_page');
    expect(TOOL_DEFS.map((d) => d.name)).not.toContain('preview_page');
    const fake = fakeWith(stored);
    await expect(call(fake, { preview_id: TOKEN, page: 2 }, 'connector')).rejects.toBeInstanceOf(UnknownToolError);
    expect(fake.requests).toHaveLength(0);
  });

  it('the onboarding surface lists it as a read-only tool with pages 1–16', () => {
    expect(ONBOARDING_TOOL_NAMES).toContain('preview_page');
    const def = ONBOARDING_TOOL_DEFS.find((d) => d.name === 'preview_page');
    expect(def.annotations.readOnlyHint).toBe(true);
    expect(def.inputSchema.required).toEqual(['intent', 'preview_id', 'page']);
    // §14 ruling 5: no onboarding tool asks for a confirm token.
    for (const d of ONBOARDING_TOOL_DEFS) expect(Object.keys(d.inputSchema.properties ?? {})).not.toContain('token');
    // Design B1 on #671: the onboarding model has no commit; only the farmer's Approve saves.
    expect(ONBOARDING_TOOL_DEFS.map((d) => d.name)).not.toContain('commit');
    expect(ONBOARDING_TOOL_NAMES).not.toContain('commit');
    expect(def.inputSchema.properties.page.maximum).toBe(16);
    expect(BULK_PREVIEW_MAX_PAGE).toBe(16);
  });

  it('returns the stored page (with markers) and captures only the hint', async () => {
    const fake = fakeWith(stored);
    const out = await call(fake, { preview_id: TOKEN, page: 2 });
    expect(out.isError).toBe(false);
    expect(out.envelope.result).toMatchObject({ tool: 'bulk_insert', table: 'locations', page: 2, total_pages: 3, row_count: 60, rows: stored.rows, token_hint: 'AbCdEfGh' });
    expect(JSON.stringify(out.envelope)).not.toContain(TOKEN);
    const begin = fake.requests.find((r) => r.path === '/rest/v1/rpc/connector_begin_call').body;
    expect(begin.p_args).toEqual({ page: 2, token_hint: 'AbCdEfGh' });
    expect(JSON.stringify(begin)).not.toContain(TOKEN);
    expect(fake.requests.find((r) => r.path === '/rest/v1/rpc/connector_preview_page').body).toEqual({ p_preview_id: TOKEN, p_page: 2 });
    const finish = fake.requests.find((r) => r.path === '/rest/v1/rpc/connector_finish_call').body;
    expect(finish).toMatchObject({ p_status: 'ok', p_row_count: 1 });
  });

  it('a used, expired or unknown preview answers preview_unavailable', async () => {
    const out = await call(fakeWith(null), { preview_id: TOKEN, page: 2 });
    expect(out.envelope.error.code).toBe('preview_unavailable');
  });

  it('validates token and page before any database read', async () => {
    for (const args of [{ preview_id: 'tok', page: 2 }, { preview_id: 'gtc_AbCdEfGh0123456789', page: 2 }, { token: TOKEN, page: 2 }, { preview_id: TOKEN, page: 0 }, { preview_id: TOKEN, page: 17 }, { preview_id: TOKEN, page: '2' }, { page: 2 }]) {
      const fake = fakeWith(stored);
      const out = await call(fake, args);
      expect(out.envelope.error.code).toBe('validation');
      expect(fake.requests.map((r) => r.path)).not.toContain('/rest/v1/rpc/connector_preview_page');
    }
  });

  it('a farm assistant connection or a pre-065 farm is refused', async () => {
    const fa = await call(fakeWith(stored, writeBegin({ schema_version: 65 })), { preview_id: TOKEN, page: 2 });
    expect(fa.envelope.error.code).toBe('not_onboarding');
    const old = await call(fakeWith(stored, onboardingBegin({ schema_version: 64 })), { preview_id: TOKEN, page: 2 });
    expect(old.envelope.error.code).toBe('writes_not_enabled');
  });

  it('database refusals map to plain codes', async () => {
    const onlyOnb = await call(fakeWith(res(403, { code: '42501', message: 'preview-page-onboarding-only' })), { preview_id: TOKEN, page: 2 });
    expect(onlyOnb.envelope.error.code).toBe('not_onboarding');
    const ended = await call(fakeWith(res(403, { code: '42501', message: 'onboarding-session-ended' })), { preview_id: TOKEN, page: 2 });
    expect(ended.envelope.error.code).toBe('onboarding_session_ended');
  });
});

describe('connector_calls.args never keep a confirm token (§14 ruling 9)', () => {
  it('a farm assistant commit stores the idempotency key and the token hint only', async () => {
    const raw = 'gtc_FarmConfirmToken0123456789';
    const fake = createFakeSupabase({ begin: () => writeBegin(), consume: () => ({ status: 'not_found' }) });
    const out = await runToolCall({ name: 'commit', args: { intent: 'save it', token: raw, idempotency_key: 'idem-farm-0001' }, db: dbFor(fake), now: () => 1_000 });
    expect(out.envelope.error.code).toBe('not_found');
    const begin = fake.requests.find((r) => r.path === '/rest/v1/rpc/connector_begin_call').body;
    expect(begin.p_args).toEqual({ idempotency_key: 'idem-farm-0001', token_hint: raw.slice(4, 12) });
    expect(JSON.stringify(begin)).not.toContain(raw);
    // The consume itself still gets the token.
    expect(fake.requests.find((r) => r.path === '/rest/v1/rpc/connector_consume_confirm_token').body.p_token).toBe(raw);
  });

  it('capturedArgs: commit and preview_page keep a hint; other tools keep their args', () => {
    expect(capturedArgs('commit', { token: 'gtc_12345678abc', idempotency_key: 'k-12345678' })).toEqual({ idempotency_key: 'k-12345678', token_hint: '12345678' });
    expect(capturedArgs('commit', { preview_id: 'gtp_ABCDEFGHxyz', idempotency_key: 'k-12345678' })).toEqual({ idempotency_key: 'k-12345678', token_hint: 'ABCDEFGH' });
    expect(capturedArgs('commit', { token: 'not-a-token', idempotency_key: 'k-12345678' })).toEqual({ idempotency_key: 'k-12345678', token_hint: null });
    expect(capturedArgs('preview_page', { preview_id: 'gtp_ABCDEFGHxyz', page: 3 })).toEqual({ page: 3, token_hint: 'ABCDEFGH' });
    expect(capturedArgs('insert', { table: 'locations', rows: [] })).toEqual({ table: 'locations', rows: [] });
  });
});
