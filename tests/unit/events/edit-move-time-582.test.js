/** @file #582 / OI-0288 — Edit move time (option B, Tim t1964s7814).
 *
 * Brief: session_briefs/EDIT_MOVE_TIME_582_2026-12-03.md (section 9 tests 1-16;
 * PR #590 ruling 7 at 342e0009).
 * Store-level, jsdom for the dialog and header entry points. Synthetic ids only,
 * no SQL, no prod data.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { _reset, add, getAll, getById, update } from '../../../src/data/store.js';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as FarmSettingEntity from '../../../src/entities/farm-setting.js';
import * as LocationEntity from '../../../src/entities/location.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindowEntity from '../../../src/entities/event-paddock-window.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as GroupWindowEntity from '../../../src/entities/event-group-window.js';
import * as FeedTypeEntity from '../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../src/entities/batch.js';
import * as FeedEntryEntity from '../../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../../src/entities/event-feed-check-item.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import '../../../src/calcs/core.js';
import '../../../src/calcs/feed-forage.js';
import '../../../src/calcs/capacity.js';
import '../../../src/calcs/advanced.js';
import '../../../src/calcs/survey-bale-ring.js';
import { compareWindowInstants } from '../../../src/utils/date-utils.js';
import { getEventStart } from '../../../src/features/events/event-start.js';
import {
  planEditMoveTime, editMoveTime, describeMove, isMoveTied, getMoveLinks, resolveDestForSource,
} from '../../../src/features/events/edit-move-time.js';
import { openEditMoveTimeDialog, planLines } from '../../../src/features/events/edit-move-time-dialog.js';
import { classifyGwsForReopen, classifyPwsForReopen } from '../../../src/features/events/reopen-event.js';
import { openEventDetailSheet, closeEventDetailSheet } from '../../../src/features/events/detail.js';
import { writePoolCheck, writePoolTransfer, liveFeedPools, afterObservation } from '../../../src/features/feed/pool-ledger.js';

const id = (n) => `00000000-0000-0000-0000-0000058200${String(n).padStart(2, '0')}`;
const OP = id(1);
const FARM = id(2);
const LA = id(11);
const LB = id(12);
const LC = id(13);
const S = id(21);
const D = id(22);
const E3 = id(23);
const D2 = id(24);
const GCC = id(31);
const GH = id(32);
const GA = id(33);
const FT = id(61);
const BATCH = id(62);

const T = { date: '2026-12-01', time: '10:30' };

beforeAll(() => setLocale('en', enLocale));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const put = (type, entity, table, row) => add(type, entity.create(row), entity.validate, entity.toSupabaseShape, table);

function addLoc(locId, name) {
  put('locations', LocationEntity, 'locations', { id: locId, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4 });
}
function addEvent(eventId, extra = {}) {
  put('events', EventEntity, 'events', { id: eventId, operationId: OP, farmId: FARM, type: 'graze', ...extra });
}
function addPw(pwId, eventId, locationId, extra = {}) {
  put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', { id: pwId, operationId: OP, eventId, locationId, dateOpened: '2026-11-23', areaPct: 100, ...extra });
}
function addGw(gwId, eventId, groupId, extra = {}) {
  put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', { id: gwId, operationId: OP, eventId, groupId, dateJoined: '2026-11-23', headCount: 10, avgWeightKg: 450, ...extra });
}
function addCheck(checkId, eventId, date, time, remaining, { close = false, locationId = LA } = {}) {
  put('eventFeedChecks', FeedCheckEntity, 'event_feed_checks', { id: checkId, operationId: OP, eventId, date, time, isCloseReading: close });
  put('eventFeedCheckItems', FeedCheckItemEntity, 'event_feed_check_items', { operationId: OP, feedCheckId: checkId, batchId: BATCH, locationId, remainingQuantity: remaining });
}
function addDelivery(entryId, eventId, date, time, quantity, locationId = LA) {
  put('eventFeedEntries', FeedEntryEntity, 'event_feed_entries', { id: entryId, operationId: OP, eventId, batchId: BATCH, locationId, date, time, quantity });
}

function base() {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  put('operations', OperationEntity, 'operations', { id: OP, name: 'Op', unitSystem: 'imperial' });
  put('farms', FarmEntity, 'farms', { id: FARM, operationId: OP, name: 'Farm' });
  put('farmSettings', FarmSettingEntity, 'farm_settings', { farmId: FARM, operationId: OP });
  addLoc(LA, 'North'); addLoc(LB, 'South'); addLoc(LC, 'West');
  for (const [gid, name] of [[GCC, 'Cow-Calf'], [GH, 'Heifers'], [GA, 'Bulls']]) {
    put('groups', GroupEntity, 'groups', { id: gid, operationId: OP, farmId: FARM, name });
  }
  put('feedTypes', FeedTypeEntity, 'feed_types', { id: FT, operationId: OP, name: 'Hay', category: 'hay', unit: 'bale' });
  put('batches', BatchEntity, 'batches', {
    id: BATCH, operationId: OP, feedTypeId: FT, name: 'Hay batch', quantity: 40, remaining: 10, unit: 'bale', weightPerUnitKg: 500, dmPct: 90,
  });
}

/** Source closed at `close`; dest (linked) opened at `destStart`; one paddock + one group each side. */
function seedSimple({ close = ['2026-12-01', '10:30'], destStart = close, destLoc = LB, destTimes = true } = {}) {
  base();
  addEvent(S, { dateOut: close[0], timeOut: close[1] });
  addPw(id(41), S, LA, { dateClosed: close[0], timeClosed: close[1] });
  addGw(id(51), S, GCC, { dateLeft: close[0], timeLeft: close[1] });
  addEvent(D, { sourceEventId: S });
  addPw(id(42), D, destLoc, { dateOpened: destStart[0], timeOpened: destTimes ? destStart[1] : null });
  addGw(id(52), D, GCC, { dateJoined: destStart[0], timeJoined: destTimes ? destStart[1] : null });
}

