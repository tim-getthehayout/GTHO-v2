/**
 * @file #437 PR B P2b (#555) — owner-only provisioning for the approve page, GO-A′ claim-first.
 * Brief: BOT_CONNECTOR_PR_B_2026-12-04.md §5.1; 060 §3.4; spike #550 (comments 2657 / 2661).
 *
 * Only the accepted OWNER of the farm may call this (admins, team members, bots, other farms'
 * owners and signed-out callers are refused). It creates the bot login and mints a session for
 * it; ONLY that bot session calls the OAuth get/approve endpoints — the owner's token is used
 * for nothing but identifying the caller. The minted session is signed out before returning.
 * No password or token is returned, logged or stored. `authorization_id` is never audited.
 */
import { json, readJson, httpError } from '../../assistant/server/http.js';
import { createAdminClient, RestError } from './rest.js';
import { resolveCaller, UUID } from './owner-auth.js';
import { revokeBotAuth } from './auth-revoke.js';
import { BOT_EMAIL_DOMAIN, DEFAULT_LABEL } from './config.js';

const AUTHORIZATION_ID = /^[A-Za-z0-9_-]{8,128}$/;
const KIND = 'farm_assistant'; // the onboarding kind is created in PR D
const ACCESS_LEVELS = Object.freeze(['look_only', 'can_save']);
const HUMAN_ROLES = Object.freeze(['owner', 'admin', 'team_member']);

export function normalizeLabel(value) {
  const label = (value === undefined || value === null ? DEFAULT_LABEL : String(value)).replace(/\s+/g, ' ').trim();
  if (label.length < 1 || label.length > 60) throw httpError(400, 'label-invalid');
  return label;
}

/** Missing or empty fails safe to look_only (Q-C5 A). An explicit bad value is refused. */
export function normalizeAccessLevel(value) {
  if (value === undefined || value === null || value === '') return 'look_only';
  if (!ACCESS_LEVELS.includes(value)) throw httpError(400, 'access-invalid');
  return value;
}

/** Farm-assistant connections must name an accepted human member of this farm (Q-C6 A). */
export async function requireFarmMember(admin, operationId, memberUserId) {
  if (typeof memberUserId !== 'string' || !UUID.test(memberUserId)) throw httpError(400, 'member-required');
  const [row] = await admin.select('operation_members', new URLSearchParams({
    select: 'user_id,role,accepted_at',
    operation_id: `eq.${operationId}`,
    user_id: `eq.${memberUserId}`,
    accepted_at: 'not.is.null',
  }));
  if (!row || !HUMAN_ROLES.includes(row.role)) throw httpError(400, 'member-invalid');
  return row;
}

const clientIdOf = (details) => details?.client?.client_id ?? details?.client?.id ?? details?.client_id ?? null;
const redirectOf = (reply) => reply?.redirect_url ?? reply?.redirect_to ?? null;

/**
 * @param {{config: object, fetch: typeof fetch, randomUUID?: () => string, now?: () => Date,
 *          log?: (entry: object) => void}} deps
 */
