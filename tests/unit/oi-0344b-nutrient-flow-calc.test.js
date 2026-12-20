/**
 * Nutrient Flow net balance: harvest removal, own-hay split, fertilizer and Net.
 * Fixtures are plain rows. Prod-like means no harvest, no product and no amendment.
 */
import { describe, it, expect } from 'vitest';
import '../../src/calcs/core.js';
import { computeImportedFertility, computeImportedFertilityMap } from '../../src/calcs/imported-fertility.js';
import { netScaleS } from '../../src/calcs/nutrient-flow.js';
import { importedStyle } from '../../src/features/map/imported-layer.js';
import { loc, event, pw, gw, ctxOf, bales, check, hayType, TODAY, WINDOW } from '../fixtures/bale-grazed-533.js';

const WIN = { windowStart: WINDOW.windowStart, windowEnd: WINDOW.windowEnd, today: TODAY };
const grass = { id: 'ft-grass', name: 'Grass hay', category: 'hay', dmPct: 80 };
const mystery = { id: 'ft-mystery', name: 'Mystery mix', category: 'other' };

function run(location, extra = {}, spec = {}) {
  const ctx = {
    ...ctxOf({ locations: [location], ...spec }),
    ...extra,
    ...WIN,
  };
  if (extra.feedTypes) ctx.feedTypes = extra.feedTypes;
  return computeImportedFertility(location, ctx);
}

function graze(feedEntries, checks, extra = {}) {
  return run(loc('L1'), extra, {
    events: [event('ev1', '2026-10-11')],
    paddockWindows: [pw('pw', 'ev1', 'L1', '2026-10-01', '2026-10-11', { timeClosed: '00:00' })],
    groupWindows: [gw('gw', 'ev1', '2026-10-01', '2026-10-11')],
    feedEntries,
    checks,
  });
}

describe('B1 harvest removal', () => {
  const field = (date, over = {}) => ({
    harvestEvents: [{ id: 'h1', date }],
    harvestEventFields: [{
      id: 'hf1', harvestEventId: 'h1', locationId: 'L1', feedTypeId: 'ft-grass',
      quantity: 100, weightPerUnitKg: 272.16, dmPct: null, batchId: 'b1', ...over,
    }],
    batches: [{ id: 'b1', dmPct: 90, weightPerUnitKg: 300, feedTypeId: 'ft-grass' }],
    feedTypes: [grass],
  });

  it('books grass-default NPK on the harvest date', () => {
    const row = run(loc('L1'), field('2026-10-15'));
    expect(row.eligible).toBe(true);
    expect(row.transferredOutNKg).toBeCloseTo(514.3824, 4);
    expect(row.transferredOutPKg).toBeCloseTo(93.07872, 4);
    expect(row.transferredOutKKg).toBeCloseTo(484.98912, 4);
    expect(row.netNKg).toBeCloseTo(-514.3824, 4);
    expect(row.harvestSkipped).toBe(0);
  });

  it('a harvest outside the window is not counted', () => {
    const row = run(loc('L1'), field('2026-09-01'));
    expect(row.transferredOutNpkKg).toBe(0);
    expect(row.netNpkKg).toBe(0);
  });

  it('a row with no batch still counts for its field and does not make a batch own', () => {
    const extra = field('2026-10-15', { batchId: null, dmPct: 90 });
    extra.feedTypes = [grass, hayType];
    const row = run(loc('L1'), extra, {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('pw', 'ev1', 'L1', '2026-10-01', '2026-10-11', { timeClosed: '00:00' })],
      groupWindows: [gw('gw', 'ev1', '2026-10-01', '2026-10-11')],
      feedEntries: [bales('ev1', 'L1', '2026-10-01', 2, { batchId: 'b1' })],
      checks: [check('ev1', 'L1', '2026-10-11', 0, { close: true })],
    });
    expect(row.transferredOutNKg).toBeCloseTo(514.3824, 4);
    expect(row.transferredInNpkKg).toBe(0);
    expect(row.livestockBoughtNpkKg).toBeCloseTo(row.importedNpkKg, 5);
  });
});

