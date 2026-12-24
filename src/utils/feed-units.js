/** @file Shared closed feed-unit list for feed types, batches and pool counting.
 * Stored values are the canonical strings below. Legacy spellings are folded on
 * read and normalized on save; existing records are never rewritten here.
 * The list, normalize and fold live in calcs/primitives/feed-dm.js (the feed
 * snapshot needs the fold and the primitives stay pure); re-exported here.
 */
import { FEED_UNITS, normalizeFeedUnit } from '../calcs/primitives/feed-dm.js';

export { FEED_UNITS, normalizeFeedUnit, foldFeedUnit } from '../calcs/primitives/feed-dm.js';

/** Locale key for each canonical unit's picker label. */
export const FEED_UNIT_LABEL_KEYS = Object.freeze({
  bale: 'feed.unitBale',
  'sq bale': 'feed.unitSqBale',
  ton: 'feed.unitTon',
  kg: 'feed.unitKg',
  lb: 'feed.unitLb',
  bag: 'feed.unitBag',
});

/** Units an event feed pool may count in (every list unit); others fall back to mass (kg). */
export const POOL_COUNT_UNITS = Object.freeze(new Set(FEED_UNITS));

/** Canonical value for a derived write, or the original when unrecognised. */
export function canonicalOrOriginal(value) {
  return normalizeFeedUnit(value) ?? value;
}

// Item #5b (standard feed-unit labels, plural when there is more than one of a
// unit). Display only: stored unit values, input option lists and writes are unchanged.
// Capitalization is the standard label's own, everywhere, including mid-sentence.
const FEED_UNIT_LABELS = Object.freeze({
  bale: Object.freeze({ singular: 'Round bale', plural: 'Round bales' }),
  'sq bale': Object.freeze({ singular: 'Sq bale', plural: 'Sq bales' }),
  ton: Object.freeze({ singular: 'Ton', plural: 'Tons' }),
  bag: Object.freeze({ singular: 'Bag', plural: 'Bags' }),
  lb: Object.freeze({ singular: 'lb', plural: 'lbs' }),
  kg: Object.freeze({ singular: 'kg', plural: 'kg' }),
});

/** Canonical unit for display; a trailing period (legacy "lb.") is ignored. */
function canonicalDisplayUnit(unit) {
  const direct = normalizeFeedUnit(unit);
  if (direct) return direct;
  if (typeof unit === 'string' && /\.\s*$/.test(unit)) return normalizeFeedUnit(unit.replace(/\.\s*$/, ''));
  return null;
}

/**
 * The number as printed, parsed back: "1.0" and "1.00" equal 1. A ratio text
 * ("60/100") is judged by its denominator, the total the unit describes.
 */
function displayedCount(count) {
  if (typeof count === 'number') return count;
  let text = String(count).trim().replace(/\u2212/g, '-');
  if (text.includes('/')) text = text.slice(text.lastIndexOf('/') + 1).trim();
  text = text.replace(/,/g, '');
  return text === '' ? NaN : Number(text);
}

/** Singular only when the displayed count is exactly 1 (or -1); no count is a bare unit name, singular. */
function wantsPlural(count, form) {
  if (form === 'singular') return false;
  if (form === 'plural') return true;
  if (count === null || count === undefined) return false;
  const n = displayedCount(count);
  if (Number.isNaN(n)) return false;
  return Math.abs(n) !== 1;
}

/**
 * Standard feed-unit label for a stored unit, singular or plural by count.
 * @param {string|null|undefined} unit stored unit text
 * @param {number|string|null} [count] the quantity shown next to the unit (number, displayed string, or "remaining/quantity" ratio); null = no count
 * @param {{ form?: 'auto'|'singular'|'plural' }} [options]
 */
export function feedUnitLabel(unit, count = null, { form = 'auto' } = {}) {
  const plural = wantsPlural(count, form);
  const canonical = canonicalDisplayUnit(unit);
  if (canonical) return FEED_UNIT_LABELS[canonical][plural ? 'plural' : 'singular'];
  const stored = typeof unit === 'string' ? unit.trim() : '';
  if (!stored) return plural ? 'units' : 'unit';
  if (!plural || /s$/i.test(stored)) return stored;
  return `${stored}s`;
}

/** "quantity label", e.g. "20 Round bales", "1 lb", "1.5 Tons". */
export function feedQuantityLabel(quantity, unit) {
  return `${quantity} ${feedUnitLabel(unit, quantity)}`;
}
