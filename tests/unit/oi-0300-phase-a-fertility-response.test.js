/**
 * @file OI-0300 phase A (6b) acceptance tests: T1–T5, T7, T8, T10–T12, A1–A11,
 * plus Pacific/Auckland farm-zone midnight test and two-farm isolation.
 * All numbers are example data, not real farm data.
 * Uses real entity field names (verified against src/entities/*).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import '../../src/calcs/register-all.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { computeBaleNpk } from '../../src/calcs/bale-npk.js';
import {
  computeFertilityResponse,
  subtractMonthsClamped,
  resolveResponseSeason,
  medianOf,
  pearsonCorrelation,
  FERTILITY_RESPONSE_THRESHOLDS,
} from '../../src/calcs/fertility-response.js';
import { computeResponseTabData, renderResponseTab } from '../../src/features/reports/fertility-response-report.js';
import { runToolCall } from '../../src/features/connector/server/tools.js';
import { NAMED_READ_NAMES, CALC_IDS } from '../../src/features/connector/server/named-reads.js';
import { TOOL_VERSION } from '../../src/features/connector/server/config.js';
import { getAllCalcs } from '../../src/utils/calc-registry.js';
import { withZone, farmToday } from '../../src/calcs/primitives/time.js';
import { inMetricsPass } from '../../src/calcs/metrics-memo.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { init as initStore, add as addToStore } from '../../src/data/store.js';

const OP_A = '00000000-0000-4000-8000-000000300001';
const OP_B = '00000000-0000-4000-8000-000000300002';
const LOC_A = '00000000-0000-4000-8000-000000300101';
const LOC_B = '00000000-0000-4000-8000-000000300102';
const LOC_C = '00000000-0000-4000-8000-000000300103';
const LOC_D = '00000000-0000-4000-8000-000000300104';
const LOC_E = '00000000-0000-4000-8000-000000300105';
const LOC_CROP = '00000000-0000-4000-8000-000000300106';
const LOC_NO_AREA = '00000000-0000-4000-8000-000000300107';
const LOC_EMPTY = '00000000-0000-4000-8000-000000300108';
const LOC_FARM_B = '00000000-0000-4000-8000-000000300199';

const CLS_COW = '00000000-0000-4000-8000-000000300201';
const GRP_1 = '00000000-0000-4000-8000-000000300301';
const ANI_LOT = '00000000-0000-4000-8000-000000300401';
const FT_GRASS = '00000000-0000-4000-8000-000000300501';
const FEED_GRASS = '00000000-0000-4000-8000-000000300601';
const BATCH_UNTESTED = '00000000-0000-4000-8000-000000300701';
const BATCH_TESTED = '00000000-0000-4000-8000-000000300702';

function makeAnimalClass() {
  return {
    id: CLS_COW,
    name: 'Beef Cow',
    species: 'beef_cattle',
    role: 'cow',
    defaultWeightKg: 545,
    dmiPct: 2.2,
    excretionNRate: 0.00033,
    excretionPRate: 0.000055,
    excretionKRate: 0.000275,
  };
}

function makeBulkHerd(headCount = 50, weightPerHeadKg = 545) {
  return {
    animalClasses: [makeAnimalClass()],
    animals: [{
      id: ANI_LOT,
      tagNum: 'LOT-1',
      name: 'Main Herd',
      classId: CLS_COW,
      sex: 'female',
      isBulk: true,
      bulkHeadCount: headCount,
      active: true,
    }],
    animalWeightRecords: [{
      id: '00000000-0000-4000-8000-000000300450',
      animalId: ANI_LOT,
      weightKg: headCount * weightPerHeadKg, // bulk lot total weight
      recordedAt: '2026-01-01',
    }],
    memberships: [{
      id: '00000000-0000-4000-8000-000000300460',
      groupId: GRP_1,
      animalId: ANI_LOT,
      dateJoined: '2026-01-01',
      dateLeft: null,
    }],
  };
}

function makeGrazingEvent(id, locationId, dateIn, dateOut, { noPasture = false, pwId = null } = {}) {
  const realPwId = pwId || `${id.slice(0, 32)}0001`;
  return {
    event: { id, dateIn, dateOut, timeIn: null, timeOut: null },
    paddockWindow: {
      id: realPwId,
      eventId: id,
      locationId,
      dateOpened: dateIn,
      dateClosed: dateOut,
      areaPct: 100,
      noPasture,
    },
    groupWindow: {
      id: `${id.slice(0, 32)}0002`,
      eventId: id,
      groupId: GRP_1,
      dateJoined: dateIn,
      dateLeft: dateOut,
      headCount: 50,
      avgWeightKg: 545,
    },
  };
}

function makeBaseCtx(overrides = {}) {
  const herd = makeBulkHerd(50, 545);
  return {
    locations: [
      { id: LOC_A, name: 'Paddock A', type: 'land', landUse: 'pasture', areaHectares: 4.0, forageTypeId: FT_GRASS, archived: false },
      { id: LOC_B, name: 'Paddock B', type: 'land', landUse: 'pasture', areaHectares: 4.0, forageTypeId: FT_GRASS, archived: false },
    ],
    events: [],
    paddockWindows: [],
    groupWindows: [],
    ...herd,
    calvingRecords: [],
    animalLactationPeriods: [],
    feedEntries: [],
    feedChecks: [],
    feedCheckItems: [],
    batches: [
      {
        id: BATCH_UNTESTED,
        name: 'Grass Hay Untested',
        feedTypeId: FEED_GRASS,
        weightPerUnitKg: 272.1557,
        dmPct: 90,
      },
      {
        id: BATCH_TESTED,
        name: 'Grass Hay Tested',
        feedTypeId: FEED_GRASS,
        weightPerUnitKg: 272.1557,
        dmPct: 90,
      },
    ],
    feedTypes: [
      {
        id: FEED_GRASS,
        name: 'Round bale- Grass',
        category: 'hay',
        defaultWeightKg: 272.1557,
        defaultDmPct: 90,
      },
    ],
    forageTypes: [
      {
        id: FT_GRASS,
        name: 'Cool-season grass',
        dmKgPerCmPerHa: 110,
        minResidualHeightCm: 5,
      },
    ],
    batchNutritionalProfiles: [
      {
        id: '00000000-0000-4000-8000-000000300750',
        batchId: BATCH_TESTED,
        nPct: 1.5,
        pPct: 0.3,
        kPct: 1.6,
      },
    ],
    observations: [],
    farmSettings: {
      id: '00000000-0000-4000-8000-000000300801',
      seasonStartMonth: 1,
      seasonStartDay: 1,
      seasonEndMonth: 12,
      seasonEndDay: 31,
      unitSystem: 'metric',
    },
    ...overrides,
  };
}

function addEventToCtx(ctx, evObj) {
  ctx.events.push(evObj.event);
  ctx.paddockWindows.push(evObj.paddockWindow);
  ctx.groupWindows.push(evObj.groupWindow);
}

/** Fake Supabase DB for connector runToolCall tests (with two-farm isolation). */
function makeConnectorDb(ctx, { tz = 'America/New_York', unitSystem = 'metric', farmId = OP_A } = {}) {
  const tableMap = {
    operations: [{ id: farmId, name: 'Example Farm', timezone: tz, unit_system: unitSystem }],
    locations: ctx.locations.map((l) => ({
      id: l.id, operation_id: farmId, name: l.name, type: l.type, land_use: l.landUse,
      area_hectares: l.areaHectares, forage_type_id: l.forageTypeId ?? null, archived: Boolean(l.archived),
    })),
    events: ctx.events.map((e) => ({
      id: e.id, operation_id: farmId, date_in: e.dateIn, date_out: e.dateOut,
      time_in: e.timeIn ?? null, time_out: e.timeOut ?? null,
    })),
    event_paddock_windows: ctx.paddockWindows.map((pw) => ({
      id: pw.id, operation_id: farmId, event_id: pw.eventId, location_id: pw.locationId,
      date_opened: pw.dateOpened, date_closed: pw.dateClosed, area_pct: pw.areaPct ?? 100,
      no_pasture: Boolean(pw.noPasture),
    })),
    event_group_windows: ctx.groupWindows.map((gw) => ({
      id: gw.id, operation_id: farmId, event_id: gw.eventId, group_id: gw.groupId,
      date_joined: gw.dateJoined, date_left: gw.dateLeft,
      head_count: gw.headCount ?? 50, avg_weight_kg: gw.avgWeightKg ?? 545,
    })),
    animal_group_memberships: ctx.memberships.map((m) => ({
      id: m.id, operation_id: farmId, group_id: m.groupId, animal_id: m.animalId,
      date_joined: m.dateJoined, date_left: m.dateLeft,
    })),
    animals: ctx.animals.map((a) => ({
      id: a.id, operation_id: farmId, tag_num: a.tagNum, name: a.name, class_id: a.classId,
      sex: a.sex ?? 'female', is_bulk: Boolean(a.isBulk), bulk_head_count: a.bulkHeadCount, active: a.active !== false,
    })),
    animal_classes: ctx.animalClasses.map((c) => ({
      id: c.id, operation_id: farmId, name: c.name, species: c.species, role: c.role ?? 'cow',
      default_weight_kg: c.defaultWeightKg, dmi_pct: c.dmiPct,
      excretion_n_rate: c.excretionNRate, excretion_p_rate: c.excretionPRate,
      excretion_k_rate: c.excretionKRate,
    })),
    animal_weight_records: ctx.animalWeightRecords.map((w) => ({
      id: w.id, operation_id: farmId, animal_id: w.animalId, weight_kg: w.weightKg, recorded_at: w.recordedAt,
    })),
    animal_calving_records: [],
    animal_lactation_periods: [],
    event_feed_entries: (ctx.feedEntries || []).map((f) => ({
      id: f.id, operation_id: farmId, event_id: f.eventId, location_id: f.locationId,
      batch_id: f.batchId, feed_type_id: f.feedTypeId ?? null, date: f.date,
      quantity: f.quantity, entry_type: f.entryType ?? 'delivery',
      unit_weight_kg: f.unitWeightKg ?? null, dm_pct: f.dmPct ?? null,
    })),
    event_feed_checks: (ctx.feedChecks || []).map((fc) => ({
      id: fc.id, operation_id: farmId, event_id: fc.eventId, date: fc.date,
      is_close_reading: Boolean(fc.isCloseReading),
    })),
    event_feed_check_items: (ctx.feedCheckItems || []).map((fi) => ({
      id: fi.id, operation_id: farmId, feed_check_id: fi.feedCheckId, location_id: fi.locationId,
      batch_id: fi.batchId, feed_type_id: fi.feedTypeId ?? null, remaining_quantity: fi.remainingQuantity,
      unit_weight_kg: fi.unitWeightKg ?? null, dm_pct: fi.dmPct ?? null,
    })),
    batches: (ctx.batches || []).map((b) => ({
      id: b.id, operation_id: farmId, name: b.name, feed_type_id: b.feedTypeId,
      weight_per_unit_kg: b.weightPerUnitKg, dm_pct: b.dmPct,
    })),
    feed_types: (ctx.feedTypes || []).map((ft) => ({
      id: ft.id, operation_id: farmId, name: ft.name, category: ft.category,
      default_weight_kg: ft.defaultWeightKg, default_dm_pct: ft.defaultDmPct,
    })),
    forage_types: (ctx.forageTypes || []).map((ft) => ({
      id: ft.id, operation_id: farmId, name: ft.name,
      dm_kg_per_cm_per_ha: ft.dmKgPerCmPerHa, min_residual_height_cm: ft.minResidualHeightCm,
    })),
    batch_nutritional_profiles: (ctx.batchNutritionalProfiles || []).map((p) => ({
      id: p.id, operation_id: farmId, batch_id: p.batchId, n_pct: p.nPct, p_pct: p.pPct, k_pct: p.kPct,
    })),
    farm_settings: ctx.farmSettings ? [{
      id: ctx.farmSettings.id, operation_id: farmId,
      season_start_month: ctx.farmSettings.seasonStartMonth,
      season_start_day: ctx.farmSettings.seasonStartDay,
      season_end_month: ctx.farmSettings.seasonEndMonth,
      season_end_day: ctx.farmSettings.seasonEndDay,
      unit_system: ctx.farmSettings.unitSystem ?? unitSystem,
    }] : [],
    paddock_observations: (ctx.observations || []).map((o) => ({
      id: o.id, operation_id: farmId, location_id: o.locationId, type: o.type,
      source: o.source, source_id: o.sourceId, observed_at: o.observedAt,
      forage_height_cm: o.forageHeightCm ?? null, residual_height_cm: o.residualHeightCm ?? null,
      forage_cover_pct: o.forageCoverPct ?? null, created_at: o.createdAt ?? o.observedAt,
    })),
  };

  return {
    actorUserId: '00000000-0000-4000-8000-000000000066',
    async rpc(name) {
      if (name === 'connector_begin_call') {
        return {
          call_id: '00000000-0000-4000-8000-000000000077',
          allowed: true,
          refusal: null,
          farm: { operation_id: farmId, operation_name: 'Example Farm', farms: [] },
          connection: {
            id: '00000000-0000-4000-8000-000000000090',
            kind: 'farm_assistant',
            label: 'A',
            client: 'grok_bot',
            access_level: 'look_only',
          },
          onboarding_session: null,
          schema_version: 74,
        };
      }
      return null;
    },
    async select(table, params) {
      const list = tableMap[table] ?? [];
      const offset = Number(params?.get?.('offset') || 0);
      const limit = Number(params?.get?.('limit') || 500);
      return list.slice(offset, offset + limit);
    },
  };
}

