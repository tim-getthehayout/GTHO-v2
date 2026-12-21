/**
 * Connector paddock_imported_fertility Phase 3 (C20–C21): manure & storage fields,
 * farm_balance top-level block only without location_id, TOOL_VERSION '9',
 * location_id description mentioning crop fields, and prod-like parity.
 */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../src/features/connector/server/tools.js';
import { NAMED_READ_DEFS } from '../../src/features/connector/server/named-reads.js';
import { READ_TABLES } from '../../src/features/connector/server/read-rows.js';
import { TOOL_VERSION } from '../../src/features/connector/server/config.js';
import * as Operation from '../../src/entities/operation.js';
import * as Farm from '../../src/entities/farm.js';
import * as FarmSetting from '../../src/entities/farm-setting.js';
import * as Location from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindow from '../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../src/entities/event-group-window.js';
import * as Group from '../../src/entities/group.js';
import * as AnimalClass from '../../src/entities/animal-class.js';
import * as Animal from '../../src/entities/animal.js';
import * as Membership from '../../src/entities/animal-group-membership.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as Batch from '../../src/entities/batch.js';
import * as HarvestEvent from '../../src/entities/harvest-event.js';
import * as HarvestField from '../../src/entities/harvest-event-field.js';
import * as BatchAdjustment from '../../src/entities/batch-adjustment.js';
import * as ManureBatch from '../../src/entities/manure-batch.js';
import * as Amendment from '../../src/entities/amendment.js';
import * as AmendmentLocation from '../../src/entities/amendment-location.js';
import { CAPTURE_BATCH_PREFIX } from '../../src/calcs/manure-capture.js';

const NOW_MS = Date.parse('2026-06-30T17:00:00Z');
const uid = (n) => `00000000-0000-4000-8000-00000035${String(n).padStart(4, '0')}`;

