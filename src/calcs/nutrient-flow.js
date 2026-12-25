/**
 * @file Nutrient Flow net-balance ledger (MAP-4). Computed on read, once per
 * map call. Harvest removal, own-vs-bought pool composition, product
 * fertilizer and the 95th-percentile shade scale. No store, no units, no clock
 * reads of its own (the caller passes `today`).
 */
import { dmKg } from './primitives/feed-dm.js';
import { resolveFeedNpkPercents } from './primitives/nutrient-pct.js';
import { poolHistory, poolKey } from './feed-pools.js';
import { f1HaySpans, NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK, NO_PASTURE_ONLY_DAY_HAY_ALWAYS } from './f1-close-allocation.js';
import { deriveEventStartDate, deriveEventStartTime, resolveEventCloseTime } from './primitives/windows.js';
import { isManagementLocation } from '../features/events/rotation-calendar/location-metrics.js';
import { classifyManureSpread } from './manure-capture.js';

const HOP_CAP = 20;

const mapById = (rows) => (Array.isArray(rows) ? Object.fromEntries((rows || []).map(r => [r.id, r])) : (rows || {}));

function emptyComp() {
  return { own: 0, bought: 0, unknown: false, byField: {} };
}

function unknownComp() {
  return { own: 0, bought: 0, unknown: true, byField: {} };
}

function cloneComp(c) {
  return { own: c.own, bought: c.bought, unknown: !!c.unknown, byField: { ...(c.byField || {}) } };
}

function scaleByField(comp, keep) {
  const next = {};
  for (const [id, value] of Object.entries(comp.byField || {})) {
    const scaled = value * keep;
    if (scaled > 0) next[id] = scaled;
  }
  comp.byField = next;
}

function mergeByField(comp, byField) {
  for (const [id, value] of Object.entries(byField || {})) {
    if (!(value > 0)) continue;
    comp.byField[id] = (comp.byField[id] || 0) + value;
  }
}

