/**
 * #516 Rc1 at a MOCKED ceiling 52 (055 held; the pre-release state, and any client
 * still below 55): the column is never sent or exported and the app
 * degrades safely (every line is 'herd', the edited/kept distinction is hidden).
 * Calcs FED-15 (amount fill) and FED-18 (herd need, Recast) are pure and tested
 * here. The released behaviour (real ceiling 55) is in plan-recast-released-516.test.js.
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
import { _reset, getAll, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as dates from '../../src/utils/date-utils.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, isAmountSourceReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { validateBackup, migrateBackupForward } from '../../src/data/backup-import.js';
import * as PlanRow from '../../src/entities/stored-feed-plan-row.js';
import { openStoredFeedPlanSheet } from '../../src/features/feed/stored-feed-plan-card.js';
import { isPlanLineLocked, setPlanLineLockCheck } from '../../src/features/feed/plan-line-lock.js';
import { herdNeedForSpan, lineAmountKgPerDay, recastPlanLines } from '../../src/calcs/stored-forage-fill.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';
import { OP, FARM, PLAN, TODAY, seedRecast } from './helpers/plan-recast-seed-516.js';

const root = resolve(import.meta.dirname, '../..');
const JAN = { startDate: '2027-01-01', endDate: '2027-01-31' };
const FEB = { startDate: '2027-02-01', endDate: '2027-02-28' };
const need = kg => () => kg;

beforeEach(() => {
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('#516 migration 055 is written and held (ceiling stays 52)', () => {
  it('keeps the compiled ceiling at 52 and holds 055 with its staged column', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(52);
    expect(HELD_SCHEMA_VERSIONS).toEqual([55]);
    expect(STAGED_COLUMNS[55].stored_feed_plan_rows).toEqual(['amount_source']); // slice 3 adds the lock table and batches column
    expect(isAmountSourceReleased()).toBe(false);
    expect(isAmountSourceReleased(55)).toBe(true);
  });

  it('055 is a file only: one column, NOT NULL DEFAULT herd, CHECK herd|edited, stamped 55, marked not applied', () => {
    const files = readdirSync(resolve(root, 'supabase/migrations')).filter(f => /^05[3-5]_/.test(f));
    expect(files).toEqual(['055_stored_feed_plan_amount_source.sql']);
    const sql = readFileSync(resolve(root, 'supabase/migrations/055_stored_feed_plan_amount_source.sql'), 'utf8');
    expect(sql).toMatch(/^-- WRITTEN ONLY \/ NOT APPLIED/);
    expect(sql).toMatch(/ADD COLUMN amount_source text NOT NULL DEFAULT 'herd'/);
    expect(sql).toMatch(/CHECK \(amount_source IN \('herd', 'edited'\)\)/);
    expect(sql).toMatch(/UPDATE public\.operations SET schema_version = 55 WHERE schema_version < 55;/);
    expect(sql).not.toMatch(/UPDATE public\.stored_feed_plan_rows/); // no backfill write
  });

  it('every step 52 → 55 has a backup migration; 054 defaults amount_source to herd', () => {
    for (const n of [52, 53, 54]) expect(BACKUP_MIGRATIONS[n]).toBeTypeOf('function');
    const b = BACKUP_MIGRATIONS[54]({
      schema_version: 54,
      tables: { operations: [{ schema_version: 54 }], stored_feed_plan_rows: [{ id: 'x' }, { id: 'y', amount_source: 'edited' }] },
    });
    expect(b.schema_version).toBe(55);
    expect(b.tables.stored_feed_plan_rows.map(r => r.amount_source)).toEqual(['herd', 'edited']);
    expect(b.tables.operations[0].schema_version).toBe(55);
  });

  it('the entity does not send amount_source until release, and reads an absent one as herd', () => {
    const row = PlanRow.create({ operationId: OP, planId: PLAN, ...JAN, plannedKgDmPerDay: 5, amountSource: 'edited' });
    expect(row.amountSource).toBe('edited');
    expect(Object.hasOwn(PlanRow.toSupabaseShape(row), 'amount_source')).toBe(false);
    expect(PlanRow.fromSupabaseShape({ id: 'a', planned_kg_dm_per_day: 5 }).amountSource).toBe('herd');
    expect(PlanRow.create({ operationId: OP, planId: PLAN, ...JAN, plannedPct: 50 }).amountSource).toBe('herd');
  });

  it('a backup carrying amount_source is refused at 52; an older backup imports unchanged', () => {
    const base = { format: 'gtho-v2-backup', format_version: 1, operation_id: OP };
    const carrying = { ...base, schema_version: 52, tables: { operations: [{ id: OP, schema_version: 52 }], stored_feed_plan_rows: [{ id: 'a', amount_source: 'edited' }] } };
    expect(validateBackup(carrying).valid).toBe(false);
    const older = { ...base, schema_version: 52, tables: { operations: [{ id: OP, schema_version: 52 }], stored_feed_plan_rows: [{ id: 'a', planned_pct: 100 }] } };
    expect(validateBackup(older).valid).toBe(true);
    expect(migrateBackupForward(older)).toMatchObject({ migrated: false, to: 52 });
    expect(Object.hasOwn(older.tables.stored_feed_plan_rows[0], 'amount_source')).toBe(false);
  });
});

describe('FED-18 herd need for a span', () => {
  it('is the mean of the daily need over the span (kg DM/day)', () => {
    const needForDate = d => (d <= '2027-01-10' ? 100 : 50);
    // Jan 1–10 at 100, Jan 11–31 at 50 → (1000 + 1050) ÷ 31
    expect(herdNeedForSpan({ ...JAN, needForDate }).needKgPerDay).toBeCloseTo(2050 / 31, 9);
    expect(herdNeedForSpan({ ...JAN, needForDate }).days).toBe(31);
  });
  it('is null (never 0) for an unknown need, a backwards span or a missing function', () => {
    expect(herdNeedForSpan({ ...JAN, needForDate: need(0) })).toBeNull();
    expect(herdNeedForSpan({ startDate: '2027-02-01', endDate: '2027-01-01', needForDate: need(100) })).toBeNull();
    expect(herdNeedForSpan({ ...JAN })).toBeNull();
  });
  it('a legacy % line reads as pct × need; an amount line is flat', () => {
    expect(lineAmountKgPerDay({ ...JAN, plannedPct: 60 }, need(125))).toBeCloseTo(75, 9);
    expect(lineAmountKgPerDay({ ...JAN, plannedKgDmPerDay: 40 }, need(125))).toBe(40);
    expect(lineAmountKgPerDay({ ...JAN }, need(125))).toBeNull();
  });
  it('is registered as FED-18', () => {
    expect(getCalcByName('FED-18')).toBeTruthy();
    expect(getCalcByName('FED-15').formula).toContain('planned_kg_dm_per_day');
  });
});

describe('FED-18 Recast (pure plan)', () => {
  const lines = [
    { ...JAN, plannedKgDmPerDay: 50, amountSource: 'herd' },
    { ...FEB, plannedKgDmPerDay: 60, amountSource: 'edited' },
  ];
  const brief = plan => plan.map(r => [r.outcome, r.newKg, r.newSource]);

  it('by default replaces herd lines and keeps edited lines', () => {
    expect(brief(recastPlanLines({ lines, needForDate: need(125) }))).toEqual([['replaced', 125, 'herd'], ['kept', 60, 'edited']]);
  });
  it('with replaceEdited it replaces edited lines too and resets them to herd', () => {
    expect(brief(recastPlanLines({ lines, needForDate: need(125), replaceEdited: true }))).toEqual([['replaced', 125, 'herd'], ['replaced', 125, 'herd']]);
  });
  it('never touches a locked line, with or without replaceEdited', () => {
    const isLocked = l => l.startDate === '2027-02-01';
    for (const replaceEdited of [false, true]) {
      const plan = recastPlanLines({ lines, needForDate: need(125), replaceEdited, isLocked });
      expect(plan[1]).toMatchObject({ outcome: 'locked', newKg: 60, oldKg: 60 });
    }
  });
  it('keeps a line whose herd need is unknown, with its existing amount', () => {
    const plan = recastPlanLines({ lines, needForDate: need(0), replaceEdited: true });
    expect(plan.map(r => [r.outcome, r.unknown, r.newKg])).toEqual([['kept', true, 50], ['kept', true, 60]]);
  });
  it('treats a legacy % line as herd and converts it to pct × need', () => {
    const [r] = recastPlanLines({ lines: [{ ...JAN, plannedPct: 60 }], needForDate: need(125) });
    expect(r).toMatchObject({ outcome: 'replaced', source: 'herd', oldKg: 75, newKg: 75, newSource: 'herd' });
  });
  it('without the amount_source column every line counts as herd', () => {
    const plan = recastPlanLines({ lines, needForDate: need(125), sourceKnown: false });
    expect(plan.map(r => [r.source, r.outcome])).toEqual([['herd', 'replaced'], ['herd', 'replaced']]);
  });
  it('the lock hook answers false until slice 3 registers a check, and restores', () => {
    expect(isPlanLineLocked(lines[0])).toBe(false);
    const restore = setPlanLineLockCheck(() => true);
    expect(isPlanLineLocked(lines[0])).toBe(true);
    restore();
    expect(isPlanLineLocked(lines[0])).toBe(false);
  });
});

describe('#516 degraded mode: the sheet at ceiling 52 (055 held)', () => {
  const q = id => document.querySelector(`[data-testid="${id}"]`);
  const openSheet = () => openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM);
  const rows = () => [...getAll('storedFeedPlanRows')].sort((a, b) => a.startDate.localeCompare(b.startDate));

  it('hides the source badge and the "Replace my edits too" box; Recast replaces every unlocked line', () => {
    seedRecast({ lines: [{ ...JAN, plannedKgDmPerDay: 50, amountSource: 'herd' }, { ...FEB, plannedKgDmPerDay: 60, amountSource: 'edited' }] });
    openSheet();
    expect(q('feed-plan-line-source-0')).toBeNull();
    q('feed-plan-recast-open').click();
    expect(q('feed-plan-recast-replace-edits')).toBeNull();
    expect(q('feed-plan-recast-row-1').textContent).toBe('2027-02-01 – 2027-02-28: 60 kg DM/day → 125 kg DM/day · replaced');
    q('feed-plan-recast-confirm').click();
    expect(rows().map(r => [r.plannedKgDmPerDay, r.amountSource])).toEqual([[125, 'herd'], [125, 'herd']]);
  });

  it('a typed amount still saves (as herd locally) and nothing is sent for the column', () => {
    seedRecast({ lines: [{ ...JAN, plannedKgDmPerDay: 50, amountSource: 'herd' }] });
    openSheet();
    const input = q('feed-plan-line-amount-0');
    input.value = '80';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    q('feed-plan-save').click();
    expect(rows()[0]).toMatchObject({ plannedKgDmPerDay: 80, amountSource: 'herd' });
    expect(Object.hasOwn(PlanRow.toSupabaseShape(rows()[0]), 'amount_source')).toBe(false);
  });
});
