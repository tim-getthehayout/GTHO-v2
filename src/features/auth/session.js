/** @file Session management — init, login, signup, logout via Supabase Auth */

import { supabase } from '../../data/supabase-client.js';
import { logger } from '../../utils/logger.js';
import { markPasswordRecovery, passwordResetRedirectTo } from './recovery.js';
import { clearLocalUserData } from '../../data/cache-scope.js';
import { disposeFirstLoadGate } from './first-load.js';

/** Error and event value for a refused connected-assistant login (#437 / #552). */
export const BOT_LOGIN_REFUSED = 'bot_login_refused';

/** @type {import('@supabase/supabase-js').User|null} */
let currentUser = null;

/** @type {Set<Function>} */
const listeners = new Set();

/** True after a bot login was refused and before the UI has shown the message. */
let botRefusalPending = false;

/**
 * #437 / #552: a connected assistant's login (migration 060 role `bot`) never opens
 * the app. Set by the connect step as `app_metadata.gtho_bot`, or seen on a pulled
 * membership row.
 * @param {{ app_metadata?: Record<string, unknown> }|null|undefined} user
 * @param {Array<{ role?: string }|null|undefined>} [memberships]
 * @returns {boolean}
 */
export function isBotLogin(user, memberships = []) {
  if (user?.app_metadata?.gtho_bot === true) return true;
  return (memberships || []).some((m) => m?.role === 'bot');
}

/**
 * Refuse a bot login: wipe this account's local data (the #478 scope wipe), sign
 * out, and remember to show `auth.botLoginRefused`.
 * @returns {Promise<void>}
 */
export async function refuseBotLogin() {
  botRefusalPending = true;
  clearLocalUserData();
  currentUser = null;
  if (supabase) {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      logger.warn('auth', 'Sign-out after a refused assistant login failed', { error: err.message });
    }
  }
  logger.warn('auth', 'Connected-assistant login refused');
}

/**
 * Whether the last login on this page was a refused bot login, so the login screen
 * keeps showing `auth.botLoginRefused`. Cleared when a person signs in.
 * @returns {boolean}
 */
export function wasBotLoginRefused() {
  return botRefusalPending;
}

/**
 * Get the current authenticated user.
 * @returns {import('@supabase/supabase-js').User|null}
 */
export function getUser() {
  return currentUser;
}

/**
 * Initialize session from existing Supabase session (page reload).
 * @returns {Promise<import('@supabase/supabase-js').User|null>}
 */
export async function initSession() {
  if (!supabase) return null;

  try {
    const { data: { session } } = await supabase.auth.getSession();
    currentUser = session?.user ?? null;
    if (isBotLogin(currentUser)) {
      await refuseBotLogin();
      return null;
    }
    if (currentUser) botRefusalPending = false;
    return currentUser;
  } catch (err) {
    logger.error('auth', 'Failed to init session', { error: err.message });
    return null;
  }
}

/**
 * Log in with email and password.
 * @param {string} email
 * @param {string} password
 * @param {{captchaToken?: string}} [captcha] the Turnstile token once captcha protection is on (R5)
 * @returns {Promise<{user: object|null, error: string|null}>}
 */
export async function login(email, password, captcha) {
  if (!supabase) {
    return { user: null, error: 'Supabase not configured' };
  }

  const { data, error } = await supabase.auth.signInWithPassword(withCaptcha({ email, password }, captcha));

  if (error) {
    logger.warn('auth', 'Login failed', { error: error.message });
    return { user: null, error: error.message };
  }

  if (isBotLogin(data.user)) {
    await refuseBotLogin();
    return { user: null, error: BOT_LOGIN_REFUSED };
  }

  botRefusalPending = false;
  currentUser = data.user;
  notifyListeners();
  return { user: data.user, error: null };
}

/**
 * Signup hardening (brief §3): add options only when there is something to send, so a plain call stays
 * exactly { email, password } as before.
 */
