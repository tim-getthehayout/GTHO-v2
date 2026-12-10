/** @file #655 (OI-0295 R4): DMI-8's additive `measured` output. True only when a
 * day's bar values come from something measured (Al1 span, pool observation,
 * bracketing checks); false on the legacy after-last-check path and on estimated
 * days. `status` and every other field are unchanged.
 */
import { describe, it, expect } from 'vitest';
import { getCalcByName } from '../../../src/utils/calc-registry.js';
import '../../../src/calcs/feed-forage.js';
import { J33_LB, j33Ctx } from '../helpers/j3-3-655-fixture.js';

const dmi8 = () => getCalcByName('DMI-8');
const lb = (kg) => Math.round(kg * J33_LB);

// --- Legacy (no `kind`, no feedTypeId) fixtures, same shape as dmi-8.test.js ---
const EVT = 'evt-1';
const LOC = 'loc-1';
const PW = 'pw-1';
function legacy(overrides = {}) {
  return dmi8().fn({
    event: { id: EVT, dateIn: '2026-04-10', dateOut: null, sourceEventId: null },
    date: '2026-04-11',
    groupWindows: [{ headCount: 20, avgWeightKg: 500, animalClassId: null, dateJoined: '2026-04-10', dateLeft: null }],
    memberships: null, animals: [], animalWeightRecords: [],
    feedEntries: [], feedChecks: [], feedCheckItems: [],
    batches: {},
    paddockWindows: [{ id: PW, eventId: EVT, locationId: LOC, dateOpened: '2026-04-10', dateClosed: null, areaPct: 100 }],
    observations: [{ id: 'obs-1', locationId: LOC, type: 'open', source: 'event', sourceId: PW, forageHeightCm: 25, forageCoverPct: 80, createdAt: '2026-04-10T00:00:00Z' }],
    forageTypes: { [LOC]: { dmKgPerCmPerHa: 110, minResidualHeightCm: 5, utilizationPct: 100 } },
    locations: { [LOC]: { areaHa: 2 } },
    animalClasses: {},
    ...overrides,
  });
}
const batches = { 'b-1': { weightPerUnitKg: 1, dmPct: 100 } };

// Fields DMI-8 returned before #655 on a calculated day; `measured` is the only addition.
const BASE_KEYS = ['dailyDemandKg', 'deficitKg', 'pastureDmiKg', 'remainingPastureDmKg', 'remainingStoredDmKg', 'status', 'storedDmiKg', 'totalDmiKg'];