beforeEach(() => {
  setLocale('en', enLocale);
});

describe('OI-0300 phase A — T1 / A4 / A5: windows, anchor, lag clamping, season selection, farm-zone TZ', () => {
  it('A4: subtracts months with month-end clamping (non-leap & leap year)', () => {
    expect(subtractMonthsClamped('2027-05-10', 12)).toBe('2026-05-10');
    expect(subtractMonthsClamped('2027-08-31', 6)).toBe('2027-02-28');
    expect(subtractMonthsClamped('2024-08-31', 6)).toBe('2024-02-29');
  });

  it('A5: resolves default last_completed, current, explicit, year, and wrapped seasons', () => {
    const cal = { seasonStartMonth: 1, seasonStartDay: 1, seasonEndMonth: 12, seasonEndDay: 31 };
    const def = resolveResponseSeason({}, cal, '2026-12-24');
    expect(def).toEqual({ start: '2025-01-01', end: '2025-12-31', in_progress: false, source: 'last_completed' });

    const cur = resolveResponseSeason({ season: 'current' }, cal, '2026-12-24');
    expect(cur).toEqual({ start: '2026-01-01', end: '2026-12-31', in_progress: true, source: 'current' });

    const wrapped = { seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 4, seasonEndDay: 30 };
    const byYear = resolveResponseSeason({ year: 2026 }, wrapped, '2026-12-24');
    expect(byYear).toEqual({ start: '2026-10-01', end: '2027-04-30', in_progress: true, source: 'year' });

    const wrappedDefault = resolveResponseSeason({}, wrapped, '2026-12-24');
    expect(wrappedDefault).toEqual({ start: '2025-10-01', end: '2026-04-30', in_progress: false, source: 'last_completed' });
  });

  it('B1: default last completed season on the end day, in the gap, and on the next start (wrapped, narrowed, calendar)', () => {
    const done = (start, end) => ({ start, end, in_progress: false, source: 'last_completed' });
    const wrapped = { seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 4, seasonEndDay: 30 };
    for (const day of ['2026-04-30', '2026-05-01', '2026-07-01', '2026-09-30', '2026-10-01', '2026-11-15']) {
      expect(resolveResponseSeason({}, wrapped, day), `wrapped ${day}`).toEqual(done('2025-10-01', '2026-04-30'));
    }
    const narrowed = { seasonStartMonth: 4, seasonStartDay: 15, seasonEndMonth: 11, seasonEndDay: 15 };
    for (const day of ['2026-11-15', '2026-11-16', '2026-12-24', '2027-01-01', '2027-04-15']) {
      expect(resolveResponseSeason({}, narrowed, day), `narrowed ${day}`).toEqual(done('2026-04-15', '2026-11-15'));
    }
    const cal = { seasonStartMonth: 1, seasonStartDay: 1, seasonEndMonth: 12, seasonEndDay: 31 };
    expect(resolveResponseSeason({}, cal, '2026-12-24')).toEqual(done('2025-01-01', '2025-12-31'));
    expect(resolveResponseSeason({}, cal, '2026-12-31')).toEqual(done('2026-01-01', '2026-12-31'));
    expect(resolveResponseSeason({}, cal, '2027-01-01')).toEqual(done('2026-01-01', '2026-12-31'));
  });

  it('B1: connector paddock_fertility_response default season for a wrapped farm season in the gap (as_of 2026-07-01)', async () => {
    const ctx = makeBaseCtx();
    ctx.farmSettings = { ...ctx.farmSettings, seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 4, seasonEndDay: 30 };
    const db = makeConnectorDb(ctx, { tz: 'America/New_York' });
    const out = await runToolCall({
      name: 'paddock_fertility_response',
      args: { intent: 'default season in gap', as_of: '2026-07-01' },
      db,
    });
    expect(out.envelope.error).toBeUndefined();
    expect(out.isError).toBe(false);
    expect(out.envelope.result.season).toEqual({
      start: '2025-10-01',
      end: '2026-04-30',
      in_progress: false,
      source: 'last_completed',
    });
  });

  it('T1: first_graze vs season_start anchor includes Feb bale grazing in lag window', () => {
    const ctx = makeBaseCtx();
    // Feb 2027 bale grazing (flagged-only)
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000310001', LOC_A, '2027-02-10', '2027-02-15', { noPasture: true }));
    // First spring pasture graze May 10..20
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000310002', LOC_A, '2027-05-10', '2027-05-20'));

    const resFirst = computeFertilityResponse(ctx, {
      season_start: '2027-05-01',
      season_end: '2027-10-31',
      anchor: 'first_graze',
      lag_months: 12,
      today: '2027-11-15',
      tz: 'UTC',
    });
    const rowA = resFirst.rows.find((r) => r.location_id === LOC_A);
    expect(rowA.anchor_date).toBe('2027-05-10');
    expect(rowA.lag_window).toEqual({ start: '2026-05-10', end: '2027-05-09' });
    expect(rowA.npk_prior_bale.bale_days).toBe(5);

    const resStart = computeFertilityResponse(ctx, {
      season_start: '2027-05-01',
      season_end: '2027-10-31',
      anchor: 'season_start',
      lag_months: 12,
      today: '2027-11-15',
      tz: 'UTC',
    });
    const rowAStart = resStart.rows.find((r) => r.location_id === LOC_A);
    expect(rowAStart.anchor_date).toBe('2027-05-01');
    expect(rowAStart.lag_window).toEqual({ start: '2026-05-01', end: '2027-04-30' });
    expect(rowAStart.npk_prior_bale.bale_days).toBe(5);
  });

  it('TZ parity: Pacific/Auckland farm zone near UTC midnight uses Auckland farm day for default season', async () => {
    // 2026-12-31T12:30:00Z is already 2027-01-01 01:30 NZDT in Pacific/Auckland!
    const nowUtcMidnight = new Date('2026-12-31T12:30:00.000Z');
    const aucklandToday = farmToday('Pacific/Auckland', nowUtcMidnight);
    expect(aucklandToday).toBe('2027-01-01');

    const ctx = makeBaseCtx();
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000310010', LOC_A, '2026-05-10', '2026-05-20'));

    const db = makeConnectorDb(ctx, { tz: 'Pacific/Auckland' });
    const out = await runToolCall({
      name: 'paddock_fertility_response',
      args: { intent: 'check auckland midnight' },
      db,
      now: () => nowUtcMidnight,
    });
    expect(out.envelope.error).toBeUndefined();
    expect(out.isError).toBe(false);
    expect(out.envelope.result.as_of).toBe('2027-01-01');
    expect(out.envelope.result.season).toEqual({
      start: '2026-01-01',
      end: '2026-12-31',
      in_progress: false,
      source: 'last_completed',
    });
    const rowA = out.envelope.result.rows.find((r) => r.location_id === LOC_A);
    expect(rowA.anchor_date).toBe('2026-05-10');
  });
});

