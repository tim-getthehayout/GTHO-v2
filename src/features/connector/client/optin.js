/** @file #437 PR C2 (#561, brief §7.3) — the farm's assistant-activity opt-in (Sf=A).
 * A direct call by the signed-in owner or admin on connector_capture_optins (060 §6.8); the
 * policy needs decided_by = auth.uid(). A farm with no row is off. Withdrawing sets opted_in =
 * false. The table's trigger keeps the append-only log. No bot tool reaches this (no connector_*
 * table is in the connector catalog). No new DB object. */
export const OPTIN_ROLES = Object.freeze(['owner', 'admin']);
export const canChangeOptIn = (role) => OPTIN_ROLES.includes(role);

const TABLE = 'connector_capture_optins';
const COLUMNS = 'opted_in,decided_at,decided_by';

export class OptInError extends Error {
  constructor(code) { super(code); this.code = code; }
}

let testClient = null;
/** Tests pass their own client; the app uses the shared Supabase client. */
export function _setOptInClient(client) { testClient = client; }

async function clientOf(deps) {
  if (deps?.client) return deps.client;
  if (testClient) return testClient;
  const { supabase } = await import('../../../data/supabase-client.js');
  return supabase;
}

const shapeOf = (row, userId = null) => ({
  optedIn: row?.opted_in === true,
  decidedAt: row?.decided_at ?? null,
  decidedBy: row?.decided_by ?? null,
  currentUserId: userId,
});

/** @returns {Promise<{optedIn: boolean, decidedAt: string|null, decidedBy: string|null, currentUserId: string|null}>} */
export async function readOptIn(operationId, deps = {}) {
  const db = await clientOf(deps);
  if (!db) throw new OptInError('offline');
  const { data, error } = await db.from(TABLE).select(COLUMNS).eq('operation_id', operationId).maybeSingle();
  if (error) throw new OptInError(error.code ?? 'read-failed');
  let userId = null;
  try { userId = (await db.auth.getUser())?.data?.user?.id ?? null; } catch { /* name shown without "you" */ }
  return shapeOf(data, userId);
}

/** The only writer. Owner/admin only (the 060 policy refuses everyone else too). */
export async function writeOptIn(operationId, on, role, deps = {}) {
  if (!canChangeOptIn(role)) throw new OptInError('not-allowed');
  const db = await clientOf(deps);
  if (!db) throw new OptInError('offline');
  const user = (await db.auth.getUser())?.data?.user;
  if (!user?.id) throw new OptInError('unauthenticated');
  const stamp = (deps.now ? deps.now() : new Date()).toISOString();
  const { data, error } = await db.from(TABLE)
    .upsert({
      operation_id: operationId, opted_in: on === true, decided_by: user.id, decided_at: stamp, updated_at: stamp,
    }, { onConflict: 'operation_id' })
    .select(COLUMNS)
    .single();
  if (error) throw new OptInError(error.code ?? 'write-failed');
  return shapeOf(data, user.id);
}
