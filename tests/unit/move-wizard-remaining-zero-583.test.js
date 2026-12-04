/** @file OI-0289 / #583 — Move wizard Feed Transfer: remaining 0 under
 * Move shows `event.feedTransferNothingToCarry` instead of `pool.unavailable`.
 *
 * Locked copy: "Nothing to carry — choose Leave as residual."
 * Hint only when remaining is numeric 0 and the conversion is usable.
 * Negative / blank / non-numeric stay `event.feedTransferResidualAmountBlocked`
 * (OI-0259). The non-pool dry-run path is out of scope.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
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
import { t } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import {
  openMoveWizard,
  MOVE_NOTHING_TO_CARRY_KEY,
  poolMoveCarryPreflightMessage,
} from '../../src/features/events/move-wizard.js';
import { RELEASED_SCHEMA_VERSION } from '../../src/data/schema-release.js';

// Synthetic ids only.
const OP = '00000000-0000-0000-0000-000000005aa1';
const FARM = '00000000-0000-0000-0000-000000005bb1';
const SRC_LOC = '00000000-0000-0000-0000-000000005c11';
const DST_LOC = '00000000-0000-0000-0000-000000005c12';
const EVT = '00000000-0000-0000-0000-000000005d11';
const SRC_PW = '00000000-0000-0000-0000-000000005e11';
const GROUP = '00000000-0000-0000-0000-000000005f11';
const GW = '00000000-0000-0000-0000-000000005101';
const FEED_TYPE = '00000000-0000-0000-0000-000000005f21';
const BATCH = '00000000-0000-0000-0000-000000005f22';

const HINT = 'Nothing to carry — choose Leave as residual.';
const UNAVAILABLE = 'This pool needs a usable conversion and an available positive quantity before carrying it.';
const BLOCKED = 'Record remaining for every leftover stored-feed line before saving.';

beforeAll(() => setLocale('en', enLocale));

function seedBase() {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  for (const [id, name] of [[SRC_LOC, 'Source'], [DST_LOC, 'Dest']]) {
    add('locations', LocationEntity.create({
      id, operationId: OP, farmId: FARM, name, type: 'land',
      landUse: 'pasture', areaHectares: 4,
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  }
  add('events', EventEntity.create({
    id: EVT, operationId: OP, farmId: FARM, type: 'graze',
    dateIn: '2026-04-01', dateOut: null,
  }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id: SRC_PW, operationId: OP, eventId: EVT, locationId: SRC_LOC,
    dateOpened: '2026-04-01', areaPct: 100,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  add('groups', GroupEntity.create({ id: GROUP, operationId: OP, farmId: FARM, name: 'Group' }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  add('eventGroupWindows', GroupWindowEntity.create({
    id: GW, operationId: OP, eventId: EVT, groupId: GROUP,
    dateJoined: '2026-04-01', headCount: 10, avgWeightKg: 450,
  }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
  for (let i = 0; i < 3; i++) {
    const aid = `00000000-0000-0000-0000-00000005a${i.toString().padStart(2, '0')}`;
    add('animals', AnimalEntity.create({
      id: aid, operationId: OP, tagNum: `A${i}`, active: true,
      dateBorn: '2024-01-01', sex: 'F',
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalGroupMemberships', MembershipEntity.create({
      operationId: OP, animalId: aid, groupId: GROUP,
      dateJoined: '2026-04-01', dateLeft: null,
    }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
  }
}

function seedFeed({ delivered, checkRemaining, conversion = true }) {
  add('feedTypes', FeedTypeEntity.create({
    id: FEED_TYPE, operationId: OP, name: 'Grass Hay', category: 'hay', unit: 'bale',
  }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({
    id: BATCH, operationId: OP, feedTypeId: FEED_TYPE, name: 'Hay Batch 1',
    quantity: 20, remaining: 5, unit: 'bale',
    ...(conversion ? { weightPerUnitKg: 500, dmPct: 90 } : {}),
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  add('eventFeedEntries', FeedEntryEntity.create({
    operationId: OP, eventId: EVT, batchId: BATCH, locationId: SRC_LOC,
    date: '2026-04-02', time: '09:00', quantity: delivered,
  }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
  if (checkRemaining != null) {
    const check = FeedCheckEntity.create({
      operationId: OP, eventId: EVT, date: '2026-04-04', time: '13:00',
    });
    add('eventFeedChecks', check, FeedCheckEntity.validate,
      FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    add('eventFeedCheckItems', FeedCheckItemEntity.create({
      operationId: OP, feedCheckId: check.id,
      batchId: BATCH, locationId: SRC_LOC,
      remainingQuantity: checkRemaining,
    }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
  }
}

function driveToStep3() {
  const event = { id: EVT, dateIn: '2026-04-01', dateOut: null };
  openMoveWizard(event, OP, FARM, {});
  document.querySelector('[data-testid="move-wizard-dest-new"]').click();
  document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
  document.querySelector(`[data-testid="location-picker-item-${DST_LOC}"]`).click();
  document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
}

function inputEl() {
  return document.querySelector(`[data-testid="move-wizard-residual-input-${FEED_TYPE}-${SRC_LOC}"]`)
    || document.querySelector(`[data-testid="move-wizard-residual-input-${BATCH}-${SRC_LOC}"]`);
}

function save() {
  document.querySelector('[data-testid="move-wizard-save"]').click();
}

function statusText() {
  return document.querySelector('[data-testid="move-wizard-status"]').textContent;
}

function destEvents() {
  return getAll('events').filter((e) => e.id !== EVT);
}

function closeReadings() {
  return getAll('eventFeedChecks').filter((c) => c.eventId === EVT && c.isCloseReading);
}

function destCarryEntries() {
  return getAll('eventFeedEntries').filter((e) => e.eventId !== EVT && (e.kind === 'pool_carry' || e.sourceEventId === EVT));
}

describe('poolMoveCarryPreflightMessage (OI-0289 / #583)', () => {
  const conversion = { unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 90 };

  it('uses the locked key and copy', () => {
    expect(MOVE_NOTHING_TO_CARRY_KEY).toBe('event.feedTransferNothingToCarry');
    expect(t(MOVE_NOTHING_TO_CARRY_KEY)).toBe(HINT);
    expect(enLocale.event.feedTransferNothingToCarry).toBe(HINT);
  });

  it('shows the residual hint only when remaining is 0 and conversion is usable', () => {
    expect(poolMoveCarryPreflightMessage({ conversion, qty: 0, availableQty: 7 })).toBe(HINT);
    expect(poolMoveCarryPreflightMessage({ conversion, qty: -0, availableQty: 7 })).toBe(HINT);
    expect(poolMoveCarryPreflightMessage({ conversion, qty: 0.0, availableQty: 7 })).toBe(HINT);
  });

  it('does not show the hint for a negative remaining (OI-0259 handles that)', () => {
    expect(poolMoveCarryPreflightMessage({ conversion, qty: -2, availableQty: 7 })).not.toBe(HINT);
    expect(poolMoveCarryPreflightMessage({ conversion, qty: -1, availableQty: 7 })).not.toBe(UNAVAILABLE);
  });

  it('keeps pool.unavailable when conversion is missing, even at remaining 0', () => {
    expect(poolMoveCarryPreflightMessage({ conversion: null, qty: 0, availableQty: 7 })).toBe(UNAVAILABLE);
    expect(poolMoveCarryPreflightMessage({ conversion: null, qty: 3, availableQty: 7 })).toBe(UNAVAILABLE);
  });

  it('keeps pool.unavailable when remaining exceeds the live pool', () => {
    expect(poolMoveCarryPreflightMessage({ conversion, qty: 8, availableQty: 7 })).toBe(UNAVAILABLE);
  });

  it('returns null when remaining is a positive carry within the pool', () => {
    expect(poolMoveCarryPreflightMessage({ conversion, qty: 5, availableQty: 7 })).toBeNull();
    expect(poolMoveCarryPreflightMessage({ conversion, qty: 7, availableQty: 7 })).toBeNull();
  });
});

describe('OI-0289 Move remaining 0 hint (schema 48 pools)', () => {
  beforeEach(() => {
    expect(RELEASED_SCHEMA_VERSION).toBeGreaterThanOrEqual(48);
    seedBase();
  });

  it('Move with remaining 0 and a usable conversion shows the residual hint and writes nothing', () => {
    seedFeed({ delivered: 10, checkRemaining: 7 });
    driveToStep3();
    inputEl().value = '0';
    save();
    expect(statusText()).toBe(HINT);
    expect(statusText()).toMatch(/nothing to carry/i);
    expect(statusText()).toMatch(/leave as residual/i);
    expect(statusText()).not.toMatch(/unavailable/i);
    expect(destEvents()).toHaveLength(0);
    expect(closeReadings()).toHaveLength(0);
    expect(destCarryEntries()).toHaveLength(0);
  });

  it('Move with remaining 0.0 shows the same hint and writes nothing', () => {
    seedFeed({ delivered: 10, checkRemaining: 7 });
    driveToStep3();
    inputEl().value = '0.0';
    save();
    expect(statusText()).toBe(HINT);
    expect(destEvents()).toHaveLength(0);
    expect(closeReadings()).toHaveLength(0);
  });

  it('Move with negative remaining stays the leftover blocked-save error', () => {
    seedFeed({ delivered: 10, checkRemaining: 7 });
    driveToStep3();
    inputEl().value = '-2';
    save();
    expect(statusText()).toBe(BLOCKED);
    expect(statusText()).not.toBe(HINT);
    expect(statusText()).not.toMatch(/unavailable/i);
    expect(destEvents()).toHaveLength(0);
    expect(closeReadings()).toHaveLength(0);
  });

  it('Move with blank remaining stays the leftover blocked-save error', () => {
    seedFeed({ delivered: 10, checkRemaining: 7 });
    driveToStep3();
    inputEl().value = '';
    save();
    expect(statusText()).toBe(BLOCKED);
    expect(destEvents()).toHaveLength(0);
  });

  it('Move with remaining 0 and no usable conversion stays pool.unavailable', () => {
    seedFeed({ delivered: 10, checkRemaining: 7, conversion: false });
    driveToStep3();
    expect(inputEl()).toBeTruthy();
    inputEl().value = '0';
    save();
    expect(statusText()).toBe(UNAVAILABLE);
    expect(statusText()).toMatch(/usable conversion|unavailable/i);
    expect(statusText()).not.toBe(HINT);
    expect(destEvents()).toHaveLength(0);
    expect(closeReadings()).toHaveLength(0);
  });

  it('Move with remaining above the live pool stays pool.unavailable', () => {
    seedFeed({ delivered: 10, checkRemaining: 7 });
    driveToStep3();
    inputEl().value = '8';
    save();
    expect(statusText()).toBe(UNAVAILABLE);
    expect(destEvents()).toHaveLength(0);
  });

  it('Residual with remaining 0 still saves a close reading and writes no dest carry', () => {
    seedFeed({ delivered: 10, checkRemaining: 7 });
    driveToStep3();
    document.querySelector('[data-testid^="move-wizard-transfer-residual-"]').click();
    inputEl().value = '0';
    save();
    expect(statusText()).not.toBe(HINT);
    expect(statusText()).not.toMatch(/unavailable/i);
    expect(destEvents()).toHaveLength(1);
    const readings = closeReadings();
    expect(readings).toHaveLength(1);
    const items = getAll('eventFeedCheckItems').filter((i) => i.feedCheckId === readings[0].id);
    expect(Number(items[0].remainingQuantity)).toBe(0);
    expect(destCarryEntries()).toHaveLength(0);
  });

  it('Residual with negative remaining stays the leftover blocked-save error', () => {
    seedFeed({ delivered: 10, checkRemaining: 7 });
    driveToStep3();
    document.querySelector('[data-testid^="move-wizard-transfer-residual-"]').click();
    inputEl().value = '-2';
    save();
    expect(statusText()).toBe(BLOCKED);
    expect(statusText()).not.toBe(HINT);
    expect(destEvents()).toHaveLength(0);
  });
});
