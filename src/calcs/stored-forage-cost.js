/**
 * @file #377 slice 2a — stored-forage $ (D5), fed vs eaten (Bu3) and the pace
 * badge (O). Pure compute-on-read; no store, no DOM. Registered as FED-9
 * (cost), FED-10 (fed) and FED-11 (pace); Design names them in
 * V2_CALCULATION_SPEC.md.
 *
 * Cost (D5): a batch's recorded `costPerUnit` first; with none, a round-bale
 * batch (unit folds to `bale`) uses the fallback ($56/bale this season, $45/bale
 * last season); any other unit with no recorded cost is unpriced.
 *   $ per kg DM = cost per unit ÷ (kg per unit × DM% / 100)
 * An unknown weight or DM% gives no $ (null), never a stand-in.
 *
 * Fed (Bu3): hay that left the stack, attributed to the feeding date:
 *   fed = Σ deliveries from inventory (kind `inventory_feeding`, or a legacy
 *         delivery with no kind and no source event)
 *       − Σ returns to a batch (`pool_removal` with a return batch, or a legacy
 *         removal to `batch`).
 * Carries (`pool_carry`, legacy `sourceEventId` deliveries, and removals to
 * another event) are ignored. A row with an unknown weight or DM makes the
 * bucket's fed DM unknown (null), never a stand-in.
 *
 * Pace (O): over the trailing window (7/14/30/60, clipped to the plan period
 * and today), eaten per measured day ÷ planned per measured day on the same
 * measured (Al1-counted) days as the #436 savings. Rounded % ≤ 95 green,
 * 96–105 neutral, > 105 amber. Fed per day = fed DM in the window ÷ window
 * calendar days, shown with no colour.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { foldFeedUnit } from '../utils/feed-units.js';
import { isStampedFeedRow } from './feed-pools.js';
import { addDays } from '../utils/date-utils.js';
import { FALLBACK_COST_PER_BALE } from './feed-run-rate.js';
import { plannedStoredDmKg } from './stored-feed-plan.js';
import { liveBatches, batchDmFacts } from './stored-forage-forecast.js';
import { isBatchBudgeted } from './budget-batch-flag.js';
import { historyFeedingDmKg } from './winter-history.js';
import { eachDate } from './primitives/time.js';
import { dmKg } from './primitives/feed-dm.js';

/** D5 fallback, this season (round bale with no recorded cost). */
export const FALLBACK_COST_PER_BALE_THIS_SEASON = FALLBACK_COST_PER_BALE;
/** D5 fallback, last season / winter history (history rows carry no cost). */
export const FALLBACK_COST_PER_BALE_LAST_SEASON = 45;
/** Pace thresholds (O): ≤ 95% green, 96–105% neutral, > 105% amber (rounded %). */
export const PACE_GREEN_MAX_PCT = 95;
export const PACE_NEUTRAL_MAX_PCT = 105;

const EPS = 1e-9;
const finite = v => v != null && v !== '' && Number.isFinite(Number(v));
const positive = v => finite(v) && Number(v) > 0;

function asMap(x) {
  if (x instanceof Map) return x;
  if (Array.isArray(x)) return new Map(x.map(r => [r.id, r]));
  return new Map(Object.entries(x || {}));
}
function asList(x) {
  if (Array.isArray(x)) return x;
  return x && typeof x === 'object' ? Object.values(x) : [];
}

/**
 * Cost per unit for a batch-like `{ costPerUnit, unit }`: recorded first, else
 * the per-bale fallback for a round-bale unit, else unpriced.
 * @returns {{ perUnit: number|null, source: 'recorded'|'fallback'|null }}
 */