/**
 * Today's J3-style scenario (no prod ids): the herd moved 1 Dec 10:30 but the move
 * was recorded at 3 Dec 10:30. Two source paddocks, two groups, one Cow-Calf
 * recording-date split opening the calendar day after the real move, a mid-event
 * hay check after the real move, a close reading of 0, a dest opening on one of the
 * source paddocks at the old close, and a dest delivery shortly after dest open.
 */
function seedJ3() {
  base();
  const out = ['2026-12-03', '10:30'];
  addEvent(S, { dateOut: out[0], timeOut: out[1] });
  addPw(id(41), S, LA, { dateClosed: out[0], timeClosed: out[1] });
  addPw(id(43), S, LB, { dateClosed: out[0], timeClosed: out[1] });
  addGw(id(51), S, GCC, { dateLeft: '2026-12-02', timeLeft: null });
  addGw(id(53), S, GCC, { dateJoined: '2026-12-02', timeJoined: null, dateLeft: out[0], timeLeft: out[1], headCount: 11 });
  addGw(id(54), S, GH, { dateJoined: '2026-11-25', dateLeft: out[0], timeLeft: out[1] });
  addEvent(D, { sourceEventId: S });
  addPw(id(42), D, LA, { dateOpened: out[0], timeOpened: out[1] });
  addGw(id(52), D, GCC, { dateJoined: out[0], timeJoined: out[1], headCount: 11 });
  addGw(id(55), D, GH, { dateJoined: out[0], timeJoined: out[1] });
  addDelivery(id(91), S, '2026-11-24', '08:00', 10);
  addCheck(id(71), S, '2026-12-01', '13:59', 0.1);
  addCheck(id(72), S, out[0], out[1], 0, { close: true });
  addDelivery(id(92), D, out[0], '10:45', 2);
}

const STORES = ['events', 'eventPaddockWindows', 'eventGroupWindows', 'eventFeedChecks', 'eventFeedCheckItems', 'eventFeedEntries'];
const snap = () => JSON.stringify(Object.fromEntries(STORES.map((k) => [k, getAll(k)])));
const pw = (n) => getById('eventPaddockWindows', id(n));
const gw = (n) => getById('eventGroupWindows', id(n));

/** Touching at an instant is fine; any other overlap fails. */
function expectNoOverlap() {
  const inst = (d, t) => ({ d, t });
  const over = (aO, aE, bO, bE) => (bE == null || compareWindowInstants(aO.d, aO.t, bE.d, bE.t) < 0)
    && (aE == null || compareWindowInstants(bO.d, bO.t, aE.d, aE.t) < 0);
  const pws = getAll('eventPaddockWindows');
  for (const a of pws) {
    for (const b of pws) {
      if (a.id >= b.id || a.locationId !== b.locationId) continue;
      expect(over(inst(a.dateOpened, a.timeOpened), a.dateClosed ? inst(a.dateClosed, a.timeClosed) : null,
        inst(b.dateOpened, b.timeOpened), b.dateClosed ? inst(b.dateClosed, b.timeClosed) : null), `paddock ${a.id}/${b.id}`).toBe(false);
    }
  }
  const gws = getAll('eventGroupWindows');
  for (const a of gws) {
    for (const b of gws) {
      if (a.id >= b.id || a.groupId !== b.groupId) continue;
      expect(over(inst(a.dateJoined, a.timeJoined), a.dateLeft ? inst(a.dateLeft, a.timeLeft) : null,
        inst(b.dateJoined, b.timeJoined), b.dateLeft ? inst(b.dateLeft, b.timeLeft) : null), `group ${a.id}/${b.id}`).toBe(false);
    }
  }
}

const args = (extra = {}) => ({ sourceEventId: S, destEventId: D, newDate: T.date, newTime: T.time, ...extra });
const yes = () => true;

beforeEach(() => { vi.stubGlobal('confirm', () => { throw new Error('window.confirm must not be used'); }); });
afterEach(() => { vi.restoreAllMocks(); closeEventDetailSheet(); document.body.innerHTML = ''; });

// ---------------------------------------------------------------------------
// 1-4. Entry points and the one write
// ---------------------------------------------------------------------------

