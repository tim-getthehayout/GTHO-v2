/**
 * @file #437 PR B — caller checks shared by the two privileged connector functions.
 * The caller is identified from their own JWT; role comes from their accepted membership read
 * with the service role (the caller cannot widen it). Bots are always refused.
 */
import { httpError } from '../../assistant/server/http.js';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function bearer(request) {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '');
  return match ? match[1] : null;
}

/**
 * @returns {Promise<{user: object, role: string|null, member: object|null}>}
 * Throws httpError 401 when signed out, 403 for a bot login.
 */
export async function resolveCaller(admin, request, operationId) {
  const token = bearer(request);
  if (!token) throw httpError(401, 'unauthenticated');
  const user = await admin.userFromToken(token);
  if (!user?.id) throw httpError(401, 'unauthenticated');
  if (user.app_metadata?.gtho_bot === true) throw httpError(403, 'connected-assistant-refused');
  if (!UUID.test(operationId ?? '')) throw httpError(400, 'operation-required');
  const params = new URLSearchParams({ select: 'role,accepted_at,display_name', operation_id: `eq.${operationId}`, user_id: `eq.${user.id}` });
  const rows = await admin.select('operation_members', params);
  const member = rows.find((r) => r.accepted_at) ?? null;
  if (member?.role === 'bot') throw httpError(403, 'connected-assistant-refused');
  return { user, role: member?.role ?? null, member };
}
