/**
 * @file OI-0297 P2–P4 PR-1 (NPK + feed) comprehensive parity, DST, A3 fixture,
 * envelope, isolation, and store-free import-walk tests.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { runToolCall, TOOL_NAMES, ONBOARDING_TOOL_NAMES } from '../../../src/features/connector/server/tools.js';
import { NAMED_READ_NAMES, CALC_IDS } from '../../../src/features/connector/server/named-reads.js';
import { TOOL_VERSION } from '../../../src/features/connector/server/config.js';
import { MAX_READ_ROWS } from '../../../src/features/connector/server/read-rows.js';
import {
  computeLocationMetrics, aggregatePeriodTotals, buildLocationMetricRows,
} from '../../../src/features/events/rotation-calendar/location-metrics.js';
import { computeEventNpkToDateCore } from '../../../src/calcs/event-npk-core.js';
import { computeFarmPlanSummaryCore } from '../../../src/calcs/stored-feed-summary.js';
import { getCalcByName } from '../../../src/utils/calc-registry.js';
import { formatMeasure, formatPerArea } from '../../../src/utils/units-core.js';
import { withZone } from '../../../src/calcs/primitives/time.js';
import { inMetricsPass } from '../../../src/calcs/metrics-memo.js';
import '../../../src/calcs/register-all.js';

import * as Operation from '../../../src/entities/operation.js';
import * as Farm from '../../../src/entities/farm.js';
import * as Location from '../../../src/entities/location.js';
import * as AnimalClass from '../../../src/entities/animal-class.js';
import * as Animal from '../../../src/entities/animal.js';
import * as AnimalWeight from '../../../src/entities/animal-weight-record.js';
import * as Group from '../../../src/entities/group.js';
import * as Membership from '../../../src/entities/animal-group-membership.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindow from '../../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../../src/entities/event-group-window.js';
import * as FeedType from '../../../src/entities/feed-type.js';
import * as ForageType from '../../../src/entities/forage-type.js';
import * as Batch from '../../../src/entities/batch.js';
import * as FeedEntry from '../../../src/entities/event-feed-entry.js';
import * as Observation from '../../../src/entities/paddock-observation.js';
import * as StoredFeedPlan from '../../../src/entities/stored-feed-plan.js';
import * as StoredFeedPlanRow from '../../../src/entities/stored-feed-plan-row.js';
import * as Amendment from '../../../src/entities/amendment.js';
import * as AmendmentLocation from '../../../src/entities/amendment-location.js';
import * as NpkPrice from '../../../src/entities/npk-price-history.js';
import { ENTITY_MODULES } from '../../../src/features/connector/server/entity-modules.js';
const FarmSettings = ENTITY_MODULES.farm_settings;

const uid = (fam, n) => `00000000-0000-4000-8000-${String(fam).padStart(4, '0')}${String(n).padStart(8, '0')}`;

function inProcessZone(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
}

function makeFakeDb({ opId, farmName = 'Test Farm', tables = {}, schemaVersion = 74, accessLevel = 'look_only', failTooLargeTable = null }) {
  const calls = [];
  const db = {
    actorUserId: uid(9, 1),
    async rpc(name, params) {
      calls.push({ rpc: name, params });
      if (name === 'connector_begin_call') {
        return {
          call_id: uid(9, calls.length + 10),
          allowed: true,
          refusal: null,
          farm: { operation_id: opId, operation_name: farmName, farms: [] },
          connection: { id: uid(9, 2), kind: 'farm_assistant', label: 'FA', client: 'grok_bot', access_level: accessLevel },
          onboarding_session: null,
          schema_version: schemaVersion,
        };
      }
      return null;
    },
    async select(table, params) {
      if (failTooLargeTable && table === failTooLargeTable) {
        const limit = Number(params.get('limit') || 500);
        const offset = Number(params.get('offset') || 0);
        const remaining = MAX_READ_ROWS + 1 - offset;
        const count = Math.max(0, Math.min(limit, remaining));
        return Array.from({ length: count }, (_, i) => ({ id: uid(8, offset + i + 1), operation_id: opId }));
      }
      const list = tables[table] ?? [];
      const offset = Number(params.get('offset') || 0);
      const limit = Number(params.get('limit') || 500);
      return list.slice(offset, offset + limit);
    },
  };
  return { db, calls };
}

function buildWorld({ fam = 1, timezone = 'America/New_York', unitSystem = 'imperial', startDate = '2026-06-01', endDate = '2026-06-11', includeSecondFarm = false, includePlan = true } = {}) {
  const opId = uid(fam, 1);
  const records = {};
  const tables = {};
  const put = (key, table, mod, data) => {
    const rec = mod.create({ operationId: opId, ...data });
    (records[key] ??= []).push(rec);
    (tables[table] ??= []).push(mod.toSupabaseShape(rec));
    return rec;
  };

  const op = Operation.create({ id: opId, name: 'Oak Ridge', timezone, unitSystem });
  records.operations = [op];
  tables.operations = [Operation.toSupabaseShape(op)];

  const farm1 = put('farms', 'farms', Farm, { id: uid(fam, 2), name: 'Main Farm' });
  const farm2 = includeSecondFarm ? put('farms', 'farms', Farm, { id: uid(fam, 3), name: 'North Farm' }) : null;
  put('farmSettings', 'farm_settings', FarmSettings, { id: uid(fam, 4), farmId: farm1.id, defaultRecoveryMinDays: 21, defaultRecoveryMaxDays: 35 });

  // 10-acre pasture (4.0468564224 ha), 5-acre pasture, plus a confinement pen (not pasture)
  const p1 = put('locations', 'locations', Location, { id: uid(fam, 10), farmId: farm1.id, name: 'East 10', type: 'land', landUse: 'pasture', areaHectares: 4.0468564224 });
  const p2 = put('locations', 'locations', Location, { id: uid(fam, 11), farmId: farm1.id, name: 'West 5', type: 'land', landUse: 'pasture', areaHectares: 2.0234282112 });
  const barn = put('locations', 'locations', Location, { id: uid(fam, 12), farmId: farm1.id, name: 'Barn Lot', type: 'confinement', areaHectares: 0.2 });

  const ft = put('forageTypes', 'forage_types', ForageType, {
    id: uid(fam, 15), name: 'Fescue', dmKgPerCmPerHa: 110, growthCmPerDay: 0.5, minResidualHeightCm: 5, utilizationPct: 60,
  });

  // Beef cow class with explicit excretion rates matching A3 hand-check:
  // 50 cows * 500 kg = 25,000 kg BW (25 units of 1000 kg) over 10 days = 250 (1000kg-days)
  // Wait: let's match exact A3 numbers: N=133.525, P=30.52, K=95.375 kg
  // 133.525 / 350 = 0.3815; 30.52 / 350 = 0.0872; 95.375 / 350 = 0.2725 (or 70 head * 500kg * 10d = 350!)
  const cowClass = put('animalClasses', 'animal_classes', AnimalClass, {
    id: uid(fam, 20), name: 'Beef Cow', species: 'cattle', role: 'cow', defaultWeightKg: 500, dmiPct: 2.5,
    excretionNRate: 0.3815, excretionPRate: 0.0872, excretionKRate: 0.2725,
  });

  const grp = put('groups', 'groups', Group, { id: uid(fam, 21), farmId: farm1.id, name: 'Cow Herd', species: 'cattle' });
  const animals = [];
  for (let i = 1; i <= 7; i++) {
    const a = put('animals', 'animals', Animal, { id: uid(fam, 100 + i), farmId: farm1.id, classId: cowClass.id, tag: `C${i}`, species: 'cattle' });
    animals.push(a);
    put('animalWeightRecords', 'animal_weight_records', AnimalWeight, { id: uid(fam, 200 + i), animalId: a.id, weightKg: 500, recordedAt: '2026-01-01' });
    put('animalGroupMemberships', 'animal_group_memberships', Membership, { id: uid(fam, 300 + i), groupId: grp.id, animalId: a.id, dateJoined: '2026-01-01' });
  }

  const ev = put('events', 'events', EventEntity, { id: uid(fam, 30), farmId: farm1.id, type: 'graze', dateOut: endDate });
  put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, {
    id: uid(fam, 31), eventId: ev.id, locationId: p1.id, dateOpened: startDate, timeOpened: '08:00', dateClosed: endDate, timeClosed: '08:00',
  });
  put('eventGroupWindows', 'event_group_windows', GroupWindow, {
    id: uid(fam, 32), eventId: ev.id, groupId: grp.id, dateJoined: startDate, timeJoined: '08:00', dateLeft: endDate, timeLeft: '08:00', headCount: 7, avgWeightKg: 500,
  });

  put('npkPriceHistory', 'npk_price_history', NpkPrice, {
    id: uid(fam, 40), effectiveDate: '2026-01-01', nPricePerKg: 1.5, pPricePerKg: 2.0, kPricePerKg: 1.0,
  });

  const hayType = put('feedTypes', 'feed_types', FeedType, { id: uid(fam, 41), name: 'Grass Hay', kind: 'hay', dmPct: 86 });
  const batch = put('batches', 'batches', Batch, {
    id: uid(fam, 42), farmId: farm1.id, feedTypeId: hayType.id, name: '2026 First Cut',
    unit: 'bale', initialQty: 100, remainingQty: 90, weightPerUnitKg: 450, dmPct: 86,
  });
  put('eventFeedEntries', 'event_feed_entries', FeedEntry, {
    id: uid(fam, 43), eventId: ev.id, batchId: batch.id, fedAt: `${startDate}T09:00:00Z`, quantity: 2, weightPerUnitKg: 450, dmPct: 86,
  });

  put('paddockObservations', 'paddock_observations', Observation, {
    id: uid(fam, 44), locationId: p1.id, observedAt: startDate, type: 'close', forageHeightCm: 15, residualHeightCm: 5, coverPct: 80, areaPct: 100, forageQuality: 65,
  });

  const amend = put('amendments', 'amendments', Amendment, {
    id: uid(fam, 50), appliedAt: `${startDate}T12:00:00Z`, sourceType: 'fertilizer', totalQty: 100,
  });
  put('amendmentLocations', 'amendment_locations', AmendmentLocation, {
    id: uid(fam, 51), amendmentId: amend.id, locationId: p1.id, qty: 100, nKg: 46, pKg: 0, kKg: 0,
  });

  if (includePlan) {
    const plan = put('storedFeedPlans', 'stored_feed_plans', StoredFeedPlan, {
      id: uid(fam, 60), farmId: farm1.id, periodStart: '2026-01-01', periodEnd: '2026-12-31',
    });
    put('storedFeedPlanRows', 'stored_feed_plan_rows', StoredFeedPlanRow, {
      id: uid(fam, 61), planId: plan.id, startDate: '2026-01-01', endDate: '2026-12-31', plannedKgDmPerDay: 200,
    });
  }

  return { opId, farm1, farm2, p1, p2, barn, ft, grp, ev, records, tables };
}

describe('OI-0297 P2–P4 PR-1: tool list, version, and onboarding isolation', () => {
  it('bumps TOOL_VERSION to 13, exposes 11 named reads on gtho-mcp, and leaves onboarding unchanged', () => {
    expect(TOOL_VERSION).toBe('15');
    expect(NAMED_READ_NAMES).toHaveLength(15);
    for (const name of ['paddock_nutrient_deposition', 'herd_intake', 'stored_feed_budget']) {
      expect(NAMED_READ_NAMES).toContain(name);
      expect(TOOL_NAMES).toContain(name);
      expect(ONBOARDING_TOOL_NAMES).not.toContain(name);
    }
  });

  it('FOR-6 formula wording names calendar days and example computes 2728', () => {
    const for6 = getCalcByName('FOR-6');
    expect(for6.formula).toContain('days_since_close = calendar days from observed_at to target_date');
    expect(for6.formula).toContain('residual_height_cm + growth_cm_per_day × days_since_close');
    const out = for6.fn(for6.example.inputs);
    expect(out.forecastDmKg).toBe(2728);
  });
});

describe('paddock_nutrient_deposition parity, A3 fixture, and amendments', () => {
  it('matches computeLocationMetrics and aggregatePeriodTotals with toBe equality (imperial & metric)', async () => {
    for (const unitSystem of ['imperial', 'metric']) {
      const w = buildWorld({ unitSystem });
      const { db, calls } = makeFakeDb({ opId: w.opId, tables: w.tables });
      const out = await runToolCall({
        name: 'paddock_nutrient_deposition',
        args: { intent: 'check paddock NPK', window_start: '2026-06-01', window_end: '2026-06-11', as_of: '2026-06-15' },
        db,
        now: () => Date.parse('2026-06-15T12:00:00Z'),
      });
      expect(out.isError).toBe(false);
      expect(calls.some((c) => c.rpc === 'connector_begin_call')).toBe(true);
      expect(calls.some((c) => c.rpc === 'connector_finish_call')).toBe(true);

      const r = out.envelope.result;
      expect(r.unit_system).toBe(unitSystem);
      expect(r.calc_ids).toEqual(CALC_IDS.paddock_nutrient_deposition);

      const directCtx = {
        events: w.records.events,
        paddockWindows: w.records.eventPaddockWindows,
        groupWindows: w.records.eventGroupWindows,
        memberships: w.records.animalGroupMemberships,
        animals: w.records.animals,
        animalClasses: w.records.animalClasses,
        animalWeightRecords: w.records.animalWeightRecords,
        calvingRecords: [],
        animalLactationPeriods: [],
        locations: w.records.locations,
        feedEntries: w.records.eventFeedEntries,
        feedChecks: [],
        feedCheckItems: [],
        batches: w.records.batches,
        feedTypes: w.records.feedTypes,
        forageTypes: w.records.forageTypes,
        batchNutritionalProfiles: [],
        farmSettings: w.records.farmSettings[0],
        windowStart: '2026-06-01',
        windowEnd: '2026-06-11',
        today: '2026-06-15',
      };
      const directP1 = withZone('America/New_York', () => inMetricsPass(() => computeLocationMetrics(w.p1, directCtx)));
      const directP2 = withZone('America/New_York', () => inMetricsPass(() => computeLocationMetrics(w.p2, directCtx)));
      const directTotals = aggregatePeriodTotals([directP1, directP2]);

      const toolP1 = r.paddocks.find((p) => p.location_id === w.p1.id);
      const toolP2 = r.paddocks.find((p) => p.location_id === w.p2.id);

      expect(toolP1.npk.n_kg).toBe(directP1.nKg);
      expect(toolP1.npk.p_kg).toBe(directP1.pKg);
      expect(toolP1.npk.k_kg).toBe(directP1.kKg);
      expect(toolP1.npk.n_kg_per_ha).toBe(directP1.nPerHa);
      expect(toolP1.pasture_dm_eaten.kg).toBe(directP1.dmiKg);
      expect(toolP1.pasture_dm_eaten.counted_days).toBe(directP1.countedDays);
      expect(toolP1.npk.display.n).toBe(formatMeasure(directP1.nKg, 'npk', { unitSystem }));
      expect(toolP1.npk.display.n_per_area).toBe(formatPerArea(directP1.nPerHa, 'npk', { unitSystem }));

      // Never-grazed p2 is known 0, not unknown
      expect(toolP2.npk.known).toBe(true);
      expect(toolP2.npk.n_kg).toBe(0);

      expect(r.farm_totals.n_kg).toBe(directTotals.nKg);
      expect(r.farm_totals.p_kg).toBe(directTotals.pKg);
      expect(r.farm_totals.k_kg).toBe(directTotals.kKg);
    }
  });

  it('A3 hand-check fixture exact: N 133.525 / P 30.52 / K 95.375 kg, "294.4 lb", "29.4 lb/ac"', async () => {
    const opId = uid(3, 1);
    const records = {};
    const tables = {};
    const put = (key, table, mod, data) => {
      const rec = mod.create({ operationId: opId, ...data });
      (records[key] ??= []).push(rec);
      (tables[table] ??= []).push(mod.toSupabaseShape(rec));
      return rec;
    };
    const op = Operation.create({ id: opId, name: 'A3 Farm', timezone: 'America/New_York', unitSystem: 'imperial' });
    tables.operations = [Operation.toSupabaseShape(op)];
    const farm = put('farms', 'farms', Farm, { id: uid(3, 2), name: 'A3 Main' });
    // Exact 10 acres = 10 / 2.4710538147 ha = 4.0468564224 ha
    const p1 = put('locations', 'locations', Location, { id: uid(3, 10), farmId: farm.id, name: 'Ten Acre', type: 'land', landUse: 'pasture', areaHectares: 4.0468564224 });
    // 70 head * 500 kg = 35,000 kg BW => 35 units of 1000 kg; over 10 days = 350 (1000kg-days)
    // N: 350 * 0.3815 = 133.525 kg (294.37 lb -> "294.4 lb", 29.4 lb/ac)
    // P: 350 * 0.0872 = 30.52 kg
    // K: 350 * 0.2725 = 95.375 kg
    const cls = put('animalClasses', 'animal_classes', AnimalClass, {
      id: uid(3, 20), name: 'Beef Cow', species: 'cattle', role: 'cow', defaultWeightKg: 500, dmiPct: 2.5,
      excretionNRate: 0.3815, excretionPRate: 0.0872, excretionKRate: 0.2725,
    });
    const grp = put('groups', 'groups', Group, { id: uid(3, 21), farmId: farm.id, name: 'A3 Herd', species: 'cattle' });
    for (let i = 1; i <= 70; i++) {
      const a = put('animals', 'animals', Animal, { id: uid(3, 100 + i), farmId: farm.id, classId: cls.id, tag: `A${i}`, species: 'cattle' });
      put('animalWeightRecords', 'animal_weight_records', AnimalWeight, { id: uid(3, 200 + i), animalId: a.id, weightKg: 500, recordedAt: '2026-01-01' });
      put('animalGroupMemberships', 'animal_group_memberships', Membership, { id: uid(3, 300 + i), groupId: grp.id, animalId: a.id, dateJoined: '2026-01-01' });
    }
    const ev = put('events', 'events', EventEntity, { id: uid(3, 30), farmId: farm.id, type: 'graze', dateOut: '2026-06-11' });
    put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, {
      id: uid(3, 31), eventId: ev.id, locationId: p1.id, dateOpened: '2026-06-01', timeOpened: '08:00', dateClosed: '2026-06-11', timeClosed: '08:00',
    });
    put('eventGroupWindows', 'event_group_windows', GroupWindow, {
      id: uid(3, 32), eventId: ev.id, groupId: grp.id, dateJoined: '2026-06-01', timeJoined: '08:00', dateLeft: '2026-06-11', timeLeft: '08:00', headCount: 70, avgWeightKg: 500,
    });

    const { db } = makeFakeDb({ opId, tables });
    const out = await runToolCall({
      name: 'paddock_nutrient_deposition',
      args: { intent: 'A3 hand check', location_id: p1.id, window_start: '2026-06-01', window_end: '2026-06-11', as_of: '2026-06-15' },
      db,
    });
    expect(out.isError).toBe(false);
    const npk = out.envelope.result.paddocks[0].npk;
    expect(npk.n_kg).toBeCloseTo(133.525, 6);
    expect(npk.p_kg).toBeCloseTo(30.52, 6);
    expect(npk.k_kg).toBeCloseTo(95.375, 6);
    expect(npk.display.n).toBe('294.4 lb');
    expect(npk.display.n_per_area).toBe('29.4 lb/ac');
  });

  it('returns amendments_applied only when include_amendments: true, never added to npk, and handles non-pasture / validation', async () => {
    const w = buildWorld();
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });

    const withoutAm = await runToolCall({
      name: 'paddock_nutrient_deposition',
      args: { intent: 'no amendments', location_id: w.p1.id, window_start: '2026-06-01', window_end: '2026-06-11', as_of: '2026-06-15' },
      db,
    });
    expect(withoutAm.envelope.result.paddocks[0].amendments_applied).toBeUndefined();

    const withAm = await runToolCall({
      name: 'paddock_nutrient_deposition',
      args: { intent: 'with amendments', location_id: w.p1.id, window_start: '2026-06-01', window_end: '2026-06-11', as_of: '2026-06-15', include_amendments: true },
      db,
    });
    const row = withAm.envelope.result.paddocks[0];
    expect(row.amendments_applied.label).toBe('Applied by the farmer (fertilizer or manure)');
    expect(row.amendments_applied.n_kg).toBe(46);
    // Grazing npk unchanged (amendments never added)
    expect(row.npk.n_kg).toBe(withoutAm.envelope.result.paddocks[0].npk.n_kg);

    // Non-pasture location
    const nonPasture = await runToolCall({
      name: 'paddock_nutrient_deposition',
      args: { intent: 'barn lot', location_id: w.barn.id, as_of: '2026-06-15' },
      db,
    });
    expect(nonPasture.envelope.result.paddocks[0].eligible).toBe(false);
    expect(nonPasture.envelope.result.paddocks[0].unknown_reasons).toContain('not-a-pasture-paddock');

    // Validation: one-sided window & unknown arg & foreign id
    const badWin = await runToolCall({ name: 'paddock_nutrient_deposition', args: { intent: 'bad', window_start: '2026-06-01' }, db });
    expect(badWin.isError).toBe(true);
    expect(badWin.envelope.error.code).toBe('validation');

    const badArg = await runToolCall({ name: 'paddock_nutrient_deposition', args: { intent: 'bad', season: '2026' }, db });
    expect(badArg.isError).toBe(true);
    expect(badArg.envelope.error.code).toBe('validation');

    const foreign = await runToolCall({ name: 'paddock_nutrient_deposition', args: { intent: 'foreign', location_id: uid(99, 1) }, db });
    expect(foreign.isError).toBe(true);
    expect(foreign.envelope.error.code).toBe('not_found');
  });
});

describe('event_feed_outlook (NPK-5), herd_intake, stored_feed_budget, paddock_readiness (+forage)', () => {
  it('event_feed_outlook returns npk_to_date matching computeEventNpkToDateCore', async () => {
    const w = buildWorld();
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
    const out = await runToolCall({
      name: 'event_feed_outlook',
      args: { intent: 'event outlook with NPK', event_id: w.ev.id },
      db,
      now: () => Date.parse('2026-06-15T12:00:00Z'),
    });
    expect(out.isError).toBe(false);
    const evOut = out.envelope.result.events[0];
    const direct = withZone('America/New_York', () => computeEventNpkToDateCore(w.ev, {
      events: w.records.events,
      groupWindows: w.records.eventGroupWindows,
      paddockWindows: w.records.eventPaddockWindows,
      memberships: w.records.animalGroupMemberships,
      animals: w.records.animals,
      animalClasses: w.records.animalClasses,
      animalWeightRecords: w.records.animalWeightRecords,
      npkPriceHistory: w.records.npkPriceHistory,
    }, { today: '2026-06-15' }));
    expect(evOut.npk_to_date.label).toBe('Event total (all paddocks of this event)');
    expect(evOut.npk_to_date.n_kg).toBe(direct.nKg);
    expect(evOut.npk_to_date.p_kg).toBe(direct.pKg);
    expect(evOut.npk_to_date.k_kg).toBe(direct.kKg);
    expect(evOut.npk_to_date.value).toBe(direct.value);
    expect(() => computeEventNpkToDateCore(w.ev, {}, {})).toThrow();
  });

  it('herd_intake supports event, group, and paddock scopes with parity and says pasture DM eaten', async () => {
    const w = buildWorld();
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
    const padOut = await runToolCall({
      name: 'herd_intake',
      args: { intent: 'paddock intake', scope: 'paddock', window_start: '2026-06-01', window_end: '2026-06-11', as_of: '2026-06-15' },
      db,
    });
    expect(padOut.isError).toBe(false);
    const directRows = withZone('America/New_York', () => inMetricsPass(() => buildLocationMetricRows(w.records.locations, {
      events: w.records.events, paddockWindows: w.records.eventPaddockWindows, groupWindows: w.records.eventGroupWindows,
      memberships: w.records.animalGroupMemberships, animals: w.records.animals, animalClasses: w.records.animalClasses,
      animalWeightRecords: w.records.animalWeightRecords, calvingRecords: [], animalLactationPeriods: [],
      locations: w.records.locations, feedEntries: w.records.eventFeedEntries, feedChecks: [], feedCheckItems: [],
      batches: w.records.batches, feedTypes: w.records.feedTypes, forageTypes: w.records.forageTypes,
      batchNutritionalProfiles: [], farmSettings: w.records.farmSettings[0],
      windowStart: '2026-06-01', windowEnd: '2026-06-11', today: '2026-06-15',
    })));
    const p1Item = padOut.envelope.result.items.find((i) => i.location_id === w.p1.id);
    const d1 = directRows.find((r) => r.locationId === w.p1.id);
    expect(p1Item.pasture_dm_eaten.kg).toBe(d1.dmiKg);
    expect(p1Item.pasture_dm_eaten.label).toContain('Pasture DM eaten');

    const evOut = await runToolCall({ name: 'herd_intake', args: { intent: 'event intake', scope: 'event', event_id: w.ev.id, as_of: '2026-06-15' }, db });
    expect(evOut.isError).toBe(false);
    expect(evOut.envelope.result.items).toHaveLength(1);

    const grpOut = await runToolCall({ name: 'herd_intake', args: { intent: 'group intake', scope: 'group', group_id: w.grp.id, as_of: '2026-06-15' }, db });
    expect(grpOut.isError).toBe(false);
    expect(grpOut.envelope.result.items[0].demand_dm.kg_per_day).toBe(87.5);
  });

  it('stored_feed_budget matches computeFarmPlanSummaryCore across all 6 sections and handles no-plan / staged tables', async () => {
    const w = buildWorld();
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
    for (const section of ['summary', 'plan', 'lock', 'scorecard', 'last_winter', 'on_hand']) {
      const out = await runToolCall({
        name: 'stored_feed_budget',
        args: { intent: `budget ${section}`, section, as_of: '2026-06-15' },
        db,
      });
      expect(out.isError, section).toBe(false);
      expect(out.envelope.result.section).toBe(section);
      if (section === 'summary') {
        const direct = withZone('America/New_York', () => computeFarmPlanSummaryCore({
          farmId: w.farm1.id, rows: w.records, today: '2026-06-15', planLockReleased: true,
        }));
        expect(out.envelope.result.summary.seasonToDate.plannedKg).toBe(direct.summary.seasonToDate.plannedKg);
        expect(out.envelope.result.summary.seasonToDate.eatenKg).toBe(direct.summary.seasonToDate.eatenKg);
      }
    }

    // No plan returns plan: null (not an error)
    const noPlanWorld = buildWorld({ includePlan: false });
    const { db: dbNoPlan } = makeFakeDb({ opId: noPlanWorld.opId, tables: noPlanWorld.tables });
    const noPlanOut = await runToolCall({ name: 'stored_feed_budget', args: { intent: 'no plan', as_of: '2026-06-15' }, db: dbNoPlan });
    expect(noPlanOut.isError).toBe(false);
    expect(noPlanOut.envelope.result.plan).toBeNull();

    // Multiple farms without farm_id => validation
    const multiWorld = buildWorld({ includeSecondFarm: true });
    const { db: dbMulti } = makeFakeDb({ opId: multiWorld.opId, tables: multiWorld.tables });
    const multiOut = await runToolCall({ name: 'stored_feed_budget', args: { intent: 'multi farm', as_of: '2026-06-15' }, db: dbMulti });
    expect(multiOut.isError).toBe(true);
    expect(multiOut.envelope.error.code).toBe('validation');

    // Staged tables below stamp 45 report *-not-included
    const { db: dbOld } = makeFakeDb({ opId: w.opId, tables: w.tables, schemaVersion: 44 });
    const oldOut = await runToolCall({ name: 'stored_feed_budget', args: { intent: 'old stamp', as_of: '2026-06-15' }, db: dbOld });
    expect(oldOut.isError).toBe(false);
    expect(oldOut.envelope.result.unknown).toContain('stored-feed-plans-not-included');
    expect(oldOut.envelope.result.unknown).toContain('winter-history-not-included');
  });

  it('paddock_readiness default output is unchanged without include, and returns forage block when include: ["forage"]', async () => {
    const w = buildWorld();
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
    const baseOut = await runToolCall({
      name: 'paddock_readiness',
      args: { intent: 'readiness default', location_id: w.p1.id, as_of: '2026-06-15' },
      db,
    });
    expect(baseOut.isError).toBe(false);
    expect(baseOut.envelope.result.calc_ids).toEqual(['REC-1']);
    expect(baseOut.envelope.result.paddocks[0].forage).toBeUndefined();

    const forageOut = await runToolCall({
      name: 'paddock_readiness',
      args: { intent: 'readiness with forage', location_id: w.p1.id, as_of: '2026-06-15', include: ['forage'], forecast_date: '2026-06-22' },
      db,
    });
    expect(forageOut.isError).toBe(false);
    expect(forageOut.envelope.result.calc_ids).toEqual(CALC_IDS.paddock_readiness);
    const f = forageOut.envelope.result.paddocks[0].forage;
    expect(f.standing_dm_kg).toBeGreaterThan(0);
    expect(f.forecast.forecast_dm_kg).toBeGreaterThan(0);
    expect(f.quality).toBeTruthy();
  });
});

describe('Time-zone parity across 2026 DST days (2026-03-08 & 2026-11-01) and missing farm timezone', () => {
  it.each([
    ['spring-forward 2026-03-08', '2026-03-05', '2026-03-11', '2026-03-12'],
    ['fall-back 2026-11-01', '2026-10-29', '2026-11-04', '2026-11-05'],
  ])('matches toBe across TZ=UTC and TZ=America/New_York on %s', async (_label, startDate, endDate, asOf) => {
    const w = buildWorld({ timezone: 'America/New_York', startDate, endDate });
    const runInZone = async (tz) => {
      const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
      return inProcessZone(tz, () => runToolCall({
        name: 'paddock_nutrient_deposition',
        args: { intent: 'DST parity', location_id: w.p1.id, window_start: startDate, window_end: endDate, as_of: asOf },
        db,
      }));
    };
    const utcRes = await runInZone('UTC');
    const nyRes = await runInZone('America/New_York');
    expect(utcRes.envelope.result.paddocks[0].npk.n_kg).toBe(nyRes.envelope.result.paddocks[0].npk.n_kg);
    expect(utcRes.envelope.result.paddocks[0].npk.p_kg).toBe(nyRes.envelope.result.paddocks[0].npk.p_kg);
    expect(utcRes.envelope.result.paddocks[0].npk.k_kg).toBe(nyRes.envelope.result.paddocks[0].npk.k_kg);
    expect(utcRes.envelope.result.paddocks[0].pasture_dm_eaten.kg).toBe(nyRes.envelope.result.paddocks[0].pasture_dm_eaten.kg);
  });

  it('reports farm-timezone-not-set and falls back to UTC when operation.timezone is missing', async () => {
    const w = buildWorld({ timezone: null });
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
    const out = await runToolCall({
      name: 'paddock_nutrient_deposition',
      args: { intent: 'missing tz' },
      db,
      now: () => Date.parse('2026-06-15T02:00:00Z'),
    });
    expect(out.isError).toBe(false);
    expect(out.envelope.result.as_of).toBe('2026-06-15');
    expect(out.envelope.result.unknown).toContain('farm-timezone-not-set');
  });

  it('returns too_large over MAX_READ_ROWS instead of truncating', async () => {
    const w = buildWorld();
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables, failTooLargeTable: 'locations' });
    const out = await runToolCall({
      name: 'paddock_nutrient_deposition',
      args: { intent: 'too large test' },
      db,
    });
    expect(out.isError).toBe(true);
    expect(out.envelope.error.code).toBe('too_large');
  });
});

describe('Store-free import walk and zero rate literals in new connector handlers', () => {
  it('reaches no store.js, preferences.js, or browser units.js from named-reads.js and siblings', () => {
    const root = process.cwd();
    const entry = resolve(root, 'src/features/connector/server/named-reads.js');
    const seen = new Set();
    const queue = [entry];
    const forbidden = [];
    while (queue.length) {
      const file = queue.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/(?:import|export)[^'"]*['"](\.[^'"]+)['"]/g)) {
        const target = resolve(dirname(file), m[1]);
        if (target.endsWith('src/data/store.js') || target.endsWith('src/utils/preferences.js') || target.endsWith('src/utils/units.js')) {
          forbidden.push(`${file} -> ${target}`);
        }
        if (target.endsWith('.js')) queue.push(target);
      }
    }
    expect(forbidden).toEqual([]);
  });

  it('contains no hardcoded excretion rate literals in new connector handler modules', () => {
    const root = process.cwd();
    for (const rel of [
      'src/features/connector/server/paddock-nutrient-deposition.js',
      'src/features/connector/server/herd-intake.js',
      'src/features/connector/server/stored-feed-budget.js',
      'src/features/connector/server/window-resolve.js',
    ]) {
      const src = readFileSync(resolve(root, rel), 'utf8');
      expect(src).not.toMatch(/0\.3815|0\.0872|0\.2725|2\.291|1\.205/);
    }
  });
});
