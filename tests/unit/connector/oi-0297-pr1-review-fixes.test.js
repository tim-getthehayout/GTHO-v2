// Regression tests for the PR #785 review fixes: readiness forage fields and event/group intake parity.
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
import * as FeedCheck from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItem from '../../../src/entities/event-feed-check-item.js';
import * as Calving from '../../../src/entities/animal-calving-record.js';
import { groupDayDmi } from '../../../src/calcs/window-helpers.js';
import { eventAllocationForMetrics, eventDayDemandRows } from '../../../src/features/events/rotation-calendar/location-metrics.js';
import { convert } from '../../../src/utils/units-core.js';

const NOW = () => Date.parse('2026-06-15T12:00:00Z');
const WIN = { window_start: '2026-06-01', window_end: '2026-06-11', as_of: '2026-06-15' };

async function call(db, name, args) {
  const o = await runToolCall({ name, args, db, now: NOW });
  expect(o.isError, JSON.stringify(o.envelope?.error ?? null)).toBe(false);
  return o.envelope.result;
}

function putter(w) {
  return (key, table, mod, data) => {
    const rec = mod.create({ operationId: w.opId, ...data });
    (w.records[key] ??= []).push(rec);
    (w.tables[table] ??= []).push(mod.toSupabaseShape(rec));
    return rec;
  };
}

/** Give the fixture delivery a date, paddock and snapshots, and add a close feed check with 0.5 bale left. */
function addStoredFeed(w, { remaining = 0.5 } = {}) {
  const put = putter(w);
  const e = w.records.eventFeedEntries[0];
  Object.assign(e, {
    date: '2026-06-01', time: '09:00', locationId: w.p1.id, feedTypeId: w.records.feedTypes[0].id,
    weightPerUnitKgSnapshot: 450, dmPctSnapshot: 86, kind: 'inventory_feeding',
  });
  w.tables.event_feed_entries = w.records.eventFeedEntries.map((r) => FeedEntry.toSupabaseShape(r));
  const c = put('eventFeedChecks', 'event_feed_checks', FeedCheck, { id: uid(1, 70), eventId: w.ev.id, date: '2026-06-11', time: '08:00', isCloseReading: true });
  put('eventFeedCheckItems', 'event_feed_check_items', FeedCheckItem, {
    id: uid(1, 71), feedCheckId: c.id, locationId: w.p1.id, feedTypeId: w.records.feedTypes[0].id,
    batchId: w.records.batches[0].id, remainingQuantity: remaining, weightPerUnitKgSnapshot: 450, dmPctSnapshot: 86,
  });
}

function metricCtx(w) {
  const r = w.records;
  return {
    events: r.events, paddockWindows: r.eventPaddockWindows, groupWindows: r.eventGroupWindows,
    memberships: r.animalGroupMemberships, animals: r.animals, animalClasses: r.animalClasses,
    animalWeightRecords: r.animalWeightRecords, calvingRecords: r.animalCalvingRecords ?? [],
    animalLactationPeriods: [],
    locations: r.locations, feedEntries: r.eventFeedEntries, feedChecks: r.eventFeedChecks ?? [],
    feedCheckItems: r.eventFeedCheckItems ?? [], batches: r.batches, feedTypes: r.feedTypes,
    forageTypes: r.forageTypes, batchNutritionalProfiles: [], farmSettings: r.farmSettings[0],
    windowStart: WIN.window_start, windowEnd: WIN.window_end, today: WIN.as_of,
  };
}

