/**
 * @file #437 PR C2 P3b (#558) — T11 calc reads, plus the C2 re-runs of T13 (two-assistant isolation)
 * and T19 (look-only matrix) that include the six named reads.
 * Brief: BOT_CONNECTOR_PR_C_2026-12-04.md §5 and §8. Synthetic ids only; DB rows are the entities'
 * own toSupabaseShape output, so the reads run the same fromSupabaseShape the app uses.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { NAMED_READ_NAMES, NAMED_READ_DEFS, buildEventOutlookContext } from '../../../src/features/connector/server/named-reads.js';
import { MAX_READ_ROWS, READ_TABLES } from '../../../src/features/connector/server/read-rows.js';
import { TABLE_COLUMNS } from '../../../src/features/connector/table-catalog.js';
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
import * as Membership from '../../../src/entities/animal-group-membership.js';
import * as Animal from '../../../src/entities/animal.js';
import * as AnimalClass from '../../../src/entities/animal-class.js';
import * as FarmSetting from '../../../src/entities/farm-setting.js';
import * as BatchLocationBalance from '../../../src/entities/batch-location-balance.js';
import { TOOL_VERSION } from '../../../src/features/connector/server/config.js';
import { computeOnHandDm } from '../../../src/calcs/stored-forage-forecast.js';
import { computeReadiness } from '../../../src/features/events/rotation-calendar/readiness.js';
import { projectEventFeedDays } from '../../../src/calcs/event-feed-days.js';
import { getCalcByName } from '../../../src/utils/calc-registry.js';
import * as store from '../../../src/data/store.js';
import { buildDmi8ChartContext } from '../../../src/features/events/dmi-chart-context.js';
import { isLactationPeriodsReleased } from '../../../src/data/schema-release.js';
import { computeImportedFertilityMap } from '../../../src/calcs/imported-fertility.js';
import { withZone } from '../../../src/calcs/primitives/time.js';
import * as Period from '../../../src/entities/animal-lactation-period.js';

// 2026-12-05 12:00 PM ET
const NOW_MS = Date.parse('2026-12-05T17:00:00Z');
const TODAY = '2026-12-05';

const uid = (farm, n) => `00000000-0000-4000-8000-000000${farm}${String(n).padStart(5, '0')}`;
const bulkId = (i) => `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`;

/** One farm's rows: entity records (camelCase) and DB rows (toSupabaseShape). */
function buildWorld(f, { metric = false, timezone = 'America/New_York', withUnknownBatch = true } = {}) {
  const op = uid(f, 1);
  const world = { op, records: {}, tables: {} };
  const put = (key, table, mod, data) => {
    const record = mod.create({ operationId: op, ...data });
    (world.records[key] ??= []).push(record);
    (world.tables[table] ??= []).push(mod.toSupabaseShape(record));
    return record;
  };
  const operation = Operation.create({ id: op, name: `Farm ${f}`, unitSystem: metric ? 'metric' : 'imperial', timezone });
  world.records.operations = [operation];
  world.tables.operations = [{ ...Operation.toSupabaseShape(operation), schema_version: 64 }];
  const farm = put('farms', 'farms', Farm, { id: uid(f, 2), name: 'Home' });
  const base = { farmId: farm.id };
  world.north = put('locations', 'locations', Location, { id: uid(f, 10), ...base, name: 'North', type: 'land', landUse: 'pasture', areaHectares: 4 });
  world.south = put('locations', 'locations', Location, { id: uid(f, 11), ...base, name: 'South', type: 'land', landUse: 'pasture', areaHectares: 3 });
  world.corral = put('locations', 'locations', Location, { id: uid(f, 12), ...base, name: 'Corral', type: 'confinement' });
  put('farmSettings', 'farm_settings', FarmSetting, { id: uid(f, 3), ...base });
  // A closed graze on North, so it has a readiness window; South was never grazed.
  world.closedEvent = put('events', 'events', EventEntity, { id: uid(f, 20), ...base, type: 'graze', dateOut: '2026-10-10' });
  put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, {
    id: uid(f, 21), eventId: world.closedEvent.id, locationId: world.north.id, dateOpened: '2026-10-01', dateClosed: '2026-10-10',
  });
  // An open confinement event with 22 head at 500 kg and two bales delivered today.
  world.openEvent = put('events', 'events', EventEntity, { id: uid(f, 22), ...base, type: 'graze', dateOut: null });
  put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, {
    id: uid(f, 23), eventId: world.openEvent.id, locationId: world.corral.id, dateOpened: TODAY,
  });
  const group = put('groups', 'groups', Group, { id: uid(f, 30), name: 'Herd' });
  put('eventGroupWindows', 'event_group_windows', GroupWindow, {
    id: uid(f, 31), eventId: world.openEvent.id, groupId: group.id, dateJoined: TODAY, headCount: 22, avgWeightKg: 500,
  });
  const hay = put('feedTypes', 'feed_types', FeedType, { id: uid(f, 40), name: 'Hay', category: 'hay', unit: 'bale', dmPct: 85, defaultWeightKg: 500 });
  world.knownBatch = put('batches', 'batches', Batch, {
    id: uid(f, 41), feedTypeId: hay.id, name: 'Hay lot', quantity: 20, remaining: 20, unit: 'bale', weightPerUnitKg: 500, dmPct: 85,
  });
  put('eventFeedEntries', 'event_feed_entries', FeedEntry, {
    id: uid(f, 42), eventId: world.openEvent.id, batchId: world.knownBatch.id, locationId: world.corral.id,
    date: TODAY, time: '08:00', quantity: 2, entryType: 'delivery',
  });
  if (withUnknownBatch) {
    const mystery = put('feedTypes', 'feed_types', FeedType, { id: uid(f, 43), name: 'Mystery feed', category: 'other', unit: 'bale' });
    world.unknownBatch = put('batches', 'batches', Batch, {
      id: uid(f, 44), feedTypeId: mystery.id, name: 'Unweighed bales', quantity: 5, remaining: 5, unit: 'bale',
    });
  }
  const cow = put('animalClasses', 'animal_classes', AnimalClass, { id: uid(f, 50), name: 'Cow', species: 'cattle', role: 'cow', defaultWeightKg: 550 });
  world.openCow = put('animals', 'animals', Animal, { id: uid(f, 51), classId: cow.id, sex: 'female', active: true, confirmedBred: false, tagNum: `A${f}` });
  world.bredCow = put('animals', 'animals', Animal, { id: uid(f, 52), classId: cow.id, sex: 'female', active: true, confirmedBred: true, tagNum: `B${f}` });
  // The 22 head are one bulk record, live in the herd, so DMI-8 sees real demand.
  const herd = put('animals', 'animals', Animal, { id: uid(f, 53), classId: cow.id, sex: 'female', active: false, isBulk: true, bulkHeadCount: 22, tagNum: `H${f}` });
  put('animalGroupMemberships', 'animal_group_memberships', Membership, { id: uid(f, 54), animalId: herd.id, groupId: group.id, dateJoined: TODAY });
  return world;
}

