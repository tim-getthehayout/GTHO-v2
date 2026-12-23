/** @file OI-0228 / #384 — farmer-facing text never shows an internal id. */
import { describe, it, expect, beforeEach } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { _reset, add, closeGroupWindow } from '../../src/data/store.js';
import { eventDisplayNameFrom } from '../../src/features/events/event-display-name.js';
import { animalDisplayName, aiBullDisplayName } from '../../src/features/animals/animal-label.js';
import { buildAnimalLabel, cullMention } from '../../src/features/animals/cull-sheet.js';
import { poolMovementWord } from '../../src/features/feed/pool-movement-label.js';
import { moveDestinationPreflightError } from '../../src/features/events/open-cohort.js';
import { openEventDetailSheet } from '../../src/features/events/detail.js';
import { renderReportsScreen } from '../../src/features/reports/index.js';
import { setReportsTab } from '../../src/features/reports/report-tab-state.js';
import '../../src/calcs/core.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as EventEntity from '../../src/entities/event.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as GroupWindowEntity from '../../src/entities/event-group-window.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import * as FeedTypeEntity from '../../src/entities/feed-type.js';
import * as FeedEntryEntity from '../../src/entities/event-feed-entry.js';

const OP = '11111111-1111-4111-8111-111111111111';
const FARM = '22222222-2222-4222-8222-222222222222';
const EVENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_EVENT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const GROUP_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const LOC_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const MISSING_LOC = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const TRANSFER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const HEX8 = /\b[0-9a-f]{8}\b/i;

function put(collection, entity, data, table) {
  add(collection, entity.create({ operationId: OP, ...data }), entity.validate, entity.toSupabaseShape, table);
}

