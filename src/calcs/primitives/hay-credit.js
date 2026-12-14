/**
 * @file Leftover-hay NPK credit (primitive id npk.residualCredit). Moved from
 * location-metrics.js (residualFeedNpkForLocation): the N/P/K left on a
 * location by close readings of closed events in a window. DM through
 * feed.dmKg, percents through feed.npkPct. The hover notes stay with the
 * Locations screen. Pure.
 */
import { feedSnapshot, dmKg } from './feed-dm.js';
import { resolveFeedNpkPercents } from './nutrient-pct.js';

const mapById = rows => (Array.isArray(rows) ? Object.fromEntries(rows.map(r => [r.id, r])) : rows || {});

/**
 * Residual-feed NPK (R1) left on locationId from close readings in the window.
 * OI-0276 (amends R1): a positive residual with no N/P/K %, or no weight / DM,
 * contributes 0 and is reported as skipped; it never nulls the totals.
 * known stays true; skippedNoPct / skippedNoWeightDm count the skips.
 */
export function residualCredit(locationId, {
  windowStart,
  windowEnd,
  events = [],
  feedChecks = [],
  feedCheckItems = [],
  batches = {},
  feedTypes = {},
  batchNutritionalProfiles = [],
} = {}) {
  const batchMap = mapById(batches);
  const typeMap = mapById(feedTypes);
  let nKg = 0;
  let pKg = 0;
  let kKg = 0;
  let skippedNoPct = 0;
  let skippedNoWeightDm = 0;

  for (const check of feedChecks || []) {
    if (!check?.isCloseReading) continue;
    if (!check.date || check.date < windowStart || check.date > windowEnd) continue;
    const event = (events || []).find(e => e.id === check.eventId);
    if (!event?.dateOut) continue;
    // Residual only counts when the close reading is in-window for a closed event.
    const items = (feedCheckItems || []).filter(i => i.feedCheckId === check.id && i.locationId === locationId);
    for (const item of items) {
      const qty = Number(item.remainingQuantity);
      if (!(Number.isFinite(qty)) || qty <= 0) continue;
      const batch = item.batchId ? batchMap[item.batchId] : null;
      const snap = feedSnapshot(item, batchMap);
      // A DM % of 0 credits nothing and is reported as missing (OI-0276), as before.
      const dmMass = Number(snap.dmPct) > 0 ? dmKg(qty, { weight: snap.weight, dmPct: Number(snap.dmPct) }) : null;
      if (dmMass == null) {
        skippedNoWeightDm += 1; // OI-0276: adds 0
        continue;
      }
      const feedTypeId = snap.feedTypeId || item.feedTypeId || batch?.feedTypeId || null;
      const pct = resolveFeedNpkPercents({
        batchId: item.batchId,
        feedTypeId,
        batchNutritionalProfiles,
        feedTypes: typeMap,
      });
      if (pct.n == null || pct.p == null || pct.k == null) {
        skippedNoPct += 1; // OI-0276: adds 0
        continue;
      }
      nKg += dmMass * pct.n / 100;
      pKg += dmMass * pct.p / 100;
      kKg += dmMass * pct.k / 100;
    }
  }

  return { nKg, pKg, kKg, known: true, skippedNoPct, skippedNoWeightDm };
}
