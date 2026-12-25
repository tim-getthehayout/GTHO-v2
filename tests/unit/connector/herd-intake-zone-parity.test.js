/**
 * herd_intake output with timestamptz calvings is the same in UTC,
 * America/New_York and Pacific/Honolulu, for a full-season event, group and
 * paddock read and for a 1-day window. One process has one TZ, so this file
 * is run under each of those three zones; the farm zone is also looped here.
 */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import '../../../src/calcs/register-all.js';
import { ENTITY_MODULES } from '../../../src/features/connector/server/entity-modules.js';
import * as Operation from '../../../src/entities/operation.js';
import * as Farm from '../../../src/entities/farm.js';
import * as Location from '../../../src/entities/location.js';
import * as AnimalClass from '../../../src/entities/animal-class.js';
import * as Animal from '../../../src/entities/animal.js';
import * as AnimalWeight from '../../../src/entities/animal-weight-record.js';
import * as Calving from '../../../src/entities/animal-calving-record.js';
import * as Group from '../../../src/entities/group.js';
import * as Membership from '../../../src/entities/animal-group-membership.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindow from '../../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../../src/entities/event-group-window.js';
import * as FeedType from '../../../src/entities/feed-type.js';
import * as Batch from '../../../src/entities/batch.js';
import * as FeedEntry from '../../../src/entities/event-feed-entry.js';
import * as FeedCheck from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItem from '../../../src/entities/event-feed-check-item.js';

const FarmSettings = ENTITY_MODULES.farm_settings;
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AS_OF = '2026-08-15';
const CALVED_AT = '2026-03-15T15:00:00.000Z';
const ZONES = ['UTC', 'America/New_York', 'Pacific/Honolulu'];
const NOW = () => Date.parse('2026-08-15T16:00:00Z');

// Captured from the current allocation (kg, rounded to 6 decimals). A math or window change moves these.
const PINNED = {
  eventSeason: [
    { pasture: 19.5, stored: 580.5, known: true, partial: false },
    { pasture: 19.5, stored: 580.5, known: true, partial: false },
  ],
  groupSeason: [
    { pasture: 19.5, stored: 580.5, known: true, partial: false, head: 4 },
    { pasture: 19.5, stored: 580.5, known: true, partial: false, head: 4 },
  ],
  paddockSeason: [
    { pasture: 19.5, stored: 580.5, known: true, partial: false },
    { pasture: 19.5, stored: 580.5, known: true, partial: false },
  ],
  eventDay: [
    { pasture: 1.707113, stored: 58.292887, known: true, partial: false },
  ],
};

function makeFakeDb(opId, tables) {
  return {
    actorUserId: uid(9001),
    async rpc(name) {
      if (name === 'connector_begin_call') {
        return {
          call_id: uid(9002), allowed: true, refusal: null,
          farm: { operation_id: opId, operation_name: 'Parity Farm', farms: [] },
          connection: { id: uid(9003), kind: 'farm_assistant', label: 'FA', client: 'grok_bot', access_level: 'look_only' },
          onboarding_session: null, schema_version: 75,
        };
      }
      return null;
    },
    async select(table, params) {
      const list = tables[table] ?? [];
      const offset = Number(params.get('offset') || 0);
      const limit = Number(params.get('limit') || 500);
      return list.slice(offset, offset + limit);
    },
  };
}

