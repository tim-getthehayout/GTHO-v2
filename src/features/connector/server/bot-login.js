/**
 * @file #437 PR B / PR D — the bot login (Auth user) every connector connection runs as, shared by
 * `gtho-connector-provision` (farm assistant, GO-A′) and `gtho-onboarding` (hosted onboarding
 * login, brief ONBOARDING_PR_D_2026-12-06.md §3.3: "the mint logic is shared, not copied").
 * 060 §3.4: the connection id comes first so the login's email can carry it. No password is set
 * and nothing here returns, logs or stores a token.
 */
import { httpError } from '../../assistant/server/http.js';
import { BOT_EMAIL_DOMAIN } from './config.js';

/** The bot login's email for a connection (reserved TLD, never deliverable). */
export const botEmailOf = (connectionId) => `bot-${connectionId}@${BOT_EMAIL_DOMAIN}`;

/**
 * Creates the Auth user for a connection (service role). Returns { userId, email }.
 * @param {ReturnType<import('./rest.js').createAdminClient>} admin
 */
export async function createBotLogin(admin, { connectionId, operationId, label }) {
  const email = botEmailOf(connectionId);
  const created = await admin.createUser({
    email,
    email_confirm: true,
    app_metadata: { gtho_bot: true, connection_id: connectionId, operation_id: operationId },
    user_metadata: { display_name: label },
  });
  const userId = created?.id ?? created?.user?.id;
  if (!userId) throw httpError(502, 'bot-login-failed');
  return { userId, email };
}

/** The accepted `bot`-role member row that pins the login to one farm (060 §5.2). */
export function botMemberRow({ operationId, botUserId, label, email, acceptedAt }) {
  return { operation_id: operationId, user_id: botUserId, role: 'bot', display_name: label, email, accepted_at: acceptedAt };
}