describe('#582 tests 1-4: one confirm, one write, both ends', () => {
  it('1. tied dest start edit: the confirm lists every row; accept writes them all to T; cancel writes nothing', async () => {
    seedSimple();
    expect(isMoveTied(S, D)).toBe(true);
    const before = snap();
    const confirm = vi.fn(() => false);
    expect(await editMoveTime(args({ newDate: '2026-12-01', newTime: '09:00' }), { confirm })).toEqual({ cancelled: true });
    expect(snap()).toBe(before);
    const summary = confirm.mock.calls[0][0].summary;
    expect(summary).toMatchObject({ closesSource: true, paddockCount: 1, groupLeaveCount: 1, destStart: true, destWindowCount: 2, tied: true });
    const lines = planLines(summary);
    expect(lines.some((l) => l.includes('close date and time'))).toBe(true);
    expect(lines.some((l) => l.includes('1 paddock window on the prior event (North)'))).toBe(true);
    expect(lines.some((l) => l.includes('1 group leave time (Cow-Calf)'))).toBe(true);
    expect(lines.some((l) => l.includes('start date and time, and 2 opening windows'))).toBe(true);

    expect(await editMoveTime(args({ newDate: '2026-12-01', newTime: '09:00' }), { confirm: yes })).toEqual({ updated: true });
    const s = getById('events', S);
    expect([s.dateOut, s.timeOut]).toEqual(['2026-12-01', '09:00']);
    expect([pw(41).dateClosed, pw(41).timeClosed]).toEqual(['2026-12-01', '09:00']);
    expect([gw(51).dateLeft, gw(51).timeLeft]).toEqual(['2026-12-01', '09:00']);
    expect([pw(42).dateOpened, pw(42).timeOpened]).toEqual(['2026-12-01', '09:00']);
    expect([gw(52).dateJoined, gw(52).timeJoined]).toEqual(['2026-12-01', '09:00']);
    expect(getEventStart(D)).toMatchObject({ date: '2026-12-01', time: '09:00' });
    expectNoOverlap();
  });

  it('2. dest start already later on purpose: start inputs stay dest-only; Edit move time offers Set both / This event only', async () => {
    seedSimple({ destStart: ['2026-12-01', '14:00'] });
    expect(isMoveTied(S, D)).toBe(false);
    expect(describeMove(S, D)).toMatchObject({ tied: false, destType: 'new' });
    // Header: a start edit on an untied dest is the old dest-only write (no overlay).
    vi.stubGlobal('confirm', () => true);
    openEventDetailSheet({ id: D }, OP, FARM);
    const time = document.querySelector('[data-testid="detail-time-in"]');
    time.value = '15:00';
    time.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve(); await Promise.resolve();
    expect(document.querySelector('[data-testid="edit-move-time-overlay"]')).toBeNull();
    expect(pw(42).timeOpened).toBe('15:00');
    expect(getById('events', S).timeOut).toBe('10:30');
    closeEventDetailSheet();
    // Edit move time on the dest offers the three choices.
    openEditMoveTimeDialog({ sourceEventId: S, destEventId: D, origin: 'dest' });
    const q = (tid) => document.querySelector(`[data-testid="${tid}"]`);
    expect(q('edit-move-time-differ').textContent).toContain('Set both to');
    expect(q('edit-move-time-confirm').textContent).toBe('Set both');
    expect(q('edit-move-time-this-only').textContent).toBe('This event only');
    expect(q('edit-move-time-cancel').textContent).toBe('Cancel');
    q('edit-move-time-cancel').click();
    expect(document.querySelector('[data-testid="edit-move-time-overlay"]')).toBeNull();
  });

  it('3. recovery: a dest start edited alone; Set both puts both ends on T with no overlap', async () => {
    seedSimple({ close: ['2026-12-01', '10:30'], destStart: ['2026-12-03', '10:30'] });
    expect(await editMoveTime(args(), { confirm: yes })).toEqual({ updated: true });
    expect(getEventStart(D)).toMatchObject({ date: T.date, time: T.time });
    const s = getById('events', S);
    expect([s.dateOut, s.timeOut]).toEqual([T.date, T.time]);
    expectNoOverlap();
  });

  it('4. source-side Edit move time is equivalent to the dest-side write (same rows)', async () => {
    seedSimple();
    await editMoveTime(args({ newTime: '09:15' }), { confirm: yes });
    const strip = (text) => text.replace(/"(updatedAt|createdAt)":"[^"]*",?/g, '');
    const fromDest = strip(snap());
    seedSimple();
    const picked = resolveDestForSource(S);
    expect(picked.destEventId).toBe(D);
    await editMoveTime({ sourceEventId: S, destEventId: picked.destEventId, newDate: T.date, newTime: '09:15' }, { confirm: yes });
    expect(strip(snap())).toBe(fromDest);
  });
});

// ---------------------------------------------------------------------------
// 5-6. Guards
// ---------------------------------------------------------------------------

