/**
 * @file #377 slice 3 — plan lock (Le1), starting on-hand (Os1), budget price (M) and the
 * budgeted-vs-actual on-hand variance. Pure compute-on-read; no store, no DOM. Registered as
 * FED-19 … FED-23 (FED-24 is the Bf1 batch flag in budget-batch-flag.js / budget-pool-flag.js).
 * All DM is kg DM; the UI converts for display with the shared unit helper.
 *
 * Lock (Le1): a plan is locked by a `stored_feed_plan_locks` row holding a FULL snapshot
 * (period, notes, every line, excluded batch ids). The newest lock whose `supersededAt` is
 * null is the current lock. A locked plan reads its lines from that snapshot.
 *
 * Starting on-hand (Os1): the FED-8 on-hand DM at lock (`onHandGate`), confirmed or overridden;
 * both are stored. When FED-8 is hidden the computed value is null and the user types one.
 *
 * Budgeted on-hand(d) = starting + received(lockDate … d) − planned stored DM(lockDate+1 … d).
 * Received = a budgeted live batch's quantity × kg/unit × DM% whose `purchaseDate` is on or
 * after the lock date, that did not exist when the lock was made, and that is not Returned
 * feed (`source: 'returned-feed'`, FA-26).
 * Variance = actual − budgeted, actual = FED-8 on-hand DM today, split into
 *   feeding = planned − fed (lockDate+1 … today),
 *   shrink  = Σ batch_adjustments delta × kg DM/unit (lockDate+1 … today, budgeted live batches),
 *   other   = variance − feeding − shrink (what neither explains; never hidden).
 */
import { registerCalc } from '../utils/calc-registry.js';
import { addDays } from '../utils/date-utils.js';
import { needOnDate, plannedStoredDmKg, planDates } from './stored-feed-plan.js';
import { onHandGate, liveBatches, batchDmFacts } from './stored-forage-forecast.js';
import { onHandDmPrice, storedFedByDate, sumFed } from './stored-forage-cost.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EPS = 1e-6;
const finite = v => v != null && v !== '' && Number.isFinite(Number(v));
const asList = x => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);
const num = v => (finite(v) ? Number(v) : null);

// ---------------------------------------------------------------------------
// FED-19 — lock selection and snapshot

/** Locks of one plan, newest first (lockedAt, then createdAt, then id). */
export function lockHistory(locks, planId) {
  return asList(locks)
    .filter(l => l && l.planId === planId)
    .sort((a, b) => String(b.lockedAt || '').localeCompare(String(a.lockedAt || ''))
      || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      || String(b.id || '').localeCompare(String(a.id || '')));
}

/** The current lock: the newest one not superseded. Null when the plan is not locked. */
export function currentLock(locks, planId) {
  return lockHistory(locks, planId).find(l => !l.supersededAt) ?? null;
}

/**
 * The full plan at lock (Le1) as the stored jsonb: `{ period_start, period_end, notes,
 * excluded_batch_ids, rows: [{ id, start_date, end_date, planned_kg_dm_per_day, amount_source }] }`
 * (#516 fields only; there is no `%` field). Rows are sorted by start date; blank fields are null.
 */
export function buildPlanSnapshot({ plan, rows = [], excludedIds = [] } = {}) {
  const sorted = asList(rows).slice().sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || String(a.id).localeCompare(String(b.id)));
  return {
    period_start: plan?.periodStart ?? null,
    period_end: plan?.periodEnd ?? null,
    notes: plan?.notes ?? null,
    excluded_batch_ids: [...excludedIds].sort(),
    rows: sorted.map(r => ({
      id: r.id ?? null,
      start_date: r.startDate ?? null,
      end_date: r.endDate ?? null,
      planned_kg_dm_per_day: num(r.plannedKgDmPerDay),
      amount_source: r.amountSource === 'edited' ? 'edited' : 'herd',
    })),
  };
}

/**
 * Plan lines that cannot be locked: those without a finite `plannedKgDmPerDay` (a legacy `%` line,
 * or a blank). The snapshot holds amounts only, so locking one would silently plan 0 kg/day.
 */
export function unconvertedPlanLines(rows) {
  return asList(rows).filter(r => !finite(r?.plannedKgDmPerDay));
}

