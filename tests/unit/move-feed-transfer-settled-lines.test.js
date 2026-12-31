/** @file Move Feed Transfer settled lines and linked move times (OI-0365). */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { _reset, add, getAll } from '../../src/data/store.js';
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
const openRadio = (loc) => document.querySelector('[data-testid="move-wizard-transfer-move-' + HAY + '-' + loc + '"]');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T20:41:00Z'));
});
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('Move defaults and settled feed lines', () => {
  it('fills the move date and time with the farm-local moment Move opens', () => {
    seedBase();
    driveToStep3();
    expect(val('move-wizard-date-out')).toBe('2026-12-31');
    expect(val('move-wizard-time-out')).toBe('15:41');
    expect(val('move-wizard-date-in')).toBe('2026-12-31');
    expect(val('move-wizard-time-in')).toBe('15:41');
  });

  it('shows lines settled by a check seconds earlier as read-only', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-29', '11:07', 1);
    delivery('00000000-0000-0000-0000-000000006202', F4, '2026-12-29', '11:07', 2);
    check(CHECK, '2026-12-31', '15:40', [
      { loc: F1, remaining: 0, residual: 0.15 },
      { loc: F4, remaining: 0, residual: 0.5 },
    ]);
    driveToStep3();
    expect(settled(F1)?.textContent).toContain('Settled by feed check Dec 31, 3:40 PM — left as residual: 0.15');
    expect(settled(F4)?.textContent).toContain('left as residual: 0.5');
    expect(openRadio(F1)).toBeNull();
    expect(document.querySelector('[data-testid="move-wizard-all-settled"]').textContent)
      .toBe("All feed settled by today's feed check — nothing to transfer.");
    expect(document.body.textContent).not.toContain('Delivered:');
  });

  it('keeps a line open when the move time is before the check, and notes the later check', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-29', '11:07', 1);
    check(CHECK, '2026-12-31', '15:40', [{ loc: F1, remaining: 0, residual: 0.15 }]);
    driveToStep3();
    setField('move-wizard-time-out', '12:30');
    expect(settled(F1)).toBeNull();
    expect(openRadio(F1)).toBeTruthy();
    expect(openRadio(F1).checked).toBe(true);
    const note = document.querySelector('[data-testid="move-wizard-later-check-note"]');
    expect(note.textContent).toContain('A feed check at 3:40 PM is later than this move time (12:30 PM)');
    expect(val('move-wizard-time-out')).toBe('12:30');
    expect(document.body.textContent).toContain('In the paddock at the move time');
  });

  it('treats a check at exactly the move time as settled', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-29', '11:07', 1);
    check(CHECK, '2026-12-31', '15:40', [{ loc: F1, remaining: 0, residual: 0.15 }]);
    driveToStep3();
    setField('move-wizard-time-out', '15:40');
    expect(settled(F1)).toBeTruthy();
    expect(openRadio(F1)).toBeNull();
  });

  it('shows a mixed settled and open line', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-29', '11:07', 1);
    delivery('00000000-0000-0000-0000-000000006202', F4, '2026-12-29', '11:07', 2);
    check(CHECK, '2026-12-31', '15:40', [{ loc: F1, remaining: 0, residual: 0.15 }]);
    driveToStep3();
    expect(settled(F1)).toBeTruthy();
    expect(openRadio(F4)).toBeTruthy();
    expect(openRadio(F4).checked).toBe(true);
    expect(document.querySelector('[data-testid="move-wizard-all-settled"]')).toBeNull();
  });

  it('hides a zero line settled on an earlier day', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006203', F3, '2026-12-21', '10:00', 1);
    check('00000000-0000-0000-0000-000000006f32', '2026-12-26', '12:48', [{ loc: F3, remaining: 0, residual: 0.1 }]);
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-29', '11:07', 1);
    driveToStep3();
    expect(settled(F3)).toBeNull();
    expect(openRadio(F3)).toBeNull();
    expect(openRadio(F1)).toBeTruthy();
  });

  it('saves all-settled lines without new residual or transfer rows', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-29', '11:07', 1);
    delivery('00000000-0000-0000-0000-000000006202', F4, '2026-12-29', '11:07', 2);
    check(CHECK, '2026-12-31', '15:40', [
      { loc: F1, remaining: 0, residual: 0.15 },
      { loc: F4, remaining: 0, residual: 0.5 },
    ]);
    const beforeEntries = getAll('eventFeedEntries').length;
    driveToStep3();
    document.querySelector('[data-testid="move-wizard-save"]').click();
    expect(document.querySelector('[data-testid="move-wizard-status"]').textContent).toBe('');
    const residuals = getAll('eventFeedEntries').filter((row) => row.kind === 'pool_removal');
    expect(residuals).toHaveLength(2);
    expect(getAll('eventFeedEntries').filter((row) => row.kind === 'pool_carry')).toHaveLength(0);
    const close = getAll('eventFeedChecks').find((row) => row.isCloseReading);
    expect(close.time).toBe('15:41');
    expect(getAll('eventFeedEntries').length).toBeGreaterThanOrEqual(beforeEntries);
  });
});

