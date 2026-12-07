/** @file #437 PR D D1b-2 — browser client for `gtho-onboarding`. Sends the caller's own Supabase
 * session JWT; never a bot token. No token, link or id from the server is kept here. */
export class OnboardingApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

export function createOnboardingApi({ supabaseUrl, anonKey, getAccessToken, fetch = (...args) => globalThis.fetch(...args) }) {
  if (!supabaseUrl || !anonKey || typeof getAccessToken !== 'function') throw new Error('onboarding-api-config-required');
  const url = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/gtho-onboarding`;
  async function post(body, { signal } = {}) {
    const token = await getAccessToken();
    if (!token) throw new OnboardingApiError(401, 'unauthenticated');
    const response = await fetch(url, {
      method: 'POST', signal,
      headers: { authorization: `Bearer ${token}`, apikey: anonKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    let json = null;
    try { json = await response.json(); } catch { /* empty body */ }
    if (!response.ok) throw new OnboardingApiError(response.status, json?.error ?? 'request-failed');
    return json;
  }
  return {
    /** §3.1: verified JWT only; no farm yet, no model call, no billing. */
    eligibility({ signal } = {}) { return post({ action: 'eligibility' }, { signal }); },
  };
}

let defaultApi = null;
/** The app's API instance (lazy, so tests can pass their own). */
export async function getOnboardingApi() {
  if (defaultApi) return defaultApi;
  const { supabase } = await import('../../../data/supabase-client.js');
  if (!supabase) return null;
  defaultApi = createOnboardingApi({
    supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
    anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
    getAccessToken: async () => (await supabase.auth.getSession()).data.session?.access_token,
  });
  return defaultApi;
}
export function _setOnboardingApi(api) { defaultApi = api; }
