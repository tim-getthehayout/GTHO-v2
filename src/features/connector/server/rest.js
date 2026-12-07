/* global atob */
/**
 * @file #437 PR B — small fetch wrappers for PostgREST and Supabase Auth. No supabase-js, so the
 * functions are testable with an injected fetch and every header is explicit.
 * Nothing here logs a token, a key or an authorization id.
 */

/** A PostgREST or Auth failure: HTTP status plus the server's code/message (never a secret). */
export class RestError extends Error {
  constructor(status, body) {
    const message = (body && (body.message || body.msg || body.error_description || body.error)) || `http-${status}`;
    super(String(message).slice(0, 500));
    this.status = status;
    this.code = body?.code ?? body?.error_code ?? null;
    this.body = body;
  }
}

async function parse(res) {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return { message: text.slice(0, 200) }; }
}

async function call(fetchFn, url, init) {
  const res = await fetchFn(url, init);
  const body = await parse(res);
  if (!res.ok) throw new RestError(res.status, body);
  return { status: res.status, body, headers: res.headers };
}

/**
 * The bot's own PostgREST client: bot JWT + anon key + the connector gate key on every request.
 * RLS (and the connector_gate policy) decide what it sees; this client adds no privilege.
 */
/** The bot user id from the JWT `sub` claim (payload only; PostgREST already verified the token). */
export function actorUserIdFromToken(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    const padded = part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4);
    const sub = JSON.parse(atob(padded)).sub;
    return typeof sub === 'string' && sub ? sub : null;
  } catch {
    return null;
  }
}

export function createBotDb({ fetch: fetchFn, supabaseUrl, anonKey, gateKey, token }) {
  const headers = (extra = {}) => ({
    apikey: anonKey,
    Authorization: `Bearer ${token}`,
    'x-gtho-connector-key': gateKey,
    Accept: 'application/json',
    ...extra,
  });
  return {
    actorUserId: actorUserIdFromToken(token),
    async rpc(name, args) {
      const { body } = await call(fetchFn, `${supabaseUrl}/rest/v1/rpc/${name}`, {
        method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(args),
      });
      return body;
    },
    /** @param {string} table @param {URLSearchParams} params */
    async select(table, params) {
      const { body } = await call(fetchFn, `${supabaseUrl}/rest/v1/${table}?${params}`, { method: 'GET', headers: headers() });
      return Array.isArray(body) ? body : [];
    },
  };
}

