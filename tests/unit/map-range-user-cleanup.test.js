/** @file Map To resets when account data is cleared, and defaults to the local date. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const sb = vi.hoisted(() => ({ user: { id: 'user-same', email: 'farmer@example.com' } }));
vi.mock('../../src/data/supabase-client.js', () => ({
  supabase: {
    auth: {
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { user: sb.user }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      getSession: async () => ({ data: { session: null } }),
    },
  },
}));

import '../../src/calcs/core.js';
import '../../src/calcs/window-helpers.js';
import '../../src/calcs/map-heat.js';
import { clearLocalUserData, enforceCacheScope, stampCacheScope } from '../../src/data/cache-scope.js';
import { getUser, login, logout } from '../../src/features/auth/session.js';
import { currentMapRange, setCustomMapRange, SESSION_END_KEY } from '../../src/features/map/heat-state.js';

const FROM = '2026-03-01';
const PICKED = '2026-06-15';
const EVENING = '2026-12-28T20:30:00-05:00';

function useEvening() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(EVENING));
}

/** The clock is 8:30 PM on Dec 28 in New York, which is Dec 29 in UTC. */
function expectedToday() {
  return new Date().getTimezoneOffset() === 300 ? '2026-12-28' : '2026-12-29';
}

beforeEach(() => {
  clearLocalUserData();
  localStorage.clear();
  sessionStorage.clear();
  useEvening();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

describe('map To and account cleanup', () => {
  it('clearLocalUserData() removes this tab\'s map To from sessionStorage and keeps unrelated session keys', () => {
    setCustomMapRange(FROM, PICKED);
    sessionStorage.setItem('gtho_password_recovery', '1');
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBe(PICKED);
    expect(currentMapRange().end).toBe(PICKED);

    clearLocalUserData();

    expect(sessionStorage.getItem(SESSION_END_KEY)).toBeNull();
    expect(currentMapRange().end).toBe(expectedToday());
    expect(sessionStorage.getItem('gtho_password_recovery')).toBe('1');
  });

  it('an account switch without a login screen resets To to today', () => {
    stampCacheScope('user-a');
    setCustomMapRange(FROM, PICKED);

    expect(enforceCacheScope('user-b')).toBe('wiped');

    expect(sessionStorage.getItem(SESSION_END_KEY)).toBeNull();
    expect(currentMapRange().end).toBe(expectedToday());
  });

  it('explicit logout followed by the same user signing back in resets To to today', async () => {
    const first = await login('farmer@example.com', 'placeholder-secret');
    expect(first.error).toBeNull();
    enforceCacheScope(sb.user.id);
    setCustomMapRange(FROM, PICKED);
    expect(currentMapRange().end).toBe(PICKED);

    await logout();
    expect(getUser()).toBeNull();
    const storedAfterLogout = sessionStorage.getItem(SESSION_END_KEY);

    const second = await login('farmer@example.com', 'placeholder-secret');
    expect(second.error).toBeNull();
    expect(getUser()?.id).toBe('user-same');
    enforceCacheScope(sb.user.id);

    expect(currentMapRange().end).toBe(expectedToday());
    expect(storedAfterLogout).toBeNull();
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBeNull();
  });

  it('uses the local date at 8:30 PM in New York, when UTC is already the next day', () => {
    expect(new Date().toISOString()).toBe('2026-12-29T01:30:00.000Z');
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone === 'America/New_York') {
      expect(currentMapRange().end).toBe('2026-12-28');
      expect(currentMapRange().isDefault).toBe(true);
    } else {
      expect(zone).toBe('UTC');
      expect(currentMapRange().end).toBe('2026-12-29');
    }

    localStorage.setItem('gtho_v2_map_range', JSON.stringify({ start: FROM, end: PICKED }));
    expect(currentMapRange()).toEqual({ start: FROM, end: expectedToday(), isDefault: false });

    setCustomMapRange(FROM, PICKED);
    expect(currentMapRange().end).toBe(PICKED);
  });
});
