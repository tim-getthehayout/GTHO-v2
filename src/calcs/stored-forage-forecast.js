/**
 * @file #377 slice 1 — stored-forage season forecast (calc FED-8). Pure
 * compute-on-read; no store, no DOM.
 *
 * Forecast (Fh1) = on-hand DM today − remaining planned stored DM from
 * TOMORROW through the plan period end. Planned DM per day comes from the
 * #436 helpers (`needOnDate` / `plannedStoredDmKg`): a % line is planned% ×
 * the herd's daily need with TODAY's herd held flat for every future day, an
 * amount line is the entered kg DM/day, and a day no line covers is 0.
 *
 * On-hand DM is the Feed screen's Σ live batches `remaining` × kg/unit × DM%,
 * with one deliberate difference: a missing weight or DM% is UNKNOWN, never
 * the Feed screen's "1 kg" / "100%" stand-ins. A live batch with remaining > 0
 * and unknown weight or DM hides the forecast (J1) instead of printing a wrong
 * number. A live batch with remaining ≤ 0 is empty stock: it does not hide the
 * forecast for a missing weight or DM, is not a location mismatch, and its
 * purchase date is not a "count". Adjustments on any live batch still count.
 *
 * Covers through (Hc1): walk on-hand forward day by day from tomorrow,
 * subtracting that day's planned stored DM. The date is the last day that was
 * fully covered (a day planned at 0 is trivially covered). When the walk
 * reaches the period end the leftover is reported as carry-over days:
 *   carry-over days = floor(leftover DM ÷ divisor), where
 *   divisor = planned stored DM on the period's LAST day when a line covers it
 *             and that figure is > 0 (the "last plan day's need"), else
 *             today's herd need (last day uncovered, or planned at 0).
 * A divisor of 0 (no animals, nothing planned) leaves carry-over unknown (null).
 *
 * Staleness (J1): last count = the latest `batch_adjustments.adjustment_date`
 * across any live batch (including empty ones), or the latest `purchase_date`
 * of a live batch that still has remaining > 0 when that is later (a batch
 * that arrived after the last count was counted on arrival). Empty batches'
 * purchase dates do not count. Up to 30 days is normal, 31–60 is amber, over
 * 60 / never counted hides the forecast. Unknown weight or DM on a stocked
 * batch, or a stocked batch whose `remaining` ≠ located balances, also hide
 * it. "Live" = not archived. No live stock (none, or only empty) hides the
 * forecast with "no hay on hand" and no Count button.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { addDays } from '../utils/date-utils.js';
import { lineOnDate, needOnDate, plannedStoredDmKg, planDates } from './stored-feed-plan.js';
import { isBatchBudgeted } from './budget-batch-flag.js';
import { dmKg as feedDmKg } from './primitives/feed-dm.js';

export const STALE_AMBER_DAYS = 30;
export const STALE_HIDE_DAYS = 60;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EPS = 1e-6;
const finite = v => v != null && v !== '' && Number.isFinite(Number(v));

function asList(x) {
  if (Array.isArray(x)) return x;
  return x && typeof x === 'object' ? Object.values(x) : [];
}

function dayDiff(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** Live batches: not archived and (#377 Bf1, once 055 is released) not left out of budgeting. */
export function liveBatches(batches) {
  return asList(batches).filter(b => b && !b.archived && isBatchBudgeted(b));
}

/** Remaining quantity, treating a missing or non-numeric value as 0. */
export function batchRemaining(batch) {
  return finite(batch?.remaining) ? Number(batch.remaining) : 0;
}

/** Live batches that still have stock. Empty stock (remaining ≤ 0) is ignored
 *  for unknown-weight/DM, location mismatch, and purchase-date-as-count. */
export function stockedBatches(batches) {
  return liveBatches(batches).filter(b => batchRemaining(b) > 0);
}

/**
 * Per-batch DM facts. Weight = batch kg/unit, else the feed type default;
 * DM% = batch, else the feed type. Either missing or invalid (weight not > 0, DM % outside 0 to 100) → that part is unknown and
 * `dmKg` is null (never 1 kg, never 100%).
 */
