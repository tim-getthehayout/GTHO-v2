import { RELEASED_SCHEMA_VERSION } from '../data/schema-release.js';
import { replayFeedPools } from './feed-pools.js';
/** @file Feed state helpers — OI-0135, OI-0139. */

import { getAll } from '../data/store.js';
import { rowInstant } from '../utils/date-utils.js';
const signedQuantity = entry => (entry.entryType === 'removal' ? -1 : 1) * (Number(entry.quantity) || 0);

/**
 * Resolve the live-remaining stored-feed quantity per (batch, location) for an
 * event. Per pair:
 *   - If at least one prior feed check exists, live = `latestCheck.remainingQuantity
 *     + Σ deliveries with (date, time) at or after the latest check's (date, time)`.
 *   - If no prior check exists, fall back to `Σ all deliveries` for the pair.
 *
 * At an identical stamp the check is applied first and the delivery is added
 * after it (Tim t2511u #4). A delivery saved at the same `(date, time)` as the
 * latest check is still on the paddock. The released app replays pools
 * (schema >= 43); this legacy path uses the same `>=` rule so the two cannot disagree.
 *
 * Used by move-wizard Step 3 render + Step 1 close-reading write, sub-move
 * close's display hint, and the feed-check sheet's prefill (OI-0139). Single
 * source of truth across all four surfaces.
 *
 * @param {string} eventId
 * @returns {Object<string, number>} keyed by `${batchId}|${locationId}`
 */
export function getLiveRemainingForMove(eventId) {
  if(RELEASED_SCHEMA_VERSION>=43)return Object.fromEntries([...replayFeedPools({eventId,entries:getAll('eventFeedEntries'),checks:getAll('eventFeedChecks'),items:getAll('eventFeedCheckItems'),batches:getAll('batches'),feedTypes:getAll('feedTypes')}).values()].map(pool=>[`${pool.feedTypeId}|${pool.locationId}`,pool.q]));
  const feedEntries = getAll('eventFeedEntries').filter(e => e.eventId === eventId);
  const allChecks = getAll('eventFeedChecks')
    .filter(fc => fc.eventId === eventId)
    .sort((a, b) => {
      const ad = rowInstant(a.date, a.time);
      const bd = rowInstant(b.date, b.time);
      return bd.localeCompare(ad); // most recent first
    });
  const checkItems = getAll('eventFeedCheckItems');

  // 1. Seed every (batch, location) pair with the lifetime delivery sum.
  const result = {};
  for (const e of feedEntries) {
    const key = `${e.batchId}|${e.locationId}`;
    result[key] = (result[key] ?? 0) + signedQuantity(e);
  }

  // 2. For every pair that has at least one check, override the seed with
  //    `latestCheck.remainingQuantity + Σ deliveries at or after the check`.
  const seen = new Set();
  for (const fc of allChecks) {
    const fcStamp = rowInstant(fc.date, fc.time);
    const items = checkItems.filter(ci => ci.feedCheckId === fc.id);
    for (const ci of items) {
      const key = `${ci.batchId}|${ci.locationId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const postCheckDeliveries = feedEntries
        .filter(e => e.batchId === ci.batchId && e.locationId === ci.locationId)
        .filter(e => rowInstant(e.date, e.time) >= fcStamp)
        .reduce((sum, e) => sum + signedQuantity(e), 0);
      result[key] = (Number(ci.remainingQuantity) || 0) + postCheckDeliveries;
    }
  }
  return result;
}
