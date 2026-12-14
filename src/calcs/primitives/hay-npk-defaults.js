/**
 * @file Default hay N/P/K % of dry matter when a batch and its feed type have
 * no forage test. Elemental, two decimals. Cited book values, not a farm
 * measurement. A test on the batch or feed type always wins (nutrient-pct.js).
 * Pure: no clock, no user-facing sentences.
 */

/** Spec 5.4 table order. Unions of kinds keep this order. */
export const HAY_KIND_ORDER = Object.freeze(['grass', 'mixed', 'legume', 'peanut', 'silage']);

/** Elemental % of dry matter, N / P / K. Grain, supplement and other have no row. */
export const HAY_NPK_DEFAULTS = Object.freeze({
  grass: Object.freeze({ n: 2.10, p: 0.38, k: 1.98 }),
  mixed: Object.freeze({ n: 1.84, p: 0.29, k: 1.74 }),
  legume: Object.freeze({ n: 3.12, p: 0.31, k: 2.18 }),
  peanut: Object.freeze({ n: 1.82, p: 0.16, k: 1.63 }),
  silage: Object.freeze({ n: 2.16, p: 0.29, k: 2.19 }),
});

/**
 * Citation data for the Calculations reference block. Sentences live in
 * en.json under the basis keys; this object only carries the published facts.
 */
export const HAY_NPK_CITATION = Object.freeze({
  publisher: 'University of Arkansas Division of Agriculture, Cooperative Extension Service',
  title: 'Composition of Selected Livestock Feeds',
  author: 'Gadberry',
  documentCode: 'FSA3043-PD-6-2015RV',
  url: 'https://www.uaex.uada.edu/publications/pdf/FSA-3043.pdf',
  basisKeys: Object.freeze({
    nFromCp: 'calculations.hayDefaults.nFromCp',
    override: 'calculations.hayDefaults.override',
    unit: 'calculations.hayDefaults.unit',
  }),
});

/** Kind priority, then keywords. A token matches when it equals or starts with a keyword. */
const KIND_KEYWORDS = Object.freeze([
  ['legume', Object.freeze(['alfalfa', 'clover', 'legume'])],
  ['peanut', Object.freeze(['peanut'])],
  ['mixed', Object.freeze(['mixed'])],
  ['grass', Object.freeze(['grass', 'bermuda', 'bahia', 'fescue', 'orchard', 'ryegrass', 'timothy'])],
  ['silage', Object.freeze(['baleage', 'haylage', 'silage'])],
]);

const SILAGE_CATEGORIES = new Set(['silage', 'haylage', 'balage']);

function letterTokens(name) {
  return String(name || '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

/**
 * Hay kind named by a forage-type or feed-type name, or null.
 * Species words win over stored-form words: the first kind in KIND_KEYWORDS
 * whose keyword matches any letter token is the result. "mix" is not "mixed".
 * @param {string} name
 * @returns {'grass'|'mixed'|'legume'|'peanut'|'silage'|null}
 */
export function hayKindFromName(name) {
  const tokens = letterTokens(name);
  if (tokens.length === 0) return null;
  for (const [kind, keywords] of KIND_KEYWORDS) {
    const hit = tokens.some(token => keywords.some(keyword => token === keyword || token.startsWith(keyword)));
    if (hit) return kind;
  }
  return null;
}

/**
 * Derived hay kind. Forage-type name, then feed-type name, then category.
 * Category hay falls back to grass and is flagged assumed. No match returns null.
 * @returns {{ kind: string, assumed: boolean }|null}
 */
export function hayKindFor({ feedType, forageType } = {}) {
  const fromForage = hayKindFromName(forageType?.name);
  if (fromForage) return { kind: fromForage, assumed: false };
  const fromName = hayKindFromName(feedType?.name);
  if (fromName) return { kind: fromName, assumed: false };
  const category = String(feedType?.category || '').toLowerCase();
  if (SILAGE_CATEGORIES.has(category)) return { kind: 'silage', assumed: false };
  if (category === 'hay') return { kind: 'grass', assumed: true };
  return null;
}

/** De-duplicated kind ids in the section 5.4 table order. */
export function orderHayKinds(ids) {
  const present = new Set(ids || []);
  return HAY_KIND_ORDER.filter(id => present.has(id));
}
