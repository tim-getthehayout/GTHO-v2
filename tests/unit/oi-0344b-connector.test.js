/**
 * Connector paddock_imported_fertility: old fields stay, new net fields arrive,
 * and the read loads harvest and amendment rows. Tool version 7.
 */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../src/features/connector/server/tools.js';
import { NAMED_READ_DEFS } from '../../src/features/connector/server/named-reads.js';
import { READ_TABLES } from '../../src/features/connector/server/read-rows.js';
import { TOOL_VERSION } from '../../src/features/connector/server/config.js';
import { computeImportedFertilityMap } from '../../src/calcs/imported-fertility.js';
import { withZone } from '../../src/calcs/primitives/time.js';
import * as Operation from '../../src/entities/operation.js';
import * as Farm from '../../src/entities/farm.js';
import * as FarmSetting from '../../src/entities/farm-setting.js';
import * as Location from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindow from '../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../src/entities/event-group-window.js';
import * as Group from '../../src/entities/group.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as Batch from '../../src/entities/batch.js';
import * as FeedEntry from '../../src/entities/event-feed-entry.js';
import * as Membership from '../../src/entities/animal-group-membership.js';
import * as Animal from '../../src/entities/animal.js';
import * as AnimalClass from '../../src/entities/animal-class.js';
import * as HarvestEvent from '../../src/entities/harvest-event.js';
import * as HarvestField from '../../src/entities/harvest-event-field.js';
import * as Amendment from '../../src/entities/amendment.js';
import * as AmendmentLocation from '../../src/entities/amendment-location.js';

const NOW_MS = Date.parse('2026-12-05T17:00:00Z');
const TODAY = '2026-12-05';
const uid = (n) => `00000000-0000-4000-8000-00000034${String(n).padStart(4, '0')}`;