export function batchDmFacts(batch, feedTypes) {
  const ft = asList(feedTypes).find(f => f.id === batch.feedTypeId) || null;
  const weightRaw = batch.weightPerUnitKg ?? ft?.defaultWeightKg ?? null;
  const dmRaw = batch.dmPct ?? ft?.dmPct ?? null;
  const weightKg = finite(weightRaw) ? Number(weightRaw) : null;
  const dmPct = finite(dmRaw) ? Number(dmRaw) : null;
  const remaining = finite(batch.remaining) ? Number(batch.remaining) : 0;
  // Unknown follows the feed.dmKg rule: a weight that is not > 0, or a DM % outside 0 to 100, reads unknown.
  const unknownWeight = weightKg == null || !(weightKg > 0);
  const unknownDm = dmPct == null || !(dmPct >= 0 && dmPct <= 100);
  const known = !unknownWeight && !unknownDm;
  const dm = known ? feedDmKg(remaining, { weight: weightKg, dmPct }) : null;
  return {
    batchId: batch.id,
    remaining,
    weightKg,
    dmPct,
    unknownWeight,
    unknownDm,
    dmKg: dm,
    dmKgPerUnit: known ? feedDmKg(1, { weight: weightKg, dmPct }) : null,
  };
}

/** On-hand DM today (kg) over live batches, plus stocked batches with an unknown weight or DM. */
export function computeOnHandDm({ batches = [], feedTypes = [] } = {}) {
  const facts = liveBatches(batches).map(b => batchDmFacts(b, feedTypes));
  // Empty stock is not "unknown": a spent batch with no DM% must not hide the forecast.
  const unknown = facts.filter(f => f.remaining > 0 && f.dmKg == null);
  const known = facts.filter(f => f.dmKg != null);
  return {
    dmKg: known.reduce((sum, f) => sum + f.dmKg, 0),
    facts,
    unknown: unknown.map(f => ({ batchId: f.batchId, weight: f.unknownWeight, dm: f.unknownDm })),
  };
}

/** Stocked live batches whose located balance rows do not add up to `remaining`. */
export function locationMismatches({ batches = [], balances = [] } = {}) {
  const rows = asList(balances);
  const out = [];
  for (const b of stockedBatches(batches)) {
    const mine = rows.filter(r => r.batchId === b.id);
    if (!mine.length) continue;
    const located = mine.reduce((sum, r) => sum + (finite(r.quantity) ? Number(r.quantity) : 0), 0);
    if (Math.abs(located - (finite(b.remaining) ? Number(b.remaining) : 0)) > EPS) out.push(b.id);
  }
  return out;
}

/** Last count over live batches and how stale it is. `level`: ok | amber | hide | never. */
export function lastCountInfo({ batches = [], adjustments = [], today } = {}) {
  const live = liveBatches(batches);
  const liveIds = new Set(live.map(b => b.id));
  let last = null;
  const take = d => { if (DATE_RE.test(d ?? '') && (last == null || d > last)) last = d; };
  // Adjustments on any live batch still count, including empty ones.
  for (const adj of asList(adjustments)) {
    if (!liveIds.has(adj.batchId)) continue;
    take(adj.adjustmentDate || String(adj.createdAt || '').slice(0, 10));
  }
  // A purchase date is a "count" only for a live batch that still has stock.
  for (const b of stockedBatches(batches)) take(b.purchaseDate);
  if (last == null) return { lastCountDate: null, daysAgo: null, level: 'never' };
  const daysAgo = Math.max(0, dayDiff(last, today));
  let level = 'ok';
  if (daysAgo > STALE_HIDE_DAYS) level = 'hide';
  else if (daysAgo > STALE_AMBER_DAYS) level = 'amber';
  return { lastCountDate: last, daysAgo, level };
}

/**
 * Walk `onHandKg` forward from `fromDate` through `toDate`, subtracting the
 * planned stored DM each day. Returns the last fully covered day (null when
 * not even the first day is covered), the leftover and whether it reached `toDate`.
 */
function walkOnHand({ onHandKg, rows, fromDate, toDate, needKg }) {
  let balance = onHandKg;
  let lastCovered = null;
  let reached = true;
  let coveredDays = 0;
  for (const date of planDates(fromDate, toDate)) {
    const planned = plannedStoredDmKg(date, rows, needKg);
    if (balance - planned < -EPS) { reached = false; break; }
    balance -= planned;
    lastCovered = date;
    coveredDays += 1;
  }
  return { balance, lastCovered, reachesEnd: reached, coveredDays };
}

