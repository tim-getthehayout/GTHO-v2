/**
 * @file Shared event-window bound helpers (#437 PR C1 follow-up).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import {
  windowOutlivesEvent,
  windowStartsBeforeEvent,
  eventStartFloorDate,
  findSamePaddockOverlaps,
  GROUP_CANT_JOIN_AFTER_CLOSE,
  GROUP_CANT_STAY_AFTER_CLOSE,
  PADDOCK_CANT_OPEN_AFTER_CLOSE,
  PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE,
  GROUP_CANT_JOIN_BEFORE_START,
  PADDOCK_CANT_OPEN_BEFORE_START,
  PADDOCK_ALREADY_HAS_WINDOW_IN_RANGE,
} from '../../../src/calcs/window-bounds.js';

beforeAll(() => setLocale('en', enLocale));

describe('windowOutlivesEvent', () => {
  it('reuses the existing form strings as i18n keys', () => {
    for (const err of [
      GROUP_CANT_JOIN_AFTER_CLOSE,
      GROUP_CANT_STAY_AFTER_CLOSE,
      PADDOCK_CANT_OPEN_AFTER_CLOSE,
      PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE,
      GROUP_CANT_JOIN_BEFORE_START,
      PADDOCK_CANT_OPEN_BEFORE_START,
      PADDOCK_ALREADY_HAS_WINDOW_IN_RANGE,
    ]) {
      expect(t(err.key)).toBe(err.message);
    }
  });

  it('is ok when the event is still open, even if the window extends far ahead', () => {
    expect(windowOutlivesEvent(
      { dateOut: null },
      { dateJoined: '2026-12-01', dateLeft: '2026-12-20' },
      { kind: 'group' },
    )).toEqual({ ok: true });
    expect(windowOutlivesEvent(
      { date_out: '' },
      { date_opened: '2027-01-01', date_closed: null },
      { kind: 'paddock' },
    )).toEqual({ ok: true });
  });

  it('rejects a window that opens or joins after a closed event', () => {
    const group = windowOutlivesEvent(
      { dateOut: '2026-06-01' },
      { dateJoined: '2026-06-02', dateLeft: null },
      { kind: 'group' },
    );
    expect(group).toMatchObject({ ok: false, ...GROUP_CANT_JOIN_AFTER_CLOSE });
    const paddock = windowOutlivesEvent(
      { date_out: '2026-06-01' },
      { date_opened: '2026-06-10', date_closed: '2026-06-12' },
      { kind: 'paddock' },
    );
    expect(paddock).toMatchObject({ ok: false, ...PADDOCK_CANT_OPEN_AFTER_CLOSE });
  });

  it('rejects a window that stays past a closed event', () => {
    const group = windowOutlivesEvent(
      { dateOut: '2026-06-01' },
      { dateJoined: '2026-05-20', dateLeft: '2026-06-05' },
      { kind: 'group' },
    );
    expect(group).toMatchObject({ ok: false, ...GROUP_CANT_STAY_AFTER_CLOSE });
    const paddock = windowOutlivesEvent(
      { dateOut: '2026-06-01' },
      { dateOpened: '2026-05-20', dateClosed: '2026-06-02' },
      { kind: 'paddock' },
    );
    expect(paddock).toMatchObject({ ok: false, ...PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE });
  });

  it('is ok when a closed window stays on or before the event close', () => {
    const event = { dateOut: '2026-06-01' };
    expect(windowOutlivesEvent(event, { dateJoined: '2026-05-01', dateLeft: '2026-06-01' }, { kind: 'group' })).toEqual({ ok: true });
    expect(windowOutlivesEvent(event, { dateOpened: '2026-05-20', dateClosed: '2026-06-01' }, { kind: 'paddock' })).toEqual({ ok: true });
  });

  it('rejects an open-ended stay when the event has a close date', () => {
    const event = { dateOut: '2026-06-01' };
    expect(windowOutlivesEvent(event, { dateJoined: '2026-05-01', dateLeft: null }, { kind: 'group' }))
      .toMatchObject({ ok: false, ...GROUP_CANT_STAY_AFTER_CLOSE });
    expect(windowOutlivesEvent(event, { dateOpened: '2026-06-01', dateClosed: null }, { kind: 'paddock' }))
      .toMatchObject({ ok: false, ...PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE });
    expect(windowOutlivesEvent(event, { dateOpened: '2026-05-20', date_closed: '' }, { kind: 'paddock' }))
      .toMatchObject({ ok: false, ...PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE });
  });
});

describe('windowStartsBeforeEvent and eventStartFloorDate', () => {
  it('is ok when there is no floor or the window starts on or after it', () => {
    expect(windowStartsBeforeEvent(null, { dateOpened: '2026-01-01' }, { kind: 'paddock' })).toEqual({ ok: true });
    expect(windowStartsBeforeEvent('2026-05-10', { dateOpened: '2026-05-10' }, { kind: 'paddock' })).toEqual({ ok: true });
    expect(windowStartsBeforeEvent('2026-05-10', { date_joined: '2026-05-11' }, { kind: 'group' })).toEqual({ ok: true });
  });

  it('rejects a window that starts before the event start floor', () => {
    expect(windowStartsBeforeEvent('2026-05-10', { dateOpened: '2026-05-09' }, { kind: 'paddock' }))
      .toMatchObject({ ok: false, ...PADDOCK_CANT_OPEN_BEFORE_START });
    expect(windowStartsBeforeEvent('2026-05-10', { date_joined: '2026-05-01' }, { kind: 'group' }))
      .toMatchObject({ ok: false, ...GROUP_CANT_JOIN_BEFORE_START });
  });

  it('takes the earliest sibling opening and ignores the excluded window', () => {
    const floor = eventStartFloorDate({
      groupWindows: [
        { id: 'g1', date_joined: '2026-05-12' },
        { id: 'g2', dateJoined: '2026-05-08' },
      ],
      paddockWindows: [
        { id: 'p1', date_opened: '2026-05-01' },
        { id: 'p2', dateOpened: '2026-05-20' },
      ],
      excludeWindowId: 'p1',
    });
    expect(floor).toBe('2026-05-08');
    expect(eventStartFloorDate({ paddockWindows: [{ id: 'only', dateOpened: '2026-05-01' }], excludeWindowId: 'only' })).toBeNull();
  });
});

describe('findSamePaddockOverlaps', () => {
  const eventId = 'evt-1';
  const locationId = 'loc-1';
  const sib = { id: 'pw-sib', eventId, locationId, dateOpened: '2026-05-01', dateClosed: '2026-05-20' };

  it('rejects a second overlapping stay on the same paddock in one event', () => {
    const hits = findSamePaddockOverlaps(
      { event_id: eventId, location_id: locationId, date_opened: '2026-05-10', date_closed: '2026-05-25' },
      { windows: [sib] },
    );
    expect(hits).toEqual([sib]);
  });

  it('allows a stay that only touches an endpoint, a different paddock, or another event', () => {
    expect(findSamePaddockOverlaps(
      { eventId, locationId, dateOpened: '2026-05-20', dateClosed: '2026-05-30' },
      { windows: [sib] },
    )).toEqual([]);
    expect(findSamePaddockOverlaps(
      { eventId, locationId: 'loc-2', dateOpened: '2026-05-10', dateClosed: '2026-05-15' },
      { windows: [sib] },
    )).toEqual([]);
    expect(findSamePaddockOverlaps(
      { eventId: 'evt-2', locationId, dateOpened: '2026-05-10', dateClosed: '2026-05-15' },
      { windows: [sib] },
    )).toEqual([]);
  });

  it('treats a missing close date as open-ended and ignores the row being edited', () => {
    const open = { id: 'pw-open', event_id: eventId, location_id: locationId, date_opened: '2026-05-01', date_closed: null };
    expect(findSamePaddockOverlaps(
      { id: 'pw-new', eventId, locationId, dateOpened: '2026-06-01' },
      { windows: [open] },
    )).toHaveLength(1);
    expect(findSamePaddockOverlaps(
      { id: 'pw-open', eventId, locationId, dateOpened: '2026-05-01' },
      { ignoreWindowIds: ['pw-open'], windows: [open] },
    )).toEqual([]);
  });
});
