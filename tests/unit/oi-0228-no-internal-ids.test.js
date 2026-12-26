/** @file OI-0228 / #384 — farmer-facing text never shows an internal id. */
import { describe, it, expect, beforeEach } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { _reset, add, closeGroupWindow, getAll } from '../../src/data/store.js';
import { eventDisplayNameFrom } from '../../src/features/events/event-display-name.js';
import { animalDisplayName, aiBullDisplayName } from '../../src/features/animals/animal-label.js';
import { buildAnimalLabel, cullMention } from '../../src/features/animals/cull-sheet.js';
import { poolMovementWord } from '../../src/features/feed/pool-movement-label.js';
import { isResidualRow } from '../../src/calcs/feed-residual.js';
import { moveDestinationPreflightError } from '../../src/features/events/open-cohort.js';
import { openEventDetailSheet } from '../../src/features/events/detail.js';
import { renderReportsScreen, reportFeedEntryTotals } from '../../src/features/reports/index.js';
import { display } from '../../src/utils/units.js';
import { getUnitSystem } from '../../src/utils/preferences.js';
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
import * as BatchEntity from '../../src/entities/batch.js';
import * as CheckEntity from '../../src/entities/event-feed-check.js';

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
    expect(root.querySelectorAll('[data-testid^="report-pool-movement-"]')).toHaveLength(0);
    expect(root.textContent).not.toContain('moved in');
    expect(root.textContent).not.toContain('moved out');
    expect(root.textContent).not.toContain(TRANSFER);
    expect(root.textContent).not.toContain('aaaaaaaa-bbbb');
    expect(root.querySelector('[data-testid="reports-feed-total-deliveries"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="reports-feed-total-dm"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="reports-feed-total-cost"]')).not.toBeNull();
    expect(root.textContent).toContain('DMI by Group');
  });

  it('Feed report totals count only inventory feedings and skip residual while subtracting a pool removal', () => {
    const CHECK = '15151515-1515-4151-8151-151515151515';
    const BATCH = '14141414-1414-4141-8141-141414141414';
    const snap = { feedTypeId: 'ft-hay', unitSnapshot: 'bale', weightPerUnitKgSnapshot: 100, dmPctSnapshot: 80 };
    put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem: 'metric' }, 'operations');
    put('farms', FarmEntity, { id: FARM, name: 'Farm' }, 'farms');
    put('events', EventEntity, { id: EVENT_ID, farmId: FARM }, 'events');
    put('events', EventEntity, { id: OTHER_EVENT, farmId: FARM }, 'events');
    put('locations', LocationEntity, { id: LOC_ID, farmId: FARM, name: 'North Pasture', type: 'land' }, 'locations');
    put('feedTypes', FeedTypeEntity, { id: 'ft-hay', name: 'Hay', category: 'forage', unit: 'bale' }, 'feed_types');
    put('batches', BatchEntity, {
      id: BATCH, feedTypeId: 'ft-hay', name: 'Hay lot', unit: 'bale', quantity: 10, remaining: 8,
      weightPerUnitKg: 999, dmPct: 10, costPerUnit: 5,
    }, 'batches');
    put('eventFeedChecks', CheckEntity, { id: CHECK, eventId: EVENT_ID, date: '2026-04-04', time: '11:00' }, 'event_feed_checks');
    put('eventFeedEntries', FeedEntryEntity, {
      id: '16161616-1616-4161-8161-161616161616',
      eventId: EVENT_ID, locationId: LOC_ID, date: '2026-04-02', time: '09:00', quantity: 2,
      kind: 'inventory_feeding', entryType: 'delivery', batchId: BATCH, ...snap,
    }, 'event_feed_entries');
    put('eventFeedEntries', FeedEntryEntity, {
      id: '17171717-1717-4171-8171-171717171717',
      eventId: EVENT_ID, locationId: LOC_ID, date: '2026-04-03', time: '09:00', quantity: 1,
      kind: 'pool_carry', entryType: 'delivery', batchId: null,
      transferId: '18181818-1818-4181-8181-181818181818', ...snap,
    }, 'event_feed_entries');
    put('eventFeedEntries', FeedEntryEntity, {
      id: '19191919-1919-4191-8191-191919191919',
      eventId: EVENT_ID, locationId: LOC_ID, date: '2026-04-03', time: '10:00', quantity: 1,
      kind: 'pool_removal', entryType: 'removal', destinationType: 'event', destinationEventId: OTHER_EVENT,
      batchId: null, transferId: '20202020-2020-4202-8202-202020202020', ...snap,
    }, 'event_feed_entries');
    put('eventFeedEntries', FeedEntryEntity, {
      id: '21212121-2121-4121-8121-212121212121',
      eventId: EVENT_ID, locationId: LOC_ID, date: '2026-04-04', time: '11:00', quantity: 5,
      kind: 'pool_removal', entryType: 'removal', destinationType: 'event', destinationEventId: EVENT_ID,
      batchId: null, transferId: CHECK, ...snap,
    }, 'event_feed_entries');

    const entries = getAll('eventFeedEntries');
    const checks = getAll('eventFeedChecks');
    const batches = getAll('batches');
    expect(entries.filter(row => row.kind === 'inventory_feeding')).toHaveLength(1);
    expect(entries.filter(row => row.kind === 'pool_carry')).toHaveLength(1);
    expect(entries.filter(row => isResidualRow(row, { checks, entries }))).toHaveLength(1);
    expect(entries.filter(row => row.kind === 'pool_removal' && !isResidualRow(row, { checks, entries }))).toHaveLength(1);

    const totals = reportFeedEntryTotals(entries, batches, checks);
    // 2 bales delivered (160 kg DM) + 1 carried in (80) − 1 moved out (80). The 5-bale residual is excluded.
    expect(totals.totalDmKg).toBe(160);
    expect(totals.unknownPoolDm).toBe(false);

    const root = document.createElement('main');
    document.body.append(root);
    renderReportsScreen(root);
    expect(root.querySelectorAll('[data-testid^="report-pool-movement-"]')).toHaveLength(0);
    expect(root.querySelector('[data-testid="reports-feed-total-deliveries"]').textContent).toContain('1 deliveries');
    expect(root.querySelector('[data-testid="reports-feed-total-dm"]').textContent)
      .toContain(`${display(totals.totalDmKg, 'weight', getUnitSystem(), 1)} DM`);
    expect(root.textContent.indexOf('DMI by Group')).toBeGreaterThan(root.textContent.indexOf('Total Feed Cost'));
  });
});