export function createProvisionHandler({ config, fetch: fetchFn, randomUUID = () => crypto.randomUUID(), now = () => new Date(), log = () => {} }) {
  const admin = createAdminClient({ fetch: fetchFn, supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, serviceKey: config.serviceKey });
  const audit = (row) => admin.insert('connector_audit_events', { detail: {}, ...row });

  async function provision(request) {
    if (request.method !== 'POST') throw httpError(405, 'method-not-allowed');
    const body = await readJson(request, 4096);
    const operationId = body?.operation_id;
    const caller = await resolveCaller(admin, request, operationId);
    if (caller.role !== 'owner') {
      // An admin / team member of this farm is audited; a stranger to the farm is not.
      if (caller.role) {
        await audit({ operation_id: operationId, actor_user_id: caller.user.id, action: 'refused', detail: { reason: 'owner-required', role: caller.role } });
      }
      throw httpError(403, 'owner-required');
    }
    const authorizationId = body?.authorization_id;
    if (typeof authorizationId !== 'string' || !AUTHORIZATION_ID.test(authorizationId)) throw httpError(400, 'authorization-required');
    const label = normalizeLabel(body?.label);
    const accessLevel = normalizeAccessLevel(body?.access_level);
    const member = await requireFarmMember(admin, operationId, body?.member_user_id);

    const active = await admin.select('connector_connections', new URLSearchParams({
      select: 'id,kind,label', operation_id: `eq.${operationId}`, revoked_at: 'is.null',
    }));
    if (active.some((c) => c.label.trim().toLowerCase() === label.toLowerCase())) throw httpError(409, 'label-taken');
    // 061 drops connector_connections_farm_assistant_unique (Tim t1979s7875): several active Farm
    // Assistants per farm are allowed. Labels stay unique (060 connector_connections_label_unique).

    // 060 §3.4: the connection id comes first so the email can carry it.
    const connectionId = randomUUID();
    const botEmail = `bot-${connectionId}@${BOT_EMAIL_DOMAIN}`;
    const created = await admin.createUser({
      email: botEmail,
      email_confirm: true,
      app_metadata: { gtho_bot: true, connection_id: connectionId, operation_id: operationId },
      user_metadata: { display_name: label },
    });
    const botUserId = created?.id ?? created?.user?.id;
    if (!botUserId) throw httpError(502, 'bot-login-failed');

    let botToken = null;
    let stage = 'mint';
    let connectionRow = false;
    let memberRow = false;
    let client = null;
    let oauthClientId = null;
    try {
      const minted = await admin.mintSession(botEmail);
      botToken = minted.accessToken;
      if (minted.userId && minted.userId !== botUserId) throw httpError(502, 'mint-mismatch');
      // Claim at once: the first session to read the authorization binds it (GO-A′).
      stage = 'claim';
      const details = await admin.getAuthorization(botToken, authorizationId);
      oauthClientId = clientIdOf(details);
      client = oauthClientId ? config.clients.get(oauthClientId) ?? null : null;
      if (!client) {
        stage = 'client';
        try { await admin.consent(botToken, authorizationId, 'deny'); } catch { /* the authorization expires anyway */ }
        throw httpError(403, 'client-not-allowed');
      }
      stage = 'connection';
      await admin.insert('connector_connections', {
        id: connectionId, operation_id: operationId, kind: KIND, bot_user_id: botUserId,
        oauth_client_id: oauthClientId, client, label, created_by: caller.user.id,
        access_level: accessLevel, member_user_id: member.user_id,
      });
      connectionRow = true;
      stage = 'member';
      await admin.insert('operation_members', {
        operation_id: operationId, user_id: botUserId, role: 'bot', display_name: label, email: botEmail,
        accepted_at: now().toISOString(),
      });
      memberRow = true;
      stage = 'audit';
      await audit({ operation_id: operationId, connection_id: connectionId, actor_user_id: caller.user.id, action: 'provision', client, oauth_client_id: oauthClientId, detail: { kind: KIND, label, access_level: accessLevel, member_user_id: member.user_id } });
      stage = 'approve';
      const approved = await admin.consent(botToken, authorizationId, 'approve');
      const redirectUrl = redirectOf(approved);
      if (!redirectUrl) throw httpError(502, 'approve-no-redirect');
      await audit({ operation_id: operationId, connection_id: connectionId, actor_user_id: caller.user.id, action: 'approve', client, oauth_client_id: oauthClientId, detail: {} });
      return json({ redirect_url: redirectUrl, label });
    } catch (err) {
      // Nothing half-made stays usable: end the connection, drop the bot member row, ban the login.
      const revokedAt = now().toISOString();
      if (connectionRow) {
        await admin.update('connector_connections', new URLSearchParams({ id: `eq.${connectionId}`, revoked_at: 'is.null' }), {
          revoked_at: revokedAt, revoke_reason: 'disconnect', revoked_by: caller.user.id, updated_at: revokedAt,
        }).catch(() => {});
      }
      if (memberRow) {
        await admin.remove('operation_members', new URLSearchParams({ operation_id: `eq.${operationId}`, user_id: `eq.${botUserId}`, role: 'eq.bot' })).catch(() => {});
      }
      // Sign the minted session out before the ban, so the mint is never left live.
      if (botToken) { await admin.logout(botToken, 'local').catch(() => {}); botToken = null; }
      const revoke = await revokeBotAuth(admin, { botUserId, botEmail: null });
      if (connectionRow && revoke.banned) {
        await admin.update('connector_connections', new URLSearchParams({ id: `eq.${connectionId}` }), { auth_revoked_at: now().toISOString() }).catch(() => {});
      }
      await audit({
        operation_id: operationId, connection_id: connectionRow ? connectionId : null, actor_user_id: caller.user.id,
        action: 'approve_failed', client, oauth_client_id: oauthClientId,
        detail: { stage, bot_user_id: botUserId, auth_revoked: revoke.banned, error: err?.code ?? (err instanceof RestError ? `http-${err.status}` : 'error') },
      }).catch(() => {});
      log({ type: 'connector-provision-failed', stage, status: err?.status ?? null });
      if (err?.status && err.code && !(err instanceof RestError)) throw err;
      if (stage === 'claim') throw httpError(409, 'authorization-unavailable');
      if (stage === 'connection' && err instanceof RestError && err.status === 409) throw httpError(409, 'label-taken');
      throw httpError(502, 'connect-failed');
    } finally {
      // GO-A′: the minted bot session never outlives this request.
      if (botToken) await admin.logout(botToken, 'local').catch(() => {});
    }
  }

  return async (request) => {
    try {
      return await provision(request);
    } catch (err) {
      if (err?.status && err.code && !(err instanceof RestError)) return json({ error: err.code }, err.status);
      log({ type: 'connector-provision-error', status: err?.status ?? null });
      return json({ error: 'connect-failed' }, 502);
    }
  };
}
