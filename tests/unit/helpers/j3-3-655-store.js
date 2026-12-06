/** @file #655 J3-3 store fixture (event 68bc35e1 trimmed): the real store, for Home card / Event Detail tests. */
import { _reset, add } from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import en from '../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as LocationEntity from '../../../src/entities/location.js';
import * as AnimalClassEntity from '../../../src/entities/animal-class.js';
import * as AnimalEntity from '../../../src/entities/animal.js';
import * as MembershipEntity from '../../../src/entities/animal-group-membership.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindowEntity from '../../../src/entities/event-paddock-window.js';
import * as GroupWindowEntity from '../../../src/entities/event-group-window.js';
import * as FeedTypeEntity from '../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../src/entities/batch.js';
import * as FeedEntryEntity from '../../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../../src/entities/event-feed-check-item.js';

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const CLASS = '00000000-0000-0000-0000-0000000000cd';
const LOC = '00000000-0000-0000-0000-0000000000d1';
const EVT = '00000000-0000-0000-0000-0000000000e1';
const PW = '00000000-0000-0000-0000-0000000000f1';
const GROUP = '00000000-0000-0000-0000-000000000101';
const GW = '00000000-0000-0000-0000-000000000102';
const FT = '00000000-0000-0000-0000-000000000111';
const BATCH = '00000000-0000-0000-0000-000000000112';


export { OP, FARM, EVT, LOC, BATCH };

/** `animals` = head count (default 50); `grazing` = a real grazing window instead of no_pasture. */
export function seedJ33({ withFeed = true, animals = 50, grazing = false } = {}) {
  _reset();
  setLocale('en', en);
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('animalClasses', AnimalClassEntity.create({
    id: CLASS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
    dmiPct: 2.5, defaultWeightKg: 395.2,
  }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  add('locations', LocationEntity.create({
    id: LOC, operationId: OP, farmId: FARM, name: 'J3 - 3',
    type: 'land', landUse: 'pasture', areaHectares: 1.2,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('groups', GroupEntity.create({ id: GROUP, operationId: OP, name: 'Herd' }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  for (let i = 0; i < animals; i++) {
    const id = `00000000-0000-0000-0000-00000000${String(1000 + i)}`;
    add('animals', AnimalEntity.create({
      id, operationId: OP, classId: CLASS, sex: 'female', active: true,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalGroupMemberships', MembershipEntity.create({
      operationId: OP, animalId: id, groupId: GROUP, dateJoined: '2026-12-01',
    }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
  }
  add('events', EventEntity.create({ id: EVT, operationId: OP, farmId: FARM }),
    EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id: PW, operationId: OP, eventId: EVT, locationId: LOC,
    dateOpened: '2026-12-01', timeOpened: '10:30', areaPct: 100, noPasture: !grazing,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  add('eventGroupWindows', GroupWindowEntity.create({
    id: GW, operationId: OP, eventId: EVT, groupId: GROUP,
    dateJoined: '2026-12-01', timeJoined: '10:30', headCount: 50, avgWeightKg: 395.2,
  }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
  if (!withFeed) return;
  add('feedTypes', FeedTypeEntity.create({
    id: FT, operationId: OP, name: 'Round bale', category: 'forage', unit: 'bale', dmPct: 90,
  }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({
    id: BATCH, operationId: OP, feedTypeId: FT, name: 'Grass Hay',
    unit: 'bale', quantity: 40, remaining: 0, weightPerUnitKg: 272.16, dmPct: 90, costPerUnit: 56,
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  const delivery = (quantity, date, time) => add('eventFeedEntries', FeedEntryEntity.create({
    operationId: OP, eventId: EVT, batchId: BATCH, locationId: LOC, date, time, quantity, entryType: 'delivery',
  }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
  delivery(16, '2026-12-01', '10:45');
  delivery(1, '2026-12-04', '15:00');
  const check = (date, time, remainingQuantity) => {
    const c = FeedCheckEntity.create({ operationId: OP, eventId: EVT, date, time, isCloseReading: false });
    add('eventFeedChecks', c, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    add('eventFeedCheckItems', FeedCheckItemEntity.create({
      operationId: OP, feedCheckId: c.id, batchId: BATCH, locationId: LOC, remainingQuantity,
    }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
  };
  check('2026-12-03', '15:52', 8.1);
  check('2026-12-04', '14:19', 4.64);
}

