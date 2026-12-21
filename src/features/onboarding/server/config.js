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
 *   GTHO_ONBOARDING_UPLOAD_OPERATIONS (0.7.0) upload allowlist: comma list of operation ids. Missing or
 *                              invalid = uploads off (never a 503). '*' parses and is in use on every
 *                              list (Tim, Dec 13, 2026, 2:38 PM ET: guided setup and uploads are open to
 *                              every farm and user; supabase/functions/gtho-onboarding/RUNBOOK.md §6).
 * An allowlist that is set but not a list of UUIDs (or '*') fails closed (503).
 * Guided-assistant settings (§15 rulings 1h and 2c; all three required for the model loop). While
 * any is missing or invalid the function still runs, closed like the kill switch (§15 ruling 2d):
 * eligibility answers guided:false, Start and turns answer setup-assistant-paused, End and the
 * session list still work.
 *   GTHO_ONBOARDING_XAI_API_KEY     the onboarding's own xAI key (Q-E8 B).
 *   GTHO_ONBOARDING_XAI_TEXT_MODEL  a pinned model name, same check as GTHO_XAI_TEXT_MODEL.
 *   GTHO_ONBOARDING_LIMITS          JSON {rateRequests, rateWindowSeconds, sessionRequests,
 *                                   monthlyRequestStop}, positive integers. No value is a default
 *                                   in code: every one comes from this setting (Tim card).
 */
import { serviceKey, validOrigin } from '../../connector/server/config.js';
import { pinnedModel } from '../../assistant/server/config.js';

export const ONBOARDING_FUNCTION = 'gtho-onboarding';
/** §3.3: the connection label and Connected assistants name of the hosted login. */
export const ONBOARDING_LABEL = 'GTHO Onboarding';
/** Before schema 71 is released: 7 days to start, +7 days per extension, 30 days at most (060 CHECK). */
export const SESSION_DAYS = 7;
export const EXTEND_DAYS = 7;
export const MAX_SESSION_DAYS = 30;
/** Once schema 71 is released: a new guided setup stays open 60 days, which is also the extend ceiling. */
export const SESSION_DAYS_60 = 60;
export const MAX_SESSION_DAYS_60 = 60;

/**
 * §15 ruling 2a: Design technical budgets for one farmer turn (code constants, not secrets; they
 * change by a Design ruling). Ruling 3: 25 s per send (PROVIDER_TIMEOUT_MS) and 120 s per turn.
 */
export const ONBOARDING_TURN_BUDGETS = Object.freeze({
  maxToolRounds: 6,
  maxOutputTokensPerSend: 2048,
  maxOutputTokensPerTurn: 8192,
  maxInputTokensPerSend: 48_000,
  turnTimeoutMs: 120_000,
});
/**
 * Design slice 2 answer 5: characters/4 can undercount, so sends are planned against 90% of the
 * ~48k input budget (43,200 estimated tokens).
 */