describe('DMI-8 measured flag', () => {
  it('is declared in the calc output shape', () => {
    expect(dmi8().output.shape).toContain('measured');
  });

  it('legacy bracketing checks: measured true, other fields as before (acceptance 8, days before the last check)', () => {
    const feedChecks = [{ id: 'chk-1', date: '2026-04-11' }, { id: 'chk-2', date: '2026-04-13' }];
    const feedCheckItems = [
      { feedCheckId: 'chk-1', batchId: 'b-1', locationId: LOC, remainingQuantity: 200 },
      { feedCheckId: 'chk-2', batchId: 'b-1', locationId: LOC, remainingQuantity: 150 },
    ];
    const r = legacy({ batches, feedChecks, feedCheckItems, date: '2026-04-12' });
    expect(r.measured).toBe(true);
    expect(r).toMatchObject({ status: 'actual', totalDmiKg: 250, storedDmiKg: 25, pastureDmiKg: 225, deficitKg: 0 });
    expect(Object.keys(r).sort()).toEqual([...BASE_KEYS, 'measured'].sort());
  });

  it("legacy single check, days after it: status stays 'actual' but measured is false (acceptance 8)", () => {
    const feedChecks = [{ id: 'chk-1', date: '2026-04-10' }];
    const feedCheckItems = [{ feedCheckId: 'chk-1', batchId: 'b-1', locationId: LOC, remainingQuantity: 0 }];
    const r = legacy({ batches, feedChecks, feedCheckItems, date: '2026-04-11' });
    expect(r.status).toBe('actual');
    expect(r.measured).toBe(false);
    // Golden: the numbers are exactly what the legacy path returned before.
    expect(r).toMatchObject({ totalDmiKg: 250, storedDmiKg: 0, pastureDmiKg: 250, deficitKg: 0 });
  });

  it('no feed check at all: estimated and measured false (acceptance 7)', () => {
    const r = legacy();
    expect(r.status).toBe('estimated');
    expect(r.measured).toBe(false);
    expect(Object.keys(r).sort()).toEqual([...BASE_KEYS, 'measured'].sort());
  });

  it('J3-3 pool path: days a check pair covers are measured, days after the latest check are estimates', () => {
    const byDay = Object.fromEntries(['01', '02', '03', '04', '05', '06']
      .map((d) => [d, dmi8().fn(j33Ctx(`2026-12-${d}`))]));
    for (const d of ['01', '02', '03']) {
      expect(byDay[d].status).toBe('actual');
      expect(byDay[d].measured).toBe(true);
    }
    for (const d of ['04', '05', '06']) {
      expect(byDay[d].status).toBe('estimated');
      expect(byDay[d].measured).toBe(false);
    }
    // Golden (lb DM): every existing field is unchanged by the flag.
    // Noon join (untimed windows, DEFAULT_UNTIMED_TIME, Tim card t2166s8658): 1935 kg x 24 / 51.87 h = 895.4 kg/day.
    // Dec 1 is the half day from noon: 987 = 1974 / 2.
    expect(lb(byDay['01'].totalDmiKg)).toBe(1089);
    expect(lb(byDay['01'].storedDmiKg)).toBe(987);
    expect(lb(byDay['02'].storedDmiKg)).toBe(1974);
    expect(lb(byDay['03'].storedDmiKg)).toBe(1982);
    expect(lb(byDay['02'].totalDmiKg)).toBe(1089); // totalDmiKg stays the calculated need
    expect(byDay['02'].pastureDmiKg).toBe(0);
    expect(byDay['06'].deficitKg).toBeGreaterThan(0);
    expect(byDay['06'].remainingStoredDmKg).toBe(0);
  });

  it('J3-3 with only the first check: the day after it is an estimate (no next check), measured false', () => {
    const first = j33Ctx('2026-12-04', {
      feedChecks: [j33Ctx('x').feedChecks[0]],
      feedCheckItems: [j33Ctx('x').feedCheckItems[0]],
    });
    const r = dmi8().fn(first);
    expect(r.measured).toBe(false);
    expect(r.status).toBe('estimated');
  });

  it('pool observation day (complete bracket) is measured true', () => {
    // Dec 2 sits inside the Dec 1 delivery -> Dec 3 check span: observed by the pool path.
    const r = dmi8().fn(j33Ctx('2026-12-02'));
    expect(r.measured).toBe(true);
  });

  it('Al1 measured span (OI-0260 closed hay span) is measured true', () => {
    const haySnap = { feedTypeId: 'hay', unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 };
    const r = dmi8().fn({
      event: { id: 'ev1', dateIn: '2026-10-01', dateOut: null, sourceEventId: null, timeIn: null },
      date: '2026-10-05',
      groupWindows: [{ eventId: 'ev1', headCount: 20, avgWeightKg: 500, animalClassId: null, dateJoined: '2026-10-01', dateLeft: null }],
      memberships: null, animals: [], animalWeightRecords: [],
      feedEntries: [{ id: 'fe1', eventId: 'ev1', locationId: LOC, date: '2026-10-01', quantity: 4, kind: 'inventory_feeding', ...haySnap }],
      feedChecks: [{ id: 'fcClose', eventId: 'ev1', date: '2026-10-11', time: '00:00', isCloseReading: true }],
      feedCheckItems: [{ id: 'fci', feedCheckId: 'fcClose', locationId: LOC, batchId: null, remainingQuantity: 0, ...haySnap }],
      batches: {},
      paddockWindows: [{ id: PW, eventId: 'ev1', locationId: LOC, dateOpened: '2026-10-01', dateClosed: null, areaPct: 100 }],
      observations: [{ id: 'obs-1', locationId: LOC, type: 'open', source: 'event', sourceId: PW, forageHeightCm: 25, forageCoverPct: 80, createdAt: '2026-10-01T00:00:00Z' }],
      forageTypes: { [LOC]: { dmKgPerCmPerHa: 110, minResidualHeightCm: 5, utilizationPct: 100 } },
      locations: { [LOC]: { areaHa: 2, areaHectares: 2 } },
      animalClasses: {},
    });
    expect(r.status).toBe('actual');
    expect(r.measured).toBe(true);
    // Noon join (t2166s8658): 1600 kg over 9.5 days (Oct 1 12:00 to Oct 11 00:00) = 168.4211 kg/day.
    expect(r.storedDmiKg).toBeCloseTo(1600 / 9.5, 4);
  });

  it('non-chart statuses do not gain the flag', () => {
    const r = legacy({ groupWindows: [] });
    expect(r.status).toBe('no_animals');
    expect('measured' in r).toBe(false);
  });
});
