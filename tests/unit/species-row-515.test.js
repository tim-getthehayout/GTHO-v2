/**
 * @file #515 Sp1 + Dd1: DMI-9 species row figures (hay + pasture = total per head per day, over-need
 * flag) and the counted-days split. Presentation only: the DMI-9 math (pasture, %, counted days)
 * is pinned unchanged here and in implied-pasture.test.js.
 */
import { describe, it, expect } from 'vitest';
import { computeFeedRunRate } from '../../src/calcs/feed-run-rate.js';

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
function hay({ head = 10, avg = 500, cls = 'cow', days = 30, from = '2026-11-01' } = {}) {
  const l = lot('lot', cls, head, 'grp');
  return {
    today: '2026-11-30', days, feedTypes: types, animalClasses: classes,
    events: [{ id: 'e', dateIn: from, dateOut: null }],
    entries: [feed('f1', 'e', '2026-11-01', 10), feed('f2', 'e', '2026-11-10', 5)],
    checks: [check('c1', 'e', '2026-11-05'), check('c2', 'e', '2026-11-15')],
    items: [item('c1', 6), item('c2', 1)],
    batches: [{ id: 'b1', feedTypeId: 'hay', unit: 'bale', costPerUnit: 60, weightPerUnitKg: 500, dmPct: 80 }],
    groupWindows: [{ id: 'g', eventId: 'e', groupId: 'grp', dateJoined: from, dateLeft: null, headCount: head, avgWeightKg: avg }],
    animals: [l.animal], memberships: [l.membership], animalWeightRecords: [],
  };
}

