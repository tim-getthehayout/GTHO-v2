/**
 * #377 slice 3 (Le1 + Os1 + Bf1) at a MOCKED ceiling 55 (the state after the verified apply of 055
 * and the release PR): lock and re-lock, the read-only plan, starting on-hand with "Count your hay",
 * the Recast lock rule, the variance on the card and in Reports, the batch budget flag and the
 * CP-55/CP-56 round trip. The real ceiling (52, 055 held) is in plan-lock-377s3-held.test.js.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../src/data/schema-release.js', async original => {
  const actual = await original();
  const RELEASED_SCHEMA_VERSION = 55;
  return {
    ...actual,
    RELEASED_SCHEMA_VERSION,
    HELD_SCHEMA_VERSIONS: [],
    isStoredFeedPlanReleased: (ceiling = RELEASED_SCHEMA_VERSION) => ceiling >= actual.STORED_FEED_PLAN_SCHEMA_VERSION,
    isAmountSourceReleased: (ceiling = RELEASED_SCHEMA_VERSION) => ceiling >= actual.STORED_FEED_AMOUNT_SOURCE_SCHEMA_VERSION,
    isPlanLockReleased: (ceiling = RELEASED_SCHEMA_VERSION) => ceiling >= actual.STORED_FEED_LOCK_SCHEMA_VERSION,
    isBatchBudgetFlagReleased: (ceiling = RELEASED_SCHEMA_VERSION) => ceiling >= actual.STORED_FEED_LOCK_SCHEMA_VERSION,
    isTableReleased: (table, ceiling = RELEASED_SCHEMA_VERSION) => actual.isTableReleased(table, ceiling),
  };
});
const db = vi.hoisted(() => ({ rows: {}, calls: [], proofs: [], missingTables: [] }));
vi.mock('../../src/data/supabase-client.js', async () => {
  const { makeBackupClient } = await import('./historical-backup-double.js');
  return { supabase: makeBackupClient(db) };
});
vi.mock('../../src/features/auth/session.js', () => ({ getUser: () => ({ id: 'user', email: 'test@example.test' }) }));
import { CustomSync } from '../../src/data/custom-sync.js';
import { _reset, getAll, getById, mergeRemote, setSyncAdapter, update, remove } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as dates from '../../src/utils/date-utils.js';
import { isTableReleased, isPlanLockReleased, isBatchBudgetFlagReleased, RELEASED_SCHEMA_VERSION } from '../../src/data/schema-release.js';
import { exportOperationBackup } from '../../src/data/backup-export.js';
import { importOperationBackup, validateBackup, migrateBackupForward, CURRENT_SCHEMA_VERSION } from '../../src/data/backup-import.js';
import { localSupabaseRow } from '../../src/data/push-all.js';
import * as Lock from '../../src/entities/stored-feed-plan-lock.js';
import * as Batch from '../../src/entities/batch.js';
import * as Plan from '../../src/entities/stored-feed-plan.js';
import * as PlanRow from '../../src/entities/stored-feed-plan-row.js';
import { isBatchBudgeted, excludedBatchIds } from '../../src/calcs/budget-batch-flag.js';
import { classifyEventPools } from '../../src/calcs/budget-pool-flag.js';
import { computeOnHandDm, computeStoredForageForecast } from '../../src/calcs/stored-forage-forecast.js';
import { onHandDmPrice, storedFedByDate } from '../../src/calcs/stored-forage-cost.js';
import { mainIncludedBatch } from '../../src/calcs/stored-forage-fill.js';
import { farmStoredDmiByDate } from '../../src/calcs/stored-feed-plan.js';
import { lockStartingOnHand, receiptsByDate, currentLock } from '../../src/calcs/stored-forage-lock.js';
import { renderStoredFeedPlanCard, openStoredFeedPlanSheet, computeFarmPlanSummary } from '../../src/features/feed/stored-feed-plan-card.js';
import { createPlanLock } from '../../src/features/feed/stored-feed-lock.js';
import { isPlanLineLocked } from '../../src/features/feed/plan-line-lock.js';
import { renderFeedScreen } from '../../src/features/feed/index.js';
import { renderStoredFeedReportTab } from '../../src/features/reports/stored-feed-report.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';
import { OP, FARM, PLAN, TODAY, seedRecast } from './helpers/plan-recast-seed-516.js';

const q = id => document.querySelector(`[data-testid="${id}"]`);
const setValue = (el, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); };
const JAN = { startDate: '2027-01-01', endDate: '2027-01-31', plannedKgDmPerDay: 125, amountSource: 'herd' };
const DEC = { startDate: '2026-12-01', endDate: '2026-12-31', plannedKgDmPerDay: 100, amountSource: 'herd' };
const locks = () => getAll('storedFeedPlanLocks');
const current = () => currentLock(locks(), PLAN);
const planRow = id => getAll('storedFeedPlanRows').find(r => r.id === id);

function mountCard() {
  document.body.replaceChildren();
  const card = renderStoredFeedPlanCard();
  document.body.appendChild(card);
  return card;
}
function lockViaUi({ note = 'Winter plan', onHand = null } = {}) {
  mountCard();
  q('feed-plan-lock').click();
  setValue(q('feed-lock-note'), note);
  if (onHand != null) setValue(q('feed-lock-onhand'), onHand);
  q('feed-lock-save').click();
}
function seedLocked(opts = {}) {
  seedRecast({ lines: opts.lines ?? [JAN] });
  lockViaUi(opts);
}

beforeEach(() => {
  localStorage.clear();
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
  db.rows = {}; db.calls = []; db.proofs = []; db.missingTables = [];
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
});
afterEach(() => { setSyncAdapter(null); vi.restoreAllMocks(); });

describe('released 55: the wire and the flags', () => {
  it('runs at the mocked ceiling 55 with the lock table and the batch flag released', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(55);
    expect(CURRENT_SCHEMA_VERSION).toBe(55);
    expect(isPlanLockReleased()).toBe(true);
    expect(isBatchBudgetFlagReleased()).toBe(true);
    expect(isTableReleased('stored_feed_plan_locks', RELEASED_SCHEMA_VERSION)).toBe(true);
  });

  it('serializes a lock and a batch with the new columns, and reads them back', () => {
    const lock = Lock.create({
      id: 'l1', operationId: OP, planId: PLAN, lockedAt: '2027-01-10T12:00:00.000Z', lockDate: '2027-01-10', note: ' Winter ',
      computedOnHandKgDm: 40000, openingOnHandKgDm: 35000, budgetPricePerKgDm: 0.1, planSnapshot: { rows: [] },
    });
    expect(lock.note).toBe('Winter');
    const wire = Lock.toSupabaseShape(lock);
    expect(Object.keys(wire).sort()).toEqual(['budget_price_per_kg_dm', 'computed_on_hand_kg_dm', 'created_at', 'id', 'lock_date', 'locked_at', 'note', 'opening_on_hand_kg_dm', 'operation_id', 'plan_id', 'plan_snapshot', 'superseded_at', 'updated_at']);
    expect(Lock.fromSupabaseShape(wire)).toEqual(lock);
    const b = Batch.create({ operationId: OP, name: 'Hay', quantity: 1, includeInBudget: false });
    expect(Batch.toSupabaseShape(b).include_in_budget).toBe(false);
    expect(Batch.toSupabaseShape(Batch.create({ operationId: OP, name: 'Hay', quantity: 1 })).include_in_budget).toBe(true);
    expect(Batch.fromSupabaseShape(Batch.toSupabaseShape(b)).includeInBudget).toBe(false);
  });

  it('validates a lock: note, a starting figure, a snapshot and a date', () => {
    const ok = Lock.create({ operationId: OP, planId: PLAN, lockDate: TODAY, note: 'n', openingOnHandKgDm: 0, planSnapshot: {} });
    expect(Lock.validate(ok)).toEqual({ valid: true, errors: [] });
    const bad = Lock.validate(Lock.create({ operationId: OP, planId: PLAN, lockDate: 'x', note: '  ', openingOnHandKgDm: -1, planSnapshot: null }));
    expect(bad.errors).toEqual(expect.arrayContaining(['invalid_date', 'note_required', 'opening_required', 'snapshot_required']));
    expect(Lock.validate(Lock.create({ operationId: OP, planId: PLAN, lockDate: TODAY, note: 'n', planSnapshot: {} })).errors).toContain('opening_required');
  });

  it('a lock row pushes from the store', () => {
    seedRecast({ lines: [JAN] });
    const lock = Lock.create({ id: 'l9', operationId: OP, planId: PLAN, lockDate: TODAY, note: 'n', openingOnHandKgDm: 1, planSnapshot: { rows: [] } });
    mergeRemote('storedFeedPlanLocks', [lock]);
    expect(localSupabaseRow('stored_feed_plan_locks', 'l9')).toEqual(Lock.toSupabaseShape(lock));
  });
});

describe('Le1 + Os1: lock, read-only, change with a note', () => {
  it('Lock plan stores the note, the computed and the typed starting on-hand, the price and a full snapshot', () => {
    seedRecast({ lines: [JAN] });
    mountCard();
    expect(q('feed-plan-lock')).toBeTruthy();
    expect(q('feed-plan-edit')).toBeTruthy();
    expect(q('feed-plan-change')).toBeNull();
    q('feed-plan-lock').click();
    expect(q('feed-lock-onhand').value).toBe('40000');
    expect(q('feed-lock-onhand-computed').textContent).toMatch(/40,000/);
    expect(q('feed-lock-count-hay')).toBeNull();
    expect(Number(q('feed-lock-price').value)).toBeCloseTo(0.1, 9);
    // The note is required.
    q('feed-lock-save').click();
    expect(q('feed-lock-error').textContent).toBe('Add a note.');
    expect(locks().length).toBe(0);
    setValue(q('feed-lock-note'), 'Winter plan');
    setValue(q('feed-lock-onhand'), 35000);
    q('feed-lock-save').click();
    expect(locks().length).toBe(1);
    const lock = locks()[0];
    expect(lock).toMatchObject({
      planId: PLAN, operationId: OP, lockDate: TODAY, note: 'Winter plan', computedOnHandKgDm: 40000, openingOnHandKgDm: 35000, supersededAt: null,
    });
    expect(lock.budgetPricePerKgDm).toBeCloseTo(0.1, 9);
    expect(lock.planSnapshot).toEqual({
      period_start: '2026-10-01', period_end: '2027-03-31', notes: null, excluded_batch_ids: [],
      rows: [{ id: 'r0', start_date: '2027-01-01', end_date: '2027-01-31', planned_kg_dm_per_day: 125, amount_source: 'herd' }],
    });
  });

  it('an untouched figure stores the computed value exactly; a typed price is kept and a cleared one is unpriced', () => {
    seedRecast({ lines: [JAN] });
    mountCard();
    q('feed-plan-lock').click();
    setValue(q('feed-lock-note'), 'Go');
    setValue(q('feed-lock-price'), '0.25');
    q('feed-lock-save').click();
    expect(locks()[0]).toMatchObject({ computedOnHandKgDm: 40000, openingOnHandKgDm: 40000, budgetPricePerKgDm: 0.25 });
    _reset(); seedRecast({ lines: [JAN] });
    mountCard();
    q('feed-plan-lock').click();
    setValue(q('feed-lock-note'), 'Go');
    setValue(q('feed-lock-price'), '');
    q('feed-lock-save').click();
    expect(locks()[0].budgetPricePerKgDm).toBeNull();
  });

  it('FED-8 hidden: shows "Count your hay", needs a typed figure, and stores the computed value as null', () => {
    seedRecast({ lines: [JAN] });
    mergeRemote('batchAdjustments', [{ id: 'adj1', batchId: 'b1', operationId: OP, previousQty: 0, newQty: 0, delta: 0, reason: 'reconcile', adjustmentDate: '2026-10-01' }]);
    mountCard();
    q('feed-plan-lock').click();
    expect(q('feed-lock-count-hay').textContent).toBe('Count your hay');
    expect(q('feed-lock-reason-stale').textContent).toMatch(/too long/);
    expect(q('feed-lock-onhand').value).toBe('');
    expect(q('feed-lock-onhand-required')).toBeTruthy();
    setValue(q('feed-lock-note'), 'Hidden lock');
    q('feed-lock-save').click();
    expect(q('feed-lock-error').textContent).toBe('Starting on-hand needs a number, 0 or more.');
    expect(locks().length).toBe(0);
    setValue(q('feed-lock-onhand'), 30000);
    q('feed-lock-save').click();
    expect(locks()[0]).toMatchObject({ computedOnHandKgDm: null, openingOnHandKgDm: 30000, note: 'Hidden lock' });
  });

  it('shows "Locked <date> · note" and the starting figure, and the lines are read-only', () => {
    seedLocked({ note: 'Winter plan', onHand: 35000 });
    mountCard();
    expect(q('feed-plan-locked').textContent).toBe('Locked 2027-01-10 · Winter plan');
    expect(q('feed-plan-lock-start').textContent).toMatch(/35,000/);
    expect(q('feed-plan-edit')).toBeNull();
    expect(q('feed-plan-lock')).toBeNull();
    expect(q('feed-plan-change')).toBeTruthy();
    expect(q('feed-plan-lock-history')).toBeNull();
    document.body.replaceChildren();
    openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM); // not as Change plan: refused
    expect(q('feed-plan-save')).toBeNull();
    expect(q('feed-plan-lines')).toBeNull();
  });

  it('a locked plan plans from its snapshot, not from drifting live rows', () => {
    seedLocked({ onHand: 35000 });
    mergeRemote('storedFeedPlanRows', [{ ...planRow('r0'), plannedKgDmPerDay: 5 }]);
    const data = computeFarmPlanSummary(FARM, TODAY);
    expect(planRow('r0').plannedKgDmPerDay).toBe(5);
    expect(data.liveRows[0].plannedKgDmPerDay).toBe(5);
    expect(data.rows[0].plannedKgDmPerDay).toBe(125);
    expect(data.lock.id).toBe(current().id);
  });

  it('Change plan needs a note; saving supersedes the old lock, keeps its snapshot, and makes one current lock', () => {
    seedLocked({ onHand: 35000 });
    const first = current();
    mountCard();
    q('feed-plan-change').click();
    expect(q('feed-lock-form')).toBeTruthy();
    expect(q('feed-lock-onhand').value).toBe('40000'); // the new lock restarts from today's count
    setValue(q('feed-plan-line-amount-0'), 100);
    q('feed-plan-save').click();
    expect(q('feed-lock-error').textContent).toBe('Add a note.');
    expect(planRow('r0').plannedKgDmPerDay).toBe(125);
    expect(locks().length).toBe(1);
    setValue(q('feed-lock-note'), 'Cut the ration');
    q('feed-plan-save').click();
    expect(planRow('r0')).toMatchObject({ plannedKgDmPerDay: 100, amountSource: 'edited' });
    expect(locks().length).toBe(2);
    const old = getById('storedFeedPlanLocks', first.id);
    expect(old.supersededAt).toBeTruthy();
    expect(old.planSnapshot.rows[0].planned_kg_dm_per_day).toBe(125);
    expect(old.openingOnHandKgDm).toBe(35000);
    const now = current();
    expect(now.id).not.toBe(first.id);
    expect(now).toMatchObject({ note: 'Cut the ration', openingOnHandKgDm: 40000, computedOnHandKgDm: 40000, supersededAt: null });
    expect(now.planSnapshot.rows[0]).toMatchObject({ planned_kg_dm_per_day: 100, amount_source: 'edited' });
    expect(locks().filter(l => !l.supersededAt).length).toBe(1);
    mountCard();
    expect(q('feed-plan-locked').textContent).toBe('Locked 2027-01-10 · Cut the ration');
    expect(q('feed-plan-lock-history').textContent).toBe('Earlier locks kept: 1');
  });

  it('a later lock keeps every earlier snapshot (analysis), including period and notes', () => {
    seedLocked({ onHand: 35000 });
    for (const [i, kg] of [100, 90].entries()) {
      mountCard();
      q('feed-plan-change').click();
      setValue(q('feed-plan-line-amount-0'), kg);
      setValue(q('feed-lock-note'), `Change ${i + 1}`);
      q('feed-plan-save').click();
    }
    const all = locks().sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.note.localeCompare(b.note));
    expect(all.length).toBe(3);
    const amounts = Object.fromEntries(all.map(l => [l.note, l.planSnapshot.rows[0].planned_kg_dm_per_day]));
    expect(amounts).toEqual({ 'Winter plan': 125, 'Change 1': 100, 'Change 2': 90 });
    expect(all.filter(l => !l.supersededAt).map(l => l.note)).toEqual(['Change 2']);
  });

  it('Recast never touches a locked month: Change plan keeps ended months, replaces the rest, and saves a new lock', () => {
    seedLocked({ lines: [DEC, { ...JAN, plannedKgDmPerDay: 50 }], onHand: 35000 });
    mountCard();
    q('feed-plan-change').click();
    setValue(q('feed-lock-note'), 'Recast');
    q('feed-plan-recast-open').click();
    expect(q('feed-plan-recast-row-0').dataset.outcome).toBe('locked'); // Dec ended before today
    expect(q('feed-plan-recast-row-1').dataset.outcome).toBe('replaced');
    expect(isPlanLineLocked({ endDate: '2026-12-31' })).toBe(true);
    expect(isPlanLineLocked({ endDate: '2027-01-31' })).toBe(false);
    q('feed-plan-recast-confirm').click();
    expect(planRow('r0').plannedKgDmPerDay).toBe(100);
    expect(planRow('r1').plannedKgDmPerDay).toBe(125);
    expect(locks().length).toBe(2);
    expect(current().planSnapshot.rows.map(r => r.planned_kg_dm_per_day)).toEqual([100, 125]);
  });

  it('with no lock the Recast hook locks nothing', () => {
    seedRecast({ lines: [DEC, JAN] });
    openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM);
    expect(isPlanLineLocked({ endDate: '2026-12-31' })).toBe(false);
    q('feed-plan-recast-open').click();
    expect(q('feed-plan-recast-row-0').dataset.outcome).toBe('replaced');
  });

  it('after the period ends the lock stays but there is no Lock plan, Change plan or new lock', () => {
    seedLocked({ onHand: 35000 });
    vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue('2027-04-05');
    mountCard();
    expect(q('feed-plan-locked')).toBeTruthy();
    expect(q('feed-plan-change')).toBeNull();
    openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM, { change: true });
    expect(q('feed-plan-save')).toBeNull();
    _reset();
    seedRecast({ lines: [JAN] });
    mountCard();
    expect(q('feed-plan-lock')).toBeNull();
    expect(() => createPlanLock({
      operationId: OP, plan: getAll('storedFeedPlans')[0], rows: getAll('storedFeedPlanRows'),
      values: { note: 'n', computedKgDm: 1, openingKgDm: 1, priceKgDm: null },
    })).toThrow(/period has ended/);
  });

  it('a plan with no lines has no Lock plan button (nothing to freeze)', () => {
    seedRecast({ lines: [JAN] });
    remove('storedFeedPlanRows', 'r0', 'stored_feed_plan_rows');
    mountCard();
    expect(q('feed-plan-lock')).toBeNull();
    expect(q('feed-plan-edit')).toBeTruthy();
  });
});

describe('Le1 rule (a): a legacy % line blocks locking until it is converted', () => {
  const FEB_PCT = { startDate: '2027-02-01', endDate: '2027-02-28', plannedPct: 60, plannedKgDmPerDay: null, amountSource: 'herd' };
  const VALUES = { note: 'n', computedKgDm: 40000, openingKgDm: 40000, priceKgDm: 0.1 };
  const planNow = () => getAll('storedFeedPlans')[0];

  it('createPlanLock refuses a plan with a % line (or a blank or non-finite amount) and writes nothing', () => {
    seedRecast({ lines: [JAN, FEB_PCT] });
    const rows = getAll('storedFeedPlanRows');
    let err = null;
    try { createPlanLock({ operationId: OP, plan: planNow(), rows, values: VALUES }); } catch (e) { err = e; }
    expect(err?.code).toBe('percent_lines');
    expect(err.message).toBe(en.feed.lockError.percent_lines);
    expect(err.message).toMatch(/convert them to amounts first/i);
    expect(locks().length).toBe(0);
    for (const bad of [null, undefined, '', Number.NaN, Infinity]) {
      expect(() => createPlanLock({
        operationId: OP, plan: planNow(), rows: [{ ...JAN, id: 'x', plannedKgDmPerDay: bad }], values: VALUES,
      }), String(bad)).toThrow(/percentages/);
    }
    expect(locks().length).toBe(0);
  });

  it('a refused re-lock leaves the current lock current (nothing superseded, nothing added)', () => {
    seedLocked({ onHand: 35000 });
    const first = current();
    expect(() => createPlanLock({
      operationId: OP, plan: planNow(), rows: [JAN, FEB_PCT].map((l, i) => ({ id: `n${i}`, ...l })), values: VALUES,
    })).toThrow(/percentages/);
    expect(locks().length).toBe(1);
    expect(getById('storedFeedPlanLocks', first.id).supersededAt).toBeNull();
    expect(current().id).toBe(first.id);
  });

  it('amount-only plans still lock (the guard is not over-eager)', () => {
    seedRecast({ lines: [JAN] });
    const lock = createPlanLock({ operationId: OP, plan: planNow(), rows: getAll('storedFeedPlanRows'), values: VALUES });
    expect(lock.planSnapshot.rows[0].planned_kg_dm_per_day).toBe(125);
    expect(locks().length).toBe(1);
  });

  it('the Lock plan sheet shows the message and disables Lock while a % line exists', () => {
    seedRecast({ lines: [JAN, FEB_PCT] });
    mountCard();
    q('feed-plan-lock').click();
    expect(q('feed-lock-percent-lines').textContent).toBe(en.feed.lockError.percent_lines);
    expect(q('feed-lock-save').hasAttribute('disabled')).toBe(true);
    setValue(q('feed-lock-note'), 'Winter plan');
    q('feed-lock-save').click();
    expect(locks().length).toBe(0);
  });

  it('converting the % line to an amount unblocks the Lock plan sheet', () => {
    seedRecast({ lines: [JAN, FEB_PCT] });
    update('storedFeedPlanRows', 'r1', { plannedPct: null, plannedKgDmPerDay: 90 }, PlanRow.validate, PlanRow.toSupabaseShape, 'stored_feed_plan_rows');
    mountCard();
    q('feed-plan-lock').click();
    expect(q('feed-lock-percent-lines')).toBeNull();
    expect(q('feed-lock-save').hasAttribute('disabled')).toBe(false);
    setValue(q('feed-lock-note'), 'Winter plan');
    q('feed-lock-save').click();
    expect(locks().length).toBe(1);
    expect(current().planSnapshot.rows.map(r => r.planned_kg_dm_per_day)).toEqual([125, 90]);
  });
});

describe('Os1: budgeted vs actual on the card and in Reports', () => {
  it('the card shows budgeted, actual and the variance split under the scorecard', () => {
    seedLocked({ onHand: 40000 });
    mountCard();
    expect(q('feed-variance')).toBeTruthy();
    expect(q('feed-variance-budgeted').textContent).toMatch(/40,000/);
    expect(q('feed-variance-actual').textContent).toMatch(/40,000/);
    expect(q('feed-variance-variance').textContent).toMatch(/Variance: 0/);
    expect(q('feed-variance-feeding').textContent).toMatch(/0/);
    expect(q('feed-variance-shrink')).toBeTruthy();
    // Under the scorecard when there is one.
    const card = q('feed-stored-plan-card');
    const order = [...card.querySelectorAll('[data-testid]')].map(n => n.dataset.testid);
    expect(order.indexOf('feed-variance')).toBeGreaterThan(order.indexOf('feed-plan-month'));
  });

  it('days later: planned minus fed is the feeding variance; a count adjustment is shrink', () => {
    seedLocked({ onHand: 40000 });
    const data = computeFarmPlanSummary(FARM, '2027-01-15');
    expect(data.variance).toMatchObject({ status: 'ok', plannedKg: 625, budgetedKg: 39375, actualKg: 40000, varianceKg: 625, feedingKg: 625, shrinkKg: 0, otherKg: 0 });
    // Count adjustment of −3 bales on the 13th (−1,200 kg DM) is shrink.
    mergeRemote('batches', [{ ...getAll('batches')[0], remaining: 97 }]);
    mergeRemote('batchAdjustments', [{ id: 'adj2', batchId: 'b1', operationId: OP, previousQty: 100, newQty: 97, delta: -3, reason: 'reconcile', adjustmentDate: '2027-01-13' }]);
    const after = computeFarmPlanSummary(FARM, '2027-01-15').variance;
    expect(after).toMatchObject({ actualKg: 38800, shrinkKg: -1200, feedingKg: 625, varianceKg: -575 });
    expect(after.otherKg).toBeCloseTo(0, 9);
  });

  it('Reports "Stored feed" shows the same block, the locked line and the budget $', () => {
    seedLocked({ onHand: 40000 });
    mergeRemote('batches', [{ ...getAll('batches')[0], remaining: 97 }]);
    mergeRemote('batchAdjustments', [{ id: 'adj2', batchId: 'b1', operationId: OP, previousQty: 100, newQty: 97, delta: -3, reason: 'reconcile', adjustmentDate: '2027-01-13' }]);
    const tab = renderStoredFeedReportTab('2027-01-15');
    expect(tab.querySelector('[data-testid="reports-stored-feed-variance"]')).toBeTruthy();
    const total = tab.querySelector('[data-testid="reports-stored-feed-variance-variance"]').textContent;
    expect(total).toMatch(/Variance: \u2212575 kg/);
    expect(total).toMatch(/\u2248 \u2212\$58/); // −575 kg × $0.10 (the lock's price)
    expect(tab.querySelector('[data-testid="reports-stored-feed-variance-shrink"]').textContent).toMatch(/\u22121,200/);
    expect(tab.querySelector('[data-testid="reports-stored-feed-locked"]').textContent).toBe('Locked 2027-01-10 · Winter plan');
  });

  it('hidden when FED-8 is hidden', () => {
    seedLocked({ onHand: 40000 });
    mergeRemote('batchAdjustments', [{ id: 'adj1', batchId: 'b1', operationId: OP, previousQty: 0, newQty: 0, delta: 0, reason: 'reconcile', adjustmentDate: '2026-10-01' }]);
    mountCard();
    expect(q('feed-variance-hidden').textContent).toBe('Count your hay to see the variance.');
    expect(q('feed-variance-variance')).toBeNull();
  });

  it('an unlocked plan shows no variance and keeps working as before', () => {
    seedRecast({ lines: [JAN] });
    mountCard();
    expect(q('feed-variance')).toBeNull();
    expect(q('feed-forecast')).toBeTruthy();
    expect(computeFarmPlanSummary(FARM, TODAY).variance).toBeNull();
  });
});

const stock = (id, extra = {}) => ({
  id, name: id, quantity: 100, remaining: 100, unit: 'bale', weightPerUnitKg: 500, dmPct: 80, costPerUnit: 40, archived: false, ...extra,
});
const adj = (batchId, date) => ({ id: `a-${batchId}-${date}`, batchId, delta: 0, adjustmentDate: date });
const feedRow = (batchId, date, qty, extra = {}) => ({
  id: `f-${batchId}-${date}`, kind: 'inventory_feeding', date, quantity: qty, batchId, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80, ...extra,
});

describe('Bf1: an excluded batch leaves the budget', () => {
  const side = stock('side', { includeInBudget: false });

  it('the flag reads from includeInBudget only at 55, and the lock records the excluded ids', () => {
    expect(isBatchBudgeted(side)).toBe(false);
    expect(isBatchBudgeted(stock('a'))).toBe(true);
    expect(isBatchBudgeted(side, 52)).toBe(true);
    expect(excludedBatchIds([side, stock('a'), stock('z', { includeInBudget: false })])).toEqual(['side', 'z']);
    expect(excludedBatchIds([side], 52)).toEqual([]);
  });

  it('FED-8: on-hand, gating (unknown, mismatch, count date) and the main batch leave it out', () => {
    expect(computeOnHandDm({ batches: [stock('a'), side] }).dmKg).toBe(40000);
    // An unknown DM% on the excluded batch no longer hides the forecast.
    const unk = stock('unk', { dmPct: null, includeInBudget: false });
    const ok = lockStartingOnHand({ batches: [stock('a'), unk], adjustments: [adj('a', '2027-01-05')], balances: [], today: '2027-01-10' });
    expect(ok).toMatchObject({ hidden: false, computedKgDm: 40000 });
    // A location mismatch on it is ignored too.
    const mis = lockStartingOnHand({ batches: [stock('a'), side], adjustments: [adj('a', '2027-01-05')], balances: [{ batchId: 'side', locationId: 'l', quantity: 3 }], today: '2027-01-10' });
    expect(mis.hidden).toBe(false);
    // Its count date does not make a stale stack look fresh.
    const stale = lockStartingOnHand({ batches: [stock('a'), side], adjustments: [adj('a', '2026-10-01'), adj('side', '2027-01-09')], balances: [], today: '2027-01-10' });
    expect(stale).toMatchObject({ hidden: true, blockers: ['stale'] });
    // Only an excluded batch: nothing on hand.
    expect(lockStartingOnHand({ batches: [side], adjustments: [], balances: [], today: '2027-01-10' })).toMatchObject({ hidden: true, blockers: ['no_batches'] });
    // The #506 main batch (units line) skips it even when it is the biggest.
    const big = stock('big', { remaining: 500, includeInBudget: false });
    expect(mainIncludedBatch({ batches: [big, stock('a')], feedTypes: [] }).batchId).toBe('a');
    const forecast = computeStoredForageForecast({
      plan: { periodStart: '2026-10-01', periodEnd: '2027-03-31' }, rows: [], today: '2027-01-10', batches: [stock('a'), big], feedTypes: [],
      adjustments: [adj('a', '2027-01-05')], balances: [], needForDate: { today: '2027-01-10', demandOpts: { groupWindows: [], memberships: [], animals: [], animalClasses: [], animalWeightRecords: [], events: [], groups: [] } },
    });
    expect(forecast.onHandDmKg).toBe(40000);
    expect(forecast.mainBatch.batchId).toBe('a');
  });

  it('FED-9: the on-hand price ignores it', () => {
    expect(onHandDmPrice({ batches: [stock('a'), { ...side, costPerUnit: 80 }] }).perKgDm).toBeCloseTo(0.1, 9);
  });

  it('FED-10 and FED-12: its deliveries and its returns are not fed, the others are', () => {
    const entries = [
      feedRow('a', '2027-01-02', 1),
      feedRow('side', '2027-01-02', 2),
      { id: 'ret', kind: 'pool_removal', date: '2027-01-03', quantity: 1, returnBatchId: 'side', destinationType: 'batch', unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 },
      { id: 'ret-a', kind: 'pool_removal', date: '2027-01-03', quantity: 1, returnBatchId: 'a', destinationType: 'batch', unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 },
    ];
    const fed = storedFedByDate({ entries, batches: [stock('a'), side], from: '2027-01-01', to: '2027-01-31', today: '2027-01-31' });
    expect(fed.get('2027-01-02').dmKg).toBe(400);
    expect(fed.get('2027-01-03').dmKg).toBe(-400);
  });

  it('starting on-hand and receipts leave it out (a lock never counts a not-budgeted purchase)', () => {
    const lock = { lockDate: '2027-01-10', lockedAt: '2027-01-10T12:00:00.000Z' };
    const late = stock('late', { purchaseDate: '2027-01-12', createdAt: '2027-01-12T00:00:00.000Z' });
    const lateOut = { ...late, id: 'lateOut', includeInBudget: false };
    const map = receiptsByDate({ lock, batches: [late, lateOut], feedTypes: [], through: '2027-01-15' });
    expect(map.get('2027-01-12').dmKg).toBe(40000);
  });

  it('changing the flag never rewrites a lock: the snapshot keeps the ids excluded at lock', () => {
    seedRecast({ lines: [JAN] });
    mergeRemote('batches', [...getAll('batches'), { ...stock('side'), operationId: OP, feedTypeId: getAll('feedTypes')[0].id, includeInBudget: false }]);
    lockViaUi({ onHand: 35000 });
    const snapshot = structuredClone(current().planSnapshot);
    expect(snapshot.excluded_batch_ids).toEqual(['side']);
    expect(computeFarmPlanSummary(FARM, TODAY).lock.planSnapshot.excluded_batch_ids).toEqual(['side']);
    update('batches', 'side', { includeInBudget: true }, Batch.validate, Batch.toSupabaseShape, 'batches');
    update('batches', 'b1', { includeInBudget: false }, Batch.validate, Batch.toSupabaseShape, 'batches');
    expect(current().planSnapshot).toEqual(snapshot);
  });
});

describe('Bf1: eaten (Al1) drops a pool only when every delivery into it was excluded', () => {
  const entry = (id, batchId, extra = {}) => ({ id, eventId: 'ev', locationId: 'loc', kind: 'inventory_feeding', batchId, feedTypeId: 'ft', date: '2027-01-02', quantity: 1, ...extra });
  const batches = [stock('in'), stock('out', { includeInBudget: false }), stock('out2', { includeInBudget: false })];

  it('classifies pools: excluded only when all batch deliveries are excluded; mixed counts; a carry-only pool counts', () => {
    const states = entries => [...classifyEventPools({ eventId: 'ev', entries, batches }).values()];
    expect(states([entry('1', 'out'), entry('2', 'out2')])).toEqual(['excluded']);
    expect(states([entry('1', 'out'), entry('2', 'in')])).toEqual(['mixed']);
    expect(states([entry('1', 'in')])).toEqual(['included']);
    expect(states([{ ...entry('1', null), kind: 'pool_carry' }])).toEqual(['included']);
    expect(states([entry('1', 'out'), entry('r', 'out', { entryType: 'removal' })])).toEqual(['excluded']);
    // Another location or feed type is its own pool.
    expect([...classifyEventPools({ eventId: 'ev', entries: [entry('1', 'out'), entry('2', 'in', { locationId: 'other' })], batches }).values()].sort()).toEqual(['excluded', 'included']);
  });

  function eatenFor(deliveries) {
    seedRecast({ lines: [JAN] });
    const loc = getAll('locations')[0].id;
    const ft = getAll('feedTypes')[0].id;
    mergeRemote('batches', [...getAll('batches'), ...batches.map(b => ({ ...b, operationId: OP, feedTypeId: ft }))]);
    const next = '2027-01-06';
    mergeRemote('events', [...getAll('events'), { id: 'ev-hay', operationId: OP, farmId: FARM, dateIn: '2027-01-05', dateOut: next }]);
    mergeRemote('eventPaddockWindows', [...getAll('eventPaddockWindows'), { id: 'pw-hay', operationId: OP, eventId: 'ev-hay', locationId: loc, dateOpened: '2027-01-05', dateClosed: next, areaPct: 100 }]);
    mergeRemote('eventFeedEntries', deliveries.map((batchId, i) => ({
      id: `fe-${i}`, operationId: OP, eventId: 'ev-hay', locationId: loc, date: '2027-01-05', quantity: 1, kind: 'inventory_feeding', batchId,
      feedTypeId: ft, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80,
    })));
    mergeRemote('eventFeedChecks', [{ id: 'fc-hay', operationId: OP, eventId: 'ev-hay', date: next, time: '00:00', isCloseReading: true }]);
    mergeRemote('eventFeedCheckItems', [{ id: 'fci-hay', feedCheckId: 'fc-hay', locationId: loc, batchId: null, remainingQuantity: 0, feedTypeId: ft, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 }]);
    return farmStoredDmiByDate({
      farmId: FARM, from: '2026-10-01', to: '2027-03-31', today: '2027-01-20',
      events: getAll('events'), groupWindows: getAll('eventGroupWindows'), memberships: getAll('animalGroupMemberships'),
      animals: getAll('animals'), animalClasses: getAll('animalClasses'), animalWeightRecords: getAll('animalWeightRecords'),
      paddockWindows: getAll('eventPaddockWindows'), locations: getAll('locations'), groups: getAll('groups'),
      feedEntries: getAll('eventFeedEntries'), feedChecks: getAll('eventFeedChecks'), feedCheckItems: getAll('eventFeedCheckItems'),
      batches: getAll('batches'), feedTypes: getAll('feedTypes'),
    });
  }

  it('a pool fed only from excluded batches drops out of eaten', () => {
    expect(eatenFor(['out', 'out2']).has('2027-01-05')).toBe(false);
  });

  it('a mixed pool counts in full and is flagged', () => {
    const day = eatenFor(['out', 'in']).get('2027-01-05');
    expect(day.eatenKg).toBeCloseTo(800, 6);
    expect(day.mixed).toBe(true);
  });

  it('an all-included pool counts and carries no flag', () => {
    const day = eatenFor(['in']).get('2027-01-05');
    expect(day.eatenKg).toBeCloseTo(400, 6);
    expect(day).not.toHaveProperty('mixed');
  });

  it('the card says "Eaten includes some not-budgeted feed" for a mixed pool; herd need is unchanged', () => {
    eatenFor(['out', 'in']);
    const data = computeFarmPlanSummary(FARM, '2027-01-20');
    expect(data.eatenMixed).toBe(true);
    mountCard();
    expect(q('feed-plan-eaten-mixed').textContent).toBe('Eaten includes some not-budgeted feed.');
    expect(eatenFor(['out', 'in']).get('2027-01-05').needKg).toBe(125); // need is the herd's, not the feed's
    expect(computeFarmPlanSummary(FARM, '2027-01-20').summary.seasonToDate.plannedKg).toBeGreaterThan(0);
  });
});

describe('Bf1: the batch form and the Feed list', () => {
  function feedScreen() {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
    seedRecast({ lines: [JAN] });
    mergeRemote('batchLocationBalances', [{ id: 'bal1', batchId: 'b1', operationId: OP, locationId: getAll('locations')[0].id, quantity: 100 }]);
    const feed = document.createElement('div');
    document.body.appendChild(feed);
    renderFeedScreen(feed);
    return feed;
  }

  it('the batch form has the box (checked by default); unticking saves includeInBudget=false and tags the list', () => {
    const feed = feedScreen();
    feed.querySelector('[data-testid="feed-batch-edit-b1"]').click();
    const box = q('batch-sheet-include-in-budget');
    expect(box.checked).toBe(true);
    expect(q('batch-sheet-include-in-budget-hint').textContent).toMatch(/leave this batch out/i);
    box.checked = false;
    q('batch-sheet-save').click();
    expect(getById('batches', 'b1').includeInBudget).toBe(false);
    document.body.replaceChildren();
    const again = document.createElement('div');
    document.body.appendChild(again);
    renderFeedScreen(again);
    expect(again.querySelector('[data-testid="feed-batch-not-budgeted-b1"]').textContent).toMatch(/not budgeted/);
  });

  it('ticking it back removes the tag; a new batch is included by default', () => {
    const feed = feedScreen();
    mergeRemote('batches', [{ ...getAll('batches')[0], includeInBudget: false }]);
    document.body.replaceChildren();
    const again = document.createElement('div');
    document.body.appendChild(again);
    renderFeedScreen(again);
    expect(again.querySelector('[data-testid="feed-batch-not-budgeted-b1"]')).toBeTruthy();
    again.querySelector('[data-testid="feed-batch-edit-b1"]').click();
    expect(q('batch-sheet-include-in-budget').checked).toBe(false);
    q('batch-sheet-include-in-budget').checked = true;
    q('batch-sheet-save').click();
    expect(getById('batches', 'b1').includeInBudget).toBe(true);
    expect(feed).toBeTruthy();
    expect(Batch.create({ operationId: OP, name: 'New', quantity: 1 }).includeInBudget).toBe(true);
  });
});

describe('CP-55 export → CP-56 restore round trip at 55', () => {
  const PLAN_ID = '00000000-0000-4000-8000-00000377a001';
  const L1 = '00000000-0000-4000-8000-00000377a101';
  const L2 = '00000000-0000-4000-8000-00000377a102';
  const snapshot = { period_start: '2026-10-01', period_end: '2027-03-31', notes: null, excluded_batch_ids: ['x'], rows: [{ id: 'r0', start_date: '2027-01-01', end_date: '2027-01-31', planned_kg_dm_per_day: 125, amount_source: 'herd' }] };
  const lockWire = (id, extra = {}) => Lock.toSupabaseShape(Lock.create({
    id, operationId: OP, planId: PLAN_ID, lockedAt: '2027-01-10T12:00:00.000Z', lockDate: '2027-01-10', note: 'n',
    computedOnHandKgDm: null, openingOnHandKgDm: 35000, budgetPricePerKgDm: 0.1, planSnapshot: snapshot,
    createdAt: '2027-01-10T12:00:00.000Z', updatedAt: '2027-01-10T12:00:00.000Z', ...extra,
  }));

  it('exports the lock table and the batch flag, and restores both (superseded locks too) after the plan', async () => {
    setSyncAdapter(new CustomSync());
    const plan = Plan.toSupabaseShape(Plan.create({ id: PLAN_ID, operationId: OP, farmId: FARM, periodStart: '2026-10-01', periodEnd: '2027-03-31' }));
    const l1 = lockWire(L1, { supersededAt: '2027-01-20T00:00:00.000Z' });
    const l2 = lockWire(L2, { note: 'second', openingOnHandKgDm: 30000 });
    const batch = Batch.toSupabaseShape(Batch.create({ id: '00000000-0000-4000-8000-00000377b001', operationId: OP, name: 'Side', quantity: 5, includeInBudget: false }));
    db.rows.operations = [{ id: OP, name: 'Farm', schema_version: 55 }];
    db.rows.stored_feed_plans = [plan];
    db.rows.stored_feed_plan_locks = [l1, l2, { ...l2, id: 'other-op', operation_id: 'someone-else' }];
    db.rows.batches = [batch];
    const backup = JSON.parse((await exportOperationBackup(OP)).json);
    expect(backup.schema_version).toBe(55);
    expect(backup.tables.stored_feed_plan_locks).toEqual([l1, l2]);
    expect(backup.tables.stored_feed_plan_locks[0].plan_snapshot).toEqual(snapshot);
    expect(backup.tables.batches[0].include_in_budget).toBe(false);
    expect(validateBackup(backup).valid).toBe(true);
    db.rows.stored_feed_plan_locks = [{ ...l1, id: 'stale' }];
    db.rows.batches = [];
    db.calls = [];
    const result = await importOperationBackup(backup, OP, null, { skipAutoBackup: true });
    expect(result, result.error).toMatchObject({ success: true });
    expect(db.rows.stored_feed_plan_locks.filter(r => r.operation_id === OP).map(r => r.id).sort()).toEqual([L1, L2]);
    expect(db.rows.batches[0]).toMatchObject({ name: 'Side', include_in_budget: false });
    const inserts = db.calls.filter(c => c.operation === 'insert').map(c => c.table);
    expect(inserts.indexOf('stored_feed_plan_locks')).toBeGreaterThan(inserts.indexOf('stored_feed_plans'));
    const deletes = db.calls.filter(c => c.operation === 'delete').map(c => c.table);
    expect(deletes.indexOf('stored_feed_plan_locks')).toBeLessThan(deletes.indexOf('stored_feed_plans'));
    // The zero-row column proof covers the new table and the batch flag.
    const proven = Object.fromEntries(db.proofs.map(p => [p.table, p.columns]));
    expect(proven.stored_feed_plan_locks).toMatch(/plan_snapshot/);
    expect(proven.batches).toMatch(/include_in_budget/);
  });

  it('a 52 backup restores through 52 → 55: no locks, every batch included', () => {
    const backup = {
      format: 'gtho-v2-backup', format_version: 1, schema_version: 52, operation_id: OP,
      tables: { operations: [{ id: OP, schema_version: 52 }], batches: [{ id: 'b1', name: 'Old' }], stored_feed_plan_rows: [{ id: 'r' }] },
    };
    expect(validateBackup(backup).valid).toBe(true);
    expect(migrateBackupForward(backup)).toMatchObject({ migrated: true, from: 52, to: 55 });
    expect(backup.tables.stored_feed_plan_locks).toEqual([]);
    expect(backup.tables.batches[0].include_in_budget).toBe(true);
    expect(backup.tables.stored_feed_plan_rows[0].amount_source).toBe('herd');
    expect(backup.tables.operations[0].schema_version).toBe(55);
  });
});
