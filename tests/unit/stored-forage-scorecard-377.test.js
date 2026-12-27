/**
 * #377 slice 2b — scorecard (FED-13) with the shared run-rate panel inside,
 * last winter by month (FED-12), Pf1 "Fill from last season" (FED-14) and the
 * "Stored feed by month" report on the Feed card and in Reports.
 * Read-only, compute-on-read; the release gate is the real ceiling (55 after the 055 release).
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
import {
  shiftYears, priorYearWindow, lastWinterByMonth, computeStoredForageScorecard, proposePlanFromLastSeason,
} from '../../src/calcs/stored-forage-scorecard.js';
import { periodMonthRows } from '../../src/calcs/budget-period.js';
import {
  renderStoredFeedPlanCard, openStoredFeedPlanSheet, proposeFromLastSeason, scorecardHostsRunRate,
} from '../../src/features/feed/stored-feed-plan-card.js';
import { renderFeedDayGoalBanner } from '../../src/features/feed/feed-day-goal.js';
import { renderReportsScreen } from '../../src/features/reports/index.js';
import { getReportsTab, setReportsTab } from '../../src/features/reports/report-tab-state.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';

const OP = '00000000-0000-4000-8000-000000377e01';
const FARM = '00000000-0000-4000-8000-000000377e02';
const LOC = '00000000-0000-4000-8000-000000377e03';
const GRP = '00000000-0000-4000-8000-000000377e04';
const CLS = '00000000-0000-4000-8000-000000377e05';
const FT = '00000000-0000-4000-8000-000000377e06';
const PLAN = '00000000-0000-4000-8000-000000377e07';
const TODAY = '2027-01-10';
const PERIOD = { periodStart: '2026-10-01', periodEnd: '2027-09-30' };
/** 500 kg bale at 80% DM = 400 kg DM per bale; $56 fallback → $0.14/kg DM. */
const haySnap = { feedTypeId: FT, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 };
const BALE_DM = 400;
const NEED = 10 * 500 * 0.025; // 125 kg DM/day