/** A PostgREST stand-in. `leaky` ignores the operation filter, to prove the second fence. */
function createDb(world, { leaky = false, level = 'can_save', extraTables = {}, connection = uid(world.op.at(-6), 90), others = [], failTables = {}, gapFails = false } = {}) {
  const tables = { ...world.tables, ...extraTables };
  for (const other of others) for (const [t, rows] of Object.entries(other.tables)) tables[t] = [...(tables[t] ?? []), ...rows];
  const calls = { rpc: [], select: [] };
  const begin = {
    call_id: uid(0, 77), allowed: true, refusal: null,
    farm: { operation_id: world.op, operation_name: 'Test Farm', farms: [] },
    connection: { id: connection, kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', access_level: level },
    onboarding_session: null, schema_version: 64,
  };
  return {
    actorUserId: uid(0, 66),
    calls,
    async rpc(name, args) {
      calls.rpc.push({ name, args });
      if (name === 'connector_begin_call') return begin;
      if (name === 'connector_log_gap' && gapFails) throw new Error('gap log failed');
      return null;
    },
    async select(table, params) {
      calls.select.push({ table, params: params.toString() });
      if (failTables[table]) throw failTables[table];
      let rows = tables[table] ?? [];
      const filter = params.get('operation_id') ?? params.get('id');
      if (!leaky && filter?.startsWith('eq.')) {
        const want = filter.slice(3);
        rows = rows.filter((r) => (table === 'operations' ? r.id : r.operation_id) === want);
      }
      const limit = Number(params.get('limit'));
      const offset = Number(params.get('offset') || 0);
      return rows.slice(offset, offset + limit);
    },
  };
}

const call = (db, name, args = {}, now = () => NOW_MS) => runToolCall({ name, args: { intent: 'test', ...args }, db, now });
const resultOf = async (db, name, args, now) => {
  const out = await call(db, name, args, now);
  expect(out.isError, JSON.stringify(out.envelope.error)).toBe(false);
  return out.envelope.result;
};
const errorOf = async (db, name, args, now) => {
  const out = await call(db, name, args, now);
  expect(out.isError).toBe(true);
  return out.envelope.error;
};

const A = buildWorld(1);
const B = buildWorld(2, { metric: true });

const ARGS = {
  animal_reproductive_evidence: (w) => ({ animal_id: w.openCow.id }),
  open_animal_set: () => ({}),
  paddock_grazing_evidence: (w) => ({ location_id: w.north.id }),
  paddock_readiness: () => ({}),
  feed_inventory: () => ({}),
  event_feed_outlook: () => ({}),
};

describe('T11 the six named reads: shape', () => {
  it('registers exactly the six farm reads, then calc_catalog (OI-0297, no farm rows: see calc-catalog-tool.test.js)', () => {
    expect([...NAMED_READ_NAMES]).toEqual([...Object.keys(ARGS), 'calc_catalog', 'paddock_imported_fertility', 'paddock_nutrient_deposition', 'herd_intake', 'stored_feed_budget', 'group_metrics', 'farm_costs', 'milk_summary', 'paddock_fertility_response', 'hay_harvested_by_field']);
  });

  it.each(Object.keys(ARGS))('%s carries as_of, calc_ids, unknown, unit_system and display; the envelope names the farm', async (name) => {
    const db = createDb(A);
    const out = await call(db, name, ARGS[name](A));
    expect(out.isError).toBe(false);
    const r = out.envelope.result;
    expect(r.as_of).toBe(TODAY);
    expect(Array.isArray(r.calc_ids)).toBe(true);
    expect(Array.isArray(r.unknown)).toBe(true);
    expect(r.unit_system).toBe('imperial');
    expect(out.envelope.farm.operation_id).toBe(A.op);
    expect(JSON.stringify(r)).toMatch(/display/);
  });

  it('every call is begun and finished like any other tool call', async () => {
    const db = createDb(A);
    await call(db, 'feed_inventory');
    expect(db.calls.rpc.map((c) => c.name)).toEqual(['connector_begin_call', 'connector_finish_call']);
    expect(db.calls.rpc[0].args.p_tool).toBe('feed_inventory');
    expect(db.calls.rpc[1].args.p_status).toBe('ok');
  });

  it('the row loader reads only offered tables, animal_lactation_periods included (catalog 63)', () => {
    expect(READ_TABLES.animalLactationPeriods).toBe('animal_lactation_periods');
    expect(TABLE_COLUMNS).toHaveProperty('animal_lactation_periods');
    for (const [entity, table] of Object.entries(READ_TABLES)) {
      expect(TABLE_COLUMNS[table], entity).toBeTruthy();
      if (table !== 'operations') expect(TABLE_COLUMNS[table].some(([c]) => c === 'operation_id'), table).toBe(true);
    }
  });
});

describe('T11 one farm only (two farms, two bots, and a leaky database)', () => {
  const both = (w, other) => [createDb(w, { others: [other] }), createDb(w, { others: [other], leaky: true })];

  it.each([false, true])('open_animal_set and paddock_readiness show only the bot\'s farm (leaky=%s)', async (leaky) => {
    const db = createDb(A, { others: [B], leaky });
    const open = await resultOf(db, 'open_animal_set');
    expect(open.animals.map((a) => a.id)).toEqual([A.openCow.id]);
    expect(open.head_count).toBe(1);
    const ready = await resultOf(db, 'paddock_readiness');
    expect(ready.paddocks.map((p) => p.location_id).sort()).toEqual([A.north.id, A.south.id].sort());
    expect(JSON.stringify(ready)).not.toContain(B.north.id);
    const inv = await resultOf(db, 'feed_inventory');
    expect(inv.batches.map((b) => b.batch_id).sort()).toEqual([A.knownBatch.id, A.unknownBatch.id].sort());
    const outlook = await resultOf(db, 'event_feed_outlook');
    expect(outlook.events.map((e) => e.event_id)).toEqual([A.openEvent.id]);
  });

  it('another farm\'s ids are not found by id, whichever farm the bot belongs to', async () => {
    for (const db of both(A, B)) {
      const animal = await resultOf(db, 'animal_reproductive_evidence', { animal_id: B.openCow.id });
      expect(animal.animal).toBeNull();
      expect(animal.unknown).toEqual(['animal-not-found']);
      const paddock = await resultOf(db, 'paddock_grazing_evidence', { location_id: B.north.id });
      expect(paddock.location).toBeNull();
      expect(paddock.unknown).toEqual(['paddock-not-found']);
      expect((await errorOf(db, 'paddock_readiness', { location_id: B.north.id })).code).toBe('not_found');
      expect((await errorOf(db, 'event_feed_outlook', { event_id: B.openEvent.id })).code).toBe('not_found');
    }
  });

  it('paddock_imported_fertility: another farm\'s location_id is not found, and farm B\'s paddocks never appear in farm A\'s list (leaky db too)', async () => {
    for (const db of both(A, B)) {
      expect((await errorOf(db, 'paddock_imported_fertility', { location_id: B.north.id })).code).toBe('not_found');
      expect((await errorOf(db, 'paddock_imported_fertility', { location_id: B.south.id })).code).toBe('not_found');
    }
    for (const db of both(B, A)) {
      expect((await errorOf(db, 'paddock_imported_fertility', { location_id: A.north.id })).code).toBe('not_found');
    }
    const leaky = createDb(A, { others: [B], leaky: true });
    const list = await resultOf(leaky, 'paddock_imported_fertility');
    expect(list.paddocks.map((p) => p.location_id).sort()).toEqual([A.north.id, A.south.id].sort());
    const ids = JSON.stringify(list);
    for (const id of [B.north.id, B.south.id, B.corral.id]) expect(ids).not.toContain(id);
    const bList = await resultOf(createDb(B, { others: [A], leaky: true }), 'paddock_imported_fertility');
    expect(bList.paddocks.map((p) => p.location_id).sort()).toEqual([B.north.id, B.south.id].sort());
    expect(JSON.stringify(bList)).not.toContain('-0000001');
  });

  it('farm B\'s bot gets farm B\'s units and rows (metric) and never farm A\'s', async () => {
    const db = createDb(B, { others: [A], leaky: true });
    const inv = await resultOf(db, 'feed_inventory');
    expect(inv.unit_system).toBe('metric');
    expect(inv.display.on_hand_dm).toMatch(/kg/);
    expect(inv.batches.every((b) => b.batch_id.includes('-0000002'))).toBe(true);
  });

  it('T13 re-run: two assistants on one farm see the same farm X rows and never farm Y\'s', async () => {
    const a1 = createDb(A, { others: [B], connection: uid(1, 91) });
    const a2 = createDb(A, { others: [B], connection: uid(1, 92) });
    const b1 = createDb(B, { others: [A], connection: uid(2, 91) });
    for (const name of Object.keys(ARGS)) {
      const r1 = await resultOf(a1, name, ARGS[name](A));
      const r2 = await resultOf(a2, name, ARGS[name](A));
      expect(r1, name).toEqual(r2);
      expect(JSON.stringify(r1), name).not.toContain('-0000002');
      const rb = await resultOf(b1, name, ARGS[name](B));
      expect(JSON.stringify(rb), name).not.toContain('-0000001');
    }
    for (const db of [a1, a2, b1]) {
      for (const sel of db.calls.select) {
        expect(sel.params).toMatch(/(^|&)(operation_id|id)=eq\.00000000-0000-4000-8000-000000[12]00001(&|$)/);
      }
    }
  });
});

describe('T19 re-run: a look-only assistant can use all six named reads', () => {
  it.each(Object.keys(ARGS))('%s works for a look-only connection', async (name) => {
    const db = createDb(A, { level: 'look_only' });
    const out = await call(db, name, ARGS[name](A));
    expect(out.isError).toBe(false);
    expect(db.calls.rpc.some((c) => c.name === 'connector_issue_confirm_token')).toBe(false);
  });
});

describe('T11 agrees with the calc called directly on the same rows', () => {
  it('feed_inventory = computeOnHandDm; an unknown weight or DM % stays unknown', async () => {
    const db = createDb(A);
    const r = await resultOf(db, 'feed_inventory');
    const direct = computeOnHandDm({ batches: A.records.batches, feedTypes: A.records.feedTypes });
    expect(r.on_hand_dm_kg).toBe(direct.dmKg);
    expect(r.on_hand_dm_kg).toBeCloseTo(20 * 500 * 0.85, 6);
    expect(r.on_hand_is_partial).toBe(true);
    expect(r.unknown).toEqual(expect.arrayContaining(['unknown-batch-weight', 'unknown-batch-dm-pct']));
    const mystery = r.batches.find((b) => b.batch_id === A.unknownBatch.id);
    expect(mystery).toMatchObject({ dm_kg: null, weight_per_unit_kg: null, dm_pct: null, unknown_weight: true, unknown_dm_pct: true });
    expect(mystery.display.dm).toBeNull();
    expect(r.calc_ids).toEqual(['FED-8']);
    expect(r.display.on_hand_dm).toMatch(/lb/);
  });

  it('paddock_readiness = computeReadiness; the locked "Ready (est.)" wording is used', async () => {
    const db = createDb(A);
    const r = await resultOf(db, 'paddock_readiness', { location_id: A.north.id });
    const direct = computeReadiness(A.north, {
      today: TODAY, paddockWindows: A.records.eventPaddockWindows, events: A.records.events,
      observations: [], defaultRecoveryMinDays: 21, defaultRecoveryMaxDays: 60, hasActiveEvent: false,
    });
    expect(r.paddocks).toHaveLength(1);
    expect(r.paddocks[0].readiness).toMatchObject({
      mode: direct.mode, earliest_return: direct.earliestReturn, window_closes: direct.windowCloses, label: direct.label,
    });
    expect(r.paddocks[0].ready_chip).toBe('Ready (est.)');
    expect(r.calc_ids).toEqual(['REC-1']);
  });

  it('paddock_readiness reports a never-grazed paddock as unknown and honours as_of', async () => {
    const db = createDb(A);
    const r = await resultOf(db, 'paddock_readiness', { as_of: '2026-11-01' });
    expect(r.as_of).toBe('2026-11-01');
    const south = r.paddocks.find((p) => p.location_id === A.south.id);
    expect(south.readiness.mode).toBe('never');
    expect(r.unknown).toContain('never-grazed');
    expect(r.paddocks.map((p) => p.location_id)).not.toContain(A.corral.id);
  });

  it('event_feed_outlook = projectEventFeedDays on the same rows', async () => {
    const db = createDb(A);
    const r = await resultOf(db, 'event_feed_outlook', { event_id: A.openEvent.id });
    const rows = {
      eventPaddockWindows: A.records.eventPaddockWindows, eventGroupWindows: A.records.eventGroupWindows,
      eventFeedEntries: A.records.eventFeedEntries, eventFeedChecks: [], eventFeedCheckItems: [],
      locations: A.records.locations, forageTypes: [], batches: A.records.batches, animalClasses: A.records.animalClasses,
      animalGroupMemberships: A.records.animalGroupMemberships, animals: A.records.animals, animalWeightRecords: [], animalCalvingRecords: [],
      paddockObservations: [], feedTypes: A.records.feedTypes,
    };
    const ctx = buildEventOutlookContext(A.openEvent, rows);
    const direct = projectEventFeedDays({ dmi8Fn: getCalcByName('DMI-8').fn, for4Fn: getCalcByName('FOR-4').fn, ctx, today: TODAY });
    expect(direct.reason).toBe('ok');
    expect(direct.visible).toBe(true);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ event_id: A.openEvent.id, visible: true, days: direct.days, is_pure_confinement: true, reason: direct.reason });
    expect(r.events[0].display.label).toMatch(/^Est\. feed remaining: ~\d/);
    expect(r.events[0].caption).toBe('end-of-today daily-model estimate');
    expect(r.calc_ids).toEqual(['DMI-8', 'FOR-4', 'FED-6', 'NPK-5']);
    expect(r.run_rate).toMatchObject({ window_days: 30, measured_days: 0 });
    expect(r.unknown).toContain('no-measured-feed-days');
    expect(r.unknown).not.toContain('lactation-periods-not-included');
    expect(isLactationPeriodsReleased()).toBe(true);
  });

  it('event_feed_outlook loads lactation periods when 063 is released and does not flag an empty or populated success', async () => {
    expect(isLactationPeriodsReleased()).toBe(true);
    const empty = await resultOf(createDb(A), 'event_feed_outlook', { event_id: A.openEvent.id });
    expect(empty.unknown).not.toContain('lactation-periods-not-included');
    const period = Period.create({
      operationId: A.op, animalId: A.records.animals.find((a) => a.isBulk).id,
      headCount: 10, startDate: '2026-03-01', calvedOn: '2026-03-01',
    });
    const db = createDb(A, { extraTables: { animal_lactation_periods: [Period.toSupabaseShape(period)] } });
    const r = await resultOf(db, 'event_feed_outlook', { event_id: A.openEvent.id });
    expect(r.unknown).not.toContain('lactation-periods-not-included');
    expect(db.calls.select.some((c) => c.table === 'animal_lactation_periods')).toBe(true);
    const ctx = buildEventOutlookContext(A.openEvent, { animalLactationPeriods: [period],
      eventPaddockWindows: A.records.eventPaddockWindows, eventGroupWindows: A.records.eventGroupWindows,
      eventFeedEntries: A.records.eventFeedEntries, eventFeedChecks: [], eventFeedCheckItems: [],
      locations: A.records.locations, forageTypes: [], batches: A.records.batches, animalClasses: A.records.animalClasses,
      animalGroupMemberships: A.records.animalGroupMemberships, animals: A.records.animals, animalWeightRecords: [], animalCalvingRecords: [],
      paddockObservations: [], feedTypes: A.records.feedTypes,
    });
    expect(ctx.animalLactationPeriods).toEqual([period]);
  });

  it('event_feed_outlook flags lactation-periods-not-included when the load fails', async () => {
    const db = createDb(A, { failTables: { animal_lactation_periods: new Error('relation does not exist') } });
    const r = await resultOf(db, 'event_feed_outlook', { event_id: A.openEvent.id });
    expect(r.unknown).toContain('lactation-periods-not-included');
  });

  it('event_feed_outlook flags lactation-periods-not-included when the farm stamp is still below 63', async () => {
    const db = createDb(A);
    const origRpc = db.rpc.bind(db);
    db.rpc = async (name, args) => {
      const out = await origRpc(name, args);
      if (name === 'connector_begin_call' && out) out.schema_version = 62;
      return out;
    };
    const r = await resultOf(db, 'event_feed_outlook', { event_id: A.openEvent.id });
    expect(r.unknown).toContain('lactation-periods-not-included');
    expect(db.calls.select.some((c) => c.table === 'animal_lactation_periods')).toBe(false);
  });

  it('event_feed_outlook\'s copy of buildDmi8ChartContext matches the store version for a fixture event with windows', () => {
    store._reset();
    const ok = () => ({ valid: true, errors: [] });
    const passthrough = (r) => r;
    const seed = (type, rows) => {
      for (const row of rows ?? []) store.add(type, row, ok, passthrough, type);
    };
    seed('events', A.records.events);
    seed('eventPaddockWindows', A.records.eventPaddockWindows);
    seed('eventGroupWindows', A.records.eventGroupWindows);
    seed('eventFeedEntries', A.records.eventFeedEntries);
    seed('eventFeedChecks', A.records.eventFeedChecks);
    seed('eventFeedCheckItems', A.records.eventFeedCheckItems);
    seed('locations', A.records.locations);
    seed('forageTypes', A.records.forageTypes);
    seed('batches', A.records.batches);
    seed('animalClasses', A.records.animalClasses);
    seed('animalGroupMemberships', A.records.animalGroupMemberships);
    seed('animals', A.records.animals);
    seed('animalWeightRecords', A.records.animalWeightRecords);
    seed('animalCalvingRecords', A.records.animalCalvingRecords);
    const period = Period.create({
      operationId: A.op, animalId: A.records.animals.find((a) => a.isBulk).id,
      headCount: 10, startDate: '2026-03-01', calvedOn: '2026-03-01',
    });
    seed('animalLactationPeriods', [period]);
    seed('paddockObservations', A.records.paddockObservations);
    seed('feedTypes', A.records.feedTypes);
    seed('groups', A.records.groups);
    const rows = {
      eventPaddockWindows: A.records.eventPaddockWindows ?? [],
      eventGroupWindows: A.records.eventGroupWindows ?? [],
      eventFeedEntries: A.records.eventFeedEntries ?? [],
      eventFeedChecks: A.records.eventFeedChecks ?? [],
      eventFeedCheckItems: A.records.eventFeedCheckItems ?? [],
      locations: A.records.locations ?? [],
      forageTypes: A.records.forageTypes ?? [],
      batches: A.records.batches ?? [],
      animalClasses: A.records.animalClasses ?? [],
      animalGroupMemberships: A.records.animalGroupMemberships ?? [],
      animals: A.records.animals ?? [],
      animalWeightRecords: A.records.animalWeightRecords ?? [],
      animalCalvingRecords: A.records.animalCalvingRecords ?? [],
      animalLactationPeriods: [period],
      paddockObservations: A.records.paddockObservations ?? [],
      feedTypes: A.records.feedTypes ?? [],
    };
    const copy = buildEventOutlookContext(A.openEvent, rows);
    const fromStore = buildDmi8ChartContext(A.openEvent.id);
    expect(fromStore).not.toBeNull();
    const keys = [
      'eventStart', 'groupWindows', 'memberships', 'animals', 'animalWeightRecords', 'calvingRecords',
      'animalLactationPeriods',
      'feedEntries', 'feedChecks', 'feedCheckItems', 'batches', 'feedTypes', 'paddockWindows',
      'observations', 'forageTypes', 'locations', 'animalClasses',
    ];
    for (const key of keys) expect(copy[key]).toEqual(fromStore[key]);
    expect(copy.event).toEqual(fromStore.event);
    expect(copy.animalLactationPeriods).toEqual([period]);
    expect(fromStore.animalLactationPeriods).toEqual([period]);
  });

  it('event_feed_outlook reports a hidden estimate with its reason (unknown weight)', async () => {
    const w = buildWorld(3);
    w.tables.event_group_windows = w.tables.event_group_windows.map((gw) => ({ ...gw, avg_weight_kg: 0 }));
    w.tables.animal_classes = w.tables.animal_classes.map((c) => ({ ...c, default_weight_kg: null }));
    const r = await resultOf(createDb(w), 'event_feed_outlook');
    expect(r.events[0].visible).toBe(false);
    expect(r.events[0].display).toBeNull();
    expect(r.unknown).toContain(r.events[0].reason);
  });

  it('animal and paddock evidence come from the farm-read port with canonical values and display strings', async () => {
    const db = createDb(A);
    const animal = await resultOf(db, 'animal_reproductive_evidence', { animal_id: A.openCow.id });
    expect(animal.animal.id).toBe(A.openCow.id);
    expect(animal.open).toMatchObject({ state: 'known', value: true });
    expect(animal.animal_class.role).toBe('cow');
    const bred = await resultOf(db, 'animal_reproductive_evidence', { animal_id: A.bredCow.id });
    expect(bred.open).toMatchObject({ state: 'known', value: false });
    const paddock = await resultOf(db, 'paddock_grazing_evidence', { location_id: A.north.id });
    expect(paddock.location.id).toBe(A.north.id);
    expect(paddock.location).not.toHaveProperty('geojson');
    expect(paddock.last_closed).toMatchObject({ state: 'known' });
    expect(paddock.display.location_area).toMatch(/ac$/);
  });
});

