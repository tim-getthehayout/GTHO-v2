/**
 * #437 guided setup PR C (runtime driver brief §3.5): the reviewed list of backticked snake_case
 * names in the setup prompt that are NOT tools (table, column, error-code, id and state names).
 * The publish dry run fails on any such name missing here, so a typo'd or invented tool name never
 * reaches the bucket. Design reviews this list once and each addition. First list: prompt 0.3.1.
 */
export const REVIEWED_DRIVER_TERMS = Object.freeze([
  'animal_classes',
  'animal_group_memberships',
  'connector_gate_closed',
  // D3-M1 §15 (prompt 0.5.0): the batches "Stored at" field of the mapping card.
  'storage_location',
  'created_at',
  'farm_id',
  'feed_types',
  'forage_types',
  'next_cursor',
  'not_connected',
  'not_found',
  'not_writable',
  'nutrient_prices',
  'onboarding_session_ended',
  'one_farm_per_account',
  'operation_id',
  'preview_id',
  'rate_limited',
  'restore_in_progress',
  'schema_ahead',
  'source_document',
  'table_not_allowed',
  'too_large',
  'unit_system',
  'updated_at',
  'wrong_client'
]);
