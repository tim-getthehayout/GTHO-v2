/**
 * @file OI-0347 — connector paddock_imported_fertility perf: a whole-farm call computes each
 * event's allocation at most once, and returns exactly what the unmemoized per-paddock calc returns.
 * Synthetic ids only; DB rows are the entities' own toSupabaseShape output (as named-reads.test.js).
 */
import { describe, it, expect, vi } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import * as LM from '../../../src/features/events/rotation-calendar/location-metrics.js';
import { computeImportedFertility, computeImportedFertilityMap } from '../../../src/calcs/imported-fertility.js';
import { withZone } from '../../../src/calcs/primitives/time.js';
import { inMetricsPass, metricsPassActive } from '../../../src/calcs/metrics-memo.js';
import * as Operation from '../../../src/entities/operation.js';
import * as Farm from '../../../src/entities/farm.js';
import * as Location from '../../../src/entities/location.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindow from '../../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../../src/entities/event-group-window.js';
import * as Group from '../../../src/entities/group.js';
import * as FeedType from '../../../src/entities/feed-type.js';
import * as Batch from '../../../src/entities/batch.js';
import * as FeedEntry from '../../../src/entities/event-feed-entry.js';
import * as FeedCheck from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItem from '../../../src/entities/event-feed-check-item.js';
import * as Membership from '../../../src/entities/animal-group-membership.js';
import * as Animal from '../../../src/entities/animal.js';
import * as AnimalClass from '../../../src/entities/animal-class.js';
import * as Weight from '../../../src/entities/animal-weight-record.js';
import * as FarmSetting from '../../../src/entities/farm-setting.js';

