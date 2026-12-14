/**
 * @file Stored-feed N/P/K percents (primitive id feed.npkPct). One resolution
 * for leftover-hay credit and any stored-feed NPK figure: the batch's latest
 * nutritional profile (by testedAt), else the feed type, else the hay-kind
 * default, per nutrient. Crude protein is not read. Pure.
 */
import { HAY_NPK_DEFAULTS, hayKindFor } from './hay-npk-defaults.js';

function finitePct(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const mapById = rows => (Array.isArray(rows) ? Object.fromEntries(rows.map(r => [r.id, r])) : rows || {});

/**
 * N/P/K % for a batch / feed type. Each nutrient falls through: latest profile,
 * then the feed type, then the hay-kind default. sources is the authority
 * ('tested_batch' | 'tested_feed_type' | 'default' | null). source is the
 * legacy summary: 'batch' when any filled nutrient came from the profile,
 * else 'feedType' when any came from the type, else 'default' only when every
 * filled nutrient came from a default, else null.
 * @returns {{ n: number|null, p: number|null, k: number|null, source: 'batch'|'feedType'|'default'|null, sources: {n: string|null, p: string|null, k: string|null}, hayKind: string|null, kindAssumed: boolean }}
 */
export function resolveFeedNpkPercents({
  batchId,
  feedTypeId,
  batchNutritionalProfiles = [],
  feedTypes = {},
  forageTypes = {},
} = {}) {
  const types = mapById(feedTypes);
  const forages = mapById(forageTypes);
  const sources = { n: null, p: null, k: null };
  let n = null;
  let p = null;
  let k = null;
  if (batchId) {
    const latest = (batchNutritionalProfiles || [])
      .filter(pr => pr.batchId === batchId)
      .slice()
      .sort((a, b) => String(b.testedAt || '').localeCompare(String(a.testedAt || '')))[0];
    if (latest) {
      n = finitePct(latest.nPct);
      p = finitePct(latest.pPct);
      k = finitePct(latest.kPct);
      if (n != null) sources.n = 'tested_batch';
      if (p != null) sources.p = 'tested_batch';
      if (k != null) sources.k = 'tested_batch';
    }
  }
  const ft = feedTypeId ? types[feedTypeId] : null;
  if (n == null && finitePct(ft?.nPct) != null) {
    n = finitePct(ft.nPct);
    sources.n = 'tested_feed_type';
  }
  if (p == null && finitePct(ft?.pPct) != null) {
    p = finitePct(ft.pPct);
    sources.p = 'tested_feed_type';
  }
  if (k == null && finitePct(ft?.kPct) != null) {
    k = finitePct(ft.kPct);
    sources.k = 'tested_feed_type';
  }
  const forageType = ft?.forageTypeId ? forages[ft.forageTypeId] : null;
  const kindInfo = hayKindFor({ feedType: ft, forageType });
  const hayKind = kindInfo?.kind || null;
  const kindAssumed = kindInfo?.assumed === true;
  const defaults = hayKind ? HAY_NPK_DEFAULTS[hayKind] : null;
  if (defaults) {
    if (n == null) {
      n = defaults.n;
      sources.n = 'default';
    }
    if (p == null) {
      p = defaults.p;
      sources.p = 'default';
    }
    if (k == null) {
      k = defaults.k;
      sources.k = 'default';
    }
  }
  const filled = [sources.n, sources.p, sources.k].filter(Boolean);
  let source = null;
  if (filled.some(level => level === 'tested_batch')) source = 'batch';
  else if (filled.some(level => level === 'tested_feed_type')) source = 'feedType';
  else if (filled.length > 0 && filled.every(level => level === 'default')) source = 'default';
  return { n, p, k, source, sources, hayKind, kindAssumed };
}
