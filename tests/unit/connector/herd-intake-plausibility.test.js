/** herd_intake FED-7 plausibility: the latest feed check is passed with its id so a real warning fires. */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import '../../../src/calcs/register-all.js';
import * as Operation from '../../../src/entities/operation.js';
import * as Farm from '../../../src/entities/farm.js';
import * as Location from '../../../src/entities/location.js';
import * as AnimalClass from '../../../src/entities/animal-class.js';
import * as Animal from '../../../src/entities/animal.js';
import * as AnimalWeight from '../../../src/entities/animal-weight-record.js';
import * as Membership from '../../../src/entities/animal-group-membership.js';
import * as Group from '../../../src/entities/group.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindow from '../../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../../src/entities/event-group-window.js';
import * as FeedType from '../../../src/entities/feed-type.js';
import * as FeedEntry from '../../../src/entities/event-feed-entry.js';
import * as FeedCheck from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItem from '../../../src/entities/event-feed-check-item.js';
import { feedCheckPlausibility } from '../../../src/calcs/feed-check-plausibility.js';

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
          onboarding_session: null, schema_version: 74,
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
 * Corral vectors from the 2026-11-17 FED-7 brief: one 4-bale delivery on Nov 11,
 * remainings 4 / 3.25 / 2.25 / 0.75 / 0.66; the Nov 17 reading warns low (~30%).
 * 22 head x 120 kg at the confinement corral. `checkOrder` controls row order from the DB.
 */
function buildCorral({ fam = 7, checkOrder = 'asc' } = {}) {
  const opId = uid(fam, 1);
  const records = {};
  const tables = {};
  const put = (key, table, mod, data) => {
    const rec = mod.create({ operationId: opId, ...data });
    (records[key] ??= []).push(rec);
    (tables[table] ??= []).push(mod.toSupabaseShape(rec));
    return rec;
  };
  const op = Operation.create({ id: opId, name: 'Corral Farm', timezone: 'America/New_York', unitSystem: 'imperial' });
  records.operations = [op];
  tables.operations = [Operation.toSupabaseShape(op)];
  const farm = put('farms', 'farms', Farm, { id: uid(fam, 2), name: 'Main Farm' });
  const corral = put('locations', 'locations', Location, { id: uid(fam, 12), farmId: farm.id, name: 'Corral', type: 'confinement', areaHectares: 0.2 });
  put('animalClasses', 'animal_classes', AnimalClass, { id: uid(fam, 20), name: 'Heifer', species: 'cattle', role: 'heifer', defaultWeightKg: 120, dmiPct: 2.5 });
  const cls = records.animalClasses[0];
  const groups = [];
  [['a', 10], ['b', 8], ['c', 4]].forEach(([g, head], i) => {
    groups.push({ g: put('groups', 'groups', Group, { id: uid(fam, 21 + i), farmId: farm.id, name: `Group ${g}`, species: 'cattle' }), head });
  });
  const ev = put('events', 'events', EventEntity, { id: uid(fam, 30), farmId: farm.id, type: 'graze' });
  put('eventPaddockWindows', 'event_paddock_windows', PaddockWindow, { id: uid(fam, 31), eventId: ev.id, locationId: corral.id, dateOpened: '2026-11-09' });
  let n = 0;
  groups.forEach(({ g, head }, i) => {
    put('eventGroupWindows', 'event_group_windows', GroupWindow, { id: uid(fam, 32 + i), eventId: ev.id, groupId: g.id, dateJoined: '2026-11-09', headCount: head, avgWeightKg: 120 });
    for (let k = 0; k < head; k++) {
      n++;
      const a = put('animals', 'animals', Animal, { id: uid(fam, 1000 + n), farmId: farm.id, classId: cls.id, tag: 'H' + n, species: 'cattle' });
      put('animalWeightRecords', 'animal_weight_records', AnimalWeight, { id: uid(fam, 2000 + n), animalId: a.id, weightKg: 120, recordedAt: '2026-01-01' });
      put('animalGroupMemberships', 'animal_group_memberships', Membership, { id: uid(fam, 3000 + n), groupId: g.id, animalId: a.id, dateJoined: '2026-01-01' });
    }
  });
  const hay = put('feedTypes', 'feed_types', FeedType, { id: uid(fam, 41), name: 'Grass Hay', kind: 'hay', unit: 'bale', dmPct: DM_PCT });
  put('eventFeedEntries', 'event_feed_entries', FeedEntry, {
    id: uid(fam, 43), eventId: ev.id, locationId: corral.id, feedTypeId: hay.id, kind: 'inventory_feeding',
    date: '2026-11-11', time: '10:00', quantity: 4, unitSnapshot: 'bale', weightPerUnitKgSnapshot: BALE_KG, dmPctSnapshot: DM_PCT,
  });
  const readings = [
    ['2026-11-11', '14:37', 4], ['2026-11-12', '15:00', 3.25], ['2026-11-13', '17:02', 2.25],
    ['2026-11-16', '09:12', 0.75], ['2026-11-17', '12:04', 0.66],
  ];
  const ordered = checkOrder === 'desc' ? [...readings].reverse() : readings;
  const checks = ordered.map(([date, time, remaining], i) => {
    const c = put('eventFeedChecks', 'event_feed_checks', FeedCheck, { id: uid(fam, 500 + i), eventId: ev.id, date, time });
    put('eventFeedCheckItems', 'event_feed_check_items', FeedCheckItem, {
      id: uid(fam, 600 + i), feedCheckId: c.id, locationId: corral.id, feedTypeId: hay.id, batchId: null,
      remainingQuantity: remaining, unitSnapshot: 'bale', weightPerUnitKgSnapshot: BALE_KG, dmPctSnapshot: DM_PCT,
    });
    return c;
  });
  const latest = checks.find((c) => c.date === '2026-11-17');
  return { opId, ev, records, tables, checks, latest };
}