/** Independent re-sum of the Locations F1 allocation over the window, optionally for one group's demand share. */
function allocationTotals(w, { eventId = null, groupId = null } = {}) {
  return withZone('America/New_York', () => inMetricsPass(() => {
    const ctx = metricCtx(w);
    const locationsById = new Map(ctx.locations.map((l) => [l.id, l]));
    const allocCtx = { ...ctx, locationsById, linkEvents: ctx.events };
    let pasture = 0;
    let stored = 0;
    for (const ev of ctx.events) {
      if (eventId && ev.id !== eventId) continue;
      if (groupId && !ctx.groupWindows.some((gw) => gw.eventId === ev.id && gw.groupId === groupId)) continue;
      const alloc = eventAllocationForMetrics(ev, allocCtx);
      for (const date of alloc.dates) {
        if (date < WIN.window_start || date > WIN.window_end) continue;
        const day = alloc.byDate.get(date);
        const pool = day.noPastureOnly ? (day.flagged || []) : day.grazing;
        if (!pool.length || (!(day.need > 0) && !(day.hay > 0))) continue;
        if (day.kind === 'unknown' && !(day.pendingCheck && !ev.dateOut)) continue;
        let share = 1;
        if (groupId) {
          const rows = eventDayDemandRows(ev.id, date, { ...allocCtx, event: ev });
          const total = rows.reduce((s, r) => s + r.need, 0);
          const mine = rows.filter((r) => r.groupWindow?.groupId === groupId).reduce((s, r) => s + r.need, 0);
          share = total > 0 ? mine / total : 0;
        }
        pasture += (day.noPastureOnly ? 0 : day.pasture) * share;
        stored += day.hay * share;
      }
    }
    return { pasture, stored };
  }));
}