function withOptions(payload, options) {
  const clean = Object.fromEntries(Object.entries(options ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  return Object.keys(clean).length ? { ...payload, options: clean } : payload;
}
/** Supabase captcha protection (Turnstile, R5) applies to sign-in, sign-up and reset alike. */
function withCaptcha(payload, captcha) {
  return withOptions(payload, { captchaToken: captcha?.captchaToken });
}

/**
 * Sign up with email and password.
 * Signup hardening §3, §9: `data` (full_name, country, region) goes into the auth user's metadata so a
 * signup that never confirms still records what was claimed; `captchaToken` is the Turnstile token;
 * `emailRedirectTo` carries an invite through the confirmation email.
 * @param {string} email
 * @param {string} password
 * @param {{data?: object, captchaToken?: string, emailRedirectTo?: string}} [options]
 * @returns {Promise<{user: object|null, error: string|null, needsConfirmation: boolean}>}
 */
export async function signup(email, password, options = {}) {
  if (!supabase) {
    return { user: null, error: 'Supabase not configured', needsConfirmation: false };
  }

  const { data, error } = await supabase.auth.signUp(withOptions({ email, password }, {
    data: options.data, captchaToken: options.captchaToken, emailRedirectTo: options.emailRedirectTo,
  }));

  if (error) {
    logger.warn('auth', 'Signup failed', { error: error.message });
    return { user: null, error: error.message, needsConfirmation: false };
  }

  // Supabase may require email confirmation
  if (data.user && !data.session) {
    return { user: data.user, error: null, needsConfirmation: true };
  }

  currentUser = data.user;
  notifyListeners();
  return { user: data.user, error: null, needsConfirmation: false };
}

/**
 * Ask Supabase to email a password reset link.
 * Unknown addresses still resolve without an error (no account enumeration).
 * `redirectTo` is the current origin with no hash. The recovery link signs
 * the user in; the change-password form does not ask for the old password.
 *
 * @param {string} email
 * @returns {Promise<{ error: string|null }>}
 */
export async function requestPasswordReset(email, captcha) {
  if (!supabase) {
    return { error: 'Supabase not configured' };
  }

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: passwordResetRedirectTo(),
    ...(captcha?.captchaToken ? { captchaToken: captcha.captchaToken } : {}),
  });

  if (error) {
    logger.warn('auth', 'Password reset request failed', { error: error.message });
    return { error: error.message };
  }

  return { error: null };
}

/**
 * Signup hardening §6.2: send the signup confirmation email again (the "Resend confirmation email" button
 * on the guided-setup gate card). Unknown or already-confirmed addresses resolve without saying so.
 * @param {string} email
 * @param {{captchaToken?: string, emailRedirectTo?: string}} [options]
 * @returns {Promise<{ error: string|null }>}
 */
export async function resendConfirmation(email, options = {}) {
  if (!supabase) return { error: 'Supabase not configured' };
  if (!email) return { error: 'no-email' };
  const { error } = await supabase.auth.resend(withOptions({ type: 'signup', email }, {
    captchaToken: options.captchaToken, emailRedirectTo: options.emailRedirectTo,
  }));
  if (error) {
    logger.warn('auth', 'Resend confirmation failed', { error: error.message });
    return { error: error.message };
  }
  return { error: null };
}

/**
 * Exchange a recovery `token_hash` for a session.
 * auth-js emits `PASSWORD_RECOVERY` when `type` is `recovery`.
 *
 * @param {string} tokenHash
 * @returns {Promise<{ user: object|null, error: string|null }>}
 */
export async function verifyRecoveryOtp(tokenHash) {
  if (!supabase) {
    return { user: null, error: 'Supabase not configured' };
  }

  const { data, error } = await supabase.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'recovery',
  });

  if (error) {
    logger.warn('auth', 'Recovery verify failed', { error: error.message });
    return { user: null, error: error.message };
  }

  currentUser = data.session?.user ?? data.user ?? null;
  markPasswordRecovery();
  return { user: currentUser, error: null };
}

/**
 * Set a new password on the current session.
 * A recovery session is already signed in; this does not sign the user out.
 *
 * @param {string} password
 * @returns {Promise<{ user: object|null, error: string|null }>}
 */
export async function updatePassword(password) {
  if (!supabase) {
    return { user: null, error: 'Supabase not configured' };
  }

  const { data, error } = await supabase.auth.updateUser({ password });

  if (error) {
    logger.warn('auth', 'Password update failed', { error: error.message });
    return { user: null, error: error.message };
  }

  currentUser = data.user ?? currentUser;
  return { user: currentUser, error: null };
}

/**
 * Log out the current user.
 * @returns {Promise<void>}
 */
export async function logout() {
  // #478: wipe this account's local data first (store, gtho_v2_*, sync queue,
  // drafts, session keys; never sb-* auth keys) and drop in-flight pulls, so
  // nothing from it can show or flush under the next sign-in. The unsynced-
  // writes confirm (OI-0230) happens in the caller before this runs.
  disposeFirstLoadGate();
  clearLocalUserData();
  if (supabase) {
    await supabase.auth.signOut();
  }
  currentUser = null;
  notifyListeners();
}

/**
 * Listen for auth state changes (login/logout).
 * @param {Function} callback - (user: User|null, event?: string) => void
 * @returns {Function} unsubscribe
 */
export function onAuthChange(callback) {
  listeners.add(callback);

  // Also listen to Supabase auth state changes (token refresh, recovery, etc.)
  if (supabase) {
    supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user && isBotLogin(session.user)) {
        // #437 / #552: never hand a connected-assistant session to the app.
        refuseBotLogin().then(() => callback(null, BOT_LOGIN_REFUSED));
        return;
      }
      if (event === 'PASSWORD_RECOVERY') markPasswordRecovery();
      currentUser = session?.user ?? null;
      if (currentUser) botRefusalPending = false;
      callback(currentUser, event);
    });
  }

  return () => listeners.delete(callback);
}

function notifyListeners() {
  for (const cb of listeners) {
    cb(currentUser);
  }
}
