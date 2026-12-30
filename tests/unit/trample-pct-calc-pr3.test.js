/**
 * Trample percentage PR 3 — calc, reports, and connector reads (schema 81 released by PR 4).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import '../../src/calcs/register-all.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { trampleCredit, resolveForageNpkPercents } from '../../src/calcs/primitives/trample-credit.js';
import { computeLocationMetrics, aggregatePeriodTotals, residualNpkNote } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { computeImportedFertility } from '../../src/calcs/imported-fertility.js';
import { importedBreakdownLines, importedConnectorLines, importedPerAreaDisplays } from '../../src/features/map/imported-format.js';
import { computeBaleNpk } from '../../src/calcs/bale-npk.js';
import { computeMapDataReport } from '../../src/calcs/map-data-report.js';
import { mapDataCsvModel } from '../../src/features/reports/map-data-report.js';
import { TABLE_COLUMNS } from '../../src/features/connector/table-catalog.js';
import { readableColumns } from '../../src/features/connector/server/catalog.js';
import { NAMED_READ_HANDLERS } from '../../src/features/connector/server/named-reads.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-000000000001';
const FARM = '00000000-0000-4000-8000-000000000002';
const FT_FESCUE = '00000000-0000-4000-8000-000000000011';
const FT_CLOVER = '00000000-0000-4000-8000-000000000012';
const FT_NATIVE = '00000000-0000-4000-8000-000000000013';
const FT_CUSTOM = '00000000-0000-4000-8000-000000000014';
const FT_NODENS = '00000000-0000-4000-8000-000000000015';
const LOC1 = '00000000-0000-4000-8000-000000000021';
const LOC_CONF = '00000000-0000-4000-8000-000000000022';
const EVT1 = '00000000-0000-4000-8000-000000000031';
const EVT2 = '00000000-0000-4000-8000-000000000032';
const PW1 = '00000000-0000-4000-8000-000000000041';
const PW2 = '00000000-0000-4000-8000-000000000042';
const GRP1 = '00000000-0000-4000-8000-000000000051';
const GW1 = '00000000-0000-4000-8000-000000000061';

const FORAGE_TYPES = [
  { id: FT_FESCUE, name: 'Tall Fescue', dmKgPerCmPerHa: 150, nPerTonneDm: null, pPerTonneDm: null, kPerTonneDm: null },
  { id: FT_CLOVER, name: 'White Clover', dmKgPerCmPerHa: 120, nPerTonneDm: null, pPerTonneDm: null, kPerTonneDm: null },
  { id: FT_NATIVE, name: 'Native Pasture', dmKgPerCmPerHa: 100, nPerTonneDm: null, pPerTonneDm: null, kPerTonneDm: null },
  { id: FT_CUSTOM, name: 'Tall Fescue', dmKgPerCmPerHa: 150, nPerTonneDm: 25, pPerTonneDm: null, kPerTonneDm: 20 },
  { id: FT_NODENS, name: 'No Density', dmKgPerCmPerHa: null, nPerTonneDm: 20, pPerTonneDm: 3, kPerTonneDm: 18 },
];

function makeBaseCtx({ tramplePct = 33, forageTypeId = FT_FESCUE, areaPct = 100, coverPct = null, preHeightCm = 20, areaHectares = 4 } = {}) {
  const location = {
    id: LOC1, operationId: OP, farmId: FARM, name: 'North Pasture',
    type: 'land', landUse: 'pasture', areaHectares, forageTypeId, archived: false,
  };
  const event = { id: EVT1, operationId: OP, farmId: FARM, name: 'Spring Graze', dateIn: '2026-05-01', dateOut: '2026-05-05' };
  const pw = {
    id: PW1, operationId: OP, eventId: EVT1, locationId: LOC1,
    dateOpened: '2026-05-01', dateClosed: '2026-05-05', areaPct, noPasture: false,
  };
  const observations = [];
  if (preHeightCm != null) {
    observations.push({
      id: '00000000-0000-4000-8000-000000000071', operationId: OP, locationId: LOC1,
      type: 'open', source: 'event', sourceId: PW1, observedAt: '2026-05-01T08:00:00Z',
      forageHeightCm: preHeightCm, forageCoverPct: coverPct,
    });
  }
  if (tramplePct !== undefined) {
    observations.push({
      id: '00000000-0000-4000-8000-000000000072', operationId: OP, locationId: LOC1,
      type: 'close', source: 'event', sourceId: PW1, observedAt: '2026-05-05T16:00:00Z',
      residualHeightCm: 8, tramplePct,
    });
  }
  const group = { id: GRP1, operationId: OP, farmId: FARM, name: 'Main Herd' };
  const gw = {
    id: GW1, operationId: OP, eventId: EVT1, groupId: GRP1,
    dateJoined: '2026-05-01', dateLeft: '2026-05-05', headCount: 20, avgWeightKg: 500,
  };
  return {
    location,
    ctx: {
      windowStart: '2026-05-01',
      windowEnd: '2026-05-31',
      today: '2026-05-31',
      locations: [location],
      events: [event],
      paddockWindows: [pw],
      groupWindows: [gw],
      groups: [group],
      memberships: [],
      animals: [],
      animalClasses: [],
      animalWeightRecords: [],
      calvingRecords: [],
      animalLactationPeriods: [],
      observations,
      feedEntries: [],
      feedChecks: [],
      feedCheckItems: [],
      batches: [],
      feedTypes: [],
      forageTypes: FORAGE_TYPES,
      batchNutritionalProfiles: [],
      harvestEvents: [],
      harvestEventFields: [],
      amendments: [],
      amendmentLocations: [],
      manureBatches: [],
      batchAdjustments: [],
    },
  };
}

describe('npk.trampleCredit primitive', () => {
  it('resolves forage-type NPK per nutrient (kg/t -> %) with HAY_NPK_DEFAULTS fallback by name and mixed fallback', () => {
    // Tall Fescue -> grass default (2.10, 0.38, 1.98)
    const grass = resolveForageNpkPercents(FORAGE_TYPES[0]);
    expect(grass).toMatchObject({ n: 2.10, p: 0.38, k: 1.98, source: 'default', defaultKind: 'grass' });

    // White Clover -> legume default (3.12, 0.31, 2.18)
    const legume = resolveForageNpkPercents(FORAGE_TYPES[1]);
    expect(legume).toMatchObject({ n: 3.12, p: 0.31, k: 2.18, source: 'default', defaultKind: 'legume' });

    // Native Pasture -> no name match -> mixed fallback (1.84, 0.29, 1.74)
    const mixed = resolveForageNpkPercents(FORAGE_TYPES[2]);
    expect(mixed).toMatchObject({ n: 1.84, p: 0.29, k: 1.74, source: 'default', defaultKind: 'mixed' });

    // Per-nutrient override: N=25 kg/t -> 2.5%, P null -> grass 0.38%, K=20 kg/t -> 2.0%
    const partial = resolveForageNpkPercents(FORAGE_TYPES[3]);
    expect(partial).toMatchObject({ n: 2.5, p: 0.38, k: 2.0, source: 'mixed', defaultKind: 'grass' });

    // Full forage-type override
    const full = resolveForageNpkPercents({ name: 'Custom', nPerTonneDm: 30, pPerTonneDm: 4, kPerTonneDm: 25 });
    expect(full).toMatchObject({ n: 3.0, p: 0.4, k: 2.5, source: 'forage_type', defaultKind: null });
  });

  it('computes standing DM with cover default 80%, strip area share, and trample NPK', () => {
    // 20 cm * (4 ha * 50%) * (80/100) * 150 kg/cm/ha = 4800 kg DM standing
    // 33% trampled = 1584 kg DM; Tall Fescue -> grass (2.10%, 0.38%, 1.98%)
    const { location, ctx } = makeBaseCtx({ tramplePct: 33, areaPct: 50, coverPct: null });
    const res = trampleCredit(LOC1, { location, ...ctx });
    expect(res.counted).toBe(1);
    expect(res.skipped).toBe(0);
    expect(res.trampledDmKg).toBeCloseTo(1584, 6);
    expect(res.nKg).toBeCloseTo(1584 * 0.021, 6);
    expect(res.pKg).toBeCloseTo(1584 * 0.0038, 6);
    expect(res.kKg).toBeCloseTo(1584 * 0.0198, 6);
    expect(res.source).toBe('default');
    expect(res.defaultKinds).toEqual(['grass']);
  });

  it('does not borrow another window pre-graze observation on the same paddock', () => {
    const { location, ctx } = makeBaseCtx({ tramplePct: 33, preHeightCm: null });
    ctx.observations.push({
      id: '00000000-0000-4000-8000-000000000079', operationId: OP, locationId: LOC1,
      type: 'open', source: 'event', sourceId: PW2, observedAt: '2026-04-15T08:00:00Z',
      forageHeightCm: 25, forageCoverPct: 90,
    });
    const res = trampleCredit(LOC1, { location, ...ctx });
    expect(res.counted).toBe(0);
    expect(res.skipped).toBe(1);
    expect(res.skippedNoPreGraze).toBe(1);
    expect(res.nKg).toBe(0);
  });

  it('reports each skip reason and adds 0 without blanking totals', () => {
    const noDens = makeBaseCtx({ tramplePct: 33, forageTypeId: FT_NODENS });
    const rDens = trampleCredit(LOC1, { location: noDens.location, ...noDens.ctx });
    expect(rDens.skippedNoForageDensity).toBe(1);
    expect(rDens.nKg).toBe(0);

    const noArea = makeBaseCtx({ tramplePct: 33, areaHectares: 0 });
    const rArea = trampleCredit(LOC1, { location: noArea.location, ...noArea.ctx });
    expect(rArea.skippedNoArea).toBe(1);
    expect(rArea.nKg).toBe(0);
  });

  it('treats blank (null) and 0 as 0 credit and not skipped, and ignores confinement / no_pasture', () => {
    for (const val of [null, 0]) {
      const { location, ctx } = makeBaseCtx({ tramplePct: val });
      const res = trampleCredit(LOC1, { location, ...ctx });
      expect(res.nKg).toBe(0);
      expect(res.counted).toBe(0);
      expect(res.skipped).toBe(0);
    }
    const { location, ctx } = makeBaseCtx({ tramplePct: 33 });
    ctx.paddockWindows[0].noPasture = true;
    expect(trampleCredit(LOC1, { location, ...ctx }).nKg).toBe(0);
    ctx.paddockWindows[0].noPasture = false;
    expect(trampleCredit(LOC1, { location: { ...location, type: 'confinement' }, ...ctx }).nKg).toBe(0);
  });

  it('registers NPK-T in the calc registry with connector tools', () => {
    const calc = getCalcByName('NPK-T');
    expect(calc).toBeTruthy();
    expect(calc.primitives).toContain('npk.trampleCredit');
    expect(calc.connector?.tools).toEqual(expect.arrayContaining(['paddock_imported_fertility', 'paddock_nutrient_deposition']));
  });
});

describe('Locations, MAP-4, MAP-3, and Map Data Report integration', () => {
  it('adds trample NPK to Locations metrics without changing pasture DMI eaten, and surfaces notes', () => {
    const without = makeBaseCtx({ tramplePct: null });
    const with33 = makeBaseCtx({ tramplePct: 33 });
    const m0 = computeLocationMetrics(without.location, without.ctx);
    const m1 = computeLocationMetrics(with33.location, with33.ctx);
    const tr = trampleCredit(LOC1, { location: with33.location, ...with33.ctx });

    expect(m1.dmiKg).toBe(m0.dmiKg);
    expect(m1.pastureAuds).toBe(m0.pastureAuds);
    expect(m1.nKg - m0.nKg).toBeCloseTo(tr.nKg, 6);
    expect(m1.pKg - m0.pKg).toBeCloseTo(tr.pKg, 6);
    expect(m1.kKg - m0.kKg).toBeCloseTo(tr.kKg, 6);
    expect(residualNpkNote(m0)).toBeNull();
    expect(residualNpkNote(m1)).toMatch(/Trampled forage uses default NPK/i);

    const totals = aggregatePeriodTotals([m1]);
    expect(residualNpkNote(totals)).toMatch(/Trampled forage uses default NPK/i);
  });

  it('adds Trampled Forage line and Net credit to MAP-4, and hides the line when 0 (held behavior)', () => {
    const without = makeBaseCtx({ tramplePct: null });
    const with33 = makeBaseCtx({ tramplePct: 33 });
    const r0 = computeImportedFertility(without.location, without.ctx);
    const r1 = computeImportedFertility(with33.location, with33.ctx);
    const tr = trampleCredit(LOC1, { location: with33.location, ...with33.ctx });

    expect(r0.trampleNKg).toBe(0);
    expect(importedBreakdownLines(r0, 'imperial').map((l) => l.text).join('\n')).not.toMatch(/Trampled Forage/);

    expect(r1.trampleNKg).toBeCloseTo(tr.nKg, 6);
    expect(r1.netNKg - r0.netNKg).toBeCloseTo(tr.nKg, 6);
    expect(r1.netPKg - r0.netPKg).toBeCloseTo(tr.pKg, 6);
    expect(r1.netKKg - r0.netKKg).toBeCloseTo(tr.kKg, 6);
    const lines = importedBreakdownLines(r1, 'imperial').map((l) => l.text);
    expect(lines.some((t) => t.startsWith('Trampled Forage (Est.)- N '))).toBe(true);
    expect(importedConnectorLines(r1, 'imperial').trample).toMatch(/^Trampled Forage \(Est\.\)- N /);
    expect(importedPerAreaDisplays(r1, 'imperial').trample).toBeTruthy();
  });

  it('adds trample to MAP-3 bale-grazing NPK for flagged events only', () => {
    const { location, ctx } = makeBaseCtx({ tramplePct: 33 });
    ctx.paddockWindows[0].noPasture = false;
    // Flag a second window on EVT1 as bale-grazed (no_pasture) so EVT1 is a flagged event on LOC1
    ctx.paddockWindows.push({
      id: PW2, operationId: OP, eventId: EVT1, locationId: LOC1,
      dateOpened: '2026-05-01', dateClosed: '2026-05-02', areaPct: 100, noPasture: true,
    });
    const bWith = computeBaleNpk(location, ctx);
    const noTrample = makeBaseCtx({ tramplePct: null });
    noTrample.ctx.paddockWindows.push(ctx.paddockWindows[1]);
    const bWithout = computeBaleNpk(noTrample.location, noTrample.ctx);
    const tr = trampleCredit(LOC1, { location, ...ctx });
    expect(bWith.nKg - bWithout.nKg).toBeCloseTo(tr.nKg, 6);
  });

  it('includes trample fields in MAP-7 rows and shows the Trampled columns in CSV once schema 81 is released', () => {
    const { location, ctx } = makeBaseCtx({ tramplePct: 33 });
    const report = computeMapDataReport({ layer: 'imported', locations: [location], ctx, windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today });
    expect(report.rows[0].trampleNKg).toBeGreaterThan(0);
    const csv = mapDataCsvModel(report, 'imperial');
    expect(csv.columns.map((c) => c.header).join('|')).toMatch(/Trampled/i);
  });
});

describe('Connector catalog and named reads', () => {
  it('lists trample_pct in TABLE_COLUMNS, hidden at stamp 80 and readable at stamp 81', () => {
    expect(TABLE_COLUMNS.paddock_observations.some(([c]) => c === 'trample_pct')).toBe(true);
    expect(readableColumns('paddock_observations', 80).some((c) => c.column === 'trample_pct')).toBe(false);
    expect(readableColumns('paddock_observations', 81).some((c) => c.column === 'trample_pct')).toBe(true);
  });

  it('returns trample fields from paddock_imported_fertility and paddock_nutrient_deposition (with and without trample data)', async () => {
    const { location, ctx } = makeBaseCtx({ tramplePct: 33 });
    const tables = {
      operations: [{ id: OP, name: 'Test Farm', timezone: 'America/New_York', unit_system: 'imperial', schema_version: 81 }],
      farms: [{ id: FARM, operation_id: OP, name: 'Farm' }],
      farm_settings: [],
      locations: [{ id: LOC1, operation_id: OP, farm_id: FARM, name: 'North Pasture', type: 'land', land_use: 'pasture', area_hectares: 4, forage_type_id: FT_FESCUE, archived: false }],
      forage_types: FORAGE_TYPES.map((f) => ({ id: f.id, operation_id: OP, name: f.name, dm_kg_per_cm_per_ha: f.dmKgPerCmPerHa, n_per_tonne_dm: f.nPerTonneDm, p_per_tonne_dm: f.pPerTonneDm, k_per_tonne_dm: f.kPerTonneDm })),
      events: [{ id: EVT1, operation_id: OP, farm_id: FARM, name: 'Spring Graze', date_in: '2026-05-01', date_out: '2026-05-05' }],
      event_paddock_windows: [{ id: PW1, operation_id: OP, event_id: EVT1, location_id: LOC1, date_opened: '2026-05-01', date_closed: '2026-05-05', area_pct: 100, no_pasture: false }],
      groups: [{ id: GRP1, operation_id: OP, farm_id: FARM, name: 'Main Herd' }],
      event_group_windows: [{ id: GW1, operation_id: OP, event_id: EVT1, group_id: GRP1, date_joined: '2026-05-01', date_left: '2026-05-05', head_count: 20, avg_weight_kg: 500 }],
      paddock_observations: ctx.observations.map((o) => ({
        id: o.id, operation_id: OP, location_id: o.locationId, type: o.type, source: o.source, source_id: o.sourceId,
        observed_at: o.observedAt, forage_height_cm: o.forageHeightCm ?? null, forage_cover_pct: o.forageCoverPct ?? null,
        residual_height_cm: o.residualHeightCm ?? null, trample_pct: o.tramplePct ?? null,
      })),
    };
    const db = {
      async select(table) { return tables[table] || []; },
      async rpc() { return null; },
    };
    const begin = { call_id: 'c1', schema_version: 81, farm: { operation_id: OP, farms: [{ id: FARM }] } };
    const now = () => new Date('2026-05-31T15:00:00Z');

    const impOut = await NAMED_READ_HANDLERS.paddock_imported_fertility({ start: '2026-05-01', end: '2026-05-31' }, { db, begin, now });
    const p = impOut.result.paddocks[0];
    expect(p.trample_n_kg).toBeGreaterThan(0);
    expect(p.trample_skipped).toBe(0);
    expect(p.trample_source).toBe('default');
    expect(p.trample_hay_kinds).toEqual(['grass']);
    expect(p.display.trample_line).toMatch(/^Trampled Forage \(Est\.\)- N /);

    const depOut = await NAMED_READ_HANDLERS.paddock_nutrient_deposition({ window_start: '2026-05-01', window_end: '2026-05-31' }, { db, begin, now });
    const dp = depOut.result.paddocks[0];
    expect(dp.npk.trampled_forage.n_kg).toBeGreaterThan(0);
    expect(dp.npk.trampled_forage.default_kinds).toEqual(['grass']);
    expect(dp.npk.display.note).toMatch(/Trampled forage uses default NPK/i);

    // Held schema 80 (no trample_pct column on rows): both reads succeed with 0 trample
    const begin80 = { ...begin, schema_version: 80 };
    const tables80 = { ...tables, paddock_observations: tables.paddock_observations.map(({ trample_pct: _drop, ...rest }) => rest) };
    const db80 = { async select(table) { return tables80[table] || []; }, async rpc() { return null; } };
    const imp80 = await NAMED_READ_HANDLERS.paddock_imported_fertility({ start: '2026-05-01', end: '2026-05-31' }, { db: db80, begin: begin80, now });
    expect(imp80.result.paddocks[0].trample_n_kg).toBe(0);
    const dep80 = await NAMED_READ_HANDLERS.paddock_nutrient_deposition({ window_start: '2026-05-01', window_end: '2026-05-31' }, { db: db80, begin: begin80, now });
    expect(dep80.result.paddocks[0].npk.trampled_forage.n_kg).toBe(0);
  });
});
