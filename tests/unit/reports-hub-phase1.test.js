/**
 * Reports Hub Phase 1: period bar, hay CSV, map data, DMI by group, stored feed inventory.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as BalanceEntity from '../../src/entities/batch-location-balance.js';
import * as MoveEntity from '../../src/entities/batch-move.js';
import * as LocationEntity from '../../src/entities/location.js';
import { farmSeasonWindow } from '../../src/calcs/farm-season.js';
import { stepHayHarvestedSeason, hayHarvestedSeason } from '../../src/calcs/hay-harvested.js';
import { computeMapHeat } from '../../src/calcs/map-heat.js';
import { computeBaleGrazedAll } from '../../src/calcs/bale-grazed.js';
import { computeImportedFertilityMap } from '../../src/calcs/imported-fertility.js';
import { computeMapDataReport } from '../../src/calcs/map-data-report.js';
import { allocatedIntake } from '../../src/calcs/allocated-intake.js';
import { groupDayDmi } from '../../src/calcs/window-helpers.js';
import { computeDmiByGroup } from '../../src/calcs/dmi-by-group-report.js';
import { computeStoredFeedInventory } from '../../src/calcs/stored-feed-inventory-report.js';
import { feedUnitLabel } from '../../src/utils/feed-units.js';
import { hayHarvestedCsvModel } from '../../src/features/reports/hay-harvested-report.js';
import { storedFeedInventoryCsvModel, renderStoredFeedInventoryReport } from '../../src/features/reports/stored-feed-inventory-report.js';
import { formatFarmDate, mountReportPeriod, resolveReportPeriod } from '../../src/features/reports/report-period.js';
import { renderReportRoute } from '../../src/features/reports/index.js';
import '../../src/calcs/register-all.js';

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const TODAY = '2026-12-24';

beforeAll(() => setLocale('en', en));

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  window.location.hash = '#/reports/mapData';
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Oak Hill' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
});

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(node) {
  const root = document.createElement('main');
  document.body.appendChild(root);
  if (typeof node === 'function') node(root);
  else root.appendChild(node);
  return root;
}

const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);

describe('Period A', () => {
  it('defaults a standard report to the farm season and clips the end to today', () => {
    const period = resolveReportPeriod({ today: TODAY, farmSettings: null, hash: '#/reports/mapData' });
    const season = farmSeasonWindow(TODAY, null);
    expect(period.mode).toBe('season');
    expect(period.start).toBe(season.start);
    expect(period.end).toBe(season.end);
    expect(period.countedThrough).toBe(TODAY);
    expect(period.clipped).toBe(true);
    expect(period.invalid).toBe(false);
    expect(formatFarmDate(period.countedThrough)).toBe('December 24, 2026');
  });

  it('uses a valid hash range, and computes nothing when the end is before the start', () => {
    const custom = resolveReportPeriod({
      today: TODAY,
      hash: '#/reports/dmiByGroup?start=2026-03-01&end=2026-11-30',
    });
    expect(custom.mode).toBe('custom');
    expect(custom.start).toBe('2026-03-01');
    expect(custom.end).toBe('2026-11-30');
    expect(custom.countedThrough).toBe('2026-11-30');
    expect(custom.clipped).toBe(false);

    const futureEnd = resolveReportPeriod({
      today: TODAY,
      hash: '#/reports/dmiByGroup?start=2026-01-01&end=2026-12-31',
    });
    expect(futureEnd.countedThrough).toBe(TODAY);
    expect(futureEnd.clipped).toBe(true);

    const empty = resolveReportPeriod({
      today: TODAY,
      hash: '#/reports/dmiByGroup?start=2026-06-01&end=2026-01-01',
    });
    expect(empty.invalid).toBe(true);
    expect(empty.countedThrough).toBeNull();
  });

  it('opens All for stored feed inventory and falls back when the query is incomplete', () => {
    const all = resolveReportPeriod({ today: TODAY, hash: '#/reports/storedFeedInventory', allowAll: true });
    expect(all.mode).toBe('all');
    expect(all.start).toBeNull();
    expect(all.countedThrough).toBeNull();
    const broken = resolveReportPeriod({
      today: TODAY,
      hash: '#/reports/storedFeedInventory?start=nope',
      allowAll: true,
    });
    expect(broken.mode).toBe('season');
  });

  it('paints the season, the clipping note, and writes the next season without calling onChange on mount', () => {
    const calls = [];
    const host = document.createElement('div');
    mount(host);
    mountReportPeriod(host, {
      today: TODAY,
      farmSettings: null,
      onChange: () => calls.push('change'),
    });
    expect(calls).toEqual([]);
    expect(q(host, 'reports-period-start').value).toBe('2026-01-01');
    expect(q(host, 'reports-period-end').value).toBe('2026-12-31');
    expect(q(host, 'reports-period-clipped').textContent).toContain('December 24, 2026');
    expect(q(host, 'reports-period-all')).toBeNull();
    expect(q(host, 'reports-period-empty')).toBeNull();

    q(host, 'reports-period-next').click();
    const next = stepHayHarvestedSeason(hayHarvestedSeason(TODAY, null), 1, null);
    expect(window.location.hash).toBe(`#/reports/mapData?start=${next.start}&end=${next.end}`);
    expect(calls).toEqual(['change']);
    expect(q(host, 'reports-period-start').value).toBe(next.start);
  });

  it('shows the empty-range message and the All reset', () => {
    window.location.hash = '#/reports/storedFeedInventory?start=2026-08-01&end=2026-02-01';
    const host = document.createElement('div');
    mount(host);
    mountReportPeriod(host, { today: TODAY, farmSettings: null, allowAll: true, onChange: () => {} });
    expect(q(host, 'reports-period-empty').textContent).toContain('end date is before the start');
    q(host, 'reports-period-all').click();
    expect(window.location.hash).toBe('#/reports/storedFeedInventory');
    expect(q(host, 'reports-period-all-note').textContent).toBe('All');
    expect(q(host, 'reports-period-start').value).toBe('');
  });
});

describe('Report #5 hay harvested CSV', () => {
  it('flattens the same rows, uses the feed unit label, and leaves unknown weight empty', () => {
    const model = hayHarvestedCsvModel({
      fields: [{
        name: 'North',
        cuttings: [
          {
            cuttingNumber: 1,
            lines: [{
              date: '2026-06-02',
              feedTypeName: 'Grass hay',
              unit: 'bale',
              quantity: 2,
              asHarvestedWeightKg: 40,
              dmKg: 34,
            }],
          },
          {
            cuttingNumber: null,
            lines: [{
              date: '2026-07-01',
              feedTypeName: 'Grass hay',
              unit: 'bale',
              quantity: null,
              asHarvestedWeightKg: null,
              dmKg: null,
            }],
          },
        ],
      }],
    }, 'metric');
    expect(model.columns.map((col) => col.header)).toEqual([
      'Field', 'Cutting', 'Date', 'Feed type', 'Quantity', 'Unit',
      'As-harvested weight (kg)', 'DM (kg)',
    ]);
    expect(model.rows[0]).toMatchObject({
      field: 'North',
      cutting: 'Cutting 1',
      date: '2026-06-02',
      feedType: 'Grass hay',
      quantity: 2,
      unit: feedUnitLabel('bale', 2),
      weight: 40,
      dm: 34,
    });
    expect(model.rows[1].cutting).toBe('Cutting not recorded');
    expect(model.rows[1].quantity).toBeNull();
    expect(model.rows[1].weight).toBeNull();
    expect(model.rows[1].dm).toBeNull();
  });

  it('shows the spreadsheet button and keeps the hay season stepper', () => {
    window.location.hash = '#/reports/hayHarvested';
    const root = mount(renderReportRoute('hayHarvested'));
    expect(q(root, 'reports-csv-export')).not.toBeNull();
    expect(q(root, 'reports-hay-prev')).not.toBeNull();
    expect(q(root, 'reports-period')).toBeNull();
  });
});

describe('Report #3 map data', () => {
  const pasture = { id: 'north', name: 'North', type: 'land', landUse: 'pasture', areaHectares: 4 };
  const noArea = { id: 'bare', name: 'Bare', type: 'land', landUse: 'pasture', areaHectares: null };
  const barn = { id: 'barn', name: 'Barn', type: 'storage', areaHectares: 1 };
  const archived = { id: 'old', name: 'Old', type: 'land', landUse: 'pasture', areaHectares: 2, archived: true };
  const locs = [pasture, noArea, barn, archived];
  const win = { windowStart: '2026-01-01', windowEnd: '2026-06-01', today: '2026-06-01' };
  const ctx = { events: [], paddockWindows: [], groupWindows: [], locations: locs };

  function expectedHeatStatus(row) {
    if (!row || !row.eligible) return 'notEligible';
    if (row.reason === 'noAcreage') return 'noAcreage';
    if (row.reason === 'noData' || row.status !== 'known') return 'noData';
    return 'known';
  }

  it('matches the map calcs on all five layers and hides archived locations', () => {
    const normal = computeMapDataReport({ layer: 'normal', locations: locs, today: win.today });
    expect(normal.rows.map((row) => row.locationId)).toEqual(['north', 'bare', 'barn']);
    expect(normal.rows[0]).toMatchObject({ name: 'North', areaHectares: 4, landUse: 'pasture' });

    const active = locs.filter((loc) => !loc.archived);
    const heat = computeMapHeat(active, { ...ctx, locations: locs }, win);
    const heatRows = computeMapDataReport({ layer: 'heat', locations: locs, ctx, ...win });
    expect(heatRows.emptyRange).toBe(heat.emptyRange);
    for (const loc of active) {
      const src = heat.byLocation.get(loc.id);
      const row = heatRows.rows.find((item) => item.locationId === loc.id);
      expect(row.pastureDmKg).toBe(src.pastureDmKg);
      expect(row.pastureDmPerHa).toBe(src.pastureDmPerHa);
      expect(row.countedDays).toBe(src.countedDays);
      expect(row.bin).toBe(src.bin);
      expect(row.partial).toBe(!!src.partial);
      expect(row.feedCheckNeeded).toBe(!!src.feedCheckNeeded);
      expect(row.status).toBe(expectedHeatStatus(src));
    }
    expect(heatRows.rows.find((row) => row.locationId === 'barn').status).toBe('notEligible');
    expect(heatRows.rows.find((row) => row.locationId === 'bare').status).toBe('noAcreage');

    const bale = computeMapDataReport({ layer: 'bale', locations: locs, ctx, ...win });
    expect(bale.rows.map((row) => row.rank)).toEqual((heat.ranked || []).map((row) => row.rank));
    expect(bale.rows.map((row) => row.pastureDmPerHa)).toEqual((heat.ranked || []).map((row) => row.pastureDmPerHa));

    const grazed = computeBaleGrazedAll(active, { ...ctx, locations: locs, ...win });
    const baleFed = computeMapDataReport({ layer: 'bale_fed', locations: locs, ctx, ...win });
    expect(baleFed.rows.map((row) => row.locationId).sort()).toEqual([...grazed.byLocation.keys()].sort());
    for (const [id, src] of grazed.byLocation) {
      const row = baleFed.rows.find((item) => item.locationId === id);
      expect(row.baleDays).toBe(src.baleDays);
      expect(row.hayDays).toBe(src.hayDays);
      expect(row.hayLeftOutDays).toBe(src.hayLeftOutDays);
      expect(row.hayDmKg).toBe(src.hayDmKg);
      expect(row.hayDmPerHa).toBe(src.hayDmPerHa);
      expect(row.feedCheckNeeded).toBe(!!src.feedCheckNeeded);
    }

    const imported = computeImportedFertilityMap(active, { ...ctx, locations: locs }, win);
    const flow = computeMapDataReport({ layer: 'imported', locations: locs, ctx, ...win });
    for (const loc of active) {
      const src = imported.byLocation.get(loc.id);
      const row = flow.rows.find((item) => item.locationId === loc.id);
      expect(row.livestockNKg).toBe(src.livestockBoughtNKg);
      expect(row.livestockPKg).toBe(src.livestockBoughtPKg);
      expect(row.livestockKKg).toBe(src.livestockBoughtKKg);
      expect(row.residualNKg).toBe(src.residualNKg);
      expect(row.fertilizerNKg).toBe(src.fertilizerNKg);
      expect(row.transferredInNKg).toBe(src.transferredInNKg);
      expect(row.transferredOutNKg).toBe(src.transferredOutNKg);
      expect(row.harvestedOutNKg).toBe(src.transferredOutNKg);
      expect(row.netNKg).toBe(src.netNKg);
      expect(row.netPKg).toBe(src.netPKg);
      expect(row.netKKg).toBe(src.netKKg);
      expect(row.netNpkPerHa).toBe(src.netNpkPerHa);
    }
  });

  it('does not call the map calcs when today or the window is missing', () => {
    expect(computeMapDataReport({ layer: 'heat', locations: locs, ctx }).rows).toEqual([]);
    expect(computeMapDataReport({
      layer: 'imported', locations: locs, ctx, windowStart: '2026-06-01', windowEnd: '2026-01-01', today: TODAY,
    }).emptyRange).toBe(true);
  });

  it('sorts every column and exports the active layer', () => {
    window.location.hash = '#/reports/mapData';
    const root = mount(renderReportRoute('mapData'));
    expect(q(root, 'reports-csv-export')).not.toBeNull();
    expect(q(root, 'reports-map-layer').value).toBe('normal');
    const nameHeader = q(root, 'reports-sort-name');
    expect(nameHeader.getAttribute('aria-sort')).toBe('ascending');
    nameHeader.click();
    expect(q(root, 'reports-sort-name').getAttribute('aria-sort')).toBe('descending');
    q(root, 'reports-map-layer').value = 'bale';
    q(root, 'reports-map-layer').dispatchEvent(new Event('change'));
    expect(q(root, 'reports-sort-rank').getAttribute('aria-sort')).toBe('ascending');
    expect(q(root, 'reports-period-start')).not.toBeNull();
  });
});

describe('Report #2 DMI by group', () => {
  it('matches allocatedIntake and groupDayDmi, and ignores historical winter rows', () => {
    const group = { id: 'g', name: 'Herd', headCount: 4, avgWeightKg: 500, archived: false };
    const events = [{ id: 'ev1', dateOut: '2026-06-10' }];
    const groupWindows = [{
      id: 'gw', eventId: 'ev1', groupId: 'g', dateJoined: '2026-06-01', dateLeft: null, headCount: 4, avgWeightKg: 500,
    }];
    const metricCtx = {
      events,
      paddockWindows: [{
        id: 'pw1', eventId: 'ev1', locationId: 'north', dateOpened: '2026-06-01', dateClosed: '2026-06-10', areaPct: 100,
      }],
      groupWindows,
      locations: [{ id: 'north', name: 'North', type: 'land', landUse: 'pasture', areaHectares: 4 }],
      memberships: [],
      animals: [],
      animalClasses: [],
      feedEntries: [],
      feedChecks: [],
      feedCheckItems: [],
      batches: [],
      feedTypes: [],
    };
    const windowStart = '2026-06-01';
    const countedThrough = '2026-06-10';
    const intake = allocatedIntake({ events, metricCtx, windowStart, countedThrough, groupId: 'g' });
    const [row] = computeDmiByGroup({
      groups: [group],
      groupWindows,
      events,
      metricCtx,
      windowStart,
      countedThrough,
      memberships: [],
      animals: [],
      animalClasses: [],
    });
    expect(row.pastureKg).toBe(intake.pastureKg);
    expect(row.storedKg).toBe(intake.storedKg);
    expect(row.known).toBe(intake.known);
    expect(row.partial).toBe(intake.partial);
    expect(row.hayUnknown).toBe(intake.hayUnknown);
    expect(row.feedCheckNeeded).toBe(intake.feedCheckNeeded);
    expect(row.countedDays).toBe(intake.countedDays);
    const live = groupDayDmi(groupWindows[0], countedThrough, { memberships: [], animals: [], animalClasses: {} });
    expect(row.headCount).toBe(live.head ?? 0);

    const withHistory = computeDmiByGroup({
      groups: [group],
      groupWindows,
      events,
      metricCtx: {
        ...metricCtx,
        historicalFeedings: [{ id: 'h1', quantity: 99 }],
        historicalAnimalBasis: [{ id: 'b1', headCount: 99 }],
      },
      windowStart,
      countedThrough,
      memberships: [],
      animals: [],
      animalClasses: [],
    });
    expect(withHistory[0].pastureKg).toBe(row.pastureKg);
    expect(withHistory[0].storedKg).toBe(row.storedKg);
    expect(withHistory[0].countedDays).toBe(row.countedDays);
  });

  it('labels head as the count at the end of the period', () => {
    window.location.hash = '#/reports/dmiByGroup';
    const root = mount(renderReportRoute('dmiByGroup'));
    expect(q(root, 'reports-sort-head').textContent).toContain('Head (end of period)');
    expect(q(root, 'reports-csv-export')).not.toBeNull();
    expect(q(root, 'reports-period-this-season')).not.toBeNull();
  });
});

describe('Report #6 stored feed inventory', () => {
  const purchase = {
    id: 'p', name: 'Bought hay', feedTypeId: 'ft', source: 'purchase',
    quantity: 10, remaining: 4, unit: 'bale', weightPerUnitKg: 20, dmPct: 50,
    purchaseDate: '2026-03-01', archived: false,
  };
  const harvest = {
    id: 'h', name: 'Own hay', feedTypeId: 'ft', source: 'harvest',
    quantity: 8, remaining: 8, unit: 'bale', weightPerUnitKg: 20, dmPct: 50,
    purchaseDate: '2026-01-01', archived: false,
  };
  const opening = {
    id: 'o', name: 'Opening stack', feedTypeId: 'ft', source: 'opening',
    quantity: 3, remaining: 3, unit: 'bale', archived: false, purchaseDate: '2025-11-01',
  };

  it('omits Supplier and never reads it until supplierReleased is true', () => {
    let reads = 0;
    const batch = {
      ...purchase,
      get supplier() {
        reads += 1;
        return 'Secret';
      },
    };
    const hidden = computeStoredFeedInventory({ batches: [batch], mode: 'all', supplierReleased: false });
    expect(reads).toBe(0);
    const row = hidden.groups.find((group) => group.key === 'purchased').rows[0];
    expect(row.onHandDmKg).toBe(40);
    expect('supplier' in row).toBe(false);
    expect(storedFeedInventoryCsvModel(hidden, 'metric').columns.map((col) => col.header)).not.toContain('Supplier');

    const shown = computeStoredFeedInventory({
      batches: [{ ...purchase, supplier: 'Acme Hay' }],
      mode: 'all',
      supplierReleased: true,
    });
    const shownRow = shown.groups.find((group) => group.key === 'purchased').rows[0];
    expect(shownRow.supplier).toBe('Acme Hay');
    const headers = storedFeedInventoryCsvModel(shown, 'metric').columns.map((col) => col.header);
    expect(headers[headers.indexOf('Source') + 1]).toBe('Supplier');
  });

  it('groups sources, keeps a batch with no storage place, and lists one row per balance', () => {
    const result = computeStoredFeedInventory({
      batches: [purchase, harvest, opening, { ...purchase, id: 'x', source: 'returned-feed', name: 'Returned' }],
      locations: [{ id: 'field', name: 'North' }, { id: 'barn', name: 'Barn' }],
      feedTypes: [{ id: 'ft', name: 'Grass hay' }],
      harvestEvents: [{ id: 'he', date: '2026-06-15' }, { id: 'he2', date: '2026-07-01' }],
      harvestEventFields: [
        { id: 'r2', batchId: 'h', locationId: 'field', harvestEventId: 'he2' },
        { id: 'r1', batchId: 'h', locationId: 'field', harvestEventId: 'he' },
      ],
      batchLocationBalances: [
        { batchId: 'p', locationId: 'barn', quantity: 1 },
        { batchId: 'p', locationId: 'field', quantity: 3 },
      ],
      mode: 'all',
    });
    expect(result.groups.map((group) => group.key)).toEqual(['harvested', 'purchased', 'other']);
    expect(result.groups.find((group) => group.key === 'harvested').rows).toHaveLength(1);
    const harvested = result.groups.find((group) => group.key === 'harvested').rows[0];
    expect(harvested.sourceFieldName).toBe('North');
    expect(harvested.date).toBe('2026-06-15');
    expect(harvested.feedTypeName).toBe('Grass hay');
    const bought = result.groups.find((group) => group.key === 'purchased').rows;
    expect(bought).toHaveLength(2);
    expect(bought.map((row) => row.onHandQty).sort()).toEqual([1, 3]);
    expect(result.groups.find((group) => group.key === 'other').rows.map((row) => row.name).sort())
      .toEqual(['Opening stack', 'Returned']);
    const unassigned = computeStoredFeedInventory({ batches: [opening], mode: 'all' });
    const only = unassigned.groups.find((group) => group.key === 'other').rows[0];
    expect(only.locationId).toBeNull();
    expect(only.onHandQty).toBe(3);
  });

  it('filters moves and stock dates to the period, and hides archived batches until asked', () => {
    const moves = [
      { id: 'm1', batchId: 'p', fromLocationId: 'barn', toLocationId: 'field', quantity: 2, movedAt: '2026-04-01' },
      { id: 'm2', batchId: 'p', fromLocationId: 'field', toLocationId: 'barn', quantity: 1, movedAt: '2026-08-01' },
    ];
    const locations = [{ id: 'barn', name: 'Barn' }, { id: 'field', name: 'North' }];
    const ranged = computeStoredFeedInventory({
      batches: [purchase, { ...opening, id: 'arch', name: 'Old', archived: true }],
      batchMoves: moves,
      locations,
      windowStart: '2026-03-01',
      countedThrough: '2026-06-01',
      mode: 'custom',
    });
    const bought = ranged.groups.find((group) => group.key === 'purchased').rows[0];
    expect(bought.moves.map((move) => move.id)).toEqual(['m1']);
    expect(bought.moves[0].fromName).toBe('Barn');
    expect(ranged.groups.find((group) => group.key === 'other').rows).toEqual([]);
    const all = computeStoredFeedInventory({
      batches: [purchase, { ...opening, archived: true, name: 'Old' }],
      batchMoves: moves,
      locations,
      mode: 'all',
      includeArchived: false,
    });
    expect(all.groups.flatMap((group) => group.rows).some((row) => row.archived)).toBe(false);
    expect(all.groups.find((group) => group.key === 'purchased').rows[0].moves).toHaveLength(2);
    const withArchived = computeStoredFeedInventory({
      batches: [{ ...opening, archived: true, name: 'Old' }],
      mode: 'all',
      includeArchived: true,
    });
    expect(withArchived.groups.find((group) => group.key === 'other').rows[0].name).toBe('Old');
  });

  it('shows the archived toggle, the three groups, and moves for the batch', () => {
    const batch = BatchEntity.create({
      id: 'b1', operationId: OP, feedTypeId: FARM, name: 'Bought hay', source: 'purchase',
      quantity: 10, remaining: 4, unit: 'bale', weightPerUnitKg: 20, dmPct: 50, purchaseDate: '2026-03-01',
    });
    const archived = BatchEntity.create({
      id: 'b2', operationId: OP, feedTypeId: FARM, name: 'Old hay', source: 'opening',
      quantity: 1, remaining: 1, unit: 'bale', archived: true, purchaseDate: '2025-01-01',
    });
    add('batches', batch, BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    add('batches', archived, BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    const barn = LocationEntity.create({ id: 'loc-barn', operationId: OP, farmId: FARM, name: 'Barn', type: 'storage' });
    const field = LocationEntity.create({ id: 'loc-field', operationId: OP, farmId: FARM, name: 'North', type: 'land', landUse: 'pasture' });
    add('locations', barn, LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    add('locations', field, LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    add('batchMoves', {
      id: 'move-1', operationId: OP, batchId: 'b1', fromLocationId: 'loc-barn', toLocationId: 'loc-field',
      quantity: 2, movedAt: '2026-04-01',
    }, MoveEntity.validate, MoveEntity.toSupabaseShape, 'batchMoves');
    add('batchLocationBalances', BalanceEntity.create({
      operationId: OP, batchId: 'b1', locationId: 'loc-barn', quantity: 4,
    }), BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batchLocationBalances');

    window.location.hash = '#/reports/storedFeedInventory';
    const root = mount(renderReportRoute('storedFeedInventory'));
    expect(q(root, 'reports-stored-inv-show-archived')).not.toBeNull();
    expect(q(root, 'reports-stored-inv-group-harvested')).not.toBeNull();
    expect(q(root, 'reports-stored-inv-group-purchased')).not.toBeNull();
    expect(q(root, 'reports-stored-inv-group-other')).not.toBeNull();
    // Schema 75 is released, so the default Report #6 shows the Supplier column.
    expect(root.textContent).toContain('Supplier');
    expect(q(root, 'reports-stored-inv-row-b2')).toBeNull();
    expect(q(root, 'reports-stored-inv-moves-b1')).not.toBeNull();
    expect(q(root, 'reports-csv-export')).not.toBeNull();
    expect(q(root, 'reports-period-all')).not.toBeNull();

    q(root, 'reports-stored-inv-show-archived').click();
    expect(q(root, 'reports-stored-inv-row-b2')).not.toBeNull();

    const released = document.createElement('div');
    document.body.appendChild(released);
    released.appendChild(renderStoredFeedInventoryReport({ supplierReleased: true }));
    expect(released.textContent).toContain('Supplier');
  });
});

describe('farm today guard', () => {
  it('does not call getLocalTodayStr from the new report modules, the period bar, or csv', () => {
    const files = [
      'src/utils/csv.js',
      'src/features/reports/report-period.js',
      'src/features/reports/report-table.js',
      'src/features/reports/map-data-report.js',
      'src/features/reports/dmi-by-group-report.js',
      'src/features/reports/stored-feed-inventory-report.js',
      'src/features/reports/hay-harvested-report.js',
      'src/calcs/allocated-intake.js',
      'src/calcs/map-data-report.js',
      'src/calcs/dmi-by-group-report.js',
      'src/calcs/stored-feed-inventory-report.js',
    ];
    for (const file of files) {
      expect(readFileSync(file, 'utf8'), file).not.toContain('getLocalTodayStr');
    }
  });
});