/** A lock's snapshot rows as plan rows (camelCase), the lines a locked plan plans from. */
export function snapshotRows(lock) {
  const rows = lock?.planSnapshot?.rows;
  if (!Array.isArray(rows)) return [];
  return rows.map(r => ({
    id: r.id ?? null,
    planId: lock.planId,
    startDate: r.start_date,
    endDate: r.end_date,
    plannedKgDmPerDay: num(r.planned_kg_dm_per_day),
    amountSource: r.amount_source === 'edited' ? 'edited' : 'herd',
  }));
}

/** The lines the plan plans from: the current lock's snapshot when locked, else the live rows. */
export function effectivePlanRows({ lock = null, rows = [] } = {}) {
  return lock ? snapshotRows(lock) : asList(rows);
}

/**
 * Recast / edit guard (Le1): with a current lock, nothing in the plan is editable outside "Change
 * plan"; inside Change plan the months that ended before today stay locked (the new lock restarts
 * the budget from today). Without a lock nothing is locked.
 * @param {{ lock: object|null, line: { endDate?: string }, today: string, changeMode?: boolean }} input
 */
export function isLineLocked({ lock = null, line, today, changeMode = false } = {}) {
  if (!lock) return false;
  if (!changeMode) return true;
  return !!(line?.endDate && today && line.endDate < today);
}

// ---------------------------------------------------------------------------
// FED-20 — starting on-hand (Os1) and budget price (M)

/**
 * What the lock form offers for the starting on-hand. `computedKgDm` is the FED-8 on-hand DM,
 * or null when FED-8 is hidden (`hidden: true`, with the FED-8 `blockers` and the batch to count).
 */
export function lockStartingOnHand({ batches = [], feedTypes = [], adjustments = [], balances = [], today } = {}) {
  const g = onHandGate({ batches, feedTypes, adjustments, balances, today });
  if (g.blockers.length) {
    const main = [...g.stocked].filter(f => f.dmKg != null).sort((a, b) => b.dmKg - a.dmKg)[0];
    return {
      hidden: true, computedKgDm: null, blockers: g.blockers, count: g.count,
      unknownBatchIds: g.onHand.unknown.map(u => u.batchId), mismatchedBatchIds: g.mismatched,
      countBatchId: g.mismatched[0] ?? g.onHand.unknown[0]?.batchId ?? main?.batchId ?? null,
    };
  }
  return { hidden: false, computedKgDm: g.onHand.dmKg, blockers: [], countBatchId: null, count: g.count };
}

/** The confirmed starting figure: a typed override wins; else the computed one. Null when neither is usable. */
export function resolveOpeningOnHand({ computedKgDm, overrideKgDm } = {}) {
  if (finite(overrideKgDm) && Number(overrideKgDm) >= 0) return Number(overrideKgDm);
  if (overrideKgDm == null || overrideKgDm === '') return finite(computedKgDm) && Number(computedKgDm) >= 0 ? Number(computedKgDm) : null;
  return null;
}

/** Budget price at lock: FED-9 on-hand $/kg DM over budgeted stocked batches (recorded cost, $56/bale fallback). */
export function lockBudgetPrice({ batches = [], feedTypes = [] } = {}) {
  const p = onHandDmPrice({ batches, feedTypes });
  return { perKgDm: p.perKgDm, usesFallback: p.usesFallback, unpricedBatchIds: p.unpricedBatchIds };
}

// ---------------------------------------------------------------------------
// FED-21 — receipts

/** Batch dry matter received (quantity × kg/unit × DM%); null when the weight or DM% is unknown. */
function receivedDm(batch, feedTypes) {
  const f = batchDmFacts({ ...batch, remaining: batch.quantity }, feedTypes);
  return f.dmKg;
}

/**
 * Receipts from the lock date: Map date → `{ dmKg, unknownBatchIds }` for budgeted live batches
 * with `purchaseDate` ≥ lockDate (and ≤ `through`) that were created after the lock was made,
 * excluding Returned-feed batches. A batch with an unknown weight or DM% is listed, not guessed.
 */
export function receiptsByDate({ lock, batches = [], feedTypes = [], through } = {}) {
  const out = new Map();
  if (!lock?.lockDate) return out;
  for (const b of liveBatches(batches)) {
    if (!DATE_RE.test(b.purchaseDate ?? '') || b.purchaseDate < lock.lockDate) continue;
    if (through && b.purchaseDate > through) continue;
    if (b.source === 'returned-feed') continue;
    // Already on hand when the lock counted it: part of the starting figure, not a receipt.
    if (b.createdAt && lock.lockedAt && String(b.createdAt) < String(lock.lockedAt)) continue;
    const day = out.get(b.purchaseDate) || { dmKg: 0, unknownBatchIds: [] };
    out.set(b.purchaseDate, day);
    const dm = receivedDm(b, feedTypes);
    if (dm == null) day.unknownBatchIds.push(b.id); else day.dmKg += dm;
  }
  return out;
}