describe('OI-0228 farmer-facing names', () => {
  beforeEach(() => {
    setLocale('en', en);
    _reset();
    localStorage.clear();
    document.body.replaceChildren();
    setReportsTab('feed');
  });

  it('window-closed toast names the paddock and hides the event id', () => {
    put('operations', OperationEntity, { id: OP, name: 'Op' }, 'operations');
    put('farms', FarmEntity, { id: FARM, name: 'Farm' }, 'farms');
    put('groups', GroupEntity, { id: GROUP_ID, name: 'Shenk Culls' }, 'groups');
    put('events', EventEntity, { id: EVENT_ID, farmId: FARM }, 'events');
    put('locations', LocationEntity, { id: LOC_ID, farmId: FARM, name: 'North Pasture', type: 'land' }, 'locations');
    put('eventPaddockWindows', PaddockWindowEntity, {
      eventId: EVENT_ID, locationId: LOC_ID, dateOpened: '2026-04-01',
    }, 'event_paddock_windows');
    put('eventGroupWindows', GroupWindowEntity, {
      id: '99999999-9999-4999-8999-999999999999',
      eventId: EVENT_ID, groupId: GROUP_ID, dateJoined: '2026-04-01', headCount: 1, avgWeightKg: 400,
    }, 'event_group_windows');

    closeGroupWindow(GROUP_ID, EVENT_ID, '2026-04-20', null);
    const text = document.querySelector('[data-testid="window-closed-toast"]')?.textContent || '';
    expect(text).toContain('Shenk Culls ended on North Pasture as of 2026-04-20');
    expect(text).not.toMatch(HEX8);
    expect(text).not.toContain(EVENT_ID.slice(0, 8));
  });

  it('window-closed toast says another event when the event has no paddock', () => {
    put('operations', OperationEntity, { id: OP, name: 'Op' }, 'operations');
    put('groups', GroupEntity, { id: GROUP_ID, name: 'Shenk Culls' }, 'groups');
    put('events', EventEntity, { id: EVENT_ID, farmId: FARM }, 'events');
    put('eventGroupWindows', GroupWindowEntity, {
      eventId: EVENT_ID, groupId: GROUP_ID, dateJoined: '2026-04-01', headCount: 1, avgWeightKg: 400,
    }, 'event_group_windows');

    closeGroupWindow(GROUP_ID, EVENT_ID, '2026-04-20', null);
    const text = document.querySelector('[data-testid="window-closed-toast"]')?.textContent || '';
    expect(text).toContain('Shenk Culls ended on another event as of 2026-04-20');
    expect(text).not.toContain(EVENT_ID.slice(0, 8));
  });

  it('window-closed toast says Group when the group row is missing', () => {
    put('operations', OperationEntity, { id: OP, name: 'Op' }, 'operations');
    put('events', EventEntity, { id: EVENT_ID, farmId: FARM }, 'events');
    put('locations', LocationEntity, { id: LOC_ID, farmId: FARM, name: 'North Pasture', type: 'land' }, 'locations');
    put('eventPaddockWindows', PaddockWindowEntity, {
      eventId: EVENT_ID, locationId: LOC_ID, dateOpened: '2026-04-01',
    }, 'event_paddock_windows');
    put('eventGroupWindows', GroupWindowEntity, {
      eventId: EVENT_ID, groupId: GROUP_ID, dateJoined: '2026-04-01', headCount: 1, avgWeightKg: 400,
    }, 'event_group_windows');

    closeGroupWindow(GROUP_ID, EVENT_ID, '2026-04-20', null);
    const text = document.querySelector('[data-testid="window-closed-toast"]')?.textContent || '';
    expect(text).toContain('Group ended on North Pasture as of 2026-04-20');
  });

  it('event fallback is the paddock list or another event', () => {
    const named = eventDisplayNameFrom(EVENT_ID, [
      { eventId: EVENT_ID, locationId: LOC_ID, dateOpened: '2026-04-01', dateClosed: null },
    ], () => 'North Pasture');
    expect(named).toBe('North Pasture');
    expect(eventDisplayNameFrom(EVENT_ID, [], () => null)).toBe('another event');
  });

  it('location fallback says another paddock and hides the location id', () => {
    put('operations', OperationEntity, { id: OP, name: 'Op' }, 'operations');
    put('events', EventEntity, { id: EVENT_ID, farmId: FARM }, 'events');
    put('events', EventEntity, { id: OTHER_EVENT, farmId: FARM }, 'events');
    put('eventPaddockWindows', PaddockWindowEntity, {
      eventId: OTHER_EVENT, locationId: MISSING_LOC, dateOpened: '2026-04-01',
    }, 'event_paddock_windows');
    const message = moveDestinationPreflightError({
      sourceEventId: EVENT_ID, mode: 'full-event', destFarmId: FARM, locationIds: [MISSING_LOC],
    });
    expect(message).toContain('another paddock');
    expect(message).not.toContain(MISSING_LOC.slice(0, 8));
    expect(message).not.toMatch(HEX8);
  });

  it('animal fallback is tag, then name, then eid, then Unnamed', () => {
    expect(animalDisplayName({ tagNum: '203', name: 'Bess', eid: 'E1' })).toBe('203');
    expect(animalDisplayName({ name: 'Bess', eid: 'E1' })).toBe('Bess');
    expect(animalDisplayName({ eid: 'E1' })).toBe('E1');
    expect(animalDisplayName({})).toBe('Unnamed');
    expect(animalDisplayName({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })).toBe('Unnamed');
    expect(animalDisplayName(null)).toBe('Unnamed');
  });

  it('an AI bull with no name says Unnamed', () => {
    expect(aiBullDisplayName({ name: 'Summit' })).toBe('Summit');
    expect(aiBullDisplayName({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })).toBe('Unnamed');
    expect(aiBullDisplayName({ name: '  ' })).toBe('Unnamed');
  });

  it('cull label keeps the tag once and never an id', () => {
    const id = 'abababab-abab-4aba-8aba-abababababab';
    const both = buildAnimalLabel({
      animal: { id, name: 'Bess', tagNum: '203' }, latestWeightKg: null, unitSys: 'imperial',
    });
    expect(both).toContain('Bess');
    expect(both).toContain('Tag 203');
    expect(both).not.toContain(id.slice(0, 8));
    const tagOnly = buildAnimalLabel({
      animal: { id, tagNum: '203' }, latestWeightKg: null, unitSys: 'imperial',
    });
    expect(tagOnly).toBe('Tag 203');
    expect(cullMention({ name: 'Bess', tagNum: '203' })).toBe('Bess (203)');
    expect(cullMention({ tagNum: '203' })).toBe('203');
    expect(cullMention({})).toBe('Unnamed');
  });

  it('transfer rows say moved in or moved out and hide the transfer id', () => {
    expect(poolMovementWord('pool_carry')).toBe('moved in');
    expect(poolMovementWord('pool_removal')).toBe('moved out');
    put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem: 'imperial' }, 'operations');
    put('farms', FarmEntity, { id: FARM, name: 'Farm' }, 'farms');
    put('events', EventEntity, { id: EVENT_ID, farmId: FARM }, 'events');
    put('events', EventEntity, { id: OTHER_EVENT, farmId: FARM }, 'events');
    put('locations', LocationEntity, { id: LOC_ID, farmId: FARM, name: 'North Pasture', type: 'land' }, 'locations');
    put('feedTypes', FeedTypeEntity, { id: 'ft-hay', name: 'Hay', category: 'forage', unit: 'bale' }, 'feed_types');
    const snap = { feedTypeId: 'ft-hay', unitSnapshot: 'bale', weightPerUnitKgSnapshot: 20, dmPctSnapshot: 85, transferId: TRANSFER };
    put('eventFeedEntries', FeedEntryEntity, {
      id: '12121212-1212-4121-8121-121212121212',
      eventId: EVENT_ID, locationId: LOC_ID, date: '2026-04-02', time: '09:00', quantity: 2,
      kind: 'pool_carry', entryType: 'delivery', batchId: null, ...snap,
    }, 'event_feed_entries');
    put('eventFeedEntries', FeedEntryEntity, {
      id: '13131313-1313-4131-8131-131313131313',
      eventId: EVENT_ID, locationId: LOC_ID, date: '2026-04-03', time: '10:00', quantity: 1,
      kind: 'pool_removal', entryType: 'removal', destinationType: 'event', destinationEventId: OTHER_EVENT,
      batchId: null, ...snap, transferId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    }, 'event_feed_entries');

    openEventDetailSheet({ id: EVENT_ID }, OP, FARM);
    const detail = document.querySelector('[data-testid="detail-feed-entries"]')?.textContent || '';
    expect(detail).toContain('moved in');
    expect(detail).toContain('moved out');
    expect(detail).toContain('North Pasture');
    expect(detail).not.toContain(TRANSFER);
    expect(detail).not.toContain('aaaaaaaa');
    expect(detail).not.toContain('pool_carry');
    expect(detail).not.toContain('pool_removal');

    const root = document.createElement('main');
    document.body.append(root);
    renderReportsScreen(root);
    const carry = root.querySelector('[data-testid="report-pool-movement-12121212-1212-4121-8121-121212121212"]')?.textContent || '';
    const removal = root.querySelector('[data-testid="report-pool-movement-13131313-1313-4131-8131-131313131313"]')?.textContent || '';
    expect(carry).toContain('moved in');
    expect(removal).toContain('moved out');
    expect(carry).not.toContain(TRANSFER);
    expect(removal).not.toContain('aaaaaaaa-bbbb');
  });
});
