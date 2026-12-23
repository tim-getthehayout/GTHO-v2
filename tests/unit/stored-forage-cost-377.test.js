/**
 * #377 slice 2a — $ beside DM (D5, FED-9), fed beside eaten (Bu3, FED-10) and
 * the pace badge (O, FED-11) on the Feed screen's stored-feed plan card.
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
  unitCost, costPerKgDm, batchDmPrice, onHandDmPrice, dollarsFor, fedRowKind, storedFedByDate, sumFed,
  fedDmPrice, computeStoredForageCost, paceTone, computeStoredForagePace, lastWinterFed,
  FALLBACK_COST_PER_BALE_THIS_SEASON, FALLBACK_COST_PER_BALE_LAST_SEASON,
} from '../../src/calcs/stored-forage-cost.js';
import { renderStoredFeedPlanCard, homeStoredFeedPlanTile, computeFarmPlanSummary } from '../../src/features/feed/stored-feed-plan-card.js';
import { formatDollars, priceText } from '../../src/features/feed/stored-forage-cost-block.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';

const OP = '00000000-0000-4000-8000-000000377d01';
const FARM = '00000000-0000-4000-8000-000000377d02';
const LOC = '00000000-0000-4000-8000-000000377d03';
const GRP = '00000000-0000-4000-8000-000000377d04';
const CLS = '00000000-0000-4000-8000-000000377d05';
const FT = '00000000-0000-4000-8000-000000377d06';
const PLAN = '00000000-0000-4000-8000-000000377d07';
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

beforeEach(() => {
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
  globalThis.localStorage?.removeItem('gtho_v2_feed_run_rate_days');
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('#377 slice 2a release gate', () => {
  it('runs at the released ceiling 66 with an empty held set, and registers FED-9 / FED-10 / FED-11', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(72);
    expect(HELD_SCHEMA_VERSIONS).toEqual([73, 74]);
    for (const name of ['FED-9', 'FED-10', 'FED-11']) expect(getCalcByName(name)?.category).toBe('feed');
  });
});

describe('#377 D5 cost per unit and $ per kg DM', () => {
  it('uses the recorded batch cost first, then $56/bale this season and $45/bale last season', () => {
    expect(unitCost({ costPerUnit: 70, unit: 'bale' })).toEqual({ perUnit: 70, source: 'recorded' });
    expect(unitCost({ costPerUnit: 0, unit: 'bale' })).toEqual({ perUnit: 0, source: 'recorded' });
    expect(unitCost({ costPerUnit: null, unit: 'Bale' })).toEqual({ perUnit: 56, source: 'fallback' });
    expect(unitCost({ unit: 'bale' }, FALLBACK_COST_PER_BALE_LAST_SEASON)).toEqual({ perUnit: 45, source: 'fallback' });
    expect(FALLBACK_COST_PER_BALE_THIS_SEASON).toBe(56);
  });

  it('leaves a non-bale batch with no recorded cost unpriced', () => {
    expect(unitCost({ costPerUnit: null, unit: 'ton' })).toEqual({ perUnit: null, source: null });
    expect(unitCost({ costPerUnit: null, unit: 'sq bale' })).toEqual({ perUnit: null, source: null });
  });

  it('$/kg DM = cost per unit ÷ (kg per unit × DM%); unknown weight or DM gives no $', () => {
    expect(costPerKgDm(56, 500, 80)).toBeCloseTo(0.14, 10);
    expect(costPerKgDm(56, null, 80)).toBeNull();
    expect(costPerKgDm(56, 500, null)).toBeNull();
    expect(costPerKgDm(56, 0, 80)).toBeNull();
    expect(costPerKgDm(null, 500, 80)).toBeNull();
    expect(batchDmPrice({ unit: 'bale', weightPerUnitKg: 500, dmPct: null, feedTypeId: 'none' }, []).perKgDm).toBeNull();
    // Feed type default DM% fills a missing batch DM% (same rule as FED-8), not a stand-in.
    expect(batchDmPrice({ unit: 'bale', weightPerUnitKg: 500, feedTypeId: FT }, [{ id: FT, dmPct: 80 }]).perKgDm).toBeCloseTo(0.14, 10);
    expect(dollarsFor(100, null)).toBeNull();
    expect(dollarsFor(100, 0.14)).toBeCloseTo(14, 10);
  });

  it('on-hand $/kg DM is DM-weighted over stocked live batches and unknown if any stocked batch is unpriced', () => {
    const b = (id, extra) => ({ id, unit: 'bale', remaining: 10, weightPerUnitKg: 500, dmPct: 80, archived: false, ...extra });
    const p = onHandDmPrice({ batches: [b('a', { costPerUnit: 40 }), b('b', { costPerUnit: null }), b('gone', { remaining: 0, unit: 'ton' })] });
    expect(p.perKgDm).toBeCloseTo((10 * 40 + 10 * 56) / (20 * BALE_DM), 10);
    expect(p.usesFallback).toBe(true);
    const none = onHandDmPrice({ batches: [b('a', { costPerUnit: 40 }), b('t', { unit: 'ton', costPerUnit: null })] });
    expect(none.perKgDm).toBeNull();
    expect(none.unpricedBatchIds).toEqual(['t']);
    expect(onHandDmPrice({ batches: [b('x', { archived: true, costPerUnit: 40 })] }).perKgDm).toBeNull();
  });
});

describe('#377 Bu3 fed = deliveries − returns, carries ignored', () => {
  const batches = [
    { id: 'b1', unit: 'bale', weightPerUnitKg: 500, dmPct: 80, costPerUnit: 40 },
    { id: 'b2', unit: 'ton', weightPerUnitKg: 907, dmPct: 85, costPerUnit: null },
  ];
  const row = (id, extra) => ({ id, date: '2027-01-02', quantity: 2, ...extra });

  it('classifies rows', () => {
    expect(fedRowKind(row('a', { kind: 'inventory_feeding', entryType: 'delivery', batchId: 'b1' }))).toBe('delivery');
    expect(fedRowKind(row('b', { kind: null, entryType: 'delivery', batchId: 'b1' }))).toBe('delivery');
    expect(fedRowKind(row('c', { kind: null, entryType: 'delivery', batchId: 'b1', sourceEventId: 'ev0' }))).toBeNull();
    expect(fedRowKind(row('d', { kind: 'pool_carry', entryType: 'delivery' }))).toBeNull();
    expect(fedRowKind(row('e', { kind: 'pool_removal', entryType: 'removal', destinationType: 'event' }))).toBeNull();
    expect(fedRowKind(row('f', { kind: 'pool_removal', entryType: 'removal', destinationType: 'batch', returnBatchId: 'b1' }))).toBe('return');
    expect(fedRowKind(row('g', { kind: null, entryType: 'removal', destinationType: 'batch', batchId: 'b1' }))).toBe('return');
    expect(fedRowKind(row('h', { kind: null, entryType: 'removal', destinationType: 'event', batchId: 'b1' }))).toBeNull();
  });

  it('nets returns off deliveries by feeding date and prices from the batch', () => {
    const entries = [
      row('d1', { kind: 'inventory_feeding', entryType: 'delivery', batchId: 'b1', ...haySnap, quantity: 3 }),
      row('legacy', { kind: null, entryType: 'delivery', batchId: 'b1', date: '2027-01-03', quantity: 1 }),
      row('carry', { kind: 'pool_carry', entryType: 'delivery', ...haySnap, quantity: 9 }),
      row('away', { kind: 'pool_removal', entryType: 'removal', destinationType: 'event', ...haySnap, quantity: 9 }),
      row('ret', { kind: 'pool_removal', entryType: 'removal', destinationType: 'batch', returnBatchId: 'b1', ...haySnap, quantity: 1 }),
      row('before', { kind: 'inventory_feeding', entryType: 'delivery', batchId: 'b1', ...haySnap, date: '2026-09-30' }),
      row('future', { kind: 'inventory_feeding', entryType: 'delivery', batchId: 'b1', ...haySnap, date: '2027-02-01' }),
    ];
    const byDate = storedFedByDate({ entries, batches, from: '2026-10-01', to: '2027-09-30', today: TODAY });
    expect([...byDate.keys()].sort()).toEqual(['2027-01-02', '2027-01-03']);
    expect(byDate.get('2027-01-02').dmKg).toBeCloseTo((3 - 1) * BALE_DM, 6);
    expect(byDate.get('2027-01-03').dmKg).toBeCloseTo(BALE_DM, 6);
    const total = sumFed(byDate, '2026-10-01', TODAY);
    expect(total.dmKg).toBeCloseTo(3 * BALE_DM, 6);
    expect(total.cost).toBeCloseTo(3 * 40, 6);
    expect(total.usesFallback).toBe(false);
    expect(fedDmPrice(total)).toBeCloseTo(0.1, 10);
  });

  it('a feeding with unknown weight or DM makes fed unknown, never a stand-in', () => {
    const entries = [
      row('ok', { kind: 'inventory_feeding', entryType: 'delivery', batchId: 'b1', ...haySnap }),
      row('bad', { kind: 'inventory_feeding', entryType: 'delivery', batchId: 'b1', ...haySnap, dmPctSnapshot: null }),
    ];
    const total = sumFed(storedFedByDate({ entries, batches, from: '2026-10-01', to: TODAY }), null, null);
    expect(total.dmKg).toBeNull();
    expect(total.cost).toBeNull();
    expect(total.unknownRows).toBe(1);
  });

  it('reports unpriced fed DM beside the priced $', () => {
    const entries = [
      row('bale', { kind: 'inventory_feeding', entryType: 'delivery', batchId: 'b1', ...haySnap, quantity: 1 }),
      row('ton', { kind: 'inventory_feeding', entryType: 'delivery', batchId: 'b2', feedTypeId: FT, unitSnapshot: 'ton', weightPerUnitKgSnapshot: 907, dmPctSnapshot: 85, quantity: 1 }),
    ];
    const total = sumFed(storedFedByDate({ entries, batches, from: '2026-10-01', to: TODAY }), null, null);
    expect(total.cost).toBeCloseTo(40, 6);
    expect(total.unpricedDmKg).toBeCloseTo(907 * 0.85, 6);
    expect(fedDmPrice(total)).toBeCloseTo(0.1, 10);
    const onlyTon = sumFed(storedFedByDate({ entries: [entries[1]], batches, from: '2026-10-01', to: TODAY }), null, null);
    expect(onlyTon.cost).toBeNull();
  });

  it('a batchless delivery in round bales uses the $56 fallback', () => {
    const total = sumFed(storedFedByDate({ entries: [row('x', { kind: 'inventory_feeding', entryType: 'delivery', ...haySnap, quantity: 1 })], batches: [], from: '2026-10-01', to: TODAY }));
    expect(total.cost).toBeCloseTo(56, 6);
    expect(total.usesFallback).toBe(true);
  });
});

describe('#377 FED-9 $ on the summary', () => {
  const summary = {
    period: { start: PERIOD.periodStart, end: PERIOD.periodEnd },
    seasonToDate: { plannedKg: 1000, eatenKg: 800, savingsKg: 200, countedDays: 8, tone: 'green' },
    thisMonth: { plannedKg: 250, eatenKg: 300, savingsKg: -50, countedDays: 2, tone: 'amber' },
    months: [
      { month: '2026-12', start: '2026-12-01', end: '2026-12-31', plannedKg: 750, eatenKg: 500, savingsKg: 250, countedDays: 6 },
      { month: '2027-01', start: '2027-01-01', end: '2027-01-31', plannedKg: 250, eatenKg: 300, savingsKg: -50, countedDays: 2 },
      { month: '2027-02', start: '2027-02-01', end: '2027-02-28', plannedKg: 0, eatenKg: 0, savingsKg: 0, countedDays: 0 },
    ],
  };
  const fed = new Map([
    ['2026-12-05', { dmKg: 400, cost: 40, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 0 }],
    ['2027-01-02', { dmKg: 400, cost: 56, unpricedDmKg: 0, unknownRows: 0, fallbackDmKg: 400 }],
  ]);

  it('prices eaten and savings at the season fed $/kg DM; savings stays on eaten', () => {
    const c = computeStoredForageCost({ summary, fedByDate: fed, today: TODAY });
    expect(c.priceSource).toBe('fed');
    expect(c.perKgDm).toBeCloseTo(96 / 800, 10);
    expect(c.usesFallback).toBe(true);
    expect(c.seasonToDate.eatenCost).toBeCloseTo(800 * 0.12, 6);
    expect(c.seasonToDate.savingsCost).toBeCloseTo(200 * 0.12, 6);
    expect(c.seasonToDate.fedKg).toBe(800);
    expect(c.seasonToDate.fedCost).toBe(96);
    expect(c.thisMonth.fedKg).toBe(400);
    expect(c.thisMonth.savingsCost).toBeCloseTo(-50 * 0.12, 6);
    expect(c.months.map(m => m.fedKg)).toEqual([400, 400, 0]);
    expect(c.months[2].eatenCost).toBeNull();
  });

  it('falls back to the on-hand $/kg DM, else no $', () => {
    const c = computeStoredForageCost({ summary, fedByDate: new Map(), today: TODAY, onHandPrice: { perKgDm: 0.1, usesFallback: false } });
    expect(c.priceSource).toBe('on_hand');
    expect(c.seasonToDate.eatenCost).toBeCloseTo(80, 6);
    const none = computeStoredForageCost({ summary, fedByDate: new Map(), today: TODAY });
    expect(none.perKgDm).toBeNull();
    expect(none.seasonToDate.eatenCost).toBeNull();
    expect(none.seasonToDate.savingsCost).toBeNull();
  });

  it('forecast $ = |forecast kg| × on-hand $/kg DM, unknown when the stack is unpriced', () => {
    const forecast = { status: 'ok', forecastKg: -2000 };
    expect(computeStoredForageCost({ summary, fedByDate: fed, today: TODAY, forecast, onHandPrice: { perKgDm: 0.1 } }).forecastCost).toBeCloseTo(200, 6);
    expect(computeStoredForageCost({ summary, fedByDate: fed, today: TODAY, forecast, onHandPrice: { perKgDm: null } }).forecastCost).toBeNull();
    expect(computeStoredForageCost({ summary, fedByDate: fed, today: TODAY, forecast: { status: 'hidden' }, onHandPrice: { perKgDm: 0.1 } }).forecastCost).toBeNull();
  });
});

describe('#377 O pace badge', () => {
  it('tone bands on the rounded %: ≤95 green, 96–105 neutral, >105 amber', () => {
    expect(paceTone(80)).toBe('green');
    expect(paceTone(95)).toBe('green');
    expect(paceTone(95.4)).toBe('green');
    expect(paceTone(95.5)).toBe('neutral');
    expect(paceTone(105)).toBe('neutral');
    expect(paceTone(105.4)).toBe('neutral');
    expect(paceTone(105.5)).toBe('amber');
    expect(paceTone(null)).toBe('none');
  });

  const plan = { periodStart: '2026-10-01', periodEnd: '2027-09-30' };
  const rows = [{ startDate: '2026-10-01', endDate: '2027-09-30', plannedPct: 100 }];
  const eaten = new Map([
    ['2027-01-09', { eatenKg: 110, needKg: 125, counted: true }],
    ['2027-01-10', { eatenKg: 115, needKg: 125, counted: true }],
    ['2026-12-01', { eatenKg: 500, needKg: 125, counted: true }],
  ]);
  const fed = new Map([['2027-01-08', { dmKg: 700, cost: 0, unpricedDmKg: 700, unknownRows: 0, fallbackDmKg: 0 }]]);

  it('compares eaten/day with planned/day on measured days in the window; fed/day over window days', () => {
    const p = computeStoredForagePace({ plan, rows, eatenByDate: eaten, fedByDate: fed, today: TODAY, days: 7 });
    expect(p.status).toBe('ok');
    expect(p.start).toBe('2027-01-04');
    expect(p.windowDays).toBe(7);
    expect(p.countedDays).toBe(2);
    expect(p.eatenPerDayKg).toBeCloseTo(112.5, 6);
    expect(p.plannedPerDayKg).toBeCloseTo(125, 6);
    expect(p.pct).toBeCloseTo(90, 6);
    expect(p.tone).toBe('green');
    expect(p.fedPerDayKg).toBeCloseTo(100, 6);
  });

  it('a longer window takes in more measured days', () => {
    const p = computeStoredForagePace({ plan, rows, eatenByDate: eaten, fedByDate: fed, today: TODAY, days: 60 });
    expect(p.countedDays).toBe(3);
    expect(p.tone).toBe('amber');
  });

  it('clips the window to the period start', () => {
    const p = computeStoredForagePace({ plan, rows, eatenByDate: new Map(), today: '2026-10-05', days: 30 });
    expect(p.start).toBe('2026-10-01');
    expect(p.windowDays).toBe(5);
  });

  it('no measured days → no badge colour ("no feed checks"); nothing planned → no %', () => {
    const none = computeStoredForagePace({ plan, rows, eatenByDate: new Map(), today: TODAY, days: 7 });
    expect(none).toMatchObject({ status: 'no_checks', pct: null, tone: 'none' });
    const zero = computeStoredForagePace({ plan, rows: [], eatenByDate: eaten, today: TODAY, days: 7 });
    expect(zero).toMatchObject({ status: 'nothing_planned', pct: null, tone: 'none' });
    expect(computeStoredForagePace({ plan, rows, today: '2026-09-01' }).status).toBe('not_started');
  });
});

describe('#377 last winter is fed only', () => {
  it('prices round bales at $45 and reports eaten as "no feed checks", not 0', () => {
    const r = lastWinterFed({ feedingRows: [
      { date: '2025-12-01', quantity: 2, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 },
      { date: '2025-12-02', quantity: 1, unitSnapshot: 'ton', weightPerUnitKgSnapshot: 907, dmPctSnapshot: 90 },
      { date: '2024-12-02', quantity: 9, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 },
    ], from: '2025-10-01', to: '2026-03-31' });
    expect(r.fedKg).toBeCloseTo(2 * BALE_DM + 907 * 0.9, 6);
    expect(r.fedCost).toBeCloseTo(90, 6);
    expect(r.unpricedDmKg).toBeCloseTo(907 * 0.9, 6);
    expect(r.eatenKg).toBeNull();
    expect(r.eatenStatus).toBe('no_feed_checks');
  });
});

describe('#377 plan card: $, fed beside eaten, pace badge', () => {
  function seedFarm({ unitSystem = 'metric', pct = 100 } = {}) {
    seedBase(unitSystem);
    seedHerd();
    seedPlan(pct);
    seedStock();
  }

  it('shows eaten and fed side by side with $, and savings $ stays on eaten', () => {
    seedFarm();
    seedMeasuredDay('2027-01-08', 0.25, 'a');
    seedMeasuredDay('2027-01-09', 0.25, 'b');
    const data = computeFarmPlanSummary(FARM, TODAY);
    const s = data.summary.seasonToDate;
    expect(s.countedDays).toBeGreaterThan(0);
    // Batchless round-bale feedings: $56 fallback = $0.14/kg DM.
    expect(data.cost.priceSource).toBe('fed');
    expect(data.cost.perKgDm).toBeCloseTo(0.14, 10);
    expect(data.cost.seasonToDate.fedKg).toBeCloseTo(0.5 * BALE_DM, 6);
    expect(data.cost.seasonToDate.savingsCost).toBeCloseTo(s.savingsKg * 0.14, 6);
    const card = renderCard();
    expect(q(card, 'feed-plan-season-eaten').textContent).toMatch(/Eaten: .*\(≈ \$\d+\)/);
    expect(q(card, 'feed-plan-season-fed').textContent).toMatch(/^Fed: .*\(≈ \$28\)$/);
    expect(q(card, 'feed-plan-season-savings').textContent).toMatch(/Savings: .*\(≈ .*\$\d+\)/);
    expect(q(card, 'feed-plan-price').textContent).toContain('$0.140/kg DM');
    expect(q(card, 'feed-plan-price').textContent).toContain('$56/bale');
    const head = [...card.querySelectorAll('[data-testid="feed-plan-month-table"] th')].map(th => th.textContent);
    // #377 slice 2b adds the last-winter columns to the by-month report.
    expect(head).toEqual(['Month', 'Planned', 'Eaten', 'Fed', 'Savings', 'Last winter eaten', 'Last winter fed']);
  });

  it('pace badge is green under plan, with the fed rate beside it uncoloured', () => {
    seedFarm();
    seedMeasuredDay('2027-01-08', 0.25, 'a'); // 100 kg DM vs 125 planned → 80%
    const card = renderCard();
    const badge = q(card, 'feed-pace-badge');
    expect(badge.dataset.tone).toBe('green');
    expect(badge.textContent).toMatch(/Eaten \d+% of plan/);
    expect(q(card, 'feed-pace-fed').textContent).toMatch(/Fed .*\/day/);
    expect(q(card, 'feed-pace-fed').getAttribute('style') ?? '').not.toContain('color');
    // #377 slice 2b: inside the scorecard the run-rate panel's pills drive the pace window.
    expect(q(card, 'feed-pace-pill-30')).toBeNull();
    expect(q(q(card, 'feed-scorecard'), 'feed-run-rate-pill-30').getAttribute('aria-pressed')).toBe('true');
  });

  it('pace badge is amber over plan, and the pills change the window', () => {
    seedFarm();
    seedMeasuredDay('2026-12-20', 2, 'old'); // 800 kg DM, outside 7 days
    seedMeasuredDay('2027-01-08', 0.25, 'a');
    const card = renderCard();
    expect(q(card, 'feed-pace-badge').dataset.tone).toBe('amber');
    q(card, 'feed-run-rate-pill-7').click();
    const after = document.querySelector('[data-testid="feed-pace"]');
    expect(after.querySelector('[data-testid="feed-pace-badge"]').dataset.tone).toBe('green');
    expect(document.querySelector('[data-testid="feed-run-rate-pill-7"]').getAttribute('aria-pressed')).toBe('true');
  });

  it('no feed checks in the window shows a plain note, not 0%', () => {
    seedFarm();
    const card = renderCard();
    expect(q(card, 'feed-pace-badge').dataset.tone).toBe('none');
    expect(q(card, 'feed-pace-badge').textContent).toBe('No feed checks in the last 30 days');
  });

  it('adds $ to the forecast line from the stack on hand', () => {
    seedFarm();
    const card = renderCard();
    expect(q(card, 'feed-forecast-headline')).not.toBeNull();
    expect(q(card, 'feed-forecast-cost').textContent).toMatch(/^≈ \$[\d,]+ of hay (to spare|short)$/);
  });

  it('a stocked batch with no price gives no forecast $', () => {
    seedFarm();
    mergeRemote('batches', [{ ...getAll('batches')[0], unit: 'ton', costPerUnit: null }]);
    const card = renderCard();
    expect(q(card, 'feed-forecast-cost')).toBeNull();
  });

  it('imperial shows the price per lb DM', () => {
    seedFarm({ unitSystem: 'imperial' });
    seedMeasuredDay('2027-01-08', 0.25, 'a');
    const card = renderCard();
    expect(q(card, 'feed-plan-price').textContent).toContain('/lb DM');
    expect(priceText(0.14, 'imperial')).toBe('$0.064/lb DM');
    expect(priceText(0.14, 'metric')).toBe('$0.140/kg DM');
  });

  it('leaves the Home tile on eaten as #436 shipped it', () => {
    seedFarm();
    seedMeasuredDay('2027-01-08', 0.25, 'a');
    const tile = homeStoredFeedPlanTile('metric');
    expect(tile.title).toMatch(/^Planned: .* · Eaten: [^·]*$/);
    expect(tile.title).not.toContain('Fed');
    expect(tile.title).not.toContain('$');
  });

  it('formats whole dollars with a true minus', () => {
    expect(formatDollars(1234.4)).toBe('$1,234');
    expect(formatDollars(-56)).toBe('\u2212$56');
    expect(formatDollars(null)).toBeNull();
  });
});
