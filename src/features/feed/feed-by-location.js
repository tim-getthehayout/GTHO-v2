/**
 * @file Feed by storage location (brief session_briefs/OI0311_FEED_LOCATIONS_2026-12-13.md
 * §4.2, §4.3, §5.1, §10). Pure and store-free: callers pass one getAll of each
 * table per render, so nothing here filters the balances array per batch.
 *
 * A storage location is where a batch's feed sits (batch_location_balances);
 * it is not the delivery paddock (event_feed_entries.location_id).
 */

const STOCK_EPSILON = 1e-9;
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
    const rows = balancesByBatch.get(batch.id) || [];
    if (!rows.length) {
      if (Number(batch.remaining) > STOCK_EPSILON) section(null).rows.push({ batch, quantity: Number(batch.remaining), feedTypeName, alsoElsewhere: false });
      continue;
    }
    const holdings = rows.filter(row => Number(row.quantity) > STOCK_EPSILON);
    for (const row of holdings) {
      section(row.locationId).rows.push({ batch, quantity: Number(row.quantity), feedTypeName, alsoElsewhere: holdings.length > 1 });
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

/** Per-device view choice (§3): 'batch' or 'location'; anything else reads as 'batch'. */
export const FEED_VIEW_KEY = 'gtho_feed_view';
export function readFeedView(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(FEED_VIEW_KEY) === 'location' ? 'location' : 'batch';
  } catch {
    return 'batch';
  }
}
export function writeFeedView(view, storage = globalThis.localStorage) {
  try {
    storage?.setItem(FEED_VIEW_KEY, view === 'location' ? 'location' : 'batch');
  } catch {
    // Private mode or a full store: the choice just isn't remembered.
  }
}
