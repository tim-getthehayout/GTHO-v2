/**
 * @file Signup hardening (Refs OI-0342; brief design-scratch/SIGNUP_HARDENING_2026-12-14.md §6) — the
 * email + profile gate on guided setup and uploads in gtho-onboarding, beside the allowlists (never in
 * place of them). Reads only the verified Auth user (resolveCaller's GET /auth/v1/user: email_confirmed_at)
 * and the caller's own user_profiles row through the service role; nothing the browser sends counts.
 * Off until 069 is released (isUserProfilesReleased): before that it answers null and reads nothing.
 */
import { httpError } from '../../assistant/server/http.js';
import { profileGateCause, GATE_CHECK_FAILED } from '../../profile/profile-rules.js';

export const PROFILE_GATE_COLUMNS = 'user_id,full_name,country,region,how_heard,how_heard_other,intended_use,herd_size_band,profile_completed_at,grandfathered';

/**
 * @param {{admin: {select: Function}, released: boolean}} deps
 * @returns {{cause: (caller: object) => Promise<string|null>, require: (caller: object) => Promise<void>}}
 */
export function createProfileGate({ admin, released }) {
  /** null when the caller may use guided setup and uploads; else the refusal code. */
  async function cause(caller) {
    if (!released) return null;
    const userId = caller?.user?.id;
    if (!userId) return GATE_CHECK_FAILED;
    let rows;
    try {
      rows = await admin.select('user_profiles', new URLSearchParams({ select: PROFILE_GATE_COLUMNS, user_id: 'eq.' + userId, limit: '1' }));
    } catch {
      return GATE_CHECK_FAILED;
    }
    if (!Array.isArray(rows)) return GATE_CHECK_FAILED;
    return profileGateCause(caller.user, rows[0] ?? null, caller.role);
  }

  /** §6.2: 403 email-unconfirmed / profile-incomplete; 503 profile-check-failed when it cannot tell. */
  async function require(caller) {
    const code = await cause(caller);
    if (!code) return;
    throw httpError(code === GATE_CHECK_FAILED ? 503 : 403, code);
  }

  return { cause, require };
}
