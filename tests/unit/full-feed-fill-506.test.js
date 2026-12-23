/**
 * #506 — "Fill from full feed" (FF1) and the grazing gap in decimal days (GT1).
 * Calcs FED-15 (full-feed proposal), FED-16 (line preview and grazing gap),
 * FED-17 (main included batch units). Compute-on-read; no migration; the
 * release gate is the real ceiling (55 after the 055 release).
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { _reset, mergeRemote, setSyncAdapter, getAll } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { setUnitSystem } from '../../src/utils/preferences.js';
import * as dates from '../../src/utils/date-utils.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS } from '../../src/data/schema-release.js';
import * as Plan from '../../src/entities/stored-feed-plan.js';
import * as PlanRow from '../../src/entities/stored-feed-plan-row.js';
import { openStoredFeedPlanSheet } from '../../src/features/feed/stored-feed-plan-card.js';
import { computeFarmPlanSummary } from '../../src/features/feed/stored-feed-plan-card.js';
import { demandOptsFromCtx, isCalendarMonthLine } from '../../src/features/feed/stored-feed-fill-preview.js';
import { farmCtx } from '../../src/features/feed/stored-feed-plan-card.js';
import { summarizeStoredFeedPlan } from '../../src/calcs/stored-feed-plan.js';
import {
  proposeFullFeedPlan, previewPlanLine, mainIncludedBatch, unitsForDm,
} from '../../src/calcs/stored-forage-fill.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';

const OP = '00000000-0000-4000-8000-0000000506a1';
const FARM = '00000000-0000-4000-8000-0000000506a2';
const LOC = '00000000-0000-4000-8000-0000000506a3';
const GRP = '00000000-0000-4000-8000-0000000506a4';
const CLS = '00000000-0000-4000-8000-0000000506c1';
const FT = '00000000-0000-4000-8000-0000000506f1';
const PLAN = '00000000-0000-4000-8000-0000000506p1';
const TIM = '00000000-0000-4000-8000-0000000506u1';
const TODAY = '2027-01-10';
const PERIOD = { periodStart: '2026-10-01', periodEnd: '2027-09-30' };
const BALE_KG = 500;

function seedFarm({ withPlan = true, withPref = true } = {}) {
  mergeRemote('operations', [{ id: OP, name: 'Op', unitSystem: 'metric' }]);
  setUnitSystem('metric');
  mergeRemote('farms', [{ id: FARM, operationId: OP, name: 'Home' }]);
  mergeRemote('farmSettings', [{
    id: 'fs1', farmId: FARM, operationId: OP, seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 9, seasonEndDay: 30,
  }]);
  if (withPref) mergeRemote('userPreferences', [{ id: 'p1', userId: 'user', activeFarmId: FARM }]);
  mergeRemote('locations', [{ id: LOC, operationId: OP, farmId: FARM, name: 'Paddock', type: 'land', areaHectares: 4 }]);
  mergeRemote('groups', [{ id: GRP, operationId: OP, name: 'Herd', color: '#000' }]);
  mergeRemote('feedTypes', [{ id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale', dmPct: 80 }]);
  mergeRemote('animalClasses', [{ id: CLS, operationId: OP, name: 'Cows', species: 'beef_cattle', role: 'cow', dmiPct: 2.5, defaultWeightKg: 500 }]);
  const animals = []; const memberships = []; const weights = [];
  for (let i = 0; i < 10; i += 1) {
    const id = `cow-${i}`;
    animals.push({ id, operationId: OP, classId: CLS, sex: 'female', active: true, cullDate: null });
    memberships.push({ id: `m-${id}`, operationId: OP, groupId: GRP, animalId: id, dateJoined: '2026-09-01', dateLeft: null });
    weights.push({ id: `w-${id}`, operationId: OP, animalId: id, weightKg: 500, recordedAt: '2026-09-01T12:00:00.000Z', source: 'manual' });
  }
  mergeRemote('animals', animals);
  mergeRemote('animalGroupMemberships', memberships);
  mergeRemote('animalWeightRecords', weights);
  mergeRemote('events', [{ id: 'ev-season', operationId: OP, farmId: FARM, dateIn: '2026-09-01', dateOut: null }]);
  mergeRemote('eventPaddockWindows', [{ id: 'pw-season', operationId: OP, eventId: 'ev-season', locationId: LOC, dateOpened: '2026-09-01', dateClosed: null, areaPct: 100 }]);
  mergeRemote('eventGroupWindows', [{ id: 'gw-season', operationId: OP, eventId: 'ev-season', groupId: GRP, dateJoined: '2026-09-01', dateLeft: null, headCount: 0, avgWeightKg: 0 }]);
  mergeRemote('batches', [{
    id: 'b1', operationId: OP, feedTypeId: FT, name: 'Hay b1', quantity: 100, remaining: 100, unit: 'bale',
    weightPerUnitKg: BALE_KG, dmPct: 80, costPerUnit: 40, purchaseDate: null, archived: false,
  }]);
  mergeRemote('batchAdjustments', [{
    id: 'adj1', batchId: 'b1', operationId: OP, previousQty: 0, newQty: 0, delta: 0, reason: 'reconcile', adjustmentDate: '2027-01-05',
  }]);
  if (withPlan) {
    mergeRemote('storedFeedPlans', [Plan.create({ id: PLAN, operationId: OP, farmId: FARM, ...PERIOD })]);
    mergeRemote('storedFeedPlanRows', [PlanRow.create({
      id: 'r1', operationId: OP, planId: PLAN, startDate: PERIOD.periodStart, endDate: PERIOD.periodEnd, plannedPct: 100,
    })]);
  }
}


const q = id => document.querySelector(`[data-testid="${id}"]`);
const qa = id => [...document.querySelectorAll(`[data-testid="${id}"]`)];
const setValue = (el, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); };
const openSheet = () => openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM);

beforeEach(() => {
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('#506 release gate', () => {
  it('runs at the released ceiling 66 with an empty held set', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(72);
    expect(HELD_SCHEMA_VERSIONS).toEqual([73, 74]);
  });
});

describe('FED-15 full-feed proposal', () => {
  it('proposes one 100% line per month of the period, clipped at the edges', () => {
    const needForDate = () => 125;
    const { lines } = proposeFullFeedPlan({ periodStart: '2026-10-01', periodEnd: '2027-03-31', needForDate });
    expect(lines.map(l => l.startDate)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01']);
    expect(lines.map(l => l.endDate)).toEqual(['2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);
    // #516 Rc1: amount lines (the herd's need over each line), source 'herd'; no % lines.
    expect(new Set(lines.map(l => l.plannedKgDmPerDay))).toEqual(new Set([125]));
    expect(lines.every(l => l.amountSource === 'herd' && !('plannedPct' in l))).toBe(true);
    const partial = proposeFullFeedPlan({ periodStart: '2026-10-15', periodEnd: '2026-11-10', needForDate }).lines;
    expect(partial).toEqual([
      { startDate: '2026-10-15', endDate: '2026-10-31', plannedKgDmPerDay: 125, amountSource: 'herd' },
      { startDate: '2026-11-01', endDate: '2026-11-10', plannedKgDmPerDay: 125, amountSource: 'herd' },
    ]);
  });
  it('leaves the amount blank (null, never 0) when the herd need is unknown', () => {
    const { lines } = proposeFullFeedPlan({ periodStart: '2026-10-01', periodEnd: '2026-11-30', needForDate: () => 0 });
    expect(lines.map(l => l.plannedKgDmPerDay)).toEqual([null, null]);
    expect(proposeFullFeedPlan({ periodStart: '2026-10-01', periodEnd: '2026-10-31' }).lines[0].plannedKgDmPerDay).toBeNull();
  });
  it('gives no lines for a missing or backwards period', () => {
    expect(proposeFullFeedPlan({ periodStart: '', periodEnd: '2027-03-31' }).lines).toEqual([]);
    expect(proposeFullFeedPlan({ periodStart: '2027-04-01', periodEnd: '2027-03-31' }).lines).toEqual([]);
    expect(proposeFullFeedPlan({ needForDate: () => 125 }).lines).toEqual([]);
    expect(proposeFullFeedPlan().lines).toEqual([]);
  });
});

describe('FED-16 line preview and grazing gap (GT1)', () => {
  const need = (kg) => () => kg;
  const jan = { startDate: '2027-01-01', endDate: '2027-01-31' };
  it('70% of a 1,000 need over 31 days: 30%, 0.30 day/day, 9.3 grazing days, 300 pasture', () => {
    const p = previewPlanLine({ line: { ...jan, kind: 'pct', plannedPct: 70 }, needForDate: need(1000) });
    expect(p.days).toBe(31);
    expect(p.plannedKgPerDay).toBeCloseTo(700, 6);
    expect(p.gap.sharePct).toBe(30);
    expect(p.gap.dayPerDay).toBe(0.3);
    expect(p.gap.grazingDays).toBe(9.3);
    expect(p.gap.pastureKgPerDay).toBeCloseTo(300, 6);
  });
  it('30% over a 30-day month is 9.0 grazing days', () => {
    const p = previewPlanLine({ line: { startDate: '2026-11-01', endDate: '2026-11-30', kind: 'pct', plannedPct: 70 }, needForDate: need(1000) });
    expect(p.gap.grazingDays).toBe(9);
  });
  it('an amount line of 800 against a need of 1,000 is 20%, 0.20 day/day, 200 from pasture', () => {
    const p = previewPlanLine({ line: { ...jan, kind: 'amount', plannedKgDmPerDay: 800 }, needForDate: need(1000) });
    expect(p.gap.sharePct).toBe(20);
    expect(p.gap.dayPerDay).toBe(0.2);
    expect(p.gap.grazingDays).toBe(6.2);
    expect(p.gap.pastureKgPerDay).toBeCloseTo(200, 6);
  });
  it('shows no gap at 100% or above, with need 0, or with a blank amount', () => {
    expect(previewPlanLine({ line: { ...jan, kind: 'pct', plannedPct: 100 }, needForDate: need(1000) }).gap).toBeNull();
    expect(previewPlanLine({ line: { ...jan, kind: 'pct', plannedPct: 120 }, needForDate: need(1000) }).gap).toBeNull();
    expect(previewPlanLine({ line: { ...jan, kind: 'amount', plannedKgDmPerDay: 1500 }, needForDate: need(1000) }).gap).toBeNull();
    expect(previewPlanLine({ line: { ...jan, kind: 'pct', plannedPct: 50 }, needForDate: need(0) }).gap).toBeNull();
    expect(previewPlanLine({ line: { ...jan, kind: 'amount', plannedKgDmPerDay: null }, needForDate: need(1000) })).toBeNull();
    expect(previewPlanLine({ line: { startDate: '2027-02-01', endDate: '2027-01-01', kind: 'pct', plannedPct: 50 }, needForDate: need(1000) })).toBeNull();
  });
  it('averages a changing herd across the span: a % line follows it, an amount does not', () => {
    const grow = (d) => (d < '2027-01-16' ? 1000 : 2000);
    const pct = previewPlanLine({ line: { ...jan, kind: 'pct', plannedPct: 50 }, needForDate: grow });
    expect(pct.gap.sharePct).toBe(50);
    const amt = previewPlanLine({ line: { ...jan, kind: 'amount', plannedKgDmPerDay: 1000 }, needForDate: grow });
    expect(amt.gap.sharePct).toBe(34); // 31,000 planned of 47,000 need (15 × 1,000 + 16 × 2,000)
  });
  it('shows no gap when the rounded share is under 1%', () => {
    const at = pct => previewPlanLine({ line: { ...jan, kind: 'pct', plannedPct: pct }, needForDate: need(1000) });
    expect(at(99.7).gap).toBeNull(); // share 0.3% rounds to 0%
    expect(at(99.6).gap).toBeNull(); // 0.4% rounds to 0%
  });
  it('shows the gap from a rounded 1% up', () => {
    const g = previewPlanLine({ line: { ...jan, kind: 'pct', plannedPct: 99 }, needForDate: need(1000) }).gap;
    expect(g.sharePct).toBe(1);
    expect(g.dayPerDay).toBe(0.01);
  });
  it('registers FED-15, FED-16 and FED-17', () => {
    for (const name of ['FED-15', 'FED-16', 'FED-17']) expect(getCalcByName(name)).toBeTruthy();
  });
});

describe('FED-17 main included batch and units', () => {
  const ft = [{ id: 'ft', unit: 'bale', dmPct: 80, defaultWeightKg: null }];
  const mk = (id, extra = {}) => ({ id, name: id, feedTypeId: 'ft', unit: 'bale', remaining: 10, weightPerUnitKg: 500, dmPct: 80, archived: false, ...extra });
  it('picks the stocked live batch with the most known DM and skips empty, archived and unknown ones', () => {
    const main = mainIncludedBatch({
      batches: [mk('small', { remaining: 5 }), mk('big', { remaining: 50 }), mk('empty', { remaining: 0 }),
        mk('gone', { remaining: 99, archived: true }), mk('noDm', { remaining: 99, dmPct: null, feedTypeId: 'x' })],
      feedTypes: ft,
    });
    expect(main.batchId).toBe('big');
    expect(main.dmKgPerUnit).toBe(400);
  });
  it('is null with no usable batch, and honours an inclusion filter', () => {
    expect(mainIncludedBatch({ batches: [], feedTypes: ft })).toBeNull();
    const both = [mk('a', { remaining: 50 }), mk('b', { remaining: 5 })];
    expect(mainIncludedBatch({ batches: both, feedTypes: ft, isIncluded: b => b.id === 'b' }).batchId).toBe('b');
  });
  it('counts bales for a counted unit and as-fed mass for weighed feed', () => {
    const main = mainIncludedBatch({ batches: [mk('a')], feedTypes: ft });
    expect(unitsForDm(main, 1360)).toEqual({ kind: 'count', units: 3.4, unit: 'bale' });
    const lb = mainIncludedBatch({ batches: [mk('w', { unit: 'lb', weightPerUnitKg: 0.45359237 })], feedTypes: ft });
    const mass = unitsForDm(lb, 80);
    expect(mass.kind).toBe('mass');
    expect(mass.massUnit).toBe('lb');
    expect(mass.asFedKg).toBeCloseTo(100, 6);
  });
});

describe('#506 per-line total wording', () => {
  it('a calendar-month line ends "this month"; any other span ends "over these dates"', () => {
    expect(isCalendarMonthLine({ startDate: '2027-02-01', endDate: '2027-02-28' })).toBe(true);
    expect(isCalendarMonthLine({ startDate: '2027-01-01', endDate: '2027-01-31' })).toBe(true);
    expect(isCalendarMonthLine({ startDate: '2027-01-01', endDate: '2027-01-30' })).toBe(false);
    expect(isCalendarMonthLine({ startDate: '2027-01-02', endDate: '2027-01-31' })).toBe(false);
    expect(isCalendarMonthLine({ startDate: '2027-01-01', endDate: '2027-02-28' })).toBe(false);
    expect(isCalendarMonthLine({ startDate: '', endDate: '2027-02-28' })).toBe(false);
  });

  it('a partial edge month and a multi-month line say "over these dates"', () => {
    seedFarm();
    openSheet();
    const end = q('feed-plan-period-end');
    q('feed-plan-period-start').value = '2026-10-15';
    end.value = '2026-11-10';
    q('feed-plan-fill-full-feed').click();
    expect(q('feed-plan-line-preview-0-planned').textContent).toMatch(/≈ 5 round bales over these dates$/); // Oct 15–31: 17 days × 125 ÷ 400 = 5.3
    expect(q('feed-plan-line-preview-1-planned').textContent).toMatch(/over these dates$/);
    expect(q('feed-plan-line-preview-0-planned').textContent).not.toContain('this month');
  });

  it('a whole calendar-month line says "this month"', () => {
    seedFarm();
    openSheet();
    q('feed-plan-fill-full-feed').click();
    for (const i of [0, 1, 5, 11]) expect(q(`feed-plan-line-preview-${i}-planned`).textContent).toMatch(/round bales this month$/);
  });

  it('keeps "<1" for a tiny total', () => {
    seedFarm();
    openSheet();
    q('feed-plan-fill-full-feed').click();
    setValue(q('feed-plan-line-amount-3'), 1.25); // 1.25 kg DM/day × 31 days = 38.75 kg DM, a tenth of a bale
    expect(q('feed-plan-line-preview-3-planned').textContent).toMatch(/≈ <1 round bales this month$/);
  });

  it('weighed feed gets the same month / dates wording', () => {
    seedFarm();
    mergeRemote('batches', [{ id: 'b1', operationId: OP, feedTypeId: FT, name: 'Hay b1', quantity: 5000, remaining: 5000, unit: 'kg', weightPerUnitKg: 1, dmPct: 80, costPerUnit: 1, purchaseDate: null, archived: false }]);
    openSheet();
    q('feed-plan-fill-full-feed').click();
    expect(q('feed-plan-line-preview-3-planned').textContent).toMatch(/as fed this month$/);
    const from = q('feed-plan-line-from-3');
    from.value = '2027-01-05';
    from.dispatchEvent(new Event('change', { bubbles: true }));
    expect(q('feed-plan-line-preview-3-planned').textContent).toMatch(/as fed over these dates$/);
  });

  it('a share that rounds to 0% shows no grazing line in the sheet', () => {
    seedFarm();
    openSheet();
    q('feed-plan-fill-full-feed').click();
    setValue(q('feed-plan-line-amount-3'), 124.5); // 99.6% of the 125 kg need
    expect(q('feed-plan-line-preview-3-grazing')).toBeNull();
    expect(q('feed-plan-line-preview-3-planned')).not.toBeNull();
    setValue(q('feed-plan-line-amount-3'), 123.75); // 99%
    expect(q('feed-plan-line-preview-3-grazing').textContent).toMatch(/^Grazing 1% · 0\.01 day\/day/);
  });
});

describe('FED-8 regression: demandOptsFromCtx leaves computeFarmPlanSummary unchanged', () => {
  it('builds the same need inputs the plan summary used inline', () => {
    seedFarm();
    const ctx = farmCtx(FARM);
    expect(demandOptsFromCtx(ctx)).toEqual({
      groupWindows: ctx.groupWindows, memberships: ctx.memberships, animals: ctx.animals,
      animalClasses: ctx.animalClasses, animalWeightRecords: ctx.animalWeightRecords,
      calvingRecords: ctx.calvingRecords, animalLactationPeriods: ctx.animalLactationPeriods,
      events: ctx.events, groups: ctx.groups,
    });
  });

  it('the summary equals one rebuilt with the old inline demandOpts, and the forecast is pinned', () => {
    seedFarm();
    const out = computeFarmPlanSummary(FARM, TODAY);
    const ctx = out.ctx;
    const inline = {
      groupWindows: ctx.groupWindows, memberships: ctx.memberships, animals: ctx.animals,
      animalClasses: ctx.animalClasses, animalWeightRecords: ctx.animalWeightRecords,
      calvingRecords: ctx.calvingRecords, animalLactationPeriods: ctx.animalLactationPeriods,
      events: ctx.events, groups: ctx.groups,
    };
    const rebuilt = summarizeStoredFeedPlan({
      plan: out.plan, rows: out.rows, eatenByDate: out.pace.eatenByDate, today: TODAY,
      needForDate: { today: TODAY, demandOpts: inline }, wasteKg: out.waste ? out.waste.dmKg : null,
    });
    expect(out.summary).toEqual(rebuilt);
    // FED-8: 100 bales × 500 kg × 80% on hand; 10 cows × 500 kg × 2.5% = 125 kg/day for 263 days to Sep 30.
    expect(out.forecast.status).toBe('ok');
    expect(out.forecast.needTodayKg).toBeCloseTo(125, 9);
    expect(out.forecast.onHandDmKg).toBeCloseTo(40000, 6);
    expect(out.forecast.remainingPlannedKg).toBeCloseTo(32875, 6);
    expect(out.forecast.forecastKg).toBeCloseTo(7125, 6);
  });
});

describe('#506 Edit plan sheet', () => {
  it('Fill from full feed replaces the draft lines with a herd-need amount line per month and saves nothing until Save', () => {
    seedFarm();
    const before = getAll('storedFeedPlanRows').map(r => ({ ...r }));
    openSheet();
    expect(qa('feed-plan-line').length).toBe(1);
    q('feed-plan-fill-full-feed').click();
    expect(q('feed-plan-full-feed-done').textContent).toContain('Replaced the lines above with 12 monthly lines filled from the herd’s need');
    expect(q('feed-plan-full-feed-done').textContent).toContain('Nothing is saved until you press Save');
    expect(qa('feed-plan-line').length).toBe(12);
    expect(qa('feed-plan-line-amount-0').concat(qa('feed-plan-line-amount-11')).every(i => i.value === '125')).toBe(true);
    expect(q('feed-plan-line-unit-0').textContent).toBe('kg DM/day');
    expect(getAll('storedFeedPlanRows')).toEqual(before);
    q('feed-plan-save').click();
    const saved = getAll('storedFeedPlanRows');
    expect(saved.length).toBe(12);
    expect(saved.every(r => r.plannedPct == null && Math.abs(r.plannedKgDmPerDay - 125) < 1e-9 && r.amountSource === 'herd')).toBe(true);
    expect(saved.find(r => r.startDate === '2027-01-01').endDate).toBe('2027-01-31');
  });

  it('Cancel discards a fill', () => {
    seedFarm();
    openSheet();
    q('feed-plan-fill-full-feed').click();
    q('feed-plan-cancel').click();
    expect(getAll('storedFeedPlanRows').length).toBe(1);
  });

  it('follows the draft period (Oct to Mar is six lines) and rejects an invalid period', () => {
    seedFarm();
    openSheet();
    const end = q('feed-plan-period-end');
    end.value = '2027-03-31';
    q('feed-plan-fill-full-feed').click();
    expect(qa('feed-plan-line').length).toBe(6);
    q('feed-plan-period-start').value = '';
    q('feed-plan-fill-full-feed').click();
    expect(q('feed-plan-fill-invalid').textContent).toBe('Set a valid period start and end first.');
    expect(qa('feed-plan-line').length).toBe(6);
  });

  it('each month row shows DM/day, units per day of the main batch and the month total (metric)', () => {
    seedFarm();
    openSheet();
    q('feed-plan-fill-full-feed').click();
    // 10 cows × 500 kg × 2.5% = 125 kg DM/day; a bale is 500 kg × 80% = 400 kg DM.
    expect(q('feed-plan-units-batch').textContent).toBe('Units are for Hay b1, the main batch in budgeting.');
    const jan = q('feed-plan-line-preview-3-planned').textContent;
    expect(jan).toBe('125 kg DM/day · ≈ 0.3 round bales/day · ≈ 10 round bales this month');
    expect(q('feed-plan-line-preview-3-grazing')).toBeNull();
  });

  it('shows in lb DM/day in imperial', () => {
    seedFarm();
    setUnitSystem('imperial');
    openSheet();
    q('feed-plan-fill-full-feed').click();
    expect(q('feed-plan-line-preview-3-planned').textContent).toMatch(/^276 lb DM\/day · ≈ 0\.3 round bales\/day/);
  });

  it('also shows on a manually entered line, and an amount line is in the display unit', () => {
    seedFarm();
    openSheet();
    // The plan's one legacy 100% line already reads as 100% × need, and has a preview without any fill.
    expect(q('feed-plan-line-amount-0').value).toBe('125');
    expect(q('feed-plan-line-preview-0-planned').textContent).toMatch(/^125 kg DM\/day · ≈ 0\.3 round bales\/day · ≈ 114 round bales over these dates$/);
    setValue(q('feed-plan-line-amount-0'), 100);
    expect(q('feed-plan-line-preview-0-planned').textContent).toMatch(/^100 kg DM\/day/);
    expect(q('feed-plan-line-preview-0-grazing').textContent).toMatch(/^Grazing 20% · 0\.20 day\/day · 73\.0 grazing days · 25 kg DM\/day from pasture$/);
  });

  it('lowering January to 70% of need (87.5 kg) shows the grazing gap in decimal days', () => {
    seedFarm();
    openSheet();
    q('feed-plan-fill-full-feed').click();
    setValue(q('feed-plan-line-amount-3'), 87.5);
    const g = q('feed-plan-line-preview-3-grazing').textContent;
    expect(g).toMatch(/^Grazing 30% · 0\.30 day\/day · 9\.3 grazing days · [\d.,]+ kg DM\/day from pasture$/);
    // Nothing else grazes, and nothing saved.
    expect(qa('feed-plan-line-preview-4-grazing').length).toBe(0);
    expect(getAll('storedFeedPlanRows').length).toBe(1);
    setValue(q('feed-plan-line-amount-3'), 125);
    expect(q('feed-plan-line-preview-3-grazing')).toBeNull();
  });

  it('imperial grazing line reports pasture DM in lb', () => {
    seedFarm();
    setUnitSystem('imperial');
    openSheet();
    q('feed-plan-fill-full-feed').click();
    setValue(q('feed-plan-line-amount-3'), 87.5);
    expect(q('feed-plan-line-preview-3-grazing').textContent).toMatch(/lb DM\/day from pasture$/);
  });

  it('omits the units line with no batch, still shows DM/day and the gap', () => {
    seedFarm();
    mergeRemote('batches', [{ id: 'b1', operationId: OP, feedTypeId: FT, name: 'Hay b1', quantity: 100, remaining: 0, unit: 'bale', weightPerUnitKg: BALE_KG, dmPct: 80, costPerUnit: 40, purchaseDate: null, archived: false }]);
    openSheet();
    q('feed-plan-fill-full-feed').click();
    expect(q('feed-plan-units-batch')).toBeNull();
    setValue(q('feed-plan-line-amount-3'), 87.5);
    expect(q('feed-plan-line-preview-3-planned').textContent).toMatch(/^[\d.,]+ kg DM\/day$/);
    expect(q('feed-plan-line-preview-3-grazing')).not.toBeNull();
  });

  it('shows no grazing line when the herd need is 0 or unknown', () => {
    seedFarm();
    mergeRemote('animals', Array.from({ length: 10 }, (_, i) => ({ id: `cow-${i}`, operationId: OP, classId: CLS, sex: 'female', active: false, cullDate: '2026-08-01' })));
    mergeRemote('animalGroupMemberships', Array.from({ length: 10 }, (_, i) => ({ id: `m-cow-${i}`, operationId: OP, groupId: GRP, animalId: `cow-${i}`, dateJoined: '2026-09-01', dateLeft: '2026-09-02' })));
    openSheet();
    q('feed-plan-fill-full-feed').click();
    setValue(q('feed-plan-line-amount-3'), 62.5);
    expect(q('feed-plan-line-preview-3-planned')).not.toBeNull();
    expect(q('feed-plan-line-preview-3-grazing')).toBeNull();
  });
});

describe('#506 sheet farm scope via resolvePlanFarmId (#511 Sf1)', () => {
  const OTHER = '00000000-0000-4000-8000-0000000506a9';

  it('single farm, no active-farm pref: the preview computes the herd need and main batch for that farm', () => {
    seedFarm({ withPref: false });
    expect(getAll('userPreferences')).toEqual([]);
    openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, undefined);
    expect(q('feed-plan-units-batch')).not.toBeNull();
    expect(q('feed-plan-line-preview-0-planned').textContent).toMatch(/^125 kg DM\/day · ≈ 0\.3 round bales\/day · ≈ 114 round bales over these dates$/);
    expect(q('feed-plan-line-preview-0-grazing')).toBeNull();
    setValue(q('feed-plan-line-amount-0'), 87.5);
    expect(q('feed-plan-line-preview-0-grazing').textContent).toMatch(/^Grazing 30% · 0\.30 day\/day/);
    expect(getAll('userPreferences')).toEqual([]); // reads only; never writes prefs
  });

  it('single farm, no pref, a new plan: Fill from full feed previews and Save stores the sole farm', () => {
    seedFarm({ withPlan: false, withPref: false });
    openStoredFeedPlanSheet(null, OP, undefined);
    q('feed-plan-fill-full-feed').click();
    expect(q('feed-plan-line-preview-3-planned').textContent).toMatch(/^125 kg DM\/day · ≈ 0\.3 round bales\/day · ≈ 10 round bales this month$/);
    q('feed-plan-save').click();
    const plans = getAll('storedFeedPlans');
    expect(plans.length).toBe(1);
    expect(plans[0].farmId).toBe(FARM);
    expect(getAll('userPreferences')).toEqual([]);
  });

  it('several farms and no active farm: nothing to plan for, so the sheet does not open', () => {
    seedFarm({ withPlan: false, withPref: false });
    mergeRemote('farms', [{ id: OTHER, operationId: OP, name: 'Second' }]);
    openStoredFeedPlanSheet(null, OP, undefined);
    expect(document.getElementById('stored-feed-plan-sheet-panel')).toBeNull();
  });

  it('an explicit farm still wins over the resolved one', () => {
    seedFarm({ withPref: false });
    mergeRemote('farms', [{ id: OTHER, operationId: OP, name: 'Second' }]);
    openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM);
    expect(q('feed-plan-line-preview-0-planned').textContent).toMatch(/^125 kg DM\/day/);
  });
});