// ---------------------------------------------------------------------------
// FED-22 — budgeted on-hand

/**
 * Budgeted on-hand by day from the lock date through `through` (clipped to the plan period end).
 * Day 0 (the lock date) is the starting figure plus that day's receipts; later days subtract the
 * planned stored DM for the day. Returns `[{ date, plannedKg, receivedKg, budgetedKg }]`.
 */
export function budgetedOnHandSeries({ lock, rows, receipts = new Map(), through, needForDate } = {}) {
  if (!lock?.lockDate || !finite(lock.openingOnHandKgDm)) return [];
  const periodEnd = lock.planSnapshot?.period_end;
  const end = periodEnd && through && periodEnd < through ? periodEnd : through;
  if (!DATE_RE.test(end ?? '') || end < lock.lockDate) return [];
  const plannedRows = rows ?? snapshotRows(lock);
  let balance = Number(lock.openingOnHandKgDm);
  const out = [];
  for (const date of planDates(lock.lockDate, end)) {
    const receivedKg = receipts.get(date)?.dmKg ?? 0;
    const plannedKg = date === lock.lockDate ? 0 : plannedStoredDmKg(date, plannedRows, needOnDate(date, needForDate || {}));
    balance += receivedKg - plannedKg;
    out.push({ date, plannedKg, receivedKg, budgetedKg: balance });
  }
  return out;
}

// ---------------------------------------------------------------------------
// FED-23 — variance

/** Σ batch_adjustments delta × kg DM per unit, for budgeted live batches, adjustmentDate in [from, to]. */
export function shrinkDm({ batches = [], feedTypes = [], adjustments = [], from, to } = {}) {
  const live = new Map(liveBatches(batches).map(b => [b.id, b]));
  let dmKg = 0; let unknown = 0;
  for (const adj of asList(adjustments)) {
    const batch = live.get(adj.batchId);
    if (!batch || !finite(adj.delta)) continue;
    const d = adj.adjustmentDate || String(adj.createdAt || '').slice(0, 10);
    if (!DATE_RE.test(d) || d < from || d > to) continue;
    const perUnit = batchDmFacts(batch, feedTypes).dmKgPerUnit;
    if (perUnit == null) { unknown += 1; continue; }
    dmKg += Number(adj.delta) * perUnit;
  }
  return { dmKg, unknown };
}

/**
 * Budgeted vs actual on-hand now, against the current lock. `status`: ok | hidden (FED-8 hidden,
 * so no actual) | period_over | not_started. `varianceKg` = actual − budgeted; `feedingKg` =
 * planned − fed; `shrinkKg` = adjustment deltas; `otherKg` = the remainder. Feeding or other is
 * null when a fed row has an unknown weight or DM%. `varianceCost` = varianceKg × the lock's
 * budget price (null when unpriced).
 */
export function computeLockVariance({
  lock, rows, today, batches = [], feedTypes = [], adjustments = [], balances = [], entries = [], needForDate,
} = {}) {
  if (!lock?.lockDate) return { status: 'no_lock' };
  const periodEnd = lock.planSnapshot?.period_end;
  if (periodEnd && today > periodEnd) return { status: 'period_over', lockDate: lock.lockDate };
  if (today < lock.lockDate) return { status: 'not_started', lockDate: lock.lockDate };
  const plannedRows = rows ?? snapshotRows(lock);
  const receipts = receiptsByDate({ lock, batches, feedTypes, through: today });
  const series = budgetedOnHandSeries({ lock, rows: plannedRows, receipts, through: today, needForDate });
  const last = series[series.length - 1];
  const startKg = Number(lock.openingOnHandKgDm);
  const receivedKg = series.reduce((s, d) => s + d.receivedKg, 0);
  const plannedKg = series.reduce((s, d) => s + d.plannedKg, 0);
  const receivedUnknown = [...receipts.values()].flatMap(r => r.unknownBatchIds);
  const base = {
    lockDate: lock.lockDate, startKg, receivedKg, plannedKg, budgetedKg: last.budgetedKg,
    receivedUnknownBatchIds: receivedUnknown, price: num(lock.budgetPricePerKgDm), series,
  };
  const gate = onHandGate({ batches, feedTypes, adjustments, balances, today });
  if (gate.blockers.length) return { ...base, status: 'hidden', blockers: gate.blockers, actualKg: null, varianceKg: null };
  const actualKg = gate.onHand.dmKg;
  const varianceKg = actualKg - last.budgetedKg;
  const from = addDays(lock.lockDate, 1);
  const fedKg = from <= today
    ? sumFed(storedFedByDate({ entries, batches, from, to: today, today }), from, today).dmKg
    : 0;
  const shrink = shrinkDm({ batches, feedTypes, adjustments, from, to: today });
  const feedingKg = fedKg == null ? null : plannedKg - fedKg;
  const shrinkKg = shrink.dmKg;
  const otherKg = feedingKg == null ? null : varianceKg - feedingKg - shrinkKg;
  return {
    ...base, status: 'ok', actualKg, varianceKg, fedKg, feedingKg, shrinkKg, otherKg,
    shrinkUnknown: shrink.unknown, varianceCost: base.price == null ? null : varianceKg * base.price,
    tone: Math.abs(varianceKg) < EPS ? 'neutral' : varianceKg >= 0 ? 'green' : 'red',
  };
}

