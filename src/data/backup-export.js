import { RELEASED_SCHEMA_VERSION, isTableReleased } from './schema-release.js';
import { UNIT_TABLES } from '../utils/unit-standards.js';
/**
 * @file Backup export — CP-55.
 * Exports an operation-scoped JSON backup per V2_MIGRATION_PLAN.md §5.
 * Reads from Supabase (§5.6.3), not local store.
 */

import { supabase } from './supabase-client.js';
import { fetchAllPages } from './supabase-pagination.js';
import { getSyncAdapter } from './store.js';
import { REFERENCE_TABLES } from './backup-import.js';
import { ASSISTANT_TABLES, SERVER_ASSISTANT_TABLES } from '../features/assistant/schema.js';
import { logger } from '../utils/logger.js';
import { excludeOnboardingTranscripts } from './onboarding-transcripts.js';

/**
 * Tables included in the backup per §5.3.
 * Key = Supabase table name. Value = { paginate: boolean } for large tables.
 * Excludes: operation_members, app_logs, release_notes (§5.4).
 */
export const BACKUP_TABLES = {
  // D1
  operations:                { paginate: false },
  farms:                     { paginate: false },
  farm_settings:             { paginate: false },
  user_preferences:          { paginate: false },
  // D2
  locations:                 { paginate: false },
  forage_types:              { paginate: false },
  // D3
  animal_classes:            { paginate: false },
  animals:                   { paginate: false },
  groups:                    { paginate: false },
  animal_group_memberships:  { paginate: false },
  // D4
  feed_types:                { paginate: false },
  batches:                   { paginate: false },
  batch_adjustments:         { paginate: false },
  batch_location_balances:   { paginate: false },
  batch_moves:               { paginate: false },
  historical_feedings:       { paginate: false },
  historical_animal_basis:   { paginate: false },
  // #449 (051, held): skipped by export until the ceiling reaches 51.
  milk_pickups:              { paginate: true },
  calf_milk_feedings:        { paginate: true },
  // #436 (052, held): skipped by export until the ceiling reaches 52.
  stored_feed_plans:         { paginate: false },
  stored_feed_plan_rows:     { paginate: false },
  // #377 slice 3 (055): skipped by isTableReleased until the ceiling reaches 55.
  stored_feed_plan_locks:    { paginate: false },
  // D5
  events:                    { paginate: true },
  event_paddock_windows:     { paginate: true },
  event_group_windows:       { paginate: true },
  event_feed_entries:        { paginate: true },
  event_feed_checks:         { paginate: true },
  event_feed_check_items:    { paginate: true },
  // D6
  surveys:                   { paginate: false },
  survey_draft_entries:      { paginate: false },
  paddock_observations:      { paginate: true },
  // D7
  harvest_events:            { paginate: false },
  harvest_event_fields:      { paginate: false },
  // D8
  input_product_categories:  { paginate: false },
  input_product_units:       { paginate: true },
  input_products:            { paginate: false },
  spreaders:                 { paginate: false },
  soil_tests:                { paginate: false },
  amendments:                { paginate: false },
  amendment_locations:        { paginate: false },
  manure_batches:            { paginate: false },
  manure_batch_transactions: { paginate: false },
  npk_price_history:         { paginate: false },
  // D9
  ai_bulls:                  { paginate: false },
  treatment_categories:      { paginate: false },
  treatment_types:           { paginate: false },
  dose_units:                { paginate: true },
  animal_bcs_scores:         { paginate: true },
  animal_treatments:         { paginate: true },
  animal_breeding_records:   { paginate: false },
  animal_heat_records:       { paginate: true },
  animal_calving_records:    { paginate: false },
  animal_weight_records:     { paginate: true },
  animal_notes:              { paginate: false },
  // #612 Part 2 (063, held): skipped by isTableReleased until the ceiling reaches 63.
  animal_lactation_periods:  { paginate: false },
  // 077 certification records. isTableReleased skips these until the ceiling reaches 77.
  grazing_seasons:           { paginate: false },
  supplement_logs:           { paginate: false },
  certification_attachments: { paginate: false },
  // 079 weight refresh runs. isTableReleased skips this until the ceiling reaches 79.
  weight_refresh_runs:       { paginate: false },
  // D10
  batch_nutritional_profiles: { paginate: false },
  // D11
  submissions:               { paginate: false },
  ...Object.fromEntries(ASSISTANT_TABLES.filter(table => !SERVER_ASSISTANT_TABLES.has(table)).map(table => [table, { paginate: true }])),
  todos:                     { paginate: false },
  todo_assignments:          { paginate: false },
};