/**
 * The FED-8 gate for "what is on hand today": on-hand DM, last count, location mismatches and the
 * blockers (no_batches | never_counted | stale | unknown_weight_dm | location_mismatch). Shared by
 * the forecast and by the #377 slice 3 lock's starting on-hand (Os1), so they hide together.
 */
export function onHandGate({ batches = [], feedTypes = [], adjustments = [], balances = [], today } = {}) {
  const onHand = computeOnHandDm({ batches, feedTypes });
  const count = lastCountInfo({ batches, adjustments, today });
  const mismatched = locationMismatches({ batches, balances });
  const stocked = onHand.facts.filter(f => f.remaining > 0);

  const blockers = [];
  // No live stock (none, or only empty) hides the forecast with no Count button.
  if (!stocked.length) {
    blockers.push('no_batches');
  } else {
    if (count.level === 'never') blockers.push('never_counted');
    if (count.level === 'hide') blockers.push('stale');
    if (onHand.unknown.length) blockers.push('unknown_weight_dm');
    if (mismatched.length) blockers.push('location_mismatch');
  }
  return { onHand, count, mismatched, stocked, blockers };
}

/**
 * Season forecast for one plan.
 *
 * @param {object} input
 * @param {object|null} input.plan  `{ periodStart, periodEnd }` or null (no plan saved)
 * @param {object[]} input.rows  the plan's lines
 * @param {string} input.today  YYYY-MM-DD
 * @param {object[]} input.batches
 * @param {object[]} input.feedTypes
 * @param {object[]} [input.adjustments]  batch_adjustments rows
 * @param {object[]} [input.balances]  batch_location_balances rows
 * @param {{ today: string, demandOpts: object }} input.needForDate  #436 need(d) inputs
 * @returns {object} `status`: no_plan | period_over | hidden | ok
 */
export function computeStoredForageForecast({
  plan, rows = [], today, batches = [], feedTypes = [], adjustments = [], balances = [], needForDate,
} = {}) {
  if (!plan?.periodStart || !plan?.periodEnd) return { status: 'no_plan' };
  const period = { start: plan.periodStart, end: plan.periodEnd };
  if (today >= plan.periodEnd) return { status: 'period_over', period };

  const { onHand, count, mismatched, stocked, blockers } = onHandGate({ batches, feedTypes, adjustments, balances, today });

  if (blockers.length) {
    // The batch "Count your hay" opens: a location mismatch first, then an
    // unknown weight/DM batch, else the main (largest) stocked live batch.
    const main = [...stocked].filter(f => f.dmKg != null).sort((a, b) => b.dmKg - a.dmKg)[0];
    const countBatchId = mismatched[0] ?? onHand.unknown[0]?.batchId ?? main?.batchId ?? null;
    return {
      status: 'hidden', period, blockers, count, countBatchId,
      unknownBatchIds: onHand.unknown.map(u => u.batchId), mismatchedBatchIds: mismatched,
    };
  }

  const needTodayKg = needOnDate(today, needForDate || {});
  const tomorrow = addDays(today, 1);
  const remainingDays = planDates(tomorrow, plan.periodEnd);
  const remainingPlannedKg = remainingDays.reduce(
    (sum, date) => sum + plannedStoredDmKg(date, rows, needTodayKg), 0,
  );
  const forecastKg = onHand.dmKg - remainingPlannedKg;

  const walk = walkOnHand({
    onHandKg: onHand.dmKg, rows, fromDate: tomorrow, toDate: plan.periodEnd, needKg: needTodayKg,
  });
  let carryOverDays = null;
  let carryOverDivisorKg = null;
  if (walk.reachesEnd) {
    const lastPlanned = lineOnDate(rows, plan.periodEnd)
      ? plannedStoredDmKg(plan.periodEnd, rows, needTodayKg)
      : 0;
    carryOverDivisorKg = lastPlanned > 0 ? lastPlanned : needTodayKg;
    carryOverDays = carryOverDivisorKg > 0 ? Math.floor((walk.balance + EPS) / carryOverDivisorKg) : null;
  }

  const main = [...onHand.facts].filter(f => f.dmKg != null && f.remaining > 0).sort((a, b) => b.dmKg - a.dmKg)[0] || null;
  const mainBatch = main ? {
    batchId: main.batchId,
    dmKgPerUnit: main.dmKgPerUnit,
    equivalentUnits: main.dmKgPerUnit > 0 ? Math.abs(forecastKg) / main.dmKgPerUnit : null,
  } : null;

  return {
    status: 'ok',
    period,
    onHandDmKg: onHand.dmKg,
    remainingPlannedKg,
    forecastKg,
    tone: forecastKg >= 0 ? 'green' : 'red',
    needTodayKg,
    coversThrough: walk.lastCovered ?? today,
    coveredDays: walk.coveredDays,
    reachesPeriodEnd: walk.reachesEnd,
    carryOverDays,
    carryOverDivisorKg,
    mainBatch,
    count,
    stale: count.level === 'amber',
  };
}

