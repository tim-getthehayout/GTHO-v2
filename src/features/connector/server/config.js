/**
 * @file #437 PR B — connector function configuration (gtho-mcp, provisioning, Connected assistants).
 * Brief: session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md §3–§5;
 * session_briefs/CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md §2 (#653). Values are never logged or
 * echoed; a missing or invalid value keeps the function at 503 and only the NAME is reported.
 *
 * Secrets (set at go-live, #563; tests use a non-prod or local value):
 *   GTHO_CONNECTOR_ENABLED   'true' to serve; anything else is 503.
 *   GTHO_CONNECTOR_GATE_KEY  sent as x-gtho-connector-key on every PostgREST/RPC call (gtho-mcp).
 *   GTHO_CONNECTOR_CLIENT_DENY (optional, #653) JSON array of strings, each an OAuth client id
 *                            and/or a redirect host: an emergency block list. Missing, empty or []
 *                            denies nobody. Not a standing allowlist. The owner's Approve is the gate.
 *                            A leftover GTHO_CONNECTOR_CLIENTS secret is ignored (#653, option A).
 *   GTHO_CONNECTOR_ORIGINS   comma list of app origins allowed to call the owner functions.
 *   GTHO_CONNECTOR_RESOURCE_URL (optional) the public gtho-mcp URL; defaults to
 *                            SUPABASE_URL + /functions/v1/gtho-mcp.
 * Platform values: SUPABASE_URL, SUPABASE_ANON_KEY, and (owner functions only) the service key.
 */

export const CONNECTOR_VERSION = '0.1.0';
export const TOOL_VERSION = '14';
export const MCP_SERVER_NAME = 'gtho-mcp';

/** 060 §10 `context.limits` (the rate limits live in connector_begin_call). */
export const LIMITS = Object.freeze({ per_minute: 60, per_day: 5000, bulk_rows: 200, page_rows: 500 });

export const CLIENT_KINDS = Object.freeze(['grok_bot', 'gtho_hosted', 'other']);
export const DEFAULT_LABEL = 'Farm Assistant';
/** 060 §3.4: the bot login's email domain (reserved TLD; never deliverable). */
export const BOT_EMAIL_DOMAIN = 'gtho-bot.invalid';
/** 060 §8.3: ban for 100 years. Never `banned_until` (ignored by Auth, spike #550). */
export const BAN_DURATION = '876000h';

const present = (v) => typeof v === 'string' && v.trim().length > 0;
const list = (v) => String(v).split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);

export function validOrigin(value) {
  try {
    const url = new URL(value);
    if (url.origin !== value) return false;
    return url.protocol === 'https:' || url.origin === 'http://localhost:5173';
  } catch { return false; }
}

export function serviceKey(env) {
  if (present(env.SUPABASE_SERVICE_ROLE_KEY)) return env.SUPABASE_SERVICE_ROLE_KEY.trim();
  if (!present(env.SUPABASE_SECRET_KEYS)) return null;
  try {
    const keys = JSON.parse(env.SUPABASE_SECRET_KEYS);
    const value = keys?.default ?? Object.values(keys ?? {})[0];
    return present(value) ? value.trim() : null;
  } catch { return null; }
}

function base(env) {
  if (!present(env.GTHO_CONNECTOR_ENABLED)) return { ok: false, reason: 'missing:GTHO_CONNECTOR_ENABLED' };
  if (env.GTHO_CONNECTOR_ENABLED.trim() !== 'true') return { ok: false, reason: 'disabled' };
  if (!present(env.SUPABASE_URL) || !present(env.SUPABASE_ANON_KEY)) return { ok: false, reason: 'missing:platform' };
  return { ok: true, supabaseUrl: env.SUPABASE_URL.trim().replace(/\/$/, ''), anonKey: env.SUPABASE_ANON_KEY.trim() };
}