/**
 * Check if the app is ready to export (online + no pending sync).
 * @returns {{ ok: boolean, reason?: string }}
 */
export function canExport() {
  const adapter = getSyncAdapter();
  if (!adapter) return { ok: false, reason: 'no_adapter' };

  // #476: prefer the combined health snapshot (OI-0184). getStatus() alone
  // misses dead letters ('failed'), 'signedOut' and a pending queue during a
  // momentary 'idle'. Mock adapters without getSyncHealth fall back.
  let health;
  try {
    health = typeof adapter.getSyncHealth === 'function'
      ? adapter.getSyncHealth()
      : { status: adapter.getStatus(), queueLength: 0, deadLetterCount: 0 };
  } catch {
    health = { status: 'offline', queueLength: 0, deadLetterCount: 0 };
  }
  const { status, queueLength = 0, deadLetterCount = 0 } = health || {};

  if (status === 'offline') return { ok: false, reason: 'offline' };
  if (deadLetterCount > 0 || status === 'failed') return { ok: false, reason: 'dead_letters' };
  if (status === 'signedOut') return { ok: false, reason: 'signed_out' };
  if (status === 'error') return { ok: false, reason: 'sync_error' };
  if (queueLength > 0 || status === 'syncing') return { ok: false, reason: 'syncing' };
  if (status !== 'idle') return { ok: false, reason: 'not_idle' };

  return { ok: true };
}

/**
 * Fetch all rows for a table scoped to an operation.
 * Uses pagination for large tables per §5.6.3.
 * @param {string} table
 * @param {string} operationId
 * @param {boolean} paginate
 * @returns {Promise<Array<object>>}
 */
async function fetchTable(table, operationId, paginate) {
  if (!supabase) throw new Error('Supabase client not configured');

  // Held clients must remain compatible with pre-044 unit tables.
  // Once released, filter customs on the server as well as before export.
  const isGlobal = REFERENCE_TABLES.has(table);
  const filterCol = table === 'operations' ? 'id' : 'operation_id';

  if (!paginate) {
    let query = supabase.from(table).select('*');
    if (!isGlobal && (!UNIT_TABLES.includes(table) || RELEASED_SCHEMA_VERSION >= 44)) query = query.eq(filterCol, operationId);
    const { data, error } = await query;
    if (error) throw new Error(`Failed to fetch ${table}: ${error.message}`);
    return UNIT_TABLES.includes(table) ? (data || []).filter(row => row.operation_id === operationId) : data || [];
  }

  // Paginated fetch. #476: every page orders by id so OFFSET/LIMIT pages never
  // skip or repeat rows; #485 shares the loop (and its page cap) with live sync.
  const { data: allRows, error, offset } = await fetchAllPages(() => {
    let query = supabase.from(table).select('*');
    if (!isGlobal && (!UNIT_TABLES.includes(table) || RELEASED_SCHEMA_VERSION >= 44)) query = query.eq(filterCol, operationId);
    return query;
  });
  if (error) throw new Error(`Failed to fetch ${table} (offset ${offset}): ${error.message}`);

  return UNIT_TABLES.includes(table) ? allRows.filter(row => row.operation_id === operationId) : allRows;
}

/**
 * Generate the operation slug for the file name per §5.2.
 * Kebab-case, ASCII-only, truncated to 48 chars.
 * @param {string} name
 * @returns {string}
 */
