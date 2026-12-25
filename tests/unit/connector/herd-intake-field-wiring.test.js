/** herd_intake event-scope field wiring, through runToolCall and the fake DB. */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import '../../../src/calcs/register-all.js';
import { computeEventDmiActual, projectMeasuredRunout } from '../../../src/calcs/event-dmi-actual.js';
import { f1HaySpans } from '../../../src/calcs/f1-close-allocation.js';
import { presenceDaysBetween, withZone } from '../../../src/calcs/primitives/time.js';
import { deriveEventStartDate, deriveEventStartTime } from '../../../src/features/events/rotation-calendar/location-metrics.js';
import * as Operation from '../../../src/entities/operation.js';
import * as Farm from '../../../src/entities/farm.js';
import * as Location from '../../../src/entities/location.js';
import * as ForageType from '../../../src/entities/forage-type.js';
import * as AnimalClass from '../../../src/entities/animal-class.js';
import * as Animal from '../../../src/entities/animal.js';
import * as Membership from '../../../src/entities/animal-group-membership.js';
import * as Group from '../../../src/entities/group.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindow from '../../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../../src/entities/event-group-window.js';
import * as FeedType from '../../../src/entities/feed-type.js';
import * as FeedEntry from '../../../src/entities/event-feed-entry.js';
import * as FeedCheck from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItem from '../../../src/entities/event-feed-check-item.js';
import * as PaddockObservation from '../../../src/entities/paddock-observation.js';

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TZ = 'America/New_York';
const AS_OF = '2026-12-25';
const NOW_MS = Date.parse('2026-12-25T15:00:00.000Z');
const BALE_KG = 272.16;
const DM_PCT = 90;
const OPEN = '2026-12-18';