export function unitCost(batch, fallbackPerBale = FALLBACK_COST_PER_BALE_THIS_SEASON) {
  if (finite(batch?.costPerUnit) && Number(batch.costPerUnit) >= 0) {
    return { perUnit: Number(batch.costPerUnit), source: 'recorded' };
  }
  if (foldFeedUnit(batch?.unit) === 'bale' && finite(fallbackPerBale)) {
    return { perUnit: Number(fallbackPerBale), source: 'fallback' };
  }
  return { perUnit: null, source: null };
}

/** $ per kg DM = cost per unit ÷ (kg per unit × DM%). Null when any part is unknown or ≤ 0. */
export function costPerKgDm(perUnit, weightKg, dmPct) {
  if (!finite(perUnit) || !positive(weightKg) || !positive(dmPct)) return null;
  return Number(perUnit) / (Number(weightKg) * Number(dmPct) / 100);
}

/** $ per kg DM for one batch (weight / DM% from the batch, else the feed type default). */
export function batchDmPrice(batch, feedTypes = [], fallbackPerBale = FALLBACK_COST_PER_BALE_THIS_SEASON) {
  const facts = batchDmFacts(batch, asList(feedTypes));
  const cost = unitCost(batch, fallbackPerBale);
  const perKgDm = costPerKgDm(cost.perUnit, facts.weightKg, facts.dmPct);
  return { perKgDm, source: perKgDm == null ? null : cost.source, perUnit: cost.perUnit };
}

/**
 * On-hand $ per kg DM: Σ remaining × cost per unit ÷ Σ remaining DM over live
 * batches with stock. Null when no stock, or any stocked batch has no price or
 * an unknown weight / DM (never a stand-in for part of the stack).
 */
export function onHandDmPrice({ batches = [], feedTypes = [] } = {}) {
  let cost = 0; let dm = 0; let fallback = false;
  const stocked = liveBatches(batches).filter(b => finite(b.remaining) && Number(b.remaining) > 0);
  if (!stocked.length) return { perKgDm: null, usesFallback: false, unpricedBatchIds: [] };
  const unpriced = [];
  for (const b of stocked) {
    const p = batchDmPrice(b, feedTypes);
    const facts = batchDmFacts(b, asList(feedTypes));
    if (p.perKgDm == null || facts.dmKg == null) { unpriced.push(b.id); continue; }
    cost += facts.dmKg * p.perKgDm;
    dm += facts.dmKg;
    if (p.source === 'fallback') fallback = true;
  }
  if (unpriced.length || dm <= EPS) return { perKgDm: null, usesFallback: fallback, unpricedBatchIds: unpriced };
  return { perKgDm: cost / dm, usesFallback: fallback, unpricedBatchIds: [] };
}

/** kg × $/kg, or null when either is unknown. */
export function dollarsFor(kg, perKgDm) {
  if (!finite(kg) || !finite(perKgDm)) return null;
  return Number(kg) * Number(perKgDm);
}

// ---------------------------------------------------------------------------
// Fed (Bu3)

/** Row classification for fed: 'delivery' | 'return' | null (carry or not stored feed). */
export function fedRowKind(row) {
  if (!row) return null;
  if (row.kind === 'inventory_feeding') return row.entryType === 'removal' ? null : 'delivery';
  if (row.kind === 'pool_carry') return null;
  if (row.kind === 'pool_removal') return row.returnBatchId || row.destinationType === 'batch' ? 'return' : null;
  if (row.kind == null) {
    if (row.entryType === 'removal') return row.destinationType === 'batch' ? 'return' : null;
    if (row.sourceEventId) return null; // legacy carry
    return row.batchId ? 'delivery' : null;
  }
  return null;
}

/** Conversion snapshot: stamped rows carry their own; unstamped legacy rows read the batch. */
function rowSnapshot(row, batch) {
  const stamped = isStampedFeedRow(row);
  return {
    unit: stamped ? row.unitSnapshot : batch?.unit,
    weightKg: stamped ? row.weightPerUnitKgSnapshot : batch?.weightPerUnitKg,
    dmPct: stamped ? row.dmPctSnapshot : batch?.dmPct,
  };
}

