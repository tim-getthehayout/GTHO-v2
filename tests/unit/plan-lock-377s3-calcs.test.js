/**
 * #377 slice 3 pure calcs (Le1 / Os1 / M), real released ceiling 52: lock selection, snapshot,
 * starting on-hand and its hidden gate, receipts, budgeted on-hand, the variance split and the
 * Recast lock rule. Bf1 exclusions and the 55 paths are in plan-lock-377s3-released.test.js.
 */
import { describe, expect, it } from 'vitest';
import {
  lockHistory, currentLock, buildPlanSnapshot, snapshotRows, effectivePlanRows, isLineLocked,
  lockStartingOnHand, resolveOpeningOnHand, lockBudgetPrice, receiptsByDate, budgetedOnHandSeries,
  shrinkDm, computeLockVariance, unconvertedPlanLines,
} from '../../src/calcs/stored-forage-lock.js';
import { getCalcByName as getCalc } from '../../src/utils/calc-registry.js';
import { plannedStoredDmKg } from '../../src/calcs/stored-feed-plan.js';

const OP = 'op'; const PLAN = 'plan-1';
const NEED = { today: '2027-01-15', demandOpts: { groupWindows: [], memberships: [], animals: [], animalClasses: [], animalWeightRecords: [], events: [], groups: [] } };
const hay = (id, extra = {}) => ({
  id, operationId: OP, name: id, quantity: 100, remaining: 100, unit: 'bale', weightPerUnitKg: 500, dmPct: 80,
  costPerUnit: 40, purchaseDate: null, archived: false, createdAt: '2026-12-01T00:00:00.000Z', ...extra,
}); // 400 kg DM per bale
const count = (batchId, date, delta = 0) => ({ id: `adj-${batchId}-${date}`, batchId, delta, adjustmentDate: date });
const lock = (extra = {}) => ({
  id: 'lock-1', operationId: OP, planId: PLAN, lockedAt: '2027-01-10T12:00:00.000Z', lockDate: '2027-01-10', note: 'Start',
  computedOnHandKgDm: 40000, openingOnHandKgDm: 40000, budgetPricePerKgDm: 0.1, supersededAt: null, createdAt: '2027-01-10T12:00:00.000Z',
  planSnapshot: {
    period_start: '2026-10-01', period_end: '2027-03-31', notes: null, excluded_batch_ids: [],
    rows: [{ id: 'r0', start_date: '2027-01-01', end_date: '2027-01-31', planned_kg_dm_per_day: 125, amount_source: 'herd' }],
  },
  ...extra,
});
const fedRow = (id, date, qty, batchId) => ({
  id, eventId: 'ev', date, quantity: qty, kind: 'inventory_feeding', batchId, feedTypeId: 'ft',
  unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80,
});

