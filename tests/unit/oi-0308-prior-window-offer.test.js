/**
 * @file Group overlap prevention (a): the move and place wizards offer to end a
 * group's stay in another event when it starts somewhere new (default ticked).
 * Brief session_briefs/GROUP_OVERLAP_PREVENTION_2026-12-10.md §3.1 / §3.3 items 1–4.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { _reset, add, update, remove, getAll, getById } from '../../src/data/store.js';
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
import * as AnimalWeightEntity from '../../src/entities/animal-weight-record.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { openMoveWizard } from '../../src/features/events/move-wizard.js';
import { openPlaceWizard } from '../../src/features/events/place-wizard.js';
import * as FeedTypeEntity from '../../src/entities/feed-type.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as FeedEntryEntity from '../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../src/entities/event-feed-check-item.js';
import { liveFeedPools } from '../../src/features/feed/pool-ledger.js';
import { findPriorWindowsToEnd, applyPriorWindowEnds } from '../../src/features/events/prior-window-offer.js';

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const SRC_LOC = '00000000-0000-0000-0000-0000000000c1';
const DST_LOC = '00000000-0000-0000-0000-0000000000c2';
const OTHER_LOC = '00000000-0000-0000-0000-0000000000c3';
const EVT = '00000000-0000-0000-0000-0000000000d1';
const OTHER = '00000000-0000-0000-0000-0000000000d2';
const GROUP_A = '00000000-0000-0000-0000-0000000000f1';
const GROUP_B = '00000000-0000-0000-0000-0000000000f2';
const GW_A = '00000000-0000-0000-0000-000000000101';
const GW_B = '00000000-0000-0000-0000-000000000102';
const GW_A_OTHER = '00000000-0000-0000-0000-000000000201';
const GW_B_OTHER = '00000000-0000-0000-0000-000000000202';
const OTHER_PW = '00000000-0000-0000-0000-0000000000e2';

const put = (type, E, rec, table) => add(type, E.create(rec), E.validate, E.toSupabaseShape, table);

beforeAll(() => setLocale('en', enLocale));

function seed({ otherGroups = [GROUP_A], otherJoin = '2026-03-20', srcGroups = [GROUP_A, GROUP_B] } = {}) {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem: 'imperial' }, 'operations');
  put('farms', FarmEntity, { id: FARM, operationId: OP, name: 'Farm' }, 'farms');
  put('farmSettings', FarmSettingEntity, { farmId: FARM, operationId: OP }, 'farm_settings');
  for (const [id, name] of [[SRC_LOC, 'Source'], [DST_LOC, 'Dest'], [OTHER_LOC, 'North']]) {
    put('locations', LocationEntity, { id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4 }, 'locations');
  }
  put('events', EventEntity, { id: EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn: '2026-04-01', dateOut: null }, 'events');
  put('eventPaddockWindows', PaddockWindowEntity, { id: '00000000-0000-0000-0000-0000000000e1', operationId: OP, eventId: EVT, locationId: SRC_LOC, dateOpened: '2026-04-01', areaPct: 100 }, 'event_paddock_windows');
  put('events', EventEntity, { id: OTHER, operationId: OP, farmId: FARM, type: 'graze', dateIn: otherJoin, dateOut: null }, 'events');
  put('eventPaddockWindows', PaddockWindowEntity, { id: OTHER_PW, operationId: OP, eventId: OTHER, locationId: OTHER_LOC, dateOpened: otherJoin, areaPct: 100 }, 'event_paddock_windows');
  for (const [id, name] of [[GROUP_A, 'Cow-Calf Herd'], [GROUP_B, 'Sheep']]) {
    put('groups', GroupEntity, { id, operationId: OP, farmId: FARM, name }, 'groups');
  }
  if (srcGroups.includes(GROUP_A)) put('eventGroupWindows', GroupWindowEntity, { id: GW_A, operationId: OP, eventId: EVT, groupId: GROUP_A, dateJoined: '2026-04-01', headCount: 3, avgWeightKg: 450 }, 'event_group_windows');
  put('eventGroupWindows', GroupWindowEntity, { id: GW_B, operationId: OP, eventId: EVT, groupId: GROUP_B, dateJoined: '2026-04-01', headCount: 3, avgWeightKg: 60 }, 'event_group_windows');
  if (otherGroups.includes(GROUP_A)) put('eventGroupWindows', GroupWindowEntity, { id: GW_A_OTHER, operationId: OP, eventId: OTHER, groupId: GROUP_A, dateJoined: otherJoin, headCount: 3, avgWeightKg: 450 }, 'event_group_windows');
  if (otherGroups.includes(GROUP_B)) put('eventGroupWindows', GroupWindowEntity, { id: GW_B_OTHER, operationId: OP, eventId: OTHER, groupId: GROUP_B, dateJoined: otherJoin, headCount: 3, avgWeightKg: 60 }, 'event_group_windows');
  for (const [gid, p] of [[GROUP_A, 'a'], [GROUP_B, 'b']]) {
    for (let i = 0; i < 3; i++) {
      const aid = '00000000-0000-0000-0000-00000000' + p + String(i).padStart(3, '0');
      put('animals', AnimalEntity, { id: aid, operationId: OP, tagNum: p + i, active: true, dateBorn: '2024-01-01', sex: 'F' }, 'animals');
      put('animalGroupMemberships', MembershipEntity, { operationId: OP, animalId: aid, groupId: gid, dateJoined: '2026-03-01', dateLeft: null }, 'animal_group_memberships');
      put('animalWeightRecords', AnimalWeightEntity, { operationId: OP, animalId: aid, weightKg: gid === GROUP_A ? 450 : 60, recordedAt: '2026-03-01T00:00:00Z', source: 'manual' }, 'animal_weight_records');
    }
  }
}

const q = (id) => document.querySelector('[data-testid="' + id + '"]');
function setInput(id, value) {
  const input = q(id);
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function openMoveToStep3({ scopedGroupWindowId = null } = {}) {
  openMoveWizard(getById('events', EVT), OP, FARM, scopedGroupWindowId ? { scopedGroupWindowId } : {});
  q('move-wizard-dest-new').click();
  q('move-wizard-step-1-next').click();
  q('location-picker-item-' + DST_LOC).click();
  q('move-wizard-step-2-next').click();
  setInput('move-wizard-date-out', '2026-04-05');
  setInput('move-wizard-time-out', '08:00');
}

function openPlaceToStep3() {
  openPlaceWizard(GROUP_A, OP, FARM);
  q('move-wizard-dest-new').click();
  q('move-wizard-step-1-next').click();
  q('location-picker-item-' + DST_LOC).click();
  q('move-wizard-step-2-next').click();
  setInput('place-wizard-date-in', '2026-04-05');
  setInput('place-wizard-time-in', '08:00');
}

describe('prior-stay offer: move wizard', () => {
  beforeEach(() => seed());

  it('acceptance 1: the offer shows ticked; on save the other stay ends at the new start and its event closes (last group)', () => {
    openMoveToStep3({ scopedGroupWindowId: GW_A });
    const box = q('move-wizard-prior-offer-' + GW_A_OTHER);
    expect(box).toBeTruthy();
    expect(box.checked).toBe(true);
    expect(q('move-wizard-prior-offers').textContent).toContain('Cow-Calf Herd is still in North (since');
    expect(q('move-wizard-prior-offers').textContent).toContain('End that stay when it starts here?');
    // Ticked: the two-places warning for this group is hidden.
    expect(q('move-wizard-overlap-warning').hidden).toBe(true);
    q('move-wizard-save').click();
    const other = getById('eventGroupWindows', GW_A_OTHER);
    expect(other.dateLeft).toBe('2026-04-05');
    expect(other.timeLeft).toBe('08:00');
    expect(getById('events', OTHER).dateOut).toBe('2026-04-05');
    expect(getById('eventPaddockWindows', OTHER_PW).dateClosed).toBe('2026-04-05');
    // Only that group's window in the other event changed; the source event stays open for group B.
    expect(getById('eventGroupWindows', GW_B).dateLeft).toBeFalsy();
    expect(getById('events', EVT).dateOut).toBeFalsy();
  });

  it('acceptance 1b: the other event stays open while another group is still in it', () => {
    seed({ otherGroups: [GROUP_A, GROUP_B] });
    openMoveToStep3({ scopedGroupWindowId: GW_A });
    q('move-wizard-save').click();
    expect(getById('eventGroupWindows', GW_A_OTHER).dateLeft).toBe('2026-04-05');
    expect(getById('eventGroupWindows', GW_B_OTHER).dateLeft).toBeFalsy();
    expect(getById('events', OTHER).dateOut).toBeFalsy();
  });

  it('acceptance 2: unticked, both stays stay open and the two-places warning is the only message', () => {
    openMoveToStep3({ scopedGroupWindowId: GW_A });
    const box = q('move-wizard-prior-offer-' + GW_A_OTHER);
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    const warning = q('move-wizard-overlap-warning');
    expect(warning.hidden).toBe(false);
    expect(warning.textContent).toContain('two places');
    q('move-wizard-save').click();
    expect(getById('eventGroupWindows', GW_A_OTHER).dateLeft).toBeFalsy();
    expect(getById('events', OTHER).dateOut).toBeFalsy();
  });

  it('two groups moving with stays elsewhere get one line each', () => {
    seed({ otherGroups: [GROUP_A, GROUP_B] });
    openMoveToStep3();
    expect(q('move-wizard-prior-offer-' + GW_A_OTHER)).toBeTruthy();
    expect(q('move-wizard-prior-offer-' + GW_B_OTHER)).toBeTruthy();
    expect(q('move-wizard-prior-offers').querySelectorAll('input[type="checkbox"]').length).toBe(2);
    q('move-wizard-save').click();
    expect(getById('events', OTHER).dateOut).toBe('2026-04-05');
  });
});

describe('prior-stay offer: place wizard (acceptance 3)', () => {
  beforeEach(() => seed({ srcGroups: [GROUP_B] }));

  it('offers and ends the other stay on save', () => {
    openPlaceToStep3();
    expect(q('place-wizard-prior-offer-' + GW_A_OTHER).checked).toBe(true);
    expect(q('place-wizard-overlap-warning').hidden).toBe(true);
    q('place-wizard-save').click();
    expect(q('place-wizard-status')?.textContent || '').toBe('');
    expect(getById('eventGroupWindows', GW_A_OTHER).dateLeft).toBe('2026-04-05');
    expect(getById('eventGroupWindows', GW_A_OTHER).timeLeft).toBe('08:00');
  });

  it('unticked keeps the other stay and shows the warning', () => {
    openPlaceToStep3();
    const box = q('place-wizard-prior-offer-' + GW_A_OTHER);
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(q('place-wizard-overlap-warning').hidden).toBe(false);
    q('place-wizard-save').click();
    expect(getById('eventGroupWindows', GW_A_OTHER).dateLeft).toBeFalsy();
  });
});

describe('findPriorWindowsToEnd: which stays get an offer', () => {
  beforeEach(() => seed());
  const find = (startDate, startTime = null, extra = {}) => findPriorWindowsToEnd({ groupIds: [GROUP_A], startDate, startTime, excludeEventIds: [EVT], ...extra }).map(w => w.id);
  const withWindow = (patch) => [{ ...getById('eventGroupWindows', GW_A_OTHER), ...patch }];

  it('open prior window that joined before the start: offered', () => {
    expect(find('2026-04-05', '08:00')).toEqual([GW_A_OTHER]);
  });
  it('same-start pair (joined on the start date, untimed): no offer', () => {
    expect(find('2026-03-20')).toEqual([]);
    expect(find('2026-03-20', '08:00')).toEqual([]);
  });
  it('backdated start (before the prior window joined): no offer', () => {
    expect(find('2026-03-10', '08:00')).toEqual([]);
  });
  it('exact-touch handoff (leave equals the start): no offer', () => {
    expect(find('2026-04-05', '08:00', { windows: withWindow({ dateLeft: '2026-04-05', timeLeft: '08:00' }) })).toEqual([]);
  });
  it('same-day untimed pair (leave on the start date, untimed): no offer', () => {
    expect(find('2026-04-05', '08:00', { windows: withWindow({ dateLeft: '2026-04-05', timeLeft: null }) })).toEqual([]);
    expect(find('2026-04-05', null, { windows: withWindow({ dateLeft: '2026-04-05', timeLeft: '17:00' }) })).toEqual([]);
  });
  it('leave strictly after the start (date and time): offered', () => {
    expect(find('2026-04-05', '08:00', { windows: withWindow({ dateLeft: '2026-04-05', timeLeft: '09:00' }) })).toEqual([GW_A_OTHER]);
    expect(find('2026-04-05', '08:00', { windows: withWindow({ dateLeft: '2026-04-07' }) })).toEqual([GW_A_OTHER]);
  });
  it('acceptance 4: the same event (strip grazing) is never offered', () => {
    expect(find('2026-04-05', '08:00', { excludeEventIds: [EVT, OTHER] })).toEqual([]);
  });
  it('a window whose event is gone is skipped', () => {
    expect(find('2026-04-05', '08:00', { windows: withWindow({ eventId: '00000000-0000-0000-0000-00000000dead' }) })).toEqual([]);
  });
});

describe('applyPriorWindowEnds (no-toast)', () => {
  it('shows no toast after ending a prior stay', () => {
    seed();
    const priors = findPriorWindowsToEnd({ groupIds: [GROUP_A], startDate: '2026-04-05', startTime: '08:00', excludeEventIds: [EVT] });
    applyPriorWindowEnds(priors, '2026-04-05', '08:00', { operationId: OP });
    expect(getById('eventGroupWindows', GW_A_OTHER).dateLeft).toBe('2026-04-05');
    expect(document.querySelector('[data-testid="window-closed-toast"]')).toBeFalsy();
  });
});

describe('applyPriorWindowEnds: trimming a stay that already leaves later', () => {
  const LATER_GW = '00000000-0000-0000-0000-000000000401';
  /** Close the other event at 2026-04-09 with group A's window closed then too. */
  function closeOther({ withB = false } = {}) {
    seed({ otherGroups: withB ? [GROUP_A, GROUP_B] : [GROUP_A] });
    update('eventGroupWindows', GW_A_OTHER, { dateLeft: '2026-04-09', timeLeft: null },
      GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    if (withB) {
      update('eventGroupWindows', GW_B_OTHER, { dateLeft: '2026-04-09', timeLeft: null },
        GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    }
    update('events', OTHER, { dateOut: '2026-04-09', timeOut: null },
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    update('eventPaddockWindows', OTHER_PW, { dateClosed: '2026-04-09', timeClosed: null },
      PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  }
  const run = () => {
    const priors = findPriorWindowsToEnd({ groupIds: [GROUP_A], startDate: '2026-04-05', startTime: '08:00', excludeEventIds: [EVT] });
    applyPriorWindowEnds(priors, '2026-04-05', '08:00', { operationId: OP });
    return priors;
  };

  it('last group: the event date out and its paddock windows are trimmed to the new start, with no toast', () => {
    closeOther();
    expect(run().map(w => w.id)).toEqual([GW_A_OTHER]);
    expect(getById('eventGroupWindows', GW_A_OTHER).dateLeft).toBe('2026-04-05');
    expect(getById('eventGroupWindows', GW_A_OTHER).timeLeft).toBe('08:00');
    const ev = getById('events', OTHER);
    expect(ev.dateOut).toBe('2026-04-05');
    expect(ev.timeOut).toBe('08:00');
    const pw = getById('eventPaddockWindows', OTHER_PW);
    expect(pw.dateClosed).toBe('2026-04-05');
    expect(pw.timeClosed).toBe('08:00');
    expect(document.querySelector('[data-testid="window-closed-toast"]')).toBeFalsy();
    expect(document.body.textContent).not.toContain('ended on');
  });

  it('other groups remain past the start: the event and its paddock windows are left alone', () => {
    seed({ otherGroups: [GROUP_A, GROUP_B] });
    for (const id of [GW_A_OTHER, GW_B_OTHER]) {
      update('eventGroupWindows', id, { dateLeft: '2026-04-09', timeLeft: null },
        GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    }
    update('events', OTHER, { dateOut: '2026-04-09', timeOut: null }, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    update('eventPaddockWindows', OTHER_PW, { dateClosed: '2026-04-09', timeClosed: null },
      PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
    run();
    expect(getById('eventGroupWindows', GW_A_OTHER).dateLeft).toBe('2026-04-05');
    expect(getById('eventGroupWindows', GW_B_OTHER).dateLeft).toBe('2026-04-09');
    expect(getById('events', OTHER).dateOut).toBe('2026-04-09');
    expect(getById('eventPaddockWindows', OTHER_PW).dateClosed).toBe('2026-04-09');
  });

  it('a closed event that already ended at or before the start is not touched', () => {
    closeOther();
    const priors = findPriorWindowsToEnd({ groupIds: [GROUP_A], startDate: '2026-04-10', startTime: '08:00', excludeEventIds: [EVT] });
    expect(priors).toEqual([]);
    expect(getById('events', OTHER).dateOut).toBe('2026-04-09');
  });
});

describe('applyPriorWindowEnds: the close reading follows the close (no second reading)', () => {
  const FEED_TYPE = '00000000-0000-0000-0000-000000000501';
  const BATCH = '00000000-0000-0000-0000-000000000502';
  /** 4 bales fed into the other event on 03-25 at its paddock. */
  function seedHay() {
    put('feedTypes', FeedTypeEntity, { id: FEED_TYPE, operationId: OP, name: 'Hay', category: 'hay', unit: 'bale' }, 'feed_types');
    put('batches', BatchEntity, { id: BATCH, operationId: OP, feedTypeId: FEED_TYPE, name: 'Hay', quantity: 4, remaining: 0, unit: 'bale', weightPerUnitKg: 500, dmPct: 90 }, 'batches');
    put('eventFeedEntries', FeedEntryEntity, { operationId: OP, eventId: OTHER, batchId: BATCH, locationId: OTHER_LOC, date: '2026-03-25', time: '08:00', quantity: 4 }, 'event_feed_entries');
  }
  function closeOtherEventAt(date) {
    for (const [type, E, id, patch, table] of [
      ['eventGroupWindows', GroupWindowEntity, GW_A_OTHER, { dateLeft: date, timeLeft: null }, 'event_group_windows'],
      ['events', EventEntity, OTHER, { dateOut: date, timeOut: null }, 'events'],
      ['eventPaddockWindows', PaddockWindowEntity, OTHER_PW, { dateClosed: date, timeClosed: null }, 'event_paddock_windows'],
    ]) update(type, id, patch, E.validate, E.toSupabaseShape, table);
  }
  const closeReadings = () => getAll('eventFeedChecks').filter(c => c.eventId === OTHER && c.isCloseReading);
  const poolQ = () => [...liveFeedPools(OTHER).values()].map(p => p.q);
  const run = () => {
    const priors = findPriorWindowsToEnd({ groupIds: [GROUP_A], startDate: '2026-04-05', startTime: '08:00', excludeEventIds: [EVT] });
    applyPriorWindowEnds(priors, '2026-04-05', '08:00', { operationId: OP });
  };

  it('an event closed 04-09 with its close reading (0 left): the reading is re-dated to 04-05 08:00, not duplicated; consumption is unchanged', () => {
    seed();
    seedHay();
    closeOtherEventAt('2026-04-09');
    const check = FeedCheckEntity.create({ operationId: OP, eventId: OTHER, date: '2026-04-09', time: null, isCloseReading: true });
    add('eventFeedChecks', check, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    add('eventFeedCheckItems', FeedCheckItemEntity.create({ operationId: OP, feedCheckId: check.id, batchId: BATCH, locationId: OTHER_LOC, remainingQuantity: 0 }),
      FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
    expect(poolQ()).toEqual([0]);
    run();
    const checks = getAll('eventFeedChecks').filter(c => c.eventId === OTHER);
    expect(checks.length).toBe(1);
    expect(checks[0].id).toBe(check.id);
    expect(checks[0].date).toBe('2026-04-05');
    expect(checks[0].time).toBe('08:00');
    expect(checks[0].isCloseReading).toBe(true);
    const items = getAll('eventFeedCheckItems').filter(i => i.feedCheckId === check.id);
    expect(items.map(i => i.remainingQuantity)).toEqual([0]);
    expect(poolQ()).toEqual([0]);
    expect(getAll('eventFeedEntries').filter(e => e.eventId === OTHER).length).toBe(1);
    expect(getById('events', OTHER).dateOut).toBe('2026-04-05');
  });

  it('an open event with feed and no close reading gets exactly one, with the live remaining', () => {
    seed();
    seedHay();
    run();
    const readings = closeReadings();
    expect(readings.length).toBe(1);
    expect(readings[0].date).toBe('2026-04-05');
    expect(readings[0].time).toBe('08:00');
    expect(poolQ()).toEqual([4]);
  });

  it('a closed event with feed but no close reading at all also gets one new reading', () => {
    seed();
    seedHay();
    closeOtherEventAt('2026-04-09');
    run();
    expect(closeReadings().length).toBe(1);
    expect(poolQ()).toEqual([4]);
  });
});

describe('findPriorWindowsToEnd: archived and deleted events', () => {
  beforeEach(() => seed());
  const ids = () => findPriorWindowsToEnd({ groupIds: [GROUP_A], startDate: '2026-04-05', startTime: '08:00', excludeEventIds: [EVT] }).map(w => w.id);
  it('an event flagged archived is skipped', () => {
    expect(ids()).toEqual([GW_A_OTHER]);
    update('events', OTHER, { archived: true }, () => ({ valid: true, errors: [] }), (r) => r, 'events');
    expect(ids()).toEqual([]);
  });
  it('a deleted event is skipped', () => {
    remove('events', OTHER, 'events');
    expect(ids()).toEqual([]);
  });
});

describe('applyPriorWindowEnds', () => {

  beforeEach(() => seed({ otherGroups: [GROUP_A, GROUP_B] }));
  it('trims a window that already leaves later to the start date and time', () => {
    const row = getById('eventGroupWindows', GW_A_OTHER);
    add('eventGroupWindows', { ...row, id: '00000000-0000-0000-0000-000000000301', dateLeft: '2026-04-09', timeLeft: null },
      GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    const priors = findPriorWindowsToEnd({ groupIds: [GROUP_A], startDate: '2026-04-05', startTime: '08:00', excludeEventIds: [EVT] });
    expect(priors.map(w => w.id).sort()).toEqual([GW_A_OTHER, '00000000-0000-0000-0000-000000000301'].sort());
    applyPriorWindowEnds(priors, '2026-04-05', '08:00', { operationId: OP });
    const trimmed = getById('eventGroupWindows', '00000000-0000-0000-0000-000000000301');
    expect(trimmed.dateLeft).toBe('2026-04-05');
    expect(trimmed.timeLeft).toBe('08:00');
    // Group B is still open in the other event, so it stays open.
    expect(getById('events', OTHER).dateOut).toBeFalsy();
    expect(getAll('eventGroupWindows').filter(w => w.eventId === OTHER && !w.dateLeft).map(w => w.id)).toEqual([GW_B_OTHER]);
  });
});