/**
 * Per-day fed (kg DM and $) from feed entries, keyed by feeding date, over
 * from..min(to, today). Each day: `{ dmKg, cost, unpricedDmKg, unknownRows, fallbackDmKg }`.
 * A row with an unknown weight or DM adds to `unknownRows` and nothing else.
 */
export function storedFedByDate({ entries = [], batches = [], from, to, today, fallbackPerBale = FALLBACK_COST_PER_BALE_THIS_SEASON } = {}) {
  const out = new Map();
  const end = today && to && today < to ? today : to;
  if (!from || !end || end < from) return out;
  const batchMap = asMap(batches);
  for (const row of asList(entries)) {
    const kind = fedRowKind(row);
    if (!kind || !row.date || row.date < from || row.date > end) continue;
    const qty = Number(row.quantity);
    if (!finite(qty) || qty <= 0) continue;
    const priceBatch = batchMap.get(kind === 'return' ? (row.returnBatchId || row.batchId) : row.batchId) || null;
    // #377 Bf1: a delivery from (or return to) a batch left out of budgeting is not budget fed.
    if (priceBatch && !isBatchBudgeted(priceBatch)) continue;
    const snap = rowSnapshot(row, batchMap.get(row.batchId) || priceBatch);
    const day = out.get(row.date) || { dmKg: 0, cost: 0, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 0 };
    out.set(row.date, day);
    if (!positive(snap.weightKg) || !finite(snap.dmPct) || Number(snap.dmPct) < 0) { day.unknownRows += 1; continue; }
    const sign = kind === 'return' ? -1 : 1;
    const dm = dmKg(qty, { weight: snap.weightKg, dmPct: Number(snap.dmPct) }) ?? 0;
    day.dmKg += sign * dm;
    // Price: the batch the hay came from (or went back to); a batchless row uses its own unit for the bale fallback.
    const cost = unitCost(priceBatch || { unit: snap.unit }, fallbackPerBale);
    const perKg = priceBatch
      ? costPerKgDm(cost.perUnit, priceBatch.weightPerUnitKg ?? snap.weightKg, priceBatch.dmPct ?? snap.dmPct)
      : costPerKgDm(cost.perUnit, snap.weightKg, snap.dmPct);
    if (perKg == null) { day.unpricedDmKg += sign * dm; continue; }
    day.cost += sign * dm * perKg;
    if (cost.source === 'fallback') day.fallbackDmKg += sign * dm;
  }
  return out;
}

/**
 * Sum fed over [from, to]. `dmKg` is null when any row was unknown. `cost` is
 * null when DM is unknown or nothing fed was priced; `unpricedDmKg` > 0 means
 * the $ covers only part of the fed DM (shown as a note, never filled in).
 */
export function sumFed(fedByDate, from, to) {
  const t = { dmKg: 0, cost: 0, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 0, pricedDmKg: 0 };
  for (const [date, d] of fedByDate || []) {
    if ((from && date < from) || (to && date > to)) continue;
    t.dmKg += d.dmKg; t.cost += d.cost; t.unpricedDmKg += d.unpricedDmKg;
    t.unknownRows += d.unknownRows; t.fallbackDmKg += d.fallbackDmKg;
  }
  t.pricedDmKg = t.dmKg - t.unpricedDmKg;
  const unknown = t.unknownRows > 0;
  return {
    dmKg: unknown ? null : t.dmKg,
    cost: unknown || (t.pricedDmKg <= EPS && Math.abs(t.dmKg) > EPS) ? null : t.cost,
    pricedDmKg: unknown ? null : t.pricedDmKg,
    unpricedDmKg: t.unpricedDmKg,
    unknownRows: t.unknownRows,
    usesFallback: t.fallbackDmKg > EPS,
  };
}

/**
 * $ per kg DM of hay fed over a range: priced fed $ ÷ priced fed DM. Null when
 * fed is unknown or nothing priced was fed. Used to put $ on eaten and savings.
 */
