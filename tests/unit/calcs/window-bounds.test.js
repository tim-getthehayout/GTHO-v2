/**
 * @file Shared "window never outlives its event" helper (#437 PR C1).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import {
  windowOutlivesEvent,
  GROUP_CANT_JOIN_AFTER_CLOSE,
  GROUP_CANT_STAY_AFTER_CLOSE,
  PADDOCK_CANT_OPEN_AFTER_CLOSE,
  PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE,
} from '../../../src/calcs/window-bounds.js';

beforeAll(() => setLocale('en', enLocale));

describe('windowOutlivesEvent', () => {
  it('reuses the existing form strings as i18n keys', () => {
    for (const err of [
      GROUP_CANT_JOIN_AFTER_CLOSE,
      GROUP_CANT_STAY_AFTER_CLOSE,
      PADDOCK_CANT_OPEN_AFTER_CLOSE,
      PADDOCK_CANT_STAY_OPEN_AFTER_CLOSE,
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

  it('is ok when the window stays on or before the event close, including a still-open window', () => {
    const event = { dateOut: '2026-06-01' };
    expect(windowOutlivesEvent(event, { dateJoined: '2026-05-01', dateLeft: '2026-06-01' }, { kind: 'group' })).toEqual({ ok: true });
    expect(windowOutlivesEvent(event, { dateOpened: '2026-06-01', dateClosed: null }, { kind: 'paddock' })).toEqual({ ok: true });
    expect(windowOutlivesEvent(event, { dateOpened: '2026-05-20', dateClosed: null }, { kind: 'paddock' })).toEqual({ ok: true });
  });
});
