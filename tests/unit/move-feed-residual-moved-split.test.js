/** @file Move Feed Transfer residual and moved split (OI-0366). */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { _reset, add, getAll, update } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as GroupWindowEntity from '../../src/entities/event-group-window.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';
import * as FeedTypeEntity from '../../src/entities/feed-type.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as FeedEntryEntity from '../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../src/entities/event-feed-check-item.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { openMoveWizard } from '../../src/features/events/move-wizard.js';

const OP = '00000000-0000-0000-0000-000000006aa1';
const FARM = '00000000-0000-0000-0000-000000006bb1';
const F1 = '00000000-0000-0000-0000-000000006c11';
const F4 = '00000000-0000-0000-0000-000000006c12';
const F3 = '00000000-0000-0000-0000-000000006c13';
const B1 = '00000000-0000-0000-0000-000000006c14';
const EVT = '00000000-0000-0000-0000-000000006d11';
const GROUP = '00000000-0000-0000-0000-000000006f11';
const HAY = '00000000-0000-0000-0000-000000006f21';
const BATCH = '00000000-0000-0000-0000-000000006f22';
const CHECK = '00000000-0000-0000-0000-000000006f31';

beforeAll(() => setLocale('en', enLocale));

function seedBase(timezone = 'America/New_York') {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial', timezone }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  for (const [id, name] of [[F1, 'F-1'], [F4, 'F-4'], [F3, 'F-3'], [B1, 'B-1']]) {
    add('locations', LocationEntity.create({
      id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4,
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  }
  add('events', EventEntity.create({
    id: EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn: '2026-11-20', dateOut: null,
  }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  for (const [id, loc] of [['00000000-0000-0000-0000-000000006e11', F1], ['00000000-0000-0000-0000-000000006e12', F4]]) {
    add('eventPaddockWindows', PaddockWindowEntity.create({
      id, operationId: OP, eventId: EVT, locationId: loc, dateOpened: '2026-11-20', timeOpened: '10:30', areaPct: 100,
    }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  }
  add('groups', GroupEntity.create({ id: GROUP, operationId: OP, farmId: FARM, name: 'Goats' }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  add('eventGroupWindows', GroupWindowEntity.create({
    id: '00000000-0000-0000-0000-000000006101', operationId: OP, eventId: EVT, groupId: GROUP,
    dateJoined: '2026-11-20', timeJoined: '10:30', headCount: 10, avgWeightKg: 450,
  }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
  add('animals', AnimalEntity.create({
    id: '00000000-0000-0000-0000-000000006a01', operationId: OP, tagNum: 'A1', active: true,
    dateBorn: '2024-01-01', sex: 'F',
  }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
  add('animalGroupMemberships', MembershipEntity.create({
    operationId: OP, animalId: '00000000-0000-0000-0000-000000006a01', groupId: GROUP,
    dateJoined: '2026-11-20', dateLeft: null,
  }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
  add('feedTypes', FeedTypeEntity.create({
    id: HAY, operationId: OP, name: 'Round bale- Grass', category: 'hay', unit: 'round bale',
  }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({
    id: BATCH, operationId: OP, feedTypeId: HAY, name: 'Hay', quantity: 20, remaining: 5, unit: 'round bale',
    weightPerUnitKg: 500, dmPct: 90,
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
}

function delivery(id, loc, date, time, qty) {
  add('eventFeedEntries', FeedEntryEntity.create({
    id, operationId: OP, eventId: EVT, batchId: BATCH, locationId: loc,
    date, time, quantity: qty, kind: 'inventory_feeding', feedTypeId: HAY,
    unitSnapshot: 'round bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 90,
  }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
}

function check(id, date, time, items) {
  add('eventFeedChecks', FeedCheckEntity.create({
    id, operationId: OP, eventId: EVT, date, time,
  }), FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
  for (const item of items) {
    add('eventFeedCheckItems', FeedCheckItemEntity.create({
      operationId: OP, feedCheckId: id, feedTypeId: HAY, locationId: item.loc,
      remainingQuantity: item.remaining, unitSnapshot: 'round bale',
      weightPerUnitKgSnapshot: 500, dmPctSnapshot: 90,
    }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
    if (item.residual) {
      add('eventFeedEntries', FeedEntryEntity.create({
        operationId: OP, eventId: EVT, locationId: item.loc, feedTypeId: HAY,
        date, time, quantity: item.residual, kind: 'pool_removal', entryType: 'removal',
        destinationType: 'event', destinationEventId: EVT, transferId: id,
        unitSnapshot: 'round bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 90,
      }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
    }
  }
}

function driveToStep3(dest = B1) {
  openMoveWizard({ id: EVT, dateIn: '2026-11-20', dateOut: null }, OP, FARM, {});
  document.querySelector('[data-testid="move-wizard-dest-new"]').click();
  document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
  document.querySelector('[data-testid="location-picker-item-' + dest + '"]').click();
  document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
}

function setField(testId, value) {
  const input = document.querySelector('[data-testid="' + testId + '"]');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return input;
}

const val = (id) => document.querySelector('[data-testid="' + id + '"]')?.value;
const settled = (loc) => document.querySelector('[data-testid="move-wizard-transfer-settled-' + HAY + '-' + loc + '"]');
const openRadio = (loc) => document.querySelector('[data-testid="move-wizard-moved-' + HAY + '-' + loc + '"]');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T20:41:00Z'));
});
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });


import { residualCredit } from '../../src/calcs/primitives/hay-credit.js';
import { liveFeedPools } from '../../src/features/feed/pool-ledger.js';

const key = (loc) => HAY + '-' + loc;
const left = (loc) => document.querySelector('[data-testid="move-wizard-left-residual-' + key(loc) + '"]');
const moved = (loc) => document.querySelector('[data-testid="move-wizard-moved-' + key(loc) + '"]');
const eaten = (loc) => document.querySelector('[data-testid="move-wizard-eaten-' + key(loc) + '"]');
const status = () => document.querySelector('[data-testid="move-wizard-status"]').textContent;
const save = () => document.querySelector('[data-testid="move-wizard-save"]').click();
function fill(input, value) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function cattle() {
  seedBase();
  delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-23', '14:18', 7.6);
  driveToStep3();
}
function closeItems() {
  const close = getAll('eventFeedChecks').find((c) => c.eventId === EVT && c.isCloseReading);
  return getAll('eventFeedCheckItems').filter((i) => i.feedCheckId === close.id);
}
function carries() {
  return getAll('eventFeedEntries').filter((e) => e.kind === 'pool_carry');
}

describe('Move residual and moved split', () => {
  it('shows read-only in-paddock amount and two blank inputs, no radios', () => {
    cattle();
    expect(document.querySelector('[data-testid^="move-wizard-transfer-move-"]')).toBeNull();
    expect(document.querySelector('[data-testid^="move-wizard-transfer-residual-"]')).toBeNull();
    expect(document.querySelector('[data-testid="move-wizard-remaining-hint-' + key(F1) + '"]').textContent).toMatch(/7\.6/);
    expect(left(F1).value).toBe('');
    expect(moved(F1).value).toBe('');
    expect(document.body.textContent).toContain('Left as residual');
    expect(document.body.textContent).toContain('Moved to new paddock');
  });

  it('split writes close reading residual plus moved and transfers only moved', () => {
    cattle();
    fill(left(F1), '0.5');
    fill(moved(F1), '0.3');
    expect(eaten(F1).textContent).toMatch(/6\.8/);
    save();
    expect(status()).toBe('');
    expect(Number(closeItems()[0].remainingQuantity)).toBeCloseTo(0.8, 8);
    expect(carries()).toHaveLength(1);
    expect(Number(carries()[0].quantity)).toBeCloseTo(0.3, 8);
    const source = liveFeedPools(EVT).get(EVT + '|' + F1 + '|' + HAY);
    expect(source.q).toBeCloseTo(0.5, 8);
  });

  it('residual only leaves moved blank as 0 and writes no transfer', () => {
    cattle();
    fill(left(F1), '0.85');
    expect(eaten(F1).textContent).toMatch(/6\.75/);
    save();
    expect(Number(closeItems()[0].remainingQuantity)).toBeCloseTo(0.85, 8);
    expect(carries()).toHaveLength(0);
  });

  it('moved only writes close reading and transfer of the moved amount', () => {
    cattle();
    fill(moved(F1), '2');
    save();
    expect(Number(closeItems()[0].remainingQuantity)).toBeCloseTo(2, 8);
    expect(Number(carries()[0].quantity)).toBeCloseTo(2, 8);
    const source = liveFeedPools(EVT).get(EVT + '|' + F1 + '|' + HAY);
    expect(source?.q ?? 0).toBeCloseTo(0, 8);
  });

  it('explicit zero residual saves close reading 0 and no transfer', () => {
    cattle();
    fill(left(F1), '0');
    save();
    expect(status()).toBe('');
    expect(Number(closeItems()[0].remainingQuantity)).toBe(0);
    expect(carries()).toHaveLength(0);
  });

  it('both blank blocks Save with the location named', () => {
    cattle();
    const before = getAll('events').length;
    save();
    expect(status()).toContain('Enter what was left as residual or moved to the new paddock at F-1. Enter 0 if none.');
    expect(status()).toContain('⚠');
    expect(getAll('events')).toHaveLength(before);
  });

  it('over amount blocks Save and the live line shows the error', () => {
    cattle();
    fill(left(F1), '5');
    fill(moved(F1), '3');
    expect(eaten(F1).textContent).toContain('more than the 7.6');
    expect(eaten(F1).textContent).not.toContain('-0.4');
    save();
    expect(status()).toContain('Left as residual plus moved (8) is more than the 7.6 in F-1 at the move time.');
    expect(status()).toContain('⚠');
    expect(getAll('events').filter((e) => e.id !== EVT)).toHaveLength(0);
  });

  it('negative entry blocks Save', () => {
    cattle();
    fill(left(F1), '-1');
    save();
    expect(status()).toContain('⚠');
    expect(getAll('events').filter((e) => e.id !== EVT)).toHaveLength(0);
  });

  it('stores decimal split exactly', () => {
    cattle();
    fill(left(F1), '0.15');
    fill(moved(F1), '0.35');
    save();
    expect(Number(closeItems()[0].remainingQuantity)).toBe(0.5);
    expect(Number(carries()[0].quantity)).toBe(0.35);
  });

  it('keeps both inputs and the eaten line across Back and Next', () => {
    cattle();
    fill(left(F1), '0.5');
    fill(moved(F1), '0.3');
    [...document.querySelectorAll('button')].find((b) => /back/i.test(b.textContent)).click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    expect(left(F1).value).toBe('0.5');
    expect(moved(F1).value).toBe('0.3');
    expect(eaten(F1).textContent).toMatch(/6\.8/);
  });

  it('settled line stays read-only with no split inputs', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-29', '11:07', 1);
    check(CHECK, '2026-12-31', '15:40', [{ loc: F1, remaining: 0, residual: 0.15 }]);
    driveToStep3();
    expect(settled(F1)).toBeTruthy();
    expect(left(F1)).toBeNull();
    expect(moved(F1)).toBeNull();
  });
});

describe('fertility residual credit excludes carried-out feed', () => {
  const event = { id: 'ev1', dateOut: '2026-11-16' };
  const closeCheck = { id: 'c1', eventId: 'ev1', date: '2026-11-16', time: '12:02', isCloseReading: true };
  const item = { id: 'i1', feedCheckId: 'c1', locationId: 'E-3', feedTypeId: 'hay', remainingQuantity: 2, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 };
  const types = [{ id: 'hay', unit: 'bale', nPct: 2, pPct: 1, kPct: 3, dmPct: 80 }];
  function credit(entries, remaining = 2) {
    return residualCredit('E-3', {
      windowStart: '2026-11-01', windowEnd: '2026-11-30',
      events: [event],
      feedChecks: [closeCheck],
      feedCheckItems: [{ ...item, remainingQuantity: remaining }],
      feedEntries: entries,
      feedTypes: types,
    });
  }
  const removal = (qty, time = '12:03') => ({ id: 'r1', kind: 'pool_removal', eventId: 'ev1', locationId: 'E-3', feedTypeId: 'hay', date: '2026-11-16', time, quantity: qty, transferId: 't1', destinationType: 'event', destinationEventId: 'ev2' });
  const carry = { id: 'k1', kind: 'pool_carry', eventId: 'ev2', locationId: 'F-4', feedTypeId: 'hay', date: '2026-11-16', time: '12:03', quantity: 0.5, transferId: 't1', sourceEventId: 'ev1' };

  it('credits residual left after a partial carry', () => {
    const full = credit([]);
    const split = credit([removal(0.5), carry]);
    expect(split.nKg / full.nKg).toBeCloseTo(1.5 / 2, 6);
  });

  it('credits 0 when the whole close reading was carried out', () => {
    const split = credit([removal(0.7), { ...carry, quantity: 0.7 }], 0.7);
    expect(split.nKg).toBe(0);
  });

  it('leaves a residual-only close unchanged', () => {
    const full = credit([]);
    expect(full.nKg).toBeGreaterThan(0);
  });

  it('subtracts a removal stamped one millisecond after the close', () => {
    const full = credit([]);
    const split = credit([removal(0.5, '12:02:00.001'), { ...carry, time: '12:02:00.001' }]);
    expect(split.nKg / full.nKg).toBeCloseTo(1.5 / 2, 6);
  });

  it('counts a blank-time removal on the same date as a blank-time close', () => {
    const blankClose = { ...closeCheck, time: null };
    const full = residualCredit('E-3', {
      windowStart: '2026-11-01', windowEnd: '2026-11-30',
      events: [event],
      feedChecks: [blankClose],
      feedCheckItems: [item],
      feedEntries: [],
      feedTypes: types,
    });
    const split = residualCredit('E-3', {
      windowStart: '2026-11-01', windowEnd: '2026-11-30',
      events: [event],
      feedChecks: [blankClose],
      feedCheckItems: [item],
      feedEntries: [removal(0.5, null), { ...carry, time: null }],
      feedTypes: types,
    });
    expect(full.nKg).toBeGreaterThan(0);
    expect(split.nKg / full.nKg).toBeCloseTo(1.5 / 2, 6);
  });
});

describe('split coverage for join, cross-farm, mass, scoped, assistant, FED-6', () => {
  it('join existing event carries only the moved amount', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-23', '14:18', 7.6);
    add('events', EventEntity.create({
      id: '00000000-0000-0000-0000-000000006d22', operationId: OP, farmId: FARM, type: 'graze', dateIn: '2026-12-01', dateOut: null,
    }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', PaddockWindowEntity.create({
      id: '00000000-0000-0000-0000-000000006e22', operationId: OP, eventId: '00000000-0000-0000-0000-000000006d22', locationId: B1, dateOpened: '2026-12-01', timeOpened: '08:00', areaPct: 100,
    }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
    openMoveWizard({ id: EVT, dateIn: '2026-11-20', dateOut: null }, OP, FARM, {});
    document.querySelector('[data-testid="move-wizard-dest-join"]').click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    document.querySelector('[data-testid="move-wizard-event-00000000-0000-0000-0000-000000006d22"]').click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    expect(moved(F1)).toBeTruthy();
    fill(left(F1), '0.5');
    fill(moved(F1), '0.3');
    save();
    expect(status()).toBe('');
    expect(closeItems().map((i) => i.remainingQuantity)).toEqual([0.8]);
    const carried = carries();
    expect(carried).toHaveLength(1);
    expect(carried[0].quantity).toBeCloseTo(0.3, 8);
    expect(carried[0].eventId).toBe('00000000-0000-0000-0000-000000006d22');
  });

  it('cross-farm move carries only the moved amount to the destination farm', () => {
    seedBase();
    const FARM_B = '00000000-0000-0000-0000-000000006bb2';
    const DEST_B = '00000000-0000-0000-0000-000000006c21';
    add('farms', FarmEntity.create({ id: FARM_B, operationId: OP, name: 'Farm B' }),
      FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    add('farmSettings', FarmSettingEntity.create({ farmId: FARM_B, operationId: OP }),
      FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
    add('locations', LocationEntity.create({
      id: DEST_B, operationId: OP, farmId: FARM_B, name: 'B-cross', type: 'land', landUse: 'pasture', areaHectares: 4,
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-23', '14:18', 7.6);
    openMoveWizard({ id: EVT, dateIn: '2026-11-20', dateOut: null }, OP, FARM, {});
    document.querySelector('[data-testid="move-wizard-dest-new"]').click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    const farmSelect = document.querySelector('[data-testid="move-wizard-farm-select"]');
    farmSelect.value = FARM_B;
    farmSelect.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('[data-testid="location-picker-item-' + DEST_B + '"]').click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    fill(left(F1), '0.5');
    fill(moved(F1), '0.3');
    save();
    expect(status()).toBe('');
    expect(closeItems().map((i) => i.remainingQuantity)).toEqual([0.8]);
    const carried = carries();
    expect(carried).toHaveLength(1);
    expect(carried[0].quantity).toBeCloseTo(0.3, 8);
    expect(carried[0].locationId).toBe(DEST_B);
    const dest = getAll('events').find((e) => e.id !== EVT);
    expect(dest.farmId).toBe(FARM_B);
  });

  it('mass-based split converts both lb inputs to kg', () => {
    seedBase();
    const batch = getAll('batches').find((b) => b.id === BATCH);
    batch.unit = 'flake';
    add('eventFeedEntries', FeedEntryEntity.create({
      id: '00000000-0000-0000-0000-000000006201', operationId: OP, eventId: EVT, batchId: BATCH, locationId: F1,
      date: '2026-12-23', time: '14:18', quantity: 1, kind: 'inventory_feeding', feedTypeId: HAY,
      unitSnapshot: 'flake', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 90,
    }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
    driveToStep3();
    const panel = document.querySelector('#move-wizard-sheet-panel');
    expect(panel.textContent).toContain('(lb)');
    const lb = (kg) => kg * 2.20462;
    fill(left(F1), String(lb(100)));
    fill(moved(F1), String(lb(50)));
    save();
    expect(status()).toBe('');
    const item = closeItems().find((i) => i.locationId === F1);
    expect(item.remainingQuantity).toBeCloseTo(150, 4);
    expect(item.unitSnapshot).toBe('kg');
    expect(carries()[0].quantity).toBeCloseTo(50, 4);
  });
});

describe('scoped split, assistant binding, FED-6 residual, standalone residual', () => {
  it('scoped-remaining hides Feed Transfer and scoped-last shows the split', () => {
    seedBase();
    const GROUP_B = '00000000-0000-0000-0000-000000006f12';
    const GW_B = '00000000-0000-0000-0000-000000006102';
    add('groups', GroupEntity.create({ id: GROUP_B, operationId: OP, farmId: FARM, name: 'Cows' }),
      GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
    add('eventGroupWindows', GroupWindowEntity.create({
      id: GW_B, operationId: OP, eventId: EVT, groupId: GROUP_B,
      dateJoined: '2026-11-20', timeJoined: '10:30', headCount: 8, avgWeightKg: 500,
    }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-23', '14:18', 7.6);
    openMoveWizard({ id: EVT, dateIn: '2026-11-20', dateOut: null }, OP, FARM, { scopedGroupWindowId: '00000000-0000-0000-0000-000000006101' });
    document.querySelector('[data-testid="move-wizard-dest-new"]').click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    document.querySelector('[data-testid="location-picker-item-' + B1 + '"]').click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    expect(document.querySelector('[data-testid="move-wizard-feed-stays"]')).toBeTruthy();
    expect(left(F1)).toBeNull();
    expect(moved(F1)).toBeNull();

    document.body.innerHTML = '';
    update('eventGroupWindows', GW_B, { dateLeft: '2026-12-20' }, GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    openMoveWizard({ id: EVT, dateIn: '2026-11-20', dateOut: null }, OP, FARM, { scopedGroupWindowId: '00000000-0000-0000-0000-000000006101' });
    document.querySelector('[data-testid="move-wizard-dest-new"]').click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    document.querySelector('[data-testid="location-picker-item-' + B1 + '"]').click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    expect(document.querySelector('[data-testid="move-wizard-feed-stays"]')).toBeNull();
    expect(left(F1)).toBeTruthy();
    expect(moved(F1)).toBeTruthy();
    expect(left(F1).value).toBe('');
    expect(moved(F1).value).toBe('');
  });

  it('assistant review binds residual and moved', () => {
    cattle();
    let binding;
    document.body.innerHTML = '';
    openMoveWizard({ id: EVT, dateIn: '2026-11-20', dateOut: null }, OP, FARM, {
      initialFields: { destType: 'new', locationId: B1 },
      review: { bind: (value) => { binding = value; }, requestConfirmation: (fn) => fn() },
    });
    const field = binding.fields['feed:' + HAY + '|' + F1];
    expect(field).toBeTruthy();
    field.set({ residual: '0.5', moved: '0.3' });
    expect(field.get()).toEqual({ residual: '0.5', moved: '0.3' });
    expect(left(F1).value).toBe('0.5');
    expect(moved(F1).value).toBe('0.3');
  });

  it('FED-6 residual for a split close equals the residual left', async () => {
    const { computeFeedRunRate } = await import('../../src/calcs/feed-run-rate.js');
    cattle();
    fill(left(F1), '0.5');
    fill(moved(F1), '0.3');
    save();
    expect(status()).toBe('');
    const result = computeFeedRunRate({
      today: '2026-12-31',
      days: 30,
      events: getAll('events').map((e) => ({ ...e, dateIn: e.id === EVT ? '2026-11-20' : '2026-12-31' })),
      entries: getAll('eventFeedEntries'),
      checks: getAll('eventFeedChecks'),
      items: getAll('eventFeedCheckItems'),
      batches: getAll('batches'),
      feedTypes: getAll('feedTypes'),
    });
    const source = (result.byEvent || []).find((row) => row.eventId === EVT);
    expect(source, JSON.stringify(result.byEvent)).toBeTruthy();
    expect(source.residual.units.bale).toBeCloseTo(0.5, 6);
  });

  it('standalone residual rows stay credited in full', () => {
    const standalone = {
      id: 'sr1', kind: 'pool_removal', eventId: 'ev1', locationId: 'E-3', feedTypeId: 'hay',
      date: '2026-11-10', time: '09:00', quantity: 0.4, transferId: 'mid1',
      destinationType: 'event', destinationEventId: 'ev1',
      unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80,
    };
    const mid = { id: 'mid1', eventId: 'ev1', date: '2026-11-10', time: '09:00', isCloseReading: false };
    const withStandalone = residualCredit('E-3', {
      windowStart: '2026-11-01', windowEnd: '2026-11-30',
      events: [{ id: 'ev1', dateOut: '2026-11-16' }],
      feedChecks: [mid],
      feedCheckItems: [],
      feedEntries: [standalone],
      feedTypes: [{ id: 'hay', unit: 'bale', nPct: 2, pPct: 1, kPct: 3, dmPct: 80 }],
    });
    const laterCarry = residualCredit('E-3', {
      windowStart: '2026-11-01', windowEnd: '2026-11-30',
      events: [{ id: 'ev1', dateOut: '2026-11-16' }],
      feedChecks: [mid],
      feedCheckItems: [],
      feedEntries: [standalone, { id: 'r2', kind: 'pool_removal', eventId: 'ev1', locationId: 'E-3', feedTypeId: 'hay', date: '2026-11-16', time: '12:03', quantity: 0.5, transferId: 't1' }, { id: 'k2', kind: 'pool_carry', eventId: 'ev2', locationId: 'F-4', transferId: 't1', quantity: 0.5 }],
      feedTypes: [{ id: 'hay', unit: 'bale', nPct: 2, pPct: 1, kPct: 3, dmPct: 80 }],
    });
    expect(withStandalone.nKg).toBeGreaterThan(0);
    expect(laterCarry.nKg).toBeCloseTo(withStandalone.nKg, 8);
  });
});

describe('split save credits only the residual left', () => {
  it('credits 0.85 after a split save of residual 0.85 and moved 2', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-23', '14:18', 7.6);
    driveToStep3();
    fill(left(F1), '0.85');
    fill(moved(F1), '2');
    save();
    expect(status()).toBe('');
    const close = getAll('eventFeedChecks').find((c) => c.eventId === EVT && c.isCloseReading);
    const items = getAll('eventFeedCheckItems').filter((i) => i.feedCheckId === close.id);
    expect(items[0].remainingQuantity).toBeCloseTo(2.85, 8);
    const args = {
      windowStart: '2026-12-01',
      windowEnd: '2026-12-31',
      events: getAll('events'),
      feedChecks: getAll('eventFeedChecks'),
      feedCheckItems: getAll('eventFeedCheckItems'),
      feedEntries: getAll('eventFeedEntries'),
      batches: getAll('batches'),
      feedTypes: getAll('feedTypes').map((t) => ({ ...t, nPct: t.nPct ?? 2, pPct: t.pPct ?? 1, kPct: t.kPct ?? 3 })),
    };
    const credited = residualCredit(F1, args);
    const withoutCarry = residualCredit(F1, { ...args, feedEntries: args.feedEntries.filter((e) => e.kind !== 'pool_carry' && !(e.kind === 'pool_removal' && e.transferId && args.feedEntries.some((c) => c.kind === 'pool_carry' && c.transferId === e.transferId))) });
    expect(withoutCarry.nKg).toBeGreaterThan(0);
    expect(credited.nKg / withoutCarry.nKg).toBeCloseTo(0.85 / 2.85, 5);
  });
});