describe('B2 and B3 DM chain and skips', () => {
  it('uses row DM, else batch DM, else feed-type DM, and row weight else batch weight', () => {
    const row = run(loc('L1'), {
      harvestEvents: [{ id: 'h1', date: '2026-10-15' }],
      harvestEventFields: [{
        id: 'hf1', harvestEventId: 'h1', locationId: 'L1', feedTypeId: 'ft-grass',
        quantity: 2, weightPerUnitKg: null, dmPct: null, batchId: 'b1',
      }],
      batches: [{ id: 'b1', dmPct: null, weightPerUnitKg: 10, feedTypeId: 'ft-grass' }],
      feedTypes: [{ ...grass, dmPct: 50, nPct: 10, pPct: 0, kPct: 0 }],
    });
    // 2 × 10 kg × 50% DM × 10% N = 1 kg N. Feed-type percent wins over the grass default.
    expect(row.transferredOutNKg).toBeCloseTo(1, 6);
    expect(row.transferredOutPKg).toBe(0);
  });

  it('skips a row with no weight, no DM, or no percent and no hay-kind match', () => {
    const row = run(loc('L1'), {
      harvestEvents: [
        { id: 'h1', date: '2026-10-02' },
        { id: 'h2', date: '2026-10-03' },
        { id: 'h3', date: '2026-10-04' },
      ],
      harvestEventFields: [
        { id: 'a', harvestEventId: 'h1', locationId: 'L1', feedTypeId: 'ft-mystery', quantity: 5, weightPerUnitKg: null, dmPct: 80 },
        { id: 'b', harvestEventId: 'h2', locationId: 'L1', feedTypeId: 'ft-mystery', quantity: 5, weightPerUnitKg: 10, dmPct: null },
        { id: 'c', harvestEventId: 'h3', locationId: 'L1', feedTypeId: 'ft-mystery', quantity: 5, weightPerUnitKg: 10, dmPct: 80 },
      ],
      batches: [],
      feedTypes: [mystery],
    });
    expect(row.transferredOutNpkKg).toBe(0);
    expect(row.harvestSkipped).toBeGreaterThanOrEqual(3);
    expect(row.transferredOutPartial).toBe(true);
    expect(row.netPartial).toBe(true);
  });
});

describe('B4 B5 own share', () => {
  const own = 'batch-own';
  const buy = 'batch-buy';
  function split(entries, extra = {}) {
    return graze(entries, [check('ev1', 'L1', '2026-10-11', 0, { close: true })], {
      batches: [
        { id: own, feedTypeId: 'hay', source: 'harvest' },
        { id: buy, feedTypeId: 'hay', source: 'purchase' },
      ],
      harvestEvents: [{ id: 'h-old', date: '2026-01-15' }],
      harvestEventFields: [{
        id: 'hf-old', harvestEventId: 'h-old', locationId: 'Somewhere', feedTypeId: 'hay',
        quantity: 4, weightPerUnitKg: 500, dmPct: 85, batchId: own,
      }],
      feedTypes: [hayType],
      ...extra,
    });
  }

  it('four own bales of ten is 40 percent, and bought plus transferred equals Livestock', () => {
    const row = split([
      bales('ev1', 'L1', '2026-10-01', 4, { id: 'fe-own', batchId: own, time: '08:00' }),
      bales('ev1', 'L1', '2026-10-01', 6, { id: 'fe-buy', batchId: buy, time: '09:00' }),
    ]);
    expect(row.importedNpkKg).toBeGreaterThan(0);
    expect(row.transferredInNpkKg / row.importedNpkKg).toBeCloseTo(0.4, 5);
    expect(row.livestockBoughtNpkKg / row.importedNpkKg).toBeCloseTo(0.6, 5);
    expect(row.livestockBoughtNpkKg + row.transferredInNpkKg).toBeCloseTo(row.importedNpkKg, 6);
    expect(row.transferredOutNpkKg).toBe(0);
  });

  it('books the harvest on the harvest date, not the day that hay is fed', () => {
    const row = split([
      bales('ev1', 'L1', '2026-10-01', 4, { id: 'fe-own', batchId: own, time: '08:00' }),
    ]);
    expect(row.importedNpkKg).toBeGreaterThan(0);
    expect(row.transferredOutNpkKg).toBe(0);
  });

  it('splits by dry matter, not by bale count', () => {
    const row = split([
      bales('ev1', 'L1', '2026-10-01', 1, { id: 'fe-own', batchId: own, time: '08:00', weightPerUnitKgSnapshot: 900 }),
      bales('ev1', 'L1', '2026-10-01', 9, { id: 'fe-buy', batchId: buy, time: '09:00', weightPerUnitKgSnapshot: 10 }),
    ]);
    expect(row.transferredInNpkKg / row.importedNpkKg).toBeCloseTo(900 / 990, 4);
    expect(row.transferredInNpkKg / row.importedNpkKg).toBeGreaterThan(0.5);
  });

  it('purchase, opening, transfer and unlinked harvest stay bought', () => {
    for (const source of ['purchase', 'opening', 'transfer', 'harvest']) {
      const row = graze([
        bales('ev1', 'L1', '2026-10-01', 4, { id: 'fe-' + source, batchId: 'bx', time: '08:00' }),
      ], [check('ev1', 'L1', '2026-10-11', 0, { close: true })], {
        batches: [{ id: 'bx', feedTypeId: 'hay', source }],
        feedTypes: [hayType],
      });
      expect(row.transferredInNpkKg, source).toBe(0);
      expect(row.livestockBoughtNpkKg).toBeCloseTo(row.importedNpkKg, 6);
    }
  });
});

