/**
 * @file #437 PR B P2c (#556) — Connected assistants list + Disconnect, owner/admin only.
 * Brief: BOT_CONNECTOR_PR_B_2026-12-04.md §5.2; 060 §8.3 (order fixed there).
 *
 * POST {action: 'list', operation_id}          → retries unfinished Auth revokes for this farm,
 *                                                 then lists every connection (active and revoked).
 * POST {action: 'set_access', operation_id, connection_id, access_level}
 *                                                 owner/admin only; audits access_changed (C7 A).
 * POST {action: 'disconnect', operation_id, connection_id}
 *   1. revoked_at, revoke_reason 'disconnect', revoked_by
 *   2. delete the bot member row
 *   3. Auth admin PUT ban_duration "876000h" (never banned_until), then best-effort global sign-out
 *   4. on success auth_revoked_at = now()
 *   5. audit rows 'disconnect' and 'auth_revoked'
 * If step 3 fails auth_revoked_at stays null and the next list load retries it. The scheduled
 * retry is registered at go-live (#563), not here.
 */
import { json, readJson, httpError } from '../../assistant/server/http.js';
import { createAdminClient, RestError } from './rest.js';
import { resolveCaller, UUID } from './owner-auth.js';
import { revokeBotAuth } from './auth-revoke.js';
import { BOT_EMAIL_DOMAIN } from './config.js';

const LIST_COLUMNS = 'id,kind,label,client,created_by,created_at,last_used_at,revoked_at,revoke_reason,auth_revoked_at,access_level,member_user_id';
const ACCESS_LEVELS = Object.freeze(['look_only', 'can_save']);
const botEmailOf = (connectionId) => `bot-${connectionId}@${BOT_EMAIL_DOMAIN}`;