export function fedDmPrice(fed) {
  if (!fed || fed.cost == null || !(fed.pricedDmKg > EPS)) return null;
  return fed.cost / fed.pricedDmKg;
}

// ---------------------------------------------------------------------------
// Cost on the plan summary (D5 + Bu3)

function bucketCost(bucket, fed, perKgDm) {
  return {
    fedKg: fed.dmKg,
    fedCost: fed.cost,
    fedUnpricedKg: fed.unpricedDmKg,
    fedUnknownRows: fed.unknownRows,
    fedUsesFallback: fed.usesFallback,
    eatenCost: bucket.countedDays ? dollarsFor(bucket.eatenKg, perKgDm) : null,
    savingsCost: bucket.countedDays ? dollarsFor(bucket.savingsKg, perKgDm) : null,
  };
}

/**
 * $ and fed beside the #436 summary. Price for eaten / savings / forecast:
 * the season's fed $/kg DM (period start → today), else the on-hand $/kg DM,
 * else unknown. Forecast $ = |forecast kg| × on-hand $/kg DM (the stack it
 * describes), else unknown.
 */
export function computeStoredForageCost({ summary, fedByDate = new Map(), today, onHandPrice = null, forecast = null } = {}) {
  if (!summary?.period) return null;
  const { start, end } = summary.period;
  const to = today && today < end ? today : end;
  const seasonFed = sumFed(fedByDate, start, to);
  const fedPrice = fedDmPrice(seasonFed);
  const onHand = onHandPrice?.perKgDm ?? null;
  const perKgDm = fedPrice ?? onHand;
  const priceSource = fedPrice != null ? 'fed' : (onHand != null ? 'on_hand' : null);
  const monthKey = (today || '').slice(0, 7);
  const monthFed = summary.months.find(m => m.month === monthKey);
  const thisMonthFed = monthFed ? sumFed(fedByDate, monthFed.start, monthFed.end < to ? monthFed.end : to) : sumFed(new Map());
  const forecastCost = forecast?.status === 'ok' && onHand != null ? Math.abs(forecast.forecastKg) * onHand : null;
  return {
    perKgDm,
    priceSource,
    usesFallback: priceSource === 'fed' ? seasonFed.usesFallback : (priceSource === 'on_hand' ? !!onHandPrice?.usesFallback : false),
    seasonToDate: bucketCost(summary.seasonToDate, seasonFed, perKgDm),
    thisMonth: bucketCost(summary.thisMonth, thisMonthFed, perKgDm),
    months: summary.months.map(m => bucketCost(m, sumFed(fedByDate, m.start, m.end < to ? m.end : to), perKgDm)),
    forecastCost,
    forecastUsesFallback: forecastCost != null && !!onHandPrice?.usesFallback,
  };
}

// ---------------------------------------------------------------------------
// Pace (O)

/** Tone for a rounded pace %: green ≤ 95, neutral 96–105, amber > 105. */
export function paceTone(pct) {
  if (pct == null || !Number.isFinite(pct)) return 'none';
  const p = Math.round(pct);
  if (p <= PACE_GREEN_MAX_PCT) return 'green';
  if (p <= PACE_NEUTRAL_MAX_PCT) return 'neutral';
  return 'amber';
}

/**
 * Pace over the trailing `days` ending today (clipped to the plan period).
 * `eatenByDate` is the #436 farmStoredDmiByDate() map (measured days only).
 * @returns {{ status: 'ok'|'no_checks'|'nothing_planned'|'not_started', windowDays, start, end, countedDays,
 *   eatenPerDayKg, plannedPerDayKg, pct, tone, fedPerDayKg, fedUnknown }}
 */
