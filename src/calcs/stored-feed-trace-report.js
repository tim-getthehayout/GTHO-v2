/**
 * @file FED-29 stored feed trace. Report #6 batch columns plus each exact delivery.
 * Pool carry and pool removal rows are not attributed to a batch.
 * There is no proportional split of mixed-pool feed.
 * supplier is read only when supplierReleased is true.
 * A picked range filters deliveries by date. Batches stay the full on-hand list,
 * so a batch with no delivery in the range is kept and marked with no deliveries.
 * Historical feedings are not an input.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { computeStoredFeedInventory } from './stored-feed-inventory-report.js';
import { feedSnapshot } from './primitives/feed-dm.js';
import { groupWindowDaySpanFn } from './primitives/windows.js';
import { localInstantMs, withZone } from './primitives/time.js';
import { hasClock } from '../utils/date-utils.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const FEED_TRACE_POOL_NOTE = 'Feed carried between events is tracked by feed type, not by batch.';

function dayOf(value) {
  if (typeof value !== 'string' || value.length < 10) return '';
  const day = value.slice(0, 10);
  return DATE.test(day) ? day : '';
}

function isBatchDelivery(entry) {
  if (!entry || entry.batchId == null || entry.batchId === '') return false;
  if (entry.kind === 'pool_carry' || entry.kind === 'pool_removal') return false;
  return (entry.entryType ?? 'delivery') === 'delivery';
}

function groupsAt(entry, { events, groupWindows, groups, paddockWindows, today }) {
  const date = dayOf(entry?.date);
  if (!date) return [];
  const through = today && today > date ? today : date;
  const spanOf = groupWindowDaySpanFn({
    events: events || [],
    paddockWindows: paddockWindows || [],
    groupWindows: groupWindows || [],
    today: through,
  });
  const timed = hasClock(entry.time);
  const at = timed ? localInstantMs(date, entry.time) : null;
  const found = [];
  const seen = new Set();
  for (const gw of groupWindows || []) {
    if (!gw || gw.eventId !== entry.eventId || !gw.groupId) continue;
    const span = spanOf(gw, date);
    if (!span || !(span.endMs > span.startMs)) continue;
    if (timed && !(at >= span.startMs && at < span.endMs)) continue;
    if (seen.has(gw.groupId)) continue;
    seen.add(gw.groupId);
    const group = (groups || []).find((item) => item && item.id === gw.groupId);
    found.push({ groupId: gw.groupId, name: group?.name || '' });
  }
  found.sort((a, b) => a.name.localeCompare(b.name) || String(a.groupId).localeCompare(String(b.groupId)));
  return found;
}

function collapseBatch(rows) {
  const first = rows[0];
  const names = [];
  let onHand = 0;
  let onHandKnown = true;
  let dm = 0;
  let dmKnown = true;
  for (const row of rows) {
    if (row.locationName && !names.includes(row.locationName)) names.push(row.locationName);
    if (row.onHandQty == null) onHandKnown = false;
    else onHand += row.onHandQty;
    if (row.onHandDmKg == null) dmKnown = false;
    else dm += row.onHandDmKg;
  }
  const batch = {
    batchId: first.batchId,
    name: first.name || '',
    feedTypeId: first.feedTypeId ?? null,
    feedTypeName: first.feedTypeName || null,
    source: first.source,
    sourceGroup: first.sourceGroup,
    sourceFieldId: first.sourceFieldId ?? null,
    sourceFieldName: first.sourceFieldName || null,
    originalQty: first.originalQty,
    onHandQty: onHandKnown ? onHand : null,
    unit: first.unit || '',
    onHandDmKg: dmKnown ? dm : null,
    locationName: names.join(', '),
    date: first.date || null,
    archived: !!first.archived,
  };
  if (Object.prototype.hasOwnProperty.call(first, 'supplier')) batch.supplier = first.supplier ?? null;
  return batch;
}

/**
 * @param {object} args
 * @param {boolean} [args.supplierReleased] default false. When false, supplier is not read.
 */
export function computeStoredFeedTrace(args = {}) {
  const run = () => buildTrace(args);
  return args.tz ? withZone(args.tz, run) : run();
}

