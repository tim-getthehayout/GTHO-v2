/**
 * @file NPK prices (primitive id prices.npk). Which price row values N/P/K,
 * and the value itself (NPK-2's registered fn delegates to npkValue). Q1 A
 * (Tim, Dec 2026): the newest row everywhere; asOf is the one-parameter
 * switch to the price in effect on a date. Pure.
 */

const rowOrder = (a, b) => (String(a.effectiveDate || '').localeCompare(String(b.effectiveDate || ''))
  || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  || String(a.id ?? '').localeCompare(String(b.id ?? '')));

/**
 * The price row to use. Default: the greatest effectiveDate (ties: later
 * createdAt, then larger id). With asOf: the latest row effective on or before
 * asOf, else the earliest row. farmId keeps that farm's rows only.
 * @returns {object|null}
 */
export function npkPriceRow(rows, { asOf = null, farmId = null } = {}) {
  let list = (rows || []).filter(Boolean);
  if (farmId != null) list = list.filter(r => r.farmId === farmId);
  if (!list.length) return null;
  const sorted = list.slice().sort(rowOrder);
  if (asOf) {
    const on = sorted.filter(r => String(r.effectiveDate || '') <= String(asOf));
    return on.length ? on[on.length - 1] : sorted[0];
  }
  return sorted[sorted.length - 1];
}

/**
 * Dollar value of N/P/K kg at one price row (nPricePerKg / pPricePerKg /
 * kPricePerKg, or n / p / k). A missing price is 0. null when row is null.
 */
export function npkValue({ nKg, pKg, kKg }, row) {
  if (!row) return null;
  const price = (perKg, short) => Number(row[perKg] ?? row[short] ?? 0) || 0;
  return nKg * price('nPricePerKg', 'n') + pKg * price('pPricePerKg', 'p') + kKg * price('kPricePerKg', 'k');
}
