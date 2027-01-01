/**
 * @file Leftover-hay NPK credit (primitive id npk.residualCredit). Moved from
 * location-metrics.js (residualFeedNpkForLocation): the N/P/K left on a
 * location by close readings of closed events in a window. DM through
 * feed.dmKg, percents through feed.npkPct. The hover notes stay with the
 * Locations screen. Pure.
 */
import { feedSnapshot, dmKg } from './feed-dm.js';
import { resolveFeedNpkPercents } from './nutrient-pct.js';
import { orderHayKinds } from './hay-npk-defaults.js';
import { isResidualRow } from './feed-residual.js';

const mapById = rows => (Array.isArray(rows) ? Object.fromEntries(rows.map(r => [r.id, r])) : rows || {});

/** One leftover's source: the shared per-nutrient source, or 'mixed'. */
function readingSource(sources) {
  const levels = [sources?.n, sources?.p, sources?.k].filter(Boolean);
  if (levels.length === 0) return 'none';
  return levels.every(level => level === levels[0]) ? levels[0] : 'mixed';
}

/**
 * Residual-feed NPK (R1) left on locationId from close readings in the window.
 * OI-0276 (amends R1): a positive residual with no N/P/K % (and no hay-kind default), or no weight
 * / DM, contributes 0 and is reported as skipped; it never nulls the totals.
 * known stays true. source is the common counted-reading source, else 'mixed',
 * or 'none' when nothing was counted. defaultKinds lists kinds that supplied
 * at least one default nutrient, in the section 5.4 table order.
 */

function blankTime(time) {
  return time == null || String(time).trim() === '';
}

/** Full local timestamp, seconds and milliseconds included. A blank time is noon. */
function instantOf(date, time) {
  const raw = blankTime(time) ? '12:00:00.000' : String(time).trim();
  const [hms, frac = ''] = raw.split('.');
  const parts = hms.split(':');
  const hh = String(parts[0] || '00').padStart(2, '0');
  const mm = String(parts[1] || '00').padStart(2, '0');
  const ss = String(parts[2] || '00').padStart(2, '0');
  const ms = (frac + '000').slice(0, 3);
  return String(date || '') + 'T' + hh + ':' + mm + ':' + ss + '.' + ms;
}

/** A paired removal belongs after the close when it is later, or when both times are blank on the close date. */
function removalFollowsClose(check, entry) {
  if (String(entry.date || '') !== String(check.date || '')) {
    return String(entry.date || '') > String(check.date || '');
  }
  if (blankTime(check.time) && blankTime(entry.time)) return true;
  return instantOf(entry.date, entry.time) > instantOf(check.date, check.time);
}

/** Move transfers written just after this close: source removals paired with a pool_carry. */
function carriedOutAfterClose(check, item, feedTypeId, feedEntries) {
  let sum = 0;
  for (const entry of feedEntries || []) {
    if (!entry || entry.kind !== 'pool_removal') continue;
    if (entry.eventId !== check.eventId) continue;
    if (entry.locationId !== item.locationId) continue;
    if (feedTypeId && entry.feedTypeId && entry.feedTypeId !== feedTypeId) continue;
    if (!entry.transferId) continue;
    const paired = (feedEntries || []).some(row => row && row.kind === 'pool_carry' && row.transferId === entry.transferId);
    if (!paired) continue;
    if (!removalFollowsClose(check, entry)) continue;
    const qty = Number(entry.quantity);
    if (Number.isFinite(qty) && qty > 0) sum += qty;
  }
  return sum;
}