describe('T11 farm-local as_of and argument checks', () => {
  it('as_of defaults to the farm\'s local today, not UTC', async () => {
    const lateUtc = () => Date.parse('2026-12-06T02:30:00Z'); // 9:30 PM ET on the 5th
    expect((await resultOf(createDb(A), 'feed_inventory', {}, lateUtc)).as_of).toBe('2026-12-05');
    const tokyo = buildWorld(4, { timezone: 'Asia/Tokyo' });
    expect((await resultOf(createDb(tokyo), 'feed_inventory', {}, lateUtc)).as_of).toBe('2026-12-06');
  });

  it('a farm with no timezone falls back to UTC and says so', async () => {
    const w = buildWorld(5, { timezone: null });
    const r = await resultOf(createDb(w), 'feed_inventory');
    expect(r.as_of).toBe(TODAY);
    expect(r.unknown).toContain('farm-timezone-not-set');
  });

  it.each([
    ['animal_reproductive_evidence', {}],
    ['animal_reproductive_evidence', { animal_id: 'nope' }],
    ['paddock_grazing_evidence', { location_id: 12 }],
    ['paddock_readiness', { as_of: '2026-13-45' }],
    ['paddock_readiness', { as_of: 'tomorrow' }],
    ['feed_inventory', { surprise: 1 }],
    ['open_animal_set', { animal_id: uid(1, 51) }],
  ])('%s %j → validation', async (name, args) => {
    const err = await errorOf(createDb(A), name, args);
    expect(err.code).toBe('validation');
  });
});