const NOW_MS = Date.parse('2026-12-05T17:00:00Z');
const TODAY = '2026-12-05';
const START = '2025-12-05';
const uid = (n) => `00000000-0000-4000-8000-0000007${String(n).padStart(5, '0')}`;
const shift = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Prod-sized synthetic farm: 38 paddocks, 60 closed rotation events plus one open 11-paddock event, 80 animals. */
function buildProdFarm({ paddocks = 38, events = 60 } = {}) {
  const op = uid(1);
  const tables = {};
  const records = {};
  let seq = 100;
  const put = (key, table, mod, data) => {
    const rec = mod.create({ id: uid(seq++), operationId: op, ...data });
    (records[key] ??= []).push(rec);
    (tables[table] ??= []).push(mod.toSupabaseShape(rec));
    return rec;
  };
  const operation = Operation.create({ id: op, name: 'Prod-sized farm', unitSystem: 'imperial', timezone: 'America/New_York' });
  records.operations = [operation];
  tables.operations = [{ ...Operation.toSupabaseShape(operation), schema_version: 69 }];
  const farm = put('farms', 'farms', Farm, { id: uid(2), name: 'Home' });
  const base = { farmId: farm.id };
  put('farmSettings', 'farm_settings', FarmSetting, { id: uid(3), ...base });
  const locs = [];
  for (let i = 0; i < paddocks; i++) {
    locs.push(put('locations', 'locations', Location, { ...base, name: `P${i}`, type: 'land', landUse: i % 9 === 8 ? 'mixed_use' : 'pasture', areaHectares: 1 + (i % 6) * 0.7 }));
  }
  const hay = put('feedTypes', 'feed_types', FeedType, { id: uid(40), name: 'Hay', category: 'hay', unit: 'bale', dmPct: 85, defaultWeightKg: 500 });
  const lot = put('batches', 'batches', Batch, { id: uid(41), feedTypeId: hay.id, name: 'Hay lot', quantity: 500, remaining: 200, unit: 'bale', weightPerUnitKg: 500, dmPct: 85 });
  const cow = put('animalClasses', 'animal_classes', AnimalClass, { id: uid(50), name: 'Cow', species: 'cattle', role: 'cow', defaultWeightKg: 550 });
  const calf = put('animalClasses', 'animal_classes', AnimalClass, { id: uid(51), name: 'Calf', species: 'cattle', role: 'calf', defaultWeightKg: 200 });
  const g1 = put('groups', 'groups', Group, { id: uid(30), name: 'Cows' });
  const g2 = put('groups', 'groups', Group, { id: uid(31), name: 'Pairs' });
  for (let i = 0; i < 80; i++) {
    const a = put('animals', 'animals', Animal, { ...base, classId: i < 50 ? cow.id : calf.id, sex: 'female', active: true, tagNum: `T${i}` });
    put('animalGroupMemberships', 'animal_group_memberships', Membership, { animalId: a.id, groupId: i < 50 ? g1.id : g2.id, dateJoined: '2025-06-01', dateLeft: null });
    if (i % 3 !== 2) {
      put('animalWeightRecords', 'animal_weight_records', Weight, { ...base, animalId: a.id, weightKg: 280 + i * 4, recordedAt: '2026-03-10T14:00:00Z' });
      put('animalWeightRecords', 'animal_weight_records', Weight, { ...base, animalId: a.id, weightKg: 300 + i * 4, recordedAt: '2026-09-10T14:00:00Z' });
    }
  }
  let start = '2025-12-06';
  for (let e = 0; e < events; e++) {
    const close = shift(start, 4 + (e % 3));
    const ev = put('events', 'events', EventEntity, { ...base, type: 'graze', dateOut: close, timeOut: e % 2 ? '09:00' : null });
    const n = 1 + (e % 3);
    const pads = [];
    for (let k = 0; k < n; k++) pads.push(locs[(e * 2 + k) % paddocks]);
    pads.forEach((l, k) => put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, {
      eventId: ev.id, locationId: l.id, dateOpened: start, timeOpened: e % 2 ? '10:00' : null, dateClosed: close,
      areaPct: n > 1 ? 50 + k * 10 : 100, noPasture: e % 11 === 10 && k === 0,
    }));
    put('eventGroupWindows', 'event_group_windows', GroupWindow, { eventId: ev.id, groupId: g1.id, dateJoined: start, dateLeft: close, headCount: 50, avgWeightKg: 520 });
    if (e % 3 === 0) put('eventGroupWindows', 'event_group_windows', GroupWindow, { eventId: ev.id, groupId: g2.id, dateJoined: shift(start, 1), dateLeft: close, headCount: 30, avgWeightKg: 210 });
    if (e % 4 === 1 || e % 4 === 2) {
      put('eventFeedEntries', 'event_feed_entries', FeedEntry, { eventId: ev.id, batchId: lot.id, locationId: pads[0].id, date: start, time: '08:00', quantity: 6, entryType: 'delivery' });
    }
    if (e % 4 === 1) {
      const fc = put('eventFeedChecks', 'event_feed_checks', FeedCheck, { eventId: ev.id, date: close, time: '08:00', isCloseReading: true });
      put('eventFeedCheckItems', 'event_feed_check_items', FeedCheckItem, { feedCheckId: fc.id, locationId: pads[0].id, batchId: lot.id, remainingQuantity: 1, feedTypeId: hay.id, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85 });
    }
    start = close;
  }
  const open = put('events', 'events', EventEntity, { ...base, type: 'graze', dateOut: null });
  for (let k = 0; k < 11; k++) put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, { eventId: open.id, locationId: locs[(20 + k) % paddocks].id, dateOpened: k < 6 ? '2026-11-20' : '2026-11-28', dateClosed: null, areaPct: 100, noPasture: k === 10 });
  put('eventGroupWindows', 'event_group_windows', GroupWindow, { eventId: open.id, groupId: g1.id, dateJoined: '2026-11-20', dateLeft: null, headCount: 50, avgWeightKg: 520 });
  put('eventFeedEntries', 'event_feed_entries', FeedEntry, { eventId: open.id, batchId: lot.id, locationId: locs[21 % paddocks].id, date: '2026-11-25', time: '08:00', quantity: 8, entryType: 'delivery' });
  return { op, tables, records };
}