describe('paddock_readiness forage block reads the observation and window fields the screens use', () => {
  function forageWorld({ cover = 60, residual = 4, areaPct = 50, rings = 400, diameterCm = 300, openEvent = true, typeResidual = 5 } = {}) {
    const w = buildWorld();
    const put = putter(w);
    w.records.forageTypes[0].minResidualHeightCm = typeResidual;
    w.tables.forage_types = w.records.forageTypes.map((f) => ForageType.toSupabaseShape(f));
    w.records.paddockObservations.length = 0;
    w.tables.paddock_observations = [];
    put('paddockObservations', 'paddock_observations', Observation, {
      id: uid(1, 80), locationId: w.p1.id, observedAt: '2026-06-12', type: 'survey', source: 'survey',
      forageHeightCm: 15, residualHeightCm: residual, forageCoverPct: cover, baleRingResidueCount: rings, forageQuality: 65,
    });
    const fs = w.records.farmSettings[0];
    fs.baleRingResidueDiameterCm = diameterCm;
    w.tables.farm_settings = [FarmSettings.toSupabaseShape(fs)];
    if (openEvent) {
      const ev2 = put('events', 'events', EventEntity, { id: uid(1, 81), farmId: w.farm1.id, type: 'graze', dateOut: null });
      put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, {
        id: uid(1, 82), eventId: ev2.id, locationId: w.p1.id, dateOpened: '2026-06-13', timeOpened: '08:00', dateClosed: null, areaPct,
      });
    }
    return w;
  }

  async function forageOf(w) {
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
    const res = await call(db, 'paddock_readiness', {
      intent: 'forage', location_id: w.p1.id, as_of: '2026-06-15', include: ['forage'], forecast_date: '2026-06-22',
    });
    return res.paddocks.find((p) => p.location_id === w.p1.id).forage;
  }

  function expected(w, { cover, residualStanding, residualForecast, areaPct }) {
    const ft = w.records.forageTypes[0];
    const areaHa = w.p1.areaHectares;
    return withZone('America/New_York', () => {
      const standing = getCalcByName('FOR-1').fn({
        forageHeightCm: 15, residualHeightCm: residualStanding, areaHectares: areaHa, areaPct, coverPct: cover, dmKgPerCmPerHa: ft.dmKgPerCmPerHa,
      });
      const forecast = getCalcByName('FOR-6').fn({
        observedAt: '2026-06-12', residualHeightCm: residualForecast, targetDate: '2026-06-22', areaHectares: areaHa,
        areaPct, coverPct: cover, dmKgPerCmPerHa: ft.dmKgPerCmPerHa, growthCmPerDay: ft.growthCmPerDay ?? 0.5,
        recoveryMinDays: 21, recoveryMaxDays: 35,
      });
      return { standing, forecast };
    });
  }

  it('uses forageCoverPct 60, the open window areaPct 50, and the residual (not standing) height for FOR-6', async () => {
    const w = forageWorld();
    const f = await forageOf(w);
    const exp = expected(w, { cover: 60, residualStanding: 5, residualForecast: 4, areaPct: 50 });
    expect(f.standing_dm_kg).toBeCloseTo(exp.standing, 9);
    expect(f.available_auds).toBeCloseTo(getCalcByName('FOR-2').fn({ availableDmKg: exp.standing, dmPerAudKg: 12 }), 9);
    expect(f.estimated_graze_days).toBeCloseTo(getCalcByName('FOR-3').fn({ availableDmKg: exp.standing, groupDmiKgPerDay: 12 }), 9);
    expect(f.forecast.forecast_dm_kg).toBeCloseTo(exp.forecast.forecastDmKg, 9);
    expect(f.capacity.dm_available_kg).toBeCloseTo(exp.forecast.forecastDmKg, 9);

    // Not the old behaviour: cover 100, areaPct 100, or FOR-6 from the 15 cm standing height.
    const full = expected(w, { cover: 100, residualStanding: 5, residualForecast: 4, areaPct: 100 });
    expect(f.standing_dm_kg).not.toBeCloseTo(full.standing, 6);
    const standingAsResidual = expected(w, { cover: 60, residualStanding: 5, residualForecast: 15, areaPct: 50 });
    expect(f.forecast.forecast_dm_kg).not.toBeCloseTo(standingAsResidual.forecast.forecastDmKg, 6);
    const fullArea = expected(w, { cover: 60, residualStanding: 5, residualForecast: 4, areaPct: 100 });
    expect(f.standing_dm_kg).not.toBeCloseTo(fullArea.standing, 6);
  });

  it('falls back to cover 80, areaPct 100 with no open window, and residual 5 when observation and forage type residuals are null', async () => {
    const w = forageWorld({ cover: null, residual: null, typeResidual: null, openEvent: false });
    const f = await forageOf(w);
    const exp = expected(w, { cover: 80, residualStanding: 5, residualForecast: 5, areaPct: 100 });
    expect(f.standing_dm_kg).toBeCloseTo(exp.standing, 9);
    expect(f.forecast.forecast_dm_kg).toBeCloseTo(exp.forecast.forecastDmKg, 9);
  });

  it('computes bale_ring_cover from baleRingResidueCount and the farm-settings diameter in feet', async () => {
    const w = forageWorld({ rings: 400, diameterCm: 300 });
    const f = await forageOf(w);
    const diameterFt = convert(300, 'length', 'toImperial') / 12;
    const acres = convert(w.p1.areaHectares, 'area', 'toImperial');
    const exp = getCalcByName('BRC-1').fn({ ringCount: 400, ringDiameterFt: diameterFt, paddockAcres: acres });
    expect(f.bale_ring_cover).not.toBeNull();
    expect(f.bale_ring_cover.computed_forage_cover_pct).toBe(exp.computedForageCoverPct);
    const wrongDiameter = getCalcByName('BRC-1').fn({ ringCount: 400, ringDiameterFt: 12, paddockAcres: acres });
    expect(exp.computedForageCoverPct).not.toBe(wrongDiameter.computedForageCoverPct);
  });
});