function buildTrace({
  batches = [],
  batchLocationBalances = [],
  batchMoves = [],
  locations = [],
  feedTypes = [],
  harvestEvents = [],
  harvestEventFields = [],
  feedEntries = [],
  events = [],
  groupWindows = [],
  groups = [],
  paddockWindows = [],
  windowStart = null,
  countedThrough = null,
  mode = 'all',
  includeArchived = false,
  supplierReleased = false,
  today = null,
} = {}) {
  const released = supplierReleased === true;
  const dated = mode !== 'all';
  const emptyRange = dated && !!windowStart && !!countedThrough && countedThrough < windowStart;
  if (emptyRange) {
    return {
      supplierReleased: released,
      emptyRange: true,
      mode,
      poolNote: FEED_TRACE_POOL_NOTE,
      batches: [],
    };
  }

  const inventory = computeStoredFeedInventory({
    batches,
    batchLocationBalances,
    batchMoves,
    locations,
    feedTypes,
    harvestEvents,
    harvestEventFields,
    mode: 'all',
    includeArchived,
    supplierReleased: released,
  });

  const locById = new Map((locations || []).filter((loc) => loc && loc.id).map((loc) => [loc.id, loc]));
  const eventById = new Map((events || []).filter((event) => event && event.id).map((event) => [event.id, event]));
  const batchById = new Map((batches || []).filter((batch) => batch && batch.id).map((batch) => [batch.id, batch]));

  const deliveriesByBatch = new Map();
  for (const entry of feedEntries || []) {
    if (!isBatchDelivery(entry)) continue;
    const date = dayOf(entry.date);
    if (dated && (!date || date < windowStart || date > countedThrough)) continue;
    if (!deliveriesByBatch.has(entry.batchId)) deliveriesByBatch.set(entry.batchId, []);
    const batch = batchById.get(entry.batchId);
    const snap = feedSnapshot(entry, batch ? [batch] : []);
    const event = eventById.get(entry.eventId);
    deliveriesByBatch.get(entry.batchId).push({
      deliveryId: entry.id ?? null,
      deliveryDate: date || null,
      deliveryTime: hasClock(entry.time) ? String(entry.time) : null,
      eventId: entry.eventId ?? null,
      eventName: event?.name || null,
      deliveryLocationId: entry.locationId ?? null,
      deliveryLocationName: locById.get(entry.locationId)?.name || null,
      sourceLocationId: entry.sourceLocationId ?? null,
      sourceLocationName: entry.sourceLocationId ? (locById.get(entry.sourceLocationId)?.name || null) : null,
      quantity: typeof entry.quantity === 'number' && Number.isFinite(entry.quantity) ? entry.quantity : null,
      unit: snap.unit || batch?.unit || '',
      groups: groupsAt(entry, { events, groupWindows, groups, paddockWindows, today }),
    });
  }

  for (const list of deliveriesByBatch.values()) {
    list.sort((a, b) => String(a.deliveryDate || '').localeCompare(String(b.deliveryDate || ''))
      || String(a.deliveryTime || '').localeCompare(String(b.deliveryTime || ''))
      || String(a.deliveryId || '').localeCompare(String(b.deliveryId || '')));
  }

  const out = [];
  for (const group of inventory.groups || []) {
    const byBatch = new Map();
    for (const row of group.rows || []) {
      if (!byBatch.has(row.batchId)) byBatch.set(row.batchId, []);
      byBatch.get(row.batchId).push(row);
    }
    for (const rows of byBatch.values()) {
      const batch = collapseBatch(rows);
      batch.deliveries = deliveriesByBatch.get(batch.batchId) || [];
      out.push(batch);
    }
  }

  return {
    supplierReleased: released,
    emptyRange: false,
    mode,
    poolNote: FEED_TRACE_POOL_NOTE,
    batches: out,
  };
}

/** Flat lines in batch order. A batch with no deliveries keeps one line. */
export function traceLines(result) {
  const lines = [];
  for (const batch of result?.batches || []) {
    const { deliveries, ...rest } = batch;
    if (!deliveries || !deliveries.length) {
      lines.push({ ...rest, noDeliveries: true });
      continue;
    }
    for (const delivery of deliveries) {
      lines.push({ ...rest, ...delivery, noDeliveries: false });
    }
  }
  return lines;
}

registerCalc({
  name: 'FED-29',
  primitives: ['feed.dmKg', 'windows.groupPresence', 'time.calendar'],
  title: 'Stored feed trace',
  category: 'feed',
  description: 'Each stored batch and the exact deliveries of that batch: where it was fed, when, and which groups were there. Feed carried between events is not given to a batch. Supplier is left out unless the caller asks for it.',
  formula: 'A delivery is an event feed entry with a batch and entry type delivery. Groups are the event group windows live at the delivery time, or live at any time that day when the delivery has no time. Removals, pool carry and pool removal are left out.',
  source: 'GTHO rule',
  ruling: 'Reports Hub Phase 2 (ask-qjjbys)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['Reports'],
  connector: { folded: 'stored feed trace: on-hand dry matter uses the same dmKg helper as stored feed inventory' },
  inputs: [
    { name: 'batches', type: 'object[]', unit: 'batches' },
    { name: 'feedEntries', type: 'object[]', unit: 'deliveries' },
    { name: 'supplierReleased', type: 'boolean', unit: 'default false' },
  ],
  output: { type: 'object', unit: 'rows' },
  example: {
    inputs: {
      batches: [{
        id: 'b1',
        name: 'Spring hay',
        feedTypeId: 'ft',
        source: 'purchase',
        quantity: 10,
        remaining: 4,
        unit: 'bale',
        weightPerUnitKg: 20,
        dmPct: 50,
        purchaseDate: '2026-03-01',
        archived: false,
      }],
      mode: 'all',
      supplierReleased: false,
    },
    output: {
      supplierReleased: false,
      emptyRange: false,
      batches: [{ batchId: 'b1', name: 'Spring hay', deliveries: [] }],
    },
  },
  fn: computeStoredFeedTrace,
});
