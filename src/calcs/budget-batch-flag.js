/**
 * @file #377 slice 3 Bf1 — the batch "included in budgeting" flag as a pure read.
 * `batches.include_in_budget` (055) leaves a batch out of the stored-feed budget. While 055
 * is held (ceiling < 55) nothing is excluded, whatever a local row says. Shared by the
 * forecast (FED-8), price (FED-9), fed (FED-10), last-winter fed (FED-12), the main batch
 * (FED-17), the lock's starting hay and receipts (FED-19/FED-21) and eaten (Al1 pool rule).
 */
import { registerCalc } from '../utils/calc-registry.js';
import { RELEASED_SCHEMA_VERSION, isBatchBudgetFlagReleased } from '../data/schema-release.js';

/** True when the batch counts in the budget: always while 055 is held; else unless includeInBudget === false. */
export function isBatchBudgeted(batch, ceiling = RELEASED_SCHEMA_VERSION) {
  if (!isBatchBudgetFlagReleased(ceiling)) return true;
  return batch?.includeInBudget !== false;
}

/** Ids of the batches left out of the budget (empty while 055 is held). Sorted, for lock snapshots. */
export function excludedBatchIds(batches, ceiling = RELEASED_SCHEMA_VERSION) {
  if (!isBatchBudgetFlagReleased(ceiling)) return [];
  const list = Array.isArray(batches) ? batches : Object.values(batches || {});
  return list.filter(b => b && b.includeInBudget === false).map(b => b.id).sort();
}

registerCalc({
  name: 'FED-24',
  title: 'Batch Budget Flag (Bf1)',
  category: 'feed',
  description: 'Batch budget flag (Bf1): a batch left out of budgeting is left out of on-hand, units, gating, price, fed, last-winter app fed, the main batch, starting hay and receipts; eaten drops a pool only when every delivery into it was excluded',
  formula: 'budgeted(batch) = true while 055 is held, else include_in_budget ≠ false; pool state = excluded when every batch delivery into the event × location × feed type pool is from an excluded batch, mixed when some are, else included; excluded pools leave eaten (Al1), mixed pools count in full with a note; herd need is unchanged',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_LOCK_377_SLICE3_2026-11-28.md (Bf1; Tim t1767s6975)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Pure. A lock records the excluded batch ids in plan_snapshot; changing the flag never rewrites a lock. While 055 is held every batch is included.',
  inputs: [
    { name: 'batch', type: 'object', unit: '{ includeInBudget }' },
    { name: 'ceiling', type: 'number', unit: 'schema version (default: the released ceiling)' },
  ],
  output: { type: 'boolean', shape: 'true = counts in the budget', unit: 'flag' },
  example: {
    inputs: { batch: { id: 'b-1', includeInBudget: false }, ceiling: 66 },
    output: false,
  },
  fn: isBatchBudgeted,
});