function positive(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function finiteKg(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function entryMass(rec) {
  const qty = Number(rec.quantity);
  if (!Number.isFinite(qty)) return { dm: null, known: false };
  const q = Math.abs(qty);
  if (q === 0) return { dm: 0, known: true };
  const dm = dmKg(q, { weight: rec.snap?.weight, dmPct: rec.snap?.dmPct });
  return dm == null ? { dm: null, known: false } : { dm, known: true };
}

function readingMass(children) {
  let dm = 0;
  let known = true;
  let any = false;
  for (const child of children || []) {
    const qty = Number(child.quantity);
    if (!Number.isFinite(qty) || qty < 0) { known = false; continue; }
    if (qty === 0) continue;
    any = true;
    const mass = dmKg(qty, { weight: child.snap?.weight, dmPct: child.snap?.dmPct });
    if (mass == null) known = false;
    else dm += mass;
  }
  if (!any && known) return { dm: 0, known: true };
  return { dm, known };
}

function addDm(comp, dm, own, fieldId) {
  if (comp.unknown) return comp;
  if (!(dm > 0)) return comp;
  if (own) {
    comp.own += dm;
    if (fieldId) comp.byField[fieldId] = (comp.byField[fieldId] || 0) + dm;
  } else comp.bought += dm;
  return comp;
}

function applyRemoval(comp, dm) {
  if (comp.unknown) return comp;
  if (!(dm > 0)) return comp;
  const total = comp.own + comp.bought;
  if (!(total > 0)) return comp;
  const keep = Math.max(0, total - dm) / total;
  comp.own *= keep;
  comp.bought *= keep;
  scaleByField(comp, keep);
  return comp;
}

function applyCheck(comp, reading) {
  if (reading.dm === 0 && reading.known) return emptyComp();
  if (!reading.known) return reading.dm === 0 ? emptyComp() : unknownComp();
  if (comp.unknown) return comp;
  const total = comp.own + comp.bought;
  if (reading.dm <= total + 1e-9) {
    if (!(total > 0)) return { own: 0, bought: reading.dm, unknown: false, byField: {} };
    const ratio = reading.dm / total;
    const byField = {};
    for (const [id, value] of Object.entries(comp.byField || {})) byField[id] = value * ratio;
    return { own: comp.own * ratio, bought: comp.bought * ratio, unknown: false, byField };
  }
  return { own: comp.own, bought: comp.bought + (reading.dm - total), unknown: false, byField: { ...(comp.byField || {}) } };
}

function blankBag() {
  return { n: 0, p: 0, k: 0, skipped: 0 };
}

/**
 * Linear-interpolation 95th percentile of |v|. Position 0.95 × (n − 1).
 * n = 0 → 0. An outlier that sits above the 95th does not set the scale.
 */
export function netScaleS(values) {
  const nums = (values || []).filter(v => Number.isFinite(v)).map(v => Math.abs(v)).sort((a, b) => a - b);
  const n = nums.length;
  if (n === 0) return 0;
  const pos = 0.95 * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return nums[lo];
  const f = pos - lo;
  return nums[lo] * (1 - f) + nums[hi] * f;
}

/** Pasture and mixed-use, plus a crop field that has a harvest, product-fertilizer or manure row in the window. */
export function isNutrientFlowEligible(location, ledger) {
  if (isManagementLocation(location, { includeArchived: false })) return true;
  if (!location || location.archived || location.type !== 'land') return false;
  if (location.landUse !== 'crop') return false;
  return ledger?.cropIds?.has(location.id) === true;
}

/**
 * One harvest row valued the way the ledger books it (row weight else batch;
 * row DM else batch else feed type). A bad quantity or DM returns null nutrients
 * and dm null. A missing percent leaves that nutrient null.
 */
export function valueHarvestRow(row, { batch = null, feedType = null, batchNutritionalProfiles = [], feedTypes = {}, forageTypes = [] } = {}) {
  const qty = Number(row?.quantity);
  if (!Number.isFinite(qty) || !(qty > 0)) return { dm: null, n: null, p: null, k: null, qtyKnown: false, dmKnown: false };
  const weight = positive(row.weightPerUnitKg) ?? positive(batch?.weightPerUnitKg);
  const dmPct = positive(row.dmPct) ?? positive(batch?.dmPct) ?? positive(feedType?.dmPct);
  // A missing DM % is unknown. Do not call dmKg: Number(null) is 0, which would book 0 DM as known.
  if (dmPct == null) return { dm: null, n: null, p: null, k: null, qtyKnown: true, dmKnown: false };
  const dm = dmKg(qty, { weight, dmPct });
  if (dm == null) return { dm: null, n: null, p: null, k: null, qtyKnown: true, dmKnown: false };
  const pct = resolveFeedNpkPercents({
    batchId: row.batchId || null,
    feedTypeId: row.feedTypeId || batch?.feedTypeId || null,
    batchNutritionalProfiles,
    feedTypes,
    forageTypes,
  });
  const nutrient = (percent) => (percent == null ? null : dm * percent / 100);
  return { dm, n: nutrient(pct.n), p: nutrient(pct.p), k: nutrient(pct.k), qtyKnown: true, dmKnown: true };
}

/**
 * Source field of an own batch: the harvest_event_fields row's location.
 * When rows disagree, the earliest harvest date wins, then the row id.
 */
export function sourceFieldByBatch(harvestEventFields = [], harvestEvents = []) {
  const events = mapById(harvestEvents);
  const best = new Map();
  for (const row of harvestEventFields || []) {
    if (!row?.batchId || !row.locationId) continue;
    const date = events[row.harvestEventId]?.date || '9999-12-31';
    const id = row.id || '';
    const prev = best.get(row.batchId);
    if (!prev || date < prev.date || (date === prev.date && String(id) < String(prev.id))) {
      best.set(row.batchId, { locationId: row.locationId, date, id });
    }
  }
  const out = new Map();
  for (const [batchId, row] of best) out.set(batchId, row.locationId);
  return out;
}

/**
 * One ledger for a map call. Harvest, product fertilizer and manure are booked here.
 * Pool composition and per-event own shares are filled as paddocks ask.
 */
export function buildNutrientLedger(ctx = {}) {
  const {
    windowStart, windowEnd, today,
    harvestEvents = [], harvestEventFields = [],
    amendments = [], amendmentLocations = [],
    manureBatches = [], locations = [],
    batches = [], feedTypes = [], forageTypes = [], batchNutritionalProfiles = [],
    feedEntries = [], feedChecks = [], feedCheckItems = [],
    events = [], paddockWindows = [], groupWindows = [],
  } = ctx;
  const through = (typeof windowEnd === 'string' && typeof today === 'string' && windowEnd > today) ? today : windowEnd;
  const inWindow = (date) => typeof date === 'string' && date.length >= 10
    && typeof windowStart === 'string' && typeof through === 'string'
    && date >= windowStart && date <= through;

  const batchMap = mapById(batches);
  const typeMap = mapById(feedTypes);
  const harvestEventsById = mapById(harvestEvents);
  const amendmentsById = mapById(amendments);
  const eventsById = mapById(events);

  const ownBatchIds = new Set();
  for (const row of harvestEventFields || []) {
    if (row?.batchId) ownBatchIds.add(row.batchId);
  }

  const harvestByLocation = new Map();
  const fertilizerByLocation = new Map();
  const manureSpreadByLocation = new Map();
  const manureHauledByLocation = new Map();
  const cropIds = new Set();
  const sourceFields = sourceFieldByBatch(harvestEventFields, harvestEvents);

  const bag = (map, id) => {
    let row = map.get(id);
    if (!row) { row = blankBag(); map.set(id, row); }
    return row;
  };

  for (const row of harvestEventFields || []) {
    if (!row?.locationId) continue;
    const date = harvestEventsById[row.harvestEventId]?.date;
    if (!inWindow(date)) continue;
    cropIds.add(row.locationId);
    const slot = bag(harvestByLocation, row.locationId);
    const batch = row.batchId ? batchMap[row.batchId] : null;
    const feedType = row.feedTypeId ? typeMap[row.feedTypeId] : (batch?.feedTypeId ? typeMap[batch.feedTypeId] : null);
    const valued = valueHarvestRow(row, { batch, feedType, batchNutritionalProfiles, feedTypes: typeMap, forageTypes });
    if (!valued.qtyKnown || !valued.dmKnown) { slot.skipped += 1; continue; }
    for (const key of ['n', 'p', 'k']) {
      if (valued[key] == null) slot.skipped += 1;
      else slot[key] += valued[key];
    }
  }

  for (const row of amendmentLocations || []) {
    if (!row?.locationId) continue;
    const amendment = amendmentsById[row.amendmentId];
    if (!amendment) continue;
    const date = typeof amendment.appliedAt === 'string' ? amendment.appliedAt.slice(0, 10) : '';
    if (!inWindow(date)) continue;
    let slot;
    if (amendment.sourceType === 'product') {
      slot = bag(fertilizerByLocation, row.locationId);
    } else if (amendment.sourceType === 'manure') {
      const kind = classifyManureSpread(amendment, { manureBatches, locations });
      slot = bag(kind === 'hauled-in' ? manureHauledByLocation : manureSpreadByLocation, row.locationId);
    } else continue;
    cropIds.add(row.locationId);
    for (const [key, value] of [['n', row.nKg], ['p', row.pKg], ['k', row.kKg]]) {
      const kg = finiteKg(value);
      if (kg == null) slot.skipped += 1;
      else slot[key] += kg;
    }
  }

  const beforeCheck = new Map();
  const afterCheck = new Map();
  const beforeTransfer = new Map();
  const beforeResidual = new Map();
  const timeline = new Map();
  const done = new Set();
  const blocked = new Set();
  const shareCache = new Map();

  const checkKey = (eventId, checkId, key) => `${eventId}\0${checkId}\0${key}`;

  function poolOf(pools, key) {
    let comp = pools.get(key);
    if (!comp) { comp = emptyComp(); pools.set(key, comp); }
    return comp;
  }

  function note(eventId, key, stamp, order, after) {
    let rows = timeline.get(eventId);
    if (!rows) { rows = []; timeline.set(eventId, rows); }
    rows.push({ key, stamp, order, after: cloneComp(after) });
  }

  function ensureReplay(eventId, depth, visiting) {
    if (done.has(eventId) || blocked.has(eventId)) return;
    if (depth > HOP_CAP || visiting.has(eventId)) { blocked.add(eventId); return; }
    visiting.add(eventId);
    const history = poolHistory({ eventId, entries: feedEntries, checks: feedChecks, items: feedCheckItems, batches, feedTypes });
    const pools = new Map();
    for (const rec of history.records) {
      const comp = poolOf(pools, rec.key);
      if (rec.order === 1) {
        beforeCheck.set(checkKey(eventId, rec.id, rec.key), cloneComp(comp));
        // A marked pool stores remaining 0 so the hay leaves the pool. The mix
        // the check left on the paddock is that residual quantity, not the empty
        // replacement. Scale to it so the residual row still has a composition.
        let reading = readingMass(rec.children);
        const residuals = history.records.filter(row => row.residual && row.key === rec.key && (row.row || {}).transferId === rec.id);
        if (residuals.length && reading.known && reading.dm === 0) {
          let dm = 0;
          let known = true;
          for (const row of residuals) {
            const part = entryMass(row);
            if (!part.known) known = false;
            else dm += part.dm;
          }
          if (known) reading = { dm, known: true };
        }
        const next = applyCheck(comp, reading);
        pools.set(rec.key, next);
        afterCheck.set(checkKey(eventId, rec.id, rec.key), cloneComp(next));
        note(eventId, rec.key, rec.stamp, 1, next);
        continue;
      }
      const row = rec.row || {};
      const mass = entryMass(rec);
      if (row.kind === 'pool_removal' || (rec.sign < 0 && !row.batchId)) {
        if (rec.residual && rec.id) beforeResidual.set(`${eventId}\0${rec.id}`, cloneComp(comp));
        if (row.transferId) beforeTransfer.set(`${eventId}\0${row.transferId}`, cloneComp(comp));
        if (!mass.known) pools.set(rec.key, unknownComp());
        else applyRemoval(comp, mass.dm);
        note(eventId, rec.key, rec.stamp, 0, pools.get(rec.key));
        continue;
      }
      if (row.kind === 'pool_carry') {
        const inherited = inheritCarry(row, mass, depth, visiting);
        if (!inherited) pools.set(rec.key, unknownComp());
        else if (inherited.unknown || comp.unknown) pools.set(rec.key, unknownComp());
        else {
          addDm(comp, inherited.own, true);
          mergeByField(comp, inherited.byField);
          addDm(comp, inherited.bought, false);
        }
        note(eventId, rec.key, rec.stamp, 0, pools.get(rec.key));
        continue;
      }
      if (!mass.known) {
        pools.set(rec.key, unknownComp());
      } else if (rec.sign < 0 && row.batchId) {
        const own = ownBatchIds.has(row.batchId);
        const from = own ? comp.own : comp.bought;
        const take = Math.min(from, mass.dm);
        if (own) {
          const before = comp.own;
          comp.own -= take;
          if (before > 0) scaleByField(comp, comp.own / before);
        } else comp.bought -= take;
        applyRemoval(comp, mass.dm - take);
      } else {
        const own = !!(row.batchId && ownBatchIds.has(row.batchId));
        addDm(comp, mass.dm, own, own ? sourceFields.get(row.batchId) : null);
      }
      note(eventId, rec.key, rec.stamp, 0, pools.get(rec.key));
    }
    visiting.delete(eventId);
    done.add(eventId);
  }

  function inheritCarry(row, mass, depth, visiting) {
    if (!mass.known) return null;
    if (!(mass.dm > 0)) return emptyComp();
    const sourceId = row.sourceEventId;
    if (!sourceId || blocked.has(sourceId)) return { own: 0, bought: mass.dm, unknown: false };
    ensureReplay(sourceId, depth + 1, visiting);
    if (blocked.has(sourceId) || !beforeTransfer.has(`${sourceId}\0${row.transferId}`)) {
      return { own: 0, bought: mass.dm, unknown: false };
    }
    const src = beforeTransfer.get(`${sourceId}\0${row.transferId}`);
    if (src.unknown) return null;
    const total = src.own + src.bought;
    if (!(total > 0)) return { own: 0, bought: mass.dm, unknown: false, byField: {} };
    const share = src.own / total;
    const byField = {};
    for (const [id, value] of Object.entries(src.byField || {})) {
      if (value > 0) byField[id] = mass.dm * (value / total);
    }
    return { own: mass.dm * share, bought: mass.dm * (1 - share), unknown: false, byField };
  }

  function compositionBeforeCheck(eventId, key, checkId) {
    ensureReplay(eventId, 0, new Set());
    return beforeCheck.get(checkKey(eventId, checkId, key)) || null;
  }

  function compositionAfterCheck(eventId, key, checkId) {
    ensureReplay(eventId, 0, new Set());
    return afterCheck.get(checkKey(eventId, checkId, key)) || null;
  }

  function compositionBeforeTransfer(eventId, transferId) {
    ensureReplay(eventId, 0, new Set());
    return beforeTransfer.get(`${eventId}\0${transferId}`) || null;
  }

  function compositionBeforeResidual(eventId, residualEntryId) {
    ensureReplay(eventId, 0, new Set());
    return beforeResidual.get(`${eventId}\0${residualEntryId}`) || null;
  }

  function compositionAtOrBefore(eventId, key, stamp) {
    ensureReplay(eventId, 0, new Set());
    let state = null;
    for (const rec of timeline.get(eventId) || []) {
      if (rec.key !== key) continue;
      if (rec.stamp > stamp) break;
      state = rec.after;
    }
    return state;
  }

  function shareOf(comp) {
    if (!comp || comp.unknown) return { share: 0, partial: true };
    const total = comp.own + comp.bought;
    if (!(total > 0)) return { share: 0, partial: false };
    return { share: comp.own / total, partial: false };
  }

  function sharesFor(event, alloc) {
    if (!event?.id) return new Map();
    if (shareCache.has(event.id)) return shareCache.get(event.id);
    const out = new Map();
    shareCache.set(event.id, out);
    if (!alloc?.byDate) return out;
    const openDate = deriveEventStartDate(event.id, { paddockWindows, groupWindows, event }) || event.dateIn || null;
    const openTime = openDate ? deriveEventStartTime(event.id, openDate, { paddockWindows, groupWindows }) : null;
    const dateOut = event.dateOut ?? null;
    const closeTime = resolveEventCloseTime(event.id, dateOut, event.timeOut ?? null, { paddockWindows, groupWindows });
    const hayArgs = {
      eventId: event.id, openDate, openTime, feedEntries, feedChecks, feedCheckItems, batches, feedTypes,
    };
    const closedHayArgs = dateOut ? { ...hayArgs, dateOut, closeTime } : hayArgs;
    const pack = f1HaySpans(closedHayArgs);
    const days = [...alloc.byDate.values()];
    const mode = NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK;
    const includeAlways = mode === NO_PASTURE_ONLY_DAY_HAY_ALWAYS;
    const includeFallback = mode === NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK;
    const ownHay = new Map();
    const totalHay = new Map();
    const partialDay = new Set();
    for (const span of pack.poolSpans || []) {
      if (span.unknown || span.dm == null || !(span.dm > 0)) continue;
      const grazingParts = [];
      const npParts = [];
      for (const day of days) {
        if (!(day.demand > 0)) continue;
        const ov = Math.min(span.endMs, day.to) - Math.max(span.startMs, day.from);
        if (!(ov > 0)) continue;
        const w = day.demand * ov / (day.to - day.from);
        if (day.grazing?.length) grazingParts.push({ day, w });
        else if (day.noPastureOnly) npParts.push({ day, w });
      }
      const useNp = includeAlways || (includeFallback && grazingParts.length === 0);
      const parts = useNp ? grazingParts.concat(npParts) : grazingParts;
      const total = parts.reduce((sum, part) => sum + part.w, 0);
      if (!(total > 0)) continue;
      const anchors = pack.readingsByKey?.get(span.key) || [];
      const end = anchors.find(a => a.stamp === span.endStamp && a.ms === span.endMs);
      const comp = end?.check
        ? compositionBeforeCheck(event.id, span.key, end.check.id)
        : compositionAtOrBefore(event.id, span.key, span.endStamp);
      const split = shareOf(comp);
      const rate = span.dm / total;
      for (const part of parts) {
        const hay = part.w * rate;
        const date = part.day.date;
        totalHay.set(date, (totalHay.get(date) || 0) + hay);
        ownHay.set(date, (ownHay.get(date) || 0) + hay * split.share);
        if (split.partial) partialDay.add(date);
      }
    }
    for (const [date, hay] of totalHay) {
      out.set(date, { share: hay > 0 ? (ownHay.get(date) || 0) / hay : 0, partial: partialDay.has(date) });
    }
    return out;
  }

  function splitResidual(readings) {
    const out = { ownN: 0, ownP: 0, ownK: 0, boughtN: 0, boughtP: 0, boughtK: 0, partial: false };
    for (const reading of readings || []) {
      let share = 0;
      let partial = false;
      if (reading.residualEntryId && reading.eventId) {
        const comp = compositionBeforeResidual(reading.eventId, reading.residualEntryId);
        const split = shareOf(comp);
        share = split.share;
        partial = split.partial;
      } else if (reading.batchId) {
        share = ownBatchIds.has(reading.batchId) ? 1 : 0;
      } else if (reading.eventId && reading.checkId && reading.feedTypeId) {
        const key = poolKey({ eventId: reading.eventId, locationId: reading.locationId, feedTypeId: reading.feedTypeId });
        const comp = compositionAfterCheck(reading.eventId, key, reading.checkId);
        const split = shareOf(comp);
        share = split.share;
        partial = split.partial;
      } else {
        partial = true;
      }
      if (partial) out.partial = true;
      out.ownN += reading.nKg * share;
      out.ownP += reading.pKg * share;
      out.ownK += reading.kKg * share;
      out.boughtN += reading.nKg * (1 - share);
      out.boughtP += reading.pKg * (1 - share);
      out.boughtK += reading.kKg * (1 - share);
    }
    return out;
  }

  return {
    ownBatchIds,
    cropIds,
    harvestByLocation,
    fertilizerByLocation,
    manureSpreadByLocation,
    manureHauledByLocation,
    sourceFields,
    eventsById,
    sharesFor,
    splitResidual,
    compositionBeforeCheck,
    compositionAfterCheck,
    compositionAtOrBefore,
    compositionBeforeTransfer,
    compositionBeforeResidual,
  };
}
