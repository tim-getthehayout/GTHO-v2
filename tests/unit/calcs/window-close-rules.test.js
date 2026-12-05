/**
 * @file Pure close/overlap helpers used by the window forms and the connector write path.
 * No store import. Refs #437, #557.
 */
import { describe, it, expect } from 'vitest';
import enLocale from '../../../src/i18n/locales/en.json';
import {
  classifyGroupWindowsForClose,
  classifyPaddockWindowsForClose,
  windowCoversDay,
  overlappingDays,
  findGroupDayOverlapsFromWindows,
  checkWindowClosesFromWindows,
  eventCloseValidation,
  CANNOT_CLOSE_WITH_OPEN_WINDOWS,
  CANNOT_CLOSE_WINDOWS_OUTLIVE,
  WINDOW_CLOSE_CONFLICT,
} from '../../../src/calcs/window-close-rules.js';

describe('i18n keys match helper copy', () => {
  it('maps each close-rule key to the same English string', () => {
    expect(enLocale.event.cannotCloseWithOpenWindows).toBe(CANNOT_CLOSE_WITH_OPEN_WINDOWS.message);
    expect(enLocale.event.cannotCloseWindowsOutlive).toBe(CANNOT_CLOSE_WINDOWS_OUTLIVE.message);
    // The existing form key interpolates a count; the connector uses a count-free sentence.
    expect(enLocale.event.windowCloseConflict).toBeTruthy();
    expect(WINDOW_CLOSE_CONFLICT.key).toBe('event.windowCloseConflict');
  });
});

describe('classify*ForClose', () => {
  it('buckets open, clamp, review, and unchanged group windows (camel or snake_case)', () => {
    const classified = classifyGroupWindowsForClose([
      { id: 'open', event_id: 'e', group_id: 'g', date_joined: '2026-05-01', date_left: null },
      { id: 'clamp', eventId: 'e', groupId: 'g', dateJoined: '2026-05-01', dateLeft: '2026-07-01' },
      { id: 'after', eventId: 'e', groupId: 'g', dateJoined: '2026-06-15', dateLeft: '2026-06-20' },
      { id: 'ok', eventId: 'e', groupId: 'g', dateJoined: '2026-05-01', dateLeft: '2026-06-01' },
    ], '2026-06-01', null);
    expect(classified.toClose.map((w) => w.id)).toEqual(['open']);
    expect(classified.toClamp.map((w) => w.id)).toEqual(['clamp']);
    expect(classified.toReview.map((w) => w.id)).toEqual(['after']);
    expect(classified.unchanged.map((w) => w.id)).toEqual(['ok']);
  });

  it('buckets paddock windows the same way, with toConflict for open-after-close', () => {
    const classified = classifyPaddockWindowsForClose([
      { id: 'open', event_id: 'e', location_id: 'l', date_opened: '2026-05-01' },
      { id: 'clamp', eventId: 'e', locationId: 'l', dateOpened: '2026-05-01', dateClosed: '2026-07-01' },
      { id: 'after', eventId: 'e', locationId: 'l', dateOpened: '2026-06-15' },
      { id: 'ok', eventId: 'e', locationId: 'l', dateOpened: '2026-05-01', dateClosed: '2026-06-01' },
    ], '2026-06-01');
    expect(classified.toClose.map((w) => w.id)).toEqual(['open']);
    expect(classified.toClamp.map((w) => w.id)).toEqual(['clamp']);
    expect(classified.toConflict.map((w) => w.id)).toEqual(['after']);
    expect(classified.unchanged.map((w) => w.id)).toEqual(['ok']);
  });
});