export function computeStoredForagePace({ plan, rows = [], eatenByDate = new Map(), fedByDate = new Map(), today, days = 30 } = {}) {
  if (!plan?.periodStart || !plan?.periodEnd || !today) return { status: 'not_started', windowDays: 0, tone: 'none' };
  const end = today < plan.periodEnd ? today : plan.periodEnd;
  if (end < plan.periodStart) return { status: 'not_started', windowDays: 0, tone: 'none' };
  let start = addDays(end, -(Number(days) - 1));
  if (start < plan.periodStart) start = plan.periodStart;
  const windowDates = eachDate(start, end);
  const windowDays = windowDates.length;

  let eatenKg = 0; let plannedKg = 0; let countedDays = 0;
  for (const date of windowDates) {
    const day = eatenByDate.get(date);
    if (!day?.counted) continue;
    countedDays += 1;
    eatenKg += day.eatenKg || 0;
    plannedKg += plannedStoredDmKg(date, rows, day.needKg || 0);
  }
  const fed = sumFed(fedByDate, start, end);
  const fedPerDayKg = fed.dmKg == null || !windowDays ? null : fed.dmKg / windowDays;
  const base = { windowDays, start, end, countedDays, fedPerDayKg, fedUnknown: fed.dmKg == null };
  if (!countedDays) return { ...base, status: 'no_checks', eatenPerDayKg: null, plannedPerDayKg: null, pct: null, tone: 'none' };
  const eatenPerDayKg = eatenKg / countedDays;
  const plannedPerDayKg = plannedKg / countedDays;
  if (plannedPerDayKg <= EPS) {
    return { ...base, status: 'nothing_planned', eatenPerDayKg, plannedPerDayKg, pct: null, tone: 'none' };
  }
  const pct = (eatenPerDayKg / plannedPerDayKg) * 100;
  return { ...base, status: 'ok', eatenPerDayKg, plannedPerDayKg, pct, tone: paceTone(pct) };
}

// ---------------------------------------------------------------------------
// Last winter (fed only)

/**
 * Last winter's fed DM and $ over [from, to] from 045 `historical_feedings`
 * (snapshots only; no batch, no cost): $ = DM × $45/bale ÷ bale DM for
 * round-bale rows, other units unpriced. Eaten is always unknown here:
 * history has no feed checks (shown as "no feed checks", never 0).
 */
export function lastWinterFed({ feedingRows = [], from = null, to = null, fallbackPerBale = FALLBACK_COST_PER_BALE_LAST_SEASON } = {}) {
  let dmKg = 0; let cost = 0; let unpricedDmKg = 0; let unknownRows = 0;
  for (const row of asList(feedingRows)) {
    if ((from && row.date < from) || (to && row.date > to)) continue;
    if (!positive(row.quantity)) continue;
    if (!positive(row.weightPerUnitKgSnapshot) || !finite(row.dmPctSnapshot)) { unknownRows += 1; continue; }
    const dm = historyFeedingDmKg(row);
    dmKg += dm;
    const perKg = costPerKgDm(unitCost({ unit: row.unitSnapshot }, fallbackPerBale).perUnit, row.weightPerUnitKgSnapshot, row.dmPctSnapshot);
    if (perKg == null) unpricedDmKg += dm; else cost += dm * perKg;
  }
  const unknown = unknownRows > 0;
  return {
    fedKg: unknown ? null : dmKg,
    fedCost: unknown || (dmKg - unpricedDmKg <= EPS && dmKg > EPS) ? null : cost,
    unpricedDmKg,
    unknownRows,
    eatenKg: null,
    eatenStatus: 'no_feed_checks',
  };
}

