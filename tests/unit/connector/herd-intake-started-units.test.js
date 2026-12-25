/** herd_intake started_units: per-pool DMI-1a, summed, through runToolCall. */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import '../../../src/calcs/register-all.js';
import * as Operation from '../../../src/entities/operation.js';
import * as Farm from '../../../src/entities/farm.js';
import * as Location from '../../../src/entities/location.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindow from '../../../src/entities/event-paddock-window.js';
import * as FeedType from '../../../src/entities/feed-type.js';
import * as FeedEntry from '../../../src/entities/event-feed-entry.js';
import * as FeedCheck from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItem from '../../../src/entities/event-feed-check-item.js';

const uid = (fam, n) => `00000000-0000-4000-8000-${String(fam).padStart(4, '0')}${String(n).padStart(8, '0')}`;
const BALE_KG = 272.16;
const DM_PCT = 90;

function makeFakeDb({ opId, tables }) {
  return {
    actorUserId: uid(9, 1),
    async rpc(name) {
      if (name === 'connector_begin_call') {
        return {
          call_id: uid(9, 11), allowed: true, refusal: null,
          farm: { operation_id: opId, operation_name: 'Test Farm', farms: [] },
          connection: { id: uid(9, 2), kind: 'farm_assistant', label: 'FA', client: 'grok_bot', access_level: 'look_only' },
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

/**
 * One event, one pasture, count-unit hay unless an entry overrides the snapshot.
 * `rowOrder` is the order the fake DB returns feed rows (ascending or descending).
 * A removal is a pool_removal. `residualCheck` ties that removal to a check on this event.
 */
function buildCase({ fam, rowOrder = 'asc', feeds, entries = [], checks = [] }) {
  const opId = uid(fam, 1);
  const tables = {};
  let seq = 10;
  const nextId = () => uid(fam, seq++);
  const put = (table, mod, data) => {
    const rec = mod.create({ operationId: opId, id: data.id ?? nextId(), ...data });
    (tables[table] ??= []).push(mod.toSupabaseShape(rec));
    return rec;
  };
  const op = Operation.create({ id: opId, name: 'Started Units Farm', timezone: 'America/New_York', unitSystem: 'imperial' });
  tables.operations = [Operation.toSupabaseShape(op)];
  const farm = put('farms', Farm, { name: 'Main Farm' });
  const loc = put('locations', Location, {
    farmId: farm.id, name: 'North Pasture', type: 'land', landUse: 'pasture', areaHectares: 2,
  });
  const ev = put('events', EventEntity, { farmId: farm.id });
  put('event_paddock_windows', PaddockWindow, { eventId: ev.id, locationId: loc.id, dateOpened: '2026-11-09' });

  const feedIds = {};
  for (const feed of feeds) {
    const row = put('feed_types', FeedType, { name: feed.name, category: 'hay', unit: 'bale', dmPct: DM_PCT });
    feedIds[feed.key] = row.id;
  }

  const checkRows = [];
  for (const check of checks) {
    const c = put('event_feed_checks', FeedCheck, { eventId: ev.id, date: check.date, time: check.time });
    checkRows.push(c);
    for (const item of check.items) {
      put('event_feed_check_items', FeedCheckItem, {
        feedCheckId: c.id, locationId: loc.id, feedTypeId: feedIds[item.feed], batchId: null,
        remainingQuantity: item.remaining,
        unitSnapshot: 'bale', weightPerUnitKgSnapshot: BALE_KG, dmPctSnapshot: DM_PCT,
      });
    }
  }

  for (const entry of entries) {
    const removal = entry.entryType === 'removal';
    const residual = entry.residualCheck != null;
    put('event_feed_entries', FeedEntry, {
      eventId: ev.id,
      locationId: loc.id,
      feedTypeId: feedIds[entry.feed],
      batchId: null,
      kind: removal ? 'pool_removal' : 'inventory_feeding',
      entryType: removal ? 'removal' : 'delivery',
      date: entry.date,
      time: entry.time,
      quantity: entry.quantity,
      unitSnapshot: entry.unitSnapshot ?? 'bale',
      weightPerUnitKgSnapshot: entry.weightPerUnitKgSnapshot === undefined ? BALE_KG : entry.weightPerUnitKgSnapshot,
      dmPctSnapshot: entry.dmPctSnapshot === undefined ? DM_PCT : entry.dmPctSnapshot,
      destinationType: residual ? 'event' : (removal ? 'batch' : null),
      destinationEventId: residual ? ev.id : null,
      transferId: residual ? checkRows[entry.residualCheck].id : (removal ? nextId() : null),
    });
  }

  if (rowOrder === 'desc') {
    for (const table of ['event_feed_entries', 'event_feed_checks', 'event_feed_check_items']) {
      if (tables[table]) tables[table].reverse();
    }
  }
  return { opId, ev, tables };
}

const HAY = [{ key: 'f1', name: 'Grass Hay' }];
const TWO = [{ key: 'f1', name: 'Grass Hay' }, { key: 'f2', name: 'Alfalfa' }];

const CASES = [
  {
    name: 'check after the only delivery',
    expect: 0.66,
    feeds: HAY,
    entries: [{ feed: 'f1', date: '2026-11-11', time: '10:00', quantity: 4 }],
    checks: [{ date: '2026-11-17', time: '12:04', items: [{ feed: 'f1', remaining: 0.66 }] }],
  },
  {
    name: 'check, then a later delivery of 2',
    expect: 2.66,
    feeds: HAY,
    entries: [
      { feed: 'f1', date: '2026-11-11', time: '10:00', quantity: 4 },
      { feed: 'f1', date: '2026-11-18', time: '09:00', quantity: 2 },
    ],
    checks: [{ date: '2026-11-17', time: '12:04', items: [{ feed: 'f1', remaining: 0.66 }] }],
  },
  {
    name: 'delivery at the same date and time as the check',
    expect: 2.66,
    feeds: HAY,
    entries: [
      { feed: 'f1', date: '2026-11-11', time: '10:00', quantity: 4 },
      { feed: 'f1', date: '2026-11-17', time: '12:04', quantity: 2 },
    ],
    checks: [{ date: '2026-11-17', time: '12:04', items: [{ feed: 'f1', remaining: 0.66 }] }],
  },
  {
    name: 'removal of 0.5 after the check',
    expect: 0.16,
    feeds: HAY,
    entries: [
      { feed: 'f1', date: '2026-11-11', time: '10:00', quantity: 4 },
      { feed: 'f1', date: '2026-11-18', time: '09:00', quantity: 0.5, entryType: 'removal' },
    ],
    checks: [{ date: '2026-11-17', time: '12:04', items: [{ feed: 'f1', remaining: 0.66 }] }],
  },
  {
    name: 'residual-marked zero check',
    expect: 0,
    feeds: HAY,
    entries: [
      { feed: 'f1', date: '2026-11-11', time: '10:00', quantity: 4 },
      { feed: 'f1', date: '2026-11-17', time: '12:04', quantity: 1.5, entryType: 'removal', residualCheck: 0 },
    ],
    checks: [{ date: '2026-11-17', time: '12:04', items: [{ feed: 'f1', remaining: 0 }] }],
  },
  {
    name: 'partial latest check',
    expect: 3.16,
    feeds: TWO,
    entries: [{ feed: 'f1', date: '2026-11-18', time: '09:00', quantity: 1 }],
    checks: [
      { date: '2026-11-15', time: '09:00', items: [{ feed: 'f2', remaining: 1.5 }] },
      { date: '2026-11-17', time: '12:04', items: [{ feed: 'f1', remaining: 0.66 }] },
    ],
  },
  {
    name: 'no check, 4 delivered',
    expect: 4,
    feeds: HAY,
    entries: [{ feed: 'f1', date: '2026-11-11', time: '10:00', quantity: 4 }],
    checks: [],
  },
  {
    name: 'no check, 4 delivered and 1 removed',
    expect: 3,
    feeds: HAY,
    entries: [
      { feed: 'f1', date: '2026-11-11', time: '10:00', quantity: 4 },
      { feed: 'f1', date: '2026-11-12', time: '10:00', quantity: 1, entryType: 'removal' },
    ],
    checks: [],
  },
  {
    name: 'unknown mass is null, not zero',
    expect: null,
    feeds: [{ key: 'f1', name: 'Grass Hay' }, { key: 'unk', name: 'Mystery' }],
    entries: [
      { feed: 'f1', date: '2026-11-11', time: '10:00', quantity: 4 },
      {
        feed: 'unk', date: '2026-11-12', time: '10:00', quantity: 3,
        unitSnapshot: 'flake', weightPerUnitKgSnapshot: null, dmPctSnapshot: null,
      },
    ],
    checks: [],
  },
];

describe('herd_intake started_units (DMI-1a, event scope)', () => {
  let fam = 20;
  for (const rowOrder of ['asc', 'desc']) {
    for (const spec of CASES) {
      it(`${spec.name}, DB rows ${rowOrder}`, async () => {
        const world = buildCase({ fam: fam++, rowOrder, ...spec });
        const out = await runToolCall({
          name: 'herd_intake',
          args: { intent: 'how much feed is started', scope: 'event', event_id: world.ev.id, as_of: '2026-11-20' },
          db: makeFakeDb({ opId: world.opId, tables: world.tables }),
        });
        expect(out.isError).toBe(false);
        const row = out.envelope.result.items.find((item) => item.event_id === world.ev.id);
        expect(row).toBeTruthy();
        expect(row).not.toHaveProperty('started_units_by_pool');
        if (spec.expect == null) expect(row.started_units).toBeNull();
        else if (Number.isInteger(spec.expect)) expect(row.started_units).toBe(spec.expect);
        else expect(row.started_units).toBeCloseTo(spec.expect, 10);
      });
    }
  }
});
