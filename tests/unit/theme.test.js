/** @file OI-0317: theme choice (Light / Dark / Match device), src/utils/theme.js. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  THEME_STORAGE_KEY, THEME_COLOR, normalizeThemeChoice, getThemeChoice, resolveTheme, applyTheme,
  setThemeChoice, subscribeTheme, initTheme, systemPrefersDark, _resetThemeForTests,
} from '../../src/utils/theme.js';
import { clearLocalUserData } from '../../src/data/cache-scope.js';

/** A controllable OS: matchMedia('(prefers-color-scheme: dark)') with change listeners. */
function fakeOs(prefersDark, { legacy = false } = {}) {
  const listeners = new Set();
  const mql = {
    media: '(prefers-color-scheme: dark)',
    get matches() { return os.dark; },
  };
  if (legacy) {
    mql.addListener = (fn) => listeners.add(fn);
    mql.removeListener = (fn) => listeners.delete(fn);
  } else {
    mql.addEventListener = (type, fn) => { if (type === 'change') listeners.add(fn); };
    mql.removeEventListener = (type, fn) => listeners.delete(fn);
  }
  const os = {
    dark: prefersDark,
    listeners,
    flip(next) { os.dark = next; listeners.forEach((fn) => fn({ matches: next, media: mql.media })); },
  };
  window.matchMedia = (q) => (/prefers-color-scheme:\s*dark/.test(q) ? mql : { media: q, matches: false });
  return os;
}

function setMetas() {
  document.head.innerHTML = '<meta name="color-scheme" content="light"><meta name="theme-color" content="#3B6D11">';
}
const attr = () => document.documentElement.getAttribute('data-theme');
const meta = (name) => document.querySelector('meta[name="' + name + '"]').getAttribute('content');

beforeEach(() => {
  _resetThemeForTests();
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  setMetas();
});
afterEach(() => {
  _resetThemeForTests();
  delete window.matchMedia;
});

describe('resolveTheme truth table (3 choices x OS light/dark)', () => {
  const table = [
    ['light', false, 'light'], ['light', true, 'light'],
    ['dark', false, 'dark'], ['dark', true, 'dark'],
    ['system', false, 'light'], ['system', true, 'dark'],
  ];
  for (const [choice, osDark, want] of table) {
    it(choice + ' with the OS ' + (osDark ? 'dark' : 'light') + ' -> ' + want, () => {
      expect(resolveTheme(choice, osDark)).toBe(want);
    });
  }
  it('anything else is Match device', () => {
    for (const v of [null, undefined, '', 'Dark', 'auto', '1']) {
      expect(normalizeThemeChoice(v)).toBe('system');
      expect(resolveTheme(v, true)).toBe('dark');
      expect(resolveTheme(v, false)).toBe('light');
    }
  });
});

describe('stored choice', () => {
  it('nothing stored, or an invalid value, reads as system', () => {
    expect(getThemeChoice()).toBe('system');
    localStorage.setItem(THEME_STORAGE_KEY, 'purple');
    expect(getThemeChoice()).toBe('system');
  });

  it('setThemeChoice stores the literal value (Match device stores "system") and applies it', () => {
    fakeOs(false);
    expect(setThemeChoice('dark')).toBe('dark');
    expect(localStorage.getItem('gtho_theme')).toBe('dark');
    expect(attr()).toBe('dark');
    setThemeChoice('system');
    expect(localStorage.getItem('gtho_theme')).toBe('system');
    expect(attr()).toBe('light');
  });

  it('an invalid choice is ignored', () => {
    setThemeChoice('light');
    expect(setThemeChoice('sepia')).toBe('light');
    expect(localStorage.getItem('gtho_theme')).toBe('light');
  });

  it('blocked storage never throws and the choice still applies for this page view', () => {
    fakeOs(false);
    const proto = Object.getPrototypeOf(localStorage);
    const realSet = proto.setItem;
    const realGet = proto.getItem;
    proto.setItem = () => { throw new Error('QuotaExceededError'); };
    try {
      expect(() => setThemeChoice('dark')).not.toThrow();
      expect(attr()).toBe('dark');
      expect(getThemeChoice()).toBe('dark');
      proto.getItem = () => { throw new Error('SecurityError'); };
      expect(() => getThemeChoice()).not.toThrow();
    } finally {
      proto.setItem = realSet;
      proto.getItem = realGet;
    }
  });

  it('survives sign-out: clearLocalUserData() leaves gtho_theme in place', () => {
    localStorage.setItem('gtho_theme', 'dark');
    localStorage.setItem('gtho_v2_events', '[]');
    localStorage.setItem('_sync_queue', '[]');
    clearLocalUserData();
    expect(localStorage.getItem('gtho_v2_events')).toBeNull();
    expect(localStorage.getItem('_sync_queue')).toBeNull();
    expect(localStorage.getItem('gtho_theme')).toBe('dark');
    expect(getThemeChoice()).toBe('dark');
  });
});

