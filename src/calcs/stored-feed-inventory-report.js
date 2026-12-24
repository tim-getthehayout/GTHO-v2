/**
 * @file FED-28 stored feed inventory. One row per batch and storage location.
 * supplier is read only when supplierReleased is true.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { sourceFieldByBatch } from './nutrient-flow.js';
import { dmKg } from './primitives/feed-dm.js';

const SOURCE_GROUP = {
  harvest: 'harvested',
  purchase: 'purchased',
  opening: 'other',
  transfer: 'other',
  'returned-feed': 'other',
};

function finiteQty(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function onHandDm(qty, batch) {
  const quantity = finiteQty(qty);
  if (quantity == null) return null;
  return dmKg(quantity, { weight: batch.weightPerUnitKg, dmPct: batch.dmPct });
}

function dayOf(value) {
  if (typeof value !== 'string' || value.length < 10) return null;
  const day = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/**
 * Explicit fields only. supplier is touched only when the caller asked for it,
 * so a batch that throws on supplier stays unread while the column is held.
 */
function readBatch(batch, supplierReleased) {
  const row = {
    id: batch.id,
    name: batch.name,
    feedTypeId: batch.feedTypeId,
    source: batch.source,
    quantity: batch.quantity,
    remaining: batch.remaining,
    unit: batch.unit,
    weightPerUnitKg: batch.weightPerUnitKg,
    dmPct: batch.dmPct,
    purchaseDate: batch.purchaseDate,
    archived: batch.archived,
  };
  if (supplierReleased === true) row.supplier = batch.supplier;
  return row;
}

function harvestDateByBatch(harvestEventFields, harvestEvents) {
  const events = new Map((harvestEvents || []).map((event) => [event.id, event]));
  const best = new Map();
  for (const row of harvestEventFields || []) {
    if (!row?.batchId) continue;
    const date = events.get(row.harvestEventId)?.date;
    if (!date) continue;
    const prev = best.get(row.batchId);
    if (!prev || date < prev) best.set(row.batchId, date);
  }
  return best;
}

function inDatedRange(date, windowStart, countedThrough) {
  if (!date || !windowStart || !countedThrough) return false;
  return date >= windowStart && date <= countedThrough;
}

/**
 * @param {object} args
 * @param {boolean} [args.supplierReleased] default false. When false, supplier is not read.
 */
