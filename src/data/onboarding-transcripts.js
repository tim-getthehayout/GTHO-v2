/**
 * @file #437 PR D brief §13 ruling 3 (2026-12-06 ~9:05 PM ET) and V2_MIGRATION_PLAN §5.3:
 * onboarding transcripts are excluded from backup (CP-55), admin export, restore (CP-56) and the
 * demo clone in Phase 1. An onboarding transcript is an assistant_conversations row with a
 * non-null session_id (065) plus every assistant_transcript_turns row of that conversation.
 * onboarding_sessions itself is never in BACKUP_TABLES (060 connector tables).
 * No backup carries session_id, so a restore never writes it and the onboarding_sessions FK can
 * never break a restore into another project or the demo clone.
 */
import { RELEASED_SCHEMA_VERSION, ONBOARDING_PR_D_SCHEMA_VERSION } from './schema-release.js';

export const SESSION_CONVERSATIONS_TABLE = 'assistant_conversations';
export const SESSION_TURNS_TABLE = 'assistant_transcript_turns';

/** True once the compiled ceiling includes 065 (the column exists on the server). */
export function sessionColumnReleased(version = RELEASED_SCHEMA_VERSION) {
  return version >= ONBOARDING_PR_D_SCHEMA_VERSION;
}

/**
 * Remove onboarding transcripts from a backup `tables` block, in place, and strip session_id
 * from the conversations that stay (they are all null). Returns what was removed.
 * @param {Record<string, object[]>} tables
 * @returns {{ conversations: number, turns: number }}
 */
export function excludeOnboardingTranscripts(tables) {
  if (!tables || typeof tables !== 'object') return { conversations: 0, turns: 0 };
  const conversations = Array.isArray(tables[SESSION_CONVERSATIONS_TABLE]) ? tables[SESSION_CONVERSATIONS_TABLE] : null;
  const sessionIds = new Set();
  if (conversations) {
    const kept = [];
    for (const row of conversations) {
      if (row && row.session_id != null) { sessionIds.add(row.id); continue; }
      if (row && Object.hasOwn(row, 'session_id')) {
        const copy = { ...row };
        delete copy.session_id;
        kept.push(copy);
      } else kept.push(row);
    }
    tables[SESSION_CONVERSATIONS_TABLE] = kept;
  }
  let turns = 0;
  if (sessionIds.size && Array.isArray(tables[SESSION_TURNS_TABLE])) {
    const before = tables[SESSION_TURNS_TABLE].length;
    tables[SESSION_TURNS_TABLE] = tables[SESSION_TURNS_TABLE].filter(row => !sessionIds.has(row?.conversation_id));
    turns = before - tables[SESSION_TURNS_TABLE].length;
  }
  return { conversations: sessionIds.size, turns };
}

/** Ids of this operation's onboarding conversations on the server ([] before 065 is released). */
export async function fetchSessionConversationIds(client, operationId, version = RELEASED_SCHEMA_VERSION) {
  if (!sessionColumnReleased(version)) return [];
  const { data, error } = await client.from(SESSION_CONVERSATIONS_TABLE).select('id')
    .eq('operation_id', operationId).not('session_id', 'is', null);
  if (error) throw new Error(`Failed to read onboarding conversations: ${error.message}`);
  return (data || []).map(row => row.id);
}

/**
 * Scope a restore query (delete, detach or parity count) on the transcript tables so it never
 * touches onboarding transcripts. Other tables pass through unchanged.
 */
export function scopeAwayFromSessions(query, table, sessionIds, version = RELEASED_SCHEMA_VERSION) {
  if (!sessionColumnReleased(version)) return query;
  if (table === SESSION_CONVERSATIONS_TABLE) return query.is('session_id', null);
  if (table === SESSION_TURNS_TABLE && sessionIds.length) return query.not('conversation_id', 'in', `(${sessionIds.join(',')})`);
  return query;
}

/**
 * §15 ruling 4: the entry assistant's own lists skip onboarding conversations. Returns a pull query
 * factory for `table` that leaves out conversations with a session_id and their turns (other
 * tables pass through). Inert before 065 is released (the column does not exist yet).
 * @returns {Promise<() => object>}
 */
export async function pullQueryAwayFromSessions(client, table, makeQuery, version = RELEASED_SCHEMA_VERSION) {
  if (!sessionColumnReleased(version)) return makeQuery;
  if (table === SESSION_CONVERSATIONS_TABLE) return () => makeQuery().is('session_id', null);
  if (table !== SESSION_TURNS_TABLE) return makeQuery;
  const { data, error } = await client.from(SESSION_CONVERSATIONS_TABLE).select('id').not('session_id', 'is', null);
  if (error) throw new Error(`Failed to read onboarding conversations: ${error.message}`);
  const ids = (data || []).map(row => row.id);
  return ids.length ? () => makeQuery().not('conversation_id', 'in', `(${ids.join(',')})`) : makeQuery;
}

/** §15 ruling 4: true when this conversation belongs to a guided-setup session (skip it). */
export async function isSessionConversation(client, operationId, conversationId, version = RELEASED_SCHEMA_VERSION) {
  if (!sessionColumnReleased(version)) return false;
  const { data, error } = await client.from(SESSION_CONVERSATIONS_TABLE).select('session_id')
    .eq('operation_id', operationId).eq('id', conversationId).maybeSingle();
  if (error) throw new Error('assistant-persistence-failed');
  return data?.session_id != null;
}