registerCalc({
  name: 'FED-8',
  primitives: ['time.calendar', 'feed.dmKg'],
  title: 'Stored-Forage Season Forecast',
  category: 'feed',
  description: 'Stored-forage season forecast: on-hand DM today minus remaining planned stored DM to the period end (surplus or deficit), the last day on-hand covers, carry-over days past the period end, and count-staleness gating',
  formula: 'forecast = Σ live batches remaining × kg/unit × DM% − Σ planned stored DM(d) for d = tomorrow..period end; planned(d) = pct × need(today, held flat) or the entered kg DM/day, 0 if no line; covers through = last d with balance − planned(d) ≥ 0 walking from tomorrow; carry-over days = floor(leftover ÷ last-day planned DM, else today\'s need)',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_REST_377_2026-11-28.md (Fh1, Hc1, J1; LOCK t1752s6901)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['feed_inventory'] },
  notes: 'Pure. Unknown weight or DM% on a stocked (remaining > 0) live batch is unknown, never 1 kg. Empty stock (remaining ≤ 0) does not hide the forecast, is not a location mismatch, and its purchase date is not a count; adjustments on any live batch still count. Hidden (no number) when there is no live stock, the last count is over 60 days old or never, a stocked batch has an unknown weight or DM, or a stocked batch remaining disagrees with located balances. No plan returns no result. Uses the #436 plannedStoredDmKg / needOnDate helpers.',
  inputs: [
    { name: 'plan', type: 'object', unit: '{ periodStart, periodEnd } (#436 stored_feed_plans)' },
    { name: 'rows', type: 'array', unit: 'stored_feed_plan_rows (pct or kg DM/day lines)' },
    { name: 'today', type: 'string', unit: 'YYYY-MM-DD' },
    { name: 'batches / feedTypes', type: 'array', unit: 'live batches and feed-type defaults' },
    { name: 'adjustments / balances', type: 'array', unit: 'batch_adjustments and batch_location_balances rows' },
    { name: 'needForDate', type: 'object', unit: '{ today, demandOpts } for #436 needOnDate' },
  ],
  output: { type: 'object', shape: '{ status, forecastKg, tone, remainingPlannedKg, onHandDmKg, coversThrough, reachesPeriodEnd, carryOverDays, mainBatch, count, blockers }', unit: 'kg DM' },
  example: {
    inputs: {
      plan: { periodStart: '2027-01-01', periodEnd: '2027-01-31' },
      rows: [{ startDate: '2027-01-01', endDate: '2027-01-31', plannedKgDmPerDay: 100 }],
      today: '2027-01-15',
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
      feedTypes: [{ id: 'ft-hay', name: 'Hay', unit: 'bale' }],
      needForDate: { today: '2027-01-15', demandOpts: {} },
    },
    output: {
      status: 'ok',
      onHandDmKg: 6800,
      remainingPlannedKg: 1600,
      forecastKg: 5200,
      tone: 'green',
      coversThrough: '2027-01-31',
      coveredDays: 16,
      reachesPeriodEnd: true,
      carryOverDays: 52,
    },
  },
  fn: computeStoredForageForecast,
});
