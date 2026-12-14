/**
 * @file Stored-feed dry matter (primitive id feed.dmKg). The stamped-row
 * snapshot (moved from feed-pools.js with isStampedFeedRow and the feed-unit
 * fold it needs) and the one quantity × weight × DM% ÷ 100 rule. null means an
 * unknown conversion: each caller keeps its own unknown rule (DMI-8 estimated
 * uses 0, F1 and DMI-8 Actual keep null). Pure and store-free.
 */

/** Closed feed-unit list, in picker order. bale is a round bale. (utils/feed-units.js re-exports it.) */
export const FEED_UNITS = Object.freeze(['bale', 'sq bale', 'ton', 'kg', 'lb', 'bag']);

const ALIASES = Object.freeze({
  bal: 'bale',
  rb: 'bale',
  'round bale': 'bale',
  'square bale': 'sq bale',
  'small square': 'sq bale',
});

// Hyphens fold to spaces first, so legacy round-bale / sq-bale reach the alias lookup.
const clean = value => value.toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
const known = value => (FEED_UNITS.includes(value) ? value : ALIASES[value] ?? null);

/**
 * Normalize a typed or stored unit to its canonical list value.
 * Lower-case, hyphens to spaces, trim and collapse spaces, singular form, then aliases.
 * @returns {string|null} canonical unit, or null when not on the list
 */
export function normalizeFeedUnit(value) {
  if (typeof value !== 'string') return null;
  const cleaned = clean(value);
  if (!cleaned) return null;
  return known(cleaned) ?? (cleaned.endsWith('s') ? known(cleaned.slice(0, -1)) : null);
}

/**
 * Read-side fold for comparisons: canonical when recognised, otherwise the
 * cleaned original so unknown values never match a list unit by accident.
 */
export function foldFeedUnit(value) {
  if (typeof value !== 'string') return value ?? null;
  return normalizeFeedUnit(value) ?? (clean(value) || null);
}

const mapOf = rows => Array.isArray(rows) ? Object.fromEntries(rows.map(row => [row.id, row])) : rows || {};

/** #615 F1: a row is stamped when it has kind or feedTypeId, or a batch
 * plus both weight and DM snapshots. Legacy check items can never carry
 * feedTypeId (batch XOR feed type), so the batch+snapshots path is how
 * they freeze. Snapshot presence is != null (0 is present). */
export function isStampedFeedRow(row) {
  if (!row) return false;
  if (row.kind || row.feedTypeId) return true;
  return !!(row.batchId) && row.weightPerUnitKgSnapshot != null && row.dmPctSnapshot != null;
}

/** The conversion a feed row uses: its stamped snapshot, else (legacy) the lot's current values. */
export function feedSnapshot(row, batches) {
  const batch = mapOf(batches)[row.batchId];
  // Identity still follows kind / feedTypeId (legacy batch rows read type from the lot).
  // Conversion follows the stamped-row rule so batch+snapshot rows do not move with the lot.
  const modernIdentity = !!(row.kind || row.feedTypeId);
  const stamped = isStampedFeedRow(row);
  return {
    feedTypeId: modernIdentity ? row.feedTypeId : batch?.feedTypeId,
    // Fold on read: legacy spellings (e.g. Bale) count as their canonical unit; history is not rewritten.
    unit: foldFeedUnit(stamped ? row.unitSnapshot : batch?.unit),
    weight: stamped ? row.weightPerUnitKgSnapshot : batch?.weightPerUnitKg,
    dmPct: stamped ? row.dmPctSnapshot : batch?.dmPct,
  };
}

/**
 * Dry matter (kg) of quantity units: quantity × weight × dmPct ÷ 100.
 * quantity === 0 → 0 (even with no conversion); quantity not finite → null;
 * weight must be > 0 and dmPct finite in [0, 100], else null.
 */
export function dmKg(quantity, { weight, dmPct } = {}) {
  if (quantity === 0) return 0;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) return null;
  const w = Number(weight);
  const pct = Number(dmPct);
  if (!(w > 0) || !Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  return quantity * w * pct / 100;
}

/** dmKg of a feed row: quantity ?? remainingQuantity ?? 0, through feedSnapshot; sign -1 for removals. */
export function rowDmKg(row, batches, { sign = 1 } = {}) {
  if (!row) return null;
  const raw = row.quantity ?? row.remainingQuantity ?? 0;
  const qty = Number(raw);
  return dmKg(sign * qty, feedSnapshot(row, batches));
}