describe('#515 Sp1 species row figures', () => {
  it('hay + pasture = total per head, and total equals demand per head at or under demand', () => {
    const p = computeFeedRunRate(hay({ head: 100 })).impliedPasture;
    const c = p.bySpecies.cattle;
    expect(c.hayPerHeadKg).toBeCloseTo(4);          // 400 kg/day stored ÷ 100 head
    expect(c.pasturePerHeadKg).toBeCloseTo(8.5);    // existing figure, unchanged
    expect(c.totalPerHeadKg).toBeCloseTo(c.hayPerHeadKg + c.pasturePerHeadKg, 9);
    expect(c.totalPerHeadKg).toBeCloseTo(c.demandDmKgPerDay / c.avgHead, 9); // 12.5 = 500 × 2.5%
    expect(c.totalPerHeadKg).toBeCloseTo(12.5);
    expect(c.hayOverNeed).toBe(false);
  });

  it('stored above demand: pasture 0, total = hay, and the over-need flag is set; the percent is unchanged', () => {
    const p = computeFeedRunRate(hay({ head: 10 })).impliedPasture;
    const c = p.bySpecies.cattle;
    expect(c.pasturePerHeadKg).toBe(0);
    expect(c.hayPerHeadKg).toBeCloseTo(40);
    expect(c.totalPerHeadKg).toBeCloseTo(c.hayPerHeadKg, 9);
    expect(c.hayOverNeed).toBe(true);
    expect(c.pasturePct).toBe(0);
  });

  it('percent from pasture and every other DMI-9 figure are the same as before the display split', () => {
    const p = computeFeedRunRate(hay({ head: 100 })).impliedPasture;
    expect(p).toMatchObject({ status: 'ok', countedDays: 10, measuredDays: 10, noHayDays: 0, windowDays: 30, demandDmKg: 12500, storedDmKg: 4000, signedDmKg: 8500 });
    expect(p.pasturePct).toBeCloseTo(68);
    expect(p.bySpecies.cattle.pasturePct).toBeCloseTo(68);
    expect(p.bySpecies.cattle.pasturePct).toBeCloseTo(p.bySpecies.cattle.pasturePerHeadKg / p.bySpecies.cattle.totalPerHeadKg * 100, 9);
    expect(p.bySpecies.cattle.avgHead).toBe(100);
  });

  it('each species adds up on its own after the demand-share split', () => {
    const input = hay({ head: 100 });
    input.groupWindows.push({ id: 'g2', eventId: 'e', groupId: 'grp2', dateJoined: '2026-11-01', dateLeft: null, headCount: 50, avgWeightKg: 50 });
    const flock = lot('flock', 'ewe', 50, 'grp2');
    input.animals.push(flock.animal); input.memberships.push(flock.membership);
    const { bySpecies } = computeFeedRunRate(input).impliedPasture;
    for (const key of ['cattle', 'sheep']) {
      const sp = bySpecies[key];
      expect(sp.hayPerHeadKg + sp.pasturePerHeadKg).toBeCloseTo(sp.totalPerHeadKg, 9);
      expect(sp.totalPerHeadKg).toBeCloseTo(sp.demandDmKgPerDay / sp.avgHead, 9);
      expect(sp.hayOverNeed).toBe(false);
    }
    expect(bySpecies.cattle.totalPerHeadKg).toBeCloseTo(12.5);  // 500 kg × 2.5%
    expect(bySpecies.sheep.totalPerHeadKg).toBeCloseTo(1.5);    // 50 kg × 3%
    expect(bySpecies.sheep.hayPerHeadKg).toBeCloseTo(400 * 75 / 1325 / 50);
  });

  it('bulk records (head count + total weight) give the same per-head values as individual animals', () => {
    const individuals = (weightKg) => {
      const input = hay({ head: 10 });
      input.animals = Array.from({ length: 10 }, (_, i) => ({ id: `cow-${i}`, classId: 'cow' }));
      input.memberships = input.animals.map(x => ({ id: `m-${x.id}`, animalId: x.id, groupId: 'grp', dateJoined: '2026-01-01' }));
      input.animalWeightRecords = weightKg == null ? [] : input.animals.map(x => ({ id: `w-${x.id}`, animalId: x.id, weightKg, recordedAt: '2026-10-01T12:00:00.000Z' }));
      return input;
    };
    const bulkLot = (totalKg) => {
      const input = hay({ head: 10 });
      input.animalWeightRecords = totalKg == null ? [] : [{ id: 'w-lot', animalId: 'lot', weightKg: totalKg, recordedAt: '2026-10-01T12:00:00.000Z' }];
      return input;
    };
    const species = input => computeFeedRunRate(input).impliedPasture.bySpecies.cattle;
    // 10 cows at 450 kg each vs one 10-head bulk record weighing 4,500 kg in total; then both on class defaults.
    for (const [a, b] of [[species(individuals(450)), species(bulkLot(4500))], [species(individuals(null)), species(bulkLot(null))]]) {
      expect(b.avgHead).toBe(a.avgHead);
      expect(b.hayPerHeadKg).toBeCloseTo(a.hayPerHeadKg, 9);
      expect(b.pasturePerHeadKg).toBeCloseTo(a.pasturePerHeadKg, 9);
      expect(b.totalPerHeadKg).toBeCloseTo(a.totalPerHeadKg, 9);
      expect(b.pasturePct).toBeCloseTo(a.pasturePct, 9);
      expect(b.hayOverNeed).toBe(a.hayOverNeed);
    }
    // The weights really drive the figure: 450 kg cows need 11.25 kg DM/head/day, 500 kg cows 12.5.
    expect(species(individuals(450)).demandDmKgPerDay / 10).toBeCloseTo(11.25);
    expect(species(individuals(null)).demandDmKgPerDay / 10).toBeCloseTo(12.5);
    expect(species(individuals(450)).hayPerHeadKg).toBeCloseTo(40);
  });
});

describe('#515 Dd1 counted days split', () => {
  it('measured + no-hay = counted: 10 measured days plus 6 no-hay days before the first hay', () => {
    const input = hay({ days: 36, from: '2026-10-01' });
    const p = computeFeedRunRate(input).impliedPasture;
    expect(p.measuredDays).toBe(10);
    expect(p.noHayDays).toBe(6);
    expect(p.measuredDays + p.noHayDays).toBe(p.countedDays);
    expect(p.countedDays).toBe(16);
  });
  it('the run-rate line shares the measured-day count and DMI-9 does not change it', () => {
    const r = computeFeedRunRate(hay({ days: 36, from: '2026-10-01' }));
    expect(r.measuredDays).toBe(10);
    expect(r.impliedPasture.measuredDays).toBe(r.measuredDays);
  });
});