describe('FED-19 lock selection and snapshot', () => {
  it('current lock is the newest not superseded; history is newest first; other plans are ignored', () => {
    const locks = [
      lock({ id: 'a', lockedAt: '2026-11-01T00:00:00.000Z', supersededAt: '2026-12-01T00:00:00.000Z' }),
      lock({ id: 'b', lockedAt: '2026-12-01T00:00:00.000Z', supersededAt: '2027-01-10T12:00:00.000Z' }),
      lock({ id: 'c', lockedAt: '2027-01-10T12:00:00.000Z' }),
      lock({ id: 'x', planId: 'other', lockedAt: '2027-02-01T00:00:00.000Z' }),
    ];
    expect(lockHistory(locks, PLAN).map(l => l.id)).toEqual(['c', 'b', 'a']);
    expect(currentLock(locks, PLAN).id).toBe('c');
    expect(currentLock(locks.slice(0, 2), PLAN)).toBeNull();
    expect(currentLock([], PLAN)).toBeNull();
  });

  it('snapshots the whole plan: period, notes, excluded ids (sorted) and every line with blanks as null', () => {
    const snap = buildPlanSnapshot({
      plan: { periodStart: '2026-10-01', periodEnd: '2027-03-31', notes: 'Cold year' },
      rows: [
        { id: 'r2', startDate: '2027-02-01', endDate: '2027-02-28', plannedPct: null, plannedKgDmPerDay: 60, amountSource: 'herd' },
        { id: 'r1', startDate: '2027-01-01', endDate: '2027-01-31', plannedPct: null, plannedKgDmPerDay: 90, amountSource: 'edited' },
      ],
      excludedIds: ['z', 'a'],
    });
    expect(snap).toEqual({
      period_start: '2026-10-01', period_end: '2027-03-31', notes: 'Cold year', excluded_batch_ids: ['a', 'z'],
      rows: [
        { id: 'r1', start_date: '2027-01-01', end_date: '2027-01-31', planned_kg_dm_per_day: 90, amount_source: 'edited' },
        { id: 'r2', start_date: '2027-02-01', end_date: '2027-02-28', planned_kg_dm_per_day: 60, amount_source: 'herd' },
      ],
    });
    // #516: the snapshot carries the amount fields only, never a `%` field.
    expect('planned_pct' in snap.rows[0]).toBe(false);
    expect(Object.keys(snap.rows[0]).sort()).toEqual(['amount_source', 'end_date', 'id', 'planned_kg_dm_per_day', 'start_date']);
  });

  it('unconvertedPlanLines lists every line without a finite amount (a legacy % line, blank or NaN)', () => {
    const rows = [
      { id: 'a', plannedKgDmPerDay: 90 }, { id: 'zero', plannedKgDmPerDay: 0 }, { id: 'pct', plannedPct: 60, plannedKgDmPerDay: null },
      { id: 'blank', plannedKgDmPerDay: '' }, { id: 'nan', plannedKgDmPerDay: Number.NaN }, { id: 'none' },
    ];
    expect(unconvertedPlanLines(rows).map(r => r.id)).toEqual(['pct', 'blank', 'nan', 'none']);
    expect(unconvertedPlanLines([])).toEqual([]);
    expect(unconvertedPlanLines(null)).toEqual([]);
  });

  it('a locked plan plans from the snapshot lines (camelCase), an unlocked one from the live rows', () => {
    const rows = snapshotRows(lock());
    expect(rows).toEqual([{ id: 'r0', planId: PLAN, startDate: '2027-01-01', endDate: '2027-01-31', plannedKgDmPerDay: 125, amountSource: 'herd' }]);
    expect('plannedPct' in rows[0]).toBe(false);
    // plannedStoredDmKg plans cleanly from an amount-only snapshot line
    expect(plannedStoredDmKg('2027-01-15', rows, 999)).toBe(125);
    expect(effectivePlanRows({ lock: lock(), rows: [{ id: 'live', plannedKgDmPerDay: 1 }] })).toEqual(rows);
    expect(effectivePlanRows({ lock: null, rows: [{ id: 'live' }] })).toEqual([{ id: 'live' }]);
    expect(snapshotRows(null)).toEqual([]);
  });

  it('Recast lock rule: no lock = nothing locked; locked outside Change plan = all locked; in Change plan only ended months', () => {
    const today = '2027-01-10';
    expect(isLineLocked({ lock: null, line: { endDate: '2026-12-31' }, today })).toBe(false);
    expect(isLineLocked({ lock: lock(), line: { endDate: '2027-02-28' }, today, changeMode: false })).toBe(true);
    expect(isLineLocked({ lock: lock(), line: { endDate: '2026-12-31' }, today, changeMode: true })).toBe(true);
    expect(isLineLocked({ lock: lock(), line: { endDate: '2027-01-10' }, today, changeMode: true })).toBe(false);
    expect(isLineLocked({ lock: lock(), line: { endDate: '2027-02-28' }, today, changeMode: true })).toBe(false);
  });
});