function createDb(world) {
  const begin = {
    call_id: uid(90), allowed: true, refusal: null,
    farm: { operation_id: world.op, operation_name: 'Phase 3 Farm', farms: [] },
    connection: { id: uid(91), kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', access_level: 'can_save' },
    onboarding_session: null, schema_version: 70,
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

function buildWorld({ withManure = true } = {}) {
  const op = uid(1);
  const world = { op, tables: {} };
  const put = (table, mod, data) => {
    const rec = mod.create({ operationId: op, ...data });
    (world.tables[table] ??= []).push(mod.toSupabaseShape(rec));
    return rec;
  };
  const operation = Operation.create({ id: op, name: 'Phase 3 Farm', unitSystem: 'metric', timezone: 'America/New_York' });
  world.tables.operations = [{ ...Operation.toSupabaseShape(operation), schema_version: 70 }];
  const farm = put('farms', Farm, { id: uid(2), name: 'Home' });
  const base = { farmId: farm.id };
  put('farm_settings', FarmSetting, { id: uid(3), ...base });
  world.corral = put('locations', Location, { id: uid(10), ...base, name: 'Corral', type: 'confinement', capturePercent: 80, areaHectares: 0.4 });
  world.pasture = put('locations', Location, { id: uid(11), ...base, name: 'North', type: 'land', landUse: 'pasture', areaHectares: 4 });
  world.hayField = put('locations', Location, { id: uid(12), ...base, name: 'Hay Crop', type: 'land', landUse: 'crop', areaHectares: 4 });
  world.manureCrop = put('locations', Location, { id: uid(13), ...base, name: 'Manure Crop', type: 'land', landUse: 'crop', areaHectares: 4 });

  const hay = put('feed_types', FeedType, { id: uid(20), name: 'Grass hay', category: 'hay', unit: 'bale', dmPct: 85, defaultWeightKg: 500 });
  const ownBatch = put('batches', Batch, { id: uid(21), feedTypeId: hay.id, name: 'Own cut', source: 'harvest', unit: 'bale', quantity: 10, remaining: 10, weightPerUnitKg: 500, dmPct: 85 });
  const unlinked = put('batches', Batch, { id: uid(22), feedTypeId: hay.id, name: 'Unlinked cut', source: 'harvest', unit: 'bale', quantity: 5, remaining: 5, weightPerUnitKg: 500, dmPct: 85 });
  const he = put('harvest_events', HarvestEvent, { id: uid(23), date: '2026-06-10' });
  put('harvest_event_fields', HarvestField, { id: uid(24), harvestEventId: he.id, locationId: world.hayField.id, feedTypeId: hay.id, quantity: 10, weightPerUnitKg: 500, dmPct: 85, batchId: ownBatch.id });
  put('batch_adjustments', BatchAdjustment, { id: uid(25), batchId: ownBatch.id, delta: -1, adjustmentDate: '2026-06-15' });
  void unlinked;

  const group = put('groups', Group, { id: uid(30), name: 'Herd' });
  const cow = put('animal_classes', AnimalClass, { id: uid(34), name: 'Cow', species: 'cattle', role: 'cow', defaultWeightKg: 500 });
  const herd = put('animals', Animal, { id: uid(35), classId: cow.id, sex: 'female', active: false, isBulk: true, bulkHeadCount: 10, tagNum: 'H1' });
  put('animal_group_memberships', Membership, { id: uid(36), animalId: herd.id, groupId: group.id, dateJoined: '2026-01-01' });
  const ev = put('events', EventEntity, { id: uid(31), ...base, type: 'graze', dateOut: '2026-06-05' });
  put('event_paddock_windows', PaddockWindow, {
    id: uid(32), eventId: ev.id, locationId: world.corral.id,
    dateOpened: '2026-06-01', timeOpened: '08:00', dateClosed: '2026-06-05', timeClosed: '18:00', areaPct: 100,
  });
  put('event_group_windows', GroupWindow, {
    id: uid(33), eventId: ev.id, groupId: group.id,
    dateJoined: '2026-06-01', timeJoined: '08:00', dateLeft: '2026-06-05', timeLeft: '18:00', headCount: 10, avgWeightKg: 500,
  });

  if (withManure) {
    const capBatch = put('manure_batches', ManureBatch, {
      id: uid(40), label: `${CAPTURE_BATCH_PREFIX}Corral`, sourceLocationId: world.corral.id,
    });
    const hauledBatch = put('manure_batches', ManureBatch, {
      id: uid(41), label: 'Purchased litter', sourceLocationId: null, estimatedVolumeKg: 1000, nKg: 30, pKg: 15, kKg: 20,
    });
    const aSpread = put('amendments', Amendment, { id: uid(42), appliedAt: '2026-06-12T12:00:00.000Z', sourceType: 'manure', manureBatchId: capBatch.id });
    const aHauled = put('amendments', Amendment, { id: uid(43), appliedAt: '2026-06-14T12:00:00.000Z', sourceType: 'manure', manureBatchId: hauledBatch.id });
    put('amendment_locations', AmendmentLocation, { id: uid(44), amendmentId: aSpread.id, locationId: world.manureCrop.id, nKg: 12, pKg: 4, kKg: 8 });
    put('amendment_locations', AmendmentLocation, { id: uid(45), amendmentId: aHauled.id, locationId: world.pasture.id, nKg: 15, pKg: 7.5, kKg: null });
  }
  return world;
}

describe('C20 Connector Phase 3 fields, farm_balance, TOOL_VERSION 11, and #760 follow-ups', () => {
  it('sets TOOL_VERSION to 11, loads manureBatches & batchAdjustments, and updates location_id description', () => {
    expect(TOOL_VERSION).toBe('11');
    expect(READ_TABLES).toHaveProperty('manureBatches');
    expect(READ_TABLES).toHaveProperty('batchAdjustments');
    const def = NAMED_READ_DEFS.find((d) => d.name === 'paddock_imported_fertility');
    expect(def.inputSchema.properties.location_id.description).toContain('crop fields');
    expect(def.inputSchema.properties.location_id.description).toContain('manure');
  });

  it('returns manure & storage fields and top-level farm_balance only when location_id is omitted', async () => {
    const world = buildWorld({ withManure: true });
    const allRes = await runToolCall({
      name: 'paddock_imported_fertility',
      args: { intent: 'test', start: '2026-06-01', end: '2026-06-30' },
      db: createDb(world),
      now: () => NOW_MS,
    });
    expect(allRes.isError, JSON.stringify(allRes.envelope.error)).toBe(false);
    const body = allRes.envelope.result;
    expect(body.farm_balance).toBeTruthy();
    expect(body.farm_balance.harvested.n_kg).toBeGreaterThan(0);
    expect(body.farm_balance.adjusted.n_kg).toBeGreaterThan(0);
    expect(body.farm_balance.storage_end.n_kg).toBeGreaterThan(0);
    expect(body.farm_balance.source_unknown_batches.count).toBe(1);
    expect(body.farm_balance.source_unknown_batches.batches[0].name).toBe('Unlinked cut');
    expect(body.farm_balance.confinements).toHaveLength(1);
    expect(body.farm_balance.confinements[0].location_id).toBe(world.corral.id);
    expect(body.farm_balance.confinements[0].captured.n_kg).toBeGreaterThan(0);
    expect(body.farm_balance.confinements[0].spread.n_kg).toBeCloseTo(12, 6);

    const crop = body.paddocks.find((p) => p.location_id === world.manureCrop.id);
    expect(crop).toBeTruthy();
    expect(crop.manure_spread_in_n_kg).toBeCloseTo(12, 6);
    expect(crop.transferred_in_n_kg).toBeCloseTo(12, 6);
    expect(crop.net_n_kg).toBeCloseTo(12, 6);

    const past = body.paddocks.find((p) => p.location_id === world.pasture.id);
    expect(past.manure_hauled_in_n_kg).toBeCloseTo(15, 6);
    expect(past.fertilizer_n_kg).toBeCloseTo(15, 6);
    expect(past.manure_skipped).toBe(1);
    expect(past.net_partial).toBe(true);
    expect(past.imported_n_kg).toBe(0);
    expect(past.livestock_n_kg).toBe(0);

    const hayPad = body.paddocks.find((p) => p.location_id === world.hayField.id);
    expect(hayPad.still_in_storage_n_kg).toBeGreaterThan(0);

    const singleRes = await runToolCall({
      name: 'paddock_imported_fertility',
      args: { intent: 'test', location_id: world.pasture.id, start: '2026-06-01', end: '2026-06-30' },
      db: createDb(world),
      now: () => NOW_MS,
    });
    expect(singleRes.isError).toBe(false);
    expect(singleRes.envelope.result.farm_balance).toBeUndefined();
    expect(singleRes.envelope.result.paddocks).toHaveLength(1);
  });

  it('C21 leaves existing paddock numbers unchanged when there is no manure', async () => {
    const world = buildWorld({ withManure: false });
    const res = await runToolCall({
      name: 'paddock_imported_fertility',
      args: { intent: 'test', start: '2026-06-01', end: '2026-06-30' },
      db: createDb(world),
      now: () => NOW_MS,
    });
    expect(res.isError).toBe(false);
    const past = res.envelope.result.paddocks.find((p) => p.location_id === world.pasture.id);
    expect(past.manure_spread_in_n_kg).toBe(0);
    expect(past.manure_hauled_in_n_kg).toBe(0);
    expect(past.fertilizer_n_kg).toBe(0);
    expect(past.transferred_in_n_kg).toBe(0);
    expect(past.net_n_kg).toBe(0);
    expect(res.envelope.result.paddocks.find((p) => p.location_id === world.manureCrop.id)).toBeUndefined();
  });
});