function makeFakeDb(opId, tables) {
  return {
    actorUserId: uid(9001),
    async rpc(name) {
      if (name === 'connector_begin_call') {
        return {
          call_id: uid(9002), allowed: true, refusal: null,
          farm: { operation_id: opId, operation_name: 'Wiring Farm', farms: [] },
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

function byId(list) {
  return Object.fromEntries((list ?? []).map((row) => [row.id, row]));
}

/**
 * Open no-pasture stays, one grazing stay with a pre-graze observation, and one closed stay.
 * 40 head x 500 kg at 2.5% on one lot. Each stay has its own pasture so paddock rows stay separate.
 */
function buildWorld() {
  const opId = uid(1);
  const tables = {};
  const records = {};
  let n = 10;
  const next = () => uid(n++);
  const put = (table, mod, data) => {
    const rec = mod.create({ operationId: opId, id: data.id ?? next(), ...data });
    (records[table] ??= []).push(rec);
    (tables[table] ??= []).push(mod.toSupabaseShape(rec));
    return rec;
  };

  const op = Operation.create({ id: opId, name: 'Wiring Farm', timezone: TZ, unitSystem: 'metric' });
  tables.operations = [Operation.toSupabaseShape(op)];
  const farm = put('farms', Farm, { name: 'Main Farm' });
  const cowClass = put('animal_classes', AnimalClass, {
    name: 'Beef Cow', species: 'beef_cattle', role: 'cow', defaultWeightKg: 500, dmiPct: 2.5,
  });
  const herd = put('groups', Group, { name: 'Cow Herd' });
  const lot = put('animals', Animal, {
    farmId: farm.id, classId: cowClass.id, sex: 'female', isBulk: true, bulkHeadCount: 40, active: true, tagNum: 'LOT',
  });
  put('animal_group_memberships', Membership, { groupId: herd.id, animalId: lot.id, dateJoined: '2026-01-01' });
  const hay = put('feed_types', FeedType, { name: 'Grass Hay', category: 'hay', unit: 'bale', dmPct: DM_PCT });
  const orchard = put('forage_types', ForageType, {
    name: 'Orchard grass', dmKgPerCmPerHa: 110, minResidualHeightCm: 5, utilizationPct: 70,
  });

  const place = (name, extra = {}) => put('locations', Location, {
    farmId: farm.id, name, type: 'land', landUse: 'pasture', areaHectares: 2, ...extra,
  });
  const yard = place('Yard');
  const checkedYard = place('Checked yard');
  const bandYard = place('Band yard');
  const closedYard = place('Closed yard');
  const meadow = place('Meadow', { areaHectares: 4, forageTypeId: orchard.id });

  function deliver(eventId, locationId, date, quantity) {
    put('event_feed_entries', FeedEntry, {
      eventId, locationId, feedTypeId: hay.id, kind: 'inventory_feeding',
      date, time: '09:00', quantity, entryType: 'delivery',
      unitSnapshot: 'bale', weightPerUnitKgSnapshot: BALE_KG, dmPctSnapshot: DM_PCT,
    });
  }
  function check(eventId, locationId, date, time, remaining) {
    const row = put('event_feed_checks', FeedCheck, { eventId, date, time });
    put('event_feed_check_items', FeedCheckItem, {
      feedCheckId: row.id, locationId, feedTypeId: hay.id, batchId: null,
      remainingQuantity: remaining, unitSnapshot: 'bale', weightPerUnitKgSnapshot: BALE_KG, dmPctSnapshot: DM_PCT,
    });
  }
  function stay({ location, start, end = null, noPasture = true }) {
    const ev = put('events', EventEntity, {
      farmId: farm.id, dateOut: end, timeOut: end ? '08:00' : null,
    });
    const pw = put('event_paddock_windows', PaddockWindow, {
      eventId: ev.id, locationId: location.id, dateOpened: start, timeOpened: '08:00',
      dateClosed: end, timeClosed: end ? '08:00' : null, noPasture,
    });
    const gw = put('event_group_windows', GroupWindow, {
      eventId: ev.id, groupId: herd.id, dateJoined: start, timeJoined: '08:00',
      dateLeft: end, timeLeft: end ? '08:00' : null, headCount: 40, avgWeightKg: 500,
    });
    return { ev, pw, gw };
  }

  const mirror = stay({ location: yard, start: OPEN });
  deliver(mirror.ev.id, yard.id, '2026-12-18', 10);
  deliver(mirror.ev.id, yard.id, '2026-12-19', 6);

  const checked = stay({ location: checkedYard, start: OPEN });
  deliver(checked.ev.id, checkedYard.id, '2026-12-18', 10);
  deliver(checked.ev.id, checkedYard.id, '2026-12-19', 6);
  check(checked.ev.id, checkedYard.id, '2026-12-22', '08:00', 16);
  check(checked.ev.id, checkedYard.id, '2026-12-24', '08:00', 6);

  const band = stay({ location: bandYard, start: OPEN });
  deliver(band.ev.id, bandYard.id, OPEN, 16);
  check(band.ev.id, bandYard.id, '2026-12-24', '12:00', 3);

  const closed = stay({ location: closedYard, start: '2026-12-01', end: '2026-12-10' });
  deliver(closed.ev.id, closedYard.id, '2026-12-01', 8);

  const graze = stay({ location: meadow, start: OPEN, noPasture: false });
  put('paddock_observations', PaddockObservation, {
    locationId: meadow.id, observedAt: '2026-12-17T15:00:00.000Z', type: 'open', source: 'event',
    sourceId: graze.pw.id, forageHeightCm: 20, forageCoverPct: 80,
  });

  return {
    opId, tables, records, herd,
    mirror: mirror.ev, checked: checked.ev, band: band.ev, closed: closed.ev, graze: graze.ev,
  };
}

function sliceEvent(world, eventId) {
  const ev = world.records.events.find((row) => row.id === eventId);
  const evPws = world.records.event_paddock_windows.filter((row) => row.eventId === eventId);
  const evGws = world.records.event_group_windows.filter((row) => row.eventId === eventId);
  const feedEntries = world.records.event_feed_entries.filter((row) => row.eventId === eventId);
  const feedChecks = world.records.event_feed_checks.filter((row) => row.eventId === eventId);
  const checkIds = new Set(feedChecks.map((row) => row.id));
  const feedCheckItems = world.records.event_feed_check_items.filter((row) => checkIds.has(row.feedCheckId));
  const dateIn = deriveEventStartDate(ev.id, { paddockWindows: evPws, groupWindows: evGws, event: ev }) || ev.dateIn || null;
  const event = { ...ev, dateIn };
  const batches = byId(world.records.batches);
  const feedTypes = byId(world.records.feed_types);
  return {
    ev, event, dateIn, evPws, evGws, feedEntries, feedChecks, feedCheckItems, batches, feedTypes,
    actualCtx: {
      event,
      feedEntries, feedChecks, feedCheckItems,
      paddockWindows: evPws, groupWindows: evGws,
      memberships: world.records.animal_group_memberships,
      animals: world.records.animals,
      animalWeightRecords: world.records.animal_weight_records ?? [],
      animalClasses: byId(world.records.animal_classes),
      calvingRecords: world.records.animal_calving_records ?? [],
      animalLactationPeriods: [],
      locations: byId(world.records.locations),
      batches, feedTypes,
    },
  };
}

function measuredRunoutDays(runout, nowMs) {
  if (!runout?.show) return null;
  if (runout.alreadyPast) return 0;
  return Math.round(presenceDaysBetween(nowMs, runout.runOutAt.getTime()) * 100) / 100;
}

const world = buildWorld();
const db = makeFakeDb(world.opId, world.tables);

async function read(name, args) {
  const out = await runToolCall({
    name,
    args: { intent: 'Check herd intake field wiring', ...args },
    db,
    now: () => NOW_MS,
  });
  expect(out.isError, JSON.stringify(out.envelope?.error ?? null)).toBe(false);
  return out.envelope.result;
}

function eventRow(result, eventId) {
  return result.items.find((row) => row.event_id === eventId);
}

describe('herd_intake event-scope field wiring', () => {
  it('matches event_feed_outlook for an open no-pasture event with 16 bales and no checks', async () => {
    const intake = await read('herd_intake', { scope: 'event', event_id: world.mirror.id, as_of: AS_OF });
    const outlook = await read('event_feed_outlook', { event_id: world.mirror.id });
    const row = eventRow(intake, world.mirror.id);
    const projected = outlook.events.find((row) => row.event_id === world.mirror.id);
    expect(row.feed_days_left.reason).toBe('ok');
    expect(projected.reason).toBe('ok');
    expect(row.feed_days_left.days).toBe(projected.days);
    expect(row.feed_days_left.display).toBe(projected.display.label);
    expect(row.demand_dm.kg_per_day).toBe(projected.demand_kg_per_day);
    expect(row.started_units).toBe(16);
  });

  it('wires measured intake to computeEventDmiActual when that event has feed checks', async () => {
    const intake = await read('herd_intake', { scope: 'event', event_id: world.checked.id, as_of: AS_OF });
    const row = eventRow(intake, world.checked.id);
    const slice = sliceEvent(world, world.checked.id);
    const actual = withZone(TZ, () => computeEventDmiActual(slice.actualCtx, { today: AS_OF }));
    expect(actual.show).toBe(true);
    expect(row.actual_vs_target.measured_days).toBeGreaterThan(0);
    expect(row.actual_vs_target.measured_days).toBe(actual.days);
    expect(row.actual_vs_target.actual_dm_kg_per_day).toBe(actual.hayKgPerDay);
    expect(row.actual_vs_target.variance).not.toBeNull();
  });

  it('reports measured run-out days from projectMeasuredRunout, and null inside the band', async () => {
    const off = await read('herd_intake', { scope: 'event', event_id: world.checked.id, as_of: AS_OF });
    const band = await read('herd_intake', { scope: 'event', event_id: world.band.id, as_of: AS_OF });
    const offRow = eventRow(off, world.checked.id);
    const bandRow = eventRow(band, world.band.id);

    const compared = withZone(TZ, () => {
      const runFor = (eventId) => {
        const slice = sliceEvent(world, eventId);
        const actual = computeEventDmiActual(slice.actualCtx, { today: AS_OF });
        const runout = actual?.show ? projectMeasuredRunout(actual, {
          event: slice.event,
          feedEntries: slice.feedEntries,
          feedChecks: slice.feedChecks,
          feedCheckItems: slice.feedCheckItems,
          batches: slice.batches,
          feedTypes: slice.feedTypes,
        }, { now: NOW_MS }) : null;
        return { actual, runout, days: measuredRunoutDays(runout, NOW_MS) };
      };
      return { off: runFor(world.checked.id), band: runFor(world.band.id) };
    });

    expect(compared.off.runout?.show).toBe(true);
    expect(typeof offRow.actual_vs_target.measured_runout_days).toBe('number');
    expect(offRow.actual_vs_target.measured_runout_days).toBeGreaterThanOrEqual(0);
    expect(offRow.actual_vs_target.measured_runout_days).toBe(compared.off.days);

    expect(compared.band.actual.show).toBe(true);
    expect(compared.band.runout?.show).toBe(false);
    expect(compared.band.runout?.reason).toBe('within_band');
    expect(bandRow.actual_vs_target.measured_runout_days).toBeNull();
  });

  it('matches event_feed_outlook for an open grazing event with a pre-graze observation', async () => {
    const intake = await read('herd_intake', { scope: 'event', event_id: world.graze.id, as_of: AS_OF });
    const outlook = await read('event_feed_outlook', { event_id: world.graze.id });
    const row = eventRow(intake, world.graze.id);
    const projected = outlook.events.find((row) => row.event_id === world.graze.id);
    expect(['ok', 'depleted']).toContain(projected.reason);
    expect(row.feed_days_left.days).toBe(projected.days);
    expect(row.feed_days_left.reason).toBe(projected.reason);
  });

  it('sets stored_pct to 100 minus pasture_pct in event, group, and paddock scopes', async () => {
    const event = await read('herd_intake', { scope: 'event', as_of: AS_OF });
    const group = await read('herd_intake', { scope: 'group', group_id: world.herd.id, as_of: AS_OF });
    const paddock = await read('herd_intake', { scope: 'paddock', as_of: AS_OF });
    for (const result of [event, group, paddock]) {
      const splits = result.items.map((row) => row.split_pct).filter(Boolean);
      expect(splits.length).toBeGreaterThan(0);
      for (const split of splits) {
        expect(typeof split.pasture_pct).toBe('number');
        expect(split.stored_pct).toBe(split.pasture_pct == null ? null : 100 - split.pasture_pct);
      }
    }
  });

  it('counts f1 spans from f1HaySpans for an event with checks', async () => {
    const intake = await read('herd_intake', { scope: 'event', event_id: world.checked.id, as_of: AS_OF });
    const row = eventRow(intake, world.checked.id);
    const slice = sliceEvent(world, world.checked.id);
    const spans = withZone(TZ, () => f1HaySpans({
      eventId: slice.ev.id,
      openDate: slice.dateIn,
      openTime: deriveEventStartTime(slice.ev.id, slice.dateIn, { paddockWindows: slice.evPws, groupWindows: slice.evGws }),
      feedEntries: slice.feedEntries,
      feedChecks: slice.feedChecks,
      feedCheckItems: slice.feedCheckItems,
      batches: slice.batches,
      feedTypes: slice.feedTypes,
      dateOut: slice.ev.dateOut ?? null,
    }));
    expect(row.stored_dm_fed.f1_span_count).toBe(spans.eventSpans.length);
    expect(row.stored_dm_fed.f1_span_count).toBeGreaterThan(0);
  });

  it('leaves event stocking efficiency null and keeps the paddock animal-unit shape', async () => {
    const event = await read('herd_intake', { scope: 'event', as_of: AS_OF });
    expect(event.items.length).toBeGreaterThan(0);
    for (const row of event.items) expect(row.stocking_efficiency).toBeNull();
    expect(event.unknown.filter((reason) => reason === 'event-stocking-efficiency-unavailable'))
      .toEqual(['event-stocking-efficiency-unavailable']);

    const paddock = await read('herd_intake', { scope: 'paddock', as_of: AS_OF });
    const stocked = paddock.items.filter((row) => row.stocking_efficiency != null);
    expect(stocked.length).toBeGreaterThan(0);
    for (const row of stocked) {
      expect(Object.keys(row.stocking_efficiency).sort()).toEqual(['actual_auds', 'partial']);
      expect(typeof row.stocking_efficiency.actual_auds).toBe('number');
      expect(typeof row.stocking_efficiency.partial).toBe('boolean');
    }
    expect(paddock.unknown).not.toContain('event-stocking-efficiency-unavailable');
  });

  it('leaves feed days and demand null on a closed event', async () => {
    const intake = await read('herd_intake', { scope: 'event', event_id: world.closed.id, as_of: AS_OF });
    const row = eventRow(intake, world.closed.id);
    expect(row.feed_days_left).toBeNull();
    expect(row.demand_dm.kg_per_day).toBeNull();
  });
});