describe('herd_intake event and group scopes use the Locations F1 allocation and app group demand', () => {
  it('scope event: pasture DM eaten, stored DM fed and split match the paddock rows of that event', async () => {
    const w = buildWorld();
    addStoredFeed(w);
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
    const pad = await call(db, 'herd_intake', { intent: 'paddock', scope: 'paddock', ...WIN });
    const p1 = pad.items.find((i) => i.location_id === w.p1.id);
    const ev = await call(db, 'herd_intake', { intent: 'event', scope: 'event', event_id: w.ev.id, ...WIN });
    const item = ev.items[0];
    const direct = allocationTotals(w, { eventId: w.ev.id });
    expect(direct.stored).toBeGreaterThan(0);
    expect(direct.pasture).toBeGreaterThan(0);
    expect(item.pasture_dm_eaten.kg).not.toBeNull();
    expect(item.pasture_dm_eaten.kg).toBeCloseTo(direct.pasture, 9);
    expect(item.pasture_dm_eaten.kg).toBeCloseTo(p1.pasture_dm_eaten.kg, 9);
    expect(item.stored_dm_fed.kg).toBeCloseTo(direct.stored, 9);
    expect(item.stored_dm_fed.kg).toBeCloseTo(p1.stored_dm_fed.kg, 9);
    expect(item.split_pct).toEqual(p1.split_pct);
    expect(item.pasture_dm_eaten.label).toContain('Pasture DM eaten');
  });

  it('scope group: bulk lot heads, head-weighted weight, lactating mix, and intake by event group windows', async () => {
    const w = buildWorld();
    addStoredFeed(w);
    const put = putter(w);
    const r = w.records;
    // Second group on the same event: a bulk lot of 20 head at 400 kg, plus 2 cows (one lactating).
    const dairy = put('animalClasses', 'animal_classes', AnimalClass, {
      id: uid(1, 22), name: 'Dairy Cow', species: 'dairy_cattle', role: 'cow', defaultWeightKg: 600, dmiPct: 3, dmiPctLactating: 4,
    });
    const g2 = put('groups', 'groups', Group, { id: uid(1, 23), farmId: w.farm1.id, name: 'Lot B', species: 'cattle' });
    const bulk = put('animals', 'animals', Animal, { id: uid(1, 130), farmId: w.farm1.id, classId: dairy.id, tag: 'LOT', species: 'dairy_cattle', isBulk: true, bulkHeadCount: 20 });
    put('animalWeightRecords', 'animal_weight_records', AnimalWeight, { id: uid(1, 230), animalId: bulk.id, weightKg: 400, recordedAt: '2026-01-01' });
    put('animalGroupMemberships', 'animal_group_memberships', Membership, { id: uid(1, 330), groupId: g2.id, animalId: bulk.id, dateJoined: '2026-01-01' });
    const cows = [];
    for (let i = 0; i < 2; i++) {
      const a = put('animals', 'animals', Animal, { id: uid(1, 131 + i), farmId: w.farm1.id, classId: dairy.id, tag: `D${i}`, species: 'dairy_cattle' });
      cows.push(a);
      put('animalWeightRecords', 'animal_weight_records', AnimalWeight, { id: uid(1, 231 + i), animalId: a.id, weightKg: 600, recordedAt: '2026-01-01' });
      put('animalGroupMemberships', 'animal_group_memberships', Membership, { id: uid(1, 331 + i), groupId: g2.id, animalId: a.id, dateJoined: '2026-01-01' });
    }
    // Lactating status comes from calving records (lactationStatusOn): cows[0] calved and is not dried off.
    put('animalCalvingRecords', 'animal_calving_records', Calving, {
      id: uid(1, 90), damId: cows[0].id, calvedAt: '2026-03-01T12:00:00Z', stillbirth: false,
    });
    put('eventGroupWindows', 'event_group_windows', GroupWindow, {
      id: uid(1, 33), eventId: w.ev.id, groupId: g2.id, dateJoined: '2026-06-01', timeJoined: '08:00', dateLeft: '2026-06-11', timeLeft: '08:00', headCount: 22, avgWeightKg: 418.18,
    });
    // Give the event a second paddock so both groups graze the same event.
    const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
    const grp = await call(db, 'herd_intake', { intent: 'group', scope: 'group', ...WIN });
    const rowB = grp.items.find((i) => i.group_id === g2.id);
    const rowA = grp.items.find((i) => i.group_id === w.grp.id);

    // Both group windows left on 2026-06-11, so the demand is the group's live member demand.
    const gwB = { id: 'live-b', groupId: g2.id, dateLeft: null };
    const appDemand = withZone('America/New_York', () => groupDayDmi(gwB, WIN.window_end, {
      memberships: r.animalGroupMemberships, animals: r.animals,
      animalClasses: Object.fromEntries(r.animalClasses.map((c) => [c.id, c])),
      animalWeightRecords: r.animalWeightRecords, calvingRecords: r.animalCalvingRecords ?? [], animalLactationPeriods: [],
    }));
    expect(appDemand.head).toBe(22);
    expect(rowB.head_count).toBe(22);
    expect(rowB.avg_weight_kg).toBeCloseTo(appDemand.avgWeightKg, 9);
    // A bulk lot's weight record is the lot total (400 kg for 20 head), so the head-weighted
    // average is (400 + 600 + 600) / 22, not the plain mean over animal rows.
    expect(rowB.avg_weight_kg).toBeCloseTo((400 + 600 + 600) / 22, 9);
    expect(rowB.avg_weight_kg).not.toBeCloseTo((400 + 600 + 600) / 3, 6);
    expect(rowB.demand_dm.kg_per_day).toBeCloseTo(appDemand.kg, 9);
    // Lactating cow raises the mix above the dry 3 %.
    expect(appDemand.dmiPct).toBeGreaterThan(3);

    for (const [row, gid] of [[rowA, w.grp.id], [rowB, g2.id]]) {
      const direct = allocationTotals(w, { groupId: gid });
      expect(direct.pasture).toBeGreaterThan(0);
      expect(direct.stored).toBeGreaterThan(0);
      expect(row.pasture_dm_eaten.kg).toBeCloseTo(direct.pasture, 9);
      expect(row.stored_dm_fed.kg).toBeCloseTo(direct.stored, 9);
      expect(row.pasture_dm_eaten.label).toContain('Pasture DM eaten');
    }
    const ev = await call(db, 'herd_intake', { intent: 'event', scope: 'event', event_id: w.ev.id, ...WIN });
    expect(rowA.pasture_dm_eaten.kg + rowB.pasture_dm_eaten.kg).toBeCloseTo(ev.items[0].pasture_dm_eaten.kg, 9);
    expect(rowA.stored_dm_fed.kg + rowB.stored_dm_fed.kg).toBeCloseTo(ev.items[0].stored_dm_fed.kg, 9);
    expect(rowA.pasture_dm_eaten.kg).not.toBeCloseTo(rowB.pasture_dm_eaten.kg, 6);
  });

  it('gives the same event and group figures across both 2026 DST change days', async () => {
    for (const [start, end, asOf] of [['2026-03-05', '2026-03-12', '2026-03-15'], ['2026-10-29', '2026-11-05', '2026-11-08']]) {
      const w = buildWorld({ startDate: start, endDate: end });
      addStoredFeed(w);
      const { db } = makeFakeDb({ opId: w.opId, tables: w.tables });
      const win = { window_start: start, window_end: end, as_of: asOf };
      const ev = await call(db, 'herd_intake', { intent: 'event', scope: 'event', event_id: w.ev.id, ...win });
      const gr = await call(db, 'herd_intake', { intent: 'group', scope: 'group', group_id: w.grp.id, ...win });
      const pad = await call(db, 'herd_intake', { intent: 'paddock', scope: 'paddock', ...win });
      const p1 = pad.items.find((i) => i.location_id === w.p1.id);
      expect(ev.items[0].pasture_dm_eaten.kg, start).toBeCloseTo(p1.pasture_dm_eaten.kg, 9);
      expect(gr.items[0].pasture_dm_eaten.kg, start).toBeCloseTo(ev.items[0].pasture_dm_eaten.kg, 9);
      expect(gr.items[0].stored_dm_fed.kg, start).toBeCloseTo(ev.items[0].stored_dm_fed.kg, 9);
    }
  });
});
