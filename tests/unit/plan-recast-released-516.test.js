/**
 * #516 Rc1 at a MOCKED ceiling 55 (the state after the verified apply of 055 and
 * the release PR): amount_source is read, written and exported; the Edit plan
 * sheet shows the edited/kept distinction and the "Replace my edits too" box.
 * The real ceiling (52, 055 held) is in plan-recast-516.test.js.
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
    isTableReleased: (table, ceiling = RELEASED_SCHEMA_VERSION) => actual.isTableReleased(table, ceiling),
  };
});
import { _reset, getAll, setSyncAdapter } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as dates from '../../src/utils/date-utils.js';

import * as PlanRow from '../../src/entities/stored-feed-plan-row.js';
import { openStoredFeedPlanSheet, farmCtx } from '../../src/features/feed/stored-feed-plan-card.js';
import { setPlanLineLockCheck } from '../../src/features/feed/plan-line-lock.js';
import { needOnDate, plannedStoredDmKg } from '../../src/calcs/stored-feed-plan.js';
import { demandOptsFromCtx } from '../../src/features/feed/stored-feed-fill-preview.js';
import { previewPlanLine } from '../../src/calcs/stored-forage-fill.js';
import { migrateBackupForward, validateBackup } from '../../src/data/backup-import.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';
import { OP, FARM, PLAN, TODAY, seedRecast } from './helpers/plan-recast-seed-516.js';

const q = id => document.querySelector(`[data-testid="${id}"]`);
const qa = id => [...document.querySelectorAll(`[data-testid="${id}"]`)];
const setValue = (el, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); };
const openSheet = () => openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM);
const rows = () => [...getAll('storedFeedPlanRows')].sort((a, b) => a.startDate.localeCompare(b.startDate));
const JAN = { startDate: '2027-01-01', endDate: '2027-01-31' };
const FEB = { startDate: '2027-02-01', endDate: '2027-02-28' };
const MAR = { startDate: '2027-03-01', endDate: '2027-03-31' };
const amount = (span, kg, amountSource) => ({ ...span, plannedKgDmPerDay: kg, amountSource });

beforeEach(() => {
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('#516 prefill (FED-18 on the FED-16 basis)', () => {
  it('a new line is prefilled with the herd need over its span: past herd actual, today’s herd held flat for the future', () => {
    // Five cows left on 2026-12-15 (past). A Nov 1 – Jan 31 line spans actual days and future days.
    seedRecast({ lines: [amount(MAR, 125, 'herd')], leftOn: '2026-12-15', leaving: 5 });
    openSheet();
    q('feed-plan-add-line').click();
    const from = q('feed-plan-line-from-1');
    from.value = '2026-11-01';
    from.dispatchEvent(new Event('change', { bubbles: true }));
    const to = q('feed-plan-line-to-1');
    to.value = '2027-01-31';
    to.dispatchEvent(new Event('change', { bubbles: true }));
    const demandOpts = demandOptsFromCtx(farmCtx(FARM));
    const needForDate = d => needOnDate(d, { today: TODAY, demandOpts });
    const expected = previewPlanLine({
      line: { startDate: '2026-11-01', endDate: '2027-01-31', kind: 'amount', plannedKgDmPerDay: 0 }, needForDate,
    }).needKgPerDay;
    expect(expected).toBeGreaterThan(62.5);
    expect(expected).toBeLessThan(125);
    expect(Number(q('feed-plan-line-amount-1').value)).toBeCloseTo(expected, 6);
    expect(q('feed-plan-line-source-1').textContent).toBe('from herd');
    expect(q('feed-plan-line-unit-1').textContent).toBe('kg DM/day');
    q('feed-plan-save').click();
    const saved = rows().find(r => r.startDate === '2026-11-01');
    expect(saved.plannedKgDmPerDay).toBeCloseTo(expected, 6);
    expect(saved.plannedPct).toBeNull();
    expect(saved.amountSource).toBe('herd');
  });

  it('Fill from full feed saves herd lines; a typed amount saves as edited; there is no %/Fixed toggle', () => {
    seedRecast({ lines: [amount(JAN, 125, 'herd')] });
    openSheet();
    q('feed-plan-fill-full-feed').click();
    expect(q('feed-plan-line-kind-0')).toBeNull();
    expect(q('feed-plan-line-pct-0')).toBeNull();
    expect(qa('feed-plan-line-source-0').length).toBe(1);
    setValue(q('feed-plan-line-amount-3'), 90);
    expect(q('feed-plan-line-source-3').textContent).toBe('edited');
    expect(q('feed-plan-line-source-2').textContent).toBe('from herd');
    q('feed-plan-save').click();
    const all = rows();
    expect(all.length).toBe(6);
    expect(all.find(r => r.startDate === '2027-01-01')).toMatchObject({ plannedKgDmPerDay: 90, amountSource: 'edited' });
    expect(all.filter(r => r.amountSource === 'herd').length).toBe(5);
  });

  it('shows the amount in the weight unit in imperial and saves kg', () => {
    seedRecast({ lines: [amount(JAN, 125, 'herd')], unit: 'imperial' });
    openSheet();
    expect(q('feed-plan-line-unit-0').textContent).toBe('lb DM/day');
    expect(Number(q('feed-plan-line-amount-0').value)).toBeCloseTo(275.58, 1);
    setValue(q('feed-plan-line-amount-0'), 220.46);
    q('feed-plan-save').click();
    expect(rows()[0].plannedKgDmPerDay).toBeCloseTo(100, 1);
    expect(rows()[0].amountSource).toBe('edited');
  });

  it('unknown need: a new line stays blank, never 0, and says so; an existing amount is never overwritten', () => {
    seedRecast({ lines: [amount(JAN, 60, 'herd')], herd: 0 });
    openSheet();
    q('feed-plan-add-line').click();
    expect(q('feed-plan-line-amount-1').value).toBe('');
    expect(q('feed-plan-line-need-unknown-1').hidden).toBe(false);
    expect(q('feed-plan-line-amount-0').value).toBe('60');
  });
});

describe('#516 Recast from current herd', () => {
  const before = () => rows().map(r => ({ ...r }));

  it('by default replaces herd lines and keeps edited ones; the preview shows old, new, source and outcome', () => {
    seedRecast({ lines: [amount(JAN, 50, 'herd'), amount(FEB, 60, 'edited')] });
    openSheet();
    q('feed-plan-recast-open').click();
    expect(q('feed-plan-recast-replace-edits').checked).toBe(false);
    expect(q('feed-plan-recast-row-0').textContent).toBe('2027-01-01 – 2027-01-31: 50 kg DM/day → 125 kg DM/day · from herd · replaced');
    expect(q('feed-plan-recast-row-1').textContent).toBe('2027-02-01 – 2027-02-28: 60 kg DM/day → 60 kg DM/day · edited · kept');
    expect(rows().map(r => r.plannedKgDmPerDay)).toEqual([50, 60]); // preview writes nothing
    q('feed-plan-recast-confirm').click();
    expect(rows().map(r => [r.plannedKgDmPerDay, r.amountSource])).toEqual([[125, 'herd'], [60, 'edited']]);
    expect(getAll('storedFeedPlans').length).toBe(1);
  });

  it('"Replace my edits too" replaces edited lines and resets them to herd', () => {
    seedRecast({ lines: [amount(JAN, 50, 'herd'), amount(FEB, 60, 'edited')] });
    openSheet();
    q('feed-plan-recast-open').click();
    q('feed-plan-recast-replace-edits').checked = true;
    q('feed-plan-recast-replace-edits').dispatchEvent(new Event('change', { bubbles: true }));
    expect(q('feed-plan-recast-row-1').textContent).toBe('2027-02-01 – 2027-02-28: 60 kg DM/day → 125 kg DM/day · edited · replaced');
    q('feed-plan-recast-confirm').click();
    expect(rows().map(r => [r.plannedKgDmPerDay, r.amountSource])).toEqual([[125, 'herd'], [125, 'herd']]);
  });

  it('never touches a locked line (the slice 3 hook), even with edits replaced', () => {
    seedRecast({ lines: [amount(JAN, 50, 'herd'), amount(FEB, 60, 'edited'), amount(MAR, 70, 'herd')] });
    const restore = setPlanLineLockCheck(line => line.startDate === '2027-03-01');
    try {
      openSheet();
      q('feed-plan-recast-open').click();
      q('feed-plan-recast-replace-edits').checked = true;
      q('feed-plan-recast-replace-edits').dispatchEvent(new Event('change', { bubbles: true }));
      expect(q('feed-plan-recast-row-2').dataset.outcome).toBe('locked');
      expect(q('feed-plan-recast-row-2').textContent).toMatch(/· locked$/);
      q('feed-plan-recast-confirm').click();
      expect(rows().map(r => [r.plannedKgDmPerDay, r.amountSource])).toEqual([[125, 'herd'], [125, 'herd'], [70, 'herd']]);
    } finally { restore(); }
  });

  it('Cancel (and closing the sheet) writes nothing', () => {
    seedRecast({ lines: [amount(JAN, 50, 'herd'), amount(FEB, 60, 'edited')] });
    const snapshot = before();
    openSheet();
    q('feed-plan-recast-open').click();
    q('feed-plan-recast-cancel').click();
    expect(q('feed-plan-recast').hidden).toBe(true);
    expect(rows()).toEqual(snapshot);
    q('feed-plan-recast-open').click();
    q('feed-plan-cancel').click();
    expect(rows()).toEqual(snapshot);
  });

  it('unknown herd need keeps every amount as is', () => {
    seedRecast({ lines: [amount(JAN, 50, 'herd'), amount(FEB, 60, 'edited')], herd: 0 });
    openSheet();
    q('feed-plan-recast-open').click();
    expect(q('feed-plan-recast-row-0').textContent).toContain('kept (herd need unknown)');
    q('feed-plan-recast-confirm').click();
    expect(rows().map(r => r.plannedKgDmPerDay)).toEqual([50, 60]);
  });

  it('legacy planned_pct lines read as pct × need, count as herd, and keep the same amount once converted', () => {
    seedRecast({ lines: [{ ...JAN, plannedPct: 60 }, { ...FEB, plannedPct: 100 }] });
    const demandOpts = demandOptsFromCtx(farmCtx(FARM));
    const need = d => needOnDate(d, { today: TODAY, demandOpts });
    const plannedOn = (d, list) => plannedStoredDmKg(d, list, need(d));
    const legacy = rows();
    expect(plannedOn('2027-01-15', legacy)).toBeCloseTo(75, 9);
    openSheet();
    expect(q('feed-plan-line-amount-0').value).toBe('75'); // 60% × 125 kg
    q('feed-plan-recast-open').click();
    expect(q('feed-plan-recast-row-0').textContent).toBe('2027-01-01 – 2027-01-31: 75 kg DM/day → 75 kg DM/day · from herd · replaced');
    q('feed-plan-recast-confirm').click();
    const converted = rows();
    expect(converted.map(r => [r.plannedPct, r.plannedKgDmPerDay, r.amountSource])).toEqual([[null, 75, 'herd'], [null, 125, 'herd']]);
    for (const d of ['2027-01-15', '2027-02-10']) expect(plannedOn(d, converted)).toBeCloseTo(plannedOn(d, legacy), 9);
  });

  it('a legacy % line is left alone (still %) until edited or recast', () => {
    seedRecast({ lines: [{ ...JAN, plannedPct: 60 }] });
    openSheet();
    q('feed-plan-save').click();
    expect(rows()[0]).toMatchObject({ plannedPct: 60, plannedKgDmPerDay: null, amountSource: 'herd' });
    openSheet();
    setValue(q('feed-plan-line-amount-0'), 75);
    q('feed-plan-save').click();
    expect(rows()[0]).toMatchObject({ plannedPct: null, plannedKgDmPerDay: 75, amountSource: 'edited' });
  });
});

describe('#516 amount_source on the wire and in backups (ceiling 55)', () => {
  it('toSupabaseShape sends amount_source; fromSupabaseShape defaults a missing one to herd', () => {
    const row = PlanRow.create({ operationId: OP, planId: PLAN, ...JAN, plannedKgDmPerDay: 5, amountSource: 'edited' });
    expect(PlanRow.toSupabaseShape(row).amount_source).toBe('edited');
    expect(PlanRow.fromSupabaseShape({ ...PlanRow.toSupabaseShape(row), amount_source: undefined }).amountSource).toBe('herd');
    expect(PlanRow.validate({ ...row, amountSource: 'bogus' }).errors).toContain('amount_source_invalid');
  });

  it('a 52 backup restores through 52 → 55 with amount_source = herd; a carried value survives', () => {
    const backup = {
      format: 'gtho-v2-backup', format_version: 1, schema_version: 52, operation_id: OP,
      tables: {
        operations: [{ id: OP, schema_version: 52 }],
        stored_feed_plan_rows: [{ id: 'a', planned_pct: 100 }, { id: 'b', planned_kg_dm_per_day: 4, amount_source: 'edited' }],
      },
    };
    expect(validateBackup(backup).valid).toBe(true);
    expect(migrateBackupForward(backup)).toMatchObject({ migrated: true, from: 52, to: 55 });
    expect(backup.tables.stored_feed_plan_rows.map(r => r.amount_source)).toEqual(['herd', 'edited']);
    expect(backup.tables.operations[0].schema_version).toBe(55);
    expect(BACKUP_MIGRATIONS[54]).toBeTypeOf('function');
  });

  it('a current backup with amount_source round-trips through validation', () => {
    const backup = {
      format: 'gtho-v2-backup', format_version: 1, schema_version: 55, operation_id: OP,
      tables: { operations: [{ id: OP, schema_version: 55 }], stored_feed_plan_rows: [{ id: 'a', amount_source: 'edited' }] },
    };
    expect(validateBackup(backup).valid).toBe(true);
    expect(migrateBackupForward(backup)).toMatchObject({ migrated: false, to: 55 });
    expect(backup.tables.stored_feed_plan_rows[0].amount_source).toBe('edited');
  });
});

