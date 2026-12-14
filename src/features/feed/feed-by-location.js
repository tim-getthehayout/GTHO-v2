/**
 * @file Feed by storage location (brief session_briefs/OI0311_FEED_LOCATIONS_2026-12-13.md
 * §4.2, §4.3, §5.1, §10). Pure and store-free: callers pass one getAll of each
 * table per render, so nothing here filters the balances array per batch.
 *
 * A storage location is where a batch's feed sits (batch_location_balances);
 * it is not the delivery paddock (event_feed_entries.location_id).
 */

const STOCK_EPSILON = 1e-9;

// Pluralizes a feed package unit ('bale' to 'bales'). Moved here from delivery.js
// so every feed count on screen shares one wording helper.
const PLURAL_UNITS = { 'round-bale': 'bales', 'square-bale': 'bales', bale: 'bales', tub: 'tubs', bag: 'bags', ton: 'tons', lb: 'lbs', kg: 'kg' };
const SINGULAR_UNITS = { 'round-bale': 'bale', 'square-bale': 'bale', bale: 'bale', tub: 'tub', bag: 'bag', ton: 'ton', lb: 'lb', kg: 'kg' };

/** The plural unit word ('bales'); 'units' when there is no unit. */
export function pluralUnit(unit) {
  return PLURAL_UNITS[unit] || (unit ? unit + 's' : 'units');
}

/**
 * The one count wording used by By batch, By location and Log feeding:
 * "1 bale", "60 bales", "0.5 bales" (only exactly 1 is singular).
 */
export function countLabel(quantity, unit) {
  const n = Number(quantity);
  const word = n === 1 ? (SINGULAR_UNITS[unit] || unit || 'unit') : pluralUnit(unit);
  return `${quantity} ${word}`;
}
const byName = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });

/** Balance rows indexed by batch id (one pass). */
export function indexBalancesByBatch(balances = []) {
  const index = new Map();
  for (const row of balances || []) {
    if (!index.has(row.batchId)) index.set(row.batchId, []);
    index.get(row.batchId).push(row);
  }
  return index;
}

/** Locations indexed by id. */
export function indexById(rows = []) {
  return new Map((rows || []).map(row => [row.id, row]));
}

/**
 * By batch location lines (§4.2): positive holdings sorted by location name
 * A to Z, each { locationId, name, quantity }. noLocation is true only when
 * the batch has no balance rows at all.
 */
export function batchPlaceLines(batchId, balancesByBatch, locationsById) {
  const rows = balancesByBatch.get(batchId) || [];
  const lines = rows
    .filter(row => Number(row.quantity) > STOCK_EPSILON)
    .map(row => ({ locationId: row.locationId, name: locationsById.get(row.locationId)?.name || '?', quantity: Number(row.quantity) }))
    .sort((a, b) => byName(a.name, b.name));
  return { lines, noLocation: rows.length === 0 };
}

/**
 * By location (§4.3, also Log feeding §5.1): one section per storage location
 * with stock, A to Z, a location that no longer exists last as "?", then
 * { locationId: null } for unplaced stock. Archived batches, zero rows and
 * batches with nothing left never appear. Rows: feed type A to Z (no feed
 * type sorts as "Other", last), then batch name A to Z.
 * @returns {Array<{ locationId: string|null, name: string|null, missing: boolean,
 *   rows: Array<{ batch: object, quantity: number, feedTypeName: string|null, alsoElsewhere: boolean }> }>}
 */
export function groupFeedByLocation({ batches = [], balances = [], locations = [], feedTypes = [] } = {}) {
  const balancesByBatch = indexBalancesByBatch(balances);
  const locationsById = indexById(locations);
  const feedTypesById = indexById(feedTypes);
  const sections = new Map();
  const section = (locationId) => {
    if (!sections.has(locationId)) {
      const loc = locationId ? locationsById.get(locationId) : null;
      sections.set(locationId, { locationId, name: locationId ? (loc?.name || '?') : null, missing: !!locationId && !loc, rows: [] });
    }
    return sections.get(locationId);
  };
  for (const batch of batches || []) {
    if (!batch || batch.archived) continue;
    const feedTypeName = feedTypesById.get(batch.feedTypeId)?.name || null;
    const feedTypeId = feedTypeName ? batch.feedTypeId : null;
    const rows = balancesByBatch.get(batch.id) || [];
    if (!rows.length) {
      if (Number(batch.remaining) > STOCK_EPSILON) section(null).rows.push({ batch, quantity: Number(batch.remaining), feedTypeId, feedTypeName, alsoElsewhere: false });
      continue;
    }
    const holdings = rows.filter(row => Number(row.quantity) > STOCK_EPSILON);
    for (const row of holdings) {
      section(row.locationId).rows.push({ batch, quantity: Number(row.quantity), feedTypeId, feedTypeName, alsoElsewhere: holdings.length > 1 });
    }
  }
  const rowOrder = (a, b) => {
    if (!a.feedTypeName !== !b.feedTypeName) return a.feedTypeName ? -1 : 1;
    return byName(a.feedTypeName, b.feedTypeName) || byName(a.batch.name, b.batch.name);
  };
  const out = [...sections.values()];
  for (const s of out) s.rows.sort(rowOrder);
  const rank = (s) => (s.locationId == null ? 2 : s.missing ? 1 : 0);
  return out.sort((a, b) => rank(a) - rank(b) || byName(a.name, b.name));
}

/**
 * Feed-type sub-groups of one section's rows (Log feeding, brief §5.1): ordered
 * by feed-type name A to Z, batches by name A to Z inside; a batch with no feed
 * type goes under "Other", last. A one-type section still has its group.
 * @returns {Array<{ feedTypeId: string|null, name: string|null, rows: object[] }>}
 */
export function groupRowsByFeedType(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.feedTypeId || null;
    if (!groups.has(key)) groups.set(key, { feedTypeId: key, name: key ? row.feedTypeName : null, rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()]
    .map(g => ({ ...g, rows: [...g.rows].sort((a, b) => byName(a.batch.name, b.batch.name)) }))
    .sort((a, b) => (!a.name - !b.name) || byName(a.name, b.name));
}

/** Per-device view choice (§3, Tim Q-L2 B): 'batch' or 'location'; a missing or bad value reads as 'location'. */
export const FEED_VIEW_KEY = 'gtho_feed_view';
export function readFeedView(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(FEED_VIEW_KEY) === 'batch' ? 'batch' : 'location';
  } catch {
    return 'location';
  }
}
export function writeFeedView(view, storage = globalThis.localStorage) {
  try {
    storage?.setItem(FEED_VIEW_KEY, view === 'location' ? 'location' : 'batch');
  } catch {
    // Private mode or a full store: the choice just isn't remembered.
  }
}
