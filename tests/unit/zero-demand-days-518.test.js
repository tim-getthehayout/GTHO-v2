/**
 * @file #518 Zd1 (LOCKED, Tim t1789s7081): DMI-9 leaves out a day with no demand and no hay.
 * Herd level: total demand 0 and no hay drops the day from the counted, measured and no-hay counts.
 * Species level: a species with no demand and no stored feed that day is left out of its own days.
 * A day with hay but no demand still counts (hay over need). Calc and display only.
 */
import { describe, it, expect } from 'vitest';
import { computeFeedRunRate } from '../../src/calcs/feed-run-rate.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';

const types = [{ id: 'hay', unit: 'bale' }];
const feed = (id, eventId, date, q) => ({ id, eventId, locationId: 'p', feedTypeId: 'hay', kind: 'inventory_feeding', entryType: 'delivery', batchId: 'b1', date, time: '09:00', quantity: q, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 });
const check = (id, eventId, date) => ({ id, eventId, date, time: '12:00', isCloseReading: false });
const item = (checkId, q) => ({ id: `i-${checkId}`, feedCheckId: checkId, locationId: 'p', feedTypeId: 'hay', batchId: null, remainingQuantity: q, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 });
const classes = {
  cow: { id: 'cow', species: 'beef_cattle', role: 'cow', dmiPct: 2.5, defaultWeightKg: 500 },
  ewe: { id: 'ewe', species: 'sheep', role: 'ewe', dmiPct: 3, defaultWeightKg: 50 },
};
const lot = (id, cls, heads, groupId) => ({
  animal: { id, classId: cls, isBulk: true, bulkHeadCount: heads },
  membership: { id: `m-${id}`, animalId: id, groupId, dateJoined: '2026-01-01' },
});

/** 10 bales 11-01, check 6 on 11-05, +5 on 11-10, check 1 on 11-15: 10 measured days eating 400 kg DM/day. */
function hay({ head = 100, days = 30, eventIn = '2026-11-01', groupIn = eventIn, groupOut = null } = {}) {
  const l = lot('lot', 'cow', head, 'grp');
  return {
    today: '2026-11-30', days, feedTypes: types, animalClasses: classes,
    events: [{ id: 'e', dateIn: eventIn, dateOut: null }],
    entries: [feed('f1', 'e', '2026-11-01', 10), feed('f2', 'e', '2026-11-10', 5)],
    checks: [check('c1', 'e', '2026-11-05'), check('c2', 'e', '2026-11-15')],
    items: [item('c1', 6), item('c2', 1)],
    batches: [{ id: 'b1', feedTypeId: 'hay', unit: 'bale', costPerUnit: 60, weightPerUnitKg: 500, dmPct: 80 }],
    groupWindows: [{ id: 'g', eventId: 'e', groupId: 'grp', dateJoined: groupIn, dateLeft: groupOut, headCount: head, avgWeightKg: 500 }],
    animals: [l.animal], memberships: [l.membership], animalWeightRecords: [],
  };
}
const pasture = input => computeFeedRunRate(input).impliedPasture;

describe('#518 Zd1 herd level: no demand and no hay is not a counted day', () => {
  it('averages equal the same data with those days removed', () => {
    // 6 days (10-26..10-31) before the event opens: no animals, no hay. A 36-day window with them
    // must read exactly like the 30-day window without them.
    const withDays = pasture(hay({ days: 36, eventIn: '2026-11-01' }));
    const without = pasture(hay({ days: 30, eventIn: '2026-11-01' }));
    const { windowDays: wA, ...a } = withDays;
    const { windowDays: wB, ...b } = without;
    expect(wA).toBe(36);
    expect(wB).toBe(30);
    expect(a).toEqual(b);
    expect(a).toMatchObject({ status: 'ok', countedDays: 10, measuredDays: 10, noHayDays: 0 });
  });

  it('a no-hay day WITH demand still counts (only zero-demand no-hay days leave)', () => {
    // Event open from 10-01 with animals, hay only from 11-01: 10-26..10-31 have demand and no hay.
    const p = pasture(hay({ days: 36, eventIn: '2026-10-01', groupIn: '2026-10-01' }));
    expect(p).toMatchObject({ countedDays: 16, measuredDays: 10, noHayDays: 6 });
  });

  it('a zero-demand day with hay still counts, adds its hay to the herd total, and flags hay over need', () => {
    // The group leaves on 11-12; hay is still measured as eaten on 11-13..11-15 (no animals, hay).
    const p = pasture(hay({ head: 10, groupOut: '2026-11-12' }));
    expect(p).toMatchObject({ status: 'ok', countedDays: 10, measuredDays: 10, noHayDays: 0, dropped: { storedWithoutDemand: 0 } });
    expect(p.storedDmKg).toBeCloseTo(4000);                  // all ten hay days, including the three zero-demand ones
    expect(p.demandDmKg).toBeCloseTo(7.5 * 125);             // part B: 7 days + the untimed leave day to noon
    expect(p.signedDmKg).toBeLessThan(0);
    expect(p.overDemandDmKgPerDay).toBeGreaterThan(0);
    expect(p.pasturePct).toBe(0);
    // The cattle row averages over its own 7 demand days and flags hay over need (stored 7 × 400 > demand).
    // Part B: head-days are hour-weighted, so the noon leave day adds 0.5 × 10: 75 ÷ 8 own days.
    expect(p.bySpecies.cattle.avgHead).toBe(9.375);
    expect(p.bySpecies.cattle.hayOverNeed).toBe(true);
  });

  it('every day dropped for zero demand reads No animals, as before', () => {
    const input = { ...hay(), entries: [], checks: [], items: [], groupWindows: [] };
    expect(pasture(input)).toMatchObject({ status: 'no_animals', countedDays: 0 });
  });
});