describe('#582 tests 5-6: guards block with zero writes', () => {
  it('5. T before the source start blocks', async () => {
    seedSimple();
    const before = snap();
    const result = await editMoveTime(args({ newDate: '2026-11-20', newTime: '09:00' }), { confirm: yes });
    expect(result.blocked.code).toBe('beforeSourceStart');
    expect(result.blocked.message).toContain("can't be earlier than the prior event's start");
    expect(snap()).toBe(before);
  });

  it('6. T after the dest next activity, or after a later move from the dest, blocks', async () => {
    seedSimple({ close: ['2026-12-01', '10:30'] });
    addPw(id(44), D, LC, { dateOpened: '2026-12-01', timeOpened: '12:00' });
    let before = snap();
    let result = await editMoveTime(args({ newTime: '13:00' }), { confirm: yes });
    expect(result.blocked.code).toBe('afterDestActivity');
    expect(result.blocked.message).toContain('West on the new event is already recorded');
    expect(snap()).toBe(before);
    // A delivery already on the dest before the new start blocks too.
    seedSimple({ close: ['2026-12-01', '10:30'] });
    addDelivery(id(93), D, '2026-12-01', '11:00', 1);
    result = await editMoveTime(args({ newTime: '12:00' }), { confirm: yes });
    expect(result.blocked.code).toBe('afterDestActivity');
    // A later move from the dest (or the dest's own close).
    seedSimple({ close: ['2026-12-01', '10:30'] });
    addEvent(E3, { sourceEventId: D });
    addPw(id(45), E3, LC, { dateOpened: '2026-12-04', timeOpened: '08:00' });
    addGw(id(56), E3, GA, { dateJoined: '2026-12-04', timeJoined: '08:00' });
    before = snap();
    result = await editMoveTime(args({ newDate: '2026-12-04', newTime: '09:00' }), { confirm: yes });
    expect(result.blocked.code).toBe('laterMove');
    expect(result.blocked.message).toContain('The next move from this event is at');
    expect(snap()).toBe(before);
    update('events', D, { dateOut: '2026-12-03', timeOut: '10:00' }, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    result = await editMoveTime(args({ newDate: '2026-12-03', newTime: '11:00' }), { confirm: yes });
    expect(result.blocked.code).toBe('laterMove');
  });

  it('a later move that overlaps a paddock another event took in the gap blocks', async () => {
    seedSimple({ close: ['2026-12-01', '10:30'], destLoc: LA });
    addEvent(D2);
    addPw(id(46), D2, LB, { dateOpened: '2026-11-23', dateClosed: '2026-11-30', timeClosed: '09:00' });
    // Paddock LA was taken by another event between the new T and the old close.
    addPw(id(47), D2, LA, { dateOpened: '2026-11-30', timeOpened: '12:00', dateClosed: '2026-12-01', timeClosed: '10:00' });
    addGw(id(57), D2, GA, { dateJoined: '2026-11-30', timeJoined: '12:00', dateLeft: '2026-12-01', timeLeft: '10:00' });
    const before = snap();
    const result = await editMoveTime(args({ newDate: '2026-11-30', newTime: '15:00' }), { confirm: yes });
    expect(result.blocked.code).toMatch(/overlap|sourceActivity/);
    expect(snap()).toBe(before);
  });

  it('a third-event group overlap blocks', async () => {
    seedSimple({ close: ['2026-12-01', '10:30'] });
    // The group spends a spell on a third event just after the move.
    addEvent(D2);
    addPw(id(46), D2, LC, { dateOpened: '2026-12-02', timeOpened: '08:00', dateClosed: '2026-12-02', timeClosed: '12:00' });
    addGw(id(58), D2, GCC, { dateJoined: '2026-12-02', timeJoined: '08:00', dateLeft: '2026-12-02', timeLeft: '12:00' });
    const before = snap();
    expect((await editMoveTime(args({ newDate: '2026-12-02', newTime: '09:00' }), { confirm: yes })).blocked.code).toBe('overlap');
    expect(snap()).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// 7-9. Splits, J3, feed rows
// ---------------------------------------------------------------------------

describe('#582 tests 7-9: recording-date splits and feed rows', () => {
  it('7. a recording-date split after T is merged; a real mid-event split blocks', async () => {
    seedJ3();
    const plan = planEditMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'keep' } })).plan;
    expect(plan.summary.splitMerges).toEqual([{ name: 'Cow-Calf' }]);
    expect(await editMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'keep' } }), { confirm: yes })).toEqual({ updated: true });
    expect(gw(53)).toBeUndefined();
    expect([gw(51).dateLeft, gw(51).timeLeft]).toEqual([T.date, T.time]);
    // A real composition change (an explicit time, unique activity) is not auto-merged.
    seedJ3();
    update('eventGroupWindows', id(53), { timeJoined: '09:00' }, GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    update('eventGroupWindows', id(51), { timeLeft: '09:00' }, GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    const before = snap();
    const result = await editMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'keep' } }), { confirm: yes });
    expect(result.blocked.code).toBe('split');
    expect(result.blocked.message).toContain("can't be merged automatically");
    expect(snap()).toBe(before);
  });

  it('8. J3-style scenario: no overlap after T, split merged, close reading at T remaining 0, dest delivery untouched', async () => {
    seedJ3();
    const deliveryBefore = JSON.stringify(getById('eventFeedEntries', id(92)));
    expect(await editMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'keep' } }), { confirm: yes })).toEqual({ updated: true });
    const s = getById('events', S);
    expect([s.dateOut, s.timeOut]).toEqual([T.date, T.time]);
    for (const n of [41, 43]) expect([pw(n).dateClosed, pw(n).timeClosed]).toEqual([T.date, T.time]);
    expect([gw(54).dateLeft, gw(54).timeLeft]).toEqual([T.date, T.time]);
    expect(gw(53)).toBeUndefined();
    expect([gw(51).dateLeft, gw(51).timeLeft]).toEqual([T.date, T.time]);
    for (const n of [42]) expect([pw(n).dateOpened, pw(n).timeOpened]).toEqual([T.date, T.time]);
    for (const n of [52, 55]) expect([gw(n).dateJoined, gw(n).timeJoined]).toEqual([T.date, T.time]);
    const close = getById('eventFeedChecks', id(72));
    expect([close.date, close.time]).toEqual([T.date, T.time]);
    expect(getAll('eventFeedCheckItems').find((i) => i.feedCheckId === id(72)).remainingQuantity).toBe(0);
    expect(JSON.stringify(getById('eventFeedEntries', id(92)))).toBe(deliveryBefore);
    expect(getEventStart(D)).toMatchObject({ date: T.date, time: T.time });
    expectNoOverlap();
    // No group is on two events after T, and no paddock is on two events.
    expect(getAll('eventGroupWindows').filter((w) => w.groupId === GCC).map((w) => w.eventId).sort()).toEqual([D, S].sort());
    // Keep leaves the mid-event check after the new close, so leftover is 0.1
    // (the close reading remaining is 0). There is no transfer on this fixture.
    expect([...liveFeedPools(S).values()].map((pool) => pool.q)).toEqual([0.1]);
  });

  it('9. a mid-event check after T is listed; Save waits for a choice; leftover warning; close reading still redates', async () => {
    seedJ3();
    const first = planEditMoveTime(args()).plan;
    expect(first.pending).toHaveLength(1);
    expect(first.choices[0]).toMatchObject({ key: `check:${id(71)}`, kind: 'check', redatable: true });
    expect(first.choices[0].warning).toContain('leftover hay to 0.1');
    const before = snap();
    const blocked = await editMoveTime(args(), { confirm: yes });
    expect(blocked.blocked.code).toBe('feedChoice');
    expect(blocked.blocked.message).toContain('is after the new move time');
    expect(snap()).toBe(before);
    // Keep: the check stays after the new close; the close reading still moves to T.
    expect(await editMoveTime(args(), { confirm: () => ({ feedChoices: { [`check:${id(71)}`]: 'keep' } }) })).toEqual({ updated: true });
    expect(getById('eventFeedChecks', id(71))).toMatchObject({ date: '2026-12-01', time: '13:59' });
    expect(getById('eventFeedChecks', id(72))).toMatchObject({ date: T.date, time: T.time });
    // Redate: the check moves to T.
    seedJ3();
    expect(await editMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'redate' } }), { confirm: yes })).toEqual({ updated: true });
    expect(getById('eventFeedChecks', id(71))).toMatchObject({ date: T.date, time: T.time });
  });

  it('a delivery after T on the source needs the same choice', async () => {
    seedJ3();
    addDelivery(id(94), S, '2026-12-02', '09:00', 1);
    const plan = planEditMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'keep' } })).plan;
    expect(plan.pending.map((c) => c.key)).toEqual([`entry:${id(94)}`]);
    expect((await editMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'keep', [`entry:${id(94)}`]: 'redate' } }), { confirm: yes })).updated).toBe(true);
    expect(getById('eventFeedEntries', id(94))).toMatchObject({ date: T.date, time: T.time });
  });
});