describe('T11 too_large', () => {
  const bulk = (n) => Array.from({ length: n }, (_, i) => ({ id: bulkId(i), operation_id: A.op }));

  it('more than 10,000 rows in a table → too_large and a logged gap', async () => {
    const db = createDb(A, { extraTables: { animals: bulk(MAX_READ_ROWS + 1) } });
    const err = await errorOf(db, 'open_animal_set');
    expect(err.code).toBe('too_large');
    const gap = db.calls.rpc.find((c) => c.name === 'connector_log_gap');
    expect(gap.args.p_call_id).toBeTruthy();
    expect(gap.args.p_reason).toMatch(/too_large: animals/);
    expect(err.tell_farmer).toBe('Tell the farmer: I\'ve sent a note about this to the GTHO team, with the full details. It\'s also in your farm\'s Feedback list, labeled "Assistant couldn\'t do".');
    expect(db.calls.rpc.at(-1)).toMatchObject({ name: 'connector_finish_call', args: { p_status: 'error', p_error_code: 'too_large' } });
  });

  it('a failed automatic gap log adds no disclosure', async () => {
    const db = createDb(A, { extraTables: { animals: bulk(MAX_READ_ROWS + 1) }, gapFails: true });
    const err = await errorOf(db, 'open_animal_set');
    expect(err.code).toBe('too_large');
    expect(err.tell_farmer).toBeUndefined();
  });

  it('exactly 10,000 rows is allowed', async () => {
    const db = createDb(A, { extraTables: { animals: bulk(MAX_READ_ROWS) } });
    const r = await resultOf(db, 'open_animal_set');
    expect(r.unknown).not.toContain('too_large');
  });

  it('pages at most 500 rows a request', async () => {
    const db = createDb(A, { extraTables: { animals: bulk(1200) } });
    await resultOf(db, 'open_animal_set');
    const limits = db.calls.select.filter((s) => s.table === 'animals').map((s) => Number(new URLSearchParams(s.params).get('limit')));
    expect(Math.max(...limits)).toBeLessThanOrEqual(500);
    expect(limits.length).toBe(3);
  });
});