describe('FED-20 starting on-hand (Os1) and budget price (M)', () => {
  const base = { feedTypes: [], balances: [], today: '2027-01-10' };

  it('offers the FED-8 on-hand DM when it is not hidden', () => {
    const r = lockStartingOnHand({ ...base, batches: [hay('b1')], adjustments: [count('b1', '2027-01-05')] });
    expect(r).toMatchObject({ hidden: false, computedKgDm: 40000, blockers: [] });
  });

  it.each([
    ['never counted', [hay('b1')], [], 'never_counted'],
    ['stale count', [hay('b1')], [count('b1', '2026-10-01')], 'stale'],
    ['unknown weight or DM', [hay('b1', { dmPct: null })], [count('b1', '2027-01-05')], 'unknown_weight_dm'],
    ['no hay at all', [], [], 'no_batches'],
  ])('hidden when FED-8 is hidden (%s): computed is null, a typed figure is needed', (_n, batches, adjustments, blocker) => {
    const r = lockStartingOnHand({ ...base, batches, adjustments });
    expect(r.hidden).toBe(true);
    expect(r.computedKgDm).toBeNull();
    expect(r.blockers).toEqual([blocker]);
  });

  it('hidden on a location mismatch and names the batch to count', () => {
    const r = lockStartingOnHand({
      ...base, batches: [hay('b1')], adjustments: [count('b1', '2027-01-05')],
      balances: [{ batchId: 'b1', locationId: 'l1', quantity: 40 }],
    });
    expect(r).toMatchObject({ hidden: true, blockers: ['location_mismatch'], countBatchId: 'b1', mismatchedBatchIds: ['b1'] });
  });

  it('resolves the confirmed figure: a typed override wins, both survive, a hidden count needs a typed figure', () => {
    expect(resolveOpeningOnHand({ computedKgDm: 40000, overrideKgDm: 35000 })).toBe(35000);
    expect(resolveOpeningOnHand({ computedKgDm: 40000, overrideKgDm: null })).toBe(40000);
    expect(resolveOpeningOnHand({ computedKgDm: 40000, overrideKgDm: 0 })).toBe(0);
    expect(resolveOpeningOnHand({ computedKgDm: null, overrideKgDm: null })).toBeNull();
    expect(resolveOpeningOnHand({ computedKgDm: null, overrideKgDm: 30000 })).toBe(30000);
    expect(resolveOpeningOnHand({ computedKgDm: 40000, overrideKgDm: -5 })).toBeNull();
    expect(resolveOpeningOnHand({ computedKgDm: 40000, overrideKgDm: Number.NaN })).toBeNull();
  });

  it('budget price is the DM-weighted recorded $/kg DM, the $56/bale fallback for an unpriced round bale', () => {
    // $40 per 400 kg DM bale = $0.10/kg DM.
    expect(lockBudgetPrice({ batches: [hay('b1')], feedTypes: [] }).perKgDm).toBeCloseTo(0.1, 9);
    // 100 bales at $0.10 and 100 bales unpriced ($56 / 400 = $0.14): weighted 0.12.
    const mixed = lockBudgetPrice({ batches: [hay('b1'), hay('b2', { costPerUnit: null })], feedTypes: [] });
    expect(mixed.perKgDm).toBeCloseTo(0.12, 9);
    expect(mixed.usesFallback).toBe(true);
    // A non-bale batch with no cost is unpriced: the whole price is unknown, never partial.
    expect(lockBudgetPrice({ batches: [hay('b3', { unit: 'kg', costPerUnit: null, weightPerUnitKg: 1 })], feedTypes: [] }).perKgDm).toBeNull();
  });
});

