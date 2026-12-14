/**
 * @file Signup hardening (Refs OI-0342, brief §3.2, R5) — the Cloudflare Turnstile widget on the auth
 * forms. Inert until the public site key is in the build (VITE_TURNSTILE_SITE_KEY, a repository
 * variable Tim sets on the R5 card): with no key nothing loads and the forms work as before. The secret
 * never reaches the app; it lives in Supabase Auth → captcha settings. The token is single-use: callers
 * reset the widget after every failed submit.
 */
import { el } from '../../ui/dom.js';

export const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** The public site key from the build, or null (inert). */
export function turnstileSiteKey(env = import.meta.env) {
  const key = env?.VITE_TURNSTILE_SITE_KEY;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

let loading = null;
/** Loads Cloudflare's script once (explicit render). */
export function loadTurnstileScript(doc = globalThis.document) {
  if (globalThis.turnstile) return Promise.resolve(globalThis.turnstile);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = doc.createElement('script');
      script.src = TURNSTILE_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve(globalThis.turnstile);
      script.onerror = () => { loading = null; reject(new Error('turnstile-load-failed')); };
      doc.head.appendChild(script);
    });
  }
  return loading;
}

/**
 * @param {{siteKey?: string|null, load?: () => Promise<object>}} [opts]
 * @returns {{element: HTMLElement, getToken: () => string|null, reset: () => void} | null} null when inert
 */
export function createTurnstile({ siteKey = turnstileSiteKey(), load = loadTurnstileScript } = {}) {
  if (!siteKey) return null;
  const element = el('div', { className: 'auth-turnstile', 'data-testid': 'auth-turnstile' });
  let token = null;
  let widgetId = null;
  let api = null;
  Promise.resolve().then(load).then((ts) => {
    if (!ts || typeof ts.render !== 'function') return;
    api = ts;
    widgetId = ts.render(element, {
      sitekey: siteKey,
      callback: (value) => { token = typeof value === 'string' ? value : null; },
      'expired-callback': () => { token = null; },
      'error-callback': () => { token = null; },
    });
  }).catch(() => { /* the submit then says the check is missing */ });
  return {
    element,
    getToken: () => token,
    reset() {
      token = null;
      if (api && widgetId !== null && typeof api.reset === 'function') {
        try { api.reset(widgetId); } catch { /* widget gone */ }
      }
    },
  };
}
