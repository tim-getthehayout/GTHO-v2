/**
 * #377 slice 3 (Le1 + Os1 + Bf1) at a MOCKED ceiling 52 (055 held): the pre-release state, and any
 * client still below 55. Nothing about locks or the batch flag shows, syncs, exports or counts.
 * Released at the real ceiling 55 (after the verified 055 apply) in plan-lock-377s3-released.test.js.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../src/data/schema-release.js', async original => {
  const actual = await original();
  const RELEASED_SCHEMA_VERSION = 52;
  return {
    ...actual,
    RELEASED_SCHEMA_VERSION,
    HELD_SCHEMA_VERSIONS: [55],
    isStoredFeedPlanReleased: (ceiling = RELEASED_SCHEMA_VERSION) => actual.isStoredFeedPlanReleased(ceiling),
    isAmountSourceReleased: (ceiling = RELEASED_SCHEMA_VERSION) => actual.isAmountSourceReleased(ceiling),
    isPlanLockReleased: (ceiling = RELEASED_SCHEMA_VERSION) => actual.isPlanLockReleased(ceiling),
    isBatchBudgetFlagReleased: (ceiling = RELEASED_SCHEMA_VERSION) => actual.isBatchBudgetFlagReleased(ceiling),
    isTableReleased: (table, ceiling = RELEASED_SCHEMA_VERSION) => actual.isTableReleased(table, ceiling),
  };
});
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { _reset, getAll, mergeRemote, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as dates from '../../src/utils/date-utils.js';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES, isTableReleased,
  isPlanLockReleased, isBatchBudgetFlagReleased, STORED_FEED_LOCK_SCHEMA_VERSION,
} from '../../src/data/schema-release.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';
import { FK_ORDER, validateBackup, migrateBackupForward } from '../../src/data/backup-import.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { localSupabaseRow } from '../../src/data/push-all.js';
import * as Lock from '../../src/entities/stored-feed-plan-lock.js';
import * as Batch from '../../src/entities/batch.js';
import { isBatchBudgeted, excludedBatchIds } from '../../src/calcs/budget-batch-flag.js';
import { computeOnHandDm, liveBatches } from '../../src/calcs/stored-forage-forecast.js';
import { onHandDmPrice, storedFedByDate } from '../../src/calcs/stored-forage-cost.js';
import { classifyEventPools } from '../../src/calcs/budget-pool-flag.js';
import { renderStoredFeedPlanCard, openStoredFeedPlanSheet, computeFarmPlanSummary } from '../../src/features/feed/stored-feed-plan-card.js';
import { renderFeedScreen } from '../../src/features/feed/index.js';
import { renderStoredFeedReportTab } from '../../src/features/reports/stored-feed-report.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';
import { OP, FARM, PLAN, TODAY, seedRecast } from './helpers/plan-recast-seed-516.js';

const root = resolve(import.meta.dirname, '../..');
const q = id => document.querySelector(`[data-testid="${id}"]`);
const LOCK = '00000000-0000-4000-8000-0000000377b1';
const lockRow = (extra = {}) => Lock.create({
  id: LOCK, operationId: OP, planId: PLAN, lockedAt: '2027-01-09T12:00:00.000Z', lockDate: '2027-01-09', note: 'Held lock',
  computedOnHandKgDm: 40000, openingOnHandKgDm: 40000, budgetPricePerKgDm: 0.1,
  planSnapshot: { period_start: '2026-10-01', period_end: '2027-03-31', notes: null, excluded_batch_ids: [], rows: [{ id: 'r0', start_date: '2027-01-01', end_date: '2027-01-31', planned_kg_dm_per_day: 1, amount_source: 'herd' }] },
  ...extra,
});
const JAN = { startDate: '2027-01-01', endDate: '2027-01-31', plannedKgDmPerDay: 125, amountSource: 'herd' };

beforeEach(() => {
    localStorage.setItem('gtho_feed_view', 'batch'); // these suites drive the By batch cards (the device default is now By location)
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('slice 3 is written and held (ceiling stays 52)', () => {
  it('keeps the ceiling at 52, holds 55 and stages the lock table and the batch column', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(52);
    expect(HELD_SCHEMA_VERSIONS).toEqual([55]);
    expect(STORED_FEED_LOCK_SCHEMA_VERSION).toBe(55);
    expect(STAGED_COLUMNS[55]).toEqual({
      stored_feed_plan_rows: ['amount_source'],
      stored_feed_plan_locks: ['operation_id', 'plan_id', 'locked_at', 'note', 'opening_on_hand_kg_dm', 'plan_snapshot', 'superseded_at'],
      batches: ['include_in_budget'],
    });
    expect(STAGED_TABLES[55]).toEqual(['stored_feed_plan_locks']);
    expect(isPlanLockReleased()).toBe(false);
    expect(isPlanLockReleased(55)).toBe(true);
    expect(isBatchBudgetFlagReleased()).toBe(false);
    expect(isBatchBudgetFlagReleased(55)).toBe(true);
    expect(isTableReleased('stored_feed_plan_locks', RELEASED_SCHEMA_VERSION)).toBe(false);
    expect(isTableReleased('stored_feed_plan_locks', 55)).toBe(true);
  });

  it('055 stays ONE file (no 053/054; 056 is the separate #536 file), file only and marked not applied, and holds the whole slice 3 DDL', () => {
    const files = readdirSync(resolve(root, 'supabase/migrations')).filter(f => /^05[3-5]_/.test(f));
    expect(files).toEqual(['055_stored_feed_plan_amount_source.sql']);
    const sql = readFileSync(resolve(root, 'supabase/migrations/055_stored_feed_plan_amount_source.sql'), 'utf8');
    expect(sql).toMatch(/^-- WRITTEN ONLY \/ NOT APPLIED/);
    expect(sql).toMatch(/ADD COLUMN amount_source text NOT NULL DEFAULT 'herd'/); // #516 half untouched
    expect(sql).toMatch(/CREATE TABLE public\.stored_feed_plan_locks/);
    expect(sql).toMatch(/plan_id\s+uuid NOT NULL REFERENCES public\.stored_feed_plans\(id\) ON DELETE CASCADE/);
    expect(sql).toMatch(/note\s+text NOT NULL CONSTRAINT stored_feed_plan_locks_note_ck CHECK \(btrim\(note\) <> ''\)/);
    expect(sql).toMatch(/opening_on_hand_kg_dm\s+numeric NOT NULL/);
    expect(sql).toMatch(/computed_on_hand_kg_dm\s+numeric CONSTRAINT/); // nullable
    expect(sql).toMatch(/plan_snapshot\s+jsonb NOT NULL/);
    expect(sql).toMatch(/budget_price_per_kg_dm\s+numeric CONSTRAINT/);
    expect(sql).toMatch(/superseded_at\s+timestamptz,/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX stored_feed_plan_locks_current_uq ON public\.stored_feed_plan_locks \(plan_id\) WHERE superseded_at IS NULL/);
    expect(sql).toMatch(/ALTER TABLE public\.stored_feed_plan_locks ENABLE ROW LEVEL SECURITY/);
    for (const cmd of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) expect(sql).toMatch(new RegExp(`FOR ${cmd} TO authenticated`));
    expect(sql).toMatch(/p\.id = plan_id AND p\.operation_id = stored_feed_plan_locks\.operation_id/); // parent-operation guard (RLS)
    expect(sql).toMatch(/CREATE FUNCTION public\.stored_feed_plan_locks_guard\(\)/); // parent-operation guard (trigger)
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE ON public\.stored_feed_plan_locks/);
    expect(sql).toMatch(/ADD COLUMN include_in_budget boolean NOT NULL DEFAULT true/);
    expect(sql.trimEnd()).toMatch(/UPDATE public\.operations SET schema_version = 55 WHERE schema_version < 55;\s+COMMIT;$/);
    expect(sql).not.toMatch(/slice 3 appends/);
  });
});

describe('held: the lock entity and the batch flag never reach the wire', () => {
  it('the lock entity refuses to serialize before 055 is released, and round-trips its fields from a row', () => {
    expect(() => Lock.toSupabaseShape(lockRow())).toThrow(/verified database migration 55/);
    const back = Lock.fromSupabaseShape({
      id: 'x', operation_id: OP, plan_id: PLAN, locked_at: 't', lock_date: '2027-01-09', note: 'n', computed_on_hand_kg_dm: null,
      opening_on_hand_kg_dm: '35000', budget_price_per_kg_dm: '0.1', plan_snapshot: '{"rows":[]}', superseded_at: null, created_at: 'c', updated_at: 'u',
    });
    expect(back).toMatchObject({ computedOnHandKgDm: null, openingOnHandKgDm: 35000, budgetPricePerKgDm: 0.1, planSnapshot: { rows: [] }, supersededAt: null });
  });

  it('a batch is sent without include_in_budget, and any row reads as included', () => {
    const b = Batch.create({ operationId: OP, name: 'Hay', quantity: 1, includeInBudget: false });
    expect(b.includeInBudget).toBe(false);
    expect(Batch.toSupabaseShape(b)).not.toHaveProperty('include_in_budget');
    expect(Batch.fromSupabaseShape({ id: 'b', operation_id: OP, name: 'x', quantity: 1, remaining: 1 }).includeInBudget).toBe(true);
    expect(Batch.fromSupabaseShape({ id: 'b', operation_id: OP, name: 'x', quantity: 1, remaining: 1, include_in_budget: false }).includeInBudget).toBe(false);
    expect(Batch.create({ operationId: OP, name: 'Hay', quantity: 1 }).includeInBudget).toBe(true);
  });

  it('the table is neither exported, pushed nor pulled; it is in the backup lists for when it is released', async () => {
    expect(Object.keys(BACKUP_TABLES)).toContain('stored_feed_plan_locks');
    expect(FK_ORDER.indexOf('stored_feed_plan_locks')).toBeGreaterThan(FK_ORDER.indexOf('stored_feed_plans'));
    seedRecast({ lines: [JAN] });
    mergeRemote('storedFeedPlanLocks', [lockRow()]);
    expect(localSupabaseRow('stored_feed_plan_locks', LOCK)).toBeNull();
    const { pullAllRemote } = await import('../../src/data/pull-remote.js');
    const pulled = [];
    setSyncAdapter({ isOnline: async () => true, pullAll: async table => { pulled.push(table); return []; }, flush: async () => {}, push: () => {}, getQueuedItems: () => [], getDeadLetters: () => [] });
    await pullAllRemote();
    expect(pulled).toContain('stored_feed_plans');
    expect(pulled).not.toContain('stored_feed_plan_locks');
  });
});

describe('held: backups refuse the staged columns and the migrator fills the new ones', () => {
  const backup = tables => ({ format: 'gtho-v2-backup', format_version: 1, schema_version: 52, operation_id: OP, tables: { operations: [{ id: OP, schema_version: 52 }], ...tables } });

  it('refuses a backup carrying lock rows or batches.include_in_budget; accepts one without', () => {
    expect(validateBackup(backup({ batches: [{ id: 'b1', name: 'x' }], stored_feed_plan_locks: [] })).valid).toBe(true);
    const withLock = validateBackup(backup({ stored_feed_plan_locks: [{ id: 'l', operation_id: OP, plan_id: PLAN, note: 'n' }] }));
    expect(withLock.valid).toBe(false);
    expect(withLock.error).toMatch(/unreleased schema 55/);
    const withFlag = validateBackup(backup({ batches: [{ id: 'b1', include_in_budget: true }] }));
    expect(withFlag.valid).toBe(false);
    expect(withFlag.error).toMatch(/unreleased schema 55/);
  });

  it('the 54 → 55 step adds an empty lock table and defaults include_in_budget to true, absent-only', () => {
    const b = { schema_version: 54, tables: {
      operations: [{ id: OP, schema_version: 54 }],
      batches: [{ id: 'a' }, { id: 'b', include_in_budget: false }],
      stored_feed_plan_rows: [{ id: 'r' }],
    } };
    BACKUP_MIGRATIONS[54](b);
    expect(b.schema_version).toBe(55);
    expect(b.tables.stored_feed_plan_locks).toEqual([]);
    expect(b.tables.batches.map(r => r.include_in_budget)).toEqual([true, false]);
    expect(b.tables.stored_feed_plan_rows[0].amount_source).toBe('herd');
  });

  it('a 52 backup restores at 52 untouched (the 54 step does not run)', () => {
    const b = backup({ batches: [{ id: 'a' }] });
    expect(migrateBackupForward(b)).toMatchObject({ migrated: false, to: 52 });
    expect(b.tables.batches[0]).not.toHaveProperty('include_in_budget');
  });
});

describe('held: a batch left out of budgeting is still counted everywhere', () => {
  const stock = (id, extra = {}) => ({
    id, name: id, quantity: 100, remaining: 100, unit: 'bale', weightPerUnitKg: 500, dmPct: 80, costPerUnit: 40, archived: false, ...extra,
  });

  it('every calc keeps the batch while 055 is held', () => {
    const out = stock('side', { includeInBudget: false });
    expect(isBatchBudgeted(out)).toBe(true);
    expect(excludedBatchIds([out])).toEqual([]);
    expect(liveBatches([out]).length).toBe(1);
    expect(computeOnHandDm({ batches: [stock('a'), out] }).dmKg).toBe(80000);
    expect(onHandDmPrice({ batches: [stock('a'), { ...out, costPerUnit: 80 }] }).perKgDm).toBeCloseTo(0.15, 9);
    const entries = [{ id: 'f', kind: 'inventory_feeding', date: '2027-01-02', quantity: 1, batchId: 'side', unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 }];
    expect(storedFedByDate({ entries, batches: [out], from: '2027-01-01', to: '2027-01-31', today: '2027-01-31' }).get('2027-01-02').dmKg).toBe(400);
  });

  it('a pool fed only from a flagged batch is still a normal pool', () => {
    const entries = [{ id: 'f', eventId: 'ev', locationId: 'l', kind: 'inventory_feeding', batchId: 'side', feedTypeId: 'ft', date: '2027-01-02', quantity: 1 }];
    const states = classifyEventPools({ eventId: 'ev', entries, batches: [stock('side', { includeInBudget: false })] });
    expect([...states.values()]).toEqual(['included']);
  });
});

describe('held: the plan card and the Feed list are unchanged', () => {
  beforeEach(() => {
    seedRecast({ lines: [JAN] });
    mergeRemote('storedFeedPlanLocks', [lockRow()]);
    mergeRemote('batches', [{ ...getAll('batches')[0], includeInBudget: false }]);
  });

  it('shows Edit plan only: no Lock plan, Change plan, locked line or variance, even with a lock row present', () => {
    const card = renderStoredFeedPlanCard();
    document.body.appendChild(card);
    expect(q('feed-plan-edit')).toBeTruthy();
    for (const id of ['feed-plan-lock', 'feed-plan-change', 'feed-plan-locked', 'feed-plan-lock-start', 'feed-variance', 'feed-plan-eaten-mixed']) expect(q(id), id).toBeNull();
    const data = computeFarmPlanSummary(FARM, TODAY);
    expect(data.lock).toBeNull();
    expect(data.variance).toBeNull();
    expect(data.locks).toEqual([]);
    expect(data.rows).toEqual(data.liveRows);
  });

  it('the plan editor opens as before, with no lock form', () => {
    openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM);
    expect(q('feed-plan-save')).toBeTruthy();
    expect(q('feed-lock-form')).toBeNull();
  });

  it('the Feed list shows no "not budgeted" tag and the Reports tab no variance', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
    const feed = document.createElement('div');
    document.body.appendChild(feed);
    renderFeedScreen(feed);
    expect(feed.querySelector('[data-testid="feed-batch-b1"]')).toBeTruthy();
    expect(feed.querySelector('[data-testid="feed-batch-not-budgeted-b1"]')).toBeNull();
    const report = renderStoredFeedReportTab(TODAY);
    expect(report.querySelector('[data-testid="reports-stored-feed-variance"]')).toBeNull();
    expect(report.querySelector('[data-testid="reports-stored-feed-locked"]')).toBeNull();
  });

  it('the batch form has no budget checkbox', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
    const feed = document.createElement('div');
    document.body.appendChild(feed);
    renderFeedScreen(feed);
    feed.querySelector('[data-testid="feed-batch-edit-b1"]').click();
    expect(q('batch-sheet-save')).toBeTruthy();
    expect(q('batch-sheet-include-in-budget')).toBeNull();
  });
});