describe('OI-0300 phase A — T2 / T3 / A1 / A2 / A3 / T7: pastureAuds additive, parity, stored_feed_share_pct', () => {
  it('A1 / T3 / A2 / T2: pastureAuds excludes flagged-only bale days, does NOT multiply by (1 - s), and leaves existing fields unchanged', () => {
    const ctx = makeBaseCtx();
    // 10 full pasture days on LOC_A (50 head * 545 kg = 60.075 AU, 2.2% DMI = 599.5 kg/day -> 5,995 kg)
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000320001', LOC_A, '2027-05-01', '2027-05-11'));
    // 5 flagged-only bale days on LOC_A (must add 0 to pastureAuds!)
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000320002', LOC_A, '2027-02-01', '2027-02-06', { noPasture: true }));

    // Mixed day on LOC_B: 10 grazing days with 2,000 kg DM hay eaten on those grazing days
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000320003', LOC_B, '2027-05-15', '2027-05-25'));
    // Deliver 10 bales (~2449.4 kg DM), leave 2 bales (~489.88 kg DM) -> ~1959.5 kg DM hay eaten
    ctx.feedEntries.push({
      id: '00000000-0000-4000-8000-000000320010',
      eventId: '00000000-0000-4000-8000-000000320003',
      locationId: LOC_B,
      batchId: BATCH_UNTESTED,
      date: '2027-05-15',
      quantity: 10,
      entryType: 'delivery',
    });
    ctx.feedChecks.push({
      id: '00000000-0000-4000-8000-000000320011',
      eventId: '00000000-0000-4000-8000-000000320003',
      date: '2027-05-25',
      isCloseReading: true,
    });
    ctx.feedCheckItems.push({
      id: '00000000-0000-4000-8000-000000320012',
      feedCheckId: '00000000-0000-4000-8000-000000320011',
      locationId: LOC_B,
      batchId: BATCH_UNTESTED,
      remainingQuantity: 2,
    });

    const locA = ctx.locations[0];
    const locB = ctx.locations[1];
    const mA = withZone('UTC', () => inMetricsPass(() => computeLocationMetrics(locA, {
      ...ctx, windowStart: '2027-01-01', windowEnd: '2027-12-31', today: '2027-12-31',
    })));
    const mB = withZone('UTC', () => inMetricsPass(() => computeLocationMetrics(locB, {
      ...ctx, windowStart: '2027-01-01', windowEnd: '2027-12-31', today: '2027-12-31',
    })));

    // 50 * 545 / 453.6 * 10 = 600.749559... AU-days (bale days excluded!)
    const expectedPresenceAuds = (50 * 545 / 453.6) * 10;
    expect(mA.pastureAuds).toBeCloseTo(expectedPresenceAuds, 4);
    expect(mA.pastureAudsPerHa).toBeCloseTo(expectedPresenceAuds / 4.0, 4);
    // On pure pasture, forage auds == pastureAuds
    expect(mA.auds).toBeCloseTo(mA.pastureAuds, 4);

    // On mixed days (LOC_B), pastureAuds is NOT reduced by (1 - s), whereas forage auds IS reduced!
    expect(mB.pastureAuds).toBeCloseTo(expectedPresenceAuds, 4);
    expect(mB.auds).toBeLessThan(mB.pastureAuds);

    // T2 parity + A2 sanity check: full pasture dm_per_aud_kg ≈ 9.98 (545*0.022 / (545/453.6) = 9.9792),
    // and mixed-hay LOC_B drops below that!
    const res = computeFertilityResponse(ctx, {
      season_start: '2027-01-01', season_end: '2027-12-31', today: '2027-12-31', tz: 'UTC',
    });
    const rowA = res.rows.find((r) => r.location_id === LOC_A);
    const rowB = res.rows.find((r) => r.location_id === LOC_B);
    expect(rowA.pasture_dm_eaten_kg).toBe(mA.dmiKg);
    expect(rowA.pasture_dm_eaten_per_ha).toBe(mA.dmiPerHa);
    expect(rowA.pasture_auds).toBe(mA.pastureAuds);
    expect(rowA.dm_per_aud_kg).toBeCloseTo(rowA.pasture_dm_eaten_kg / rowA.pasture_auds, 6);
    expect(rowB.dm_per_aud_kg).toBeLessThan(rowA.dm_per_aud_kg);
  });

  it('A3: stored_feed_share_pct excludes flagged-only bale days from both hay and denominator', () => {
    const ctx = makeBaseCtx();
    // Winter flagged-only bale grazing with 15 bales (~3,674 kg DM) in Jan 2027
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000330001', LOC_A, '2027-01-10', '2027-01-20', { noPasture: true }));
    ctx.feedEntries.push({
      id: '00000000-0000-4000-8000-000000330002',
      eventId: '00000000-0000-4000-8000-000000330001',
      locationId: LOC_A,
      batchId: BATCH_UNTESTED,
      date: '2027-01-10',
      quantity: 15,
      entryType: 'delivery',
    });
    ctx.feedChecks.push({
      id: '00000000-0000-4000-8000-000000330003',
      eventId: '00000000-0000-4000-8000-000000330001',
      date: '2027-01-20',
      isCloseReading: true,
    });
    ctx.feedCheckItems.push({
      id: '00000000-0000-4000-8000-000000330004',
      feedCheckId: '00000000-0000-4000-8000-000000330003',
      locationId: LOC_A,
      batchId: BATCH_UNTESTED,
      remainingQuantity: 0,
    });

    // Summer grazing: 10 days (~5,995 kg total demand) with 2 bales (~489.88 kg DM) hay -> ~8.2% stored share (< 25%)
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000330010', LOC_A, '2027-06-01', '2027-06-11'));
    ctx.feedEntries.push({
      id: '00000000-0000-4000-8000-000000330011',
      eventId: '00000000-0000-4000-8000-000000330010',
      locationId: LOC_A,
      batchId: BATCH_UNTESTED,
      date: '2027-06-01',
      quantity: 2,
      entryType: 'delivery',
    });
    ctx.feedChecks.push({
      id: '00000000-0000-4000-8000-000000330012',
      eventId: '00000000-0000-4000-8000-000000330010',
      date: '2027-06-11',
      isCloseReading: true,
    });
    ctx.feedCheckItems.push({
      id: '00000000-0000-4000-8000-000000330013',
      feedCheckId: '00000000-0000-4000-8000-000000330012',
      locationId: LOC_A,
      batchId: BATCH_UNTESTED,
      remainingQuantity: 0,
    });

    const res = computeFertilityResponse(ctx, {
      season_start: '2027-01-01', season_end: '2027-12-31', today: '2027-12-31', tz: 'UTC',
    });
    const rowA = res.rows.find((r) => r.location_id === LOC_A);
    expect(rowA.stored_feed_share_pct).toBeLessThan(10);
    expect(rowA.flags).not.toContain('supplemented');
    expect(rowA.status).toBe('ok');
  });
});

