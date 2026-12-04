/**
 * @file #437 PR B P2c — 060 §8.3 Auth revoke for a bot login: Auth admin PUT with
 * `ban_duration` (never `banned_until`, which Auth ignores — spike #550), then a best-effort
 * global sign-out. Bot auth users are never deleted.
 */
import { BAN_DURATION } from './config.js';

/**
 * @returns {Promise<{banned: boolean, signedOut: boolean}>} banned=false leaves auth_revoked_at null.
 */
export async function revokeBotAuth(admin, { botUserId, botEmail }) {
  try {
    await admin.updateUser(botUserId, { ban_duration: BAN_DURATION });
  } catch {
    return { banned: false, signedOut: false };
  }
  // Best effort: a global sign-out needs a session of that user. Auth may refuse to mint one for
  // a banned user; the ban already stops refresh (user_banned) and /user (403), and the
  // membership is gone, so a failure here is not an error.
  let signedOut = false;
  if (botEmail) {
    try {
      const { accessToken } = await admin.mintSession(botEmail);
      await admin.logout(accessToken, 'global');
      signedOut = true;
    } catch { /* best effort */ }
  }
  return { banned: true, signedOut };
}