/** Service-role client for the two audited owner functions only (never farm data). */
export function createAdminClient({ fetch: fetchFn, supabaseUrl, anonKey, serviceKey }) {
  const service = (extra = {}) => ({ apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: 'application/json', ...extra });
  const asUser = (token, extra = {}) => ({ apikey: anonKey, Authorization: `Bearer ${token}`, Accept: 'application/json', ...extra });
  const rest = (path) => `${supabaseUrl}/rest/v1/${path}`;
  const auth = (path) => `${supabaseUrl}/auth/v1/${path}`;
  const jsonBody = (value) => JSON.stringify(value);
  return {
    /** The caller from their own JWT (GET /auth/v1/user). Null when the token is not valid. */
    async userFromToken(token) {
      try {
        const { body } = await call(fetchFn, auth('user'), { method: 'GET', headers: asUser(token) });
        return body?.id ? body : null;
      } catch (err) {
        if (err instanceof RestError && err.status < 500) return null;
        throw err;
      }
    },
    /** Service-role RPC (#437 PR D: billing, locks and the onboarding limits only; never farm data). */
    async rpc(name, args) {
      const { body } = await call(fetchFn, rest(`rpc/${name}`), {
        method: 'POST', headers: service({ 'Content-Type': 'application/json' }), body: jsonBody(args),
      });
      return body;
    },
    async select(table, params) {
      const { body } = await call(fetchFn, rest(`${table}?${params}`), { method: 'GET', headers: service() });
      return Array.isArray(body) ? body : [];
    },
    async insert(table, row) {
      await call(fetchFn, rest(table), {
        method: 'POST', headers: service({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body: jsonBody(row),
      });
    },
    /** PATCH with filters; returns the changed rows (service role, so RETURNING is fine here). */
    async update(table, params, patch) {
      const { body } = await call(fetchFn, rest(`${table}?${params}`), {
        method: 'PATCH', headers: service({ 'Content-Type': 'application/json', Prefer: 'return=representation' }), body: jsonBody(patch),
      });
      return Array.isArray(body) ? body : [];
    },
    async remove(table, params) {
      const { body } = await call(fetchFn, rest(`${table}?${params}`), {
        method: 'DELETE', headers: service({ Prefer: 'return=representation' }),
      });
      return Array.isArray(body) ? body : [];
    },
    async createUser(user) {
      const { body } = await call(fetchFn, auth('admin/users'), {
        method: 'POST', headers: service({ 'Content-Type': 'application/json' }), body: jsonBody(user),
      });
      return body;
    },
    /** Auth admin read of one user (service role): the pending-approval state of a bot login (#653). */
    async getUser(userId) {
      const { body } = await call(fetchFn, auth(`admin/users/${encodeURIComponent(userId)}`), { method: 'GET', headers: service() });
      return body;
    },
    /** Auth admin read of one registered OAuth client (name and redirect URIs). Never claims anything. */
    async getOAuthClient(clientId) {
      const { body } = await call(fetchFn, auth(`admin/oauth/clients/${encodeURIComponent(clientId)}`), { method: 'GET', headers: service() });
      return body;
    },
    /** Auth admin delete (service role). Only the onboarding start clean-up uses it, when a ban fails (§14 ruling 4). */
    async deleteUser(userId) {
      await call(fetchFn, auth(`admin/users/${encodeURIComponent(userId)}`), { method: 'DELETE', headers: service() });
    },
    async updateUser(userId, patch) {
      const { body } = await call(fetchFn, auth(`admin/users/${encodeURIComponent(userId)}`), {
        method: 'PUT', headers: service({ 'Content-Type': 'application/json' }), body: jsonBody(patch),
      });
      return body;
    },
    /**
     * GO-A′ mint (spike #550): service-role magic link, verified at once. Returns the bot's
     * access token, which never leaves the function. No email is sent (generate_link only).
     */
    async mintSession(email) {
      const { body: link } = await call(fetchFn, auth('admin/generate_link'), {
        method: 'POST', headers: service({ 'Content-Type': 'application/json' }), body: jsonBody({ type: 'magiclink', email }),
      });
      const hashed = link?.hashed_token || link?.properties?.hashed_token;
      if (!hashed) throw new RestError(502, { message: 'generate-link-no-token' });
      const { body: session } = await call(fetchFn, auth('verify'), {
        method: 'POST', headers: { apikey: anonKey, 'Content-Type': 'application/json' }, body: jsonBody({ type: 'magiclink', token_hash: hashed }),
      });
      if (!session?.access_token) throw new RestError(502, { message: 'verify-no-session' });
      return { accessToken: session.access_token, userId: session.user?.id ?? null };
    },
    /** OAuth server, as the BOT session only. No Origin header (deployed-function style). */
    async getAuthorization(botToken, authorizationId) {
      const { body } = await call(fetchFn, auth(`oauth/authorizations/${encodeURIComponent(authorizationId)}`), {
        method: 'GET', headers: asUser(botToken),
      });
      return body;
    },
    async consent(botToken, authorizationId, action) {
      const { body } = await call(fetchFn, auth(`oauth/authorizations/${encodeURIComponent(authorizationId)}/consent`), {
        method: 'POST', headers: asUser(botToken, { 'Content-Type': 'application/json' }), body: jsonBody({ action }),
      });
      return body;
    },
    /**
     * PR D §12 Option 1: the authorize step for the one internal OAuth client. No session is sent;
     * Auth answers with a redirect whose query carries the authorization id. Nothing is logged.
     * @param {URLSearchParams} params response_type, client_id, redirect_uri, state, PKCE challenge
     */
    async oauthAuthorize(params) {
      const res = await fetchFn(auth(`oauth/authorize?${params}`), { method: 'GET', headers: { apikey: anonKey }, redirect: 'manual' });
      await res.text().catch(() => '');
      const location = res.headers.get('location');
      let authorizationId = null;
      try { authorizationId = location ? new URL(location, supabaseUrl).searchParams.get('authorization_id') : null; } catch { /* below */ }
      if (!authorizationId) throw new RestError(res.status >= 400 ? res.status : 502, { message: 'authorize-no-authorization' });
      return authorizationId;
    },
    /** PR D §12 Option 1: code exchange (PKCE) for the internal client. Returns the token reply. */
    async oauthToken(form) {
      const { body } = await call(fetchFn, auth('oauth/token'), {
        method: 'POST',
        headers: { apikey: anonKey, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams(form).toString(),
      });
      return body;
    },
    async logout(token, scope) {
      await call(fetchFn, auth(`logout?scope=${scope}`), { method: 'POST', headers: asUser(token) });
    },
  };
}