/** gtho-mcp: no service key is read at all (no service role for farm data). */
export function readMcpConfig(env = {}) {
  const b = base(env);
  if (!b.ok) return b;
  if (!present(env.GTHO_CONNECTOR_GATE_KEY)) return { ok: false, reason: 'missing:GTHO_CONNECTOR_GATE_KEY' };
  let resourceUrl = `${b.supabaseUrl}/functions/v1/${MCP_SERVER_NAME}`;
  if (present(env.GTHO_CONNECTOR_RESOURCE_URL)) {
    try {
      const url = new URL(env.GTHO_CONNECTOR_RESOURCE_URL.trim());
      if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
        return { ok: false, reason: 'invalid:GTHO_CONNECTOR_RESOURCE_URL' };
      }
      resourceUrl = url.href.replace(/\/$/, '');
    } catch { return { ok: false, reason: 'invalid:GTHO_CONNECTOR_RESOURCE_URL' }; }
  }
  return { ok: true, config: Object.freeze({
    supabaseUrl: b.supabaseUrl, anonKey: b.anonKey, gateKey: env.GTHO_CONNECTOR_GATE_KEY.trim(), resourceUrl,
  }) };
}

/**
 * #653 §2.2 — parses the optional GTHO_CONNECTOR_CLIENT_DENY. Returns a frozen array of entries
 * ({ raw, host }: `raw` for the exact client-id compare, `host` lower-cased for the host compare),
 * an empty array when missing / blank / [], or null when invalid (not JSON, not an array of
 * non-empty strings). Invalid fails closed (503), the same pattern as every other setting.
 */
export function parseClientDeny(value) {
  if (!present(value)) return Object.freeze([]);
  let parsed;
  try { parsed = JSON.parse(value); } catch { return null; }
  if (!Array.isArray(parsed)) return null;
  const entries = [];
  for (const item of parsed) {
    if (typeof item !== 'string' || !item.trim() || item.trim().length > 200) return null;
    entries.push(Object.freeze({ raw: item.trim(), host: item.trim().toLowerCase() }));
  }
  return Object.freeze(entries);
}

/** True when the claimed client id (exact) or redirect host (case-insensitive) is on the deny list. */
export function isClientDenied(deny, { clientId, host } = {}) {
  const wanted = typeof host === 'string' ? host.toLowerCase() : null;
  return (deny ?? []).some((e) => (clientId != null && e.raw === clientId) || (wanted != null && e.host === wanted));
}

const GROK_BOT_HOSTS = Object.freeze(['cursor.com', 'www.cursor.com', 'localhost', '127.0.0.1']);

/** The host of a redirect URI (lower-case hostname only: no port, path or query), or null. */
export function redirectHostOf(uri) {
  if (typeof uri !== 'string' || !uri.trim()) return null;
  try {
    const host = new URL(uri.trim()).hostname.toLowerCase();
    return host || null;
  } catch { return null; }
}

/**
 * #653 §2.4 — the 060 `client` kind, derived from the redirect HOST (never the self-declared
 * name): Cursor / localhost → grok_bot; a host in GTHO_CONNECTOR_ORIGINS → gtho_hosted; else other.
 * The 060 CHECKs allow only these three values.
 */
export function clientKindFor(host, origins = []) {
  if (!host) return 'other';
  if (GROK_BOT_HOSTS.includes(host)) return 'grok_bot';
  if ((origins ?? []).some((o) => redirectHostOf(o) === host)) return 'gtho_hosted';
  return 'other';
}

/** Owner functions (provision, Connected assistants): service key, app origins, optional deny list. */
export function readAdminConfig(env = {}) {
  const b = base(env);
  if (!b.ok) return b;
  const key = serviceKey(env);
  if (!key) return { ok: false, reason: 'missing:platform' };
  if (!present(env.GTHO_CONNECTOR_ORIGINS)) return { ok: false, reason: 'missing:GTHO_CONNECTOR_ORIGINS' };
  const origins = list(env.GTHO_CONNECTOR_ORIGINS);
  if (!origins.length || !origins.every(validOrigin)) return { ok: false, reason: 'invalid:GTHO_CONNECTOR_ORIGINS' };
  const clientDeny = parseClientDeny(env.GTHO_CONNECTOR_CLIENT_DENY);
  if (!clientDeny) return { ok: false, reason: 'invalid:GTHO_CONNECTOR_CLIENT_DENY' };
  return { ok: true, config: Object.freeze({
    supabaseUrl: b.supabaseUrl, anonKey: b.anonKey, serviceKey: key, clientDeny, origins: Object.freeze(origins),
  }) };
}

/** App origins for the unconfigured 503 (so the browser still sees a CORS answer). */
export function readAdminOrigins(env = {}) {
  const origins = present(env.GTHO_CONNECTOR_ORIGINS) ? list(env.GTHO_CONNECTOR_ORIGINS) : [];
  return origins.length && origins.every(validOrigin) ? Object.freeze(origins) : Object.freeze([]);
}