// ---------------------------------------------------------------------------
// Registry

registerCalc({
  name: 'FED-19',
  title: 'Plan Lock, Snapshot, and Edit Guard (Le1)',
  category: 'feed',
  description: 'Plan lock (Le1): the current lock of a plan, its full snapshot, and the lines a locked plan plans from',
  formula: 'lock needs every line to carry a finite planned_kg_dm_per_day (legacy % lines block locking until converted); line locked = a current lock exists and (not in Change plan, or the line end date < today); current lock = newest lock of the plan (lockedAt, then createdAt) with superseded_at null; snapshot = { period_start, period_end, notes, excluded_batch_ids, rows[{ id, start_date, end_date, planned_kg_dm_per_day, amount_source }] }; locked plan lines = the current lock\'s snapshot rows, else the live rows',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_LOCK_377_SLICE3_2026-11-28.md (Le1; LOCK t1766s6967)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Pure. A re-lock supersedes the old lock and adds a new one; no lock is ever deleted by the app. Savings, forecast and variance measure against the current lock. Recast guard: with a lock every line is locked outside Change plan; inside Change plan a line whose end date is before today stays locked.',
  inputs: [
    { name: 'locks / planId', type: 'array / string', unit: 'stored_feed_plan_locks rows' },
    { name: 'plan / rows / excludedIds', type: 'object / array / array', unit: 'plan header, plan rows, excluded batch ids' },
  ],
  output: { type: 'object', shape: 'lock | null; snapshot { period_start, period_end, notes, excluded_batch_ids, rows }', unit: 'kg DM/day, %' },
  example: {
    inputs: {
      plan: { periodStart: '2027-01-01', periodEnd: '2027-01-31', notes: null },
      rows: [
        {
          id: 'r1',
          startDate: '2027-01-01',
          endDate: '2027-01-31',
          plannedKgDmPerDay: 100,
          amountSource: 'herd',
        },
      ],
      excludedIds: [],
    },
    output: {
      period_start: '2027-01-01',
      period_end: '2027-01-31',
      notes: null,
      excluded_batch_ids: [],
      rows: [
        {
          id: 'r1',
          start_date: '2027-01-01',
          end_date: '2027-01-31',
          planned_kg_dm_per_day: 100,
          amount_source: 'herd',
        },
      ],
    },
  },
  fn: buildPlanSnapshot,
});