describe('#518 Zd1 species level: a species leaves its own days when it has no demand and ate no hay', () => {
  function mixed({ sheepOut = null } = {}) {
    const input = hay({ head: 100 });
    input.groupWindows.push({ id: 'g2', eventId: 'e', groupId: 'grp2', dateJoined: '2026-11-01', dateLeft: sheepOut, headCount: 50, avgWeightKg: 50 });
    const flock = lot('flock', 'ewe', 50, 'grp2');
    input.animals.push(flock.animal); input.memberships.push(flock.membership);
    return input;
  }

  it('avgHead and the per-head figures average over the species\' own days, not the herd\'s', () => {
    // Sheep leave on 11-12, so they have 7 of the 10 counted days; cattle have all 10.
    const gone = pasture(mixed({ sheepOut: '2026-11-12' }));
    expect(gone.countedDays).toBe(10);
    expect(gone.bySpecies.cattle.avgHead).toBe(100);
    expect(gone.bySpecies.sheep.avgHead).toBe(46.875);             // part B: 7.5 hour-weighted head-days × 50 ÷ 8 own days
    // Part B: the untimed 11-12 leave day is an own day at half demand: 7.5 × 75 ÷ 8 own days.
    expect(gone.bySpecies.sheep.demandDmKgPerDay).toBeCloseTo(70.3125);
    // Same sheep figures as a flock present on every day of a window cut to its own days.
    const full = pasture(mixed());
    expect(gone.bySpecies.sheep.totalPerHeadKg).toBeCloseTo(full.bySpecies.sheep.totalPerHeadKg, 9);
    // Per day differs by the half leave day (70.3 vs 75); per head-day is the same.
  });

  it('part B (set 2, A1): per-head figures do not depend on a half leave day; only per-day figures divide by whole counted days', () => {
    const half = pasture(mixed({ sheepOut: '2026-11-12' }));            // untimed leave: 11-12 to noon
    const none = mixed({ sheepOut: '2026-11-12' });
    none.groupWindows = none.groupWindows.map(w => (w.id === 'g2' ? { ...w, timeLeft: '00:00' } : w));
    const whole = pasture(none);                                          // left at midnight: no half day
    // countedDays cancels (per head = kg / head-days). The only residual is the half day's own
    // intake mix (sheep and cattle share that day's hay differently): 1.0463 vs 1.0472 kg (0.08 %).
    // Pinned to 4 decimals, so later drift cannot hide inside a tolerance.
    const d4 = x => Number(x.toFixed(4));
    expect(d4(half.bySpecies.sheep.pasturePerHeadKg)).toBe(1.0463);
    expect(d4(whole.bySpecies.sheep.pasturePerHeadKg)).toBe(1.0472);
    expect(d4(half.bySpecies.sheep.totalPerHeadKg)).toBe(1.5);
    expect(d4(whole.bySpecies.sheep.totalPerHeadKg)).toBe(1.5);
    expect(d4(half.bySpecies.cattle.pasturePerHeadKg)).toBe(8.6701);
    expect(d4(whole.bySpecies.cattle.pasturePerHeadKg)).toBe(8.6585);
    // The combined pasture across species is the herd's pasture: the half-day hay split
    // moves pasture between species, not the total.
    for (const p of [half, whole]) {
      expect(p.bySpecies.cattle.signedDmKg + p.bySpecies.sheep.signedDmKg).toBeCloseTo(p.signedDmKg, 9);
      expect(p.signedDmKg).toBeCloseTo(p.demandDmKg - p.storedDmKg, 9);
    }
    expect(half.signedDmKg).toBeCloseTo(9062.5, 9);
    expect(whole.signedDmKg).toBeCloseTo(9025, 9);
    // The per-day figure is the one that moves (divides by whole counted days, 8 vs 7 own days).
    expect(half.bySpecies.sheep.demandDmKgPerDay).toBeCloseTo(70.3125, 6);
    expect(whole.bySpecies.sheep.demandDmKgPerDay).toBeCloseTo(75, 6);
  });

  it('a species with no demand in the whole window has no row', () => {
    const p = pasture(mixed({ sheepOut: '2026-10-01' }));
    expect(p.bySpecies.sheep).toBeUndefined();
    expect(p.bySpecies.cattle).toBeTruthy();
  });
});

describe('#518 Zd1 caption counts (Dd1) use the same set', () => {
  it('N = M + K and K counts only no-hay days that had demand; the run-rate caption count is unchanged', () => {
    // Event open from 10-01, animals join 10-28: 10-26 and 10-27 have no demand and no hay (left out);
    // 10-28..10-31 have demand and no hay (K = 4); 10 measured hay days (M = 10).
    const input = hay({ days: 36, eventIn: '2026-10-01', groupIn: '2026-10-28' });
    const r = computeFeedRunRate(input);
    const p = r.impliedPasture;
    expect(p).toMatchObject({ countedDays: 14, measuredDays: 10, noHayDays: 4 });
    expect(p.measuredDays + p.noHayDays).toBe(p.countedDays);
    expect(r.measuredDays).toBe(10);                                // "over M measured hay days" is the run-rate count
    expect(p.measuredDays).toBe(r.measuredDays);
  });
});

describe('#518 Zd1 registry', () => {
  it('the DMI-9 description and formula name the rule', () => {
    const calc = getCalcByName('DMI-9');
    expect(calc.description).toContain('no demand and no hay');
    expect(calc.formula).toContain('total demand 0 and no hay');
  });
});
