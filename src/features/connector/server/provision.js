/**
 * @file #437 PR B P2b (#555) + #653 — owner-only provisioning for the approve page, GO-A′ claim-first.
 * Briefs: BOT_CONNECTOR_PR_B_2026-12-04.md §5.1; CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md §2–§3;
 * 060 §3.4; spike #550 (comments 2657 / 2661).
 *
 * Only the accepted OWNER of the farm may call this (admins, team members, bots, other farms'
 * owners and signed-out callers are refused). It creates the bot login and mints a session for
 * it; ONLY that bot session calls the OAuth get/approve endpoints — the owner's token is used
 * for nothing but identifying the caller. Every minted session is signed out before returning.
 * No password or token is returned, logged or stored. `authorization_id` is never audited.
 *
 * #653: the owner's own Approve is the only client gate (no pre-registered client list). Two steps:
 *   POST {action:'inspect', operation_id, authorization_id, label, access_level, member_user_id}
 *     creates the bot login, claims the authorization as the bot, reads the declared client name
 *     and redirect host, derives the kind, checks the optional emergency deny list, stashes the
 *     pending state in the bot user's app_metadata (10 minutes), signs the mint out and returns
 *     { inspect_id, client_name, redirect_host, client }. It does NOT Auth-approve and inserts
 *     no connection or member row.
 *   POST {action:'approve'|'deny', operation_id, inspect_id}
 *     approve: remint as that bot, insert the rows, Auth-approve, audit, clear the pending state.
 *     deny / expired: remint, Auth-deny, ban the login, audit approve_failed; no connected row.
 */
import { json, readJson, httpError } from '../../assistant/server/http.js';
import { createAdminClient, RestError } from './rest.js';
import { resolveCaller, UUID } from './owner-auth.js';
import { revokeBotAuth } from './auth-revoke.js';
import { BOT_EMAIL_DOMAIN, DEFAULT_LABEL, clientKindFor, isClientDenied, redirectHostOf } from './config.js';

const AUTHORIZATION_ID = /^[A-Za-z0-9_-]{8,128}$/;
const KIND = 'farm_assistant'; // the onboarding kind is created in PR D
const ACCESS_LEVELS = Object.freeze(['look_only', 'can_save']);
const HUMAN_ROLES = Object.freeze(['owner', 'admin', 'team_member']);
/** Auth's authorization TTL; the pending approval expires with it (brief §3.2 item 3). */
const PENDING_TTL_MS = 10 * 60 * 1000;
const NAME_MAX = 80;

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
const firstString = (v) => (Array.isArray(v) ? v.find((x) => typeof x === 'string' && x.trim()) ?? null : null);

/** A self-declared client name, cleaned for display and audit (no control characters, capped). */
export function cleanClientName(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  return name || null;
}

/**
 * @param {{config: object, fetch: typeof fetch, randomUUID?: () => string, now?: () => Date,
 *          log?: (entry: object) => void}} deps
 */