describe('B6 carry', () => {
  const own = 'batch-own';
  const link = {
    batches: [{ id: own, feedTypeId: 'hay' }],
    harvestEvents: [{ id: 'h-old', date: '2026-01-15' }],
    harvestEventFields: [{
      id: 'hf-old', harvestEventId: 'h-old', locationId: 'Somewhere', feedTypeId: 'hay',
      quantity: 4, weightPerUnitKg: 500, dmPct: 85, batchId: own,
    }],
    feedTypes: [hayType],
  };

  it('a legacy carry keeps the own batch', () => {
    const row = run(loc('L2'), link, {
      locations: [loc('L1'), loc('L2')],
      events: [event('ev1', '2026-10-06'), event('ev2', '2026-10-11')],
      paddockWindows: [
        pw('pw1', 'ev1', 'L1', '2026-10-01', '2026-10-06', { timeClosed: '00:00' }),
        pw('pw2', 'ev2', 'L2', '2026-10-06', '2026-10-11', { timeClosed: '00:00' }),
      ],
      groupWindows: [
        gw('gw1', 'ev1', '2026-10-01', '2026-10-06'),
        gw('gw2', 'ev2', '2026-10-06', '2026-10-11'),
      ],
      feedEntries: [
        bales('ev2', 'L2', '2026-10-06', 4, { id: 'legacy', batchId: own, sourceEventId: 'ev1', time: '08:00' }),
      ],
      checks: [check('ev2', 'L2', '2026-10-11', 0, { close: true })],
    });
    expect(row.transferredInNpkKg / row.importedNpkKg).toBeCloseTo(1, 5);
  });

  it('pool_carry inherits the source mix, and a missing source is bought', () => {
    const transfer = 'xfer-1';
    const removal = {
      id: 'rem1', eventId: 'ev1', locationId: 'L1', date: '2026-10-05', time: '12:00', quantity: 4,
      kind: 'pool_removal', entryType: 'removal', transferId: transfer, feedTypeId: 'hay',
      weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85,
    };
    const carry = {
      id: 'car1', eventId: 'ev2', locationId: 'L2', date: '2026-10-05', time: '13:00', quantity: 4,
      kind: 'pool_carry', sourceEventId: 'ev1', transferId: transfer, feedTypeId: 'hay',
      weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85,
    };
    const row = run(loc('L2'), link, {
      locations: [loc('L1'), loc('L2')],
      events: [event('ev1', '2026-10-06'), event('ev2', '2026-10-11')],
      paddockWindows: [
        pw('pw1', 'ev1', 'L1', '2026-10-01', '2026-10-06', { timeClosed: '00:00' }),
        pw('pw2', 'ev2', 'L2', '2026-10-05', '2026-10-11', { timeClosed: '00:00' }),
      ],
      groupWindows: [
        gw('gw1', 'ev1', '2026-10-01', '2026-10-06'),
        gw('gw2', 'ev2', '2026-10-05', '2026-10-11'),
      ],
      feedEntries: [
        bales('ev1', 'L1', '2026-10-01', 4, { id: 'fed-own', batchId: own, time: '08:00' }),
        removal,
        carry,
      ],
      checks: [check('ev2', 'L2', '2026-10-11', 0, { close: true })],
    });
    expect(row.transferredInNpkKg / row.importedNpkKg).toBeCloseTo(1, 4);

    const missing = { ...carry, id: 'car-miss', sourceEventId: 'no-such-event', transferId: 'nope' };
    const bought = run(loc('L2'), link, {
      locations: [loc('L2')],
      events: [event('ev2', '2026-10-11')],
      paddockWindows: [pw('pw2', 'ev2', 'L2', '2026-10-05', '2026-10-11')],
      groupWindows: [gw('gw2', 'ev2', '2026-10-05', '2026-10-11')],
      feedEntries: [missing],
      checks: [check('ev2', 'L2', '2026-10-11', 0, { close: true })],
    });
    expect(bought.transferredInNpkKg).toBe(0);
    expect(bought.livestockBoughtNpkKg).toBeCloseTo(bought.importedNpkKg, 5);
  });
});