function createDb(world) {
  const tables = world.tables;
  const begin = {
    call_id: uid(77), allowed: true, refusal: null,
    farm: { operation_id: world.op, operation_name: 'Prod-sized farm', farms: [] },
    connection: { id: uid(90), kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', access_level: 'look_only' },
    onboarding_session: null, schema_version: 69,
  };
  return {
    actorUserId: uid(66),
    async rpc(name) { return name === 'connector_begin_call' ? begin : null; },
    async select(table, params) {
      let rows = tables[table] ?? [];
      const filter = params.get('operation_id') ?? params.get('id');
      if (filter?.startsWith('eq.')) { const want = filter.slice(3); rows = rows.filter((r) => (table === 'operations' ? r.id : r.operation_id) === want); }
      const limit = Number(params.get('limit'));
      const offset = Number(params.get('offset') || 0);
      return rows.slice(offset, offset + limit);
    },
  };
}

const wholeFarm = async (w, args = {}) => {
  const out = await runToolCall({ name: 'paddock_imported_fertility', args: { intent: 'test', ...args }, db: createDb(w), now: () => NOW_MS });
  expect(out.isError, JSON.stringify(out.envelope.error)).toBe(false);
  return out.envelope.result;
};

/** The unmemoized reference: each paddock computed on its own, outside any metrics pass. */
function unmemoized(w) {
  const r = w.records;
  const list = r.locations.filter((l) => !l.archived);
  expect(metricsPassActive()).toBe(false);
  return withZone('America/New_York', () => list.map((loc) => computeImportedFertility(loc, {
    events: r.events, paddockWindows: r.eventPaddockWindows, groupWindows: r.eventGroupWindows,
    memberships: r.animalGroupMemberships, animals: r.animals, animalClasses: r.animalClasses,
    animalWeightRecords: r.animalWeightRecords ?? [], calvingRecords: [], animalLactationPeriods: [],
    locations: r.locations, groups: r.groups,
    feedEntries: r.eventFeedEntries, feedChecks: r.eventFeedChecks ?? [], feedCheckItems: r.eventFeedCheckItems ?? [],
    batches: r.batches, feedTypes: r.feedTypes, forageTypes: [], batchNutritionalProfiles: [],
    windowStart: START, windowEnd: TODAY, today: TODAY,
  })));
}

describe('OI-0347 connector paddock_imported_fertility perf', () => {
  it('computes eventAllocationForMetrics at most once per event on a whole-farm call', async () => {
    const w = buildProdFarm();
    const spy = vi.spyOn(LM, 'eventAllocationForMetrics');
    try {
      const res = await wholeFarm(w);
      expect(res.paddocks).toHaveLength(38);
      const per = new Map();
      for (const c of spy.mock.calls) per.set(c[0].id, (per.get(c[0].id) || 0) + 1);
      expect(per.size).toBeGreaterThan(10);
      expect(Math.max(...per.values())).toBe(1);
      expect(spy.mock.calls.length).toBe(per.size);
    } finally {
      spy.mockRestore();
    }
  }, 60000);

  it('returns exactly the unmemoized per-paddock result (no output change)', async () => {
    const w = buildProdFarm();
    const res = await wholeFarm(w);
    const ref = unmemoized(w);
    const byId = new Map(ref.map((row) => [row.locationId, row]));
    expect(res.start).toBe(START);
    expect(res.end).toBe(TODAY);
    let compared = 0;
    for (const p of res.paddocks) {
      const d = byId.get(p.location_id);
      expect(d).toBeTruthy();
      const eligible = !!d.eligible;
      if (!eligible) continue;
      compared += 1;
      const known = !d.unknown;
      const dash = !!d.residualDash;
      const ha = d.hasArea ? Number(d.areaHectares) : null;
      expect({
        status: p.status, area: p.area_hectares,
        n: p.imported_n_kg, pp: p.imported_p_kg, k: p.imported_k_kg, npk: p.imported_npk_kg, perHa: p.imported_npk_per_ha,
        rn: p.residual_n_kg, rp: p.residual_p_kg, rk: p.residual_k_kg, rnpk: p.residual_npk_kg, rperHa: p.residual_npk_per_ha,
        tn: p.total_n_kg, tp: p.total_p_kg, tk: p.total_k_kg, tnpk: p.total_npk_kg, tperHa: p.total_npk_per_ha,
        stored: p.stored_pct_of_dmi, bale: p.bale_days, leftover: p.leftover_npk_kg, partial: p.partial, check: p.feed_check_needed,
        rsrc: p.residual_source, rskip: p.residual_skipped,
      }).toEqual({
        status: d.unknown ? 'unknown' : (d.hasArea ? 'known' : 'noAcreage'), area: ha,
        n: known ? d.importedNKg : null, pp: known ? d.importedPKg : null, k: known ? d.importedKKg : null,
        npk: known ? d.importedNpkKg : null, perHa: known && d.hasArea ? d.importedNpkPerHa : null,
        rn: dash ? null : d.residualNKg, rp: dash ? null : d.residualPKg, rk: dash ? null : d.residualKKg, rnpk: dash ? null : d.residualNpkKg,
        rperHa: !dash && d.hasArea && d.residualNpkKg != null ? d.residualNpkKg / Number(d.areaHectares) : null,
        tn: known ? d.totalNKg : null, tp: known ? d.totalPKg : null, tk: known ? d.totalKKg : null,
        tnpk: known ? d.totalNpkKg : null, tperHa: known && d.hasArea ? d.totalNpkPerHa : null,
        stored: d.storedPctOfDmi ?? null, bale: d.baleDays ?? 0, leftover: d.leftoverNpkKg ?? null, partial: !!d.partial, check: !!d.feedCheckNeeded,
        rsrc: d.residualSource || 'none', rskip: d.residualSkipped ?? 0,
      });
    }
    expect(compared).toBe(38);
    // The fixture exercises real values, partial/unknown states are allowed but some rows carry imported fertility.
    expect(res.paddocks.some((p) => p.imported_npk_kg > 0)).toBe(true);
    expect(res.paddocks.some((p) => p.residual_npk_kg > 0)).toBe(true);
  }, 60000);

  const ctxOfRecords = (r) => ({
    events: r.events, paddockWindows: r.eventPaddockWindows, groupWindows: r.eventGroupWindows,
    memberships: r.animalGroupMemberships, animals: r.animals, animalClasses: r.animalClasses,
    animalWeightRecords: r.animalWeightRecords ?? [], calvingRecords: [], animalLactationPeriods: [],
    locations: r.locations, groups: r.groups,
    feedEntries: r.eventFeedEntries, feedChecks: r.eventFeedChecks ?? [], feedCheckItems: r.eventFeedCheckItems ?? [],
    batches: r.batches, feedTypes: r.feedTypes, forageTypes: [], batchNutritionalProfiles: [],
  });

  /** Map rows without status, bin and the map-only shade fields. */
  const shadeFree = ({ status, bin, shadeV, shadeT, ...rest }) => rest;
  const plainRows = (map) => [...map.byLocation.values()].map(shadeFree);

  const checkMapSharesAndMatches = (w, wrap) => {
    const r = w.records;
    const list = r.locations.filter((l) => !l.archived);
    const ctx = ctxOfRecords(r);
    const spy = vi.spyOn(LM, 'eventAllocationForMetrics');
    try {
      const map = withZone('America/New_York', () => wrap(() => computeImportedFertilityMap(list, ctx, { windowStart: START, windowEnd: TODAY, today: TODAY })));
      const per = new Map();
      for (const c of spy.mock.calls) per.set(c[0].id, (per.get(c[0].id) || 0) + 1);
      expect(Math.max(...per.values())).toBe(1);
      const ref = unmemoized(w);
      for (const row of ref) {
        const m = map.byLocation.get(row.locationId);
        expect(shadeFree(m)).toEqual(shadeFree(row));
      }
    } finally {
      spy.mockRestore();
    }
  };

  it('computeImportedFertilityMap shares allocations across paddocks and matches per-paddock results', () => {
    checkMapSharesAndMatches(buildProdFarm(), (fn) => fn());
  }, 60000);

  it('computeImportedFertilityMap shares allocations and matches per-paddock results inside a metrics pass', () => {
    checkMapSharesAndMatches(buildProdFarm(), (fn) => inMetricsPass(fn));
    expect(metricsPassActive()).toBe(false);
  }, 60000);

  it('the connector runs the whole-farm call inside a metrics pass, and closes it afterwards', async () => {
    const w = buildProdFarm();
    const real = LM.eventAllocationForMetrics;
    const seen = [];
    const spy = vi.spyOn(LM, 'eventAllocationForMetrics').mockImplementation((...a) => { seen.push(metricsPassActive()); return real(...a); });
    try {
      await wholeFarm(w);
      expect(seen.length).toBeGreaterThan(10);
      expect(seen.every(Boolean)).toBe(true);
      expect(metricsPassActive()).toBe(false);
    } finally {
      spy.mockRestore();
    }
  }, 60000);

  it('no stale leak: a second map call on changed data matches its own unmemoized reference', () => {
    // Smaller slice of the same fixture (Design ruling, CI timeout): still several events and paddocks.
    const w = buildProdFarm({ paddocks: 12, events: 10 });
    const list = w.records.locations.filter((l) => !l.archived);
    const win = { windowStart: START, windowEnd: TODAY, today: TODAY };
    const runMap = () => withZone('America/New_York', () => computeImportedFertilityMap(list, ctxOfRecords(w.records), win));

    const first = plainRows(runMap());
    expect(first).toEqual(unmemoized(w).map(shadeFree));

    // Change the data in between: double every delivered hay quantity and every animal weight.
    w.records.eventFeedEntries = w.records.eventFeedEntries.map((e) => ({ ...e, quantity: e.quantity * 2 }));
    w.records.animalWeightRecords = w.records.animalWeightRecords.map((x) => ({ ...x, weightKg: x.weightKg * 1.5 }));

    const second = plainRows(runMap());
    const secondRef = unmemoized(w);
    expect(w.records.events.length).toBeGreaterThan(1);
    expect(new Set(w.records.eventPaddockWindows.map((pw) => pw.locationId)).size).toBeGreaterThan(1);
    expect(second).toEqual(secondRef.map(shadeFree));
    expect(second).not.toEqual(first);
  }, 20000);
});