export function residualCredit(locationId, {
  windowStart,
  windowEnd,
  events = [],
  feedChecks = [],
  feedCheckItems = [],
  feedEntries = [],
  batches = {},
  feedTypes = {},
  forageTypes = {},
  batchNutritionalProfiles = [],
} = {}) {
  const batchMap = mapById(batches);
  const typeMap = mapById(feedTypes);
  let nKg = 0;
  let pKg = 0;
  let kKg = 0;
  let skippedNoPct = 0;
  let skippedNoWeightDm = 0;
  let counted = 0;
  const readingSources = [];
  const kindIds = [];
  const readings = [];

  for (const check of feedChecks || []) {
    if (!check?.isCloseReading) continue;
    if (!check.date || check.date < windowStart || check.date > windowEnd) continue;
    const event = (events || []).find(e => e.id === check.eventId);
    if (!event?.dateOut) continue;
    // Residual only counts when the close reading is in-window for a closed event.
    const items = (feedCheckItems || []).filter(i => i.feedCheckId === check.id && i.locationId === locationId);
    for (const item of items) {
      const recorded = Number(item.remainingQuantity);
      if (!(Number.isFinite(recorded)) || recorded <= 0) continue;
      const feedTypeForCarry = item.feedTypeId || feedSnapshot(item, batchMap).feedTypeId || (item.batchId ? batchMap[item.batchId]?.feedTypeId : null) || null;
      const carried = carriedOutAfterClose(check, item, feedTypeForCarry, feedEntries);
      const qty = Math.max(0, recorded - carried);
      if (!(qty > 0)) continue;
      const batch = item.batchId ? batchMap[item.batchId] : null;
      const snap = feedSnapshot(item, batchMap);
      // A DM % of 0 credits nothing and is reported as missing (OI-0276), as before.
      const dmMass = Number(snap.dmPct) > 0 ? dmKg(qty, { weight: snap.weight, dmPct: Number(snap.dmPct) }) : null;
      if (dmMass == null) {
        skippedNoWeightDm += 1; // OI-0276: adds 0
        continue;
      }
      const feedTypeId = snap.feedTypeId || item.feedTypeId || batch?.feedTypeId || null;
      const pct = resolveFeedNpkPercents({
        batchId: item.batchId,
        feedTypeId,
        batchNutritionalProfiles,
        feedTypes: typeMap,
        forageTypes,
      });
      if (pct.n == null || pct.p == null || pct.k == null) {
        skippedNoPct += 1; // OI-0276: adds 0
        continue;
      }
      const nPart = dmMass * pct.n / 100;
      const pPart = dmMass * pct.p / 100;
      const kPart = dmMass * pct.k / 100;
      nKg += nPart;
      pKg += pPart;
      kKg += kPart;
      counted += 1;
      readings.push({
        nKg: nPart,
        pKg: pPart,
        kKg: kPart,
        batchId: item.batchId || null,
        feedTypeId: feedTypeId || null,
        locationId: item.locationId,
        eventId: check.eventId,
        checkId: check.id,
        date: check.date,
        time: check.time ?? null,
      });
      readingSources.push(readingSource(pct.sources));
      if (pct.hayKind && [pct.sources?.n, pct.sources?.p, pct.sources?.k].includes('default')) {
        kindIds.push(pct.hayKind);
      }
    }
  }

  // Mid-stay residual rows count from the check date, even while the event is open.
  const eventIds = new Set((events || []).filter(row => row?.id).map(row => row.id));
  for (const entry of feedEntries || []) {
    if (!isResidualRow(entry, { checks: feedChecks, entries: feedEntries })) continue;
    if (!eventIds.has(entry.eventId)) continue;
    if (entry.locationId !== locationId) continue;
    if (!entry.date || entry.date < windowStart || entry.date > windowEnd) continue;
    const qty = Number(entry.quantity);
    if (!(Number.isFinite(qty)) || qty <= 0) continue;
    const snap = feedSnapshot(entry, batchMap);
    const dmMass = Number(snap.dmPct) > 0 ? dmKg(qty, { weight: snap.weight, dmPct: Number(snap.dmPct) }) : null;
    if (dmMass == null) {
      skippedNoWeightDm += 1;
      continue;
    }
    const feedTypeId = snap.feedTypeId || entry.feedTypeId || null;
    const pct = resolveFeedNpkPercents({
      batchId: null,
      feedTypeId,
      batchNutritionalProfiles,
      feedTypes: typeMap,
      forageTypes,
    });
    if (pct.n == null || pct.p == null || pct.k == null) {
      skippedNoPct += 1;
      continue;
    }
    const nPart = dmMass * pct.n / 100;
    const pPart = dmMass * pct.p / 100;
    const kPart = dmMass * pct.k / 100;
    nKg += nPart;
    pKg += pPart;
    kKg += kPart;
    counted += 1;
    readings.push({
      nKg: nPart,
      pKg: pPart,
      kKg: kPart,
      batchId: null,
      feedTypeId: feedTypeId || null,
      locationId: entry.locationId,
      eventId: entry.eventId,
      checkId: entry.transferId,
      date: entry.date,
      time: entry.time ?? null,
      residualEntryId: entry.id,
    });
    readingSources.push(readingSource(pct.sources));
    if (pct.hayKind && [pct.sources?.n, pct.sources?.p, pct.sources?.k].includes('default')) {
      kindIds.push(pct.hayKind);
    }
  }

  const source = counted === 0
    ? 'none'
    : (readingSources.every(level => level === readingSources[0]) ? readingSources[0] : 'mixed');

  return {
    nKg,
    pKg,
    kKg,
    known: true,
    skippedNoPct,
    skippedNoWeightDm,
    counted,
    source,
    defaultKinds: orderHayKinds(kindIds),
    skipped: skippedNoPct + skippedNoWeightDm,
    readings,
  };
}
