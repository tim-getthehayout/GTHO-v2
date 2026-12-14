/** @file The past-event sheet reads forage types like the map, so a forage-type name drives the hay-kind default there too. */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import '../../../src/calcs/register-all.js';
import { _reset, add, getAll, getById } from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as LocationEntity from '../../../src/entities/location.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PwEntity from '../../../src/entities/event-paddock-window.js';
import * as GwEntity from '../../../src/entities/event-group-window.js';
import * as FeedTypeEntity from '../../../src/entities/feed-type.js';
import * as ForageTypeEntity from '../../../src/entities/forage-type.js';
import * as FeedCheckEntity from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../../src/entities/event-feed-check-item.js';
import { buildPwDmiStats } from '../../../src/features/events/rotation-calendar/past-event-detail-sheet.js';
import { computeLocationMetrics } from '../../../src/features/events/rotation-calendar/location-metrics.js';

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const LOC = '00000000-0000-0000-0000-0000000000c1';
const GROUP = '00000000-0000-0000-0000-0000000000d1';
const EVENT = '00000000-0000-0000-0000-0000000000e1';
const PW = '00000000-0000-0000-0000-0000000000f1';
const GW = '00000000-0000-0000-0000-000000000101';
const FORAGE = '00000000-0000-0000-0000-000000000201';
const FEED_TYPE = '00000000-0000-0000-0000-000000000301';
const CHECK = '00000000-0000-0000-0000-000000000401';
const ITEM = '00000000-0000-0000-0000-000000000501';

const put = (store, entity, table, row) => add(store, entity.create(row), entity.validate, entity.toSupabaseShape, table);

beforeAll(() => setLocale('en', enLocale));
afterEach(() => { _reset(); localStorage.clear(); });

/** Closed event on one paddock, with 100 kg DM of leftover at the close reading. */
function seed({ forageName }) {
  _reset();
  localStorage.clear();
  put('operations', OperationEntity, 'operations', { id: OP, name: 'Op', unitSystem: 'imperial' });
  put('farms', FarmEntity, 'farms', { id: FARM, operationId: OP, name: 'Farm' });
  put('locations', LocationEntity, 'locations', {
    id: LOC, operationId: OP, farmId: FARM, name: 'Paddock E-1', type: 'land', landUse: 'pasture', areaHectares: 4,
  });
  put('groups', GroupEntity, 'groups', { id: GROUP, operationId: OP, farmId: FARM, name: 'Herd A' });
  put('events', EventEntity, 'events', { id: EVENT, operationId: OP, farmId: FARM, dateOut: '2026-06-10', timeOut: '16:00' });
  put('eventPaddockWindows', PwEntity, 'event_paddock_windows', {
    id: PW, operationId: OP, eventId: EVENT, locationId: LOC,
    dateOpened: '2026-06-01', timeOpened: '08:00', dateClosed: '2026-06-10', timeClosed: '16:00',
  });
  put('eventGroupWindows', GwEntity, 'event_group_windows', {
    id: GW, operationId: OP, eventId: EVENT, groupId: GROUP,
    dateJoined: '2026-06-01', dateLeft: '2026-06-10', headCount: 12, avgWeightKg: 400,
  });
  if (forageName) put('forageTypes', ForageTypeEntity, 'forage_types', { id: FORAGE, operationId: OP, name: forageName });
  // Neutral feed-type name and category, no N/P/K %: only the linked forage type can name the hay kind.
  put('feedTypes', FeedTypeEntity, 'feed_types', {
    id: FEED_TYPE, operationId: OP, name: 'Round bale', category: 'other', unit: 'bale',
    forageTypeId: forageName ? FORAGE : null,
  });
  put('eventFeedChecks', FeedCheckEntity, 'event_feed_checks', {
    id: CHECK, operationId: OP, eventId: EVENT, date: '2026-06-10', time: '00:00', isCloseReading: true,
  });
  put('eventFeedCheckItems', FeedCheckItemEntity, 'event_feed_check_items', {
    id: ITEM, operationId: OP, feedCheckId: CHECK, locationId: LOC, feedTypeId: FEED_TYPE,
    remainingQuantity: 1, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 100, dmPctSnapshot: 100,
  });
}

const sheetNpk = () => buildPwDmiStats(getById('eventPaddockWindows', PW), getById('locations', LOC), getById('events', EVENT), { today: '2026-06-20' }).npk;

function mapMetrics() {
  return computeLocationMetrics(getById('locations', LOC), {
    windowStart: '2026-06-01', windowEnd: '2026-06-20', today: '2026-06-20',
    events: getAll('events'), paddockWindows: getAll('eventPaddockWindows'), groupWindows: getAll('eventGroupWindows'),
    memberships: getAll('animalGroupMemberships'), animals: getAll('animals'), animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'), locations: getAll('locations'),
    feedEntries: getAll('eventFeedEntries'), feedChecks: getAll('eventFeedChecks'), feedCheckItems: getAll('eventFeedCheckItems'),
    batches: getAll('batches'), feedTypes: getAll('feedTypes'), forageTypes: getAll('forageTypes'),
    batchNutritionalProfiles: getAll('batchNutritionalProfiles'),
  });
}

describe('past-event sheet: forage-type name drives the hay-kind default', () => {
  it('an "Alfalfa" forage type on a neutral feed type gives the legume default, as on the map', () => {
    seed({ forageName: null });
    const none = sheetNpk();
    expect(none.known).toBe(true);

    seed({ forageName: 'Alfalfa' });
    const alfalfa = sheetNpk();
    expect(alfalfa.known).toBe(true);
    // 100 kg DM x legume 3.12 / 0.31 / 2.18 % = 3.12 / 0.31 / 2.18 kg.
    expect(alfalfa.nKg - none.nKg).toBeCloseTo(3.12, 6);
    expect(alfalfa.pKg - none.pKg).toBeCloseTo(0.31, 6);
    expect(alfalfa.kKg - none.kKg).toBeCloseTo(2.18, 6);

    const map = mapMetrics();
    expect(alfalfa.nKg).toBeCloseTo(map.nKg, 9);
    expect(alfalfa.pKg).toBeCloseTo(map.pKg, 9);
    expect(alfalfa.kKg).toBeCloseTo(map.kKg, 9);
  });
});
