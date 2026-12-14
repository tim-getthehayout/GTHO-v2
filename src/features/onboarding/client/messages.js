/**
 * @file #437 PR D D1b-2 slice 4 — plain words for the guided chat's codes (brief §15 ruling 1g,
 * §16 ruling 5). The farmer never sees a code: each maps to an onboarding.guided.* key, and
 * anything unknown gets the generic line.
 */

/** done.paused reasons (§16 ruling 5). */
export const PAUSED_KEYS = Object.freeze({
  tool_rounds_exhausted: 'onboarding.guided.paused.toolRounds',
  output_budget_exhausted: 'onboarding.guided.paused.output',
  context_budget_exhausted: 'onboarding.guided.paused.context',
});

/** Refusals the function answers before or instead of a stream, and stream `error` codes. */
export const ERROR_KEYS = Object.freeze({
  'onboarding-limit-rate': 'onboarding.guided.error.limitRate',
  'onboarding-limit-session': 'onboarding.guided.error.limitSession',
  'guided-setup-monthly-stop': 'onboarding.guided.error.monthlyStop',
  'setup-assistant-paused': 'onboarding.guided.error.assistantPaused',
  'onboarding-paused': 'onboarding.guided.error.assistantPaused',
  'turn-in-progress': 'onboarding.guided.error.turnInProgress',
  'text-too-long': 'onboarding.guided.error.textTooLong',
  'text-required': 'onboarding.guided.error.textRequired',
  'onboarding-session-ended': 'onboarding.guided.error.sessionEnded',
  'no-active-session': 'onboarding.guided.error.sessionEnded',
  'session-active': 'onboarding.guided.error.sessionActive',
  'extend-limit': 'onboarding.guided.error.extendLimit',
  'owner-required': 'onboarding.guided.error.ownerOnly',
  'turn-timeout': 'onboarding.guided.error.turnTimeout',
  'provider-timeout': 'onboarding.guided.error.turnTimeout',
  'provider-busy': 'onboarding.guided.error.busy',
  'section-not-offered': 'onboarding.guided.error.sectionNotOffered',
  'farm-settings-unavailable': 'onboarding.guided.error.farmSettingsUnavailable',
  // Slice 5: each of these has its own line, never the generic one.
  'restore-in-progress': 'onboarding.guided.error.restoreInProgress',
  'session-changed': 'onboarding.guided.error.sessionChanged',
  'hosted-login-failed': 'onboarding.guided.error.hostedLoginFailed',
  // Signup hardening §6.2: the gate's refusals (the gate card normally shows first).
  'email-unconfirmed': 'profile.gate.emailUnconfirmed',
  'profile-incomplete': 'profile.gate.profileIncomplete',
  'profile-check-failed': 'profile.gate.checkFailed',
});

export const GENERIC_ERROR_KEY = 'onboarding.guided.error.generic';

export const pausedKey = (reason) => PAUSED_KEYS[reason] ?? 'onboarding.guided.paused.generic';
export const errorKey = (code) => ERROR_KEYS[code] ?? GENERIC_ERROR_KEY;

/**
 * Slice 5: the codes an Approve or preview_page reply can carry in its `error` envelope (the
 * connector's commit path). The envelope's `message` is written for assistants and may name the
 * confirm token, so the card shows only these plain lines, never the message.
 */
export const APPROVE_ERROR_KEYS = Object.freeze({
  not_found: 'onboarding.guided.approveError.gone',
  preview_unavailable: 'onboarding.guided.approveError.gone', // preview_page: saved, expired or never existed
  token_expired: 'onboarding.guided.approveError.expired',
  token_used: 'onboarding.guided.approveError.used',
  token_mismatch: 'onboarding.guided.approveError.changed',
  conflict: 'onboarding.guided.approveError.changed',
  validation: 'onboarding.guided.approveError.refused',
  too_large: 'onboarding.guided.approveError.tooLarge',
  rate_limited: 'onboarding.guided.approveError.rateLimited',
  restore_in_progress: 'onboarding.guided.error.restoreInProgress',
  onboarding_session_ended: 'onboarding.guided.error.sessionEnded',
});

export const APPROVE_GENERIC_ERROR_KEY = 'onboarding.guided.approveError.generic';

/** An Approve or preview_page envelope code to its plain line (internal, look_only, refused … get the generic one). */
export const approveErrorKey = (code) => APPROVE_ERROR_KEYS[code] ?? APPROVE_GENERIC_ERROR_KEY;