describe('S5 calcs only, no browser store', () => {
  it('named-reads.js and read-rows.js never reach the browser store, the DOM helpers or feed-state', () => {
    const root = resolve('src/features/connector/server');
    const seen = new Set();
    const bad = [];
    const walk = (file) => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s*['"](\.[^'"]+)['"]|import\s*['"](\.[^'"]+)['"]/g)) {
        const target = resolve(dirname(file), m[1] || m[2]);
        if (/data\/store\.js$|supabase-client|ui\/dom\.js$|feed-state\.js$/.test(target)) bad.push(`${file} -> ${target}`);
        else if (existsSync(target) && target.endsWith('.js')) walk(target);
      }
    };
    walk(resolve(root, 'named-reads.js'));
    walk(resolve(root, 'read-rows.js'));
    expect(bad).toEqual([]);
    expect(seen.size).toBeGreaterThan(30);
  });
});

beforeAll(() => { expect(A.op).not.toBe(B.op); });


// OI-0311 D1 (brief session_briefs/OI0311_FEED_LOCATIONS_2026-12-13.md §7.1, §9.D1): feed_inventory by place.
describe('feed_inventory places', () => {
  function placesWorld() {
    const w = buildWorld(7, { metric: true, withUnknownBatch: false });
    const put = (key, table, mod, data) => {
      const record = mod.create({ operationId: w.op, ...data });
      (w.records[key] ??= []).push(record);
      (w.tables[table] ??= []).push(mod.toSupabaseShape(record));
      return record;
    };
    const farmId = w.records.farms[0].id;
    w.barn = put('locations', 'locations', Location, { id: uid(7, 60), farmId, name: 'Barn', type: 'storage' });
    w.pad = put('locations', 'locations', Location, { id: uid(7, 61), farmId, name: 'Field pad', type: 'storage' });
    const hay = w.records.feedTypes[0];
    w.b1 = put('batches', 'batches', Batch, { id: uid(7, 62), feedTypeId: hay.id, name: 'Orchard grass 2026', quantity: 100, remaining: 100, unit: 'bale', weightPerUnitKg: 20, dmPct: 85 });
    w.b3 = put('batches', 'batches', Batch, { id: uid(7, 63), feedTypeId: hay.id, name: 'Corn silage', quantity: 10, remaining: 10, unit: 'ton', weightPerUnitKg: null, dmPct: 35 });
    put('batchLocationBalances', 'batch_location_balances', BatchLocationBalance, { id: uid(7, 64), batchId: w.b1.id, locationId: w.pad.id, quantity: 40 });
    put('batchLocationBalances', 'batch_location_balances', BatchLocationBalance, { id: uid(7, 65), batchId: w.b1.id, locationId: w.barn.id, quantity: 60 });
    put('batchLocationBalances', 'batch_location_balances', BatchLocationBalance, { id: uid(7, 66), batchId: w.knownBatch.id, locationId: w.barn.id, quantity: 20 });
    return w;
  }

  it('lists each batch\'s places with FED-8 DM per place, unplaced batches, and by_location', async () => {
    const w = placesWorld();
    const r = await resultOf(createDb(w), 'feed_inventory');
    const b1 = r.batches.find((b) => b.batch_id === w.b1.id);
    expect(b1.locations.map((l) => [l.name, l.remaining, l.dm_kg])).toEqual([['Barn', 60, 1020], ['Field pad', 40, 680]]);
    expect(b1.locations.reduce((s, l) => s + l.dm_kg, 0)).toBeCloseTo(b1.dm_kg, 9);
    expect(b1.dm_kg).toBeCloseTo(1700, 9);
    expect(b1.unplaced).toBe(false);
    const b3 = r.batches.find((b) => b.batch_id === w.b3.id);
    expect([b3.unplaced, b3.locations]).toEqual([true, []]);
    expect(r.by_location.map((s) => s.name)).toEqual(['Barn', 'Field pad', null]);
    expect(r.by_location[0].batch_count).toBe(2);
    expect(r.by_location[0].batches.map((b) => [b.name, b.remaining])).toEqual([['Hay lot', 20], ['Orchard grass 2026', 60]]);
    expect(r.by_location[2]).toMatchObject({ location_id: null, name: null, batch_count: 1 });
    const direct = computeOnHandDm({ batches: w.records.batches, feedTypes: w.records.feedTypes });
    expect(r.on_hand_dm_kg).toBe(direct.dmKg);
  });

  it('tool version 9 and READ_TABLES carries the balances and profiles tables', () => {
    expect(TOOL_VERSION).toBe('16');
    expect(READ_TABLES.batchLocationBalances).toBe('batch_location_balances');
    expect(READ_TABLES.batchNutritionalProfiles).toBe('batch_nutritional_profiles');
  });
});