export const INPUT_ESTIMATE_HEADROOM = 0.1;
export const plannedInputTokens = (budgets = ONBOARDING_TURN_BUDGETS) => Math.floor(budgets.maxInputTokensPerSend * (1 - INPUT_ESTIMATE_HEADROOM));
/** §15 ruling 1g: the monthly stop counts onboarding requests per calendar month in this zone. */
export const ONBOARDING_MONTH_TIMEZONE = 'America/New_York';
/** §15 ruling 4: conversation_runtime_pin prefix (`gtho-onboarding@<VERSION>`). */
export const ONBOARDING_RUNTIME = 'gtho-onboarding';
/**
 * The function's own version (semver), stamped on each session conversation's build_stamp as
 * `gtho-onboarding-fn@<version>`. Design slice 2 answer 1: bump it in any PR that changes the
 * function. 0.1.0 is its first versioned value (D1b-2 slice 2, the first PR with a turn path);
 * 0.2.0 adds set_farm_settings and the settings_section action (slice 3, §16 ruling 1: minor);
 * 0.3.0 adds the setup, setup_item, setup_finish and setup_dismiss actions (#686 P6f: minor);
 * 0.4.0 adds the turn kickoff (kickoff:true, the assistant speaks first; §18.4: minor) and
 * sends the checklist item and the Settings sections item together, checklist first (§18.2).
 * 0.5.0 rounds the shown settings values (Settings sections data and settings cards) to the
 * Settings display precision (guided setup chat polish brief, item 3) and ships prompt 0.3.0.
 * 0.5.1 adds the optional after_approve outcome 'skipped' ("Card skipped (data, not
 * instructions): <label>.") for Skip section (guided chat polish review follow-ups,
 * Design comment 4380) and ships prompt 0.3.1.
 * 0.6.0 loads the setup prompt at run time from the private Storage bucket (guided setup PR C,
 * runtime driver brief §3.5 and §3.6: session pin, else active, else the bundled copy; minor).
 * 0.7.0 adds spreadsheet uploads (#437 PR D Phase 2 D3a): the upload allowlist and limit keys,
 * the upload actions and the three upload tools (minor). Used only once 067 is released.
 * 0.8.0 adds the resume turn (resume:true, OI-0323 Q-P1): reopening an unfinished setup chat
 * makes the assistant speak first with the current settings section's card (minor).
 * 0.9.0 builds that card itself (driver 0.4.3 brief §10.1): on a resume turn the function previews
 * the section, whole section unchanged, through the same set_farm_settings path, streams the card
 * before the model speaks and tells the model, as data, whether it is on screen (minor).
 * 0.10.0 (#437 PR D Phase 2 D3-M1): the editable draft table (068, held). Once 068 is released, Use this
 * mapping fills the draft, the draft_* app actions and the five draft tools exist, and the import
 * runner saves in runs of 400 (placements of batches included). While held, nothing changes.
 * 0.10.1 (feed locations D2, Tim Q-L4 B): bulk_insert dates a first-placement move with no date and
 * the placement preview rows carry the batch and place names for the Approve card (patch).
 * 0.11.0 (signup hardening, 069 held): Start, turns and every upload / draft action also need a confirmed
 * email and a complete (or grandfathered) profile, 403 email-unconfirmed / profile-incomplete; sessions
 * and setup report profile_gate (minor). Only once 069 is released; while held, nothing changes.
 * 0.12.0 (guided-setup 60-day window, 071 released): once 71 is released, a new session lasts 60 days and
 * extend is capped at 60 days from the start. Before that release, start stays 7 days and extend stays
 * capped at 30 (minor). The deployed function uses the released length only after it is redeployed.
 */
export const ONBOARDING_FUNCTION_VERSION = '0.12.0';
/** The session conversation's build_stamp. */
export const ONBOARDING_BUILD_STAMP = `${ONBOARDING_RUNTIME}-fn@${ONBOARDING_FUNCTION_VERSION}`;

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

/** §15 ruling 1h: the keys GTHO_ONBOARDING_LIMITS must carry (Phase 2 may add more; extra keys are ignored). */
export const ONBOARDING_LIMIT_KEYS = Object.freeze(['rateRequests', 'rateWindowSeconds', 'sessionRequests', 'monthlyRequestStop']);
const MAX_LIMIT = 2_147_483_647;

/** The limits JSON as a frozen object of positive integers, or null when missing or invalid. */
export function parseOnboardingLimits(value) {
  if (!present(value)) return null;
  let parsed;
  try { parsed = JSON.parse(value); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out = {};
  for (const key of ONBOARDING_LIMIT_KEYS) {
    const n = parsed[key];
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) return null;
    out[key] = n;
  }
  return Object.freeze(out);
}

/**
 * #437 PR D Phase 2 D3a (brief §4.11, Design ruling 11): the OPTIONAL upload keys in
 * GTHO_ONBOARDING_LIMITS. No default in code: a missing or invalid key turns uploads off and never
 * touches the four keys above. Image and PDF keys arrive with D3b and D3c.
 */