describe('FED-21 receipts and FED-22 budgeted on-hand', () => {
  it('counts a batch bought on or after the lock date that was created after the lock, by purchase date', () => {
    const received = hay('r1', { quantity: 50, remaining: 50, purchaseDate: '2027-01-12', createdAt: '2027-01-12T09:00:00.000Z' });
    const map = receiptsByDate({ lock: lock(), batches: [received], feedTypes: [], through: '2027-01-15' });
    expect([...map.entries()]).toEqual([['2027-01-12', { dmKg: 20000, unknownBatchIds: [] }]]);
  });

  it('ignores: a batch before the lock date, one already on hand at the lock, Returned feed, past `through`, and lists unknown DM', () => {
    const batches = [
      hay('old', { purchaseDate: '2027-01-09', createdAt: '2027-01-12T00:00:00.000Z' }),
      hay('onhand', { purchaseDate: '2027-01-10', createdAt: '2027-01-10T08:00:00.000Z' }),
      hay('ret', { purchaseDate: '2027-01-12', createdAt: '2027-01-12T00:00:00.000Z', source: 'returned-feed' }),
      hay('late', { purchaseDate: '2027-01-20', createdAt: '2027-01-12T00:00:00.000Z' }),
      hay('arch', { purchaseDate: '2027-01-12', createdAt: '2027-01-12T00:00:00.000Z', archived: true }),
      hay('unk', { purchaseDate: '2027-01-13', createdAt: '2027-01-13T00:00:00.000Z', dmPct: null }),
    ];
    const map = receiptsByDate({ lock: lock(), batches, feedTypes: [], through: '2027-01-15' });
    expect([...map.keys()]).toEqual(['2027-01-13']);
    expect(map.get('2027-01-13')).toEqual({ dmKg: 0, unknownBatchIds: ['unk'] });
    expect(receiptsByDate({ lock: null, batches }).size).toBe(0);
  });

  it('a batch bought on the lock day but created after the lock is a receipt', () => {
    const b = hay('same', { purchaseDate: '2027-01-10', createdAt: '2027-01-10T18:00:00.000Z', quantity: 10, remaining: 10 });
    expect(receiptsByDate({ lock: lock(), batches: [b], through: '2027-01-10' }).get('2027-01-10').dmKg).toBe(4000);
  });

  it('budgeted on-hand = starting + received − planned, planned from the day after the lock', () => {
    const l = lock({ openingOnHandKgDm: 1000 });
    l.planSnapshot.rows[0].planned_kg_dm_per_day = 100;
    const receipts = new Map([['2027-01-12', { dmKg: 500, unknownBatchIds: [] }]]);
    const series = budgetedOnHandSeries({ lock: l, receipts, through: '2027-01-13', needForDate: NEED });
    expect(series.map(d => [d.date, d.plannedKg, d.receivedKg, d.budgetedKg])).toEqual([
      ['2027-01-10', 0, 0, 1000],
      ['2027-01-11', 100, 0, 900],
      ['2027-01-12', 100, 500, 1300],
      ['2027-01-13', 100, 0, 1200],
    ]);
  });

  it('the series stops at the plan period end, and is empty before the lock date or without a figure', () => {
    const l = lock({ openingOnHandKgDm: 1000 });
    l.planSnapshot.period_end = '2027-01-11';
    expect(budgetedOnHandSeries({ lock: l, through: '2027-01-20', needForDate: NEED }).length).toBe(2);
    expect(budgetedOnHandSeries({ lock: lock(), through: '2027-01-09', needForDate: NEED })).toEqual([]);
    expect(budgetedOnHandSeries({ lock: lock({ openingOnHandKgDm: null }), through: '2027-01-12', needForDate: NEED })).toEqual([]);
  });
});