function operationSlug(name) {
  return (name || 'unnamed')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

/**
 * Get the build stamp from the page meta tag.
 * @returns {string}
 */
function getBuildStamp() {
  const meta = document.querySelector('meta[name="app-version"]');
  return meta ? meta.getAttribute('content') : 'dev';
}

/**
 * Export an operation's data as a JSON backup.
 * @param {string} operationId
 * @param {Function} [onProgress] - Called with (tableName, pctComplete) during export
 * @returns {Promise<{ json: string, fileName: string, rowCount: number }>}
 */
export async function exportOperationBackup(operationId, onProgress) {
  if (!supabase) throw new Error('Supabase client not configured');

  const tableNames = Object.keys(BACKUP_TABLES);
  const tables = {};
  let totalRows = 0;

  for (let i = 0; i < tableNames.length; i++) {
    const tableName = tableNames[i];
    const { paginate } = BACKUP_TABLES[tableName];
    // A held migration's tables may not exist yet; export them only once released.
    if (!isTableReleased(tableName, RELEASED_SCHEMA_VERSION)) continue;

    const rows = await fetchTable(tableName, operationId, paginate);
    tables[tableName] = rows;
    totalRows += rows.length;

    if (onProgress) {
      const pct = Math.round(((i + 1) / tableNames.length) * 100);
      onProgress(tableName, pct);
    }

    // Yield between tables so the main thread stays responsive (§5.6.7)
    if (i < tableNames.length - 1) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }

  // #437 PR D brief §13 ruling 3: onboarding transcripts never leave the server in a backup.
  const excluded = excludeOnboardingTranscripts(tables);
  totalRows -= excluded.conversations + excluded.turns;

  // Get operation record for schema_version and name
  const opRow = (tables.operations || [])[0];
  if (!opRow) throw new Error('Operation not found in export');

  if (opRow.schema_version == null) throw new Error('operation schema stamp missing');
  const schemaVersion = opRow.schema_version;
  const opName = opRow.name || 'unnamed';

  // Get current user
  const { data: { user } } = await supabase.auth.getUser();

  const now = new Date();
  const exportedAt = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const dateStamp = now.toISOString().slice(0, 16).replace('T', '_').replace(':', '');

  const envelope = {
    format: 'gtho-v2-backup',
    format_version: 1,
    schema_version: schemaVersion,
    exported_at: exportedAt,
    exported_by: {
      user_id: user?.id || 'unknown',
      email: user?.email || 'unknown',
    },
    operation_id: operationId,
    build_stamp: getBuildStamp(),
    counts: {
      farms: (tables.farms || []).length,
      events: (tables.events || []).length,
      animals: (tables.animals || []).length,
      batches: (tables.batches || []).length,
      todos: (tables.todos || []).length,
    },
    tables,
  };

  const json = JSON.stringify(envelope, null, 2);
  const slug = operationSlug(opName);
  const fileName = `gtho-v2-backup__${slug}__${dateStamp}__schema-v${schemaVersion}.json`;

  logger.info('backup', 'export complete', {
    operation_id: operationId,
    row_count: totalRows,
    file_bytes: json.length,
  });

  return { json, fileName, rowCount: totalRows };
}

/**
 * #489: how long a download's Blob URL stays alive. Revoking on the same tick
 * as link.click() races iOS Safari's "Do you want to download…?" sheet, which
 * reads the URL only after the user taps Download.
 */
export const BLOB_URL_REVOKE_DELAY_MS = 60_000;

/** Revoke a download's Blob URL once the browser has had time to read it (#489). */
export function revokeObjectUrlLater(url) {
  setTimeout(() => URL.revokeObjectURL(url), BLOB_URL_REVOKE_DELAY_MS);
}

/**
 * Trigger a file download in the browser. The Blob URL is revoked after
 * BLOB_URL_REVOKE_DELAY_MS, not on the click tick (#489).
 * @param {string} json
 * @param {string} fileName
 */
export function downloadBackup(json, fileName) {
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  revokeObjectUrlLater(url);
}

/**
 * Get the list of table names included in the backup.
 * Useful for tests and validation.
 * @returns {string[]}
 */
export function getBackupTableNames() {
  return Object.keys(BACKUP_TABLES);
}
