/* global btoa, atob */
/**
 * @file #437 PR D D1b — the per-request hosted login (brief ONBOARDING_PR_D_2026-12-06.md §3.3 and
 * §12 ruling 1, Option 1). Each request mints a short-lived session for the session's bot login
 * through the ONE internal OAuth client so the token carries a `client_id` (connector_caller
 * refuses a magic-link token as wrong-client): service-role magic link → authorize (PKCE S256) →
 * the bot claims and approves its own authorization (auto-approved after the first consent) →
 * code exchange → the magic-link session is signed out. The OAuth session is signed out when the
 * request ends. No token is stored, returned, logged or audited.
 */
import { createBotDb, RestError } from '../../connector/server/rest.js';
import { botEmailOf } from '../../connector/server/bot-login.js';

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

/** The `sub` of a JWT access token, or null. The token is not trusted for anything else here. */
export function tokenSubject(token) {
  try {
    const part = String(token).split('.')[1];
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4));
    const sub = JSON.parse(json)?.sub;
    return typeof sub === 'string' && sub ? sub : null;
  } catch {
    return null;
  }
}

async function pkcePair(random) {
  const verifier = b64url(random(32));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: b64url(digest) };
}

/**
 * Mints the hosted login's OAuth session. Returns { accessToken, userId, magicUserId }: userId is
 * the OAuth token's own user (its `sub`, or the token reply's user id), magicUserId the user the
 * magic link verified. The redirect must carry the same `state` that was sent.
 * @param {ReturnType<import('../../connector/server/rest.js').createAdminClient>} admin
 */
export async function mintHostedToken(admin, { email, clientId, redirectUri, random = randomBytes }) {
  const magic = await admin.mintSession(email);
  try {
    const { verifier, challenge } = await pkcePair(random);
    const state = b64url(random(12));
    const authorizationId = await admin.oauthAuthorize(new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state,
      code_challenge: challenge, code_challenge_method: 'S256', scope: 'openid',
    }));
    // The first claim reads the authorization; after the first consent for this user and client
    // Auth answers the claim with the redirect itself (auto-approve, S0 §12).
    const claimed = await admin.getAuthorization(magic.accessToken, authorizationId);
    const reply = claimed?.redirect_url || claimed?.redirect_to
      ? claimed
      : await admin.consent(magic.accessToken, authorizationId, 'approve');
    let code = null;
    try {
      const url = new URL(reply?.redirect_url ?? reply?.redirect_to);
      if (url.searchParams.get('state') !== state) throw new Error('state');
      code = url.searchParams.get('code');
    } catch { code = null; }
    if (!code) throw new RestError(502, { message: 'hosted-mint-no-code' });
    const tokens = await admin.oauthToken({
      grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier,
    });
    if (!tokens?.access_token) throw new RestError(502, { message: 'hosted-mint-no-token' });
    return {
      accessToken: tokens.access_token,
      userId: tokenSubject(tokens.access_token) ?? tokens.user?.id ?? null,
      magicUserId: magic.userId ?? null,
    };
  } finally {
    await admin.logout(magic.accessToken, 'local').catch(() => {});
  }
}

/**
 * Runs `work(db)` as the session's farm-pinned hosted login (I4: RLS is the wall; never the
 * service role for farm data) and always signs that session out afterwards.
 * @param {{admin: object, config: object, fetch: typeof fetch}} deps
 * @param {{connection_id: string, bot_user_id: string}} session
 */
export async function withHostedDb({ admin, config, fetch: fetchFn, random }, session, work) {
  const minted = await mintHostedToken(admin, {
    email: botEmailOf(session.connection_id), clientId: config.oauthClientId, redirectUri: config.oauthRedirectUri, random,
  });
  try {
    // Fail closed (Design N1): both the magic-link user and the OAuth token's user must be this
    // session's bot login. connector_caller() still pins by connection; this is defense in depth.
    if (!minted.userId || minted.userId !== session.bot_user_id || minted.magicUserId !== session.bot_user_id) {
      throw new RestError(502, { message: 'hosted-mint-mismatch' });
    }
    const db = createBotDb({ fetch: fetchFn, supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, gateKey: config.gateKey, token: minted.accessToken });
    return await work(db);
  } finally {
    await admin.logout(minted.accessToken, 'local').catch(() => {});
  }
}