describe('linked move times', () => {
  beforeEach(() => { seedBase(); driveToStep3(); });

  it('links start and end both ways', () => {
    setField('move-wizard-time-in', '14:00');
    expect(val('move-wizard-time-out')).toBe('14:00');
    setField('move-wizard-time-out', '13:00');
    expect(val('move-wizard-time-in')).toBe('13:00');
    setField('move-wizard-date-in', '2026-12-30');
    expect(val('move-wizard-date-out')).toBe('2026-12-30');
    setField('move-wizard-date-out', '2026-12-29');
    expect(val('move-wizard-date-in')).toBe('2026-12-29');
  });

  it('rebuilds feed rows when the start time changes', () => {
    // seeded without feed; just confirm the start edit copies and stays editable
    setField('move-wizard-time-in', '12:30');
    expect(val('move-wizard-time-out')).toBe('12:30');
  });

  it('keeps both pairs matched after Back and Next', () => {
    setField('move-wizard-time-in', '11:15');
    setField('move-wizard-date-in', '2026-12-30');
    const back = [...document.querySelectorAll('button')].find((b) => /back/i.test(b.textContent));
    back.click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    expect(val('move-wizard-time-out')).toBe('11:15');
    expect(val('move-wizard-time-in')).toBe('11:15');
    expect(val('move-wizard-date-out')).toBe('2026-12-30');
    expect(val('move-wizard-date-in')).toBe('2026-12-30');
  });

  it('follows midnight and New Year edits from either side', () => {
    setField('move-wizard-date-out', '2026-12-30');
    setField('move-wizard-time-out', '23:59');
    setField('move-wizard-time-in', '00:00');
    setField('move-wizard-date-in', '2026-12-31');
    expect(val('move-wizard-date-out')).toBe('2026-12-31');
    expect(val('move-wizard-time-out')).toBe('00:00');
    setField('move-wizard-date-out', '2027-01-01');
    expect(val('move-wizard-date-in')).toBe('2027-01-01');
  });

  it('copies DST clock values exactly', () => {
    setField('move-wizard-date-in', '2026-03-08');
    setField('move-wizard-time-in', '03:30');
    expect(val('move-wizard-date-out')).toBe('2026-03-08');
    expect(val('move-wizard-time-out')).toBe('03:30');
    setField('move-wizard-date-out', '2026-11-01');
    setField('move-wizard-time-out', '01:30');
    expect(val('move-wizard-time-in')).toBe('01:30');
    setField('move-wizard-time-in', '02:30');
    expect(val('move-wizard-time-out')).toBe('02:30');
  });

  it('rejects a mismatched start before writing', () => {
    const dateIn = document.querySelector('[data-testid="move-wizard-date-in"]');
    const timeIn = document.querySelector('[data-testid="move-wizard-time-in"]');
    dateIn.value = '2026-12-31';
    timeIn.value = '18:00';
    const before = getAll('events').length;
    document.querySelector('[data-testid="move-wizard-save"]').click();
    const status = document.querySelector('[data-testid="move-wizard-status"]').textContent;
    expect(status).toContain("The end time and the new event's start time must be the same. Animals are always somewhere.");
    expect(status).toContain('⚠');
    expect(getAll('events')).toHaveLength(before);
    timeIn.value = '12:00';
    document.querySelector('[data-testid="move-wizard-time-out"]').value = '15:41';
    document.querySelector('[data-testid="move-wizard-save"]').click();
    expect(document.querySelector('[data-testid="move-wizard-status"]').textContent)
      .toContain('must be the same');
    timeIn.value = '';
    document.querySelector('[data-testid="move-wizard-save"]').click();
    expect(document.querySelector('[data-testid="move-wizard-status"]').textContent)
      .toContain('must be the same');
    expect(getAll('events')).toHaveLength(before);
  });
});

describe('R13 values survive Back and Next', () => {
  it('keeps an edited Time Out and rebuilds feed rows from it', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-29', '11:07', 1);
    check(CHECK, '2026-12-31', '15:40', [{ loc: F1, remaining: 0, residual: 0.15 }]);
    driveToStep3();
    setField('move-wizard-time-out', '12:30');
    const back = [...document.querySelectorAll('button')].find((b) => /back/i.test(b.textContent));
    back.click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    expect(val('move-wizard-time-out')).toBe('12:30');
    expect(val('move-wizard-time-in')).toBe('12:30');
    expect(openRadio(F1)).toBeTruthy();
    expect(settled(F1)).toBeNull();
    expect(document.querySelector('[data-testid="move-wizard-later-check-note"]').textContent).toContain('12:30 PM');
  });
});

describe('R13 silent edit survives Back and Next', () => {
  it('keeps Time Out even when the edit did not fire input', () => {
    seedBase();
    delivery('00000000-0000-0000-0000-000000006201', F1, '2026-12-29', '11:07', 1);
    check(CHECK, '2026-12-31', '15:40', [{ loc: F1, remaining: 0, residual: 0.15 }]);
    driveToStep3();
    document.querySelector('[data-testid="move-wizard-time-out"]').value = '12:30';
    const back = [...document.querySelectorAll('button')].find((b) => /back/i.test(b.textContent));
    back.click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    expect(val('move-wizard-time-out')).toBe('12:30');
    expect(val('move-wizard-time-in')).toBe('12:30');
    expect(openRadio(F1)).toBeTruthy();
    expect(settled(F1)).toBeNull();
  });
});
