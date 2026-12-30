/**
 * @file Farm nutrient balance (MAP-6). Own hay harvested, stored, fed and
 * adjusted, plus what paddocks received back. Computed on read. No store, no
 * units, no clock of its own (the caller passes today).
 */
import { registerCalc } from '../utils/calc-registry.js';
import { dmKg } from './primitives/feed-dm.js';
import { resolveFeedNpkPercents } from './primitives/nutrient-pct.js';
import { addDays } from './primitives/time.js';
import { fedRowKind } from './stored-forage-cost.js';
import { isConfinementLocation } from './location-type.js';
import { buildNutrientLedger, sourceFieldByBatch } from './nutrient-flow.js';
import { computeImportedFertilityMap } from './imported-fertility.js';
import { manureCaptureAt } from './manure-capture.js';

const isIso = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

function positive(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function blank() {
  return { n: 0, p: 0, k: 0 };
}

function mapById(rows) {
  return Array.isArray(rows) ? Object.fromEntries((rows || []).map((row) => [row.id, row])) : (rows || {});
}

function date10(value) {
  return typeof value === 'string' && value.length >= 10 ? value.slice(0, 10) : '';
}

function adjustmentDate(row) {
  const stamped = date10(row?.adjustmentDate);
  if (isIso(stamped)) return stamped;
  const created = date10(row?.createdAt);
  return isIso(created) ? created : '';
}

/**
 * Quantity of one batch valued on that batch's chain (weight else feed type,
 * DM else feed type, percents through resolveFeedNpkPercents). A missing
 * weight or DM leaves every nutrient null. A missing percent leaves that
 * nutrient null. Sign of qty is kept.
 */
export function valueBatchQuantity(qty, batch, ctx = {}) {
  const q = Number(qty);
  if (!Number.isFinite(q)) return { n: null, p: null, k: null, ok: false };
  if (q === 0) return { n: 0, p: 0, k: 0, ok: true };
  const types = mapById(ctx.feedTypes);
  const feedType = batch?.feedTypeId ? types[batch.feedTypeId] : null;
  const weight = positive(batch?.weightPerUnitKg) ?? positive(feedType?.weightPerUnitKg);
  const dmPct = positive(batch?.dmPct) ?? positive(feedType?.dmPct);
  // A missing DM % is unknown, not 0. dmKg(null) is 0, so stop before that call.
  if (dmPct == null) return { n: null, p: null, k: null, ok: false };
  const dm = dmKg(Math.abs(q), { weight, dmPct });
  if (dm == null) return { n: null, p: null, k: null, ok: false };
  const pct = resolveFeedNpkPercents({
    batchId: batch?.id || null,
    feedTypeId: batch?.feedTypeId || null,
    batchNutritionalProfiles: ctx.batchNutritionalProfiles,
    feedTypes: types,
    forageTypes: ctx.forageTypes,
  });
  const sign = q < 0 ? -1 : 1;
  const nutrient = (percent) => (percent == null ? null : sign * dm * percent / 100);
  return { n: nutrient(pct.n), p: nutrient(pct.p), k: nutrient(pct.k), ok: true };
}

function addValued(target, valued, scale, skipped) {
  if (!valued.ok) { skipped.count += 1; return; }
  for (const key of ['n', 'p', 'k']) {
    if (valued[key] == null) skipped.count += 1;
    else target[key] += valued[key] * scale;
  }
}

/**
 * Own-fraction of a returned-feed batch, frozen at the return. Unknown pool
 * composition is bought (own 0). A later return of that batch keeps the same parts.
 */
export function returnedFeedParts(ctx, ledger) {
  const own = ledger?.ownBatchIds || new Set();
  const fields = ledger?.sourceFields || sourceFieldByBatch(ctx.harvestEventFields, ctx.harvestEvents);
  const parts = new Map();
  const returns = (ctx.feedEntries || []).filter((row) => fedRowKind(row) === 'return' && row.returnBatchId);
  returns.sort((a, b) => date10(a.date).localeCompare(date10(b.date)) || String(a.id).localeCompare(String(b.id)));
  for (const row of returns) {
    if (row.batchId && parts.has(row.batchId)) {
      parts.set(row.returnBatchId, parts.get(row.batchId));
      continue;
    }
    const comp = row.eventId && row.transferId && ledger?.compositionBeforeTransfer
      ? ledger.compositionBeforeTransfer(row.eventId, row.transferId)
      : null;
    if (comp?.unknown) {
      parts.set(row.returnBatchId, { own: 0, byField: {} });
      continue;
    }
    if (comp) {
      const total = comp.own + comp.bought;
      const byField = {};
      if (total > 0) {
        for (const [id, value] of Object.entries(comp.byField || {})) {
          if (value > 0) byField[id] = value / total;
        }
      }
      parts.set(row.returnBatchId, { own: total > 0 ? comp.own / total : 0, byField });
      continue;
    }
    if (row.batchId && own.has(row.batchId)) {
      const fieldId = fields.get(row.batchId);
      parts.set(row.returnBatchId, { own: 1, byField: fieldId ? { [fieldId]: 1 } : {} });
      continue;
    }
    parts.set(row.returnBatchId, { own: 0, byField: {} });
  }
  return parts;
}

function emptyBalance(windowStart, windowEnd, today, through) {
  const zero = blank();
  return {
    windowStart, windowEnd, today, through,
    empty: true,
    partial: false,
    skipped: 0,
    harvested: { ...zero },
    storageStart: { ...zero },
    fed: { ...zero },
    adjusted: { ...zero },
    storageEnd: { ...zero },
    checkLeft: { ...zero },
    checkRight: { ...zero },
    receivedFromOwnHay: { ...zero },
    notReturned: { ...zero },
    storageByField: {},
    sourceUnknown: [],
    confinements: [],
  };
}

/**
 * Farm totals for [windowStart, windowEnd], end clipped at today.
 * H is harvest-row valuation. S, F and A use the batch chain.
 * Unlinked source:'harvest' batches are not in H.
 */
/**
 * Stamp S1 kg onto map rows. A hay field (a harvest row, or a field that holds
 * own hay at the window end) keeps zeros. Every other location is 0.
 */
export function stampStillInStorage(byLocation, balance, harvestEventFields = []) {
  const hay = new Set();
  for (const row of harvestEventFields || []) if (row?.locationId) hay.add(row.locationId);
  for (const id of Object.keys(balance?.storageByField || {})) hay.add(id);
  for (const [id, row] of byLocation || []) {
    const bag = balance?.storageByField?.[id];
    row.stillInStorageNKg = bag ? bag.n : 0;
    row.stillInStoragePKg = bag ? bag.p : 0;
    row.stillInStorageKKg = bag ? bag.k : 0;
    row.stillInStorageHay = hay.has(id);
  }
}

export function computeFarmNutrientBalance(ctx = {}, precomputedMap = null) {
  const windowStart = date10(ctx.windowStart);
  const windowEnd = date10(ctx.windowEnd);
  const today = date10(ctx.today);
  const through = isIso(today) && isIso(windowEnd) && windowEnd > today ? today : windowEnd;
  if (!isIso(windowStart) || !isIso(through) || !isIso(today)) return emptyBalance(windowStart, windowEnd, today, through);
  const harvestEventFields = ctx.harvestEventFields || [];
  const batches = ctx.batches || [];
  const batchMap = mapById(batches);
  const linked = new Set();
  for (const row of harvestEventFields) if (row?.batchId) linked.add(row.batchId);
  const ownBatches = batches.filter((batch) => batch?.id && linked.has(batch.id));
  const ledger = buildNutrientLedger({ ...ctx, windowStart, windowEnd, today });
  const parts = returnedFeedParts({ ...ctx, harvestEventFields }, ledger);
  const skipped = { count: 0 };
  const harvested = blank();
  for (const bag of ledger.harvestByLocation.values()) {
    harvested.n += bag.n;
    harvested.p += bag.p;
    harvested.k += bag.k;
    skipped.count += bag.skipped || 0;
  }

  const inWindow = (date) => isIso(date) && date >= windowStart && date <= through;
  const onOrBefore = (date, asOf) => isIso(date) && date <= asOf;

  function batchQty(batchId, asOf, { harvest = false, returns = false } = {}) {
    let qty = 0;
    if (harvest) {
      const events = mapById(ctx.harvestEvents);
      for (const row of harvestEventFields) {
        if (row?.batchId !== batchId) continue;
        const date = date10(events[row.harvestEventId]?.date);
        if (!onOrBefore(date, asOf)) continue;
        const q = Number(row.quantity);
        if (!Number.isFinite(q)) { skipped.count += 1; continue; }
        qty += q;
      }
    }
    if (returns) {
      for (const row of ctx.feedEntries || []) {
        if (row?.returnBatchId !== batchId || fedRowKind(row) !== 'return') continue;
        const date = date10(row.date);
        if (!onOrBefore(date, asOf)) continue;
        const q = Number(row.quantity);
        if (!Number.isFinite(q)) { skipped.count += 1; continue; }
        qty += q;
      }
    }
    for (const row of ctx.batchAdjustments || []) {
      if (row?.batchId !== batchId) continue;
      const date = adjustmentDate(row);
      if (!onOrBefore(date, asOf)) continue;
      const delta = Number(row.delta);
      if (!Number.isFinite(delta)) { skipped.count += 1; continue; }
      qty += delta;
    }
    for (const row of ctx.feedEntries || []) {
      if (row?.batchId !== batchId || fedRowKind(row) !== 'delivery') continue;
      const date = date10(row.date);
      if (!onOrBefore(date, asOf)) continue;
      const q = Number(row.quantity);
      if (!Number.isFinite(q)) { skipped.count += 1; continue; }
      qty -= q;
    }
    return qty;
  }

  function storageAt(asOf) {
    const total = blank();
    const byField = {};
    const addField = (fieldId, valued, scale) => {
      if (!fieldId) return;
      if (!byField[fieldId]) byField[fieldId] = blank();
      addValued(byField[fieldId], valued, scale, { count: 0 });
    };
    for (const batch of ownBatches) {
      const qty = batchQty(batch.id, asOf, { harvest: true });
      const valued = valueBatchQuantity(qty, batch, ctx);
      addValued(total, valued, 1, skipped);
      addField(ledger.sourceFields.get(batch.id), valued, 1);
    }
    for (const [batchId, part] of parts) {
      if (!(part.own > 0)) continue;
      const batch = batchMap[batchId];
      const qty = batchQty(batchId, asOf, { returns: true });
      const valued = valueBatchQuantity(qty, batch, ctx);
      addValued(total, valued, part.own, skipped);
      for (const [fieldId, fraction] of Object.entries(part.byField)) addField(fieldId, valued, fraction);
    }
    return { total, byField };
  }

  const dayBefore = addDays(windowStart, -1);
  const startStore = storageAt(dayBefore);
  const endStore = storageAt(through);
  const fed = blank();
  const adjusted = blank();

  for (const row of ctx.feedEntries || []) {
    const kind = fedRowKind(row);
    const date = date10(row.date);
    if (!inWindow(date) || (kind !== 'delivery' && kind !== 'return')) continue;
    const batchId = kind === 'return' ? row.returnBatchId : row.batchId;
    const batch = batchMap[batchId];
    const ownBatch = linked.has(batchId);
    const part = parts.get(batchId);
    const scale = ownBatch ? 1 : (part?.own || 0);
    if (!(scale > 0)) continue;
    const q = Number(row.quantity);
    if (!Number.isFinite(q)) { skipped.count += 1; continue; }
    const valued = valueBatchQuantity(kind === 'return' ? -q : q, batch, ctx);
    addValued(fed, valued, scale, skipped);
  }

  for (const row of ctx.batchAdjustments || []) {
    const date = adjustmentDate(row);
    if (!inWindow(date)) continue;
    const batch = batchMap[row.batchId];
    const ownBatch = linked.has(row.batchId);
    const part = parts.get(row.batchId);
    const scale = ownBatch ? 1 : (part?.own || 0);
    if (!(scale > 0)) continue;
    const delta = Number(row.delta);
    if (!Number.isFinite(delta)) { skipped.count += 1; continue; }
    const valued = valueBatchQuantity(-delta, batch, ctx);
    addValued(adjusted, valued, scale, skipped);
  }

  const locations = ctx.locations || [];
  // A caller that already built the MAP-4 map for this window and location set passes it in,
  // so the connector keeps one allocation per event (OI-0347).
  const map = precomputedMap && precomputedMap.byLocation instanceof Map
    ? precomputedMap
    : computeImportedFertilityMap(locations, { ...ctx, today }, { windowStart, windowEnd, today });
  const received = blank();
  for (const row of map.byLocation.values()) {
    if (!row?.eligible || row.unknown || row.ownHayInNKg == null) continue;
    received.n += row.ownHayInNKg;
    received.p += row.ownHayInPKg;
    received.k += row.ownHayInKKg;
  }
  const notReturned = {
    n: fed.n - received.n,
    p: fed.p - received.p,
    k: fed.k - received.k,
  };
  const checkLeft = {
    n: harvested.n + startStore.total.n,
    p: harvested.p + startStore.total.p,
    k: harvested.k + startStore.total.k,
  };
  const checkRight = {
    n: fed.n + adjusted.n + endStore.total.n,
    p: fed.p + adjusted.p + endStore.total.p,
    k: fed.k + adjusted.k + endStore.total.k,
  };
  const sourceUnknown = batches
    .filter((batch) => batch?.source === 'harvest' && batch.id && !linked.has(batch.id))
    .map((batch) => ({ batchId: batch.id, name: batch.name || '' }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.batchId.localeCompare(b.batchId));
  const confinements = [];
  for (const loc of locations) {
    if (!loc || loc.archived || !isConfinementLocation(loc)) continue;
    const cap = manureCaptureAt(loc, { ...ctx, date: through, today });
    confinements.push({
      locationId: loc.id,
      name: loc.name || '',
      capturePercent: cap.capturePercent,
      estimated: cap.estimated,
      partial: cap.partial,
      exceedsCapture: cap.exceedsCapture,
      captured: cap.captured,
      spread: cap.estimated ? cap.spread : null,
      stockpile: cap.stockpile,
      notCaptured: cap.notCaptured,
      animalDays: cap.animalDays,
    });
  }
  confinements.sort((a, b) => a.name.localeCompare(b.name) || a.locationId.localeCompare(b.locationId));
  return {
    windowStart, windowEnd, today, through,
    empty: harvestEventFields.length === 0,
    partial: skipped.count > 0,
    skipped: skipped.count,
    harvested,
    storageStart: startStore.total,
    fed,
    adjusted,
    storageEnd: endStore.total,
    checkLeft,
    checkRight,
    receivedFromOwnHay: received,
    notReturned,
    storageByField: endStore.byField,
    sourceUnknown,
    confinements,
  };
}

registerCalc({
  name: 'MAP-6',
  primitives: ['feed.dmKg', 'feed.npkPct', 'time.calendar'],
  title: 'Farm Nutrient Balance',
  category: 'map',
  description: 'Own hay harvested, in storage, fed and adjusted over a window, and how much paddocks received back',
  formula: 'H = harvest rows in the window valued on the row chain; S(asOf) = own-batch harvest quantities on or before asOf, plus adjustment deltas, minus deliveries, valued on the batch chain, plus own parts of returned-feed batches still on hand; S0 = S(day before the window); S1 = S(clipped end); F = own deliveries in the window plus own parts of returned-feed deliveries, minus own hay returned to storage; A = −Σ adjustment deltas in the window (own parts for returned feed); R = Transferred in from own hay only; not returned = F − R, signed',
  source: 'GTHO rule',
  ruling: 'design-scratch/OI-0344_NET_NUTRIENT_FLOW_2026-12-14.md §15.4; V2_CALCULATION_SPEC.md §4.13 MAP-6',
  specRef: 'V2_CALCULATION_SPEC.md §4.13',
  screens: ['reports'],
  connector: { folded: 'paddock_imported_fertility' },
  notes: 'Unlinked source harvest batches are not in H. Returned feed keeps the own parts frozen at the return. The check is H + S0 against F + A + S1 and is not clamped.',
  inputs: [
    { name: 'windowStart', type: 'string', unit: 'YYYY-MM-DD' },
    { name: 'windowEnd', type: 'string', unit: 'YYYY-MM-DD' },
    { name: 'today', type: 'string', unit: 'YYYY-MM-DD' },
    { name: 'ctx rows', type: 'object', unit: 'harvests, batches, feed entries, adjustments, locations' },
  ],
  output: { type: 'object', shape: '{ empty, partial, skipped, harvested, storageStart, fed, adjusted, storageEnd, checkLeft, checkRight, receivedFromOwnHay, notReturned, storageByField, sourceUnknown, confinements }', unit: 'kg elemental' },
  example: {
    inputs: {
      windowStart: '2026-06-01',
      windowEnd: '2026-06-30',
      today: '2026-06-30',
      harvestEventFields: [],
      harvestEvents: [],
      batches: [],
      feedEntries: [],
      batchAdjustments: [],
      locations: [],
      amendments: [],
      amendmentLocations: [],
      manureBatches: [],
    },
    output: {
      empty: true,
      partial: false,
      harvested: { n: 0, p: 0, k: 0 },
      fed: { n: 0, p: 0, k: 0 },
      notReturned: { n: 0, p: 0, k: 0 },
    },
  },
  fn: (inputs = {}) => computeFarmNutrientBalance(inputs),
});