describe('OI-0300 phase A — T4 / T5 / A6 / A7 / T10 / T11: flags, index, correlation, leftover source, readings check, eligibility', () => {
  it('T4: flags supplemented (caution & excluded), too_few_days, fixed_stay_suspected, hay_record_gap, season_in_progress, ok', () => {
    const ctx = makeBaseCtx({
      locations: [
        { id: LOC_A, name: 'Clean', type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false },
        { id: LOC_B, name: 'TooFew', type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false },
        { id: LOC_C, name: 'FixedStay', type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false },
        { id: LOC_D, name: 'SuppExcluded', type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false },
        { id: LOC_E, name: 'OpenGap', type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false },
      ],
    });
    // Clean: 10 days, no hay
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000340001', LOC_A, '2027-05-01', '2027-05-11'));
    // TooFew: 5 days
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000340002', LOC_B, '2027-05-12', '2027-05-17'));
    // FixedStay: 3 visits of 4 days each
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000340003', LOC_C, '2027-05-20', '2027-05-24'));
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000340004', LOC_C, '2027-06-01', '2027-06-05'));
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000340005', LOC_C, '2027-07-01', '2027-07-05'));
    // SuppExcluded: 10 days (~5995 kg demand), 15 bales eaten (~3674 kg DM -> ~61.3% > 50%)
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000340006', LOC_D, '2027-07-10', '2027-07-20'));
    ctx.feedEntries.push({
      id: '00000000-0000-4000-8000-000000340010',
      eventId: '00000000-0000-4000-8000-000000340006',
      locationId: LOC_D,
      batchId: BATCH_UNTESTED,
      date: '2027-07-10',
      quantity: 15,
      entryType: 'delivery',
    });
    ctx.feedChecks.push({
      id: '00000000-0000-4000-8000-000000340011',
      eventId: '00000000-0000-4000-8000-000000340006',
      date: '2027-07-20',
      isCloseReading: true,
    });
    ctx.feedCheckItems.push({
      id: '00000000-0000-4000-8000-000000340012',
      feedCheckId: '00000000-0000-4000-8000-000000340011',
      locationId: LOC_D,
      batchId: BATCH_UNTESTED,
      remainingQuantity: 0,
    });
    // OpenGap: open event with feed out and no feed check
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000340007', LOC_E, '2027-08-01', null));
    ctx.feedEntries.push({
      id: '00000000-0000-4000-8000-000000340020',
      eventId: '00000000-0000-4000-8000-000000340007',
      locationId: LOC_E,
      batchId: BATCH_UNTESTED,
      date: '2027-08-01',
      quantity: 4,
      entryType: 'delivery',
    });

    const resDone = computeFertilityResponse(ctx, {
      season_start: '2027-05-01', season_end: '2027-10-31', today: '2027-11-15', tz: 'UTC',
    });
    const byId = Object.fromEntries(resDone.rows.map((r) => [r.location_id, r]));
    expect(byId[LOC_A].status).toBe('ok');
    expect(byId[LOC_A].flags).toEqual([]);
    expect(byId[LOC_B].status).toBe('excluded');
    expect(byId[LOC_B].flags).toContain('too_few_days');
    expect(byId[LOC_B].pasture_dm_eaten_kg).toBeNull();
    expect(byId[LOC_C].status).toBe('caution');
    expect(byId[LOC_C].flags).toContain('fixed_stay_suspected');
    expect(byId[LOC_C].rest_days_mean).toBe(17);
    expect(byId[LOC_D].status).toBe('excluded');
    expect(byId[LOC_D].flags).toContain('supplemented');
    expect(byId[LOC_D].stored_feed_share_pct).toBeGreaterThan(50);
    expect(byId[LOC_D].pasture_dm_eaten_kg).toBeNull();
    expect(byId[LOC_E].flags).toContain('hay_record_gap');

    // In-progress season adds season_in_progress flag
    const resInProg = computeFertilityResponse(ctx, {
      season_start: '2027-05-01', season_end: '2027-10-31', today: '2027-08-15', tz: 'UTC',
    });
    expect(resInProg.rows.find((r) => r.location_id === LOC_A).flags).toContain('season_in_progress');
  });

  it('T5 / A7 / T8: median, production_index, and Pearson r/r_p/r_k only with >=5 valid paddocks', () => {
    expect(medianOf([1100, 1250, 1300, 1500, 1700])).toBe(1300);
    expect(medianOf([1100, 1700])).toBeNull(); // <3 valid
    expect(pearsonCorrelation([
      { x: 10, y: 1100 }, { x: 20, y: 1250 }, { x: 30, y: 1300 }, { x: 40, y: 1500 }, { x: 50, y: 1700 },
    ])).toBeGreaterThan(0.95);
    expect(pearsonCorrelation([
      { x: 10, y: 1100 }, { x: 20, y: 1250 }, { x: 30, y: 1300 }, { x: 40, y: 1500 },
    ])).toBeNull(); // <5 valid

    // 5 valid paddocks with increasing prior grazing days (higher prior NPK) and increasing season grazing days
    const locs = [LOC_A, LOC_B, LOC_C, LOC_D, LOC_E].map((id, i) => ({
      id, name: `P${i + 1}`, type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false,
    }));
    const ctx = makeBaseCtx({ locations: locs });
    const priorDays = [2, 5, 8, 12, 18];
    const seasonDays = [8, 10, 12, 15, 20];
    locs.forEach((loc, i) => {
      const pMonth = String(6 + i).padStart(2, '0');
      const sMonth = String(5 + i).padStart(2, '0');
      const pStart = `2026-${pMonth}-01`;
      const pEnd = `2026-${pMonth}-${String(1 + priorDays[i]).padStart(2, '0')}`;
      const sStart = `2027-${sMonth}-01`;
      const sEnd = `2027-${sMonth}-${String(1 + seasonDays[i]).padStart(2, '0')}`;
      addEventToCtx(ctx, makeGrazingEvent(`00000000-0000-4000-8000-0000003501${i}0`, loc.id, pStart, pEnd));
      addEventToCtx(ctx, makeGrazingEvent(`00000000-0000-4000-8000-0000003502${i}0`, loc.id, sStart, sEnd));
    });

    const res = computeFertilityResponse(ctx, {
      season_start: '2027-01-01', season_end: '2027-12-31', today: '2027-12-31', tz: 'UTC',
    });
    expect(res.farm_summary.valid_paddocks).toBe(5);
    expect(res.farm_summary.small_sample).toBe(false);
    expect(res.farm_summary.median_dm_per_ha).toBeGreaterThan(0);
    expect(res.farm_summary.r).toBeGreaterThan(0.95);
    expect(res.farm_summary.r_p).toBeGreaterThan(0.95);
    expect(res.farm_summary.r_k).toBeGreaterThan(0.95);
    expect(res.farm_summary.correlation_note).toBe('One season, not proof.');
    expect(res.rows[4].production_index).toBeGreaterThan(res.rows[0].production_index);
  });

  it('A6: leftover_npk_source reports default + default_kinds, tested_batch, and none', () => {
    const ctx = makeBaseCtx({
      locations: [
        { id: LOC_A, name: 'DefaultLeftover', type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false },
        { id: LOC_B, name: 'TestedLeftover', type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false },
        { id: LOC_C, name: 'NoLeftover', type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false },
      ],
    });
    // Prior events in winter 2027 (Feb) with leftover hay on A (untested -> default) and B (tested -> tested_batch)
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000360001', LOC_A, '2027-02-01', '2027-02-05', { noPasture: true }));
    ctx.feedChecks.push({ id: '00000000-0000-4000-8000-000000360011', eventId: '00000000-0000-4000-8000-000000360001', date: '2027-02-05', isCloseReading: true });
    ctx.feedCheckItems.push({ id: '00000000-0000-4000-8000-000000360012', feedCheckId: '00000000-0000-4000-8000-000000360011', locationId: LOC_A, batchId: BATCH_UNTESTED, remainingQuantity: 1 });

    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000360002', LOC_B, '2027-02-10', '2027-02-14', { noPasture: true }));
    ctx.feedChecks.push({ id: '00000000-0000-4000-8000-000000360021', eventId: '00000000-0000-4000-8000-000000360002', date: '2027-02-14', isCloseReading: true });
    ctx.feedCheckItems.push({ id: '00000000-0000-4000-8000-000000360022', feedCheckId: '00000000-0000-4000-8000-000000360021', locationId: LOC_B, batchId: BATCH_TESTED, remainingQuantity: 1 });

    // Season grazing (10 days each)
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000360101', LOC_A, '2027-05-10', '2027-05-20'));
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000360102', LOC_B, '2027-06-10', '2027-06-20'));
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000360103', LOC_C, '2027-07-10', '2027-07-20'));

    const res = computeFertilityResponse(ctx, {
      season_start: '2027-01-01', season_end: '2027-12-31', today: '2027-12-31', tz: 'UTC',
    });
    const byId = Object.fromEntries(res.rows.map((r) => [r.location_id, r]));
    expect(byId[LOC_A].leftover_npk_source).toBe('default');
    expect(byId[LOC_A].default_kinds).toContain('grass');
    expect(byId[LOC_A].npk_prior.leftover_hay.n_kg).toBeCloseTo(5.14, 1);
    expect(byId[LOC_B].leftover_npk_source).toBe('tested_batch');
    expect(byId[LOC_C].leftover_npk_source).toBe('none');
  });

  it('T10: optional pre/post readings check returns agrees, disagrees, and null', () => {
    const ctx = makeBaseCtx();
    const evA = makeGrazingEvent('00000000-0000-4000-8000-000000370001', LOC_A, '2027-05-01', '2027-05-11', { pwId: '00000000-0000-4000-8000-000000370101' });
    const evB = makeGrazingEvent('00000000-0000-4000-8000-000000370002', LOC_B, '2027-06-01', '2027-06-11', { pwId: '00000000-0000-4000-8000-000000370102' });
    addEventToCtx(ctx, evA);
    addEventToCtx(ctx, evB);
    // 10 days * 599.5 kg/day = 5,995 kg DM eaten.
    // FOR-1 on 4 ha, 80% cover, 110 kg/cm/ha = 352 kg/cm.
    // LOC_A: pre 27 cm (22*352 = 7744) - post 10 cm (5*352 = 1760) = 5984 kg -> ratio ~0.998 -> agrees!
    // LOC_B: pre 15 cm (10*352 = 3520) - post 12 cm (7*352 = 2464) = 1056 kg -> ratio ~0.176 -> disagrees!
    ctx.observations.push(
      { id: '00000000-0000-4000-8000-000000370201', locationId: LOC_A, type: 'open', source: 'event', sourceId: evA.paddockWindow.id, observedAt: '2027-05-01', forageHeightCm: 27, forageCoverPct: 80 },
      { id: '00000000-0000-4000-8000-000000370202', locationId: LOC_A, type: 'close', source: 'event', sourceId: evA.paddockWindow.id, observedAt: '2027-05-11', residualHeightCm: 10, forageCoverPct: 80 },
      { id: '00000000-0000-4000-8000-000000370203', locationId: LOC_B, type: 'open', source: 'event', sourceId: evB.paddockWindow.id, observedAt: '2027-06-01', forageHeightCm: 15, forageCoverPct: 80 },
      { id: '00000000-0000-4000-8000-000000370204', locationId: LOC_B, type: 'close', source: 'event', sourceId: evB.paddockWindow.id, observedAt: '2027-06-11', residualHeightCm: 12, forageCoverPct: 80 },
    );

    const res = computeFertilityResponse(ctx, {
      season_start: '2027-01-01', season_end: '2027-12-31', today: '2027-12-31', tz: 'UTC',
    });
    const rowA = res.rows.find((r) => r.location_id === LOC_A);
    const rowB = res.rows.find((r) => r.location_id === LOC_B);
    expect(rowA.readings_check.verdict).toBe('agrees');
    expect(rowA.readings_check.ratio).toBeCloseTo(5984 / 5995, 2);
    expect(rowB.readings_check.verdict).toBe('disagrees');
    expect(rowB.readings_check.ratio).toBeLessThan(0.65);
  });

  it('T11: crop/confinement is eligible:false, missing area -> no_area, no pasture days -> excluded + null lag', () => {
    const ctx = makeBaseCtx({
      locations: [
        { id: LOC_CROP, name: 'Corn Field', type: 'land', landUse: 'crop', areaHectares: 8.0, archived: false },
        { id: LOC_NO_AREA, name: 'No Area', type: 'land', landUse: 'pasture', areaHectares: null, archived: false },
        { id: LOC_EMPTY, name: 'Idle Paddock', type: 'land', landUse: 'pasture', areaHectares: 4.0, archived: false },
      ],
    });
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000380001', LOC_NO_AREA, '2027-05-01', '2027-05-11'));

    const res = computeFertilityResponse(ctx, {
      season_start: '2027-01-01', season_end: '2027-12-31',
      location_ids: [LOC_CROP, LOC_NO_AREA, LOC_EMPTY],
      today: '2027-12-31', tz: 'UTC',
    });
    const byId = Object.fromEntries(res.rows.map((r) => [r.location_id, r]));
    expect(byId[LOC_CROP].eligible).toBe(false);
    expect(byId[LOC_CROP].pasture_dm_eaten_kg).toBeNull();
    expect(byId[LOC_NO_AREA].flags).toContain('no_area');
    expect(byId[LOC_NO_AREA].status).toBe('excluded');
    expect(byId[LOC_NO_AREA].pasture_dm_eaten_per_ha).toBeNull();
    expect(byId[LOC_EMPTY].flags).toContain('no_pasture_days');
    expect(byId[LOC_EMPTY].status).toBe('excluded');
    expect(byId[LOC_EMPTY].anchor_date).toBeNull();
    expect(byId[LOC_EMPTY].lag_window).toBeNull();
  });
});