export const UPLOAD_LIMIT_KEYS = Object.freeze(['uploadFilesPerSession', 'spreadsheetRows']);
/** Design sanity caps (code constants, brief §4.1 and ruling 14): not secrets. */
export const UPLOAD_SANITY_CAPS = Object.freeze({
  columns: 60,
  browserReadBytes: 10 * 1024 * 1024,
  rowsJsonBytes: 4 * 1024 * 1024,
  bucketObjectBytes: 8 * 1024 * 1024,
  cellChars: 500,
  /** The hard row ceiling the server accepts whatever the secret says (§9 item 7). */
  maxSpreadsheetRows: 2000,
});

/** The upload limit keys as a frozen object of positive integers, or null (uploads off). */
export function parseUploadLimits(value) {
  if (!present(value)) return null;
  let parsed;
  try { parsed = JSON.parse(value); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out = {};
  for (const key of UPLOAD_LIMIT_KEYS) {
    const n = parsed[key];
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) return null;
    out[key] = n;
  }
  if (out.spreadsheetRows > UPLOAD_SANITY_CAPS.maxSpreadsheetRows) return null;
  return Object.freeze(out);
}

/**
 * Ruling 11: uploads need the farm on BOTH GTHO_ONBOARDING_OPERATIONS and
 * GTHO_ONBOARDING_UPLOAD_OPERATIONS, the owner role, and valid upload limit keys. A missing,
 * blank or invalid upload allowlist is uploads off (never open, never a 503).
 */
export function uploadAllowed(config, operationId, caller) {
  if (caller?.role !== 'owner' || !config?.uploadLimits) return false;
  return allowlisted(config.operations, operationId) && allowlisted(config.uploadOperations, operationId);
}

/** §15 ruling 2d: the model-loop settings, or the NAME of the first one missing or invalid. */
export function readGuidedAssistant(env = {}) {
  if (!present(env.GTHO_ONBOARDING_XAI_API_KEY)) return { ok: false, reason: 'missing:GTHO_ONBOARDING_XAI_API_KEY' };
  if (!present(env.GTHO_ONBOARDING_XAI_TEXT_MODEL)) return { ok: false, reason: 'missing:GTHO_ONBOARDING_XAI_TEXT_MODEL' };
  if (!pinnedModel(env.GTHO_ONBOARDING_XAI_TEXT_MODEL)) return { ok: false, reason: 'invalid:GTHO_ONBOARDING_XAI_TEXT_MODEL' };
  if (!present(env.GTHO_ONBOARDING_LIMITS)) return { ok: false, reason: 'missing:GTHO_ONBOARDING_LIMITS' };
  const limits = parseOnboardingLimits(env.GTHO_ONBOARDING_LIMITS);
  if (!limits) return { ok: false, reason: 'invalid:GTHO_ONBOARDING_LIMITS' };
  return {
    ok: true,
    assistant: Object.freeze({ apiKey: env.GTHO_ONBOARDING_XAI_API_KEY.trim(), textModel: env.GTHO_ONBOARDING_XAI_TEXT_MODEL.trim(), limits }),
  };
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
  const guided = readGuidedAssistant(env);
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
      // §15 ruling 2d: null = closed (setup-assistant-paused); guidedReason names the setting only.
      assistant: guided.ok ? guided.assistant : null,
      guidedReason: guided.ok ? null : guided.reason,
      // D3a (ruling 11): null = uploads off. Invalid values never fail the function.
      uploadOperations: parseIdAllowlist(env.GTHO_ONBOARDING_UPLOAD_OPERATIONS) ?? Object.freeze([]),
      uploadLimits: parseUploadLimits(env.GTHO_ONBOARDING_LIMITS),
    }),
  };
}

/** App origins for the unconfigured 503 (so the browser still gets a CORS answer and falls back). */
export function readOnboardingOrigins(env = {}) {
  const origins = present(env.GTHO_ONBOARDING_ORIGINS) ? list(env.GTHO_ONBOARDING_ORIGINS) : [];
  return origins.length && origins.every(validOrigin) ? Object.freeze(origins) : Object.freeze([]);
}
