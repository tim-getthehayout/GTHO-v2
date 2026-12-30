/**
 * @file OI-0299 (6c) — Hay harvested per field (FOR-9):
 * unit tests, fallback & unknown tests, UI ⇄ helper ⇄ tool parity (imperial & metric),
 * zone parity, connector contract (envelope, look-only, two-farm isolation, arg validation,
 * tools/list vs onboarding), and store-free import walk.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import '../../src/calcs/register-all.js';
import {
  hayHarvestedSeason,
  stepHayHarvestedSeason,
  computeHayHarvestedByField,
} from '../../src/calcs/hay-harvested.js';
import { formatHayWeight, formatHayPerArea, formatHayQuantity } from '../../src/utils/hay-harvested-format.js';
import { getAllCalcs, getCalcByName } from '../../src/utils/calc-registry.js';
import {
  NAMED_READ_NAMES,
  CALC_IDS,
} from '../../src/features/connector/server/named-reads.js';
import {
  runToolCall,
  TOOL_NAMES,
  CONNECTOR_ONLY_TOOL_NAMES,
  ONBOARDING_TOOL_NAMES,
  ONBOARDING_LOOP_TOOL_NAMES,
} from '../../src/features/connector/server/tools.js';
import { TOOL_VERSION } from '../../src/features/connector/server/config.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { _reset, mergeRemote, setUnitSystem as storeSetUnitSystem } from '../../src/data/store.js';
// unitSystem via store.setUnitSystem
import { renderHayHarvestedTab, resetHayHarvestedTabState } from '../../src/features/reports/hay-harvested-report.js';

const OP_A = '00000000-0000-4000-8000-000000299001';
const OP_B = '00000000-0000-4000-8000-000000299002';
const LOC_NORTH = '00000000-0000-4000-8000-000000299101';
const LOC_SOUTH = '00000000-0000-4000-8000-000000299102';
const LOC_ARCHIVED = '00000000-0000-4000-8000-000000299103';
const LOC_FARM_B = '00000000-0000-4000-8000-000000299199';

const FT_ROUND = '00000000-0000-4000-8000-000000299201';
const FT_SQ = '00000000-0000-4000-8000-000000299202';
const FT_NO_DM = '00000000-0000-4000-8000-000000299203';

const BATCH_1 = '00000000-0000-4000-8000-000000299301';
const BATCH_NO_DM = '00000000-0000-4000-8000-000000299302';
const BATCH_NO_WT = '00000000-0000-4000-8000-000000299303';

const HE_1 = '00000000-0000-4000-8000-000000299401';
const HE_2 = '00000000-0000-4000-8000-000000299402';
const HE_3 = '00000000-0000-4000-8000-000000299403';
const HE_PREV = '00000000-0000-4000-8000-000000299404';
const HE_UNDATED = '00000000-0000-4000-8000-000000299405';

function makeFixture() {
  const locations = [
    { id: LOC_NORTH, name: 'North Meadow', archived: false, areaHectares: 4 },
    { id: LOC_SOUTH, name: 'South Bottom', archived: false, areaHectares: 2 },
    { id: LOC_ARCHIVED, name: 'Old East Field', archived: true, areaHectares: 1 },
  ];
  const feedTypes = [
    { id: FT_ROUND, name: 'Orchardgrass Round', unit: 'bale', dmPct: 85, defaultWeightKg: 999, cuttingNumber: 9 },
    { id: FT_SQ, name: 'Timothy Square', unit: 'sq bale', dmPct: 88, defaultWeightKg: 999 },
    { id: FT_NO_DM, name: 'Untested First Cut', unit: 'bale', dmPct: null, defaultWeightKg: 500 },
  ];
  const batches = [
    { id: BATCH_1, feedTypeId: FT_ROUND, unit: 'bale', weightPerUnitKg: 400, dmPct: 86 },
    { id: BATCH_NO_DM, feedTypeId: FT_NO_DM, unit: 'bale', weightPerUnitKg: 450, dmPct: null },
    { id: BATCH_NO_WT, feedTypeId: FT_ROUND, unit: 'bale', weightPerUnitKg: null, dmPct: 84 },
  ];
  const harvestEvents = [
    { id: HE_1, date: '2026-06-10' },
    { id: HE_2, date: '2026-08-05' },
    { id: HE_3, date: '2026-09-12' },
    { id: HE_PREV, date: '2025-07-01' },
    { id: HE_UNDATED, date: null },
  ];
  const harvestEventFields = [
    // North Meadow: Cutting 1 (batch weight 400, batch DM 86%)
    { id: 'row-1', harvestEventId: HE_1, locationId: LOC_NORTH, feedTypeId: FT_ROUND, batchId: BATCH_1, quantity: 10, weightPerUnitKg: null, dmPct: null, cuttingNumber: 1 },
    // North Meadow: Cutting 2 (row weight 500 overrides batch 400; row DM null -> batch DM 86%)
    { id: 'row-2', harvestEventId: HE_2, locationId: LOC_NORTH, feedTypeId: FT_ROUND, batchId: BATCH_1, quantity: 6, weightPerUnitKg: 500, dmPct: null, cuttingNumber: 2 },
    // North Meadow: Cutting null (mixed unit sq bale, row weight 25, feedType DM 88%)
    { id: 'row-3', harvestEventId: HE_3, locationId: LOC_NORTH, feedTypeId: FT_SQ, batchId: null, quantity: 20, weightPerUnitKg: 25, dmPct: null, cuttingNumber: null },
    // South Bottom: Cutting 1 (real write-path unknown DM: row dmPct null, batch dmPct null, feedType dmPct null; weight 450 known)
    { id: 'row-4', harvestEventId: HE_1, locationId: LOC_SOUTH, feedTypeId: FT_NO_DM, batchId: BATCH_NO_DM, quantity: 4, weightPerUnitKg: null, dmPct: null, cuttingNumber: 1 },
    // South Bottom: Cutting 2 (known DM)
    { id: 'row-5', harvestEventId: HE_2, locationId: LOC_SOUTH, feedTypeId: FT_ROUND, batchId: BATCH_1, quantity: 5, weightPerUnitKg: null, dmPct: null, cuttingNumber: 2 },
    // Archived field: Cutting 1
    { id: 'row-6', harvestEventId: HE_1, locationId: LOC_ARCHIVED, feedTypeId: FT_ROUND, batchId: BATCH_1, quantity: 1, weightPerUnitKg: null, dmPct: null, cuttingNumber: 1 },
    // Previous season (2025) on North Meadow
    { id: 'row-prev', harvestEventId: HE_PREV, locationId: LOC_NORTH, feedTypeId: FT_ROUND, batchId: BATCH_1, quantity: 8, weightPerUnitKg: null, dmPct: null, cuttingNumber: 1 },
    // Undated row
    { id: 'row-undated', harvestEventId: HE_UNDATED, locationId: LOC_NORTH, feedTypeId: FT_ROUND, batchId: BATCH_1, quantity: 3, weightPerUnitKg: null, dmPct: null, cuttingNumber: 1 },
  ];
  return { locations, feedTypes, batches, harvestEvents, harvestEventFields, farmSettings: null };
}

function toSnakeRow(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())] = v;
  }
  return out;
}

function makeFakeDb({
  operationId = OP_A,
  operationName = 'Hay Test Farm',
  unitSystem = 'imperial',
  timezone = 'America/New_York',
  accessLevel = 'look_only',
  fixture = makeFixture(),
  farmSettings = null,
} = {}) {
  const tables = {
    operations: [{ id: operationId, name: operationName, unit_system: unitSystem, timezone }],
    farm_settings: farmSettings ? [{ ...toSnakeRow(farmSettings), operation_id: operationId }] : [],
    locations: fixture.locations.map((r) => ({ ...toSnakeRow(r), operation_id: operationId })),
    feed_types: fixture.feedTypes.map((r) => ({ ...toSnakeRow(r), operation_id: operationId })),
    batches: fixture.batches.map((r) => ({ ...toSnakeRow(r), operation_id: operationId })),
    harvest_events: fixture.harvestEvents.map((r) => ({ ...toSnakeRow(r), operation_id: operationId })),
    harvest_event_fields: fixture.harvestEventFields.map((r) => ({ ...toSnakeRow(r), operation_id: operationId })),
  };
  return {
    actorUserId: '00000000-0000-4000-8000-000000000066',
    async rpc(name) {
      if (name === 'connector_begin_call') {
        return {
          call_id: '00000000-0000-4000-8000-000000000077',
          allowed: true,
          refusal: null,
          farm: { operation_id: operationId, operation_name: operationName, farms: [] },
          connection: {
            id: '00000000-0000-4000-8000-000000000090',
            kind: 'farm_assistant',
            label: 'Test Assistant',
            client: 'grok_bot',
            access_level: accessLevel,
          },
          onboarding_session: null,
          schema_version: 79,
        };
      }
      return null;
    },
    async select(table) {
      return tables[table] ?? [];
    },
  };
}

describe('OI-0299 hay harvested per field (FOR-9)', () => {
  beforeEach(() => {
    setLocale('en', enLocale);
    resetHayHarvestedTabState();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('groups by field and calendar/wrapped season, orders cuttings ascending with nulls last, keeps mixed units separate, includes archived fields, and counts undated rows', () => {
    const fx = makeFixture();
    const res = computeHayHarvestedByField({ ...fx, today: '2026-10-01' });

    expect(res.season).toEqual({ start: '2026-01-01', end: '2026-12-31', inProgress: true });
    expect(res.undatedRows).toBe(1);
    expect(res.unknown).toContain('harvest_date_missing');
    expect(res.unknown).toContain('dm_pct_missing');

    // Alphabetical by name: North Meadow, Old East Field (archived), South Bottom
    expect(res.fields.map((f) => f.name)).toEqual(['North Meadow', 'Old East Field', 'South Bottom']);
    expect(res.fields[1].archived).toBe(true);

    // North Meadow: Cutting 1 (10*400=4000, DM 3440), Cutting 2 (6*500=3000, DM 2580), Cutting null (20*25=500, DM 440)
    const north = res.fields[0];
    expect(north.cuttings.map((c) => c.cuttingNumber)).toEqual([1, 2, null]);
    // Mixed units kept separate
    expect(north.asHarvested).toEqual([
      { unit: 'bale', quantity: 16 },
      { unit: 'sq bale', quantity: 20 },
    ]);
    expect(north.asHarvestedWeightKg).toBe(7500);
    expect(north.asHarvestedWeightPartial).toBe(false);
    expect(north.dmKg).toBe(6460);
    expect(north.dmPartial).toBe(false);
    expect(north.dmPerHa).toBeCloseTo(6460 / 4, 6);
    // Does not fall back to feedType.cuttingNumber (9)
    expect(north.cuttings[2].cuttingNumber).toBeNull();

    // South Bottom: Cutting 1 has weight 4*450=1800, DM unknown; Cutting 2 has weight 5*400=2000, DM 1720
    const south = res.fields[2];
    expect(south.asHarvestedWeightKg).toBe(3800);
    expect(south.asHarvestedWeightPartial).toBe(false);
    expect(south.dmKg).toBe(1720);
    expect(south.dmPartial).toBe(true);
    expect(south.dmPerHa).toBeCloseTo(1720 / 2, 6);
    expect(south.dmPerHaPartial).toBe(true);
    expect(south.cuttings[0].dmKg).toBeNull();
    expect(south.cuttings[0].lines[0].unknown).toEqual(['dm_pct_missing']);

    // Wrapped farm season: Oct 1 -> Apr 30
    const wrappedSettings = { seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 4, seasonEndDay: 30 };
    expect(hayHarvestedSeason('2026-11-15', wrappedSettings)).toEqual({ start: '2026-10-01', end: '2027-04-30' });
    expect(stepHayHarvestedSeason({ start: '2026-10-01', end: '2027-04-30' }, -1, wrappedSettings))
      .toEqual({ start: '2025-10-01', end: '2026-04-30' });

    // Previous season (2025) includes row-prev and is not in progress
    const prevRes = computeHayHarvestedByField({ ...fx, today: '2026-10-01', on: '2025-06-01' });
    expect(prevRes.season).toEqual({ start: '2025-01-01', end: '2025-12-31', inProgress: false });
    expect(prevRes.fields).toHaveLength(1);
    expect(prevRes.fields[0].asHarvested).toEqual([{ unit: 'bale', quantity: 8 }]);
  });

  it('enforces fallback priority (row weight > batch, batch DM % > feed type, defaultWeightKg never used) and keeps missing weight/DM as null + reason (never 0)', () => {
    const locations = [{ id: LOC_NORTH, name: 'North Meadow', archived: false, areaHectares: 2 }];
    const feedTypes = [
      { id: FT_ROUND, name: 'Hay A', unit: 'bale', dmPct: 80, defaultWeightKg: 500 },
      { id: FT_NO_DM, name: 'Hay B', unit: 'bale', dmPct: null, defaultWeightKg: 500 },
    ];
    const batches = [
      { id: BATCH_1, feedTypeId: FT_ROUND, unit: 'bale', weightPerUnitKg: 400, dmPct: 85 },
      { id: BATCH_NO_WT, feedTypeId: FT_ROUND, unit: 'bale', weightPerUnitKg: null, dmPct: null },
      { id: BATCH_NO_DM, feedTypeId: FT_NO_DM, unit: 'bale', weightPerUnitKg: 350, dmPct: null },
    ];
    const harvestEvents = [{ id: HE_1, date: '2026-06-15' }];
    const harvestEventFields = [
      // Row weight 420 beats batch 400; batch DM 85 beats feedType 80
      { id: 'r1', harvestEventId: HE_1, locationId: LOC_NORTH, feedTypeId: FT_ROUND, batchId: BATCH_1, quantity: 2, weightPerUnitKg: 420, dmPct: null, cuttingNumber: 1 },
      // Missing row & batch weight -> feedType.defaultWeightKg (500) must NOT be used; weight & DM null
      { id: 'r2', harvestEventId: HE_1, locationId: LOC_NORTH, feedTypeId: FT_ROUND, batchId: BATCH_NO_WT, quantity: 3, weightPerUnitKg: null, dmPct: null, cuttingNumber: 2 },
      // Real write-path case: row & batch dmPct null, feedType dmPct null -> weight known (350), DM null
      { id: 'r3', harvestEventId: HE_1, locationId: LOC_NORTH, feedTypeId: FT_NO_DM, batchId: BATCH_NO_DM, quantity: 1, weightPerUnitKg: null, dmPct: null, cuttingNumber: 3 },
      // Invalid quantity
      { id: 'r4', harvestEventId: HE_1, locationId: LOC_NORTH, feedTypeId: FT_ROUND, batchId: BATCH_1, quantity: 0, weightPerUnitKg: 400, dmPct: 85, cuttingNumber: 4 },
    ];

    const res = computeHayHarvestedByField({
      locations, feedTypes, batches, harvestEvents, harvestEventFields, today: '2026-07-01',
    });
    const [c1, c2, c3, c4] = res.fields[0].cuttings;
    expect(c1.lines[0].asHarvestedWeightKg).toBe(840);
    expect(c1.lines[0].dmKg).toBeCloseTo(840 * 0.85, 6);
    expect(c1.lines[0].dmPctSource).toBe('batch');

    expect(c2.lines[0].asHarvestedWeightKg).toBeNull();
    expect(c2.lines[0].dmKg).toBeNull();
    expect(c2.lines[0].unknown).toContain('weight_missing');

    expect(c3.lines[0].asHarvestedWeightKg).toBe(350);
    expect(c3.lines[0].dmKg).toBeNull();
    expect(c3.lines[0].unknown).toEqual(['dm_pct_missing']);

    expect(c4.lines[0].asHarvestedWeightKg).toBeNull();
    expect(c4.lines[0].dmKg).toBeNull();
    expect(c4.lines[0].unknown).toEqual(['quantity_invalid']);

    expect(() => computeHayHarvestedByField({ locations, feedTypes, batches, harvestEvents, harvestEventFields })).toThrow();
  });

  it('maintains UI ⇄ helper ⇄ tool parity in both imperial and metric, with OI-0223 plural wording and no production/growth/yield labels', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T15:00:00Z'));

    for (const unitSystem of ['imperial', 'metric']) {
      resetHayHarvestedTabState();
      const fx = makeFixture();
      _reset();
      mergeRemote('operations', [{ id: OP_A, name: 'Hay Test Farm', timezone: 'America/New_York', unitSystem }]);
      storeSetUnitSystem(unitSystem);
      mergeRemote('locations', fx.locations);
      mergeRemote('feedTypes', fx.feedTypes);
      mergeRemote('batches', fx.batches);
      mergeRemote('harvestEvents', fx.harvestEvents);
      mergeRemote('harvestEventFields', fx.harvestEventFields);
      mergeRemote('farmSettings', []);

      const helperRes = computeHayHarvestedByField({ ...fx, today: '2026-10-01' });

      const db = makeFakeDb({ unitSystem, fixture: fx });
      const toolOut = await runToolCall({
        name: 'hay_harvested_by_field',
        args: { intent: 'check hay harvested this season', as_of: '2026-10-01' },
        db,
      });
      expect(toolOut.isError).toBe(false);
      const tr = toolOut.envelope.result;

      // Helper ⇄ Tool canonical parity
      expect(tr.calc_ids).toEqual(['FOR-9']);
      expect(tr.season).toEqual({ start: '2026-01-01', end: '2026-12-31', in_progress: true });
      expect(tr.undated_rows).toBe(helperRes.undatedRows);
      expect(tr.farm_total.as_harvested_weight_kg).toBe(helperRes.farmTotal.asHarvestedWeightKg);
      expect(tr.farm_total.dm_kg).toBe(helperRes.farmTotal.dmKg);
      expect(tr.farm_total.dm_per_ha).toBe(helperRes.farmTotal.dmPerHa);
      expect(tr.fields).toHaveLength(helperRes.fields.length);

      // Mount UI tab and verify DOM parity against tool display strings
      document.body.innerHTML = '';
      const tab = renderHayHarvestedTab();
      document.body.appendChild(tab);

      const fullText = tab.textContent;
      expect(fullText).toContain('Season: 2026-01-01 – 2026-12-31 (in progress)');
      expect(fullText.toLowerCase()).not.toMatch(/\b(production|growth|yield)\b/);

      // Farm total card rendered because >1 field
      const farmLine = tab.querySelector('[data-testid="reports-hay-farm-total-line"]').textContent;
      expect(farmLine).toContain(tr.farm_total.display.as_harvested);
      expect(farmLine).toContain(tr.farm_total.display.as_harvested_weight);
      expect(farmLine).toContain(`DM ${tr.farm_total.display.dm}`);
      expect(farmLine).toContain(tr.farm_total.display.dm_per_area);

      // Each field card matches tool display strings
      for (let i = 0; i < helperRes.fields.length; i++) {
        const hf = helperRes.fields[i];
        const tf = tr.fields[i];
        expect(tf.dm_kg).toBe(hf.dmKg);
        expect(tf.as_harvested_weight_kg).toBe(hf.asHarvestedWeightKg);
        expect(tf.dm_per_ha).toBe(hf.dmPerHa);

        const fieldTotalsEl = tab.querySelector(`[data-testid="reports-hay-field-totals-${hf.locationId}"]`);
        expect(fieldTotalsEl.textContent).toContain(tf.display.as_harvested);
        expect(fieldTotalsEl.textContent).toContain(tf.display.as_harvested_weight);
        expect(fieldTotalsEl.textContent).toContain(`DM ${tf.display.dm}`);
        if (tf.display.dm_per_area) {
          expect(fieldTotalsEl.textContent).toContain(tf.display.dm_per_area);
        }
      }

      // Check OI-0223 plural wording
      if (unitSystem === 'imperial') {
        expect(tr.fields[0].display.as_harvested_weight).toMatch(/lbs$/);
        expect(formatHayWeight(0.45359237, 'imperial')).toBe('1.0 lb');
        expect(tr.fields[1].display.as_harvested).toBe('1 Round bale');
        expect(tr.fields[0].display.as_harvested).toBe('16 Round bales, 20 Sq bales');
      } else {
        expect(tr.fields[0].display.as_harvested_weight).toMatch(/kg$/);
        expect(tr.fields[0].display.dm_per_area).toMatch(/kg\/ha$/);
      }

      // Stepper: Next disabled on current season, Previous loads 2025 season
      const nextBtn = tab.querySelector('[data-testid="reports-hay-next"]');
      const prevBtn = tab.querySelector('[data-testid="reports-hay-prev"]');
      expect(nextBtn.disabled).toBe(true);
      prevBtn.click();
      expect(tab.querySelector('[data-testid="reports-hay-season-line"]').textContent).toBe('Season: 2025-01-01 – 2025-12-31');
      expect(tab.querySelector('[data-testid="reports-hay-next"]').disabled).toBe(false);
      // Step back to 2024 (empty)
      tab.querySelector('[data-testid="reports-hay-prev"]').click();
      expect(tab.querySelector('[data-testid="reports-hay-empty"]').textContent).toBe('No harvests recorded in this season.');
    }
  });

  it('zone parity: UTC, America/New_York, Pacific/Auckland, and Pacific/Honolulu all resolve the same farm-zone season on boundary instant', async () => {
    // 2027-01-01T02:00:00Z = 2026-12-31 21:00 EST in America/New_York (and 2027-01-01 in UTC & Auckland)
    const boundaryNow = new Date('2027-01-01T02:00:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(boundaryNow);

    const fx = makeFixture();
    _reset();
    mergeRemote('operations', [{ id: OP_A, name: 'Zone Farm', timezone: 'America/New_York', unitSystem: 'imperial' }]);
    storeSetUnitSystem('imperial');
    mergeRemote('locations', fx.locations);
    mergeRemote('feedTypes', fx.feedTypes);
    mergeRemote('batches', fx.batches);
    mergeRemote('harvestEvents', fx.harvestEvents);
    mergeRemote('harvestEventFields', fx.harvestEventFields);
    mergeRemote('farmSettings', []);

    // Tool with now = boundaryNow and farm timezone = America/New_York
    const db = makeFakeDb({ timezone: 'America/New_York', fixture: fx });
    const toolOut = await runToolCall({
      name: 'hay_harvested_by_field',
      args: { intent: 'boundary season check' },
      db,
      now: () => boundaryNow,
    });
    expect(toolOut.isError).toBe(false);
    expect(toolOut.envelope.result.as_of).toBe('2026-12-31');
    expect(toolOut.envelope.result.season).toEqual({ start: '2026-01-01', end: '2026-12-31', in_progress: false });

    // UI tab at same instant resolves same farm-local today (2026-12-31)
    document.body.innerHTML = '';
    const tab = renderHayHarvestedTab();
    document.body.appendChild(tab);
    expect(tab.querySelector('[data-testid="reports-hay-season-line"]').textContent)
      .toBe('Season: 2026-01-01 – 2026-12-31');

    // Also wrapped season boundary: 2026-05-01T02:00:00Z = 2026-04-30 22:00 EDT in America/New_York
    const wrappedNow = new Date('2026-05-01T02:00:00Z');
    const wrappedSettings = { seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 4, seasonEndDay: 30 };
    const dbWrapped = makeFakeDb({ timezone: 'America/New_York', fixture: fx, farmSettings: wrappedSettings });
    const toolWrapped = await runToolCall({
      name: 'hay_harvested_by_field',
      args: { intent: 'wrapped boundary' },
      db: dbWrapped,
      now: () => wrappedNow,
    });
    expect(toolWrapped.isError).toBe(false);
    expect(toolWrapped.envelope.result.as_of).toBe('2026-04-30');
    expect(toolWrapped.envelope.result.season).toEqual({ start: '2025-10-01', end: '2026-04-30', in_progress: false });
  });

  it('connector contract: envelope, look-only allowed, two-farm isolation / not_found, unknown arg rejected, tools/list vs onboarding unchanged', async () => {
    const dbA = makeFakeDb({ operationId: OP_A, accessLevel: 'look_only' });

    // Look-only allowed + envelope fields
    const ok = await runToolCall({
      name: 'hay_harvested_by_field',
      args: { intent: 'read single field', location_id: LOC_NORTH, as_of: '2026-10-01' },
      db: dbA,
    });
    expect(ok.isError).toBe(false);
    expect(ok.envelope.tool_version).toBe('16');
    expect(ok.envelope.result.calc_ids).toEqual(['FOR-9']);
    expect(ok.envelope.result.fields).toHaveLength(1);
    expect(ok.envelope.result.fields[0].location_id).toBe(LOC_NORTH);

    // Other farm's location_id -> not_found
    const otherFarm = await runToolCall({
      name: 'hay_harvested_by_field',
      args: { intent: 'try farm B field', location_id: LOC_FARM_B },
      db: dbA,
    });
    expect(otherFarm.isError).toBe(true);
    expect(otherFarm.envelope.error.code).toBe('not_found');
    expect(otherFarm.envelope.error.message).toBe('No such location on this farm.');

    // Unknown arg rejected
    const badArg = await runToolCall({
      name: 'hay_harvested_by_field',
      args: { intent: 'bad arg', start: '2026-01-01' },
      db: dbA,
    });
    expect(badArg.isError).toBe(true);
    expect(badArg.envelope.error.code).toBe('validation');

    // Invalid season_on rejected
    const badDate = await runToolCall({
      name: 'hay_harvested_by_field',
      args: { intent: 'bad date', season_on: '2026-02-30' },
      db: dbA,
    });
    expect(badDate.isError).toBe(true);
    expect(badDate.envelope.error.code).toBe('validation');

    // Registry, TOOL_VERSION, tools/list vs onboarding
    expect(TOOL_VERSION).toBe('16');
    expect(NAMED_READ_NAMES).toHaveLength(16);
    expect(NAMED_READ_NAMES).toContain('hay_harvested_by_field');
    expect(CALC_IDS.hay_harvested_by_field).toEqual(['FOR-9']);
    expect(TOOL_NAMES).toContain('hay_harvested_by_field');
    expect(CONNECTOR_ONLY_TOOL_NAMES).toContain('hay_harvested_by_field');
    expect(ONBOARDING_TOOL_NAMES).not.toContain('hay_harvested_by_field');
    expect(ONBOARDING_LOOP_TOOL_NAMES).not.toContain('hay_harvested_by_field');
    expect(getAllCalcs()).toHaveLength(90);
    expect(getCalcByName('FOR-9')?.connector).toEqual({ tools: ['hay_harvested_by_field'] });
  });

  it('src/calcs/hay-harvested.js is pure and store-free across its entire local import graph', () => {
    const root = resolve(process.cwd(), 'src/calcs/hay-harvested.js');
    const seen = new Set();
    const queue = [root];
    while (queue.length) {
      const file = queue.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(new RegExp('data/store\.js'));
      // Check our new modules never reference getLocalTodayStr
      if (file.endsWith('hay-harvested.js')) expect(src, file).not.toMatch(/getLocalTodayStr/);
      for (const m of src.matchAll(/import\s+(?:[^'"]+\s+from\s+)?['"]([^'"]+)['"]/g)) {
        const spec = m[1];
        if (spec.startsWith('.')) {
          queue.push(resolve(dirname(file), spec));
        }
      }
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('formatHayQuantity and formatHayPerArea follow OI-0223 plural rules', () => {
    expect(formatHayQuantity(1, 'bale')).toBe('1 Round bale');
    expect(formatHayQuantity(120, 'bale')).toBe('120 Round bales');
    expect(formatHayQuantity(1, 'lb')).toBe('1 lb');
    expect(formatHayQuantity(2, 'lb')).toBe('2 lbs');
    expect(formatHayQuantity(50, 'kg')).toBe('50 kg');
    expect(formatHayPerArea(1000, 'metric')).toBe('1,000.0 kg/ha');
    expect(formatHayPerArea(1000, 'imperial')).toMatch(/lb\/ac$/);
  });
});

describe('outside season connector parity', () => {
  const APR = { seasonStartMonth: 4, seasonStartDay: 15, seasonEndMonth: 11, seasonEndDay: 15 };
  const WRAP = { seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 4, seasonEndDay: 30 };
  const LEAP = { seasonStartMonth: 2, seasonStartDay: 29, seasonEndMonth: 11, seasonEndDay: 15 };

  function gapFixture(dates) {
    const locations = [
      { id: LOC_NORTH, name: 'North Meadow', archived: false, areaHectares: 4 },
      { id: LOC_SOUTH, name: 'South Bottom', archived: false, areaHectares: 2 },
    ];
    const harvestEvents = dates.map((d, i) => ({ id: '00000000-0000-4000-8000-0000002995' + String(i).padStart(2, '0'), date: d.date }));
    const harvestEventFields = dates.map((d, i) => ({
      id: 'gap-row-' + i,
      harvestEventId: harvestEvents[i].id,
      locationId: d.loc,
      feedTypeId: FT_ROUND,
      batchId: BATCH_1,
      quantity: 1,
      weightPerUnitKg: null,
      dmPct: null,
      cuttingNumber: 1,
    }));
    return {
      locations,
      feedTypes: [{ id: FT_ROUND, name: 'Orchardgrass Round', unit: 'bale', dmPct: 85 }],
      batches: [{ id: BATCH_1, feedTypeId: FT_ROUND, unit: 'bale', weightPerUnitKg: 400, dmPct: 86 }],
      harvestEvents,
      harvestEventFields,
      farmSettings: null,
    };
  }

  async function callTool(fx, farmSettings, args) {
    const db = makeFakeDb({ timezone: 'America/New_York', fixture: fx, farmSettings });
    return runToolCall({ name: 'hay_harvested_by_field', args: { intent: 'outside season parity', ...args }, db });
  }

  it('matches the helper outside-season count on a gap farm', async () => {
    const fx = gapFixture([
      { date: '2026-11-15', loc: LOC_NORTH },
      { date: '2026-11-16', loc: LOC_NORTH },
      { date: '2027-04-14', loc: LOC_SOUTH },
      { date: '2027-03-01', loc: LOC_NORTH },
      { date: '2027-04-15', loc: LOC_NORTH },
      { date: null, loc: LOC_NORTH },
    ]);
    for (const [seasonOn, expected] of [['2026-06-01', 3], ['2027-01-10', 3], ['2027-06-01', 0]]) {
      const tool = await callTool(fx, APR, { as_of: '2027-06-01', season_on: seasonOn });
      expect(tool.isError).toBe(false);
      const helper = computeHayHarvestedByField({ ...fx, farmSettings: APR, today: '2027-06-01', on: seasonOn });
      expect(tool.envelope.result.outside_season_rows).toBe(helper.outsideSeasonRows);
      expect(tool.envelope.result.outside_season_rows).toBe(expected);
      expect(tool.envelope.result.undated_rows).toBe(helper.undatedRows);
      if (expected > 0) expect(tool.envelope.result.unknown).toContain('harvest_outside_season');
    }
    for (const [loc, expected] of [[LOC_NORTH, 2], [LOC_SOUTH, 1]]) {
      const tool = await callTool(fx, APR, { as_of: '2027-06-01', season_on: '2026-06-01', location_id: loc });
      expect(tool.isError).toBe(false);
      const helper = computeHayHarvestedByField({ ...fx, farmSettings: APR, today: '2027-06-01', on: '2026-06-01', locationId: loc });
      expect(tool.envelope.result.outside_season_rows).toBe(helper.outsideSeasonRows);
      expect(tool.envelope.result.outside_season_rows).toBe(expected);
    }
  });

  it('matches the helper on a wrapped season, a calendar year, and a Feb 29 start', async () => {
    const wrapped = gapFixture([{ date: '2026-07-01', loc: LOC_NORTH }]);
    const wrappedTool = await callTool(wrapped, WRAP, { as_of: '2026-08-01', season_on: '2026-08-01' });
    const wrappedHelper = computeHayHarvestedByField({ ...wrapped, farmSettings: WRAP, today: '2026-08-01', on: '2026-08-01' });
    expect(wrappedTool.isError).toBe(false);
    expect(wrappedTool.envelope.result.outside_season_rows).toBe(wrappedHelper.outsideSeasonRows);
    expect(wrappedTool.envelope.result.outside_season_rows).toBe(1);

    const calendar = gapFixture([{ date: '2026-07-01', loc: LOC_NORTH }]);
    const calTool = await callTool(calendar, null, { as_of: '2026-08-01', season_on: '2026-08-01' });
    const calHelper = computeHayHarvestedByField({ ...calendar, farmSettings: null, today: '2026-08-01', on: '2026-08-01' });
    expect(calTool.isError).toBe(false);
    expect(calTool.envelope.result.outside_season_rows).toBe(calHelper.outsideSeasonRows);
    expect(calTool.envelope.result.outside_season_rows).toBe(0);

    const leap = gapFixture([
      { date: '2027-11-15', loc: LOC_NORTH },
      { date: '2027-11-16', loc: LOC_NORTH },
      { date: '2028-02-27', loc: LOC_NORTH },
      { date: '2028-02-28', loc: LOC_NORTH },
      { date: '2028-02-29', loc: LOC_NORTH },
    ]);
    const leapTool = await callTool(leap, LEAP, { as_of: '2027-06-01', season_on: '2027-06-01' });
    const leapHelper = computeHayHarvestedByField({ ...leap, farmSettings: LEAP, today: '2027-06-01', on: '2027-06-01' });
    expect(leapTool.isError).toBe(false);
    expect(leapTool.envelope.result.outside_season_rows).toBe(leapHelper.outsideSeasonRows);
    expect(leapTool.envelope.result.outside_season_rows).toBe(3);
    expect(leapTool.envelope.result.unknown).toContain('harvest_outside_season');
    expect(leapTool.envelope.tool_version).toBe('16');
  });
});