describe('applyTheme: the choice beats the OS', () => {
  it('forced Dark with the OS light, forced Light with the OS dark', () => {
    fakeOs(false);
    expect(applyTheme('dark')).toBe('dark');
    expect(attr()).toBe('dark');
    fakeOs(true);
    expect(applyTheme('light')).toBe('light');
    expect(attr()).toBe('light');
  });

  it('sets the color-scheme and theme-color metas from the resolved theme', () => {
    fakeOs(false);
    applyTheme('dark');
    expect(meta('color-scheme')).toBe('dark');
    expect(meta('theme-color')).toBe(THEME_COLOR.dark);
    applyTheme('light');
    expect(meta('color-scheme')).toBe('light');
    expect(meta('theme-color')).toBe('#3B6D11');
  });

  it('no matchMedia at all means light for Match device', () => {
    delete window.matchMedia;
    expect(systemPrefersDark()).toBe(false);
    expect(applyTheme('system')).toBe('light');
  });

  it('subscribers hear the choice and the resolved theme; unsubscribe stops it', () => {
    fakeOs(true);
    const seen = [];
    const off = subscribeTheme((s) => seen.push(s));
    setThemeChoice('system');
    off();
    setThemeChoice('light');
    expect(seen).toEqual([{ choice: 'system', resolved: 'dark' }]);
  });
});

describe('initTheme: live follow', () => {
  for (const legacy of [false, true]) {
    it('Match device follows an OS change with no reload' + (legacy ? ' (addListener fallback)' : ''), () => {
      const os = fakeOs(false, { legacy });
      initTheme();
      expect(attr()).toBe('light');
      os.flip(true);
      expect(attr()).toBe('dark');
      expect(meta('theme-color')).toBe(THEME_COLOR.dark);
      os.flip(false);
      expect(attr()).toBe('light');
    });
  }

  it('Light and Dark ignore OS changes', () => {
    const os = fakeOs(false);
    initTheme();
    setThemeChoice('light');
    os.flip(true);
    expect(attr()).toBe('light');
    setThemeChoice('dark');
    os.flip(false);
    expect(attr()).toBe('dark');
    setThemeChoice('system');
    expect(attr()).toBe('light');
    os.flip(true);
    expect(attr()).toBe('dark');
  });

  it('a choice made in another tab applies through the storage event', () => {
    fakeOs(false);
    initTheme();
    localStorage.setItem('gtho_theme', 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: 'gtho_theme', newValue: 'dark' }));
    expect(attr()).toBe('dark');
    window.dispatchEvent(new StorageEvent('storage', { key: 'other', newValue: 'x' }));
    expect(attr()).toBe('dark');
  });

  it('is idempotent and its dispose removes the OS listener', () => {
    const os = fakeOs(false);
    const a = initTheme();
    const b = initTheme();
    expect(a).toBe(b);
    expect(os.listeners.size).toBe(1);
    a();
    expect(os.listeners.size).toBe(0);
  });
});
