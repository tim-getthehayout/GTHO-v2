/**
 * @file Stored-feed N/P/K percents (primitive id feed.npkPct). One resolution
 * for leftover-hay credit and any stored-feed NPK figure: the batch's latest
 * nutritional profile (by testedAt), else the feed type, per nutrient.
 * Moved from location-metrics.js (resolveResidualNpkPercents). Pure.
 */

function finitePct(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const mapById = rows => (Array.isArray(rows) ? Object.fromEntries(rows.map(r => [r.id, r])) : rows || {});

/**
 * N/P/K % for a batch / feed type: latest profile first, each nutrient falling
 * back to the feed type. source names where N/P/K came from ('batch' when any
 * value came from the profile, else 'feedType' when any came from the type).
 * @returns {{ n: number|null, p: number|null, k: number|null, source: 'batch'|'feedType'|null }}
 */
export function resolveFeedNpkPercents({ batchId, feedTypeId, batchNutritionalProfiles = [], feedTypes = {} } = {}) {
  const types = mapById(feedTypes);
  let n = null;
  let p = null;
  let k = null;
  let source = null;
  if (batchId) {
    const latest = (batchNutritionalProfiles || [])
      .filter(pr => pr.batchId === batchId)
      .slice()
      .sort((a, b) => String(b.testedAt || '').localeCompare(String(a.testedAt || '')))[0];
    if (latest) {
      n = finitePct(latest.nPct);
      p = finitePct(latest.pPct);
      k = finitePct(latest.kPct);
      if (n != null || p != null || k != null) source = 'batch';
    }
  }
  const ft = feedTypeId ? types[feedTypeId] : null;
  const fromType = { n: n == null, p: p == null, k: k == null };
  if (n == null) n = finitePct(ft?.nPct);
  if (p == null) p = finitePct(ft?.pPct);
  if (k == null) k = finitePct(ft?.kPct);
  if (!source && ((fromType.n && n != null) || (fromType.p && p != null) || (fromType.k && k != null))) source = 'feedType';
  return { n, p, k, source };
}
