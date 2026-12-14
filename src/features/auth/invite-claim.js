/**
 * @file Invite claim logic — CP-66.
 * Handles both token-based (shareable link) and email-based (v1 parity) claim paths.
 */

import { supabase } from '../../data/supabase-client.js';
import { logger } from '../../utils/logger.js';
import { passwordResetRedirectTo } from './recovery.js';

const INVITE_UUID = /^[0-9a-f-]{36}$/i;
/** Signup hardening §9: the query parameter that carries an invite through the confirmation email. */
export const INVITE_QUERY_PARAM = 'invite';

/**
 * The invite token carried by a URL's query (?invite={uuid}), or null. Signup hardening §9: the
 * confirmation email returns to emailRedirectTo with the invite in the query, which survives the email
 * being opened in another tab or browser (the #invite hash and sessionStorage do not).
 * @param {string} href
 * @returns {string|null}
 */
export function readInviteFromSearch(href) {
  try {
    const value = new URL(href).searchParams.get(INVITE_QUERY_PARAM);
    return value && INVITE_UUID.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** The href without the invite query parameter (the hash, e.g. implicit-grant tokens, is kept). */
export function hrefWithoutInviteSearch(href) {
  try {
    const url = new URL(href);
    if (!url.searchParams.has(INVITE_QUERY_PARAM)) return href;
    url.searchParams.delete(INVITE_QUERY_PARAM);
    return url.href;
  } catch {
    return href;
  }
}

/**
 * Signup hardening §9: emailRedirectTo for a signup that came from an invite link — the app's base URL
 * (as for password reset) with ?invite=<token>. The URL must be on the Supabase redirect allow-list (R3);
 * if it is not, Supabase returns to the Site URL and the email-match claim still applies.
 * @param {string} token
 * @param {string} [origin]
 * @returns {string|undefined} undefined for no / malformed token (a plain signup sends none)
 */
export function signupRedirectTo(token, origin) {
  if (typeof token !== 'string' || !INVITE_UUID.test(token)) return undefined;
  const url = new URL(passwordResetRedirectTo(origin));
  url.searchParams.set(INVITE_QUERY_PARAM, token);
  return url.href;
}

/**
 * Extract an invite token from the current URL: the #invite={uuid} hash (the shareable link), else the
 * ?invite={uuid} query (the confirmation email's return, signup hardening §9).
 * @returns {string|null}
 */
export function extractInviteToken() {
  const hash = window.location.hash || '';
  const match = hash.match(/^#invite=([0-9a-f-]{36})$/i);
  if (match) return match[1];
  return readInviteFromSearch(window.location.href);
}

/**
 * Clear the invite (hash or query) from the URL without triggering a navigation.
 */
export function clearInviteHash() {
  if (window.location.hash.startsWith('#invite=')) {
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  const cleaned = hrefWithoutInviteSearch(window.location.href);
  if (cleaned !== window.location.href) history.replaceState(null, '', cleaned);
}

/**
 * Signup hardening §9 / test 7: claim an invite on arrival. By token first; when the token is invalid or
 * already used, fall back to the email-match claim (only a confirmed address can match). Returns
 * 'joined' (token), 'already' (was a member), 'email-match' (joined by email) or 'invalid' (neither; the
 * caller shows the invalid-invite message, then the new-farm wizard).
 * @param {string} token
 * @param {{id: string, email?: string}} user
 * @param {{before?: object, lookup?: Function, byToken?: Function, byEmail?: Function}} [deps] before: the
 *   membership already read by the caller (boot reads it first to refuse a bot login)
 * @returns {Promise<{outcome: 'joined'|'already'|'email-match'|'invalid', membership: object}>}
 */
export async function claimInviteOnArrival(token, user, deps = {}) {
  const lookup = deps.lookup ?? lookupOperationMembership;
  const byToken = deps.byToken ?? claimInviteByToken;
  const byEmail = deps.byEmail ?? claimPendingInviteByEmail;
  const before = deps.before ?? await lookup(user.id);
  const result = await byToken(token, user.id);
  if (result?.success) return { outcome: 'joined', membership: before };
  if (before?.status === 'member') return { outcome: 'already', membership: before };
  if (before?.status === 'none' && user.email && await byEmail(user.email, user.id)) {
    const after = await lookup(user.id);
    if (after?.status === 'member') return { outcome: 'email-match', membership: after };
  }
  return { outcome: 'invalid', membership: before };
}

/**
 * Claim an invite by token (primary path — shareable link).
 * @param {string} token
 * @param {string} userId
 * @returns {Promise<{ success: boolean, error?: string }>}
 */
export async function claimInviteByToken(token, userId) {
  if (!supabase) return { success: false, error: 'Supabase not configured' };

  try {
    const { error } = await supabase.rpc('claim_invite_by_token', {
      p_token: token,
      p_user_id: userId,
    });

    if (error) {
      logger.error('invite', 'claim_invite_by_token failed', { error: error.message });
      return { success: false, error: error.message };
    }

    // Verify the claim succeeded by checking if the user now has a membership
    const { data } = await supabase
      .from('operation_members')
      .select('operation_id')
      .eq('user_id', userId)
      .limit(1);

    if (data && data.length > 0) {
      logger.info('invite', 'invite claimed by token', { userId });
      return { success: true };
    }

    // Token was invalid or already claimed
    return { success: false, error: 'invalid_token' };
  } catch (err) {
    logger.error('invite', 'claim exception', { error: err.message });
    return { success: false, error: err.message };
  }
}

/**
 * Claim a pending invite by email match (v1 parity fallback).
 * Called after sign-in when user has no operation.
 * @param {string} email
 * @param {string} userId
 * @returns {Promise<boolean>} true if an invite was claimed
 */
export async function claimPendingInviteByEmail(email, userId) {
  if (!supabase || !email) return false;

  try {
    const { error } = await supabase.rpc('claim_pending_invite', {
      p_email: email,
      p_user_id: userId,
    });

    if (error) {
      logger.warn('invite', 'claim_pending_invite failed', { error: error.message });
      return false;
    }

    // Check if we now have a membership
    const { data } = await supabase
      .from('operation_members')
      .select('operation_id')
      .eq('user_id', userId)
      .limit(1);

    if (data && data.length > 0) {
      logger.info('invite', 'invite claimed by email', { email });
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Check if the current user already has a membership in any operation.
 * A lookup error is not "no operation" — use lookupOperationMembership for the boot gate.
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
export async function userHasOperation(userId) {
  const result = await lookupOperationMembership(userId);
  return result.status === 'member';
}

/**
 * Membership lookup that does not collapse errors into "no operation".
 * @param {string} userId
 * `role` is returned so boot can refuse a connected-assistant login (#437 / #552).
 * @returns {Promise<{ status: 'member'|'none'|'error', operationId?: string, role?: string, error?: string }>}
 */
export async function lookupOperationMembership(userId) {
  if (!supabase) return { status: 'error', error: 'Supabase not configured' };
  if (!userId) return { status: 'error', error: 'No user' };

  try {
    const { data, error } = await supabase
      .from('operation_members')
      .select('operation_id, role')
      .eq('user_id', userId)
      .limit(1);

    if (error) {
      logger.warn('invite', 'membership lookup failed', { error: error.message });
      return { status: 'error', error: error.message };
    }
    if (data && data.length > 0) {
      return { status: 'member', operationId: data[0].operation_id, role: data[0].role };
    }
    return { status: 'none' };
  } catch (err) {
    logger.warn('invite', 'membership lookup exception', { error: err.message });
    return { status: 'error', error: err.message };
  }
}

/**
 * Get the operation name for a token (for welcome message).
 * @param {string} token
 * @returns {Promise<string|null>}
 */
export async function getOperationNameForToken(token) {
  if (!supabase) return null;
  const { data } = await supabase
    .from('operation_members')
    .select('operation_id')
    .eq('invite_token', token)
    .single();
  if (!data) return null;
  const { data: op } = await supabase
    .from('operations')
    .select('name')
    .eq('id', data.operation_id)
    .single();
  return op?.name || null;
}