describe('FED-23 variance: actual − budgeted, split into feeding, shrink and other', () => {
  const args = (extra = {}) => ({
    lock: lock(), today: '2027-01-15', feedTypes: [], balances: [], needForDate: NEED, ...extra,
  });

  it('on plan: nothing fed and nothing planned off, variance is exactly the planned days not yet fed', () => {
    // Days 11..15 plan 125 kg each = 625 kg; nothing fed: actual stays 40,000, budgeted 39,375.
    const v = computeLockVariance(args({ batches: [hay('b1')], adjustments: [count('b1', '2027-01-05')], entries: [] }));
    expect(v).toMatchObject({ status: 'ok', startKg: 40000, plannedKg: 625, budgetedKg: 39375, actualKg: 40000, varianceKg: 625, fedKg: 0, feedingKg: 625, shrinkKg: 0, otherKg: 0, tone: 'green' });
    expect(v.varianceCost).toBeCloseTo(62.5, 6);
  });

  it('splits feeding (planned − fed) and shrink (count adjustment deltas) and leaves other at 0', () => {
    // One bale fed (−400); a count of −2 bales (−800). 97 bales left = 38,800.
    const batches = [hay('b1', { remaining: 97 })];
    const v = computeLockVariance(args({
      batches, adjustments: [count('b1', '2027-01-05'), count('b1', '2027-01-13', -2)], entries: [fedRow('f1', '2027-01-12', 1, 'b1')],
    }));
    expect(v).toMatchObject({ actualKg: 38800, budgetedKg: 39375, varianceKg: -575, fedKg: 400, feedingKg: 225, shrinkKg: -800, otherKg: 0, tone: 'red' });
    expect(v.varianceKg).toBeCloseTo(v.feedingKg + v.shrinkKg + v.otherKg, 9);
    expect(v.varianceCost).toBeCloseTo(-57.5, 6);
  });

  it('a mid-season receipt raises budgeted and actual alike: no variance from it', () => {
    const received = hay('r1', { quantity: 50, remaining: 50, purchaseDate: '2027-01-12', createdAt: '2027-01-12T09:00:00.000Z' });
    const without = computeLockVariance(args({ batches: [hay('b1')], adjustments: [count('b1', '2027-01-05')], entries: [] }));
    const withIt = computeLockVariance(args({ batches: [hay('b1'), received], adjustments: [count('b1', '2027-01-05')], entries: [] }));
    expect(withIt.receivedKg).toBe(20000);
    expect(withIt.budgetedKg - without.budgetedKg).toBe(20000);
    expect(withIt.actualKg - without.actualKg).toBe(20000);
    expect(withIt.varianceKg).toBe(without.varianceKg);
  });

  it('an unexplained difference lands in other, never hidden', () => {
    // Stock is 500 kg short of the books with no feeding and no adjustment (feeding on the lock day, say).
    const v = computeLockVariance(args({ batches: [hay('b1', { remaining: 98.75 })], adjustments: [count('b1', '2027-01-05')], entries: [] }));
    expect(v.otherKg).toBeCloseTo(-500, 6);
    expect(v.varianceKg).toBeCloseTo(v.feedingKg + v.shrinkKg + v.otherKg, 9);
  });

  it('hidden when FED-8 is hidden (no actual); period over and not started give no variance', () => {
    const hidden = computeLockVariance(args({ batches: [hay('b1')], adjustments: [], entries: [] }));
    expect(hidden).toMatchObject({ status: 'hidden', actualKg: null, varianceKg: null, blockers: ['never_counted'] });
    expect(hidden.budgetedKg).toBe(39375);
    expect(computeLockVariance(args({ today: '2027-04-01', batches: [hay('b1')] })).status).toBe('period_over');
    expect(computeLockVariance(args({ today: '2027-01-09', batches: [hay('b1')] })).status).toBe('not_started');
    expect(computeLockVariance({ lock: null, today: '2027-01-15' }).status).toBe('no_lock');
  });

  it('feeding is unknown (null) when a fed row has no weight, and variance $ is null without a price', () => {
    const bad = { ...fedRow('f2', '2027-01-12', 1, 'b1'), weightPerUnitKgSnapshot: null };
    const v = computeLockVariance(args({
      lock: lock({ budgetPricePerKgDm: null }), batches: [hay('b1')], adjustments: [count('b1', '2027-01-05')], entries: [bad],
    }));
    expect(v.feedingKg).toBeNull();
    expect(v.otherKg).toBeNull();
    expect(v.varianceCost).toBeNull();
    expect(Number.isFinite(v.varianceKg)).toBe(true);
  });

  it('shrink only counts budgeted live batches inside the window, in DM', () => {
    const s = shrinkDm({
      batches: [hay('b1'), hay('gone', { archived: true })], feedTypes: [], from: '2027-01-11', to: '2027-01-15',
      adjustments: [count('b1', '2027-01-10', -1), count('b1', '2027-01-12', -2), count('gone', '2027-01-12', -9), count('b1', '2027-01-16', -3)],
    });
    expect(s).toEqual({ dmKg: -800, unknown: 0 });
  });
});

describe('registry', () => {
  it('registers FED-19 to FED-24 with a formula, and the brief in their ruling (OI-0297 R11 split source / ruling)', () => {
    for (const n of ['FED-19', 'FED-20', 'FED-21', 'FED-22', 'FED-23', 'FED-24']) {
      const calc = getCalc(n);
      expect(calc, n).toBeTruthy();
      expect(calc.formula.length).toBeGreaterThan(20);
      expect(calc.source).toBe('GTHO rule');
      expect(calc.ruling).toMatch(/STORED_FORAGE_LOCK_377_SLICE3/);
    }
  });
});