function buildWorld() {
  const op = uid(1);
  const world = { op, records: {}, tables: {} };
  const put = (key, table, mod, data) => {
    const record = mod.create({ operationId: op, ...data });
    (world.records[key] ??= []).push(record);
    (world.tables[table] ??= []).push(mod.toSupabaseShape(record));
    return record;
  };
  const operation = Operation.create({ id: op, name: 'Nutrient farm', unitSystem: 'imperial', timezone: 'America/New_York' });
  world.records.operations = [operation];
  world.tables.operations = [{ ...Operation.toSupabaseShape(operation), schema_version: 64 }];
  const farm = put('farms', 'farms', Farm, { id: uid(2), name: 'Home' });
  const base = { farmId: farm.id };
  put('farmSettings', 'farm_settings', FarmSetting, { id: uid(3), ...base });
  const hay = put('feedTypes', 'feed_types', FeedType, {
    id: uid(4), name: 'Grass hay', category: 'hay', unit: 'bale', dmPct: 85, defaultWeightKg: 500,
  });
  const ownBatch = put('batches', 'batches', Batch, {
    id: uid(5), feedTypeId: hay.id, name: 'Own lot', quantity: 20, remaining: 20, unit: 'bale', weightPerUnitKg: 500, dmPct: 85,
  });
  const buyBatch = put('batches', 'batches', Batch, {
    id: uid(6), feedTypeId: hay.id, name: 'Bought lot', quantity: 20, remaining: 20, unit: 'bale', weightPerUnitKg: 500, dmPct: 85,
  });
  world.ownPad = put('locations', 'locations', Location, { id: uid(10), ...base, name: 'Own pad', type: 'land', landUse: 'pasture', areaHectares: 4 });
  world.boughtPad = put('locations', 'locations', Location, { id: uid(11), ...base, name: 'Bought pad', type: 'land', landUse: 'pasture', areaHectares: 4 });
  world.hayField = put('locations', 'locations', Location, { id: uid(12), ...base, name: 'Hay field', type: 'land', landUse: 'crop', areaHectares: 4 });
  world.bare = put('locations', 'locations', Location, { id: uid(13), ...base, name: 'Bare crop', type: 'land', landUse: 'crop', areaHectares: 4 });
  world.fertPad = put('locations', 'locations', Location, { id: uid(14), ...base, name: 'Fert pad', type: 'land', landUse: 'pasture', areaHectares: 4 });
  const group = put('groups', 'groups', Group, { id: uid(20), name: 'Herd' });
  const cow = put('animalClasses', 'animal_classes', AnimalClass, { id: uid(21), name: 'Cow', species: 'cattle', role: 'cow', defaultWeightKg: 500 });
  const herd = put('animals', 'animals', Animal, { id: uid(22), classId: cow.id, sex: 'female', active: false, isBulk: true, bulkHeadCount: 10, tagNum: 'H1' });
  put('animalGroupMemberships', 'animal_group_memberships', Membership, { id: uid(23), animalId: herd.id, groupId: group.id, dateJoined: '2026-01-01' });
  const stay = (n, locationId) => {
    const ev = put('events', 'events', EventEntity, { id: uid(30 + n), ...base, type: 'graze', dateOut: '2026-11-11' });
    put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, {
      id: uid(40 + n), eventId: ev.id, locationId, dateOpened: '2026-11-01', timeOpened: '08:00',
      dateClosed: '2026-11-11', timeClosed: '18:00', areaPct: 100, noPasture: true,
    });
    put('eventGroupWindows', 'event_group_windows', GroupWindow, {
      id: uid(50 + n), eventId: ev.id, groupId: group.id, dateJoined: '2026-11-01', dateLeft: '2026-11-11', headCount: 10, avgWeightKg: 500,
    });
    return ev;
  };
  const ownEvent = stay(1, world.ownPad.id);
  const boughtEvent = stay(2, world.boughtPad.id);
  put('eventFeedEntries', 'event_feed_entries', FeedEntry, {
    id: uid(60), eventId: ownEvent.id, batchId: ownBatch.id, locationId: world.ownPad.id,
    date: '2026-11-01', time: '08:00', quantity: 4, entryType: 'delivery',
  });
  put('eventFeedEntries', 'event_feed_entries', FeedEntry, {
    id: uid(61), eventId: ownEvent.id, batchId: buyBatch.id, locationId: world.ownPad.id,
    date: '2026-11-01', time: '09:00', quantity: 6, entryType: 'delivery',
  });
  put('eventFeedEntries', 'event_feed_entries', FeedEntry, {
    id: uid(62), eventId: boughtEvent.id, batchId: buyBatch.id, locationId: world.boughtPad.id,
    date: '2026-11-01', time: '08:00', quantity: 4, entryType: 'delivery',
  });
  const oldHarvest = put('harvestEvents', 'harvest_events', HarvestEvent, { id: uid(70), date: '2026-01-15' });
  put('harvestEventFields', 'harvest_event_fields', HarvestField, {
    id: uid(71), harvestEventId: oldHarvest.id, locationId: world.hayField.id, feedTypeId: hay.id,
    quantity: 4, weightPerUnitKg: 500, dmPct: 85, batchId: ownBatch.id,
  });
  const cut = put('harvestEvents', 'harvest_events', HarvestEvent, { id: uid(72), date: '2026-10-15' });
  put('harvestEventFields', 'harvest_event_fields', HarvestField, {
    id: uid(73), harvestEventId: cut.id, locationId: world.hayField.id, feedTypeId: hay.id,
    quantity: 100, weightPerUnitKg: 272.16, dmPct: 90,
  });
  put('harvestEventFields', 'harvest_event_fields', HarvestField, {
    id: uid(74), harvestEventId: cut.id, locationId: world.hayField.id, feedTypeId: hay.id,
    quantity: 5,
  });
  const product = put('amendments', 'amendments', Amendment, { id: uid(80), appliedAt: '2026-10-20T15:00:00.000Z', sourceType: 'product' });
  const manure = put('amendments', 'amendments', Amendment, { id: uid(81), appliedAt: '2026-10-20T15:00:00.000Z', sourceType: 'manure' });
  put('amendmentLocations', 'amendment_locations', AmendmentLocation, {
    id: uid(82), amendmentId: product.id, locationId: world.fertPad.id, nKg: 10, pKg: 2, kKg: null,
  });
  put('amendmentLocations', 'amendment_locations', AmendmentLocation, {
    id: uid(83), amendmentId: manure.id, locationId: world.fertPad.id, nKg: 99, pKg: 99, kKg: 99,
  });
  return world;
}

