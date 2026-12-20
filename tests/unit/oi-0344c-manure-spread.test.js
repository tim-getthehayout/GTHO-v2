/**
 * Manure spread classification, confinement capture, Record amendment A/C, and the ledger.
 * Screen tests use the seeded store. Pure tests pass rows straight to the calcs.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { resetForms, seed, fill, OP, FARM } from './manual-entry-helpers.js';
import { getAll, getById } from '../../src/data/store.js';
import { UNIT_STANDARDS } from '../../src/utils/unit-standards.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import * as Location from '../../src/entities/location.js';
import * as Unit from '../../src/entities/input-product-unit.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindow from '../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../src/entities/event-group-window.js';
import * as Group from '../../src/entities/group.js';
import * as Manure from '../../src/entities/manure-batch.js';
import * as Amendment from '../../src/entities/amendment.js';
import * as AmendmentLocation from '../../src/entities/amendment-location.js';
import * as ManureTxn from '../../src/entities/manure-batch-transaction.js';
import { openAmendmentSheet, renderAmendmentsScreen } from '../../src/features/amendments/entry.js';
import { renderManureScreen } from '../../src/features/amendments/manure.js';
import {
  CAPTURE_BATCH_PREFIX, findCaptureBatch, classifyManureSpread, confinementDayShare, manureCaptureAt, spreadFromStockpile,
} from '../../src/calcs/manure-capture.js';
import { computeImportedFertility } from '../../src/calcs/imported-fertility.js';
import '../../src/calcs/register-all.js';

const DAY = '2026-06-01';
const NEXT = '2026-06-02';
const U = (name) => UNIT_STANDARDS.find((r) => r.table === 'input_product_units' && r.name === name).id;
const KG = U('kg');
const LB = U('lb');
const TON = U('ton');
const BAG = U('bag');
const NORTH = 'field-north';
const SOUTH = 'field-south';
const CORRAL = 'corral';
const BARN = 'barn';

function confinement(over = {}) {
  return { id: 'C1', name: 'Corral', type: 'confinement', capturePercent: 80, ...over };
}

function stay(location, extra = {}) {
  return {
    date: DAY,
    today: DAY,
    events: [{ id: 'ev1' }],
    paddockWindows: [{
      id: 'pw1', eventId: 'ev1', locationId: location.id, dateOpened: DAY, timeOpened: '00:00', areaPct: 100,
    }],
    groupWindows: [
      { id: 'gw1', eventId: 'ev1', groupId: 'g1', dateJoined: DAY, timeJoined: '00:00', dateLeft: NEXT, headCount: 1, avgWeightKg: 1000 },
      { id: 'gw2', eventId: 'ev1', groupId: 'g2', dateJoined: DAY, timeJoined: '00:00', dateLeft: NEXT, headCount: 1, avgWeightKg: 1000 },
    ],
    locations: extra.locations || [location],
    amendments: [],
    amendmentLocations: [],
    manureBatches: [],
    ...extra,
  };
}

function windowOf(id, locationId, areaPct = 100) {
  return { id, locationId, areaPct, eventId: 'ev1', dateOpened: DAY, timeOpened: '00:00' };
}

let panel;
const openSheet = () => {
  openAmendmentSheet(null, OP);
  panel = document.getElementById('amendment-sheet-panel');
};
const tq = (id) => panel.querySelector(`[data-testid="${id}"]`);
const save = () => tq('amendment-save').click();
const status = () => tq('amendment-status').textContent;
const chooseManure = () => tq('amendment-source-manure').click();

function seedUnits() {
  for (const [id, name] of [[KG, 'kg'], [LB, 'lb'], [TON, 'ton'], [BAG, 'bag']]) {
    seed('inputProductUnits', Unit, { id, name });
  }
}

function seedStay({ capturePercent = 80, withAnimals = true, confinements = null } = {}) {
  resetForms('metric');
  seedUnits();
  const yards = confinements || [{ id: CORRAL, name: 'Corral', capturePercent }];
  for (const yard of yards) {
    seed('locations', Location, {
      id: yard.id, farmId: FARM, name: yard.name, type: 'confinement', capturePercent: yard.capturePercent,
    });
  }
  seed('locations', Location, { id: NORTH, farmId: FARM, name: 'North pasture', type: 'land', landUse: 'pasture', areaHectares: 2 });
  seed('locations', Location, { id: SOUTH, farmId: FARM, name: 'South pasture', type: 'land', landUse: 'pasture', areaHectares: 6 });
  if (!withAnimals) return;
  seed('groups', Group, { id: 'g1', name: 'Herd' });
  seed('events', EventEntity, { id: 'ev1', farmId: FARM });
  seed('eventPaddockWindows', PaddockWindow, {
    id: 'pw1', eventId: 'ev1', locationId: CORRAL, dateOpened: DAY, timeOpened: '00:00', areaPct: 100,
  });
  seed('eventGroupWindows', GroupWindow, {
    id: 'gw1', eventId: 'ev1', groupId: 'g1', dateJoined: DAY, timeJoined: '00:00', dateLeft: NEXT, headCount: 1, avgWeightKg: 1000,
  });
}

function pickConfinement(id = CORRAL) {
  chooseManure();
  fill(panel, '[data-testid="amendment-date"]', DAY, 'change');
  fill(panel, '[data-testid="amendment-confinement"]', id, 'change');
}

function pickFields() {
  tq(`amendment-loc-${NORTH}`).click();
  tq(`amendment-loc-${SOUTH}`).click();
}

function captureNow(id = CORRAL) {
  const loc = getById('locations', id);
  return manureCaptureAt(loc, {
    date: DAY,
    today: getLocalTodayStr(),
    events: getAll('events'),
    paddockWindows: getAll('eventPaddockWindows'),
    groupWindows: getAll('eventGroupWindows'),
    locations: getAll('locations'),
    amendments: getAll('amendments'),
    amendmentLocations: getAll('amendmentLocations'),
    manureBatches: getAll('manureBatches'),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('C1 capture', () => {
  it('a pure confinement day at 80% capture is deposited times 0.8, and animal-days sum', () => {
    const loc = confinement();
    const result = manureCaptureAt(loc, stay(loc));
    expect(result.estimated).toBe(true);
    expect(result.partial).toBe(false);
    expect(result.animalDays).toBeCloseTo(2, 5);
    expect(result.deposited.n).toBeCloseTo(0.7, 6);
    expect(result.deposited.p).toBeCloseTo(0.16, 6);
    expect(result.deposited.k).toBeCloseTo(0.5, 6);
    expect(result.captured.n).toBeCloseTo(result.deposited.n * 0.8, 8);
    expect(result.captured.p).toBeCloseTo(result.deposited.p * 0.8, 8);
    expect(result.captured.k).toBeCloseTo(result.deposited.k * 0.8, 8);
    expect(result.notCaptured.n).toBeCloseTo(result.deposited.n * 0.2, 8);
    expect(result.stockpile.n).toBeCloseTo(result.captured.n, 8);
    expect(result.exceedsCapture).toBe(false);
  });
});

describe('C2 confinement share', () => {
  const corral = { id: 'C1', type: 'confinement', name: 'Corral' };
  const shed = { id: 'C2', type: 'confinement', name: 'Shed' };
  const pasture = { id: 'P1', type: 'land', landUse: 'pasture', name: 'North', areaHectares: 3 };

  it('an area-less confinement beside a pasture gets 1 divided by the pool, not the strip share', () => {
    const pool = [windowOf('a', 'C1', 100), windowOf('b', 'P1', 100)];
    const share = confinementDayShare(pool, 'C1', [corral, { ...pasture, areaHectares: 4 }]);
    expect(share).toBe(0.5);
    expect(share).not.toBe(0);
  });

  it('uses the area strip share when every confinement window has area', () => {
    const pool = [windowOf('a', 'C1'), windowOf('b', 'P1')];
    const share = confinementDayShare(pool, 'C1', [{ ...corral, areaHectares: 1 }, pasture]);
    expect(share).toBeCloseTo(0.25, 6);
  });

  it('splits several confinements equally even when their areas differ', () => {
    const pool = [windowOf('a', 'C1'), windowOf('b', 'C2'), windowOf('c', 'C1')];
    const locations = [{ ...corral, areaHectares: 1 }, { ...shed, areaHectares: 9 }];
    expect(confinementDayShare(pool, 'C1', locations)).toBeCloseTo(2 / 3, 6);
    expect(confinementDayShare(pool, 'C2', locations)).toBeCloseTo(1 / 3, 6);
  });
});

describe('C3 capture percent and unknown slices', () => {
  it('blank or 0 Capture % is not estimated', () => {
    for (const capturePercent of [null, 0, -5, '']) {
      const loc = confinement({ capturePercent });
      const result = manureCaptureAt(loc, stay(loc));
      expect(result.estimated).toBe(false);
      expect(result.captured).toBeNull();
      expect(result.stockpile).toBeNull();
      expect(result.exceedsCapture).toBe(false);
    }
  });

  it('an unknown-weight slice marks partial and does not add animal-days', () => {
    const loc = confinement();
    const ctx = stay(loc);
    ctx.groupWindows.push({
      id: 'gw-unknown', eventId: 'ev1', groupId: 'g3', dateJoined: DAY, timeJoined: '00:00', dateLeft: NEXT, headCount: 4, avgWeightKg: 0,
    });
    const result = manureCaptureAt(loc, ctx);
    expect(result.partial).toBe(true);
    expect(result.animalDays).toBeCloseTo(2, 5);
    expect(result.captured.n).toBeCloseTo(0.56, 6);
  });
});

describe('C4 stockpile', () => {
  it('subtracts capture and typed-from-confinement spreads and flags a negative stockpile', () => {
    const loc = confinement();
    const captureBatch = { id: 'cap', label: `${CAPTURE_BATCH_PREFIX}Old name`, sourceLocationId: 'C1', createdAt: '2026-01-01T00:00:00.000Z' };
    const typed = { id: 'typed', label: 'Lab pack', sourceLocationId: 'C1', createdAt: '2026-02-01T00:00:00.000Z' };
    const hauled = { id: 'hauled', label: 'Neighbor', sourceLocationId: null };
    const ctx = stay(loc, {
      manureBatches: [captureBatch, typed, hauled],
      amendments: [
        { id: 'a-cap', sourceType: 'manure', manureBatchId: 'cap', appliedAt: '2026-06-01T12:00:00.000Z' },
        { id: 'a-typed', sourceType: 'manure', manureBatchId: 'typed', appliedAt: '2026-06-01T12:00:00.000Z' },
        { id: 'a-hauled', sourceType: 'manure', manureBatchId: 'hauled', appliedAt: '2026-06-01T12:00:00.000Z' },
      ],
      amendmentLocations: [
        { amendmentId: 'a-cap', nKg: 1, pKg: 0, kKg: 0 },
        { amendmentId: 'a-typed', nKg: 0, pKg: 0, kKg: 0.1 },
        { amendmentId: 'a-hauled', nKg: 50, pKg: 50, kKg: 50 },
      ],
    });
    const result = manureCaptureAt(loc, ctx);
    expect(result.captured.n).toBeCloseTo(0.56, 6);
    expect(result.spread.n).toBeCloseTo(1, 6);
    expect(result.spread.k).toBeCloseTo(0.1, 6);
    expect(result.stockpile.n).toBeLessThan(0);
    expect(result.stockpile.n).toBeCloseTo(0.56 - 1, 6);
    expect(result.exceedsCapture).toBe(true);
    expect(spreadFromStockpile(result.stockpile, 1).n).toBe(0);
    expect(spreadFromStockpile(result.stockpile, 1).p).toBeCloseTo(result.stockpile.p, 6);
  });
});

describe('C8 classification', () => {
  const corral = confinement();
  const land = { id: 'P1', type: 'land', landUse: 'pasture', name: 'North' };
  const locations = [corral, land];

  it('keeps a capture batch after the confinement is renamed, and sorts oldest createdAt then id', () => {
    const older = { id: 'b', label: `${CAPTURE_BATCH_PREFIX}Former`, sourceLocationId: 'C1', createdAt: '2026-01-02T00:00:00.000Z' };
    const newer = { id: 'a', label: `${CAPTURE_BATCH_PREFIX}Former`, sourceLocationId: 'C1', createdAt: '2026-03-01T00:00:00.000Z' };
    const sameTime = { id: 'c', label: `${CAPTURE_BATCH_PREFIX}Former`, sourceLocationId: 'C1', createdAt: '2026-01-02T00:00:00.000Z' };
    expect(findCaptureBatch('C1', [newer, sameTime, older], locations).id).toBe('b');
    expect(classifyManureSpread({ sourceType: 'manure', manureBatchId: 'b' }, { manureBatches: [older], locations })).toBe('capture');
  });

  it('types a confinement batch as typed-from-confinement and everything else as hauled-in', () => {
    const typed = { id: 't', label: 'Lab pack', sourceLocationId: 'C1' };
    const noSource = { id: 'n', label: 'Delivered', sourceLocationId: null };
    const landSource = { id: 'l', label: 'Field pile', sourceLocationId: 'P1' };
    const ctx = { manureBatches: [typed, noSource, landSource], locations };
    expect(classifyManureSpread({ sourceType: 'manure', manureBatchId: 't' }, ctx)).toBe('typed-confinement');
    expect(classifyManureSpread({ sourceType: 'manure', manureBatchId: 'n' }, ctx)).toBe('hauled-in');
    expect(classifyManureSpread({ sourceType: 'manure', manureBatchId: 'l' }, ctx)).toBe('hauled-in');
    expect(classifyManureSpread({ sourceType: 'manure', manureBatchId: null }, ctx)).toBe('hauled-in');
    expect(classifyManureSpread({ sourceType: 'product', manureBatchId: 't' }, ctx)).toBeNull();
  });
});

describe('C9 ledger', () => {
  const pasture = { id: 'P1', name: 'North', type: 'land', landUse: 'pasture', areaHectares: 4 };
  const crop = { id: 'CROP', name: 'Hay field', type: 'land', landUse: 'crop', areaHectares: 4 };
  const corral = { id: 'C1', name: 'Corral', type: 'confinement', capturePercent: 80 };
  const win = { windowStart: '2026-06-01', windowEnd: '2026-06-30', today: '2026-06-30' };

  function rowOf(location, extra) {
    return computeImportedFertility(location, {
      ...win,
      locations: [pasture, crop, corral],
      manureBatches: [
        { id: 'cap', label: `${CAPTURE_BATCH_PREFIX}Corral`, sourceLocationId: 'C1' },
        { id: 'lab', label: 'Lab pack', sourceLocationId: 'C1' },
        { id: 'buy', label: 'Neighbor', sourceLocationId: null },
      ],
      ...extra,
    });
  }

  it('books confinement manure as Transferred in and hauled-in manure as Fertilizer', () => {
    const row = rowOf(pasture, {
      amendments: [
        { id: 'spread', sourceType: 'manure', manureBatchId: 'cap', appliedAt: '2026-06-10T12:00:00.000Z' },
        { id: 'lab', sourceType: 'manure', manureBatchId: 'lab', appliedAt: '2026-06-11T12:00:00.000Z' },
        { id: 'buy', sourceType: 'manure', manureBatchId: 'buy', appliedAt: '2026-06-12T12:00:00.000Z' },
        { id: 'legacy', sourceType: 'manure', manureBatchId: null, appliedAt: '2026-06-13T12:00:00.000Z' },
      ],
      amendmentLocations: [
        { amendmentId: 'spread', locationId: 'P1', nKg: 4, pKg: 1, kKg: 2 },
        { amendmentId: 'lab', locationId: 'P1', nKg: 1, pKg: 1, kKg: null },
        { amendmentId: 'buy', locationId: 'P1', nKg: 9, pKg: 0, kKg: 0 },
        { amendmentId: 'legacy', locationId: 'P1', nKg: 3, pKg: null, kKg: null },
      ],
    });
    expect(row.manureSpreadInNKg).toBeCloseTo(5, 6);
    expect(row.manureSpreadInKKg).toBeCloseTo(2, 6);
    expect(row.transferredInNKg).toBeCloseTo(row.ownHayInNKg + 5, 6);
    expect(row.manureHauledInNKg).toBeCloseTo(12, 6);
    expect(row.fertilizerNKg).toBeCloseTo(12, 6);
    expect(row.transferredInNKg).not.toBeCloseTo(row.ownHayInNKg + 17, 4);
    expect(row.manureSkipped).toBeGreaterThan(0);
    expect(row.netPartial).toBe(true);
  });

  it('makes a crop field with a manure row eligible', () => {
    const row = rowOf(crop, {
      amendments: [{ id: 'buy', sourceType: 'manure', manureBatchId: 'buy', appliedAt: '2026-06-12T12:00:00.000Z' }],
      amendmentLocations: [{ amendmentId: 'buy', locationId: 'CROP', nKg: 2, pKg: 0, kKg: 0 }],
    });
    expect(row.eligible).toBe(true);
    expect(row.fertilizerNKg).toBe(2);
    expect(row.manureHauledInNKg).toBe(2);
  });
});

describe('C21 prod-like harvest numbers stay put when there is no manure', () => {
  it('keeps the grass harvest removal and leaves manure at zero', () => {
    const location = { id: 'L1', name: 'L1', type: 'land', landUse: 'pasture', areaHectares: 4 };
    const row = computeImportedFertility(location, {
      windowStart: '2026-10-01',
      windowEnd: '2026-11-24',
      today: '2026-11-24',
      locations: [location],
      harvestEvents: [{ id: 'h1', date: '2026-10-15' }],
      harvestEventFields: [{
        id: 'hf1', harvestEventId: 'h1', locationId: 'L1', feedTypeId: 'ft-grass',
        quantity: 100, weightPerUnitKg: 272.16, dmPct: null, batchId: 'b1',
      }],
      batches: [{ id: 'b1', dmPct: 90, weightPerUnitKg: 300, feedTypeId: 'ft-grass' }],
      feedTypes: [{ id: 'ft-grass', name: 'Grass hay', category: 'hay', dmPct: 80 }],
      amendments: [],
      amendmentLocations: [],
      manureBatches: [],
    });
    expect(row.transferredOutNKg).toBeCloseTo(514.3824, 4);
    expect(row.netNKg).toBeCloseTo(-514.3824, 4);
    expect(row.importedNpkKg).toBe(0);
    expect(row.manureSpreadInNKg).toBe(0);
    expect(row.manureHauledInNKg).toBe(0);
    expect(row.fertilizerNKg).toBe(0);
    expect(row.transferredInNKg).toBe(row.ownHayInNKg);
  });
});

describe('C5 C6 C7 record amendment manure branch', () => {
  it('C5 saves all of the stockpile by area, creates the capture batch once, and writes no transaction', () => {
    seedStay();
    openSheet();
    pickConfinement();
    expect(tq('amendment-amount-all').checked).toBe(true);
    expect(tq('amendment-manure-batch')).toBeNull();
    expect(tq('amendment-stockpile').textContent).toContain('1 animal-days at 80 % capture');
    const before = captureNow();
    expect(before.captured.n).toBeGreaterThan(0);
    pickFields();
    expect(tq('amendment-npk-preview').textContent).toContain('N');
    save();
    expect(status()).toBe('');
    const batches = getAll('manureBatches');
    expect(batches).toHaveLength(1);
    expect(batches[0].label).toBe(`${CAPTURE_BATCH_PREFIX}Corral`);
    expect(batches[0].sourceLocationId).toBe(CORRAL);
    expect(batches[0].estimatedVolumeKg).toBeNull();
    const amendments = getAll('amendments');
    expect(amendments).toHaveLength(1);
    expect(amendments[0].totalQty).toBeNull();
    expect(amendments[0].qtyUnitId).toBeNull();
    expect(amendments[0].manureBatchId).toBe(batches[0].id);
    expect(getAll('manureBatchTransactions')).toHaveLength(0);
    const north = getAll('amendmentLocations').find((row) => row.locationId === NORTH);
    const south = getAll('amendmentLocations').find((row) => row.locationId === SOUTH);
    expect(north.qty).toBeNull();
    expect(south.qty).toBeNull();
    expect(north.nKg).toBeCloseTo(before.captured.n * 0.25, 6);
    expect(south.nKg).toBeCloseTo(before.captured.n * 0.75, 6);
    expect(north.nKg + south.nKg).toBeCloseTo(before.captured.n, 6);

    seed('events', EventEntity, { id: 'ev-2', operationId: OP, farmId: FARM, type: 'graze', dateOut: NEXT });
    seed('eventPaddockWindows', PaddockWindow, { eventId: 'ev-2', locationId: CORRAL, dateOpened: NEXT, timeOpened: '00:00', dateClosed: NEXT, timeClosed: '23:59', areaPct: 100 });
    seed('eventGroupWindows', GroupWindow, { eventId: 'ev-2', groupId: 'g-1', headCount: 10, avgWeightKg: 500, dateJoined: NEXT, dateLeft: NEXT });
    openSheet();
    pickConfinement();
    fill(panel, '[data-testid="amendment-date"]', NEXT, 'change');
    tq('amendment-amount-part').click();
    fill(panel, '[data-testid="amendment-part-percent"]', '50');
    pickFields();
    save();
    expect(getAll('manureBatches')).toHaveLength(1);
    expect(getAll('amendments')).toHaveLength(2);
    expect(getAll('amendments').every((row) => row.manureBatchId === batches[0].id)).toBe(true);
    expect(getAll('manureBatchTransactions')).toHaveLength(0);
  });

  it('C5 a part percent above 100 is allowed, and a negative stockpile nutrient spreads 0', () => {
    seedStay();
    openSheet();
    pickConfinement();
    tq('amendment-amount-part').click();
    fill(panel, '[data-testid="amendment-part-percent"]', '150');
    pickFields();
    const before = captureNow();
    save();
    expect(getAll('amendments')).toHaveLength(1);
    const stamped = getAll('amendmentLocations').reduce((sum, row) => sum + row.nKg, 0);
    expect(stamped).toBeCloseTo(before.captured.n * 1.5, 5);
    expect(captureNow().exceedsCapture).toBe(true);
    openSheet();
    pickConfinement();
    expect(tq('amendment-stockpile').textContent).toContain('Spread exceeds recorded capture');
  });

  it('C6 blocks a missing confinement, Capture % 0, an empty stockpile, and a percent that is not above 0', () => {
    seedStay({ confinements: [] });
    openSheet();
    chooseManure();
    save();
    expect(status()).toContain('No confinement set up');
    expect(getAll('amendments')).toHaveLength(0);

    seedStay();
    openSheet();
    chooseManure();
    save();
    expect(status()).toContain('Choose a confinement');

    seedStay({ capturePercent: 0 });
    openSheet();
    pickConfinement();
    save();
    expect(status()).toContain('Set Capture % on Corral');

    seedStay({ withAnimals: false });
    openSheet();
    pickConfinement();
    save();
    expect(status()).toContain('Nothing captured is left to spread from Corral');

    seedStay();
    openSheet();
    pickConfinement();
    tq('amendment-amount-part').click();
    fill(panel, '[data-testid="amendment-part-percent"]', '0');
    save();
    expect(status()).toContain('Enter a percent above 0.');
    expect(getAll('amendments')).toHaveLength(0);
  });

  it('C7 converts lb and ton, requires kg per bag and an estimated volume, and writes one use transaction', () => {
    seedStay({ withAnimals: false });
    seed('manureBatches', Manure, {
      id: 'lab', label: 'Lab pack', sourceLocationId: CORRAL, estimatedVolumeKg: 1000, nKg: 100, pKg: null, kKg: 40,
    });
    seed('manureBatches', Manure, {
      id: 'bag-batch', label: 'Bag pack', sourceLocationId: null, estimatedVolumeKg: 1000, nKg: 100, pKg: 0, kKg: 0,
    });
    seed('manureBatches', Manure, {
      id: 'no-vol', label: 'No volume', sourceLocationId: null, nKg: 10, pKg: 1, kKg: 1,
    });

    const typedSave = (batchId, unit, qty, kgPer) => {
      openSheet();
      chooseManure();
      fill(panel, '[data-testid="amendment-date"]', DAY, 'change');
      tq('amendment-use-typed').click();
      fill(panel, '[data-testid="amendment-manure-batch"]', batchId, 'change');
      fill(panel, '[data-testid="amendment-unit"]', unit, 'change');
      fill(panel, '[data-testid="amendment-qty"]', String(qty));
      if (kgPer != null) fill(panel, '[data-testid="amendment-kg-per-unit"]', String(kgPer));
      pickFields();
    };

    typedSave('lab', LB, 10);
    expect(tq('amendment-npk-preview').textContent).toContain('N 0.5');
    expect(tq('amendment-npk-preview').textContent).toContain('P —');
    save();
    expect(getAll('amendments')).toHaveLength(1);
    const lbRows = getAll('amendmentLocations');
    const lbN = lbRows.reduce((sum, row) => sum + row.nKg, 0);
    const lbKg = 10 * 0.45359237;
    expect(lbN).toBeCloseTo(100 * lbKg / 1000, 5);
    expect(lbRows.every((row) => row.pKg == null)).toBe(true);
    expect(lbRows.find((row) => row.locationId === NORTH).nKg).toBeCloseTo(lbN * 0.25, 5);
    const txns = getAll('manureBatchTransactions');
    expect(txns).toHaveLength(1);
    expect(txns[0].type).toBe('use');
    expect(txns[0].volumeKg).toBeCloseTo(lbKg, 5);
    expect(txns[0].amendmentId).toBe(getAll('amendments')[0].id);

    typedSave('lab', TON, 1);
    expect(tq('amendment-npk-preview').textContent).toContain('N 90.7');
    save();
    const tonTxn = getAll('manureBatchTransactions').find((row) => row.volumeKg > 100);
    expect(tonTxn.volumeKg).toBeCloseTo(907.18474, 4);

    typedSave('bag-batch', BAG, 2, 22);
    expect(tq('amendment-npk-preview').textContent).toContain('N 4.4');
    save();
    const bagTxn = getAll('manureBatchTransactions').find((row) => Math.abs(row.volumeKg - 44) < 0.01);
    expect(bagTxn).toBeTruthy();

    const before = getAll('amendments').length;
    typedSave('no-vol', KG, 5);
    save();
    expect(status()).toContain("Enter the batch's estimated volume");
    expect(getAll('amendments')).toHaveLength(before);
  });
});

describe('C10 delete', () => {
  it('deletes a spread\'s transactions and blocks deleting the capture batch while a spread links it', () => {
    seedStay({ withAnimals: false });
    const batch = seed('manureBatches', Manure, {
      id: 'cap', label: `${CAPTURE_BATCH_PREFIX}Corral`, sourceLocationId: CORRAL,
    });
    const amendment = seed('amendments', Amendment, {
      id: 'am-1', appliedAt: '2026-06-01T12:00:00.000Z', sourceType: 'manure', manureBatchId: batch.id,
    });
    seed('amendmentLocations', AmendmentLocation, { id: 'al-1', amendmentId: amendment.id, locationId: NORTH, nKg: 1, pKg: 1, kKg: 1 });
    seed('manureBatchTransactions', ManureTxn, {
      id: 'tx-1', batchId: batch.id, type: 'use', transactionDate: DAY, volumeKg: 12, amendmentId: amendment.id,
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const list = document.createElement('div');
    document.body.appendChild(list);
    renderAmendmentsScreen(list);
    list.querySelector('[data-testid="amendment-delete-am-1"]').click();
    expect(getAll('amendments')).toHaveLength(0);
    expect(getAll('amendmentLocations')).toHaveLength(0);
    expect(getAll('manureBatchTransactions')).toHaveLength(0);

    seed('amendments', Amendment, {
      id: 'am-2', appliedAt: '2026-06-02T12:00:00.000Z', sourceType: 'manure', manureBatchId: batch.id,
    });
    const alerted = [];
    window.alert = (message) => { alerted.push(message); };
    confirm.mockClear();
    const manure = document.createElement('div');
    document.body.appendChild(manure);
    renderManureScreen(manure);
    manure.querySelector('[data-testid="manure-batch-delete-cap"]').click();
    expect(alerted[0]).toContain('This batch links manure spreads to Corral');
    expect(alerted[0]).toContain('Delete those spreads first.');
    expect(confirm).not.toHaveBeenCalled();
    expect(getAll('manureBatches')).toHaveLength(1);
  });
});

describe('C11 list row', () => {
  it('shows the batch label and stamped N P K, and a dash for a legacy row', () => {
    seedStay({ withAnimals: false });
    const batch = seed('manureBatches', Manure, { id: 'mb', label: 'Barn pack', nKg: 5, pKg: 1, kKg: 1 });
    seed('amendments', Amendment, {
      id: 'a-man', appliedAt: '2026-06-01T12:00:00.000Z', sourceType: 'manure', manureBatchId: batch.id, totalQty: null,
    });
    seed('amendmentLocations', AmendmentLocation, { id: 'al-man', amendmentId: 'a-man', locationId: NORTH, nKg: 5, pKg: 1, kKg: 1 });
    seed('amendments', Amendment, {
      id: 'a-legacy', appliedAt: '2026-06-02T12:00:00.000Z', sourceType: 'manure', manureBatchId: null,
    });
    seed('amendmentLocations', AmendmentLocation, { id: 'al-legacy', amendmentId: 'a-legacy', locationId: NORTH, nKg: null, pKg: null, kKg: null });
    seed('amendments', Amendment, {
      id: 'a-part', appliedAt: '2026-06-03T12:00:00.000Z', sourceType: 'manure', manureBatchId: batch.id,
    });
    seed('amendmentLocations', AmendmentLocation, { id: 'al-part-1', amendmentId: 'a-part', locationId: NORTH, nKg: 2, pKg: null, kKg: 1 });
    seed('amendmentLocations', AmendmentLocation, { id: 'al-part-2', amendmentId: 'a-part', locationId: SOUTH, nKg: null, pKg: null, kKg: null });
    const list = document.createElement('div');
    document.body.appendChild(list);
    renderAmendmentsScreen(list);
    const row = (id) => list.querySelector(`[data-testid="amendment-${id}"]`).textContent;
    expect(row('a-man')).toContain('Barn pack');
    expect(list.querySelector('[data-testid="amendment-npk-a-man"]').textContent).toBe('N 5.0 · P 1.0 · K 1.0 kg');
    expect(list.querySelector('[data-testid="amendment-npk-a-legacy"]').textContent).toBe('N — · P — · K —');
    expect(list.querySelector('[data-testid="amendment-npk-a-part"]').textContent).toContain('(partial)');
  });
});