describe('overlappingDays and findGroupDayOverlapsFromWindows', () => {
  it('treats ranges as half-open and ignores other groups or the same id', () => {
    expect(overlappingDays(
      { dateJoined: '2026-05-01', dateLeft: '2026-05-10' },
      { date_joined: '2026-05-10', date_left: '2026-05-20' },
    )).toBeNull();
    expect(overlappingDays(
      { dateJoined: '2026-05-01', dateLeft: '2026-05-10' },
      { dateJoined: '2026-05-05', dateLeft: null },
    )).toEqual({ start: '2026-05-05', end: '2026-05-10' });
    expect(windowCoversDay({ dateJoined: '2026-05-01', dateLeft: '2026-05-10' }, '2026-05-10')).toBe(false);
    expect(windowCoversDay({ date_joined: '2026-05-01', date_left: null }, '2026-06-01')).toBe(true);

    const overlaps = findGroupDayOverlapsFromWindows(
      { id: 'new', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: '2026-05-10' },
      {
        ignoreWindowIds: ['self'],
        windows: [
          { id: 'self', groupId: 'g1', eventId: 'e0', dateJoined: '2026-05-01', dateLeft: '2026-05-10' },
          { id: 'other-group', groupId: 'g2', eventId: 'e1', dateJoined: '2026-05-01', dateLeft: '2026-05-10' },
          { id: 'hit', group_id: 'g1', event_id: 'e2', date_joined: '2026-05-08', date_left: '2026-05-20' },
        ],
      },
    );
    expect(overlaps).toEqual([
      expect.objectContaining({ eventId: 'e2', start: '2026-05-08', end: '2026-05-10', window: expect.objectContaining({ id: 'hit' }) }),
    ]);
  });
});

describe('eventCloseValidation and checkWindowClosesFromWindows', () => {
  const event = { id: 'e1', date_in: '2026-05-01', date_out: '2026-06-01' };

  it('allows an open event (no date_out) and a close when every window already ends on time', () => {
    expect(eventCloseValidation({ id: 'e1', date_in: '2026-05-01' }, {
      groupWindows: [{ id: 'g', eventId: 'e1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }],
    })).toEqual({ ok: true });
    expect(eventCloseValidation(event, {
      groupWindows: [{ id: 'g', event_id: 'e1', group_id: 'g1', date_joined: '2026-05-01', date_left: '2026-06-01', head_count: 4, avg_weight_kg: 40 }],
      paddockWindows: [{ id: 'p', event_id: 'e1', location_id: 'l', date_opened: '2026-05-01', date_closed: '2026-06-01' }],
    })).toEqual({ ok: true });
  });

  it('rejects closing an event that still has open windows', () => {
    expect(eventCloseValidation(event, {
      groupWindows: [{ id: 'g', eventId: 'e1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null, headCount: 4, avgWeightKg: 40 }],
    })).toEqual({ ok: false, ...CANNOT_CLOSE_WITH_OPEN_WINDOWS });
  });

  it('rejects a close when a window starts after the close date', () => {
    expect(eventCloseValidation(event, {
      paddockWindows: [{ id: 'p', eventId: 'e1', locationId: 'l', dateOpened: '2026-06-10', dateClosed: '2026-06-20' }],
    })).toEqual({ ok: false, ...WINDOW_CLOSE_CONFLICT });
  });

  it('rejects a close that would have to clamp a window past the close date', () => {
    expect(eventCloseValidation(event, {
      groupWindows: [{ id: 'g', eventId: 'e1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: '2026-07-01', headCount: 4, avgWeightKg: 40 }],
    })).toEqual({ ok: false, ...CANNOT_CLOSE_WINDOWS_OUTLIVE });
  });

  it('checkWindowClosesFromWindows flags a paddock that opened after C, and is empty when windows already close on time', () => {
    expect(checkWindowClosesFromWindows('e1', '2026-06-01', null, {
      paddockWindows: [{ id: 'p', eventId: 'e1', locationId: 'l', dateOpened: '2026-06-10' }],
    }).some((c) => c.kind === 'paddock' && c.windowId === 'p')).toBe(true);
    expect(checkWindowClosesFromWindows('e1', '2026-06-01', null, {
      groupWindows: [{ id: 'g', eventId: 'e1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: '2026-06-01', headCount: 4, avgWeightKg: 40 }],
      paddockWindows: [{ id: 'p', eventId: 'e1', locationId: 'l', dateOpened: '2026-05-01', dateClosed: '2026-06-01' }],
    })).toEqual([]);
  });
});