function createDb(world) {
  const begin = {
    call_id: uid(90), allowed: true, refusal: null,
    farm: { operation_id: world.op, operation_name: 'Nutrient farm', farms: [] },
    connection: { id: uid(91), kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', access_level: 'can_save' },
    onboarding_session: null, schema_version: 64,
  };
  return {
    actorUserId: uid(92),
    async rpc(name) {
      if (name === 'connector_begin_call') return begin;
      return null;
    },
    async select(table, params) {
      let rows = world.tables[table] ?? [];
      const filter = params.get('operation_id') ?? params.get('id');
      if (filter?.startsWith('eq.')) {
        const want = filter.slice(3);
        rows = rows.filter((r) => (table === 'operations' ? r.id : r.operation_id) === want);
      }
      const limit = Number(params.get('limit'));
      const offset = Number(params.get('offset') || 0);
      return rows.slice(offset, offset + limit);
    },
  };
}

const world = buildWorld();
const call = (args) => runToolCall({
  name: 'paddock_imported_fertility',
  args: { intent: 'test', start: '2026-10-01', end: TODAY, ...args },
  db: createDb(world),
  now: () => NOW_MS,
});

describe('B18 paddock_imported_fertility', () => {
  it('loads harvest and amendment tables at tool version 9', () => {
    expect(TOOL_VERSION).toBe('16');
    expect(READ_TABLES.harvestEvents).toBe('harvest_events');
    expect(READ_TABLES.harvestEventFields).toBe('harvest_event_fields');
    expect(READ_TABLES.amendments).toBe('amendments');
    expect(READ_TABLES.amendmentLocations).toBe('amendment_locations');
    const description = NAMED_READ_DEFS.find((d) => d.name === 'paddock_imported_fertility').description;
    expect(description).toContain('Nutrient Flow');
    expect(description).toContain('Livestock');
    expect(description).toContain('Residual');
    expect(description).toContain('Total');
  });

  it('keeps livestock and total as the full stored-feed values and adds the net fields', async () => {
    const out = await call();
    expect(out.isError, JSON.stringify(out.envelope.error)).toBe(false);
    const r = out.envelope.result;
    expect(r.calc_ids).toEqual(['MAP-4', 'NPK-T']);
    const names = r.paddocks.map((p) => p.name).sort();
    expect(names).toEqual(['Bought pad', 'Fert pad', 'Hay field', 'Own pad']);
    expect(r.unknown).toContain('nutrient-flow-partial');

    for (const p of r.paddocks) {
      expect(p.livestock_n_kg).toBe(p.imported_n_kg);
      expect(p.livestock_p_kg).toBe(p.imported_p_kg);
      expect(p.livestock_k_kg).toBe(p.imported_k_kg);
      expect(p.livestock_npk_kg).toBe(p.imported_npk_kg);
      expect(p.livestock_npk_per_ha).toBe(p.imported_npk_per_ha);
      expect(p.display.total_line.startsWith('Total- ')).toBe(true);
      expect(p.display.livestock_line.startsWith('Livestock- ')).toBe(true);
      expect(p.display.net_line.startsWith('Net- ')).toBe(true);
      expect(p.display.fertilizer_line.startsWith('Fertilizer- ')).toBe(true);
      expect(p.display.transferred_in_line.startsWith('Transferred in- ')).toBe(true);
      expect(p.display.transferred_out_line.startsWith('Transferred out- ')).toBe(true);
    }

    const own = r.paddocks.find((p) => p.name === 'Own pad');
    expect(own.imported_npk_kg).toBeGreaterThan(0);
    expect(own.livestock_bought_npk_kg / own.livestock_npk_kg).toBeCloseTo(0.6, 2);
    expect(own.transferred_in_npk_kg / own.livestock_npk_kg).toBeCloseTo(0.4, 2);
    expect(own.livestock_bought_npk_kg + own.transferred_in_npk_kg).toBeCloseTo(own.livestock_npk_kg, 4);
    expect(own.livestock_bought_npk_kg).toBeLessThan(own.livestock_npk_kg);
    expect(own.transferred_out_npk_kg).toBe(0);
    expect(own.net_npk_kg).toBeCloseTo(own.total_npk_kg, 4);

    const bought = r.paddocks.find((p) => p.name === 'Bought pad');
    expect(bought.transferred_in_npk_kg).toBe(0);
    expect(bought.livestock_bought_npk_kg).toBeCloseTo(bought.livestock_npk_kg, 4);

    const field = r.paddocks.find((p) => p.name === 'Hay field');
    expect(field.eligible).toBe(true);
    expect(field.transferred_out_n_kg).toBeCloseTo(514.3824, 2);
    expect(field.net_n_kg).toBeLessThan(0);
    expect(field.harvest_skipped).toBeGreaterThanOrEqual(1);
    expect(field.net_partial).toBe(true);
    expect(field.imported_npk_kg).toBe(0);

    const fert = r.paddocks.find((p) => p.name === 'Fert pad');
    // Product 10 / 2 / null K, plus the no-batch manure row 99 / 99 / 99 as hauled-in fertilizer.
    expect(fert.fertilizer_n_kg).toBe(109);
    expect(fert.fertilizer_p_kg).toBe(101);
    expect(fert.fertilizer_k_kg).toBe(99);
    expect(fert.manure_hauled_in_n_kg).toBe(99);
    expect(fert.manure_spread_in_n_kg).toBe(0);
    expect(fert.transferred_in_n_kg).toBe(0);
    expect(fert.fertilizer_skipped).toBe(1);
    expect(fert.net_partial).toBe(true);
    expect(fert.net_n_kg).toBeCloseTo(109, 6);
    expect(fert.display.net_npk_per_area.startsWith('N +') || fert.display.net_npk_per_area.includes('+')).toBe(true);
  });

  it('answers a bare crop as ineligible and keeps old fields when the ledger has no harvest rows', async () => {
    const one = await call({ location_id: world.bare.id });
    expect(one.isError).toBe(false);
    expect(one.envelope.result.paddocks).toEqual([expect.objectContaining({
      name: 'Bare crop', eligible: false, net_n_kg: null, harvest_skipped: null, fertilizer_skipped: null, net_partial: null,
      imported_npk_kg: null, livestock_npk_kg: null, display: null,
    })]);

    const direct = withZone('America/New_York', () => computeImportedFertilityMap(
      world.records.locations.filter((l) => l.name === 'Bought pad'),
      {
        events: world.records.events,
        paddockWindows: world.records.eventPaddockWindows,
        groupWindows: world.records.eventGroupWindows,
        memberships: world.records.animalGroupMemberships,
        animals: world.records.animals,
        animalClasses: world.records.animalClasses,
        locations: world.records.locations,
        groups: world.records.groups,
        feedEntries: world.records.eventFeedEntries,
        batches: world.records.batches,
        feedTypes: world.records.feedTypes,
      },
      { windowStart: '2026-10-01', windowEnd: TODAY, today: TODAY },
    ));
    const out = await call({ location_id: world.boughtPad.id });
    const pad = out.envelope.result.paddocks[0];
    const calc = direct.byLocation.get(world.boughtPad.id);
    expect(pad.imported_npk_kg).toBeCloseTo(calc.importedNpkKg, 6);
    expect(pad.total_npk_kg).toBeCloseTo(calc.totalNpkKg, 6);
    expect(pad.livestock_npk_kg).toBeCloseTo(calc.importedNpkKg, 6);
    expect(pad.residual_npk_kg).toBeCloseTo(calc.residualNpkKg, 6);
  });
});