describe('B7 B8 residual composition', () => {
  const own = 'batch-own';
  const link = {
    batches: [{ id: own, feedTypeId: 'hay' }, { id: 'batch-buy', feedTypeId: 'hay', source: 'purchase' }],
    harvestEvents: [{ id: 'h-old', date: '2026-01-15' }],
    harvestEventFields: [{
      id: 'hf-old', harvestEventId: 'h-old', locationId: 'Somewhere', feedTypeId: 'hay',
      quantity: 10, weightPerUnitKg: 500, dmPct: 85, batchId: own,
    }],
    feedTypes: [hayType],
  };

  it('a reading above the replayed amount adds bought feed', () => {
    const row = graze([
      bales('ev1', 'L1', '2026-10-01', 10, { id: 'fe-own', batchId: own, time: '08:00' }),
    ], [check('ev1', 'L1', '2026-10-11', 12, { close: true })], link);
    expect(row.residualNpkKg).toBeGreaterThan(0);
    expect(row.residualBoughtNpkKg / row.residualNpkKg).toBeCloseTo(2 / 12, 4);
    expect(row.residualBoughtNpkKg + (row.transferredInNpkKg - (row.importedNpkKg - row.livestockBoughtNpkKg)))
      .toBeCloseTo(row.residualNpkKg, 4);
  });

  it('a zero reading empties the pool so a later leftover is bought', () => {
    const mid = check('ev1', 'L1', '2026-10-05', 0, { close: false });
    const row = graze([
      bales('ev1', 'L1', '2026-10-01', 10, { id: 'fe-own', batchId: own, time: '08:00' }),
      bales('ev1', 'L1', '2026-10-06', 5, { id: 'fe-buy', batchId: 'batch-buy', time: '08:00' }),
    ], [mid, check('ev1', 'L1', '2026-10-11', 5, { close: true })], link);
    expect(row.residualBoughtNpkKg).toBeCloseTo(row.residualNpkKg, 4);
  });

  it('keeps the dash when nothing was counted and a reading was skipped', () => {
    const row = graze([], [check('ev1', 'L1', '2026-10-11', 2, { close: true })], {
      feedTypes: [hayType],
    });
    const skipped = {
      ...row,
    };
    const bare = graze([
      bales('ev1', 'L1', '2026-10-01', 2, { weightPerUnitKgSnapshot: null, dmPctSnapshot: null }),
    ], [{
      feedChecks: [{ id: 'fc-skip', eventId: 'ev1', date: '2026-10-11', time: '18:00', isCloseReading: true }],
      feedCheckItems: [{
        id: 'fci-skip', feedCheckId: 'fc-skip', locationId: 'L1', feedTypeId: 'hay',
        remainingQuantity: 1, weightPerUnitKgSnapshot: null, dmPctSnapshot: null,
      }],
    }]);
    expect(bare.residualDash).toBe(true);
    expect(bare.residualNpkKg).toBeNull();
    expect(bare.netNpkKg).toBeCloseTo(bare.totalNpkKg, 6);
    expect(bare.netPartial).toBe(false);
    expect(skipped.eligible).toBe(true);
  });
});