// ---------------------------------------------------------------------------
// 10-12. Several dests, existing-event dest, own paddock
// ---------------------------------------------------------------------------

describe('#582 tests 10-12: scoping', () => {
  it('10. several dests: editing one move does not rewrite another', async () => {
    base();
    // Scoped move of the bulls to D at 28 Nov, then the final close to D2 at 3 Dec.
    addEvent(S, { dateOut: '2026-12-03', timeOut: '10:30' });
    addPw(id(41), S, LA, { dateClosed: '2026-12-03', timeClosed: '10:30' });
    addGw(id(51), S, GA, { dateLeft: '2026-11-28', timeLeft: '10:00' });
    addGw(id(52), S, GCC, { dateLeft: '2026-12-03', timeLeft: '10:30' });
    addEvent(D, { sourceEventId: S });
    addPw(id(42), D, LB, { dateOpened: '2026-11-28', timeOpened: '10:00' });
    addGw(id(53), D, GA, { dateJoined: '2026-11-28', timeJoined: '10:00' });
    addEvent(D2, { sourceEventId: S });
    addPw(id(43), D2, LC, { dateOpened: '2026-12-03', timeOpened: '10:30' });
    addGw(id(54), D2, GCC, { dateJoined: '2026-12-03', timeJoined: '10:30' });
    expect(resolveDestForSource(S).destEventId).toBe(D2);
    const d1Before = JSON.stringify([getById('events', D), pw(42), gw(53), gw(51)]);
    expect(await editMoveTime({ sourceEventId: S, destEventId: D2, newDate: '2026-12-02', newTime: '09:00' }, { confirm: yes })).toEqual({ updated: true });
    expect(JSON.stringify([getById('events', D), pw(42), gw(53), gw(51)])).toBe(d1Before);
    expect(getById('events', S)).toMatchObject({ dateOut: '2026-12-02', timeOut: '09:00' });
    expect(gw(52)).toMatchObject({ dateLeft: '2026-12-02', timeLeft: '09:00' });
    expect(pw(43)).toMatchObject({ dateOpened: '2026-12-02', timeOpened: '09:00' });
    // Two dests that could both apply: the source picks one in a picker.
    update('events', S, { dateOut: '2026-12-05', timeOut: '10:30' }, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    expect(resolveDestForSource(S)).toMatchObject({ destEventId: null });
    expect(getMoveLinks(S).destEventIds.sort()).toEqual([D, D2].sort());
    // The earlier move cannot be pushed past the source's later leaves.
    const before = snap();
    const result = await editMoveTime({ sourceEventId: S, destEventId: D, newDate: '2026-11-20', newTime: '09:00' }, { confirm: yes });
    expect(result.blocked).toBeTruthy();
    expect(snap()).toBe(before);
  });

  it('11. existing-event dest: dest start unchanged; joining windows move; source date_out only if last group leaving', async () => {
    // Full move into an existing event.
    base();
    addEvent(S, { dateOut: '2026-12-03', timeOut: '10:30' });
    addPw(id(41), S, LA, { dateClosed: '2026-12-03', timeClosed: '10:30' });
    addGw(id(51), S, GCC, { dateLeft: '2026-12-03', timeLeft: '10:30' });
    addEvent(D);
    addPw(id(42), D, LB, { dateOpened: '2026-11-20', timeOpened: '08:00' });
    addGw(id(52), D, GH, { dateJoined: '2026-11-20', timeJoined: '08:00' });
    addGw(id(53), D, GCC, { dateJoined: '2026-12-03', timeJoined: '10:30' });
    expect(describeMove(S, D)).toMatchObject({ destType: 'existing', tied: true });
    const startBefore = getEventStart(D);
    expect(await editMoveTime({ sourceEventId: S, destEventId: D, newDate: '2026-12-02', newTime: '09:00' }, { confirm: yes })).toEqual({ updated: true });
    expect(getEventStart(D)).toEqual(startBefore);
    expect(pw(42)).toMatchObject({ dateOpened: '2026-11-20', timeOpened: '08:00' });
    expect(gw(52)).toMatchObject({ dateJoined: '2026-11-20' });
    expect(gw(53)).toMatchObject({ dateJoined: '2026-12-02', timeJoined: '09:00' });
    expect(gw(51)).toMatchObject({ dateLeft: '2026-12-02', timeLeft: '09:00' });
    expect(getById('events', S)).toMatchObject({ dateOut: '2026-12-02', timeOut: '09:00' });
    expect(pw(41)).toMatchObject({ dateClosed: '2026-12-02', timeClosed: '09:00' });
    // Scoped move: another group stays, the source is still open.
    base();
    addEvent(S);
    addPw(id(41), S, LA);
    addGw(id(51), S, GCC, { dateLeft: '2026-12-03', timeLeft: '10:30' });
    addGw(id(54), S, GA);
    addEvent(D);
    addPw(id(42), D, LB, { dateOpened: '2026-11-20', timeOpened: '08:00' });
    addGw(id(53), D, GCC, { dateJoined: '2026-12-03', timeJoined: '10:30' });
    expect(await editMoveTime({ sourceEventId: S, destEventId: D, newDate: '2026-12-02', newTime: '09:00' }, { confirm: yes })).toEqual({ updated: true });
    expect(getById('events', S)).toMatchObject({ dateOut: null, timeOut: null });
    expect(pw(41).dateClosed).toBeNull();
    expect(gw(54).dateLeft).toBeNull();
    expect(gw(51)).toMatchObject({ dateLeft: '2026-12-02', timeLeft: '09:00' });
    expect(gw(53)).toMatchObject({ dateJoined: '2026-12-02', timeJoined: '09:00' });
  });

  it('12. not-own paddock and self-owned both work; self-owned stays tied and requires a time', async () => {
    seedSimple({ destLoc: LB });
    expect(describeMove(S, D).selfOwned).toBe(false);
    expect(await editMoveTime(args({ newDate: '2026-12-01', newTime: null }), { confirm: yes })).toEqual({ updated: true });
    expect(pw(41)).toMatchObject({ dateClosed: '2026-12-01', timeClosed: null });
    expect(pw(42)).toMatchObject({ dateOpened: '2026-12-01', timeOpened: null });
    // Self-owned: the dest opens the paddock the source held.
    seedSimple({ destLoc: LA });
    expect(describeMove(S, D).selfOwned).toBe(true);
    const before = snap();
    const result = await editMoveTime(args({ newTime: null }), { confirm: yes });
    expect(result.blocked.code).toBe('timeRequired');
    expect(result.blocked.message).toBe('A time is required to edit this move.');
    expect(snap()).toBe(before);
    expect(await editMoveTime(args({ newTime: '09:00' }), { confirm: yes })).toEqual({ updated: true });
    expectNoOverlap();
    // The dialog does not offer "This event only" for a self-owned move.
    seedSimple({ close: ['2026-12-01', '10:30'], destStart: ['2026-12-01', '14:00'], destLoc: LA });
    update('eventPaddockWindows', id(41), { dateClosed: '2026-12-01', timeClosed: '14:00' }, PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
    openEditMoveTimeDialog({ sourceEventId: S, destEventId: D, origin: 'dest' });
    expect(document.querySelector('[data-testid="edit-move-time-this-only"]')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 13-16. Stale, atomic, injectable, reopen, feed guard
// ---------------------------------------------------------------------------

describe('#582 tests 13-16', () => {
  it('13. a stale updated_at aborts with no writes; a thrown write leaves no partial rows', async () => {
    seedSimple();
    let result = await editMoveTime(args({ newTime: '09:00' }), {
      confirm: () => {
        // updatedAt has millisecond resolution; make sure the clock moved on.
        const t0 = Date.now();
        while (Date.now() === t0) { /* spin to the next millisecond */ }
        update('eventPaddockWindows', id(41), { areaPct: 90 }, PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
        return true;
      },
    });
    expect(result.blocked.code).toBe('stale');
    expect(result.blocked.message).toContain('changed on another device');
    expect(getById('events', S).timeOut).toBe('10:30');
    expect(pw(41).timeClosed).toBe('10:30');
    // A new window appearing on the dest is stale too.
    result = await editMoveTime(args({ newTime: '09:00' }), {
      confirm: () => { addPw(id(48), D, LC, { dateOpened: '2026-12-02' }); return true; },
    });
    expect(result.blocked.code).toBe('stale');
    // Offline / durable: a failure while the batch commits restores every row.
    seedSimple();
    const before = snap();
    vi.spyOn(window.Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage full'); });
    await expect(editMoveTime(args({ newTime: '09:00' }), { confirm: yes })).rejects.toThrow();
    vi.restoreAllMocks();
    expect(snap()).toBe(before);
  });

  it('14. injectable confirm: the same function runs without window.confirm', async () => {
    seedSimple();
    const confirm = vi.fn(async () => true);
    expect(await editMoveTime(args({ newTime: '09:00' }), { confirm })).toEqual({ updated: true });
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0][0]).toMatchObject({ sourceId: S, destId: D, destType: 'new' });
    // durable:false is only for a caller already inside an outer runDurableWrite
    // (the assistant / review path), never from the UI. This call is not wrapped
    // in runDurableWrite because that helper requires a synchronous callback,
    // and editMoveTime is async (the confirm may return a Promise). Nesting
    // would also throw (nested-durable-write / durable-write-must-be-synchronous).
    seedSimple();
    expect(await editMoveTime(args({ newTime: '09:00' }), { confirm: yes, durable: false })).toEqual({ updated: true });
    expect(getById('events', S).timeOut).toBe('09:00');
    // Nothing to change.
    expect(await editMoveTime(args({ newTime: '09:00' }), { confirm: yes })).toEqual({ unchanged: true });
  });

  it('15. Reopen is unchanged and still classifies the windows that left at the (new) close', async () => {
    seedJ3();
    await editMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'keep' } }), { confirm: yes });
    // Reopen takes the paddocks and groups that closed with the event; the dest still holds them.
    const event = getById('events', S);
    const { reopen, keepClosed } = classifyGwsForReopen(event);
    expect(reopen.length + keepClosed.length).toBeGreaterThan(0);
    expect(classifyPwsForReopen(event).toKeepClosed.length).toBeGreaterThan(0);
  });

  it('16. the feed-check guard is instant based: a same-day check after time-out is refused; a kept one stays editable', async () => {
    seedSimple();
    addDelivery(id(91), S, '2026-11-24', '08:00', 10);
    expect(() => writePoolCheck({
      operationId: OP, eventId: S, date: '2026-12-01', time: '10:45', readings: [{ feedTypeId: FT, locationId: LA, remainingQuantity: 2, unit: 'bale' }],
    })).toThrow(/within the event dates/);
    // At and before the close is fine.
    const checkId = writePoolCheck({
      operationId: OP, eventId: S, date: '2026-12-01', time: '10:00', readings: [{ feedTypeId: FT, locationId: LA, remainingQuantity: 2, unit: 'bale' }],
    });
    expect(checkId).toBeTruthy();
    // A check Tim kept after the close (existing, same date and time) can still be re-saved.
    update('eventFeedChecks', checkId, { time: '10:45' }, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    expect(() => writePoolCheck({
      operationId: OP, eventId: S, date: '2026-12-01', time: '10:45', checkId, readings: [{ feedTypeId: FT, locationId: LA, remainingQuantity: 1, unit: 'bale' }],
    })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Feed transfer rows written by the Move wizard
// ---------------------------------------------------------------------------

describe('#582 move-owned feed transfer rows', () => {
  function seedTransfer(closeAt = ['2026-12-03', '10:30']) {
    seedSimple({ close: closeAt, destLoc: LA });
    addDelivery(id(91), S, '2026-11-24', '08:00', 10);
    writePoolCheck({ operationId: OP, eventId: S, date: closeAt[0], time: closeAt[1], isCloseReading: true, readings: [{ feedTypeId: FT, locationId: LA, remainingQuantity: 4, unit: 'bale' }] });
    writePoolTransfer({
      operationId: OP, eventId: S, feedTypeId: FT, locationId: LA, date: closeAt[0], time: closeAt[1], quantity: 4, unit: 'bale',
      destinationEventId: D, destinationLocationId: LA, allowClosed: true,
    });
  }
  const pools = () => [...liveFeedPools(S).values(), ...liveFeedPools(D).values()].map((p) => [p.eventId === S ? 'S' : 'D', p.q]);

  it('moves the removal and the carry with the move, and the pools replay the same', async () => {
    seedTransfer();
    const poolsBefore = pools();
    expect(poolsBefore).toEqual([['S', 0], ['D', 4]]);
    const plan = planEditMoveTime(args({ newDate: '2026-12-02', newTime: '09:00' })).plan;
    expect(plan.pending).toHaveLength(0);
    expect(plan.summary.transferCount).toBe(2);
    expect(await editMoveTime(args({ newDate: '2026-12-02', newTime: '09:00' }), { confirm: yes })).toEqual({ updated: true });
    const moved = afterObservation('2026-12-02', '09:00');
    const rows = getAll('eventFeedEntries').filter((e) => e.kind === 'pool_removal' || e.kind === 'pool_carry');
    expect(rows).toHaveLength(2);
    for (const r of rows) expect([r.date, r.time]).toEqual([moved.date, moved.time]);
    expect(pools()).toEqual(poolsBefore);
  });

  it('moving later keeps the removal after the close reading (the ledger still replays the same)', async () => {
    seedTransfer(['2026-12-01', '10:30']);
    const poolsBefore = pools();
    expect(await editMoveTime(args({ newDate: '2026-12-01', newTime: '11:30' }), { confirm: yes })).toEqual({ updated: true });
    expect(pools()).toEqual(poolsBefore);
  });

  it('a carry move does not offer Keep; leftover after redate is the close-reading remaining', async () => {
    // Mid-event check must be created before the close reading so that, once
    // both sit at T, replay order leaves leftover equal to the close remaining.
    seedSimple({ close: ['2026-12-03', '10:30'], destLoc: LA });
    addDelivery(id(91), S, '2026-11-24', '08:00', 10);
    addCheck(id(71), S, '2026-12-01', '13:59', 0.1);
    addDelivery(id(94), S, '2026-12-02', '09:00', 1);
    // Inserted after the mid-event check so that, once both sit at T, leftover
    // is the close remaining (replay order is stamp, then createdAt). Direct
    // inserts, like seedJ3, so a later 0.1 check can precede a close of 4.
    addCheck(id(72), S, '2026-12-03', '10:30', 4, { close: true });
    writePoolTransfer({
      operationId: OP, eventId: S, feedTypeId: FT, locationId: LA, date: '2026-12-03', time: '10:30', quantity: 4, unit: 'bale',
      destinationEventId: D, destinationLocationId: LA, allowClosed: true,
    });
    const plan = planEditMoveTime(args()).plan;
    expect(plan.summary.transferCount).toBe(2);
    expect(plan.choices).toEqual([
      expect.objectContaining({ key: `check:${id(71)}`, keepable: false, redatable: true }),
      expect.objectContaining({ key: `entry:${id(94)}`, keepable: false, redatable: true }),
    ]);
    expect(plan.choices.every((c) => !c.warning)).toBe(true);
    const blocked = await editMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'keep', [`entry:${id(94)}`]: 'keep' } }), { confirm: yes });
    expect(blocked.blocked.code).toBe('feedChoice');
    expect(getById('eventFeedChecks', id(71))).toMatchObject({ date: '2026-12-01', time: '13:59' });

    openEditMoveTimeDialog({ sourceEventId: S, destEventId: D, newDate: T.date, newTime: T.time, origin: 'source' });
    expect(document.querySelector(`[data-testid="edit-move-time-keep-check:${id(71)}"]`)).toBeNull();
    expect(document.querySelector(`[data-testid="edit-move-time-keep-entry:${id(94)}"]`)).toBeNull();
    expect(document.querySelector(`[data-testid="edit-move-time-feed-check:${id(71)}"]`).textContent).toContain("keep isn't offered");
    document.body.innerHTML = '';

    expect(await editMoveTime(args({ feedChoices: { [`check:${id(71)}`]: 'redate', [`entry:${id(94)}`]: 'redate' } }), { confirm: yes })).toEqual({ updated: true });
    expect(getById('eventFeedChecks', id(71))).toMatchObject({ date: T.date, time: T.time });
    expect(getById('eventFeedEntries', id(94))).toMatchObject({ date: T.date, time: T.time });
    // At T (before the shifted removal at T+1ms) the close reading (4) is the last
    // check, not the 0.1 check, and the redated 1-bale delivery at T is added after
    // it (check before delivery at an identical stamp), so leftover is 4 + 1 = 5.
    expect([...liveFeedPools(S, T.date, T.time).values()].map((pool) => pool.q)).toEqual([5]);
  });
});

// ---------------------------------------------------------------------------
// Dialog and header entry points
// ---------------------------------------------------------------------------

describe('#582 dialog and header entry points', () => {
  const q = (tid) => document.querySelector(`[data-testid="${tid}"]`);
  const qa = (tid) => [...document.querySelectorAll(`[data-testid="${tid}"]`)];
  const flush = async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); };

  it('the dialog lists every row, blocks Save until a feed choice is made, and cancel writes nothing', async () => {
    seedJ3();
    const before = snap();
    openEditMoveTimeDialog({ sourceEventId: S, destEventId: D, newDate: T.date, newTime: T.time, origin: 'dest' });
    expect(q('edit-move-time-summary').textContent).toContain('Change this move from');
    const items = qa('edit-move-time-list-item').map((n) => n.textContent);
    expect(items.some((l) => l.includes('2 paddock windows on the prior event (North, South)'))).toBe(true);
    expect(items.some((l) => l.includes('3 group leave times'))).toBe(true);
    expect(items.some((l) => l.includes('Closing hay reading'))).toBe(true);
    expect(items.some((l) => l.includes('merge the extra group window'))).toBe(true);
    expect(q(`edit-move-time-feed-check:${id(71)}`).textContent).toContain('is after the new move time');
    expect(q('edit-move-time-feed-warning').textContent).toContain('leftover hay to 0.1');
    expect(q('edit-move-time-confirm').hasAttribute('disabled')).toBe(true);
    q(`edit-move-time-keep-check:${id(71)}`).click();
    expect(q('edit-move-time-confirm').hasAttribute('disabled')).toBe(false);
    q('edit-move-time-cancel').click();
    expect(q('edit-move-time-overlay')).toBeNull();
    expect(snap()).toBe(before);
  });

  it('the dialog confirm writes once and reports a block inline', async () => {
    seedJ3();
    const onDone = vi.fn();
    openEditMoveTimeDialog({ sourceEventId: S, destEventId: D, newDate: T.date, newTime: T.time, origin: 'dest', onDone });
    q(`edit-move-time-redate-check:${id(71)}`).click();
    q('edit-move-time-confirm').click();
    await flush();
    expect(onDone).toHaveBeenCalledOnce();
    expect(q('edit-move-time-overlay')).toBeNull();
    expect(getById('events', S)).toMatchObject({ dateOut: T.date, timeOut: T.time });
    // A date before the source start is a block, shown in the dialog.
    seedSimple();
    openEditMoveTimeDialog({ sourceEventId: S, destEventId: D, newDate: '2026-11-01', newTime: '09:00', origin: 'dest' });
    expect(q('edit-move-time-blocked').textContent).toContain("can't be earlier than the prior event's start");
    expect(q('edit-move-time-confirm')).toBeNull();
  });

  it('the source dialog shows a picker when more than one dest could apply', () => {
    base();
    addEvent(S, { dateOut: '2026-12-05', timeOut: '10:30' });
    addPw(id(41), S, LA, { dateClosed: '2026-12-05', timeClosed: '10:30' });
    addGw(id(51), S, GA, { dateLeft: '2026-11-28', timeLeft: '10:00' });
    addGw(id(52), S, GCC, { dateLeft: '2026-12-03', timeLeft: '10:30' });
    addEvent(D, { sourceEventId: S });
    addPw(id(42), D, LB, { dateOpened: '2026-11-28', timeOpened: '10:00' });
    addGw(id(53), D, GA, { dateJoined: '2026-11-28', timeJoined: '10:00' });
    addEvent(D2, { sourceEventId: S });
    addPw(id(43), D2, LC, { dateOpened: '2026-12-03', timeOpened: '10:30' });
    addGw(id(54), D2, GCC, { dateJoined: '2026-12-03', timeJoined: '10:30' });
    openEditMoveTimeDialog({ sourceEventId: S, origin: 'source' });
    const picker = q('edit-move-time-picker');
    expect(picker).toBeTruthy();
    expect(picker.options.length).toBe(3);
    picker.value = D2;
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    expect(q('edit-move-time-date').value).toBe('2026-12-03');
    expect(q('edit-move-time-time').value).toBe('10:30');
  });

  it('header: a tied start edit opens the confirm and writes nothing until accepted', async () => {
    seedSimple({ destLoc: LB });
    openEventDetailSheet({ id: D }, OP, FARM);
    const dateIn = document.querySelector('[data-testid="detail-time-in"]').previousSibling;
    dateIn.value = '2026-11-30';
    dateIn.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(q('edit-move-time-overlay')).toBeTruthy();
    expect(q('edit-move-time-date').value).toBe('2026-11-30');
    expect(pw(42).dateOpened).toBe('2026-12-01');
    expect(getById('events', S).dateOut).toBe('2026-12-01');
    q('edit-move-time-confirm').click();
    await flush();
    expect(pw(42).dateOpened).toBe('2026-11-30');
    expect(getById('events', S).dateOut).toBe('2026-11-30');
    expect(gw(51).dateLeft).toBe('2026-11-30');
  });

  it('header: Edit move time sits on both events; Out shows date and time; a close with no dest stays read-only', async () => {
    seedSimple();
    openEventDetailSheet({ id: D }, OP, FARM);
    expect(q('detail-edit-move-time-dest').textContent).toBe('Edit move time');
    expect(q('detail-edit-move-time-source')).toBeNull();
    q('detail-edit-move-time-dest').click();
    expect(q('edit-move-time-overlay')).toBeTruthy();
    q('edit-move-time-cancel').click();
    closeEventDetailSheet();
    openEventDetailSheet({ id: S }, OP, FARM);
    expect(q('detail-edit-move-time-source').textContent).toBe('Edit move time');
    expect(q('detail-date-out').value).toBe('2026-12-01');
    expect(q('detail-time-out').value).toBe('10:30');
    const out = q('detail-time-out');
    out.value = '09:00';
    out.dispatchEvent(new Event('change', { bubbles: true }));
    expect(q('edit-move-time-overlay')).toBeTruthy();
    expect(q('edit-move-time-time').value).toBe('09:00');
    q('edit-move-time-cancel').click();
    expect(getById('events', S).timeOut).toBe('10:30');
    closeEventDetailSheet();
    // A close with no dest: read-only text with the time, no entry point.
    base();
    addEvent(S, { dateOut: '2026-12-01', timeOut: '10:30' });
    addPw(id(41), S, LA, { dateClosed: '2026-12-01', timeClosed: '10:30' });
    addGw(id(51), S, GCC, { dateLeft: '2026-12-01', timeLeft: '10:30' });
    openEventDetailSheet({ id: S }, OP, FARM);
    expect(q('detail-edit-move-time-source')).toBeNull();
    expect(q('detail-date-out')).toBeNull();
    expect(q('detail-hero-line').nextSibling.textContent).toMatch(/Out .*10:30/);
  });
});