registerCalc({
  name: 'FED-20',
  title: 'Starting On-Hand at Lock (Os1) and Budget Price (M)',
  category: 'feed',
  description: 'Starting on-hand at lock (Os1) and the budget price: the FED-8 on-hand DM confirmed or overridden, and the DM-weighted recorded $/kg DM of stocked batches',
  formula: 'computed = FED-8 on-hand DM = Σ remaining × kg/unit × DM% over budgeted live batches, null when FED-8 is hidden (then a typed figure is required); opening = typed override when given, else computed; budget price = Σ remaining DM × batch $/kg DM ÷ Σ remaining DM (batch cost per unit, else $56/bale for round bales; null when any stocked batch is unpriced)',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_LOCK_377_SLICE3_2026-11-28.md (Os1, M; LOCK t1766s6967)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Pure. Both the computed and the confirmed figure are stored with the lock. Hidden = no_batches, never_counted, stale (> 60 days), unknown_weight_dm or location_mismatch, the same gate as FED-8.',
  inputs: [
    { name: 'batches / feedTypes / adjustments / balances', type: 'array', unit: 'live feed stock and counts' },
    { name: 'today', type: 'string', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', shape: '{ hidden, computedKgDm | null, blockers, countBatchId }', unit: 'kg DM' },
  example: {
    inputs: {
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
      adjustments: [],
      balances: [],
      today: '2027-01-15',
    },
    output: {
      hidden: false,
      computedKgDm: 6800,
      blockers: [],
      count: { lastCountDate: '2027-01-05', daysAgo: 10, level: 'ok' },
    },
  },
  fn: lockStartingOnHand,
});

registerCalc({
  name: 'FED-21',
  title: 'Post-Lock Receipts',
  category: 'feed',
  description: 'Receipts from the lock date: dry matter of budgeted live batches bought on or after the lock date, by purchase date',
  formula: 'receipt(d) = Σ quantity × kg/unit × DM% over budgeted live batches with purchase_date = d ≥ lock date, created after the lock was made, source ≠ returned-feed; unknown weight or DM% listed, not counted',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_LOCK_377_SLICE3_2026-11-28.md (Design defaults: Received)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Pure. Excluded (not budgeted) batches are not receipts. A batch already on hand when the lock counted it is in the starting figure, not a receipt.',
  inputs: [
    { name: 'lock', type: 'object', unit: '{ lockDate, lockedAt }' },
    { name: 'batches / feedTypes', type: 'array', unit: 'batches and feed types' },
  ],
  output: { type: 'Map', shape: 'date → { dmKg, unknownBatchIds }', unit: 'kg DM' },
  example: {
    inputs: {
      lock: {
        id: 'lk1',
        planId: 'p1',
        lockDate: '2027-01-10',
        lockedAt: '2027-01-10T12:00:00.000Z',
        openingOnHandKgDm: 7000,
        budgetPricePerKgDm: 0.18,
        planSnapshot: {
          period_start: '2027-01-01',
          period_end: '2027-01-31',
          notes: null,
          excluded_batch_ids: [],
          rows: [
            {
              id: 'r1',
              start_date: '2027-01-01',
              end_date: '2027-01-31',
              planned_kg_dm_per_day: 100,
              amount_source: 'herd',
            },
          ],
        },
      },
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
        {
          id: 'b-2',
          feedTypeId: 'ft-hay',
          unit: 'bale',
          remaining: 5,
          quantity: 5,
          weightPerUnitKg: 400,
          dmPct: 85,
          purchaseDate: '2027-01-12',
          createdAt: '2027-01-12T09:00:00.000Z',
        },
      ],
      feedTypes: [{ id: 'ft-hay', name: 'Hay', unit: 'bale' }],
      through: '2027-01-15',
    },
    output: { '2027-01-12': { dmKg: 1700, unknownBatchIds: [] } },
  },
  fn: receiptsByDate,
});

registerCalc({
  name: 'FED-22',
  primitives: ['time.calendar'],
  title: 'Budgeted On-Hand Series',
  category: 'feed',
  description: 'Budgeted on-hand by day from the lock date: starting on-hand plus receipts minus planned stored DM',
  formula: 'budgeted(lock date) = opening + received(lock date); budgeted(d) = budgeted(d−1) + received(d) − plannedStoredDmKg(d) for d from the day after the lock to min(today, period end)',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_LOCK_377_SLICE3_2026-11-28.md (Os1; Budgeted on-hand)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Pure. Planned DM uses the locked snapshot lines and #436 need(d): actual herd on past days, today\'s herd flat for future days.',
  inputs: [
    { name: 'lock', type: 'object', unit: '{ lockDate, openingOnHandKgDm, planSnapshot }' },
    { name: 'receipts', type: 'Map', unit: 'FED-21 output' },
    { name: 'needForDate', type: 'object', unit: '{ today, demandOpts } (#436 need)' },
  ],
  output: { type: 'array', shape: '[{ date, plannedKg, receivedKg, budgetedKg }]', unit: 'kg DM' },
  example: {
    inputs: {
      lock: {
        id: 'lk1',
        planId: 'p1',
        lockDate: '2027-01-10',
        lockedAt: '2027-01-10T12:00:00.000Z',
        openingOnHandKgDm: 7000,
        budgetPricePerKgDm: 0.18,
        planSnapshot: {
          period_start: '2027-01-01',
          period_end: '2027-01-31',
          notes: null,
          excluded_batch_ids: [],
          rows: [
            {
              id: 'r1',
              start_date: '2027-01-01',
              end_date: '2027-01-31',
              planned_kg_dm_per_day: 100,
              amount_source: 'herd',
            },
          ],
        },
      },
      rows: [
        {
          id: 'r1',
          startDate: '2027-01-01',
          endDate: '2027-01-31',
          plannedKgDmPerDay: 100,
          amountSource: 'herd',
        },
      ],
      receipts: { '2027-01-12': { dmKg: 1700, unknownBatchIds: [] } },
      through: '2027-01-12',
      needForDate: { today: '2027-01-15', demandOpts: {} },
    },
    output: [
      { date: '2027-01-10', plannedKg: 0, receivedKg: 0, budgetedKg: 7000 },
      { date: '2027-01-11', plannedKg: 100, receivedKg: 0, budgetedKg: 6900 },
      { date: '2027-01-12', plannedKg: 100, receivedKg: 1700, budgetedKg: 8500 },
    ],
  },
  fn: budgetedOnHandSeries,
});

registerCalc({
  name: 'FED-23',
  title: 'Budgeted vs. Actual On-Hand Variance',
  category: 'feed',
  description: 'Stored-feed variance against the current lock: actual − budgeted on-hand, split into feeding, shrink and other',
  formula: 'variance = FED-8 on-hand DM today − budgeted(today); feeding = Σ planned(lock+1…today) − fed(lock+1…today) (FED-10); shrink = Σ batch_adjustments delta × kg DM/unit (lock+1…today, budgeted live batches); other = variance − feeding − shrink; $ = variance × the lock\'s budget price',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_LOCK_377_SLICE3_2026-11-28.md (Os1; variance explained)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Pure. Hidden when FED-8 is hidden (no actual); null feeding/other when a fed row has an unknown weight or DM%. Receipts raise budgeted and actual alike, so they never appear as variance. Excluded batches are out of actual, fed and shrink.',
  inputs: [
    { name: 'lock / rows', type: 'object / array', unit: 'current lock and its snapshot lines' },
    { name: 'batches / feedTypes / adjustments / balances / entries', type: 'array', unit: 'stock, counts and feed entries' },
    { name: 'today / needForDate', type: 'string / object', unit: 'YYYY-MM-DD / #436 need' },
  ],
  output: { type: 'object', shape: '{ status, startKg, receivedKg, plannedKg, budgetedKg, actualKg, varianceKg, feedingKg, shrinkKg, otherKg, varianceCost }', unit: 'kg DM, $' },
  example: {
    inputs: {
      lock: {
        id: 'lk1',
        planId: 'p1',
        lockDate: '2027-01-10',
        lockedAt: '2027-01-10T12:00:00.000Z',
        openingOnHandKgDm: 7000,
        budgetPricePerKgDm: 0.18,
        planSnapshot: {
          period_start: '2027-01-01',
          period_end: '2027-01-31',
          notes: null,
          excluded_batch_ids: [],
          rows: [
            {
              id: 'r1',
              start_date: '2027-01-01',
              end_date: '2027-01-31',
              planned_kg_dm_per_day: 100,
              amount_source: 'herd',
            },
          ],
        },
      },
      rows: [
        {
          id: 'r1',
          startDate: '2027-01-01',
          endDate: '2027-01-31',
          plannedKgDmPerDay: 100,
          amountSource: 'herd',
        },
      ],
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
        {
          id: 'b-2',
          feedTypeId: 'ft-hay',
          unit: 'bale',
          remaining: 5,
          quantity: 5,
          weightPerUnitKg: 400,
          dmPct: 85,
          purchaseDate: '2027-01-12',
          createdAt: '2027-01-12T09:00:00.000Z',
        },
      ],
      feedTypes: [{ id: 'ft-hay', name: 'Hay', unit: 'bale' }],
      adjustments: [],
      balances: [],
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
      needForDate: { today: '2027-01-15', demandOpts: {} },
    },
    output: {
      lockDate: '2027-01-10',
      startKg: 7000,
      receivedKg: 1700,
      plannedKg: 500,
      budgetedKg: 8200,
      price: 0.18,
      status: 'ok',
      actualKg: 8500,
      varianceKg: 300,
      varianceCost: 54,
      tone: 'green',
    },
  },
  fn: computeLockVariance,
});
