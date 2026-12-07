/**
 * @file #437 PR D D1b — `gtho-onboarding` configuration. Brief: session_briefs/ONBOARDING_PR_D_2026-12-06.md
 * §3.1, §3.2, §3.3, §7 (go-live G2 to G5) and §12 ruling 1 (one internal OAuth client).
 * Values are never logged or echoed; a missing or invalid required value keeps the function at 503
 * and only the setting NAME is reported. Nothing here is set by a PR: every value is a Tim card.
 *
 * Required (503 without them):
 *   SUPABASE_URL, SUPABASE_ANON_KEY, and the service key (platform values; the service role only
 *                              mints and ends the hosted login, §6).
 *   GTHO_ONBOARDING_ORIGINS    comma list of app origins allowed to call the function (CORS).
 *   GTHO_ONBOARDING_OAUTH_CLIENT_ID     the ONE internal OAuth client (§12 ruling 1, go-live G2).
 *   GTHO_ONBOARDING_OAUTH_REDIRECT_URI  that client's registered redirect URI (never followed).
 *   GTHO_CONNECTOR_GATE_KEY    the connector gate key every hosted-login call carries (G5).
 * Optional (missing = closed, never open):
 *   GTHO_ONBOARDING_ENABLED    'true' to run sessions. Anything else is the kill switch: eligibility
 *                              answers guided:false, start / extend / tool calls answer
 *                              onboarding-paused, End and the session list still work (T33).
 *   GTHO_ONBOARDING_OPERATIONS farm allowlist: comma list of operation ids, or '*' (Phase 3 card G7).
 *   GTHO_ONBOARDING_GUIDED_USERS sign-up allowlist: comma list of user ids, or '*' (Phase 3 card G7).
 * An allowlist that is set but not a list of UUIDs (or '*') fails closed (503).
 */
import { serviceKey, validOrigin } from '../../connector/server/config.js';

export const ONBOARDING_FUNCTION = 'gtho-onboarding';
/** §3.3: the connection label and Connected assistants name of the hosted login. */
export const ONBOARDING_LABEL = 'GTHO Onboarding';
/** §3.3 / Q-T4: 7 days to start, +7 days per extension, 30 days at most (060 CHECK). */
export const SESSION_DAYS = 7;
export const EXTEND_DAYS = 7;
export const MAX_SESSION_DAYS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const present = (v) => typeof v === 'string' && v.trim().length > 0;
const list = (v) => String(v).split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);

/**
 * An allowlist value: '*' (everyone), a frozen list of lower-case UUIDs, an empty list when the
 * setting is missing or blank, or null when it is invalid.
 */
export function parseIdAllowlist(value) {
  if (!present(value)) return Object.freeze([]);
  const items = list(value);
  if (items.length === 1 && items[0] === '*') return '*';
  if (!items.every((id) => UUID.test(id))) return null;
  return Object.freeze([...new Set(items.map((id) => id.toLowerCase()))]);
}

/** True when the id is on the allowlist ('*' allows every id). */
export function allowlisted(allow, id) {
  if (allow === '*') return typeof id === 'string' && UUID.test(id);
  return Array.isArray(allow) && typeof id === 'string' && allow.includes(id.toLowerCase());
}

function validRedirect(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  } catch { return false; }
}

/** @returns {{ok: true, config: object} | {ok: false, reason: string}} */
export function readOnboardingConfig(env = {}) {
  if (!present(env.SUPABASE_URL) || !present(env.SUPABASE_ANON_KEY)) return { ok: false, reason: 'missing:platform' };
  const key = serviceKey(env);
  if (!key) return { ok: false, reason: 'missing:platform' };
  if (!present(env.GTHO_ONBOARDING_ORIGINS)) return { ok: false, reason: 'missing:GTHO_ONBOARDING_ORIGINS' };
  const origins = list(env.GTHO_ONBOARDING_ORIGINS);
  if (!origins.length || !origins.every(validOrigin)) return { ok: false, reason: 'invalid:GTHO_ONBOARDING_ORIGINS' };
  if (!present(env.GTHO_ONBOARDING_OAUTH_CLIENT_ID)) return { ok: false, reason: 'missing:GTHO_ONBOARDING_OAUTH_CLIENT_ID' };
  if (env.GTHO_ONBOARDING_OAUTH_CLIENT_ID.trim().length > 200) return { ok: false, reason: 'invalid:GTHO_ONBOARDING_OAUTH_CLIENT_ID' };
  if (!present(env.GTHO_ONBOARDING_OAUTH_REDIRECT_URI)) return { ok: false, reason: 'missing:GTHO_ONBOARDING_OAUTH_REDIRECT_URI' };
  if (!validRedirect(env.GTHO_ONBOARDING_OAUTH_REDIRECT_URI.trim())) return { ok: false, reason: 'invalid:GTHO_ONBOARDING_OAUTH_REDIRECT_URI' };
  if (!present(env.GTHO_CONNECTOR_GATE_KEY)) return { ok: false, reason: 'missing:GTHO_CONNECTOR_GATE_KEY' };
  const operations = parseIdAllowlist(env.GTHO_ONBOARDING_OPERATIONS);
  if (!operations) return { ok: false, reason: 'invalid:GTHO_ONBOARDING_OPERATIONS' };
  const guidedUsers = parseIdAllowlist(env.GTHO_ONBOARDING_GUIDED_USERS);
  if (!guidedUsers) return { ok: false, reason: 'invalid:GTHO_ONBOARDING_GUIDED_USERS' };
  return {
    ok: true,
    config: Object.freeze({
      supabaseUrl: env.SUPABASE_URL.trim().replace(/\/$/, ''),
      anonKey: env.SUPABASE_ANON_KEY.trim(),
      serviceKey: key,
      origins: Object.freeze(origins),
      oauthClientId: env.GTHO_ONBOARDING_OAUTH_CLIENT_ID.trim(),
      oauthRedirectUri: env.GTHO_ONBOARDING_OAUTH_REDIRECT_URI.trim(),
      gateKey: env.GTHO_CONNECTOR_GATE_KEY.trim(),
      enabled: present(env.GTHO_ONBOARDING_ENABLED) && env.GTHO_ONBOARDING_ENABLED.trim() === 'true',
      operations,
      guidedUsers,
    }),
  };
}

/** App origins for the unconfigured 503 (so the browser still gets a CORS answer and falls back). */
export function readOnboardingOrigins(env = {}) {
  const origins = present(env.GTHO_ONBOARDING_ORIGINS) ? list(env.GTHO_ONBOARDING_ORIGINS) : [];
  return origins.length && origins.every(validOrigin) ? Object.freeze(origins) : Object.freeze([]);
}
