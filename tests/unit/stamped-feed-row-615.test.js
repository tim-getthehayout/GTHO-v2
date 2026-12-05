/**
 * @file #615 F1 — one shared stamped-row rule, applied at each named call site.
 * Synthetic ids only. Does not cover the Apply button or F2–F4.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { feedSnapshot, isStampedFeedRow } from '../../src/calcs/feed-pools.js';
import { storedFedByDate, sumFed } from '../../src/calcs/stored-forage-cost.js';
import { residualFeedNpkForLocation } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { computeFeedEntryDm, feedEntryDmConversion } from '../../src/features/events/detail.js';
import { reportFeedEntryTotals } from '../../src/features/reports/index.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';

beforeAll(() => setLocale('en', enLocale));

const LIVE = { id: 'batch-615-live', feedTypeId: 'ft-615-hay', unit: 'bale', weightPerUnitKg: 400, dmPct: 90, costPerUnit: 40 };
const SNAP = { unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 };
const BATCHES = [LIVE];

const event = { id: 'event-615-1', dateOut: '2026-10-10' };
const closeCheck = { id: 'check-615-close', eventId: 'event-615-1', date: '2026-10-10', time: '12:00', isCloseReading: true };
const residualBase = {
  windowStart: '2026-10-01',
  windowEnd: '2026-10-31',
  events: [event],
  feedChecks: [closeCheck],
  batches: BATCHES,
  feedTypes: [{ id: 'ft-615-hay', unit: 'bale', nPct: 2, pPct: 1, kPct: 3, dmPct: 90 }],
};

function residualOf(item) {
  return residualFeedNpkForLocation('loc-615-p', {
    ...residualBase,
    feedCheckItems: [{
      id: 'item-615-1',
      feedCheckId: 'check-615-close',
      locationId: 'loc-615-p',
      remainingQuantity: 2,
      batchId: null,
      feedTypeId: null,
      ...item,
    }],
  });
}

describe('isStampedFeedRow (#615 F1)', () => {
  it('is stamped when the row has kind', () => {
    expect(isStampedFeedRow({ kind: 'inventory_feeding' })).toBe(true);
  });

  it('is stamped when the row has feedTypeId', () => {
    expect(isStampedFeedRow({ feedTypeId: 'ft-615-hay' })).toBe(true);
  });

  it('is stamped when the row has a batch plus both weight and DM snapshots', () => {
    expect(isStampedFeedRow({ batchId: 'batch-615-live', ...SNAP })).toBe(true);
  });

  it('treats a 0 snapshot as present', () => {
    expect(isStampedFeedRow({
      batchId: 'batch-615-live',
      weightPerUnitKgSnapshot: 0,
      dmPctSnapshot: 0,
    })).toBe(true);
  });

  it('is unstamped when a batch is missing either snapshot', () => {
    expect(isStampedFeedRow({ batchId: 'batch-615-live', weightPerUnitKgSnapshot: 500 })).toBe(false);
    expect(isStampedFeedRow({ batchId: 'batch-615-live', dmPctSnapshot: 80 })).toBe(false);
    expect(isStampedFeedRow({ batchId: 'batch-615-live' })).toBe(false);
  });

  it('is unstamped when both snapshots exist but there is no batch, kind, or feed type', () => {
    expect(isStampedFeedRow({ ...SNAP })).toBe(false);
  });

  it('is unstamped for a missing row', () => {
    expect(isStampedFeedRow(null)).toBe(false);
    expect(isStampedFeedRow(undefined)).toBe(false);
  });
});

describe('feedSnapshot (#615 F1)', () => {
  it('uses row snapshots when kind is set, not the live lot', () => {
    const snap = feedSnapshot({ kind: 'inventory_feeding', batchId: 'batch-615-live', ...SNAP }, BATCHES);
    expect(snap).toMatchObject({ weight: 500, dmPct: 80, unit: 'bale' });
  });

  it('uses row snapshots when feedTypeId is set, not the live lot', () => {
    const snap = feedSnapshot({
      feedTypeId: 'ft-615-hay',
      batchId: null,
      weightPerUnitKgSnapshot: 500,
      dmPctSnapshot: 80,
      unitSnapshot: 'bale',
    }, BATCHES);
    expect(snap).toMatchObject({ feedTypeId: 'ft-615-hay', weight: 500, dmPct: 80 });
  });

  it('uses row snapshots for a legacy batch row with both snapshots, and reads feed type from the lot', () => {
    const snap = feedSnapshot({ batchId: 'batch-615-live', ...SNAP }, BATCHES);
    expect(snap).toMatchObject({ feedTypeId: 'ft-615-hay', weight: 500, dmPct: 80, unit: 'bale' });
  });

  it('uses the live lot when a batch row is missing a snapshot', () => {
    const missingDm = feedSnapshot({ batchId: 'batch-615-live', weightPerUnitKgSnapshot: 500 }, BATCHES);
    expect(missingDm).toMatchObject({ feedTypeId: 'ft-615-hay', weight: 400, dmPct: 90 });
    const missingWeight = feedSnapshot({ batchId: 'batch-615-live', dmPctSnapshot: 80 }, BATCHES);
    expect(missingWeight).toMatchObject({ weight: 400, dmPct: 90 });
    const none = feedSnapshot({ batchId: 'batch-615-live' }, BATCHES);
    expect(none).toMatchObject({ weight: 400, dmPct: 90 });
  });

  it('does not fall back to the live lot for a stamped row with a blank snapshot', () => {
    const snap = feedSnapshot({
      kind: 'inventory_feeding',
      batchId: 'batch-615-live',
      weightPerUnitKgSnapshot: 500,
      dmPctSnapshot: null,
    }, BATCHES);
    expect(snap.weight).toBe(500);
    expect(snap.dmPct).toBeNull();
  });

  it('a 0 weight or 0 DM snapshot is used as 0, not the live lot', () => {
    const zeroDm = feedSnapshot({
      kind: 'inventory_feeding',
      batchId: 'batch-615-live',
      weightPerUnitKgSnapshot: 500,
      dmPctSnapshot: 0,
    }, BATCHES);
    expect(zeroDm).toMatchObject({ weight: 500, dmPct: 0 });
    const zeroWeight = feedSnapshot({
      kind: 'inventory_feeding',
      batchId: 'batch-615-live',
      weightPerUnitKgSnapshot: 0,
      dmPctSnapshot: 80,
    }, BATCHES);
    expect(zeroWeight).toMatchObject({ weight: 0, dmPct: 80 });
  });
});

describe('rowSnapshot via storedFedByDate (#615 F1)', () => {
  const from = '2026-10-01';
  const to = '2026-10-31';
  const today = '2026-10-31';

  it('prices aside, a legacy batch+snapshot feeding uses the stamped conversion, not the live lot', () => {
    const entries = [{
      id: 'entry-615-legacy-stamped',
      kind: null,
      entryType: 'delivery',
      batchId: 'batch-615-live',
      date: '2026-10-10',
      quantity: 2,
      ...SNAP,
    }];
    const total = sumFed(storedFedByDate({ entries, batches: BATCHES, from, to, today }), from, to);
    // 2 × 500 × 0.80 = 800 kg DM (live lot would be 2 × 400 × 0.90 = 720)
    expect(total.dmKg).toBeCloseTo(800, 6);
    expect(total.unknownRows).toBe(0);
  });

  it('a legacy batch feeding with no snapshots still follows the live lot', () => {
    const entries = [{
      id: 'entry-615-legacy-live',
      kind: null,
      entryType: 'delivery',
      batchId: 'batch-615-live',
      date: '2026-10-10',
      quantity: 2,
    }];
    const total = sumFed(storedFedByDate({ entries, batches: BATCHES, from, to, today }), from, to);
    expect(total.dmKg).toBeCloseTo(720, 6);
  });

  it('a kind row with a blank DM snapshot stays unknown and does not read the live lot', () => {
    const entries = [{
      id: 'entry-615-kind-blank',
      kind: 'inventory_feeding',
      entryType: 'delivery',
      batchId: 'batch-615-live',
      date: '2026-10-10',
      quantity: 2,
      weightPerUnitKgSnapshot: 500,
      dmPctSnapshot: null,
    }];
    const total = sumFed(storedFedByDate({ entries, batches: BATCHES, from, to, today }), from, to);
    expect(total.dmKg).toBeNull();
    expect(total.unknownRows).toBe(1);
  });

  it('a 0-DM snapshot yields 0 kg DM, not the live lot', () => {
    const entries = [{
      id: 'entry-615-zero-dm',
      kind: 'inventory_feeding',
      entryType: 'delivery',
      batchId: 'batch-615-live',
      date: '2026-10-10',
      quantity: 2,
      weightPerUnitKgSnapshot: 500,
      dmPctSnapshot: 0,
    }];
    const total = sumFed(storedFedByDate({ entries, batches: BATCHES, from, to, today }), from, to);
    expect(total.dmKg).toBeCloseTo(0, 6);
    expect(total.unknownRows).toBe(0);
  });
});

describe('residualFeedNpkForLocation (#615 F1)', () => {
  it('uses snapshots for a feed-type close item, not a later lot edit', () => {
    const r = residualOf({ feedTypeId: 'ft-615-hay', ...SNAP });
    // 2 × 500 × 0.80 = 800 kg DM → N 16, P 8, K 24
    expect(r).toMatchObject({ nKg: 16, pKg: 8, kKg: 24, known: true, skippedNoWeightDm: 0 });
  });

  it('uses snapshots for a legacy check item with a batch and both snapshots', () => {
    const r = residualOf({ batchId: 'batch-615-live', feedTypeId: null, ...SNAP });
    expect(r).toMatchObject({ nKg: 16, pKg: 8, kKg: 24, known: true, skippedNoWeightDm: 0 });
  });

  it('uses the live lot for an unstamped legacy check item', () => {
    const r = residualOf({ batchId: 'batch-615-live', feedTypeId: null });
    // 2 × 400 × 0.90 = 720 kg DM → N 14.4, P 7.2, K 21.6
    expect(r.nKg).toBeCloseTo(14.4, 5);
    expect(r.pKg).toBeCloseTo(7.2, 5);
    expect(r.kKg).toBeCloseTo(21.6, 5);
    expect(r.skippedNoWeightDm).toBe(0);
  });

  it('does not fall back to the live lot for a stamped item with a blank snapshot', () => {
    const r = residualOf({
      batchId: 'batch-615-live',
      feedTypeId: 'ft-615-hay',
      weightPerUnitKgSnapshot: 500,
      dmPctSnapshot: null,
    });
    expect(r).toMatchObject({ nKg: 0, pKg: 0, kKg: 0, known: true, skippedNoWeightDm: 1 });
  });

  it('a 0-DM snapshot stays stamped and yields 0 NPK, not the live lot', () => {
    const r = residualOf({
      batchId: 'batch-615-live',
      feedTypeId: 'ft-615-hay',
      weightPerUnitKgSnapshot: 500,
      dmPctSnapshot: 0,
    });
    // 0 DM is skipped (adds 0); the live lot would be 14.4 / 7.2 / 21.6.
    expect(r).toMatchObject({ nKg: 0, pKg: 0, kKg: 0, known: true, skippedNoWeightDm: 1 });
  });
});

describe('feedEntryDmConversion at the detail.js caller (#615 F1)', () => {
  it('uses the snapshot conversion for a kind row', () => {
    const row = { kind: 'inventory_feeding', batchId: 'batch-615-live', ...SNAP };
    const conv = feedEntryDmConversion(row, feedSnapshot(row, BATCHES), LIVE);
    expect(conv).toEqual({ weightPerUnitKg: 500, dmPct: 80 });
    expect(computeFeedEntryDm(2, conv, 'metric').text).toBe('800 kg DM');
  });

  it('uses the snapshot conversion for a legacy batch+snapshot row', () => {
    const row = { batchId: 'batch-615-live', ...SNAP };
    const conv = feedEntryDmConversion(row, feedSnapshot(row, BATCHES), LIVE);
    expect(conv).toEqual({ weightPerUnitKg: 500, dmPct: 80 });
    expect(computeFeedEntryDm(2, conv, 'metric').text).toBe('800 kg DM');
  });

  it('uses the live lot for an unstamped legacy row', () => {
    const row = { batchId: 'batch-615-live' };
    const conv = feedEntryDmConversion(row, feedSnapshot(row, BATCHES), LIVE);
    expect(conv).toBe(LIVE);
    expect(computeFeedEntryDm(2, conv, 'metric').text).toBe('720 kg DM');
  });

  it('shows missing when a stamped row has a blank snapshot, rather than the live lot', () => {
    const row = { kind: 'inventory_feeding', batchId: 'batch-615-live', weightPerUnitKgSnapshot: 500, dmPctSnapshot: null };
    const conv = feedEntryDmConversion(row, feedSnapshot(row, BATCHES), LIVE);
    expect(conv).toEqual({ weightPerUnitKg: 500, dmPct: null });
    expect(computeFeedEntryDm(2, conv, 'metric').missing).toBe(true);
  });

  it('a 0-DM snapshot stays the stamped conversion, not the live lot', () => {
    const row = { kind: 'inventory_feeding', batchId: 'batch-615-live', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 0 };
    const conv = feedEntryDmConversion(row, feedSnapshot(row, BATCHES), LIVE);
    expect(conv).toEqual({ weightPerUnitKg: 500, dmPct: 0 });
    expect(conv).not.toBe(LIVE);
    // computeFeedEntryDm treats dmPct > 0 as required, so the line is missing
    // rather than "0 kg DM" — and it must not show the live lot 720 kg DM.
    const dm = computeFeedEntryDm(2, conv, 'metric');
    expect(dm.missing).toBe(true);
    expect(dm.text).not.toBe('720 kg DM');
  });
});

describe('reportFeedEntryTotals (#615 F1)', () => {
  it('uses snapshots for a kind delivery, not the live lot', () => {
    const r = reportFeedEntryTotals([{
      id: 'entry-615-rep-kind',
      kind: 'inventory_feeding',
      batchId: 'batch-615-live',
      quantity: 2,
      ...SNAP,
    }], BATCHES);
    expect(r.totalDmKg).toBeCloseTo(800, 6);
    expect(r.unknownPoolDm).toBe(false);
    expect(r.costEntries).toEqual([{ qtyUnits: 2, costPerUnit: 40 }]);
  });

  it('uses snapshots for a legacy batch+snapshot delivery', () => {
    const r = reportFeedEntryTotals([{
      id: 'entry-615-rep-legacy-stamped',
      kind: null,
      batchId: 'batch-615-live',
      quantity: 2,
      ...SNAP,
    }], BATCHES);
    expect(r.totalDmKg).toBeCloseTo(800, 6);
    expect(r.costEntries).toEqual([{ qtyUnits: 2, costPerUnit: 40 }]);
  });

  it('uses the live lot for an unstamped legacy delivery', () => {
    const r = reportFeedEntryTotals([{
      id: 'entry-615-rep-legacy-live',
      kind: null,
      batchId: 'batch-615-live',
      quantity: 2,
    }], BATCHES);
    expect(r.totalDmKg).toBeCloseTo(720, 6);
  });

  it('subtracts a stamped pool_removal and flags unknown conversion on a stamped row with a blank snapshot', () => {
    const r = reportFeedEntryTotals([
      {
        id: 'entry-615-rep-removal',
        kind: 'pool_removal',
        batchId: 'batch-615-live',
        quantity: 1,
        ...SNAP,
      },
      {
        id: 'entry-615-rep-blank',
        kind: 'inventory_feeding',
        batchId: 'batch-615-live',
        quantity: 1,
        weightPerUnitKgSnapshot: 500,
        dmPctSnapshot: null,
      },
    ], BATCHES);
    expect(r.totalDmKg).toBeCloseTo(-400, 6);
    expect(r.unknownPoolDm).toBe(true);
    expect(r.costEntries).toEqual([{ qtyUnits: 1, costPerUnit: 40 }]);
  });

  it('a 0-DM or 0-weight snapshot yields 0 kg DM, not the live lot', () => {
    const zeroDm = reportFeedEntryTotals([{
      id: 'entry-615-rep-zero-dm',
      kind: 'inventory_feeding',
      batchId: 'batch-615-live',
      quantity: 2,
      unitSnapshot: 'bale',
      weightPerUnitKgSnapshot: 500,
      dmPctSnapshot: 0,
    }], BATCHES);
    expect(zeroDm.totalDmKg).toBeCloseTo(0, 6);
    expect(zeroDm.unknownPoolDm).toBe(false);

    const zeroWeight = reportFeedEntryTotals([{
      id: 'entry-615-rep-zero-wt',
      kind: 'inventory_feeding',
      batchId: 'batch-615-live',
      quantity: 2,
      unitSnapshot: 'bale',
      weightPerUnitKgSnapshot: 0,
      dmPctSnapshot: 80,
    }], BATCHES);
    expect(zeroWeight.totalDmKg).toBeCloseTo(0, 6);
    expect(zeroWeight.unknownPoolDm).toBe(false);
  });
});