function buildWorld(timezone) {
  const opId = uid(1);
  const tables = {};
  let n = 10;
  const next = () => uid(n++);
  const put = (table, mod, data) => {
    const rec = mod.create({ operationId: opId, id: data.id ?? next(), ...data });
    (tables[table] ??= []).push(mod.toSupabaseShape(rec));
    return rec;
  };
  const op = Operation.create({ id: opId, name: 'Parity Farm', timezone, unitSystem: 'metric' });
  tables.operations = [Operation.toSupabaseShape(op)];
  const farm = put('farms', Farm, { name: 'Main Farm' });
  put('farm_settings', FarmSettings, { farmId: farm.id });

  const east = put('locations', Location, {
    farmId: farm.id, name: 'East Pasture', type: 'land', landUse: 'pasture', areaHectares: 4,
  });
  const west = put('locations', Location, {
    farmId: farm.id, name: 'West Pasture', type: 'land', landUse: 'pasture', areaHectares: 2,
  });
  const cowClass = put('animal_classes', AnimalClass, {
    name: 'Beef Cow', species: 'beef_cattle', role: 'cow', defaultWeightKg: 500, dmiPct: 2.5, dmiPctLactating: 3,
  });
  const herdA = put('groups', Group, { name: 'Herd A' });
  const herdB = put('groups', Group, { name: 'Herd B' });
  const hay = put('feed_types', FeedType, { name: 'Grass Hay', category: 'hay', unit: 'bale', dmPct: 86 });
  const batch = put('batches', Batch, {
    farmId: farm.id, feedTypeId: hay.id, name: '2026 First Cut', quantity: 100, remaining: 90, unit: 'bale', weightPerUnitKg: 450, dmPct: 86,
  });

  const stays = [
    { group: herdA, loc: east, start: '2026-06-01', end: '2026-06-11' },
    { group: herdB, loc: west, start: '2026-06-12', end: '2026-06-22' },
  ];
  for (const stay of stays) {
    for (let i = 0; i < 4; i += 1) {
      const animal = put('animals', Animal, {
        farmId: farm.id, classId: cowClass.id, sex: 'female', tagNum: `${stay.group.name}-${i}`, active: true,
      });
      put('animal_weight_records', AnimalWeight, {
        animalId: animal.id, weightKg: 500, recordedAt: '2026-01-15T15:00:00.000Z', source: 'manual',
      });
      put('animal_calving_records', Calving, { damId: animal.id, calvedAt: CALVED_AT, stillbirth: false });
      put('animal_group_memberships', Membership, { groupId: stay.group.id, animalId: animal.id, dateJoined: '2026-01-01' });
    }
    const event = put('events', EventEntity, { farmId: farm.id, dateOut: stay.end, timeOut: '08:00' });
    put('event_paddock_windows', PaddockWindow, {
      eventId: event.id, locationId: stay.loc.id, dateOpened: stay.start, timeOpened: '08:00', dateClosed: stay.end, timeClosed: '08:00',
    });
    put('event_group_windows', GroupWindow, {
      eventId: event.id, groupId: stay.group.id, dateJoined: stay.start, timeJoined: '08:00', dateLeft: stay.end, timeLeft: '08:00',
      headCount: 4, avgWeightKg: 500,
    });
    put('event_feed_entries', FeedEntry, {
      eventId: event.id, batchId: batch.id, locationId: stay.loc.id, feedTypeId: hay.id,
      date: stay.start, time: '09:00', quantity: 2, entryType: 'delivery', kind: 'inventory_feeding',
      weightPerUnitKgSnapshot: 450, dmPctSnapshot: 86, unitSnapshot: 'bale',
    });
    const check = put('event_feed_checks', FeedCheck, {
      eventId: event.id, date: stay.end, time: '08:00', isCloseReading: true,
    });
    put('event_feed_check_items', FeedCheckItem, {
      feedCheckId: check.id, locationId: stay.loc.id, feedTypeId: hay.id, batchId: batch.id,
      remainingQuantity: 0.5, weightPerUnitKgSnapshot: 450, dmPctSnapshot: 86, unitSnapshot: 'bale',
    });
  }
  return { opId, tables };
}

function roundKg(n) {
  if (n == null || !Number.isFinite(n)) return n ?? null;
  return Math.round(n * 1e6) / 1e6;
}

function project(result) {
  return (result.items || []).map((item) => {
    const row = {
      pasture: roundKg(item.pasture_dm_eaten?.kg ?? null),
      stored: roundKg(item.stored_dm_fed?.kg ?? null),
      known: item.pasture_dm_eaten?.known ?? null,
      partial: item.pasture_dm_eaten?.partial ?? null,
    };
    if (item.head_count != null) row.head = item.head_count;
    return row;
  });
}

async function read(db, args) {
  const out = await runToolCall({ name: 'herd_intake', args: { intent: 'How much pasture did the herd eat?', ...args }, db, now: NOW });
  expect(out.isError, JSON.stringify(out.envelope?.error ?? null)).toBe(false);
  return out.envelope.result;
}

describe('herd_intake three-zone parity', () => {
  it('matches full-season event, group and paddock output and a 1-day window', async () => {
    const byZone = {};
    for (const tz of ZONES) {
      const { opId, tables } = buildWorld(tz);
      const db = makeFakeDb(opId, tables);
      const eventSeason = await read(db, { as_of: AS_OF });
      const groupSeason = await read(db, { scope: 'group', as_of: AS_OF });
      const paddockSeason = await read(db, { scope: 'paddock', as_of: AS_OF });
      const eventDay = await read(db, { window_start: '2026-06-05', window_end: '2026-06-05', as_of: AS_OF });
      byZone[tz] = {
        eventSeason: project(eventSeason),
        groupSeason: project(groupSeason),
        paddockSeason: project(paddockSeason),
        eventDay: project(eventDay),
      };
    }
    expect(byZone['America/New_York']).toEqual(byZone.UTC);
    expect(byZone['Pacific/Honolulu']).toEqual(byZone.UTC);
    const got = byZone.UTC;
    expect(got.eventSeason.some((row) => row.pasture > 0)).toBe(true);
    expect(got.groupSeason.some((row) => row.pasture > 0)).toBe(true);
    expect(got.paddockSeason.some((row) => row.pasture > 0)).toBe(true);
    expect(got.eventDay.some((row) => row.pasture > 0)).toBe(true);
    expect(got).toEqual(PINNED);
  });
});