registerCalc({
  name: 'FED-9',
  title: 'Stored-Forage Cost',
  category: 'feed',
  description: 'Stored-forage $ (D5): $ per kg DM from the batch recorded cost, else $56/bale (this season) or $45/bale (last season) for round bales; $ beside the forecast, eaten, fed and savings',
  formula: '$/kg DM = cost per unit ÷ (kg per unit × DM%/100); cost per unit = batch costPerUnit, else 56 (round bale, this season) / 45 (round bale, last season), else unpriced; on-hand $/kg DM = Σ remaining DM × batch $/kg DM ÷ Σ remaining DM; eaten/savings $ = kg × season fed $/kg DM (else on-hand $/kg DM); forecast $ = |forecast kg| × on-hand $/kg DM',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_REST_377_2026-11-28.md (D5, Fh1; LOCK t1752s6901)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { planned: 'OI-0297 P3' },
  notes: 'Pure. Unknown weight or DM% gives no $ (never a stand-in). On-hand price is unknown when any stocked batch is unpriced. Fed $ with some unpriced DM reports the priced part plus the unpriced DM.',
  inputs: [
    { name: 'summary', type: 'object', unit: '#436 summarizeStoredFeedPlan() output' },
    { name: 'fedByDate', type: 'Map', unit: 'FED-10 per-day fed' },
    { name: 'onHandPrice', type: 'object', unit: '{ perKgDm, usesFallback }' },
    { name: 'forecast', type: 'object', unit: 'FED-8 result' },
    { name: 'today', type: 'string', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', shape: '{ perKgDm, priceSource, usesFallback, seasonToDate, thisMonth, months, forecastCost }', unit: '$' },
  example: {
    inputs: {
      summary: {
        period: { start: '2027-01-01', end: '2027-01-31' },
        seasonToDate: { plannedKg: 300, eatenKg: 300, savingsKg: 0, countedDays: 3, tone: 'green' },
        thisMonth: { plannedKg: 300, eatenKg: 300, savingsKg: 0, countedDays: 3, tone: 'green' },
        months: [
          {
            month: '2027-01',
            start: '2027-01-01',
            end: '2027-01-31',
            days: 31,
            partial: false,
            plannedKg: 300,
            eatenKg: 300,
            savingsKg: 0,
            countedDays: 3,
            tone: 'green',
          },
        ],
        wasteKg: null,
      },
      fedByDate: {
        '2027-01-10': { dmKg: 340, cost: 60, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 0 },
        '2027-01-12': { dmKg: 340, cost: 60, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 0 },
      },
      today: '2027-01-15',
      onHandPrice: { perKgDm: 0.18, usesFallback: false, unpricedBatchIds: [] },
      forecast: { status: 'ok', forecastKg: 5200 },
    },
    output: {
      perKgDm: 0.18,
      priceSource: 'fed',
      usesFallback: false,
      seasonToDate: { fedKg: 680, fedCost: 120, eatenCost: 52.94 },
      forecastCost: 936,
    },
  },
  fn: computeStoredForageCost,
});

registerCalc({
  name: 'FED-10',
  primitives: ['feed.dmKg'],
  title: 'Stored Forage Fed',
  category: 'feed',
  description: 'Stored feed fed (Bu3): hay that left the stack by feeding date — inventory deliveries minus returns to a batch, carries ignored',
  formula: 'fed(d) = Σ deliveries(d) qty × kg/unit × DM% − Σ returns(d) qty × kg/unit × DM%; delivery = inventory_feeding (or legacy no-kind delivery without a source event); return = pool_removal to a batch (or legacy removal to batch); pool_carry / sourceEventId / removal to event ignored',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_REST_377_2026-11-28.md (Bu3; LOCK t1752s6901)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { planned: 'OI-0297 P3' },
  notes: 'Pure. A row with unknown weight or DM makes the range\'s fed DM unknown (never a stand-in). Shown beside eaten; the #436 savings stays on eaten.',
  inputs: [
    { name: 'entries', type: 'array', unit: 'event_feed_entries (farm events)' },
    { name: 'batches', type: 'array', unit: 'batches (legacy snapshots and price)' },
    { name: 'from / to / today', type: 'string', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'Map', shape: 'date → { dmKg, cost, unpricedDmKg, unknownRows, fallbackDmKg }', unit: 'kg DM / $' },
  example: {
    inputs: {
      entries: [
        {
          id: 'e1',
          batchId: 'b-1',
          kind: 'inventory_feeding',
          entryType: 'delivery',
          date: '2027-01-10',
          quantity: 1,
          weightPerUnitKgSnapshot: 400,
          dmPctSnapshot: 85,
          unitSnapshot: 'bale',
        },
        {
          id: 'e2',
          batchId: 'b-1',
          kind: 'inventory_feeding',
          entryType: 'delivery',
          date: '2027-01-12',
          quantity: 1,
          weightPerUnitKgSnapshot: 400,
          dmPctSnapshot: 85,
          unitSnapshot: 'bale',
        },
      ],
      batches: [
        {
          id: 'b-1',
          feedTypeId: 'ft-hay',
          unit: 'bale',
          remaining: 20,
          weightPerUnitKg: 400,
          dmPct: 85,
          purchaseDate: '2027-01-05',
          costPerUnit: 60,
        },
      ],
      from: '2027-01-01',
      to: '2027-01-15',
      today: '2027-01-15',
    },
    output: {
      '2027-01-10': { dmKg: 340, cost: 60, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 0 },
      '2027-01-12': { dmKg: 340, cost: 60, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 0 },
    },
  },
  fn: storedFedByDate,
});

registerCalc({
  name: 'FED-11',
  primitives: ['time.calendar'],
  title: 'Stored-Forage Pace',
  category: 'feed',
  description: 'Stored-forage pace badge (O): eaten per measured day vs planned per measured day over a 7/14/30/60-day window; fed per day beside it with no colour',
  formula: 'pct = (Σ eaten on measured days ÷ measured days) ÷ (Σ planned on the same days ÷ measured days) × 100; tone by round(pct): ≤95 green, 96–105 neutral, >105 amber; fed/day = Σ fed in window ÷ window days',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_REST_377_2026-11-28.md (Bu3, N–S pace; LOCK t1752s6901)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { planned: 'OI-0297 P3' },
  notes: 'Pure. Window ends today (or the period end) and starts no earlier than the period start. No measured days → no badge ("no feed checks"); planned 0 on the measured days → no %.',
  inputs: [
    { name: 'plan / rows', type: 'object', unit: '#436 plan and lines' },
    { name: 'eatenByDate', type: 'Map', unit: '#436 farmStoredDmiByDate()' },
    { name: 'fedByDate', type: 'Map', unit: 'FED-10' },
    { name: 'today', type: 'string', unit: 'YYYY-MM-DD' },
    { name: 'days', type: 'number', unit: '7, 14, 30 or 60' },
  ],
  output: { type: 'object', shape: '{ status, windowDays, countedDays, eatenPerDayKg, plannedPerDayKg, pct, tone, fedPerDayKg }', unit: 'kg DM/day, %' },
  example: {
    inputs: {
      plan: { periodStart: '2027-01-01', periodEnd: '2027-01-31' },
      rows: [{ startDate: '2027-01-01', endDate: '2027-01-31', plannedKgDmPerDay: 100 }],
      eatenByDate: {
        '2027-01-10': { counted: true, eatenKg: 90, needKg: 0 },
        '2027-01-11': { counted: true, eatenKg: 110, needKg: 0 },
        '2027-01-12': { counted: true, eatenKg: 100, needKg: 0 },
      },
      fedByDate: {
        '2027-01-10': { dmKg: 340, cost: 60, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 0 },
        '2027-01-12': { dmKg: 340, cost: 60, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 0 },
      },
      today: '2027-01-15',
      days: 7,
    },
    output: {
      windowDays: 7,
      countedDays: 3,
      fedPerDayKg: 97.14,
      eatenPerDayKg: 100,
      plannedPerDayKg: 100,
      pct: 100,
      status: 'ok',
      tone: 'neutral',
    },
  },
  fn: computeStoredForagePace,
});
