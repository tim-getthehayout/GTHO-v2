/**
 * @file #377 slice 3 Bf1 — which feed pools of an event the stored-feed budget leaves out.
 * A pool is event × location × feed type (FA-26, `poolKey`). The eaten number (Al1) drops a
 * pool only when EVERY delivery into it came from a batch left out of budgeting. A pool
 * with a mix of budgeted and excluded deliveries counts in full and is flagged "mixed"
 * (shown as "includes some not-budgeted feed"). A pool with no batch delivery at all (a
 * carry from another event) counts. While 055 is held nothing is excluded.
 * Pure. Imports nothing that imports the forecast, so stored-feed-plan.js can use it.
 */
import { poolKey, feedSnapshot } from './feed-pools.js';
import { isBatchBudgeted } from './budget-batch-flag.js';
import { RELEASED_SCHEMA_VERSION } from '../data/schema-release.js';

/** A feeding row that put batch hay into a pool (not a removal, not a pool carry). Same rule as FED-10 `fedRowKind` 'delivery'. */
function isBatchDelivery(row) {
  if (!row || row.entryType === 'removal') return false;
  if (row.kind === 'inventory_feeding') return !!row.batchId;
  if (row.kind == null) return !row.sourceEventId && !!row.batchId;
  return false;
}

/**
 * Classify the pools of one event. Returns Map poolKey → 'excluded' | 'mixed' | 'included'.
 * @param {{ eventId: string, entries: object[], batches: object|object[], ceiling?: number }} input
 */
export function classifyEventPools({ eventId, entries = [], batches = {}, ceiling = RELEASED_SCHEMA_VERSION } = {}) {
  const map = Array.isArray(batches) ? Object.fromEntries(batches.map(b => [b.id, b])) : (batches || {});
  const tally = new Map();
  for (const row of entries) {
    if (row.eventId && row.eventId !== eventId) continue;
    const snap = feedSnapshot(row, map);
    if (!snap.feedTypeId) continue;
    const key = poolKey({ eventId, locationId: row.locationId, feedTypeId: snap.feedTypeId });
    const t = tally.get(key) || { budgeted: 0, excluded: 0 };
    tally.set(key, t);
    if (!isBatchDelivery(row)) continue;
    if (isBatchBudgeted(map[row.batchId], ceiling)) t.budgeted += 1; else t.excluded += 1;
  }
  const out = new Map();
  for (const [key, t] of tally) {
    out.set(key, t.excluded > 0 && t.budgeted === 0 ? 'excluded' : t.excluded > 0 ? 'mixed' : 'included');
  }
  return out;
}

/**
 * Remove the excluded pools' rows from an event's feeding entries, checks and check items.
 * @returns {{ entries, checks, items, mixed: boolean, dropped: number }}
 */
export function dropExcludedPools({ eventId, entries = [], checks = [], items = [], batches = {}, ceiling = RELEASED_SCHEMA_VERSION } = {}) {
  const states = classifyEventPools({ eventId, entries, batches, ceiling });
  const hasFlag = [...states.values()].some(s => s !== 'included');
  if (!hasFlag) return { entries, checks, items, mixed: false, dropped: 0 };
  const map = Array.isArray(batches) ? Object.fromEntries(batches.map(b => [b.id, b])) : (batches || {});
  const isDropped = row => {
    const snap = feedSnapshot(row, map);
    if (!snap.feedTypeId) return false;
    return states.get(poolKey({ eventId, locationId: row.locationId, feedTypeId: snap.feedTypeId })) === 'excluded';
  };
  const keptEntries = entries.filter(row => !isDropped(row));
  const keptItems = items.filter(row => !isDropped(row));
  return {
    entries: keptEntries,
    checks,
    items: keptItems,
    mixed: [...states.values()].includes('mixed'),
    dropped: entries.length - keptEntries.length,
  };
}
