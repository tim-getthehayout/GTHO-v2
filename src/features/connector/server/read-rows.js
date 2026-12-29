/**
 * @file #437 PR C2 P3b — loads one farm's rows for the named reads through the bot's own
 * PostgREST client (RLS and the connector gate decide what it sees), pages them, and maps each
 * row with its entity's fromSupabaseShape so the calcs get the same plain arrays the app gives
 * them. Never imports the browser store (src/calcs/feed-state.js is not loaded).
 * Brief: BOT_CONNECTOR_PR_C_2026-12-04.md §5 ("Pure calcs only").
 */
import { LIMITS } from './config.js';
import { ToolError } from './tools-errors.js';
import { isOffered, readableColumns } from './catalog.js';
import { ENTITY_MODULES } from './entity-modules.js';
import { isGapFeedbackReleased } from '../../../data/schema-release.js';

/** Design default (§5): at most this many rows per table per call, otherwise `too_large`. */
export const MAX_READ_ROWS = 10000;

/** Entity key (what the calcs and the farm-read port call it) → table. */
export const READ_TABLES = Object.freeze({
  animals: 'animals',
  animalClasses: 'animal_classes',
  animalWeightRecords: 'animal_weight_records',
  animalBreedingRecords: 'animal_breeding_records',
  animalHeatRecords: 'animal_heat_records',
  animalCalvingRecords: 'animal_calving_records',
  animalLactationPeriods: 'animal_lactation_periods',
  animalGroupMemberships: 'animal_group_memberships',
  groups: 'groups',
  locations: 'locations',
  events: 'events',
  eventPaddockWindows: 'event_paddock_windows',
  eventGroupWindows: 'event_group_windows',
  eventFeedEntries: 'event_feed_entries',
  eventFeedChecks: 'event_feed_checks',
  eventFeedCheckItems: 'event_feed_check_items',
  batches: 'batches',
  batchNutritionalProfiles: 'batch_nutritional_profiles',
  batchLocationBalances: 'batch_location_balances',
  feedTypes: 'feed_types',
  forageTypes: 'forage_types',
  harvestEvents: 'harvest_events',
  harvestEventFields: 'harvest_event_fields',
  amendments: 'amendments',
  amendmentLocations: 'amendment_locations',
  manureBatches: 'manure_batches',
  batchAdjustments: 'batch_adjustments',
  paddockObservations: 'paddock_observations',
  farmSettings: 'farm_settings',
  farms: 'farms',
  storedFeedPlans: 'stored_feed_plans',
  storedFeedPlanRows: 'stored_feed_plan_rows',
  storedFeedPlanLocks: 'stored_feed_plan_locks',
  historicalFeedings: 'historical_feedings',
  historicalAnimalBasis: 'historical_animal_basis',
  manureBatchTransactions: 'manure_batch_transactions',
  npkPriceHistory: 'npk_price_history',
  milkPickups: 'milk_pickups',
  calfMilkFeedings: 'calf_milk_feedings',
  operations: 'operations',
});

function toRecord(mod, row) {
  if (typeof mod.fromSupabaseShape === 'function') return mod.fromSupabaseShape(row);
  const rec = {};
  for (const [key, col] of Object.entries(mod.FIELDS || {})) rec[key] = row[col.sbColumn] ?? null;
  return rec;
}

/**
 * @param {{db: {select: Function, rpc: Function}, begin: object, tool: string}} input
 * @returns {(entity: string) => Promise<object[]>} memoised per call
 */
export function createRowLoader({ db, begin, tool }) {
  const operationId = begin.farm.operation_id;
  const stamp = begin.schema_version;
  const memo = new Map();

  async function logTooLarge(table) {
    try {
      await db.rpc('connector_log_gap', {
        p_call_id: begin.call_id,
        p_asked: `named read ${tool}`,
        p_asked_redacted: `named read ${tool}`,
        p_reason: `too_large: ${table} has more than ${MAX_READ_ROWS} rows on this farm`,
      });
      return true;
    } catch {
      /* the too_large answer still goes back; the call row records it */
      return false;
    }
  }

  async function load(entity) {
    const table = READ_TABLES[entity];
    if (!table) throw new ToolError('internal', 'The read failed. Try again.');
    if (!isOffered(table, stamp)) return [];
    const cols = readableColumns(table, stamp);
    const mod = ENTITY_MODULES[table];
    return loadPages(table, cols, mod);
  }

  async function loadPages(table, cols, mod) {
    const select = cols.map((c) => c.column).join(',');
    const scoped = table === 'operations' ? 'id' : 'operation_id';
    const out = [];
    for (;;) {
      const limit = Math.min(LIMITS.page_rows, MAX_READ_ROWS + 1 - out.length);
      const params = new URLSearchParams();
      params.set('select', select);
      params.append(scoped, `eq.${operationId}`);
      params.set('order', 'id.asc');
      params.set('limit', String(limit));
      params.set('offset', String(out.length));
      const page = await db.select(table, params);
      out.push(...page);
      if (out.length > MAX_READ_ROWS) {
        const logged = await logTooLarge(table);
        const message = `${table} has more than ${MAX_READ_ROWS.toLocaleString('en-US')} rows on this farm, which is too many for this read.`;
        const extra = isGapFeedbackReleased() && logged
          ? { tell_farmer: 'Tell the farmer: I\'ve sent a note about this to the GTHO team, with the full details. It\'s also in your farm\'s Feedback list, labeled "Assistant couldn\'t do".' }
          : undefined;
        throw new ToolError('too_large', message, extra);
      }
      if (page.length < limit) break;
    }
    // Second fence after RLS and the filter above: only this farm's rows reach a calc.
    const own = out.filter((row) => (table === 'operations' ? row.id === operationId : row.operation_id === operationId));
    return own.map((row) => toRecord(mod, row));
  }

  return (entity) => {
    if (!memo.has(entity)) memo.set(entity, load(entity));
    return memo.get(entity);
  };
}
