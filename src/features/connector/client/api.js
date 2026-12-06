/** @file #437 PR B — browser client for the two owner connector functions. Sends the caller's
 * own Supabase session JWT; never a bot token. */
export class ConnectorApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

export function createConnectorApi({ supabaseUrl, anonKey, getAccessToken, fetch = (...args) => globalThis.fetch(...args) }) {
  if (!supabaseUrl || !anonKey || typeof getAccessToken !== 'function') throw new Error('connector-api-config-required');
  const base = `${supabaseUrl.replace(/\/$/, '')}/functions/v1`;
  async function post(name, body) {
    const token = await getAccessToken();
    if (!token) throw new ConnectorApiError(401, 'unauthenticated');
    const response = await fetch(`${base}/${name}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, apikey: anonKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    let json = null;
    try { json = await response.json(); } catch { /* empty body */ }
    if (!response.ok) throw new ConnectorApiError(response.status, json?.error ?? 'request-failed');
    return json;
  }
  return {
    /** #653 step 1 (GO-A′ claim-first): the server claims as the new bot login and returns the declared client. */
    inspect({ operationId, authorizationId, label, accessLevel, memberUserId }) {
      return post('gtho-connector-provision', {
        action: 'inspect', operation_id: operationId, authorization_id: authorizationId, label,
        access_level: accessLevel, member_user_id: memberUserId,
      });
    },
    /** #653 step 2: the owner's Approve; the server approves as the bot and returns the redirect. */
    approve(operationId, inspectId) {
      return post('gtho-connector-provision', { action: 'approve', operation_id: operationId, inspect_id: inspectId });
    },
    /** #653 step 2: the owner's Deny after Continue; the server denies as the bot and bans the login. */
    deny(operationId, inspectId) {
      return post('gtho-connector-provision', { action: 'deny', operation_id: operationId, inspect_id: inspectId });
    },
    list(operationId) { return post('gtho-connector-connections', { action: 'list', operation_id: operationId }); },
    disconnect(operationId, connectionId) {
      return post('gtho-connector-connections', { action: 'disconnect', operation_id: operationId, connection_id: connectionId });
    },
    setAccess(operationId, connectionId, accessLevel) {
      return post('gtho-connector-connections', {
        action: 'set_access', operation_id: operationId, connection_id: connectionId, access_level: accessLevel,
      });
    },
  };
}

let defaultApi = null;
/** The app's API instance (lazy, so tests can pass their own). */
export async function getConnectorApi() {
  if (defaultApi) return defaultApi;
  const { supabase } = await import('../../../data/supabase-client.js');
  if (!supabase) return null;
  defaultApi = createConnectorApi({
    supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
    anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
    getAccessToken: async () => (await supabase.auth.getSession()).data.session?.access_token,
  });
  return defaultApi;
}
export function _setConnectorApi(api) { defaultApi = api; }
