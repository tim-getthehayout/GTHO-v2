/**
 * @file Record amendment (OI-0344a A3, brief design-scratch/OI-0344_NET_NUTRIENT_FLOW_2026-12-14.md §13.4):
 * product quantity → kilograms by unit NAME. kg, lb and the US short ton convert directly; any other unit
 * (bag, gallon, a custom unit) needs the "kg per {unit}" the farmer types; A4 splits it over the chosen
 * fields by area. Pure, no DOM, no store.
 */

/** Kilograms in one unit, by lower-case unit name. ton = US short ton (2,000 lb). */
export const UNIT_KG = Object.freeze({ kg: 1, lb: 0.45359237, ton: 907.18474 });

/** Kilograms in one named unit, or null when the name has no fixed conversion. */
export function unitKgFactor(unitName) {
  const key = typeof unitName === 'string' ? unitName.trim().toLowerCase() : '';
  return Object.hasOwn(UNIT_KG, key) ? UNIT_KG[key] : null;
}

/**
 * @param {number} quantity amount in the entered unit
 * @param {string} unitName the unit's name (case and spaces ignored)
 * @param {number|null} [kgPerUnit] the typed "kg per {unit}" for a unit with no fixed conversion
 * @returns {{kg: number, factor: number, typed: boolean} | {needsKgPerUnit: true}}
 */
export function quantityToKg(quantity, unitName, kgPerUnit = null) {
  const fixed = unitKgFactor(unitName);
  if (fixed != null) return { kg: quantity * fixed, factor: fixed, typed: false };
  if (Number.isFinite(kgPerUnit) && kgPerUnit > 0) return { kg: quantity * kgPerUnit, factor: kgPerUnit, typed: true };
  return { needsKgPerUnit: true };
}

/** Hectares a location counts with for the split, or null when its area is not set (0 counts as not set). */
export function splitAreaHa(loc) {
  const ha = Number(loc?.areaHectares ?? loc?.areaHa);
  return Number.isFinite(ha) && ha > 0 ? ha : null;
}

/**
 * OI-0344a A3 / A4: split a product amendment over the chosen fields by area. Used by both the sheet
 * preview and Save, so they always agree.
 *   share = field area ÷ Σ chosen areas; one field = 100 %.
 *   Some chosen fields without area → { missingArea: [names] } (Save is blocked).
 *   No chosen field with area → even split, evenSplit: true.
 *   n_kg = total kg × share × n_pct ÷ 100 (same for P and K); a blank percent stays null.
 * @param {{quantity: number, totalKg: number, product: object|null, locations: object[]}} args
 * @returns {{missingArea: string[]} | {rows: {locationId: string, share: number, qty: number, nKg: number|null, pKg: number|null, kKg: number|null, areaHa: number|null}[], evenSplit: boolean, totalAreaHa: number|null}}
 */
export function splitProductAmendment({ quantity, totalKg, product, locations }) {
  const areas = locations.map(splitAreaHa);
  const missing = locations.filter((_, i) => areas[i] == null);
  if (missing.length && missing.length < locations.length) return { missingArea: missing.map(l => l.name) };
  const evenSplit = missing.length === locations.length;
  const totalAreaHa = evenSplit ? null : areas.reduce((sum, a) => sum + a, 0);
  const nutrient = (pct, share) => (pct != null && Number.isFinite(Number(pct)) ? totalKg * share * Number(pct) / 100 : null);
  const rows = locations.map((loc, i) => {
    const share = evenSplit ? 1 / locations.length : areas[i] / totalAreaHa;
    return {
      locationId: loc.id,
      share,
      qty: quantity * share,
      nKg: nutrient(product?.nPct, share),
      pKg: nutrient(product?.pPct, share),
      kKg: nutrient(product?.kPct, share),
      areaHa: loc.areaHectares ?? loc.areaHa ?? null,
    };
  });
  return { rows, evenSplit, totalAreaHa };
}

/**
 * Split a manure spread over the chosen fields by the same area rule as a product.
 * nutrients are total kg (null stays null on every field). stampQty false (estimate A)
 * stores a null quantity on each field.
 */
export function splitManureAmendment({ quantity = null, nutrients = {}, locations, stampQty = false }) {
  const areas = locations.map(splitAreaHa);
  const missing = locations.filter((_, i) => areas[i] == null);
  if (missing.length && missing.length < locations.length) return { missingArea: missing.map(l => l.name) };
  const evenSplit = missing.length === locations.length;
  const totalAreaHa = evenSplit ? null : areas.reduce((sum, a) => sum + a, 0);
  const shareOf = (nutrient, share) => (nutrient != null && Number.isFinite(Number(nutrient)) ? Number(nutrient) * share : null);
  const rows = locations.map((loc, i) => {
    const share = evenSplit ? 1 / locations.length : areas[i] / totalAreaHa;
    return {
      locationId: loc.id,
      share,
      qty: stampQty && quantity != null ? quantity * share : null,
      nKg: shareOf(nutrients.nKg, share),
      pKg: shareOf(nutrients.pKg, share),
      kKg: shareOf(nutrients.kKg, share),
      areaHa: loc.areaHectares ?? loc.areaHa ?? null,
    };
  });
  return { rows, evenSplit, totalAreaHa };
}