describe('herd_intake plausibility (FED-7)', () => {
  for (const checkOrder of ['asc', 'desc']) {
    it(`returns the low warning on the latest (Nov 17) check, DB rows ${checkOrder}`, async () => {
      const w = buildCorral({ checkOrder });
      const out = await runToolCall({
        name: 'herd_intake',
        args: { intent: 'check feed plausibility', scope: 'event', event_id: w.ev.id, as_of: '2026-11-18' },
        db: makeFakeDb({ opId: w.opId, tables: w.tables }),
      });
      expect(out.isError).toBe(false);
      const row = out.envelope.result.items.find((i) => i.event_id === w.ev.id);
      expect(row).toBeTruthy();

      const direct = feedCheckPlausibility({
        poolInput: {
          eventId: w.ev.id,
          entries: w.records.eventFeedEntries, checks: w.records.eventFeedChecks, items: w.records.eventFeedCheckItems,
          batches: [], feedTypes: w.records.feedTypes,
        },
        proposedCheck: w.latest,
        event: { ...w.ev, dateIn: '2026-11-09' },
        paddockWindows: w.records.eventPaddockWindows,
        locations: Object.fromEntries(w.records.locations.map((l) => [l.id, l])),
        groupWindows: w.records.eventGroupWindows,
        memberships: w.records.animalGroupMemberships, animals: w.records.animals,
        animalClasses: Object.fromEntries(w.records.animalClasses.map((c) => [c.id, c])),
        animalWeightRecords: w.records.animalWeightRecords,
      });
      expect(direct).toHaveLength(1);
      expect(direct[0].kind).toBe('low');

      expect(row.plausibility).toHaveLength(1);
      expect(row.plausibility[0].kind).toBe('low');
      expect(row.plausibility[0].interval.from.date).toBe('2026-11-16');
      expect(row.plausibility[0].interval.to.date).toBe('2026-11-17');
      expect(row.plausibility[0].pct).toBeCloseTo(direct[0].pct, 6);
    });
  }
});
