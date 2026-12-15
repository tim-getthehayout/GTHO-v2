/**
 * @file Calendar primitives part B (CALC_PRIMITIVES_FRAMEWORK_2026-12-10.md §3 S1/S8, §7 part B, §8):
 * the date-only calcs run on primitives/time.js (addDays, calendarDaysBetween, eachDate,
 * localDateOf), ANI-3 keeps a spring-crossing span whole, timestamps read as farm-local dates,
 * and Reports → Season AUDs are the Locations AU-days for the Locations window.
 * Synthetic ids only.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import {
  computeLocationMetrics, filterMetricLocations, defaultMetricWindow,
} from '../../src/features/events/rotation-calendar/location-metrics.js';
import { homeDmiCtxFromStore } from '../../src/features/dashboard/home-dmi.js';
import { resetCalendarState } from '../../src/features/events/calendar-state.js';
import { renderReportsScreen } from '../../src/features/reports/index.js';
import { setReportsTab } from '../../src/features/reports/report-tab-state.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { setDefaultZone, _resetTimeModule } from '../../src/calcs/primitives/time.js';
import { calendarDateOf, calendarDaysSince } from '../../src/calcs/lactation.js';
import { localDateOf as milkLocalDateOf } from '../../src/features/milk/milk-calcs.js';
import { localMidnightIso } from '../../src/features/connector/client/review.js';
import { periodDays } from '../../src/calcs/budget-period.js';
import { daysSince, addDaysToDateOnly } from '../../src/calcs/bull-exposure.js';
import { daysBetweenInclusive } from '../../src/utils/date-utils.js';
import { historyDatesInclusive, dateRuns } from '../../src/calcs/winter-history.js';
import { readinessConfidence, formatReadinessDate } from '../../src/features/events/rotation-calendar/readiness.js';

beforeAll(() => setLocale('en', enLocale));
afterEach(() => _resetTimeModule());

describe('ANI-3 weaning date: one calendar frame (folds the spring DST day-early bug)', () => {
  const ani3 = (birthDate, weaningAgeDays) => getCalcByName('ANI-3').fn({ birthDate, weaningAgeDays });
  it('spring-crossing spans land on the right day; others unchanged', () => {
    expect(ani3('2026-01-01', 100)).toBe('2026-04-11');
    expect(ani3('2026-02-15', 60)).toBe('2026-04-16');
    expect(ani3('2026-06-01', 100)).toBe('2026-09-09');
    expect(ani3('2026-06-01', 160)).toBe('2026-11-08');
  });
  it('the registry example still holds and the calc lists time.calendar', () => {
    const c = getCalcByName('ANI-3');
    expect(c.fn(c.example.inputs)).toBe(c.example.output);
    expect(c.primitives).toEqual(['time.calendar']);
  });
});

describe('timestamps read as farm-local calendar dates (S1), not device-local', () => {
  // 03:00 UTC on Mar 5 is Mar 4 evening in New York and Mar 5 afternoon in Sydney.
  const STAMP = '2026-03-05T03:00:00Z';
  it('REC-1 starts the window from the farm-local close date', () => {
    const rec1 = (o) => getCalcByName('REC-1').fn({ observedAt: o, recoveryMinDays: 21, recoveryMaxDays: 35 });
    setDefaultZone('America/New_York');
    expect(rec1(STAMP)).toEqual({ earliestReturn: '2026-03-25', windowCloses: '2026-04-08' });
    setDefaultZone('Australia/Sydney');
    expect(rec1(STAMP)).toEqual({ earliestReturn: '2026-03-26', windowCloses: '2026-04-09' });
    expect(rec1('2026-03-05')).toEqual({ earliestReturn: '2026-03-26', windowCloses: '2026-04-09' });
  });
  it('lactation and milk dates follow the farm zone', () => {
    setDefaultZone('America/New_York');
    expect(calendarDateOf(STAMP)).toBe('2026-03-04');
    expect(milkLocalDateOf(STAMP)).toBe('2026-03-04');
    expect(calendarDaysSince(STAMP, '2026-03-10')).toBe(6);
    setDefaultZone('Australia/Sydney');
    expect(calendarDateOf(STAMP)).toBe('2026-03-05');
    expect(milkLocalDateOf(STAMP)).toBe('2026-03-05');
    expect(calendarDaysSince(STAMP, '2026-03-10')).toBe(5);
    expect(calendarDateOf('2026-03-05')).toBe('2026-03-05');
    expect(milkLocalDateOf('not a date')).toBeNull();
  });
});

describe('date-only counts on the calendar primitives (same numbers, DST-proof)', () => {
  it('budget period days are inclusive and count a leap day', () => {
    expect(periodDays({ start: '2026-10-01', end: '2027-09-30' })).toBe(365);
    expect(periodDays({ start: '2027-10-01', end: '2028-09-30' })).toBe(366);
    expect(periodDays({ start: '2026-03-08', end: '2026-03-08' })).toBe(1);
  });
  it('bull exposure day math across the spring change', () => {
    expect(daysSince('2026-03-01', '2026-03-15')).toBe(14);
    expect(daysSince('2026-03-15', '2026-03-01')).toBe(-14);
    expect(addDaysToDateOnly('2026-03-01', 283)).toBe('2026-12-09');
    expect(addDaysToDateOnly('2026-03-07T23:30:00Z', 1)).toBe('2026-03-08');
    expect(addDaysToDateOnly('nope', 1)).toBeNull();
  });
  it('daysBetweenInclusive keeps its inclusive count (Mar 4–9 = 6)', () => {
    expect(daysBetweenInclusive('2026-03-04', '2026-03-09')).toBe(6);
    expect(daysBetweenInclusive('2026-10-30', '2026-11-03')).toBe(5);
    expect(daysBetweenInclusive(new Date('2026-03-04T00:00:00Z'), '2026-03-04')).toBe(1);
    expect(daysBetweenInclusive('bad', '2026-03-04')).toBeNaN();
  });
  it('FOR-6 and FED-2 count calendar days', () => {
    const for6 = getCalcByName('FOR-6');
    expect(for6.fn(for6.example.inputs)).toEqual(for6.example.output);
    const spring = for6.fn({ ...for6.example.inputs, observedAt: '2026-03-01', targetDate: '2026-03-22' });
    expect(spring).toEqual(for6.fn({ ...for6.example.inputs, observedAt: '2026-06-01', targetDate: '2026-06-22' }));
    expect(for6.fn({ ...for6.example.inputs, observedAt: '2026-03-10', targetDate: '2026-03-09' }).forecastDmKg).toBe(0);
    const fed2 = getCalcByName('FED-2');
    expect(fed2.fn(fed2.example.inputs)).toBe(fed2.example.output);
    const entries = [{ qtyKg: 100, dmPct: 50, entryDate: '2026-03-08' }, { qtyKg: 100, dmPct: 50, entryDate: '2026-03-09' }];
    expect(fed2.fn({ entries, cutoffDate: '2026-03-08' })).toBe(50);
    expect(fed2.fn({ entries, cutoffDate: '2026-03-07' })).toBe(0);
  });
  it('winter history walks and runs', () => {
    expect(historyDatesInclusive('2026-03-07', '2026-03-10')).toEqual(['2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10']);
    expect(historyDatesInclusive('2026-03-10', '2026-03-07')).toEqual([]);
    expect(dateRuns(['2026-03-08', '2026-03-07', '2026-03-10', '2026-02-28', '2026-03-01'])).toEqual([
      { start: '2026-02-28', end: '2026-03-01', days: 2 },
      { start: '2026-03-07', end: '2026-03-08', days: 2 },
      { start: '2026-03-10', end: '2026-03-10', days: 1 },
    ]);
  });
  it('readiness confidence midpoint and label date', () => {
    expect(readinessConfidence('2026-03-10', '2026-03-05', '2026-03-15')).toBe('mid');
    expect(readinessConfidence('2026-03-11', '2026-03-05', '2026-03-15')).toBe('max');
    expect(readinessConfidence('2026-03-04', '2026-03-05', '2026-03-15')).toBe('min');
    expect(readinessConfidence('2026-03-16', '2026-03-05', '2026-03-15')).toBe('past_max');
    expect(formatReadinessDate('2026-03-08')).toMatch(/Mar\s*8/);
    expect(formatReadinessDate('2026-11-01T00:00:00Z')).toMatch(/Nov\s*1\b/);
  });
  it('connector review bounds are zoned local midnights', () => {
    expect(localMidnightIso('2026-03-08', 'America/New_York')).toBe('2026-03-08T05:00:00.000Z');
    expect(localMidnightIso('2026-03-08', 'America/New_York', 1)).toBe('2026-03-09T04:00:00.000Z');
    expect(localMidnightIso('2026-03-31', 'Australia/Sydney', -30)).toBe('2026-02-28T13:00:00.000Z');
    expect(localMidnightIso('2026-07-01', 'UTC')).toBe('2026-07-01T00:00:00.000Z');
  });
});

// ---------------------------------------------------------------------------
// Reports → Season AUDs = Locations AU-days (brief §8 part B).
// ---------------------------------------------------------------------------

const TODAY = '2026-07-15';
const ok = () => ({ valid: true, errors: [] });
const put = (type, rec) => add(type, rec, ok, r => r, type);

function seedSeason() {
  _reset();
  localStorage.clear();
  resetCalendarState();
  window.history.replaceState(null, '', '#/reports');
  document.body.innerHTML = '';
  put('operations', { id: 'op', name: 'Op', unitSystem: 'imperial' });
  put('farms', { id: 'farm', operationId: 'op', name: 'Farm' });
  put('farmSettings', { id: 'fs', farmId: 'farm', operationId: 'op', seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 11, seasonEndDay: 30 });
  put('locations', { id: 'Big', operationId: 'op', farmId: 'farm', name: 'Big', type: 'land', landUse: 'pasture', areaHectares: 6 });
  put('locations', { id: 'Small', operationId: 'op', farmId: 'farm', name: 'Small', type: 'land', landUse: 'pasture', areaHectares: 2 });
  put('locations', { id: 'Idle', operationId: 'op', farmId: 'farm', name: 'Idle', type: 'land', landUse: 'pasture', areaHectares: 1 });
  put('groups', { id: 'g1', operationId: 'op', name: 'Cows' });
  put('animalClasses', { id: 'ac1', operationId: 'op', species: 'beef_cattle', dmiPct: 2.5, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136 });
  for (let i = 0; i < 10; i++) {
    put('animals', { id: 'a' + i, operationId: 'op', classId: 'ac1', archived: false, status: 'active' });
    put('animalGroupMemberships', { id: 'ma' + i, operationId: 'op', animalId: 'a' + i, groupId: 'g1', dateJoined: '2025-01-01', dateLeft: null });
    put('animalWeightRecords', { id: 'wa' + i, operationId: 'op', animalId: 'a' + i, weightKg: 453.6, recordedAt: '2025-01-01' });
  }
  // Untimed Mar 4 → Mar 9 across the spring change, two paddocks 6 ha + 2 ha: 10 AU × 5.0 d.
  put('events', { id: 'ev1', operationId: 'op', farmId: 'farm', dateOut: '2026-03-09' });
  put('eventPaddockWindows', { id: 'pwB', operationId: 'op', eventId: 'ev1', locationId: 'Big', dateOpened: '2026-03-04', dateClosed: '2026-03-09', areaPct: 100 });
  put('eventPaddockWindows', { id: 'pwS', operationId: 'op', eventId: 'ev1', locationId: 'Small', dateOpened: '2026-03-04', dateClosed: '2026-03-09', areaPct: 100 });
  put('eventGroupWindows', { id: 'gw1', operationId: 'op', eventId: 'ev1', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2026-03-04', dateLeft: '2026-03-09', headCount: 10, avgWeightKg: 453.6 });
  // Last year (outside the Locations season window): not counted.
  put('events', { id: 'evOld', operationId: 'op', farmId: 'farm', dateOut: '2025-06-10' });
  put('eventPaddockWindows', { id: 'pwO', operationId: 'op', eventId: 'evOld', locationId: 'Small', dateOpened: '2025-06-01', dateClosed: '2025-06-10', areaPct: 100 });
  put('eventGroupWindows', { id: 'gwO', operationId: 'op', eventId: 'evOld', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2025-06-01', dateLeft: '2025-06-10', headCount: 10, avgWeightKg: 453.6 });
}

function renderSeason() {
  setReportsTab('season');
  const root = document.createElement('div');
  document.body.appendChild(root);
  renderReportsScreen(root);
  return root;
}

const shownAuds = (root, id) => root.querySelector('[data-testid="reports-season-auds-' + id + '"]')?.textContent ?? null;

describe('Reports → Season AUDs on the Locations basis', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-15T12:00:00'));
    vi.stubGlobal('requestAnimationFrame', () => 0);
    setDefaultZone('America/New_York');
    seedSeason();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('AU × presence days × area share (37.5 / 12.5), not head × inclusive days ÷ N (30 / 30)', () => {
    const root = renderSeason();
    expect(shownAuds(root, 'Big')).toBe('Big37.5 AUDs');
    expect(shownAuds(root, 'Small')).toBe('Small12.5 AUDs');
    expect(shownAuds(root, 'Idle')).toBe('Idle0.0 AUDs');
  });

  it('every card equals the Locations row for the same window, with the period shown', () => {
    const ctx = homeDmiCtxFromStore();
    const def = defaultMetricWindow(TODAY, ctx.farmSettings);
    const rows = filterMetricLocations(ctx.locations, ctx.farmSettings)
      .map(loc => computeLocationMetrics(loc, { ...ctx, windowStart: def.start, windowEnd: def.end, today: TODAY }));
    const root = renderSeason();
    expect(rows.length).toBe(3);
    for (const r of rows) expect(shownAuds(root, r.locationId)).toBe(r.locationName + r.auds.toFixed(1) + ' AUDs');
    const period = root.querySelector('[data-testid="reports-season-auds-period"]');
    expect(period.dataset).toMatchObject({ windowStart: def.start, windowEnd: def.end });
    expect(period.textContent).toMatch(/^Period: /);
  });

  it('OI-0343: forage AUDs — the definition line, and a known sum marked " (partial)" when hay was never measured', () => {
    // Hay fed on Mar 7 with no bale weight → Mar 7–9 are hay-unknown (§13.11: a missing weight, not a missing check), left out.
    put('eventFeedEntries', {
      id: 'fe1', operationId: 'op', eventId: 'ev1', locationId: 'Big', date: '2026-03-07', time: '08:00', quantity: 1,
      weightPerUnitKgSnapshot: null, dmPctSnapshot: 80, kind: 'inventory_feeding', feedTypeId: 'hay', batchId: 'b1',
    });
    const root = renderSeason();
    expect(root.querySelector('[data-testid="reports-season-auds-definition"]').textContent)
      .toBe('Animal-unit days supported by pasture forage; stored-feed share excluded.');
    for (const id of ['Big', 'Small']) {
      expect(shownAuds(root, id)).toMatch(new RegExp('^' + id + '[\\d.]+ AUDs \\(partial\\)$'));
      expect(root.querySelector('[data-testid="reports-season-auds-' + id + '"]').title)
        .toBe('Partial: some days had stored feed that could not be measured, so those AU-days are not counted.');
    }
    expect(Number(shownAuds(root, 'Big').replace(/[^\d.]/g, ''))).toBeLessThan(37.5);
    expect(shownAuds(root, 'Idle')).toBe('Idle0.0 AUDs');
  });
});