// OI-0306 (brief session_briefs/OI-0306_IMPORTED_FERTILITY_MAP_2026-12-10.md §8, T10): MAP-4 on the connector.
describe('paddock_imported_fertility (MAP-4)', () => {
  it('describes itself with the map view name Nutrient Flow', () => expect(NAMED_READ_DEFS.find((d) => d.name === 'paddock_imported_fertility').description).toContain('Nutrient Flow'));
  // A 10-day bale graze on South (no pasture), 10 head at 500 kg, inside the default range.
  const extra = (w, f) => {
    const records = {};
    const tables = {};
    const put = (key, table, mod, data) => {
      const record = mod.create({ operationId: w.op, ...data });
      (records[key] ??= []).push(record);
      (tables[table] ??= []).push(mod.toSupabaseShape(record));
      return record;
    };
    const farmId = w.records.farms[0].id;
    const ev = put('events', 'events', EventEntity, { id: uid(f, 60), farmId, type: 'graze', dateOut: '2026-11-11' });
    put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, {
      id: uid(f, 61), eventId: ev.id, locationId: w.south.id, dateOpened: '2026-11-01', dateClosed: '2026-11-11', noPasture: true,
    });
    put('eventGroupWindows', 'event_group_windows', GroupWindow, {
      id: uid(f, 62), eventId: ev.id, groupId: w.records.groups[0].id, dateJoined: '2026-11-01', dateLeft: '2026-11-11', headCount: 10, avgWeightKg: 500,
    });
    return { records, tables };
  };
  const merged = (w, x) => {
    const r = {};
    for (const k of new Set([...Object.keys(w.records), ...Object.keys(x.records)])) r[k] = [...(w.records[k] ?? []), ...(x.records[k] ?? [])];
    return r;
  };
  const tablesOf = (w, x) => {
    const t = {};
    for (const k of new Set([...Object.keys(w.tables), ...Object.keys(x.tables)])) t[k] = [...(w.tables[k] ?? []), ...(x.tables[k] ?? [])];
    return t;
  };

  it('is a read-only named read with calc_ids MAP-4, as_of, unit_system and display', async () => {
    const xa = extra(A, 1);
    const db = createDb({ ...A, tables: tablesOf(A, xa) }, { level: 'look_only' });
    const r = await resultOf(db, 'paddock_imported_fertility', {});
    expect(r.calc_ids).toEqual(['MAP-4', 'NPK-T']);
    expect(r.as_of).toBe(TODAY);
    expect(r.unit_system).toBe('imperial');
    expect(r.end).toBe(TODAY);
    expect(r.start).toBe('2025-12-05');
    // Pasture paddocks only by default (Corral is confinement).
    expect(r.paddocks.map((p) => p.name).sort()).toEqual(['North', 'South']);
    const south = r.paddocks.find((p) => p.name === 'South');
    expect(south).toMatchObject({ status: 'known', bale_days: 10, stored_pct_of_dmi: 100, partial: false });
    expect(south.imported_npk_per_ha).toBeGreaterThan(0);
    expect(south.display.imported_npk_per_area).toMatch(/\d/);
    expect(south.livestock_npk_kg).toBe(south.imported_npk_kg);
    expect(south.livestock_npk_per_ha).toBe(south.imported_npk_per_ha);
    expect(south.residual_npk_kg).toBe(0);
    expect(south.residual_source).toBe('none');
    expect(south.residual_hay_kinds).toEqual([]);
    expect(south.residual_skipped).toBe(0);
    expect(south.total_npk_kg).toBe(south.imported_npk_kg);
    expect(south.display.livestock_line).toMatch(/^Livestock- N [\d.,]+ · P [\d.,]+ · K [\d.,]+ lb\/ac$/);
    expect(south.display.total_line).toBe('Total- ' + south.display.total_npk_per_area);
  });

  it('T10 matches computeImportedFertilityMap on the same rows (connector parity)', async () => {
    const xa = extra(A, 1);
    const db = createDb({ ...A, tables: tablesOf(A, xa) });
    const r = await resultOf(db, 'paddock_imported_fertility', { start: '2026-01-01', end: TODAY });
    const recs = merged(A, xa);
    // Same farm zone the connector applies (the farm is America/New_York).
    const direct = withZone('America/New_York', () => computeImportedFertilityMap(recs.locations.filter((l) => !l.archived), {
      events: recs.events, paddockWindows: recs.eventPaddockWindows, groupWindows: recs.eventGroupWindows,
      memberships: recs.animalGroupMemberships, animals: recs.animals, animalClasses: recs.animalClasses,
      animalWeightRecords: [], calvingRecords: [], animalLactationPeriods: [], locations: recs.locations, groups: recs.groups,
      feedEntries: recs.eventFeedEntries, feedChecks: [], feedCheckItems: [], batches: recs.batches, feedTypes: recs.feedTypes,
      batchNutritionalProfiles: [],
    }, { windowStart: '2026-01-01', windowEnd: TODAY, today: TODAY }));
    for (const p of r.paddocks) {
      const d = direct.byLocation.get(p.location_id);
      expect(p.imported_n_kg).toBe(d.importedNKg);
      expect(p.imported_p_kg).toBe(d.importedPKg);
      expect(p.imported_k_kg).toBe(d.importedKKg);
      expect(p.imported_npk_per_ha).toBe(d.importedNpkPerHa);
      expect(p.stored_pct_of_dmi).toBe(d.storedPctOfDmi);
      expect(p.bale_days).toBe(d.baleDays);
      expect(p.leftover_npk_kg).toBe(d.leftoverNpkKg);
      expect(p.partial).toBe(d.partial);
      expect(p.livestock_n_kg).toBe(d.importedNKg);
      expect(p.livestock_npk_kg).toBe(d.importedNpkKg);
      expect(p.total_n_kg).toBe(d.totalNKg);
      expect(p.total_p_kg).toBe(d.totalPKg);
      expect(p.total_k_kg).toBe(d.totalKKg);
      expect(p.total_npk_kg).toBe(d.totalNpkKg);
      expect(p.total_npk_per_ha).toBe(d.totalNpkPerHa);
      expect(p.residual_n_kg).toBe(d.residualNKg);
      expect(p.residual_source).toBe(d.residualSource);
    }
    expect(r.paddocks.find((p) => p.name === 'South').imported_npk_kg).toBeGreaterThan(0);
  });

  it('one location_id (an ineligible one is still answered), and argument checks', async () => {
    const db = createDb(A);
    const one = await resultOf(db, 'paddock_imported_fertility', { location_id: A.corral.id });
    expect(one.paddocks).toEqual([expect.objectContaining({
      name: 'Corral', eligible: false, status: 'ineligible', imported_npk_kg: null, bale_days: null,
      residual_n_kg: null, residual_npk_kg: null, total_npk_kg: null, residual_source: null,
      residual_hay_kinds: null, residual_skipped: null, leftover_npk_kg: null,
    })]);
    expect((await errorOf(db, 'paddock_imported_fertility', { start: '2026-13-01' })).code).toBe('validation');
    expect((await errorOf(db, 'paddock_imported_fertility', { start: '2026-12-01', end: '2026-11-01' })).code).toBe('validation');
    expect((await errorOf(db, 'paddock_imported_fertility', { location_id: uid(9, 99) })).code).toBe('not_found');
    expect((await errorOf(db, 'paddock_imported_fertility', { nope: 1 })).code).toBe('validation');
  });
});
