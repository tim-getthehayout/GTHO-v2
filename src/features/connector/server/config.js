/**
 * @file #437 PR B — connector function configuration (gtho-mcp, provisioning, Connected assistants).
 * Brief: session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md §3–§5. Values are never logged or
 * echoed; a missing or invalid value keeps the function at 503 and only the NAME is reported.
 *
 * Secrets (set at go-live, #563; tests use a non-prod or local value):
 *   GTHO_CONNECTOR_ENABLED   'true' to serve; anything else is 503.
 *   GTHO_CONNECTOR_GATE_KEY  sent as x-gtho-connector-key on every PostgREST/RPC call (gtho-mcp).
 *   GTHO_CONNECTOR_CLIENTS   JSON {"<oauth_client_id>": "grok_bot" | "gtho_hosted" | "other"}:
 *                            the pre-registered OAuth clients the approve page accepts.
 *   GTHO_CONNECTOR_ORIGINS   comma list of app origins allowed to call the owner functions.
 *   GTHO_CONNECTOR_RESOURCE_URL (optional) the public gtho-mcp URL; defaults to
 *                            SUPABASE_URL + /functions/v1/gtho-mcp.
 * Platform values: SUPABASE_URL, SUPABASE_ANON_KEY, and (owner functions only) the service key.
 */

export const CONNECTOR_VERSION = '0.1.0';
export const TOOL_VERSION = '1';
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

function validOrigin(value) {
  try {
    const url = new URL(value);
    if (url.origin !== value) return false;
    return url.protocol === 'https:' || url.origin === 'http://localhost:5173';
  } catch { return false; }
}

function serviceKey(env) {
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

/** Parses GTHO_CONNECTOR_CLIENTS into a frozen Map oauth_client_id → client kind, or null. */
export function parseClients(value) {
  if (!present(value)) return null;
  let parsed;
  try { parsed = JSON.parse(value); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const entries = Object.entries(parsed);
  if (!entries.length) return null;
  for (const [id, kind] of entries) {
    if (!present(id) || id.length > 200 || !CLIENT_KINDS.includes(kind)) return null;
  }
  return Object.freeze(new Map(entries.map(([id, kind]) => [id.trim(), kind])));
}

/** Owner functions (provision, Connected assistants): service key, OAuth client list, app origins. */
export function readAdminConfig(env = {}) {
  const b = base(env);
  if (!b.ok) return b;
  const key = serviceKey(env);
  if (!key) return { ok: false, reason: 'missing:platform' };
  if (!present(env.GTHO_CONNECTOR_ORIGINS)) return { ok: false, reason: 'missing:GTHO_CONNECTOR_ORIGINS' };
  const origins = list(env.GTHO_CONNECTOR_ORIGINS);
  if (!origins.length || !origins.every(validOrigin)) return { ok: false, reason: 'invalid:GTHO_CONNECTOR_ORIGINS' };
  if (!present(env.GTHO_CONNECTOR_CLIENTS)) return { ok: false, reason: 'missing:GTHO_CONNECTOR_CLIENTS' };
  const clients = parseClients(env.GTHO_CONNECTOR_CLIENTS);
  if (!clients) return { ok: false, reason: 'invalid:GTHO_CONNECTOR_CLIENTS' };
  return { ok: true, config: Object.freeze({
    supabaseUrl: b.supabaseUrl, anonKey: b.anonKey, serviceKey: key, clients, origins: Object.freeze(origins),
  }) };
}

/** App origins for the unconfigured 503 (so the browser still sees a CORS answer). */
export function readAdminOrigins(env = {}) {
  const origins = present(env.GTHO_CONNECTOR_ORIGINS) ? list(env.GTHO_CONNECTOR_ORIGINS) : [];
  return origins.length && origins.every(validOrigin) ? Object.freeze(origins) : Object.freeze([]);
}
