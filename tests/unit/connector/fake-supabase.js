/**
 * Test double for the PostgREST + Auth endpoints the connector functions call. Synthetic ids only.
 * Records every request (url, method, headers, body) so tests can assert headers and ordering.
 */
export const OP_A = '00000000-0000-4000-8000-00000000a001';
export const OP_B = '00000000-0000-4000-8000-00000000b001';
export const FARM_A = '00000000-0000-4000-8000-00000000a101';
export const CONN_A = '00000000-0000-4000-8000-00000000a201';
export const CALL_A = '00000000-0000-4000-8000-00000000a301';
export const SUPABASE_URL = 'https://local-stack.test';
export const ANON = 'anon-test-key';
export const GATE = 'gate-test-key';
export const SERVICE = 'service-test-key';
export const TOKEN_A = '00000000-0000-4000-8000-00000000a601';
export const BOT_USER_A = '00000000-0000-4000-8000-00000000a501';
export const LOC_A = '00000000-0000-4000-8000-00000000a701';
export const FARM_B = '00000000-0000-4000-8000-00000000b101';

export function botJwt(sub = BOT_USER_A) {
  const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${enc({ alg: 'none', typ: 'JWT' })}.${enc({ sub, role: 'authenticated' })}.sig`;
}

export function canSaveConnection(overrides = {}) {
  return { id: CONN_A, kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', created_at: '2026-12-04T12:00:00Z', access_level: 'can_save', ...overrides };
}

export function writeBegin(overrides = {}) {
  const base = beginReply({
    schema_version: 64,
    connection: canSaveConnection(),
  });
  return {
    ...base,
    ...overrides,
    connection: overrides.connection ?? base.connection,
    farm: overrides.farm ?? base.farm,
  };
}

export function beginReply(overrides = {}) {
  return {
    call_id: CALL_A, allowed: true, refusal: null,
    farm: { operation_id: OP_A, operation_name: 'Test Farm A', farms: [{ id: FARM_A, name: 'Home' }] },
    connection: { id: CONN_A, kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', created_at: '2026-12-04T12:00:00Z' },
    onboarding_session: null,
    schema_version: 60,
    ...overrides,
  };
}

const res = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

/**
 * @param {object} opts
 * @param {(args: object) => object | Response} [opts.begin]
 * @param {(args: object) => Response | void} [opts.finish]
 * @param {Record<string, object[]>} [opts.tables] rows by table (each with operation_id or id)
 * @param {(url: URL, init: object) => Response | undefined} [opts.route] extra routes, checked first
 */
export function createFakeSupabase(opts = {}) {
  const requests = [];
  const tables = opts.tables ?? {};
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body ? JSON.parse(init.body) : undefined;
    const entry = { url, path: url.pathname, method: init.method ?? 'GET', headers, body };
    requests.push(entry);
    const extra = opts.route?.(url, entry);
    if (extra) return extra;
    if (url.pathname === '/auth/v1/user') {
      const token = headers.authorization?.replace(/^Bearer /, '');
      if (token === 'expired') return res(401, { msg: 'invalid JWT' });
      return res(200, { id: 'bot-user', app_metadata: { gtho_bot: true } });
    }
    if (url.pathname === '/rest/v1/rpc/connector_begin_call') {
      const out = opts.begin ? opts.begin(body) : beginReply();
      return out instanceof Response ? out : res(200, out);
    }
    if (url.pathname === '/rest/v1/rpc/connector_finish_call') {
      const out = opts.finish?.(body);
      return out instanceof Response ? out : res(204);
    }
    if (url.pathname === '/rest/v1/rpc/connector_issue_confirm_token') {
      const out = opts.issue ? opts.issue(body) : { token: 'tok-preview-1', token_hint: 'tok-…ew-1', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A };
      return out instanceof Response ? out : res(200, out);
    }
    if (url.pathname === '/rest/v1/rpc/connector_consume_confirm_token') {
      const out = opts.consume ? opts.consume(body) : { status: 'not_found' };
      return out instanceof Response ? out : res(200, out);
    }
    if (url.pathname === '/rest/v1/rpc/connector_restore_in_progress') {
      if (opts.restoreMissing) return res(404, { message: 'Could not find the function' });
      const out = opts.restore ? opts.restore(body) : false;
      return out instanceof Response ? out : res(200, out);
    }
    if (url.pathname === '/rest/v1/rpc/connector_apply_rows') {
      const out = opts.apply ? opts.apply(body) : { ids: (body?.p_rows ?? []).map((r) => r.id), row_count: (body?.p_rows ?? []).length };
      return out instanceof Response ? out : res(200, out);
    }
    if (url.pathname === '/rest/v1/rpc/connector_apply_batch_moves') {
      if (typeof opts.applyMoves !== 'function') {
        return res(404, { code: 'PGRST202', message: 'Could not find the function public.connector_apply_batch_moves(uuid, jsonb) in the schema cache' });
      }
      const out = opts.applyMoves(body);
      return out instanceof Response ? out : res(200, out);
    }
    if (url.pathname === '/rest/v1/rpc/connector_apply_batch_placements') {
      if (typeof opts.applyPlacements !== 'function') {
        return res(404, { code: 'PGRST202', message: 'Could not find the function public.connector_apply_batch_placements(uuid, jsonb) in the schema cache' });
      }
      const out = opts.applyPlacements(body);
      return out instanceof Response ? out : res(200, out);
    }
    if (url.pathname === '/rest/v1/rpc/connector_apply_feed_deliveries') {
      if (typeof opts.applyDeliveries !== 'function') {
        return res(404, { code: 'PGRST202', message: 'Could not find the function public.connector_apply_feed_deliveries(uuid, text, jsonb) in the schema cache' });
      }
      const out = opts.applyDeliveries(body);
      return out instanceof Response ? out : res(200, out);
    }
    if (url.pathname === '/rest/v1/rpc/connector_finish_commit') {
      const out = opts.finishCommit?.(body);
      return out instanceof Response ? out : res(204);
    }
    if (url.pathname === '/rest/v1/rpc/connector_log_gap') {
      const out = opts.logGap ? opts.logGap(body) : '00000000-0000-4000-8000-00000000a801';
      return out instanceof Response ? out : res(200, out);
    }
    const m = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname);
    if (m && entry.method === 'GET') {
      let rows = tables[m[1]] ?? [];
      for (const [k, v] of url.searchParams) {
        if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
        if (v.startsWith('eq.')) rows = rows.filter((r) => String(r[k]) === v.slice(3));
      }
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 1000);
      return res(200, rows.slice(offset, offset + limit));
    }
    return res(404, { message: `no route ${url.pathname}` });
  };
  return { fetch, requests };
}

export const callerError = (message) => new Response(JSON.stringify({ code: '42501', message }), { status: 403, headers: { 'Content-Type': 'application/json' } });
