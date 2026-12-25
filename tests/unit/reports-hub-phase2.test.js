/**
 * Reports Hub Phase 2: Location report and Stored feed trace.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as HarvestEventEntity from '../../src/entities/harvest-event.js';
import * as HarvestFieldEntity from '../../src/entities/harvest-event-field.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as PrefEntity from '../../src/entities/user-preference.js';
import { hayHarvestedSeason, computeHayHarvestedByField } from '../../src/calcs/hay-harvested.js';
import { mapPastureForLocation } from '../../src/calcs/map-heat.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { computeLocationReport } from '../../src/calcs/location-report.js';
import {
  computeStoredFeedTrace, FEED_TRACE_POOL_NOTE, traceLines,
} from '../../src/calcs/stored-feed-trace-report.js';
import { locationReportCsvModel, renderLocationReport } from '../../src/features/reports/location-report.js';
import {
  renderStoredFeedTraceReport, storedFeedTraceCsvModel,
} from '../../src/features/reports/stored-feed-trace-report.js';
import { readReportFarm } from '../../src/features/reports/report-period.js';
import '../../src/calcs/register-all.js';

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const FARM2 = '00000000-0000-0000-0000-0000000000cc';

beforeAll(() => setLocale('en', en));

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  window.location.hash = '#/reports/locationReport';
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric', timezone: 'UTC' }),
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
  root.appendChild(node);
  return root;
}

const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);

function byUnit(items) {
  return [...(items || [])].map((item) => ({ unit: item.unit, quantity: item.quantity }))
    .sort((a, b) => a.unit.localeCompare(b.unit));
}

const north = { id: 'north', name: 'North', type: 'land', landUse: 'pasture', areaHectares: 2, archived: false };
const quiet = { id: 'quiet', name: 'Quiet', type: 'land', landUse: 'pasture', areaHectares: 1, archived: true };
const south = { id: 'south', name: 'South', type: 'land', landUse: 'crop', areaHectares: 3, archived: true };
const home = { id: 'home', name: 'Home field', type: 'land', landUse: 'pasture', areaHectares: 4, archived: false };

function juneReport() {
  const locations = [north, quiet, south, home];
  const args = {
    locations,
    harvestEvents: [{ id: 'he-june', date: '2026-06-10' }],
    harvestEventFields: [{
      id: 'hf-june', harvestEventId: 'he-june', locationId: 'south', feedTypeId: 'ft-bale', quantity: 2,
      weightPerUnitKg: 20, dmPct: 50,
    }],
    feedTypes: [{ id: 'ft-bale', name: 'Hay', unit: 'bale' }],
    batches: [],
    amendments: [
      { id: 'am-ton', appliedAt: '2026-06-15T23:30:00.000Z', sourceType: 'manure', qtyUnitId: 'u-ton' },
      { id: 'am-bag', appliedAt: '2026-06-02T15:00:00.000Z', sourceType: 'manure', qtyUnitId: 'u-bag' },
      { id: 'am-compost', appliedAt: '2026-06-10T12:00:00.000Z', sourceType: 'product', inputProductId: 'p-compost', qtyUnitId: 'u-bag' },
      { id: 'am-lime', appliedAt: '2026-06-11T08:00:00.000Z', sourceType: 'product', inputProductId: 'p-lime', qtyUnitId: 'u-ton' },
      { id: 'am-late', appliedAt: '2026-06-16T03:30:00.000Z', sourceType: 'product', inputProductId: 'p-compost', qtyUnitId: 'u-bag' },
    ],
    amendmentLocations: [
      { locationId: 'north', amendmentId: 'am-ton', qty: 2, nKg: 2, pKg: null, kKg: 0 },
      { locationId: 'north', amendmentId: 'am-bag', qty: 3, nKg: 1, pKg: 1, kKg: 1 },
      { locationId: 'north', amendmentId: 'am-compost', qty: 4, nKg: 5, pKg: 1, kKg: 1 },
      { locationId: 'north', amendmentId: 'am-lime', qty: 1, nKg: null, pKg: 2, kKg: 2 },
      { locationId: 'north', amendmentId: 'am-late', qty: 9, nKg: 9, pKg: 9, kKg: 9 },
    ],
    inputProducts: [
      { id: 'p-compost', name: 'Compost blend', categoryId: 'c-compost' },
      { id: 'p-lime', name: 'Lime', categoryId: null },
    ],
    inputProductCategories: [{ id: 'c-compost', name: 'Compost' }],
    inputProductUnits: [{ id: 'u-ton', name: 'ton' }, { id: 'u-bag', name: 'bag' }],
    events: [],
    paddockWindows: [],
    groupWindows: [],
    memberships: [],
    animals: [],
    animalClasses: [],
    animalWeightRecords: [],
    calvingRecords: [],
    animalLactationPeriods: [],
    observations: [],
    feedEntries: [],
    feedChecks: [],
    feedCheckItems: [],
    forageTypes: [],
    batchNutritionalProfiles: [],
    windowStart: '2026-06-01',
    windowEnd: '2026-06-15',
    today: '2026-06-15',
    tz: 'UTC',
  };
  return { args, report: computeLocationReport(args) };
}

describe('Location report', () => {
  it('matches pasture intake and grazing deposition for the same window', () => {
    const { args, report } = juneReport();
    const row = report.rows.find((item) => item.locationId === 'north');
    const pasture = mapPastureForLocation(north, args, {
      windowStart: '2026-06-01', windowEnd: '2026-06-15', today: '2026-06-15',
    });
    expect(row.pastureDmKg).toBe(pasture.pastureDmKg);
    expect(row.pastureDmPerHa).toBe(pasture.pastureDmPerHa);
    expect(row.countedDays).toBe(pasture.eligible ? (pasture.countedDays || 0) : null);
    const metrics = computeLocationMetrics(north, { ...args, windowStart: '2026-06-01', windowEnd: '2026-06-15', today: '2026-06-15' });
    expect(row.deposition.eligible).toBe(true);
    expect(row.deposition.nKg).toBe(metrics.nKg ?? null);
    expect(row.deposition.pKg).toBe(metrics.pKg ?? null);
    expect(row.deposition.kKg).toBe(metrics.kKg ?? null);
    const crop = report.rows.find((item) => item.locationId === 'south');
    expect(crop.deposition.eligible).toBe(false);
    expect(crop.deposition.nKg).toBeNull();
    expect(crop.deposition.pKg).toBeNull();
    expect(crop.deposition.kKg).toBeNull();
  });

  it('matches hay harvested per field for the same season', () => {
    const season = hayHarvestedSeason('2026-06-15', null);
    const locations = [south, north];
    const harvestEvents = [{ id: 'he', date: '2026-06-15' }];
    const harvestEventFields = [
      { id: 'hf1', harvestEventId: 'he', locationId: 'south', feedTypeId: 'ft-bale', quantity: 4, weightPerUnitKg: 20, dmPct: 50 },
      { id: 'hf2', harvestEventId: 'he', locationId: 'south', feedTypeId: 'ft-ton', quantity: 1, weightPerUnitKg: 1000, dmPct: 90 },
    ];
    const feedTypes = [
      { id: 'ft-bale', name: 'Hay', unit: 'bale' },
      { id: 'ft-ton', name: 'Haylage', unit: 'ton' },
    ];
    const report = computeLocationReport({
      locations, harvestEvents, harvestEventFields, feedTypes, batches: [],
      windowStart: season.start, windowEnd: season.end, today: season.end, tz: 'UTC',
    });
    const hay = computeHayHarvestedByField({
      locations, harvestEvents, harvestEventFields, feedTypes, batches: [],
      today: season.end, on: '2026-06-15',
    });
    const row = report.rows.find((item) => item.locationId === 'south');
    const field = hay.fields.find((item) => item.locationId === 'south');
    expect(byUnit(row.harvest.asHarvested)).toEqual(byUnit(field.asHarvested));
    expect(row.harvest.dmKg).toBe(field.dmKg);
    expect(byUnit(row.harvest.asHarvested)).toEqual([
      { unit: 'bale', quantity: 4 },
      { unit: 'ton', quantity: 1 },
    ]);
  });

  it('splits manure and product categories, keeps the ledger date, and leaves unknown nutrients unknown', () => {
    const { report } = juneReport();
    const row = report.rows.find((item) => item.locationId === 'north');
    expect(byUnit(row.manure.quantities)).toEqual([
      { unit: 'bag', quantity: 3 },
      { unit: 'ton', quantity: 2 },
    ]);
    expect(row.manure.applications).toBe(2);
    expect(row.manure.nKg).toBe(3);
    expect(row.manure.pKg).toBeNull();
    expect(row.manure.kKg).toBe(1);
    expect(report.categories.map((item) => item.name)).toEqual(['Compost', 'Uncategorized']);
    expect(report.categories.some((item) => /lime/i.test(item.name))).toBe(false);
    const compost = row.products[report.categories[0].key];
    expect(compost.applications).toBe(1);
    expect(compost.quantities).toEqual([{ unit: 'bag', quantity: 4 }]);
    expect(compost.nKg).toBe(5);
    const other = row.products[report.categories[1].key];
    expect(other.applications).toBe(1);
    expect(other.nKg).toBeNull();
    expect(other.pKg).toBe(2);
    expect(other.kKg).toBe(2);
    expect(JSON.stringify(report)).not.toMatch(/"Lime"/);
  });

  it('includes an archived location only when it has activity, and keeps an idle active location', () => {
    const { report } = juneReport();
    const ids = report.rows.map((row) => row.locationId);
    expect(ids).toContain('south');
    expect(ids).toContain('home');
    expect(ids).toContain('north');
    expect(ids).not.toContain('quiet');
    expect(report.rows.find((row) => row.locationId === 'south').archived).toBe(true);
    expect(report.rows.find((row) => row.locationId === 'home').archived).toBe(false);
  });

  it('marks Archived on screen with an icon and the word, and exports rows in the given order', () => {
    const today = readReportFarm().today;
    add('locations', LocationEntity.create({
      id: 'loc-home', operationId: OP, farmId: FARM, name: 'Home field', type: 'land', landUse: 'pasture', areaHectares: 2,
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    add('locations', LocationEntity.create({
      id: 'loc-old', operationId: OP, farmId: FARM, name: 'Old paddock', type: 'land', landUse: 'pasture', areaHectares: 1, archived: true,
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    add('locations', LocationEntity.create({
      id: 'loc-hay', operationId: OP, farmId: FARM, name: 'Hayfield', type: 'land', landUse: 'crop', areaHectares: 3, archived: true,
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    const event = HarvestEventEntity.create({ id: 'he-ui', operationId: OP, date: today });
    add('harvestEvents', event, HarvestEventEntity.validate, HarvestEventEntity.toSupabaseShape, 'harvest_events');
    add('harvestEventFields', HarvestFieldEntity.create({
      id: 'hf-ui', operationId: OP, harvestEventId: 'he-ui', locationId: 'loc-hay', feedTypeId: 'ft-ui',
      quantity: 4, weightPerUnitKg: 20, dmPct: 50,
    }), HarvestFieldEntity.validate, HarvestFieldEntity.toSupabaseShape, 'harvest_event_fields');
    const root = mount(renderLocationReport());
    expect(q(root, 'reports-csv-export')).not.toBeNull();
    expect(q(root, 'reports-location-row-loc-home')).not.toBeNull();
    expect(q(root, 'reports-location-row-loc-old')).toBeNull();
    const marker = q(root, 'reports-location-archived-loc-hay');
    expect(marker.textContent).toContain('Archived');
    expect(marker.querySelector('.reports-flag-icon').textContent).toBe('\u25A0');
    const { report } = juneReport();
    const reversed = [...report.rows].reverse();
    const model = locationReportCsvModel(report, 'metric', reversed);
    expect(model.rows.map((row) => row.name)).toEqual(reversed.map((row) => row.name));
    expect(model.columns.some((col) => col.header.includes('per ha'))).toBe(true);
  });
});

function springBatch(extra = {}) {
  return {
    id: 'b1',
    name: 'Spring hay',
    source: 'purchase',
    quantity: 10,
    remaining: 4,
    unit: 'bale',
    weightPerUnitKg: 20,
    dmPct: 50,
    purchaseDate: '2026-03-01',
    archived: false,
    ...extra,
  };
}

function traceArgs(feedEntries, extra = {}) {
  return {
    batches: [springBatch()],
    feedEntries,
    events: [{ id: 'e1', name: 'June graze' }],
    groupWindows: [
      { eventId: 'e1', groupId: 'g-herd', dateJoined: '2026-06-01', timeJoined: '08:00', dateLeft: '2026-06-01', timeLeft: '14:00' },
      { eventId: 'e1', groupId: 'g-dry', dateJoined: '2026-06-01', timeJoined: '14:00' },
    ],
    groups: [{ id: 'g-herd', name: 'Herd' }, { id: 'g-dry', name: 'Dry' }],
    locations: [{ id: 'pad', name: 'North paddock' }, { id: 'barn', name: 'Barn' }],
    paddockWindows: [],
    mode: 'all',
    today: '2026-12-24',
    tz: 'UTC',
    supplierReleased: false,
    ...extra,
  };
}

function delivery(partial) {
  return {
    entryType: 'delivery',
    batchId: 'b1',
    eventId: 'e1',
    locationId: 'pad',
    date: '2026-06-01',
    quantity: 2,
    ...partial,
  };
}

describe('Stored feed trace', () => {
  it('uses the groups live at the delivery time, and any group live that day when the time is blank', () => {
    const result = computeStoredFeedTrace(traceArgs([
      delivery({ id: 'd-10', time: '10:00', quantity: 2 }),
      delivery({ id: 'd-14', time: '14:00', quantity: 3, sourceLocationId: 'barn' }),
      delivery({ id: 'd-day', time: null, quantity: 5 }),
      delivery({ id: 'd-early', time: '07:00', quantity: 1 }),
      delivery({ id: 'd-next', date: '2026-06-02', time: '09:00', quantity: 1 }),
      delivery({ id: 'd-inv', kind: 'inventory_feeding', date: '2026-06-03', time: '09:00', quantity: 1 }),
      delivery({ id: 'd-rem', entryType: 'removal', quantity: 4 }),
      { id: 'd-pool', kind: 'pool_carry', batchId: null, entryType: 'delivery', eventId: 'e1', locationId: 'pad', date: '2026-06-01', quantity: 8 },
      { id: 'd-pool-b', kind: 'pool_removal', batchId: 'b1', entryType: 'removal', eventId: 'e1', locationId: 'pad', date: '2026-06-01', quantity: 8 },
    ]));
    const byId = new Map(result.batches[0].deliveries.map((row) => [row.deliveryId, row]));
    expect(byId.get('d-10').groups.map((group) => group.name)).toEqual(['Herd']);
    expect(byId.get('d-14').groups.map((group) => group.name)).toEqual(['Dry']);
    expect(byId.get('d-14').sourceLocationName).toBe('Barn');
    expect(byId.get('d-day').groups.map((group) => group.name)).toEqual(['Dry', 'Herd']);
    expect(byId.get('d-day').quantity).toBe(5);
    expect(byId.get('d-early').groups).toEqual([]);
    expect(byId.get('d-next').groups.map((group) => group.name)).toEqual(['Dry']);
    expect(byId.get('d-inv').groups.map((group) => group.name)).toEqual(['Dry']);
    expect([...byId.keys()]).not.toContain('d-rem');
    expect([...byId.keys()]).not.toContain('d-pool');
    expect([...byId.keys()]).not.toContain('d-pool-b');
    expect(result.batches[0].deliveries.some((row) => row.quantity === 8 || row.quantity === 4)).toBe(false);
    const lines = traceLines(result);
    const model = storedFeedTraceCsvModel(result, 'metric', lines);
    expect(model.rows.filter((row) => row.deliveryDate)).toHaveLength(result.batches[0].deliveries.length);
    expect(model.rows.every((row) => row.name === 'Spring hay')).toBe(true);
    expect(model.columns.map((col) => col.header)).not.toContain('Supplier');
    expect(model.rows.find((row) => row.time === '14:00').cameFrom).toBe('Barn');
    expect(model.rows.find((row) => row.time === '14:00').amountUnit).toBe('Round bales');
  });

  it('does not read supplier or historical feedings unless supplier is released', () => {
    const throwing = springBatch();
    Object.defineProperty(throwing, 'supplier', {
      get() { throw new Error('supplier read'); },
    });
    const hidden = {
      batches: [throwing],
      feedEntries: [delivery({ id: 'd1', time: '10:00' })],
      events: [{ id: 'e1' }],
      mode: 'all',
      today: '2026-12-24',
      tz: 'UTC',
      supplierReleased: false,
      get historicalFeedings() { throw new Error('historical read'); },
    };
    expect(() => computeStoredFeedTrace(hidden)).not.toThrow();
    const quiet = computeStoredFeedTrace(hidden);
    expect(quiet.batches[0]).not.toHaveProperty('supplier');
    const shown = computeStoredFeedTrace(traceArgs(
      [delivery({ id: 'd1', time: '10:00' })],
      { batches: [springBatch({ supplier: 'Mill' })], supplierReleased: true },
    ));
    expect(shown.batches[0].supplier).toBe('Mill');
    const model = storedFeedTraceCsvModel(shown, 'metric', traceLines(shown));
    const headers = model.columns.map((col) => col.header);
    expect(headers[headers.indexOf('Source') + 1]).toBe('Supplier');
    expect(model.rows[0].supplier).toBe('Mill');
  });

  it('keeps a batch with no delivery in a picked range, and drops deliveries outside it', () => {
    const result = computeStoredFeedTrace(traceArgs(
      [delivery({ id: 'd1', date: '2026-06-01', time: '10:00' })],
      { mode: 'custom', windowStart: '2026-06-02', countedThrough: '2026-06-02' },
    ));
    expect(result.emptyRange).toBe(false);
    expect(result.batches).toHaveLength(1);
    expect(result.batches[0].deliveries).toEqual([]);
    expect(traceLines(result)[0].noDeliveries).toBe(true);
  });

  it('hides archived batches until Show archived, and shows the pool note and the Supplier column', () => {
    add('batches', BatchEntity.create({
      id: 'b-live', operationId: OP, feedTypeId: FARM, name: 'Bought hay', source: 'purchase',
      quantity: 10, remaining: 4, unit: 'bale', weightPerUnitKg: 20, dmPct: 50, purchaseDate: '2026-03-01',
    }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    add('batches', BatchEntity.create({
      id: 'b-old', operationId: OP, feedTypeId: FARM, name: 'Old hay', source: 'opening',
      quantity: 1, remaining: 1, unit: 'bale', archived: true, purchaseDate: '2025-01-01',
    }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    window.location.hash = '#/reports/storedFeedTrace';
    const root = mount(renderStoredFeedTraceReport());
    expect(q(root, 'reports-feed-trace-pool-note').textContent).toBe(FEED_TRACE_POOL_NOTE);
    expect(FEED_TRACE_POOL_NOTE).toBe('Feed carried between events is tracked by feed type, not by batch.');
    expect(root.textContent).toContain('Bought hay');
    expect(root.textContent).not.toContain('Old hay');
    // Schema 75 is released, so the default Report #7 shows the Supplier column.
    expect(root.textContent).toContain('Supplier');
    expect(q(root, 'reports-csv-export')).not.toBeNull();
    const box = q(root, 'reports-feed-trace-show-archived');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.body.textContent).toContain('Old hay');
    document.body.innerHTML = '';
    const released = mount(renderStoredFeedTraceReport({ supplierReleased: true }));
    expect([...released.querySelectorAll('th')].some((cell) => cell.textContent.includes('Supplier'))).toBe(true);
  });
});

describe('Phase 2 guards', () => {
  it('uses the active farm name when one is set', () => {
    add('farms', FarmEntity.create({ id: FARM2, operationId: OP, name: 'North Pasture' }),
      FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    add('userPreferences', PrefEntity.create({
      operationId: OP, userId: 'user-1', activeFarmId: FARM2,
    }), PrefEntity.validate, PrefEntity.toSupabaseShape, 'user_preferences');
    expect(readReportFarm().farmName).toBe('North Pasture');
  });

  it('has no device-today call and no connector import in the new modules', () => {
    const files = [
      'src/calcs/location-report.js',
      'src/calcs/stored-feed-trace-report.js',
      'src/features/reports/location-report.js',
      'src/features/reports/stored-feed-trace-report.js',
    ];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text.includes('getLocalTodayStr'), file).toBe(false);
      expect(text.includes('features/connector'), file).toBe(false);
      expect(text.includes('historicalFeedings'), file).toBe(false);
    }
  });
});
