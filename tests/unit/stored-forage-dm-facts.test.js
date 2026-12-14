/** @file Stored-forage DM facts follow the feed.dmKg null rule; Reports wraps raw quantities in Number(). */
import { describe, it, expect } from 'vitest';
import { batchDmFacts, computeOnHandDm } from '../../src/calcs/stored-forage-forecast.js';
import { reportFeedEntryTotals } from '../../src/features/reports/index.js';

const FT = [{ id: 'ft', defaultWeightKg: 500, dmPct: 80 }];
const batch = (extra) => ({ id: 'b', feedTypeId: 'ft', remaining: 4, ...extra });

describe('batchDmFacts unknown flags (feed.dmKg rule)', () => {
  it('a weight-0 batch reads unknown weight with no DM figure', () => {
    const f = batchDmFacts(batch({ weightPerUnitKg: 0 }), FT);
    expect(f.unknownWeight).toBe(true);
    expect(f.unknownDm).toBe(false);
    expect(f.dmKg).toBeNull();
    expect(f.dmKgPerUnit).toBeNull();
  });
  it('a negative weight and a DM % of 120 or -5 read unknown with the reason', () => {
    expect(batchDmFacts(batch({ weightPerUnitKg: -3 }), FT)).toMatchObject({ unknownWeight: true, unknownDm: false, dmKg: null });
    expect(batchDmFacts(batch({ dmPct: 120 }), FT)).toMatchObject({ unknownWeight: false, unknownDm: true, dmKg: null, dmKgPerUnit: null });
    expect(batchDmFacts(batch({ dmPct: -5 }), FT)).toMatchObject({ unknownWeight: false, unknownDm: true, dmKg: null });
  });
  it('missing weight or DM % still reads unknown, and valid values are known', () => {
    expect(batchDmFacts({ id: 'b', feedTypeId: 'none', remaining: 1 }, FT)).toMatchObject({ unknownWeight: true, unknownDm: true, dmKg: null });
    const ok = batchDmFacts(batch({}), FT);
    expect(ok).toMatchObject({ unknownWeight: false, unknownDm: false, dmKg: 1600, dmKgPerUnit: 400 });
    expect(batchDmFacts(batch({ dmPct: 0 }), FT)).toMatchObject({ unknownDm: false, dmKg: 0 });
    expect(batchDmFacts(batch({ dmPct: 100 }), FT)).toMatchObject({ unknownDm: false, dmKg: 2000 });
  });
  it('computeOnHandDm lists a weight-0 stocked batch as unknown with weight true, and the total excludes it', () => {
    const r = computeOnHandDm({ batches: [batch({ id: 'z', weightPerUnitKg: 0 }), batch({ id: 'k' })], feedTypes: FT });
    expect(r.unknown).toEqual([{ batchId: 'z', weight: true, dm: false }]);
    expect(r.dmKg).toBe(1600);
  });
});

describe('reportFeedEntryTotals quantities', () => {
  const SNAP = { unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 };
  const BATCHES = [{ id: 'b', weightPerUnitKg: 500, dmPct: 80, costPerUnit: 40 }];
  it('a numeric-string quantity counts like the number on a stamped row, a pool removal and a legacy row', () => {
    const stamped = reportFeedEntryTotals([{ id: 'x', kind: 'inventory_feeding', batchId: 'b', quantity: '2', ...SNAP }], BATCHES);
    expect(stamped.totalDmKg).toBeCloseTo(800, 6);
    const removal = reportFeedEntryTotals([{ id: 'y', kind: 'pool_removal', batchId: 'b', quantity: '2', ...SNAP }], BATCHES);
    expect(removal.totalDmKg).toBeCloseTo(-800, 6);
    const legacy = reportFeedEntryTotals([{ id: 'z', kind: null, batchId: 'b', quantity: '2' }], BATCHES);
    expect(legacy.totalDmKg).toBeCloseTo(800, 6);
  });
  it('a missing quantity adds 0, not NaN', () => {
    const r = reportFeedEntryTotals([{ id: 'x', kind: 'inventory_feeding', batchId: 'b', ...SNAP }], BATCHES);
    expect(r.totalDmKg).toBe(0);
  });
});