export function computeStoredFeedInventory({
  batches = [],
  batchLocationBalances = [],
  batchMoves = [],
  locations = [],
  feedTypes = [],
  harvestEvents = [],
  harvestEventFields = [],
  windowStart = null,
  countedThrough = null,
  mode = 'all',
  includeArchived = false,
  supplierReleased = false,
} = {}) {
  const released = supplierReleased === true;
  const locById = new Map((locations || []).filter((loc) => loc && loc.id).map((loc) => [loc.id, loc]));
  const typeById = new Map((feedTypes || []).filter((row) => row && row.id).map((row) => [row.id, row]));
  const fieldByBatch = sourceFieldByBatch(harvestEventFields, harvestEvents);
  const harvestDates = harvestDateByBatch(harvestEventFields, harvestEvents);
  const dated = mode !== 'all';
  const emptyRange = dated && !!windowStart && !!countedThrough && countedThrough < windowStart;

  const balancesByBatch = new Map();
  for (const balance of batchLocationBalances || []) {
    if (!balance?.batchId) continue;
    if (!balancesByBatch.has(balance.batchId)) balancesByBatch.set(balance.batchId, []);
    balancesByBatch.get(balance.batchId).push(balance);
  }

  const movesByBatch = new Map();
  for (const move of batchMoves || []) {
    if (!move?.batchId) continue;
    const movedAt = dayOf(move.movedAt);
    if (dated && !inDatedRange(movedAt, windowStart, countedThrough)) continue;
    if (!movesByBatch.has(move.batchId)) movesByBatch.set(move.batchId, []);
    movesByBatch.get(move.batchId).push({
      id: move.id ?? null,
      fromLocationId: move.fromLocationId ?? null,
      toLocationId: move.toLocationId ?? null,
      fromName: locById.get(move.fromLocationId)?.name || null,
      toName: locById.get(move.toLocationId)?.name || null,
      quantity: finiteQty(move.quantity),
      movedAt,
    });
  }

  const groups = [
    { key: 'harvested', rows: [] },
    { key: 'purchased', rows: [] },
    { key: 'other', rows: [] },
  ];
  const groupOf = (key) => groups.find((group) => group.key === key);

  if (!emptyRange) {
    for (const raw of batches || []) {
      if (!raw) continue;
      if (!includeArchived && raw.archived) continue;
      const batch = readBatch(raw, released);
      const source = batch.source || 'purchase';
      const sourceGroup = SOURCE_GROUP[source] || 'other';
      const date = source === 'harvest' ? (harvestDates.get(batch.id) || null) : (batch.purchaseDate || null);
      if (dated && !inDatedRange(date, windowStart, countedThrough)) continue;
      const sourceFieldId = source === 'harvest' ? (fieldByBatch.get(batch.id) || null) : null;
      const places = balancesByBatch.get(batch.id) || [];
      const slots = places.length
        ? places.map((place) => ({
          locationId: place.locationId ?? null,
          locationName: locById.get(place.locationId)?.name || null,
          onHandQty: finiteQty(place.quantity),
        }))
        : [{
          locationId: null,
          locationName: null,
          onHandQty: finiteQty(batch.remaining),
        }];
      const moves = movesByBatch.get(batch.id) || [];
      slots.forEach((slot, index) => {
        const row = {
          batchId: batch.id,
          name: batch.name ?? '',
          feedTypeId: batch.feedTypeId ?? null,
          feedTypeName: typeById.get(batch.feedTypeId)?.name || null,
          source,
          sourceGroup,
          sourceFieldId,
          sourceFieldName: sourceFieldId ? (locById.get(sourceFieldId)?.name || null) : null,
          originalQty: finiteQty(batch.quantity),
          onHandQty: slot.onHandQty,
          unit: batch.unit ?? '',
          onHandDmKg: onHandDm(slot.onHandQty, batch),
          locationId: slot.locationId,
          locationName: slot.locationName,
          date,
          archived: !!batch.archived,
          moves: index === 0 ? moves : [],
        };
        if (released) row.supplier = batch.supplier ?? null;
        groupOf(sourceGroup).rows.push(row);
      });
    }
  }

  for (const group of groups) {
    group.rows.sort((a, b) => String(a.name).localeCompare(String(b.name))
      || String(a.locationName || '').localeCompare(String(b.locationName || '')));
  }

  return { supplierReleased: released, emptyRange, mode, groups };
}

registerCalc({
  name: 'FED-28',
  primitives: ['feed.dmKg'],
  title: 'Stored feed inventory',
  category: 'feed',
  description: 'Stored feed on hand by batch and storage place. A batch with no storage-place balance still shows what is left. Harvested, purchased and other sources stay in their own groups. Supplier is left out unless the caller asks for it.',
  formula: 'onHandDmKg = onHandQty × weightPerUnitKg × dmPct / 100 when weight and DM % are known; otherwise unknown. One row per batch location balance, or one row on batch remaining when the batch has no balance.',
  source: 'GTHO rule',
  ruling: 'Reports Hub Phase 1 (ask-xs2jkc)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['Reports'],
  connector: { folded: 'stored feed inventory: on-hand dry matter uses the same dmKg helper as the feed reads' },
  inputs: [
    { name: 'batches', type: 'object[]', unit: 'batches' },
    { name: 'supplierReleased', type: 'boolean', unit: 'default false' },
  ],
  output: { type: 'object', unit: 'kg DM' },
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
      mode: 'all',
      groups: [
        { key: 'harvested', rows: [] },
        { key: 'purchased', rows: [{ batchId: 'b1', name: 'Spring hay', onHandDmKg: 40 }] },
        { key: 'other', rows: [] },
      ],
    },
  },
  fn: computeStoredFeedInventory,
});
