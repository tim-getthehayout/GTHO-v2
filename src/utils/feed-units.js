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
