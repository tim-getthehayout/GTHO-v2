/**
 * @file #437 PR B — which tables the farm connector (`gtho-mcp`) offers, and how.
 * Brief: session_briefs/BOT_CONNECTOR_060_2026-12-03.md §2 (Q2 A) and §10 ("Tables offered").
 * Pure data, no imports: the PGlite harness (tests/sql/run-connector-share-members-061.mjs) and
 * the Deno edge function both load it.
 *
 * Offered: every public table with an `operation_id` column (farm data), plus `operations`
 * read-only. Never offered: `operation_members`, the 11 connector/onboarding tables,
 * the 17 `assistant_*` tables, `app_logs`, `user_preferences`, `release_notes`.
 */

/** The 11 tables added by 060 (brief §6). */
export const CONNECTOR_TABLES = Object.freeze([
  'connector_connections', 'connector_audit_events', 'onboarding_sessions', 'connector_calls',
  'connector_confirm_tokens', 'connector_writes', 'connector_gaps', 'connector_weekly_summaries',
  'connector_capture_optins', 'connector_capture_optin_log', 'connector_reviewers',
]);

/** Q-T2 A (t1966s7823): the 17 in-app assistant tables and app_logs. */
export const ASSISTANT_TABLES = Object.freeze([
  'assistant_billing_policies', 'assistant_billing_reservations', 'assistant_billing_settlements',
  'assistant_billing_usage', 'assistant_conversations', 'assistant_execution_results',
  'assistant_field_mappings', 'assistant_proposal_revisions', 'assistant_proposals',
  'assistant_restore_fences', 'assistant_review_cards', 'assistant_review_confirmations',
  'assistant_session_checkpoints', 'assistant_session_locks', 'assistant_testing_audio',
  'assistant_testing_consents', 'assistant_transcript_turns', 'app_logs',
]);

export const NEVER_OFFERED = Object.freeze([
  'operation_members', 'user_preferences', 'release_notes', ...CONNECTOR_TABLES, ...ASSISTANT_TABLES,
]);

/** Q-T1 A: the farm record is read-only for the bot. */
export const READ_ONLY_TABLES = Object.freeze(['operations']);

/** Pull-only historical tables: the bot may read them, never write them (Q1 B / Q-T1). */
export const PULL_ONLY_TABLES = Object.freeze(['historical_animal_basis', 'historical_feedings']);

/** Dl=A: archive or soft-delete only. A table is archivable when it has one of these columns. */
export const ARCHIVE_COLUMNS = Object.freeze(['archived', 'archived_at', 'deleted_at']);

/** §10: `schema_version` is hidden on `operations` (never shown, never editable). */
export const HIDDEN_COLUMNS = Object.freeze({
  operations: Object.freeze(['schema_version']),
  // Guided setup chat polish item 7 (Tim card t2197s8770): the unused default manure rate is not
  // offered to the connector, read or write. The DB column, the entity field and the generated
  // entity-fields.js / table-catalog.js (checked against the entity and schema) stay.
  farm_settings: Object.freeze(['default_manure_rate_kg_per_day']),
});

/** §10 "Writes": the server sets these; the model never supplies them. */
export const SERVER_SET_COLUMNS = Object.freeze(['id', 'operation_id', 'farm_id', 'created_at', 'updated_at']);

/** Columns a bot can read but never change (061: the Q-T3 owner switch). */
export const OWNER_ONLY_COLUMNS = Object.freeze({ farm_settings: Object.freeze(['connector_share_member_names']) });

/**
 * @param {string} table
 * @param {string[]} columns the table's column names
 * @returns {boolean} whether the connector offers this table
 */
export function isOfferedTable(table, columns) {
  if (NEVER_OFFERED.includes(table)) return false;
  if (READ_ONLY_TABLES.includes(table)) return true;
  return columns.includes('operation_id');
}