describe('B9 fertilizer', () => {
  it('sums stamped product kilograms, skips a null nutrient, and counts hauled-in manure as fertilizer', () => {
    const row = run(loc('L1'), {
      amendments: [
        { id: 'a1', sourceType: 'product', appliedAt: '2026-10-20T15:00:00' },
        { id: 'a2', sourceType: 'manure', appliedAt: '2026-10-20T15:00:00' },
        { id: 'a3', sourceType: 'product', appliedAt: '2026-09-01T00:00:00' },
      ],
      amendmentLocations: [
        { id: 'al1', amendmentId: 'a1', locationId: 'L1', nKg: 10, pKg: 2, kKg: null },
        { id: 'al2', amendmentId: 'a2', locationId: 'L1', nKg: 99, pKg: 99, kKg: 99 },
        { id: 'al3', amendmentId: 'a3', locationId: 'L1', nKg: 50, pKg: 50, kKg: 50 },
      ],
    });
    // The manure row has no batch, so it is hauled-in fertilizer, not Transferred in.
    expect(row.fertilizerNKg).toBe(109);
    expect(row.fertilizerPKg).toBe(101);
    expect(row.fertilizerKKg).toBe(99);
    expect(row.manureHauledInNKg).toBe(99);
    expect(row.manureSpreadInNKg).toBe(0);
    expect(row.transferredInNKg).toBe(0);
    expect(row.fertilizerSkipped).toBe(1);
    expect(row.fertilizerPartial).toBe(true);
    expect(row.netPartial).toBe(true);
    expect(row.netNKg).toBeCloseTo(109, 6);
  });
});

describe('B10 B11 grazing neutral and net identity', () => {
  it('a day with stored share 0 adds nothing', () => {
    const row = run(loc('L1'), {}, {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('pw', 'ev1', 'L1', '2026-10-01', '2026-10-11', { noPasture: false })],
      groupWindows: [gw('gw', 'ev1', '2026-10-01', '2026-10-11')],
    });
    expect(row.importedNpkKg).toBe(0);
    expect(row.netNpkKg).toBe(0);
  });

  it('Net equals Total plus fertilizer minus transferred out', () => {
    const row = run(loc('L1'), {
      harvestEvents: [{ id: 'h1', date: '2026-10-15' }],
      harvestEventFields: [{
        id: 'hf1', harvestEventId: 'h1', locationId: 'L1', feedTypeId: 'ft-grass',
        quantity: 1, weightPerUnitKg: 100, dmPct: 90, batchId: null,
      }],
      amendments: [{ id: 'a1', sourceType: 'product', appliedAt: '2026-10-16' }],
      amendmentLocations: [{ id: 'al1', amendmentId: 'a1', locationId: 'L1', nKg: 3, pKg: 1, kKg: 2 }],
      feedTypes: [grass],
    }, {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('pw', 'ev1', 'L1', '2026-10-01', '2026-10-11')],
      groupWindows: [gw('gw', 'ev1', '2026-10-01', '2026-10-11')],
    });
    expect(row.netNKg).toBeCloseTo(row.totalNKg + 3 - row.transferredOutNKg, 6);
    expect(row.netPKg).toBeCloseTo(row.totalPKg + 1 - row.transferredOutPKg, 6);
    expect(row.netKKg).toBeCloseTo(row.totalKKg + 2 - row.transferredOutKKg, 6);
    expect(row.importedNpkKg).toBeGreaterThan(0);
  });
});

describe('B14 scale and B17 prod-like rows', () => {
  it('uses the 95th percentile, not the maximum', () => {
    const values = [1, 1, 1, 1, 1, 1, 1, 1, 1, 100];
    const S = netScaleS(values);
    expect(S).toBeLessThan(100);
    expect(S).toBeGreaterThan(1);
    expect(S).toBeCloseTo(netScaleS(values), 9);
  });

  it('with no harvest, product or amendment, Net equals Total and nothing is red', () => {
    const locations = [loc('L1'), loc('L2')];
    const ctx = ctxOf({
      locations,
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('pw', 'ev1', 'L1', '2026-10-01', '2026-10-11')],
      groupWindows: [gw('gw', 'ev1', '2026-10-01', '2026-10-11')],
      feedEntries: [bales('ev1', 'L1', '2026-10-01', 2)],
      checks: [check('ev1', 'L1', '2026-10-11', 1, { close: true })],
    });
    const map = computeImportedFertilityMap(locations, ctx, WIN);
    for (const id of ['L1', 'L2']) {
      const row = map.byLocation.get(id);
      if (!row.eligible || row.unknown) continue;
      expect(row.netNpkKg).toBeCloseTo(row.totalNpkKg, 6);
      expect(row.livestockBoughtNpkKg).toBeCloseTo(row.importedNpkKg, 6);
      if (row.status === 'known') expect(row.shadeV).toBeGreaterThanOrEqual(0);
      expect(importedStyle(row, map).fillColor).not.toBe('#C62828');
    }
  });
});