function seedBase(unitSystem = 'metric') {
  mergeRemote('operations', [{ id: OP, name: 'Op', unitSystem }]);
  setUnitSystem(unitSystem);
  mergeRemote('farms', [{ id: FARM, operationId: OP, name: 'Home' }]);
  mergeRemote('farmSettings', [{
    id: 'fs1', farmId: FARM, operationId: OP, seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 9, seasonEndDay: 30,
  }]);
  mergeRemote('userPreferences', [{ id: 'p1', userId: 'user', activeFarmId: FARM }]);
  mergeRemote('locations', [{ id: LOC, operationId: OP, farmId: FARM, name: 'Paddock', type: 'land', areaHectares: 4 }]);
  mergeRemote('groups', [{ id: GRP, operationId: OP, name: 'Herd', color: '#000' }]);
  mergeRemote('feedTypes', [{ id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale', dmPct: 80 }]);
}

function seedHerd() {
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
}

/** One-day measured hay event: deliver `bales` on `date`, all eaten by midnight. */
function seedMeasuredDay(date, bales, tag, extra = {}) {
  const ev = `ev-${tag}`;
  const next = dates.addDays(date, 1);
  mergeRemote('events', [...getAll('events'), { id: ev, operationId: OP, farmId: FARM, dateIn: date, dateOut: next }]);
  mergeRemote('eventPaddockWindows', [...getAll('eventPaddockWindows'), {
    id: `pw-${tag}`, operationId: OP, eventId: ev, locationId: LOC, dateOpened: date, dateClosed: next, areaPct: 100,
  }]);
  mergeRemote('eventFeedEntries', [...getAll('eventFeedEntries'), {
    id: `fe-${tag}`, operationId: OP, eventId: ev, locationId: LOC, date, quantity: bales, kind: 'inventory_feeding', entryType: 'delivery', ...haySnap, ...extra,
  }]);
  mergeRemote('eventFeedChecks', [...getAll('eventFeedChecks'), { id: `fc-${tag}`, operationId: OP, eventId: ev, date: next, time: '00:00', isCloseReading: true }]);
  mergeRemote('eventFeedCheckItems', [...getAll('eventFeedCheckItems'), {
    id: `fci-${tag}`, feedCheckId: `fc-${tag}`, locationId: LOC, batchId: null, remainingQuantity: 0, ...haySnap,
  }]);
}

function seedPlan(pct = 100) {
  mergeRemote('storedFeedPlans', [Plan.create({ id: PLAN, operationId: OP, farmId: FARM, ...PERIOD })]);
  mergeRemote('storedFeedPlanRows', [PlanRow.create({
    id: 'r1', operationId: OP, planId: PLAN, startDate: PERIOD.periodStart, endDate: PERIOD.periodEnd, plannedPct: pct,
  })]);
}

function seedStock({ costPerUnit = 40 } = {}) {
  mergeRemote('batches', [{
    id: 'b1', operationId: OP, feedTypeId: FT, name: 'Hay b1', quantity: 100, remaining: 100, unit: 'bale',
    weightPerUnitKg: 500, dmPct: 80, costPerUnit, purchaseDate: null, archived: false,
  }]);
  mergeRemote('batchAdjustments', [{ id: 'adj1', batchId: 'b1', operationId: OP, previousQty: 0, newQty: 0, delta: 0, reason: 'reconcile', adjustmentDate: '2027-01-05' }]);
}

function renderCard() {
  const card = renderStoredFeedPlanCard();
  document.body.appendChild(card);
  return card;
}
const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);

/** Last winter: 10 cows × 500 kg × 2.5% = 125 kg DM/day basis, Nov 1 2025 – Mar 31 2026. */
function seedHistory({ feedings = [['2025-12-05', 2], ['2026-01-10', 1]] } = {}) {
  mergeRemote('historicalAnimalBasis', [{
    id: 'hb1', operationId: OP, farmId: FARM, periodStart: '2025-11-01', periodEnd: '2026-03-31', species: 'beef_cattle',
    headCount: 10, avgWeightKg: 500, dmiPctSnapshot: 2.5, dmiSource: 'class', sourceKey: 'hb1',
  }]);
  mergeRemote('historicalFeedings', feedings.map(([date, qty], i) => ({
    id: `hf${i}`, operationId: OP, farmId: FARM, date, quantity: qty, unitSnapshot: 'bale',
    weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80, species: 'beef_cattle', sourceKey: `hf${i}`,
  })));
}

function seedFarm({ unitSystem = 'metric' } = {}) {
  seedBase(unitSystem);
  seedHerd();
  seedPlan(100);
  seedStock();
}

beforeEach(() => {
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
  globalThis.localStorage?.removeItem('gtho_v2_feed_run_rate_days');
  setReportsTab('feed');
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('#377 slice 2b release gate', () => {
  it('runs at the released ceiling 66 and registers FED-12 / FED-13 / FED-14', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    for (const name of ['FED-12', 'FED-13', 'FED-14']) expect(getCalcByName(name)?.category).toBe('feed');
  });
});

describe('#377 prior-year alignment', () => {
  it('shifts a year back, Feb 29 landing on Feb 28', () => {
    expect(shiftYears('2027-01-10', -1)).toBe('2026-01-10');
    expect(shiftYears('2028-02-29', -1)).toBe('2027-02-28');
    expect(shiftYears('nope', -1)).toBeNull();
    expect(priorYearWindow('2026-10-01', '2027-09-30')).toEqual({ start: '2025-10-01', end: '2026-09-30' });
  });
});

describe('#377 FED-12 last winter by month', () => {
  const months = periodMonthRows({ start: '2026-10-01', end: '2027-03-31' });
  const feedings = [
    { date: '2025-12-05', quantity: 2, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 },
    { date: '2026-01-10', quantity: 1, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 },
  ];

  it('attributes history by feeding date to the same month a year earlier, at $45/bale', () => {
    const rows = lastWinterByMonth({ months, feedingRows: feedings });
    const dec = rows.find(r => r.month === '2026-12');
    expect(dec.priorMonth).toBe('2025-12');
    expect(dec.fedKg).toBeCloseTo(800, 6);
    expect(dec.fedCost).toBeCloseTo(90, 6);
    expect(rows.find(r => r.month === '2027-01').fedKg).toBeCloseTo(400, 6);
    expect(rows.find(r => r.month === '2026-10').fedKg).toBe(0);
  });

  it('eaten reads "no feed checks" (null), never 0, unless that month had measured days', () => {
    const eaten = new Map([['2026-01-03', { eatenKg: 90, counted: true }]]);
    const rows = lastWinterByMonth({ months, feedingRows: feedings, eatenByDate: eaten });
    const dec = rows.find(r => r.month === '2026-12');
    expect(dec.eatenKg).toBeNull();
    expect(dec.eatenStatus).toBe('no_feed_checks');
    const jan = rows.find(r => r.month === '2027-01');
    expect(jan.eatenKg).toBe(90);
    expect(jan.eatenStatus).toBe('measured');
  });

  it('adds app feedings in the prior window and makes a month unknown on an unknown row', () => {
    const app = new Map([['2025-12-20', { dmKg: 400, cost: 45, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 400 }]]);
    const bad = new Map([['2026-01-02', { dmKg: 0, cost: 0, unpricedDmKg: 0, unknownRows: 1, fallbackDmKg: 0 }]]);
    const rows = lastWinterByMonth({ months, feedingRows: feedings, appFedByDate: new Map([...app, ...bad]) });
    expect(rows.find(r => r.month === '2026-12').fedKg).toBeCloseTo(1200, 6);
    expect(rows.find(r => r.month === '2026-12').fedCost).toBeCloseTo(135, 6);
    expect(rows.find(r => r.month === '2027-01').fedKg).toBeNull();
  });

  it('sums need when given', () => {
    const need = new Map([['2025-12-01', 125], ['2025-12-02', 125], ['2026-02-01', 10]]);
    const rows = lastWinterByMonth({ months, feedingRows: [], needByDate: need });
    expect(rows.find(r => r.month === '2026-12').needKg).toBe(250);
    expect(rows.find(r => r.month === '2026-11').needKg).toBe(0);
  });
});

describe('#377 FED-13 scorecard', () => {
  const month = (m, start, end, savingsKg, countedDays) => ({ month: m, start, end, plannedKg: 100, eatenKg: 100 - savingsKg, savingsKg, countedDays });
  const summary = {
    period: { start: '2026-10-01', end: '2027-09-30' },
    seasonToDate: { plannedKg: 400, eatenKg: 350, savingsKg: 50, countedDays: 20 },
    months: [
      month('2026-10', '2026-10-01', '2026-10-31', 0, 0),
      month('2026-11', '2026-11-01', '2026-11-30', 10, 5),
      month('2026-12', '2026-12-01', '2026-12-31', -5, 6),
      month('2027-01', '2027-01-01', '2027-01-31', 40, 9),
    ],
  };
  const cost = { seasonToDate: { fedKg: 1000, fedCost: 120, savingsCost: 6 } };

  it('judges closed months with feed checks only; ties count as under; the open month is not judged', () => {
    const tie = { ...summary, months: [...summary.months.slice(0, 2), month('2026-12', '2026-12-01', '2026-12-31', 0, 3), summary.months[3]] };
    const sc = computeStoredForageScorecard({ summary: tie, cost, today: TODAY });
    expect(sc.monthsJudged).toBe(2);
    expect(sc.monthsUnderPlan).toBe(2);
    expect(sc.monthsNoChecks).toBe(1);
    const over = computeStoredForageScorecard({ summary, cost, today: TODAY });
    expect(over.monthsUnderPlan).toBe(1);
    expect(over.underMonths).toEqual(['2026-11']);
  });

  it('$ saved is the eaten-basis savings $; waste % = residual at close ÷ fed', () => {
    const sc = computeStoredForageScorecard({ summary, cost, today: TODAY, waste: { dmKg: 50, eventsClosed: 2 } });
    expect(sc.dollarsSaved).toBe(6);
    expect(sc.dollarsTone).toBe('green');
    expect(sc.wastePct).toBeCloseTo(5, 10);
    expect(computeStoredForageScorecard({ summary, cost, today: TODAY, waste: { dmKg: 0, eventsClosed: 0 } }).wastePct).toBeNull();
    expect(computeStoredForageScorecard({ summary, cost: { seasonToDate: { fedKg: null } }, today: TODAY, waste: { dmKg: 5, eventsClosed: 1 } }).wastePct).toBeNull();
    expect(computeStoredForageScorecard({ summary, cost: { seasonToDate: { savingsCost: -3 } }, today: TODAY }).dollarsTone).toBe('amber');
  });

  it('compares this season fed with last winter fed over the same dates', () => {
    const sc = computeStoredForageScorecard({
      summary, cost, today: TODAY,
      lastWinterSeason: { start: '2025-10-01', end: '2026-01-10', fedKg: 1200, fedCost: 135, eatenKg: null, eatenStatus: 'no_feed_checks' },
    });
    expect(sc.prior.fedDiffKg).toBe(-200);
    expect(sc.prior.lastEatenKg).toBeNull();
    expect(sc.prior.thisEatenKg).toBe(350);
  });
});

describe('#377 FED-14 Pf1 proposal', () => {
  it('one % line per month from fed ÷ need, rounded, capped at 100, skipping months with no need or unknown fed', () => {
    const lw = [
      { month: '2026-10', needKg: 0, fedKg: 0 },
      { month: '2026-11', needKg: 3750, fedKg: 0 },
      { month: '2026-12', needKg: 3875, fedKg: 800 },
      { month: '2027-01', needKg: 1000, fedKg: 1500 },
      { month: '2027-02', needKg: 1000, fedKg: null },
    ];
    const p = proposePlanFromLastSeason({ periodStart: '2026-10-15', periodEnd: '2027-02-28', lastWinter: lw });
    expect(p.lines).toEqual([
      { startDate: '2026-11-01', endDate: '2026-11-30', plannedPct: 0 },
      { startDate: '2026-12-01', endDate: '2026-12-31', plannedPct: 21 },
      { startDate: '2027-01-01', endDate: '2027-01-31', plannedPct: 100 },
    ]);
    expect(p.capped).toEqual(['2027-01']);
    expect(p.skipped).toEqual([{ month: '2026-10', reason: 'no_need' }, { month: '2027-02', reason: 'unknown_fed' }]);
  });
});

describe('#377 scorecard on the Feed card', () => {
  it('puts the shared run-rate panel inside the scorecard and drops it from the banner (one per screen)', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
    seedFarm();
    expect(scorecardHostsRunRate()).toBe(true);
    const card = renderCard();
    const sc = q(card, 'feed-scorecard');
    expect(q(sc, 'feed-run-rate-section')).not.toBeNull();
    expect(q(sc, 'feed-pace')).not.toBeNull();
    expect(card.querySelectorAll('[data-testid="feed-run-rate-section"]').length).toBe(1);
    expect(q(renderFeedDayGoalBanner(), 'feed-run-rate-section')).toBeNull();
  });

  it('keeps the run-rate panel in the banner when there is no plan', () => {
    seedBase(); seedHerd(); seedStock();
    expect(scorecardHostsRunRate()).toBe(false);
    expect(q(renderFeedDayGoalBanner(), 'feed-run-rate-section')).not.toBeNull();
    expect(q(renderCard(), 'feed-scorecard')).toBeNull();
  });

  it('shows last winter fed with $45/bale and "no feed checks" for its eaten, never 0', () => {
    seedFarm();
    seedHistory();
    seedMeasuredDay('2027-01-08', 0.25, 'a');
    const card = renderCard();
    const last = q(card, 'feed-scorecard-prior-last').textContent;
    expect(last).toContain('Eaten no feed checks');
    expect(last).toMatch(/Fed .*\(≈ \$135\)/);
    expect(q(card, 'feed-scorecard-prior-diff').textContent).toMatch(/less than last winter/);
    const dec = card.querySelector('[data-testid="feed-plan-month-row"][data-month="2026-12"]');
    expect(q(dec, 'feed-plan-month-lw-eaten').textContent).toBe('no feed checks');
    expect(q(dec, 'feed-plan-month-lw-fed').textContent).toContain('$90');
    expect(q(card, 'feed-plan-month-total')).not.toBeNull();
  });

  it('reports months under plan and $ saved', () => {
    seedFarm();
    seedMeasuredDay('2026-12-10', 0.25, 'dec'); // 100 kg vs 125 planned → under
    const card = renderCard();
    expect(q(card, 'feed-scorecard-months').textContent).toBe('1 of 1 closed months under plan · no feed checks in 2 closed months');
    expect(q(card, 'feed-scorecard-saved').textContent).toMatch(/^\$ saved: \$\d+$/);
    expect(q(card, 'feed-scorecard-waste').textContent).toMatch(/^Waste at close: /);
  });

  it('the run-rate pills also move the pace window', () => {
    seedFarm();
    seedMeasuredDay('2026-12-20', 2, 'old');
    seedMeasuredDay('2027-01-08', 0.25, 'a');
    const card = renderCard();
    expect(q(card, 'feed-pace-badge').dataset.tone).toBe('amber');
    q(card, 'feed-run-rate-pill-7').click();
    expect(document.querySelector('[data-testid="feed-pace-badge"]').dataset.tone).toBe('green');
    expect(document.querySelector('[data-testid="feed-pace"]').textContent).toContain('Pace · last 7 days');
  });

  it('imperial works on the scorecard and report', () => {
    seedFarm({ unitSystem: 'imperial' });
    seedHistory();
    const card = renderCard();
    expect(q(card, 'feed-scorecard-prior-last').textContent).toMatch(/lb/);
    const dec = card.querySelector('[data-testid="feed-plan-month-row"][data-month="2026-12"]');
    expect(q(dec, 'feed-plan-month-lw-fed').textContent).toMatch(/lb/);
  });
});

describe('#377 "Stored feed by month" in Reports', () => {
  it('Open in Reports picks the Stored feed tab', () => {
    seedFarm();
    const card = renderCard();
    q(card, 'feed-plan-report-open').click();
    expect(getReportsTab()).toBe('storedFeed');
    expect(globalThis.location.hash).toBe('#/reports/storedFeed');
  });

  it('the Reports tab renders the same table for the active farm plan', () => {
    seedFarm();
    seedHistory();
    setReportsTab('storedFeed');
    const screen = document.createElement('div');
    document.body.appendChild(screen);
    renderReportsScreen(screen);
    const table = q(screen, 'reports-stored-feed-table');
    expect(table).not.toBeNull();
    expect(table.querySelectorAll('[data-testid="feed-plan-month-row"]').length).toBe(12);
    expect(window.location.hash).toBe('#/reports/storedFeed'); // Reports hub Phase 0: pending tab opens the report route
    expect(q(screen, 'reports-back-link')).not.toBeNull();
  });

  it('shows an empty state with no plan', () => {
    seedBase();
    setReportsTab('storedFeed');
    const screen = document.createElement('div');
    renderReportsScreen(screen);
    expect(q(screen, 'reports-stored-feed-empty')).not.toBeNull();
  });
});

describe('#377 Pf1 Fill from last season', () => {
  it('proposes monthly % lines from last winter fed ÷ need and saves nothing until Save', () => {
    seedFarm();
    seedHistory();
    const p = proposeFromLastSeason(FARM, PERIOD.periodStart, PERIOD.periodEnd);
    const byMonth = Object.fromEntries(p.lines.map(l => [l.startDate.slice(0, 7), l.plannedPct]));
    // Nov 2025: need 125 × 30, nothing fed → 0%. Dec: 800 ÷ 3,875 → 21%. Jan: 400 ÷ 3,875 → 10%.
    expect(byMonth['2026-11']).toBe(0);
    expect(byMonth['2026-12']).toBe(21);
    expect(byMonth['2027-01']).toBe(10);
    expect(byMonth['2026-10']).toBeUndefined();
    expect(p.skipped.map(s => s.month)).toContain('2026-10');

    const before = getAll('storedFeedPlanRows').map(r => ({ ...r }));
    openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM);
    document.querySelector('[data-testid="feed-plan-fill-last-season"]').click();
    expect(document.querySelector('[data-testid="feed-plan-fill-done"]').textContent).toContain('Nothing is saved until you press Save');
    expect(document.querySelectorAll('[data-testid="feed-plan-line"]').length).toBe(p.lines.length);
    expect(getAll('storedFeedPlanRows')).toEqual(before);
    document.querySelector('[data-testid="feed-plan-save"]').click();
    const saved = getAll('storedFeedPlanRows');
    expect(saved.length).toBe(p.lines.length);
    // #516: a Pf1 % saves as an amount (21% × the 125 kg DM/day herd need); edited once 055 is released.
    const dec = saved.find(r => r.startDate === '2026-12-01');
    expect(dec.plannedPct).toBeNull();
    expect(dec.plannedKgDmPerDay).toBeCloseTo(0.21 * 125, 6);
    expect(dec.amountSource).toBe('edited'); // 055 is released (ceiling 55): a converted Pf1 % counts as edited
  });

  it('says there is nothing to fill with no history and no herd last season', () => {
    seedBase(); seedPlan(100);
    openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM);
    document.querySelector('[data-testid="feed-plan-fill-last-season"]').click();
    expect(document.querySelector('[data-testid="feed-plan-fill-none"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-testid="feed-plan-line"]').length).toBe(1);
  });

  it('event-window need counts too: herd on hand in Sep 2026 proposes a 0% September line with no history', () => {
    seedFarm();
    const p = proposeFromLastSeason(FARM, PERIOD.periodStart, PERIOD.periodEnd);
    expect(p.lines).toEqual([{ startDate: '2027-09-01', endDate: '2027-09-30', plannedPct: 0 }]);
  });
});