export function createProvisionHandler({ config, fetch: fetchFn, randomUUID = () => crypto.randomUUID(), now = () => new Date(), log = () => {} }) {
  const admin = createAdminClient({ fetch: fetchFn, supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, serviceKey: config.serviceKey });
  const audit = (row) => admin.insert('connector_audit_events', { detail: {}, ...row });
  const botEmailOf = (connectionId) => `bot-${connectionId}@${BOT_EMAIL_DOMAIN}`;
  const botMetadata = (connectionId, operationId, pending) => ({ gtho_bot: true, connection_id: connectionId, operation_id: operationId, pending });

  /** The accepted owner of this farm, or a refusal (admins and team members are audited). */
  async function requireOwner(request, operationId) {
    const caller = await resolveCaller(admin, request, operationId);
    if (caller.role !== 'owner') {
      // An admin / team member of this farm is audited; a stranger to the farm is not.
      if (caller.role) {
        await audit({ operation_id: operationId, actor_user_id: caller.user.id, action: 'refused', detail: { reason: 'owner-required', role: caller.role } });
      }
      throw httpError(403, 'owner-required');
    }
    return caller;
  }

  async function assertLabelFree(operationId, label) {
    const active = await admin.select('connector_connections', new URLSearchParams({
      select: 'id,kind,label', operation_id: `eq.${operationId}`, revoked_at: 'is.null',
    }));
    if (active.some((c) => c.label.trim().toLowerCase() === label.toLowerCase())) throw httpError(409, 'label-taken');
    // 061 drops connector_connections_farm_assistant_unique (Tim t1979s7875): several active Farm
    // Assistants per farm are allowed. Labels stay unique (060 connector_connections_label_unique).
  }

  /**
   * Nothing half-made stays usable: end the connection, drop the bot member row, sign the minted
   * session out, ban the login, audit approve_failed. `ctx` carries what exists so far.
   */
  async function tearDown(ctx, errCode, auditExtra = {}) {
    const revokedAt = now().toISOString();
    if (ctx.connectionRow) {
      await admin.update('connector_connections', new URLSearchParams({ id: `eq.${ctx.connectionId}`, revoked_at: 'is.null' }), {
        revoked_at: revokedAt, revoke_reason: 'disconnect', revoked_by: ctx.caller.user.id, updated_at: revokedAt,
      }).catch(() => {});
    }
    if (ctx.memberRow) {
      await admin.remove('operation_members', new URLSearchParams({ operation_id: `eq.${ctx.operationId}`, user_id: `eq.${ctx.botUserId}`, role: 'eq.bot' })).catch(() => {});
    }
    // Sign the minted session out before the ban, so the mint is never left live.
    if (ctx.botToken) { await admin.logout(ctx.botToken, 'local').catch(() => {}); ctx.botToken = null; }
    const revoke = await revokeBotAuth(admin, { botUserId: ctx.botUserId, botEmail: null });
    if (ctx.connectionRow && revoke.banned) {
      await admin.update('connector_connections', new URLSearchParams({ id: `eq.${ctx.connectionId}` }), { auth_revoked_at: now().toISOString() }).catch(() => {});
    }
    await audit({
      operation_id: ctx.operationId, connection_id: ctx.connectionRow ? ctx.connectionId : null, actor_user_id: ctx.caller.user.id,
      action: 'approve_failed', client: ctx.client, oauth_client_id: ctx.oauthClientId,
      detail: { stage: ctx.stage, bot_user_id: ctx.botUserId, auth_revoked: revoke.banned, error: errCode, ...auditExtra },
    }).catch(() => {});
  }

  const errorCodeOf = (err) => err?.code ?? (err instanceof RestError ? `http-${err.status}` : 'error');

  /** A connection row for this login or connection id, if one already exists (active or revoked). */
  async function existingConnection(connectionId, botUserId, operationId) {
    const byId = await admin.select('connector_connections', new URLSearchParams({
      select: 'id,bot_user_id,revoked_at', id: `eq.${connectionId}`,
    }));
    if (byId[0]) return byId[0];
    const byBot = await admin.select('connector_connections', new URLSearchParams({
      select: 'id,bot_user_id,revoked_at', bot_user_id: `eq.${botUserId}`, operation_id: `eq.${operationId}`,
    }));
    return byBot[0] ?? null;
  }

  /** Losing Approve / late Deny or expiry against a finished connect: refuse cleanly, touch nothing. */
  function replayRefusal() {
    return httpError(409, 'authorization-unavailable');
  }

  /**
   * Re-check just before tearDown (comment 3933). A live row, or a failed lookup, is a replay:
   * skip tearDown so a concurrent Approve cannot leave a banned login. Throws 409
   * authorization-unavailable in those cases; returns when no row is found.
   */
  async function replayIfConnected(connectionId, botUserId, operationId) {
    let existing;
    try {
      existing = await existingConnection(connectionId, botUserId, operationId);
    } catch {
      throw replayRefusal();
    }
    if (existing) throw replayRefusal();
  }


  /** The HTTP error a failed step maps to (unchanged from PR B). */
  function failureOf(ctx, err) {
    if (err?.status && err.code && !(err instanceof RestError)) return err;
    if (ctx.stage === 'claim') return httpError(409, 'authorization-unavailable');
    if (ctx.stage === 'connection' && err instanceof RestError && err.status === 409) return httpError(409, 'label-taken');
    return httpError(502, 'connect-failed');
  }

  /** Step 1. Claim as the bot, read the declared client, stash the pending state. No Auth-approve. */
  async function inspect(request, body) {
    const operationId = body?.operation_id;
    const caller = await requireOwner(request, operationId);
    const authorizationId = body?.authorization_id;
    if (typeof authorizationId !== 'string' || !AUTHORIZATION_ID.test(authorizationId)) throw httpError(400, 'authorization-required');
    const label = normalizeLabel(body?.label);
    const accessLevel = normalizeAccessLevel(body?.access_level);
    const member = await requireFarmMember(admin, operationId, body?.member_user_id);
    await assertLabelFree(operationId, label);

    // 060 §3.4: the connection id comes first so the email can carry it.
    const connectionId = randomUUID();
    const botEmail = botEmailOf(connectionId);
    const created = await admin.createUser({
      email: botEmail,
      email_confirm: true,
      app_metadata: { gtho_bot: true, connection_id: connectionId, operation_id: operationId },
      user_metadata: { display_name: label },
    });
    const botUserId = created?.id ?? created?.user?.id;
    if (!botUserId) throw httpError(502, 'bot-login-failed');

    const ctx = { operationId, caller, connectionId, botUserId, botToken: null, stage: 'mint', connectionRow: false, memberRow: false, client: null, oauthClientId: null };
    try {
      const minted = await admin.mintSession(botEmail);
      ctx.botToken = minted.accessToken;
      if (minted.userId && minted.userId !== botUserId) throw httpError(502, 'mint-mismatch');
      // Claim at once: the first session to read the authorization binds it (GO-A′).
      ctx.stage = 'claim';
      const details = await admin.getAuthorization(ctx.botToken, authorizationId);
      ctx.stage = 'client';
      ctx.oauthClientId = clientIdOf(details);
      if (!ctx.oauthClientId) {
        try { await admin.consent(ctx.botToken, authorizationId, 'deny'); } catch { /* the authorization expires anyway */ }
        throw httpError(403, 'client-not-allowed');
      }
      // The declared name and redirect: from the authorization, else the registered client record.
      let clientName = cleanClientName(details?.client?.client_name ?? details?.client?.name ?? details?.client_name);
      let redirectUri = details?.redirect_uri ?? firstString(details?.client?.redirect_uris) ?? null;
      if (!clientName || !redirectUri) {
        const registered = await admin.getOAuthClient(ctx.oauthClientId).catch(() => null);
        clientName = clientName ?? cleanClientName(registered?.client_name ?? registered?.name);
        redirectUri = redirectUri ?? firstString(registered?.redirect_uris);
      }
      const host = redirectHostOf(redirectUri);
      ctx.client = clientKindFor(host, config.origins);
      if (isClientDenied(config.clientDeny, { clientId: ctx.oauthClientId, host })) {
        try { await admin.consent(ctx.botToken, authorizationId, 'deny'); } catch { /* the authorization expires anyway */ }
        throw httpError(403, 'client-not-allowed');
      }
      // The pending authorization lives only in the bot user's app_metadata (never a table, the
      // browser, a log or an audit row). The full object is written so Auth's merge-or-replace
      // behaviour cannot drop the bot markers.
      ctx.stage = 'pending';
      await admin.updateUser(botUserId, {
        app_metadata: botMetadata(connectionId, operationId, {
          authorization_id: authorizationId,
          expires_at: new Date(now().getTime() + PENDING_TTL_MS).toISOString(),
          owner_user_id: caller.user.id,
          label, access_level: accessLevel, member_user_id: member.user_id,
          client: ctx.client, oauth_client_id: ctx.oauthClientId, client_name: clientName, redirect_host: host,
        }),
      });
      return json({ inspect_id: botUserId, client_name: clientName, redirect_host: host, client: ctx.client });
    } catch (err) {
      await tearDown(ctx, errorCodeOf(err));
      log({ type: 'connector-provision-failed', stage: ctx.stage, status: err?.status ?? null });
      throw failureOf(ctx, err);
    } finally {
      // GO-A′: the minted bot session never outlives this request.
      if (ctx.botToken) await admin.logout(ctx.botToken, 'local').catch(() => {});
    }
  }

  /** Step 2. The owner's Approve or Deny after seeing the declared client. */
  async function confirm(action, request, body) {
    const operationId = body?.operation_id;
    const caller = await requireOwner(request, operationId);
    const inspectId = body?.inspect_id;
    if (typeof inspectId !== 'string' || !UUID.test(inspectId)) throw httpError(400, 'inspect-required');
    let user = null;
    try { user = await admin.getUser(inspectId); } catch (err) { if (!(err instanceof RestError) || err.status >= 500) throw err; }
    const meta = user?.app_metadata;
    const pending = meta?.pending;
    // A stranger's id, another farm's login, another owner's request or an already-used one: nothing is touched.
    if (user?.id !== inspectId || meta?.gtho_bot !== true || meta.operation_id !== operationId || !pending
      || pending.owner_user_id !== caller.user.id || !UUID.test(meta.connection_id ?? '') || typeof pending.authorization_id !== 'string') {
      throw httpError(409, 'authorization-unavailable');
    }
    const connectionId = meta.connection_id;
    const botEmail = botEmailOf(connectionId);
    const ctx = {
      operationId, caller, connectionId, botUserId: inspectId, botToken: null, stage: 'mint', connectionRow: false, memberRow: false,
      client: pending.client ?? null, oauthClientId: pending.oauth_client_id ?? null,
    };
    const shown = { client_name: pending.client_name ?? null, redirect_host: pending.redirect_host ?? null };

    // N1: a connection for this login already exists (Approve finished, or a concurrent Approve
    // won). Deny, expiry and a second Approve are a replay: do not ban or Auth-deny that login.
    if (await existingConnection(connectionId, inspectId, operationId)) throw replayRefusal();

    // Expired (Auth's authorization has lapsed too): refuse and ban, never approve.
    const expiresAt = Date.parse(pending.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= now().getTime()) {
      ctx.stage = 'expired';
      await replayIfConnected(connectionId, ctx.botUserId, operationId);
      await tearDown(ctx, 'expired', shown);
      throw httpError(409, 'authorization-unavailable');
    }

    if (action === 'deny') {
      ctx.stage = 'deny';
      try {
        // Comment 3942: recheck before mint/consent so a concurrent in-flight Approve
        // is not Auth-denied. A second recheck stays just before tearDown so a row that
        // appears during mint still cannot ban a live login.
        await replayIfConnected(connectionId, ctx.botUserId, operationId);
        try {
          const minted = await admin.mintSession(botEmail);
          ctx.botToken = minted.accessToken;
          await admin.consent(ctx.botToken, pending.authorization_id, 'deny');
        } catch { /* the authorization expires anyway; the login is banned below */ }
        await replayIfConnected(connectionId, ctx.botUserId, operationId);
        await tearDown(ctx, 'denied', shown);
        return json({ denied: true });
      } finally {
        // GO-A′: sign out only if this path minted. tearDown already signs out and nulls the token.
        if (ctx.botToken) await admin.logout(ctx.botToken, 'local').catch(() => {});
      }
    }

    // approve: re-check what could have changed since Continue (all cheap, no bot login needed).
    let member;
    try {
      member = await requireFarmMember(admin, operationId, pending.member_user_id);
      await assertLabelFree(operationId, pending.label);
    } catch (err) {
      ctx.stage = 'precheck';
      await replayIfConnected(connectionId, ctx.botUserId, operationId);
      await tearDown(ctx, errorCodeOf(err), shown);
      throw err?.status && err.code && !(err instanceof RestError) ? err : httpError(502, 'connect-failed');
    }

    try {
      const minted = await admin.mintSession(botEmail);
      ctx.botToken = minted.accessToken;
      if (minted.userId && minted.userId !== ctx.botUserId) throw httpError(502, 'mint-mismatch');
      ctx.stage = 'client';
      if (isClientDenied(config.clientDeny, { clientId: pending.oauth_client_id, host: pending.redirect_host })) {
        try { await admin.consent(ctx.botToken, pending.authorization_id, 'deny'); } catch { /* the authorization expires anyway */ }
        throw httpError(403, 'client-not-allowed');
      }
      ctx.stage = 'connection';
      await admin.insert('connector_connections', {
        id: connectionId, operation_id: operationId, kind: KIND, bot_user_id: ctx.botUserId,
        oauth_client_id: pending.oauth_client_id, client: pending.client, label: pending.label, created_by: caller.user.id,
        access_level: pending.access_level, member_user_id: member.user_id,
      });
      ctx.connectionRow = true;
      ctx.stage = 'member';
      await admin.insert('operation_members', {
        operation_id: operationId, user_id: ctx.botUserId, role: 'bot', display_name: pending.label, email: botEmail,
        accepted_at: now().toISOString(),
      });
      ctx.memberRow = true;
      ctx.stage = 'audit';
      await audit({
        operation_id: operationId, connection_id: connectionId, actor_user_id: caller.user.id, action: 'provision',
        client: pending.client, oauth_client_id: pending.oauth_client_id,
        detail: { kind: KIND, label: pending.label, access_level: pending.access_level, member_user_id: member.user_id, ...shown },
      });
      ctx.stage = 'approve';
      const approved = await admin.consent(ctx.botToken, pending.authorization_id, 'approve');
      const redirectUrl = redirectOf(approved);
      if (!redirectUrl) throw httpError(502, 'approve-no-redirect');
      await audit({ operation_id: operationId, connection_id: connectionId, actor_user_id: caller.user.id, action: 'approve', client: pending.client, oauth_client_id: pending.oauth_client_id, detail: shown });
      // Clear the pending state. Best effort: the connection row now exists, which also refuses a replay.
      await admin.updateUser(ctx.botUserId, { app_metadata: botMetadata(connectionId, operationId, null) }).catch(() => {});
      return json({ redirect_url: redirectUrl, label: pending.label });
    } catch (err) {
      // Losing race: another Approve already inserted this connection. Leave the live login alone.
      // F1 (comment 3925): if the lookup itself throws, skip tearDown and refuse as a replay —
      // an insert 409 on the id PK or bot_user_id index may already have a live connection.
      if (ctx.stage === 'connection' && err instanceof RestError && err.status === 409) {
        await replayIfConnected(connectionId, ctx.botUserId, operationId);
      }
      await tearDown(ctx, errorCodeOf(err), shown);
      log({ type: 'connector-provision-failed', stage: ctx.stage, status: err?.status ?? null });
      throw failureOf(ctx, err);
    } finally {
      // GO-A′: the minted bot session never outlives this request.
      if (ctx.botToken) await admin.logout(ctx.botToken, 'local').catch(() => {});
    }
  }

  async function provision(request) {
    if (request.method !== 'POST') throw httpError(405, 'method-not-allowed');
    const body = await readJson(request, 4096);
    if (body?.action === 'inspect') return inspect(request, body);
    if (body?.action === 'approve' || body?.action === 'deny') return confirm(body.action, request, body);
    throw httpError(400, 'action-invalid');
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