export function createConnectionsHandler({ config, fetch: fetchFn, now = () => new Date(), log = () => {} }) {
  const admin = createAdminClient({ fetch: fetchFn, supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, serviceKey: config.serviceKey });
  const audit = (row) => admin.insert('connector_audit_events', { detail: {}, ...row });

  /** Steps 3–5 for one revoked connection. Returns true when Auth is revoked. */
  async function finishAuthRevoke(conn, actorUserId) {
    const result = await revokeBotAuth(admin, { botUserId: conn.bot_user_id, botEmail: botEmailOf(conn.id) });
    if (!result.banned) return false;
    await admin.update('connector_connections', new URLSearchParams({ id: `eq.${conn.id}`, auth_revoked_at: 'is.null' }), { auth_revoked_at: now().toISOString() });
    await audit({ operation_id: conn.operation_id, connection_id: conn.id, actor_user_id: actorUserId, action: 'auth_revoked', client: conn.client, oauth_client_id: conn.oauth_client_id, detail: { signed_out: result.signedOut } });
    return true;
  }

  /** 060 §8.3: every revoked connection of this farm whose Auth revoke has not finished. */
  async function sweep(operationId, actorUserId) {
    const pending = await admin.select('connector_connections', new URLSearchParams({
      select: 'id,operation_id,bot_user_id,client,oauth_client_id', operation_id: `eq.${operationId}`,
      revoked_at: 'not.is.null', auth_revoked_at: 'is.null',
    }));
    let done = 0;
    for (const conn of pending) {
      try { if (await finishAuthRevoke(conn, actorUserId)) done += 1; } catch { /* retried next load */ }
    }
    return { pending: pending.length, revoked: done };
  }

  async function list(operationId, caller) {
    const swept = await sweep(operationId, caller.user.id);
    const rows = await admin.select('connector_connections', new URLSearchParams({
      select: LIST_COLUMNS, operation_id: `eq.${operationId}`, order: 'created_at.desc',
    }));
    const people = [...new Set(rows.flatMap((r) => [r.created_by, r.member_user_id]).filter(Boolean))];
    const names = new Map();
    if (people.length) {
      const members = await admin.select('operation_members', new URLSearchParams({
        select: 'user_id,display_name', operation_id: `eq.${operationId}`, user_id: `in.(${people.join(',')})`,
      }));
      for (const m of members) names.set(m.user_id, m.display_name);
    }
    return json({
      connections: rows.map((r) => ({
        id: r.id, kind: r.kind, label: r.label, client: r.client,
        created_by_name: names.get(r.created_by) ?? null, created_at: r.created_at, last_used_at: r.last_used_at,
        revoked_at: r.revoked_at, revoke_reason: r.revoke_reason, auth_revoked_at: r.auth_revoked_at,
        access_level: r.access_level ?? 'look_only',
        member_user_id: r.member_user_id ?? null,
        member_name: names.get(r.member_user_id) ?? null,
      })),
      auth_revoke_pending: swept.pending - swept.revoked,
    });
  }

  async function disconnect(operationId, connectionId, caller) {
    if (!UUID.test(connectionId ?? '')) throw httpError(400, 'connection-required');
    const at = now().toISOString();
    // 1.
    const [conn] = await admin.update('connector_connections', new URLSearchParams({
      id: `eq.${connectionId}`, operation_id: `eq.${operationId}`, revoked_at: 'is.null',
    }), { revoked_at: at, revoke_reason: 'disconnect', revoked_by: caller.user.id, updated_at: at });
    if (!conn) {
      const [existing] = await admin.select('connector_connections', new URLSearchParams({
        select: 'id,operation_id,bot_user_id,client,oauth_client_id,revoked_at,auth_revoked_at', id: `eq.${connectionId}`, operation_id: `eq.${operationId}`,
      }));
      if (!existing) throw httpError(404, 'connection-not-found');
      // Already disconnected: only the unfinished Auth revoke is retried.
      const authRevoked = existing.auth_revoked_at ? true : await finishAuthRevoke(existing, caller.user.id).catch(() => false);
      return json({ disconnected: true, auth_revoked: authRevoked });
    }
    // 2. (the member-follow trigger is a no-op: the connection is already revoked)
    await admin.remove('operation_members', new URLSearchParams({ operation_id: `eq.${operationId}`, user_id: `eq.${conn.bot_user_id}`, role: 'eq.bot' }));
    // 3.–4.
    const result = await revokeBotAuth(admin, { botUserId: conn.bot_user_id, botEmail: botEmailOf(conn.id) });
    if (result.banned) {
      await admin.update('connector_connections', new URLSearchParams({ id: `eq.${conn.id}` }), { auth_revoked_at: now().toISOString() });
    }
    // 5.
    await audit({ operation_id: operationId, connection_id: conn.id, actor_user_id: caller.user.id, action: 'disconnect', client: conn.client, oauth_client_id: conn.oauth_client_id, detail: {} });
    if (result.banned) {
      await audit({ operation_id: operationId, connection_id: conn.id, actor_user_id: caller.user.id, action: 'auth_revoked', client: conn.client, oauth_client_id: conn.oauth_client_id, detail: { signed_out: result.signedOut } });
    }
    return json({ disconnected: true, auth_revoked: result.banned });
  }

  async function setAccess(operationId, connectionId, accessLevel, caller) {
    if (!UUID.test(connectionId ?? '')) throw httpError(400, 'connection-required');
    if (!ACCESS_LEVELS.includes(accessLevel)) throw httpError(400, 'access-invalid');
    const [conn] = await admin.select('connector_connections', new URLSearchParams({
      select: 'id,operation_id,access_level,client,oauth_client_id,revoked_at',
      id: `eq.${connectionId}`, operation_id: `eq.${operationId}`, revoked_at: 'is.null',
    }));
    if (!conn) throw httpError(404, 'connection-not-found');
    if (conn.access_level === accessLevel) return json({ access_level: accessLevel, unchanged: true });
    const at = now().toISOString();
    await admin.update('connector_connections', new URLSearchParams({
      id: `eq.${connectionId}`, operation_id: `eq.${operationId}`, revoked_at: 'is.null',
    }), { access_level: accessLevel, updated_at: at });
    await audit({
      operation_id: operationId, connection_id: conn.id, actor_user_id: caller.user.id,
      action: 'access_changed', client: conn.client, oauth_client_id: conn.oauth_client_id,
      detail: { from: conn.access_level, to: accessLevel },
    });
    return json({ access_level: accessLevel });
  }

  return async (request) => {
    try {
      if (request.method !== 'POST') throw httpError(405, 'method-not-allowed');
      const body = await readJson(request, 4096);
      const operationId = body?.operation_id;
      const caller = await resolveCaller(admin, request, operationId);
      if (caller.role !== 'owner' && caller.role !== 'admin') throw httpError(403, 'owner-or-admin-required');
      if (body?.action === 'list') return await list(operationId, caller);
      if (body?.action === 'disconnect') return await disconnect(operationId, body.connection_id, caller);
      if (body?.action === 'set_access') return await setAccess(operationId, body.connection_id, body.access_level, caller);
      throw httpError(400, 'action-invalid');
    } catch (err) {
      if (err?.status && err.code && !(err instanceof RestError)) return json({ error: err.code }, err.status);
      log({ type: 'connector-connections-error', status: err?.status ?? null });
      return json({ error: 'connections-failed' }, 502);
    }
  };
}
