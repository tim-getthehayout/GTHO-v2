/**
 * A harvest row with weight but no DM % is unknown dry matter, not 0 kg.
 * valueHarvestRow only. feed-dm.js stays as it is: Number(null) is still 0 there.
 */
import { describe, it, expect } from 'vitest';
import { dmKg } from '../../src/calcs/primitives/feed-dm.js';
import { valueHarvestRow, buildNutrientLedger } from '../../src/calcs/nutrient-flow.js';
import { computeLocationReport } from '../../src/calcs/location-report.js';
import { hayHarvestedSeason } from '../../src/calcs/hay-harvested.js';
import '../../src/calcs/register-all.js';

const feedType = { id: 'ft', name: 'Hay', unit: 'bale', nPct: 10, pPct: 5, kPct: 2, dmPct: 80 };

describe('valueHarvestRow missing DM %', () => {
  it('leaves dmKg(null percent) at 0 so the primitive is unchanged', () => {
    expect(dmKg(4, { weight: 400, dmPct: null })).toBe(0);
  });

  it('counts a known weight with no DM % anywhere as unknown, and does not book nutrients', () => {
    const valued = valueHarvestRow(
      { quantity: 4, weightPerUnitKg: 400, dmPct: null, feedTypeId: 'ft' },
      { batch: { dmPct: null }, feedType: { id: 'ft', dmPct: null, nPct: 10, pPct: 5, kPct: 2 } },
    );
    expect(valued).toEqual({ dm: null, n: null, p: null, k: null, qtyKnown: true, dmKnown: false });
  });

  it('keeps a present DM % from the row, the batch, or the feed type', () => {
    const fromType = valueHarvestRow(
      { quantity: 4, weightPerUnitKg: 400, dmPct: null, feedTypeId: 'ft' },
      { feedType, feedTypes: { ft: feedType } },
    );
    expect(fromType).toEqual({ dm: 1280, n: 128, p: 64, k: 25.6, qtyKnown: true, dmKnown: true });

    const fromBatch = valueHarvestRow(
      { quantity: 4, weightPerUnitKg: 400, dmPct: null, feedTypeId: 'ft', batchId: 'b' },
      { batch: { id: 'b', dmPct: 50, feedTypeId: 'ft' }, feedTypes: { ft: { id: 'ft', nPct: 10, pPct: 5, kPct: 2 } } },
    );
    expect(fromBatch.dm).toBe(800);
    expect(fromBatch.dmKnown).toBe(true);
    expect(fromBatch.qtyKnown).toBe(true);
    expect(fromBatch.n).toBe(80);
  });

  it('still treats a bad quantity or a missing weight as unknown dry matter', () => {
    expect(valueHarvestRow({ quantity: 0, weightPerUnitKg: 400, dmPct: 80 }).qtyKnown).toBe(false);
    const noWeight = valueHarvestRow({ quantity: 4, weightPerUnitKg: null, dmPct: 80 });
    expect(noWeight.qtyKnown).toBe(true);
    expect(noWeight.dmKnown).toBe(false);
    expect(noWeight.dm).toBeNull();
  });

  it('treats a stored 0% as absent when nothing else supplies a DM %', () => {
    const valued = valueHarvestRow({ quantity: 4, weightPerUnitKg: 400, dmPct: 0 });
    expect(valued).toEqual({ dm: null, n: null, p: null, k: null, qtyKnown: true, dmKnown: false });
  });
});

describe('nutrient ledger and Location report', () => {
  const season = hayHarvestedSeason('2026-06-15', null);
  const window = { windowStart: season.start, windowEnd: season.end, today: season.end };

  function ledger(row, types) {
    return buildNutrientLedger({
      ...window,
      harvestEvents: [{ id: 'he', date: season.start }],
      harvestEventFields: [{ id: 'hf', harvestEventId: 'he', locationId: 'field', feedTypeId: 'ft', ...row }],
      feedTypes: types,
      batches: [],
    });
  }

  it('skips a harvest whose DM % is missing and still books one whose DM % is present', () => {
    const skipped = ledger(
      { quantity: 4, weightPerUnitKg: 400, dmPct: null },
      [{ id: 'ft', name: 'Hay', unit: 'bale', nPct: 10, pPct: 5, kPct: 2 }],
    ).harvestByLocation.get('field');
    expect(skipped).toEqual({ n: 0, p: 0, k: 0, skipped: 1 });

    const booked = ledger(
      { quantity: 4, weightPerUnitKg: 400, dmPct: 80 },
      [{ id: 'ft', name: 'Hay', unit: 'bale', nPct: 10, pPct: 5, kPct: 2 }],
    ).harvestByLocation.get('field');
    expect(booked).toEqual({ n: 128, p: 64, k: 25.6, skipped: 0 });
  });

  function locationReport(fields, types) {
    return computeLocationReport({
      locations: [{ id: 'field', name: 'North field', type: 'land', landUse: 'pasture', areaHectares: 2 }],
      harvestEvents: [{ id: 'he', date: season.start }],
      harvestEventFields: fields,
      feedTypes: types,
      batches: [],
      ...window,
      tz: 'UTC',
    });
  }

  it('shows unknown harvest DM on the Location report when DM % is missing, and the same DM when it is present', () => {
    const missing = locationReport(
      [{ id: 'hf', harvestEventId: 'he', locationId: 'field', feedTypeId: 'ft', quantity: 4, weightPerUnitKg: 400, dmPct: null }],
      [{ id: 'ft', name: 'Hay', unit: 'bale' }],
    );
    const missingRow = missing.rows.find((row) => row.locationId === 'field');
    expect(missingRow.harvest.dmKg).toBeNull();
    expect(missingRow.harvest.asHarvested).toEqual([{ unit: 'bale', quantity: 4 }]);

    const present = locationReport(
      [{ id: 'hf', harvestEventId: 'he', locationId: 'field', feedTypeId: 'ft', quantity: 4, weightPerUnitKg: 400, dmPct: 80 }],
      [{ id: 'ft', name: 'Hay', unit: 'bale' }],
    );
    const presentRow = present.rows.find((row) => row.locationId === 'field');
    expect(presentRow.harvest.dmKg).toBe(1280);
    expect(presentRow.harvest.dmPartial).toBe(false);
  });
});