describe('OI-0300 phase A — A8 / A9 / A10 / A11 / T7 / T12: connector parity, screen parity, catalog, two-farm isolation, label rule', () => {
  it('A8 / T7: connector paddock_fertility_response matches Reports Response tab & computeLocationMetrics / MAP-3', async () => {
    const ctx = makeBaseCtx();
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000390001', LOC_A, '2026-10-01', '2026-10-06', { noPasture: true }));
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000390002', LOC_A, '2027-05-01', '2027-05-11'));
    addEventToCtx(ctx, makeGrazingEvent('00000000-0000-4000-8000-000000390003', LOC_B, '2027-06-01', '2027-06-09'));

    const db = makeConnectorDb(ctx, { tz: 'America/New_York', unitSystem: 'metric' });
    const out = await runToolCall({
      name: 'paddock_fertility_response',
      args: { intent: 'parity test', season_start: '2027-01-01', season_end: '2027-12-31', as_of: '2027-12-31' },
      db,
    });
    expect(out.envelope.error).toBeUndefined();
    expect(out.isError).toBe(false);
    const toolRes = out.envelope.result;
    const screenRes = computeResponseTabData(ctx, {
      tz: 'America/New_York',
      today: '2027-12-31',
      seasonOpts: { season_start: '2027-01-01', season_end: '2027-12-31' },
    });

    expect(toolRes.rows.length).toBe(screenRes.rows.length);
    for (let i = 0; i < toolRes.rows.length; i += 1) {
      expect(toolRes.rows[i].pasture_dm_eaten_kg).toBe(screenRes.rows[i].pasture_dm_eaten_kg);
      expect(toolRes.rows[i].pasture_dm_eaten_per_ha).toBe(screenRes.rows[i].pasture_dm_eaten_per_ha);
      expect(toolRes.rows[i].pasture_auds).toBe(screenRes.rows[i].pasture_auds);
      expect(toolRes.rows[i].npk_prior.n_kg).toBe(screenRes.rows[i].npk_prior.n_kg);
      expect(toolRes.rows[i].npk_prior_bale.n_kg).toBe(screenRes.rows[i].npk_prior_bale.n_kg);
    }

    // Direct MAP-3 parity on LOC_A lag window
    const rowA = toolRes.rows.find((r) => r.location_id === LOC_A);
    const directBale = withZone('America/New_York', () => inMetricsPass(() => computeBaleNpk(ctx.locations[0], {
      ...ctx, windowStart: rowA.lag_window.start, windowEnd: rowA.lag_window.end, today: '2027-12-31',
    })));
    expect(rowA.npk_prior_bale.n_kg).toBe(directBale.nKg);

    // Mount Reports Response tab in DOM to verify rendering
    initStore();
    const ok = () => ({ valid: true, errors: [] });
    addToStore('operations', { id: OP_A, name: 'Example Farm', timezone: 'America/New_York' }, ok);
    for (const r of ctx.locations) addToStore('locations', r, ok);
    for (const r of ctx.events) addToStore('events', r, ok);
    for (const r of ctx.paddockWindows) addToStore('eventPaddockWindows', r, ok);
    for (const r of ctx.groupWindows) addToStore('eventGroupWindows', r, ok);
    for (const r of ctx.memberships) addToStore('animalGroupMemberships', r, ok);
    for (const r of ctx.animals) addToStore('animals', r, ok);
    for (const r of ctx.animalClasses) addToStore('animalClasses', r, ok);
    for (const r of ctx.animalWeightRecords) addToStore('animalWeightRecords', r, ok);
    addToStore('farmSettings', ctx.farmSettings, ok);
    const el = renderResponseTab();
    expect(el.querySelector('[data-testid="response-table"]')).toBeTruthy();
    expect(el.textContent).toContain('Response (production proxy)');
  });

  it('A9 / A10: 82 calcs, 15 named reads, TOOL_VERSION 15, two-farm isolation & arg validation', async () => {
    expect(getAllCalcs()).toHaveLength(89);
    expect(NAMED_READ_NAMES).toHaveLength(16);
    expect(NAMED_READ_NAMES).toContain('paddock_fertility_response');
    expect(CALC_IDS.paddock_fertility_response).toContain('FOR-7');
    expect(CALC_IDS.paddock_fertility_response).toContain('FOR-8');
    expect(TOOL_VERSION).toBe('16');

    const ctx = makeBaseCtx();
    const db = makeConnectorDb(ctx, { farmId: OP_A });
    // Two-farm isolation: asking for LOC_FARM_B returns not_found
    const iso = await runToolCall({
      name: 'paddock_fertility_response',
      args: { intent: 'cross farm', location_ids: [LOC_FARM_B] },
      db,
    });
    expect(iso.isError).toBe(true);
    expect(iso.envelope.error.code).toBe('not_found');

    // Validation: unknown arg or unpaired season_start
    const badArg = await runToolCall({
      name: 'paddock_fertility_response',
      args: { intent: 'bad arg', unknown_flag: 1 },
      db,
    });
    expect(badArg.isError).toBe(true);
    expect(badArg.envelope.error.code).toBe('validation');

    const unpaired = await runToolCall({
      name: 'paddock_fertility_response',
      args: { intent: 'unpaired', season_start: '2027-01-01' },
      db,
    });
    expect(unpaired.isError).toBe(true);
    expect(unpaired.envelope.error.code).toBe('validation');
  });

  it('A11: label rule — no display string or description calls the figure growth or yield', () => {
    const files = [
      'src/calcs/fertility-response.js',
      'src/features/connector/server/paddock-fertility-response.js',
      'src/features/reports/fertility-response-report.js',
    ];
    for (const rel of files) {
      const text = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(text, `${rel} must not mention growth`).not.toMatch(/\bgrowth\b/i);
      expect(text, `${rel} must not mention yield`).not.toMatch(/\byield\b/i);
    }
  });
});
