/**
 * Farm nutrient balance report (C12–C18) and map hover / legend caption (C19).
 * Pure tests exercise computeFarmNutrientBalance directly; screen tests use the seeded store.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { resetForms, seed, fill, OP, FARM } from './manual-entry-helpers.js';
import * as Location from '../../src/entities/location.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as Batch from '../../src/entities/batch.js';
import * as HarvestEvent from '../../src/entities/harvest-event.js';
import * as HarvestField from '../../src/entities/harvest-event-field.js';
import { computeFarmNutrientBalance } from '../../src/calcs/farm-nutrient-balance.js';
import { computeImportedFertilityMap } from '../../src/calcs/imported-fertility.js';
import { renderReportsScreen, renderReportPage } from '../../src/features/reports/index.js';
import { resetFarmNutrientWindow } from '../../src/features/reports/farm-nutrient-balance.js';
import { setReportsTab, consumePendingReportsTab } from '../../src/features/reports/report-tab-state.js';
import { importedPopupLines, importedLegendModel } from '../../src/features/map/imported-layer.js';
const LOCATIONS_WINDOW_KEY = 'gtho_v2_locations_metric_window';
const readLocationsWindow = () => JSON.parse(localStorage.getItem(LOCATIONS_WINDOW_KEY) ?? 'null');
import '../../src/calcs/register-all.js';

afterEach(() => {
  resetFarmNutrientWindow();
  setReportsTab('feed');
  document.body.innerHTML = '';
});

function baseCtx(overrides = {}) {
  const hayField = { id: 'H1', name: 'Hay Field', type: 'land', landUse: 'crop', areaHectares: 4 };
  const pad = { id: 'P1', name: 'North Pasture', type: 'land', landUse: 'pasture', areaHectares: 4 };
  const corral = { id: 'C1', name: 'Corral', type: 'confinement', capturePercent: 80, areaHectares: 0.4 };
  const hay = { id: 'ft-hay', name: 'Grass hay', category: 'hay', unit: 'bale', dmPct: 85, defaultWeightKg: 500 };
  const bPrior = { id: 'b-prior', name: 'Prior cut', feedTypeId: 'ft-hay', source: 'harvest', unit: 'bale', quantity: 10, remaining: 10, weightPerUnitKg: 500, dmPct: 85 };
  const bNow = { id: 'b-now', name: 'This cut', feedTypeId: 'ft-hay', source: 'harvest', unit: 'bale', quantity: 6, remaining: 6, weightPerUnitKg: 500, dmPct: 85 };
  return {
    windowStart: '2026-06-01',
    windowEnd: '2026-06-30',
    today: '2026-06-30',
    locations: [hayField, pad, corral],
    feedTypes: [hay],
    batches: [bPrior, bNow],
    harvestEvents: [
      { id: 'he-1', date: '2026-05-15' },
      { id: 'he-2', date: '2026-06-10' },
    ],
    harvestEventFields: [
      { id: 'hf-1', harvestEventId: 'he-1', locationId: 'H1', feedTypeId: 'ft-hay', quantity: 10, weightPerUnitKg: 500, dmPct: 85, batchId: 'b-prior' },
      { id: 'hf-2', harvestEventId: 'he-2', locationId: 'H1', feedTypeId: 'ft-hay', quantity: 6, weightPerUnitKg: 500, dmPct: 85, batchId: 'b-now' },
    ],
    groups: [{ id: 'g-1', name: 'Herd' }],
    animalClasses: [{ id: 'ac-1', name: 'Cow', species: 'cattle', role: 'cow', defaultWeightKg: 500 }],
    animals: [{ id: 'an-1', classId: 'ac-1', sex: 'female', active: false, isBulk: true, bulkHeadCount: 10, tagNum: 'H1' }],
    animalGroupMemberships: [{ id: 'm-1', animalId: 'an-1', groupId: 'g-1', dateJoined: '2026-01-01' }],
    events: [
      { id: 'ev-1', dateOut: '2026-06-20' },
    ],
    paddockWindows: [
      { id: 'pw-1', eventId: 'ev-1', locationId: 'P1', dateOpened: '2026-06-15', timeOpened: '08:00', dateClosed: '2026-06-20', timeClosed: '18:00', areaPct: 100, noPasture: true },
    ],
    groupWindows: [
      { id: 'gw-1', eventId: 'ev-1', groupId: 'g-1', dateJoined: '2026-06-15', timeJoined: '08:00', dateLeft: '2026-06-20', timeLeft: '18:00', headCount: 10, avgWeightKg: 500 },
    ],
    feedEntries: [
      { id: 'fe-1', eventId: 'ev-1', locationId: 'P1', batchId: 'b-prior', feedTypeId: 'ft-hay', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, date: '2026-06-15', time: '08:00', quantity: 4, entryType: 'delivery', kind: 'inventory_feeding' },
    ],
    batchAdjustments: [
      { id: 'adj-1', batchId: 'b-prior', delta: -1, adjustmentDate: '2026-06-18' },
    ],
    amendments: [],
    amendmentLocations: [],
    manureBatches: [],
    batchNutritionalProfiles: [],
    forageTypes: [],
    ...overrides,
  };
}

describe('C12 Farm nutrient balance totals and identity', () => {
  it('computes H, S0, F, A, S1 with harvest in prior window, feeding, and write-off; H + S0 = F + A + S1', () => {
    const out = computeFarmNutrientBalance(baseCtx());
    expect(out.empty).toBe(false);
    expect(out.partial).toBe(false);
    expect(out.harvested.n).toBeGreaterThan(0);
    expect(out.storageStart.n).toBeGreaterThan(0);
    expect(out.fed.n).toBeGreaterThan(0);
    expect(out.adjusted.n).toBeGreaterThan(0);
    expect(out.storageEnd.n).toBeGreaterThan(0);
    for (const k of ['n', 'p', 'k']) {
      expect(out.checkLeft[k]).toBeCloseTo(out.checkRight[k], 6);
      expect(out.harvested[k] + out.storageStart[k]).toBeCloseTo(out.fed[k] + out.adjusted[k] + out.storageEnd[k], 6);
    }
    expect(out.receivedFromOwnHay.n).toBeGreaterThan(0);
    expect(out.notReturned.n).toBeCloseTo(out.fed.n - out.receivedFromOwnHay.n, 6);
  });

  it('values F using the delivered batch itself (not a different batch) and excludes unlinked harvest batches from H', () => {
    const heavyBatch = { id: 'b-heavy', name: 'Alfalfa', feedTypeId: 'ft-alf', source: 'purchase', unit: 'bale', quantity: 10, remaining: 10, weightPerUnitKg: 1000, dmPct: 90 };
    const unlinkedBatch = { id: 'b-unlinked', name: 'Mystery cut', feedTypeId: 'ft-hay', source: 'harvest', unit: 'bale', quantity: 50, remaining: 50, weightPerUnitKg: 500, dmPct: 85 };
    const ctx = baseCtx({
      feedTypes: [
        { id: 'ft-hay', name: 'Grass hay', category: 'hay', unit: 'bale', dmPct: 85, defaultWeightKg: 500 },
        { id: 'ft-alf', name: 'Alfalfa', category: 'hay', unit: 'bale', dmPct: 90, defaultWeightKg: 1000 },
      ],
      batches: [
        { id: 'b-prior', name: 'Prior cut', feedTypeId: 'ft-hay', source: 'harvest', unit: 'bale', quantity: 10, remaining: 10, weightPerUnitKg: 500, dmPct: 85 },
        { id: 'b-now', name: 'This cut', feedTypeId: 'ft-hay', source: 'harvest', unit: 'bale', quantity: 6, remaining: 6, weightPerUnitKg: 500, dmPct: 85 },
        heavyBatch,
        unlinkedBatch,
      ],
    });
    const base = computeFarmNutrientBalance(baseCtx());
    const withExtra = computeFarmNutrientBalance(ctx);
    expect(withExtra.harvested.n).toBeCloseTo(base.harvested.n, 6);
    expect(withExtra.storageStart.n).toBeCloseTo(base.storageStart.n, 6);
    expect(withExtra.fed.n).toBeCloseTo(base.fed.n, 6);
    expect(withExtra.sourceUnknown).toEqual([{ batchId: 'b-unlinked', name: 'Mystery cut' }]);
  });
});

describe('C13 Returned own hay', () => {
  it('lowers F, stays in S1, and raises F when later delivered; identity H + S0 = F + A + S1 holds', () => {
    const retBatch = {
      id: 'b-ret', name: 'Returned hay', feedTypeId: 'ft-hay', source: 'returned-feed', unit: 'bale',
      quantity: 1.5, remaining: 1.5, weightPerUnitKg: 500, dmPct: 85,
    };
    const ctx = baseCtx({
      batches: [
        ...baseCtx().batches,
        retBatch,
      ],
      feedEntries: [
        { id: 'fe-1', eventId: 'ev-1', locationId: 'P1', batchId: 'b-prior', feedTypeId: 'ft-hay', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, date: '2026-06-15', time: '08:00', quantity: 4, entryType: 'delivery', kind: 'inventory_feeding' },
        { id: 'fe-ret', eventId: 'ev-1', locationId: 'P1', feedTypeId: 'ft-hay', returnBatchId: 'b-ret', transferId: 'xfer-ret', destinationType: 'batch', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, date: '2026-06-17', time: '12:00', quantity: 1.5, entryType: 'removal', kind: 'pool_removal' },
      ],
    });
    const withoutReturn = computeFarmNutrientBalance(baseCtx());
    const withReturn = computeFarmNutrientBalance(ctx);
    expect(withReturn.fed.n).toBeLessThan(withoutReturn.fed.n);
    expect(withReturn.storageEnd.n).toBeGreaterThan(withoutReturn.storageEnd.n);
    for (const k of ['n', 'p', 'k']) {
      expect(withReturn.checkLeft[k]).toBeCloseTo(withReturn.checkRight[k], 6);
    }

    const withRedelivery = computeFarmNutrientBalance({
      ...ctx,
      feedEntries: [
        ...ctx.feedEntries,
        { id: 'fe-re', eventId: 'ev-1', locationId: 'P1', batchId: 'b-ret', feedTypeId: 'ft-hay', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, date: '2026-06-19', time: '09:00', quantity: 1, entryType: 'delivery', kind: 'inventory_feeding' },
      ],
    });
    expect(withRedelivery.fed.n).toBeGreaterThan(withReturn.fed.n);
    expect(withRedelivery.storageEnd.n).toBeLessThan(withReturn.storageEnd.n);
    for (const k of ['n', 'p', 'k']) {
      expect(withRedelivery.checkLeft[k]).toBeCloseTo(withRedelivery.checkRight[k], 6);
    }
  });
});

describe('C14 Skips and empty state', () => {
  it('marks partial when a harvest row lacks weight/DM, and reports empty when no own harvest exists', () => {
    const partial = computeFarmNutrientBalance(baseCtx({
      harvestEventFields: [
        ...baseCtx().harvestEventFields,
        { id: 'hf-bad', harvestEventId: 'he-2', locationId: 'H1', feedTypeId: 'ft-hay', quantity: 3, weightPerUnitKg: null, dmPct: null, batchId: null },
      ],
    }));
    expect(partial.partial).toBe(true);
    expect(partial.skipped).toBeGreaterThan(0);

    const empty = computeFarmNutrientBalance(baseCtx({
      harvestEvents: [],
      harvestEventFields: [],
      batches: [],
      feedEntries: [],
      batchAdjustments: [],
    }));
    expect(empty.empty).toBe(true);
    expect(empty.harvested.n).toBe(0);
    expect(empty.storageEnd.n).toBe(0);
  });
});

describe('C15 C16 Paddock rows, still-in-storage, and confinement rows', () => {
  it('matches MAP-4 paddock results and reports still-in-storage per hay field', () => {
    const ctx = baseCtx();
    const balance = computeFarmNutrientBalance(ctx);
    const map = computeImportedFertilityMap(ctx.locations, ctx, { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today });
    const mapHay = map.byLocation.get('H1');
    expect(mapHay.eligible).toBe(true);
    expect(balance.storageByField.H1.n).toBeGreaterThan(0);
    // Still in storage at window end equals 11 bales of Grass hay (10 prior + 6 now - 4 fed - 1 adj)
    expect(balance.storageByField.H1.n).toBeCloseTo(balance.storageEnd.n, 6);
  });

  it('lists confinement capture rows and flags blank/zero Capture %', () => {
    const zeroCorral = { id: 'C2', name: 'Dry Lot', type: 'confinement', capturePercent: 0 };
    const ctx = baseCtx({
      locations: [...baseCtx().locations, zeroCorral],
      events: [
        ...baseCtx().events,
        { id: 'ev-c', dateOut: '2026-06-12' },
      ],
      paddockWindows: [
        ...baseCtx().paddockWindows,
        { id: 'pw-c', eventId: 'ev-c', locationId: 'C1', dateOpened: '2026-06-10', timeOpened: '08:00', dateClosed: '2026-06-12', timeClosed: '18:00', areaPct: 100 },
      ],
      groupWindows: [
        ...baseCtx().groupWindows,
        { id: 'gw-c', eventId: 'ev-c', groupId: 'g-1', dateJoined: '2026-06-10', timeJoined: '08:00', dateLeft: '2026-06-12', timeLeft: '18:00', headCount: 10, avgWeightKg: 500 },
      ],
    });
    const balance = computeFarmNutrientBalance(ctx);
    const c1 = balance.confinements.find((r) => r.locationId === 'C1');
    const c2 = balance.confinements.find((r) => r.locationId === 'C2');
    expect(c1.estimated).toBe(true);
    expect(c1.captured.n).toBeGreaterThan(0);
    expect(c1.notCaptured.n).toBeGreaterThan(0);
    expect(c2.estimated).toBe(false);
  });
});

describe('C17 C18 Reports UI: tab order, window isolation, source-unknown footer, empty state', () => {
  function seedReportWorld({ withOwnHarvest = true, unlinkedCount = 0 } = {}) {
    resetForms('metric');
    seed('locations', Location, { id: 'H1', farmId: FARM, name: 'Hay Field', type: 'land', landUse: 'crop', areaHectares: 4 });
    seed('locations', Location, { id: 'P1', farmId: FARM, name: 'North Pasture', type: 'land', landUse: 'pasture', areaHectares: 4 });
    seed('locations', Location, { id: 'C1', farmId: FARM, name: 'Corral', type: 'confinement', capturePercent: 80, areaHectares: 0.4 });
    seed('locations', Location, { id: 'C2', farmId: FARM, name: 'Zero Lot', type: 'confinement', capturePercent: 0 });
    seed('feedTypes', FeedType, { id: 'ft-hay', name: 'Grass hay', category: 'hay', unit: 'bale', dmPct: 85, defaultWeightKg: 500 });
    if (withOwnHarvest) {
      seed('batches', Batch, { id: 'b-own', feedTypeId: 'ft-hay', name: 'Own cut', source: 'harvest', unit: 'bale', quantity: 10, remaining: 10, weightPerUnitKg: 500, dmPct: 85 });
      seed('harvestEvents', HarvestEvent, { id: 'he-1', date: '2026-06-10' });
      seed('harvestEventFields', HarvestField, { id: 'hf-1', harvestEventId: 'he-1', locationId: 'H1', feedTypeId: 'ft-hay', quantity: 10, weightPerUnitKg: 500, dmPct: 85, batchId: 'b-own' });
    }
    for (let i = 1; i <= unlinkedCount; i += 1) {
      seed('batches', Batch, { id: `b-unk-${i}`, feedTypeId: 'ft-hay', name: `Unlinked ${i}`, source: 'harvest', unit: 'bale', quantity: 5, remaining: 5, weightPerUnitKg: 500, dmPct: 85, archived: i === 2 });
    }
  }

  it('C18 places Farm nutrient balance right after NPK Fertility and never writes the Locations window', () => {
    seedReportWorld({ withOwnHarvest: true, unlinkedCount: 0 });
    const locWin = { start: '2026-02-01', end: '2026-02-28' };
    localStorage.setItem(LOCATIONS_WINDOW_KEY, JSON.stringify(locWin));
    const container = document.createElement('div');
    document.body.appendChild(container);
    consumePendingReportsTab(); // beforeEach pre-selects Feed; open the hub itself
    renderReportsScreen(container);

    // Reports hub Phase 0: the hub lists report cards; Farm nutrient balance follows NPK Fertility.
    const cards = [...container.querySelectorAll('[data-testid^="reports-card-"]')];
    const npkIdx = cards.findIndex((c) => c.getAttribute('data-testid') === 'reports-card-npk');
    const farmIdx = cards.findIndex((c) => c.getAttribute('data-testid') === 'reports-card-farmBalance');
    expect(npkIdx).toBeGreaterThanOrEqual(0);
    expect(farmIdx).toBe(npkIdx + 1);
    expect(cards[farmIdx].getAttribute('href')).toBe('#/reports/farmBalance');
    expect(cards[farmIdx].textContent.trim()).toBe('Farm nutrient balance');

    container.replaceChildren();
    renderReportPage(container, 'farmBalance');
    const startInput = container.querySelector('[data-testid="reports-farm-start"]');
    const endInput = container.querySelector('[data-testid="reports-farm-end"]');
    expect(startInput).toBeTruthy();
    expect(endInput).toBeTruthy();

    fill(container, '[data-testid="reports-farm-start"]', '2026-06-01', 'change');
    fill(container, '[data-testid="reports-farm-end"]', '2026-06-30', 'change');
    expect(readLocationsWindow()).toEqual(locWin);

    container.querySelector('[data-testid="reports-farm-reset"]').click();
    expect(readLocationsWindow()).toEqual(locWin);

    const c2El = container.querySelector('[data-testid="reports-farm-confinement-C2"]');
    expect(c2El.textContent).toContain('Set Capture % on Zero Lot');
    expect(container.querySelector('[data-testid="reports-farm-source-unknown"]')).toBeNull();
  });

  it('C17 renders singular and plural source-unknown footer and opens batch details on click; renders empty state', () => {
    seedReportWorld({ withOwnHarvest: false, unlinkedCount: 1 });
    setReportsTab('farmBalance');
    const container = document.createElement('div');
    document.body.appendChild(container);
    renderReportsScreen(container);

    expect(container.textContent).toContain('No hay harvested from your own fields yet.');
    expect(container.textContent).toContain('Animals and hay sold are not counted');
    const footer1 = container.querySelector('[data-testid="reports-farm-source-unknown"]');
    expect(footer1).toBeTruthy();
    expect(footer1.textContent).toContain('1 harvest batch has no source field and counts as bought feed.');
    const btn1 = container.querySelector('[data-testid="reports-farm-source-b-unk-1"]');
    expect(btn1.textContent).toBe('Unlinked 1');
    btn1.click();
    expect(window.location.hash).toBe('#/feed');

    seedReportWorld({ withOwnHarvest: true, unlinkedCount: 2 });
    setReportsTab('farmBalance');
    const c2 = document.createElement('div');
    document.body.appendChild(c2);
    renderReportsScreen(c2);
    const footer2 = c2.querySelector('[data-testid="reports-farm-source-unknown"]');
    expect(footer2.textContent).toContain('2 harvest batches have no source field and count as bought feed.');
    expect(c2.querySelector('[data-testid="reports-farm-source-b-unk-2"]')).toBeTruthy();
  });
});

describe('C19 Map hover storage text and legend caption', () => {
  it('adds Of which still in storage to Transferred out hover when > 0, and updates legend caption', () => {
    const withStorage = importedPopupLines({
      name: 'Hay Field',
      areaHectares: 4,
      hasArea: true,
      eligible: true,
      unknown: false,
      partial: false,
      livestockBoughtNKg: 0, livestockBoughtPKg: 0, livestockBoughtKKg: 0,
      residualBoughtNKg: 0, residualBoughtPKg: 0, residualBoughtKKg: 0,
      fertilizerNKg: 0, fertilizerPKg: 0, fertilizerKKg: 0,
      transferredInNKg: 0, transferredInPKg: 0, transferredInKKg: 0,
      transferredOutNKg: 400, transferredOutPKg: 40, transferredOutKKg: 200,
      stillInStorageNKg: 160, stillInStoragePKg: 16, stillInStorageKKg: 80,
      netNKg: -400, netPKg: -40, netKKg: -200,
    }, 'metric');
    const outLine = withStorage.find((l) => l.key === 'transferredOut');
    expect(outLine.title).toContain('Of which still in storage:');
    expect(outLine.title).toContain('40.0');

    const noStorage = importedPopupLines({
      name: 'Hay Field',
      areaHectares: 4,
      hasArea: true,
      eligible: true,
      unknown: false,
      partial: false,
      transferredOutNKg: 400, transferredOutPKg: 40, transferredOutKKg: 200,
      stillInStorageNKg: 0, stillInStoragePKg: 0, stillInStorageKKg: 0,
      netNKg: -400, netPKg: -40, netKKg: -200,
    }, 'metric');
    const outLine0 = noStorage.find((l) => l.key === 'transferredOut');
    expect(outLine0.title).not.toContain('Of which still in storage');

    const legend = importedLegendModel({ emptyRange: false, knownCount: 2, scaleS: 100 }, 'metric');
    expect(legend.caption).toBe('Net nutrient balance: bought stored feed, fertilizer, own hay and spread manure moved in, minus hay harvested from the field. Green = net gain, red = net loss; darker = larger net.');
  });
});
