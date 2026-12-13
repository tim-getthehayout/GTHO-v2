/** @file Theme choice: Light, Dark or Match device (OI-0317).
 * The choice is per device in localStorage['gtho_theme'] ('light' | 'dark' | 'system').
 * The key has no gtho_v2_ prefix and is not in USER_LOCAL_KEYS, so sign-out and an
 * account switch (cache-scope.js clearLocalUserData) leave it alone: display belongs to
 * the device, not the account.
 *
 * <html data-theme="light|dark"> always carries the *resolved* theme; main.css only reads it.
 * The inline script in index.html <head> sets it before first paint (no flash); this module
 * keeps it current afterwards (menu choice, OS changes under Match device, other tabs).
 * resolveTheme() is the one rule; tests/unit/theme-inline-script.test.js holds the inline
 * script to the same truth table.
 */

export const THEME_STORAGE_KEY = 'gtho_theme';
export const THEME_CHOICES = Object.freeze(['light', 'dark', 'system']);
/** theme-color meta per resolved theme: light is the brand green, dark is the dark --bg. */
export const THEME_COLOR = Object.freeze({ light: '#3B6D11', dark: '#1a1a18' });
const DARK_QUERY = '(prefers-color-scheme: dark)';

const subscribers = new Set();
/** Set when localStorage refused a write: the choice still applies for this page view. */
let memoryChoice = null;
let disposeInit = null;

/** Any value other than 'light', 'dark' or 'system' (missing included) means Match device. */
export function normalizeThemeChoice(value) {
  return THEME_CHOICES.includes(value) ? value : 'system';
}

/** @returns {'light'|'dark'|'system'} never throws */
export function getThemeChoice() {
  if (memoryChoice) return memoryChoice;
  try {
    return normalizeThemeChoice(globalThis.localStorage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

/** Pure: the theme a choice shows given the OS preference. */
export function resolveTheme(choice, prefersDark) {
  const c = normalizeThemeChoice(choice);
  if (c === 'system') return prefersDark ? 'dark' : 'light';
  return c;
}

/** OS preference; a missing or throwing matchMedia means light. */
export function systemPrefersDark() {
  try {
    return globalThis.window?.matchMedia?.(DARK_QUERY)?.matches === true;
  } catch {
    return false;
  }
}

/**
 * Apply a choice (default: the stored one) to <html> and the meta tags, then tell subscribers.
 * Does not store anything.
 * @param {'light'|'dark'|'system'} [choice]
 * @returns {'light'|'dark'} the resolved theme
 */
export function applyTheme(choice = getThemeChoice()) {
  const c = normalizeThemeChoice(choice);
  const resolved = resolveTheme(c, systemPrefersDark());
  const doc = globalThis.document;
  if (doc?.documentElement) {
    doc.documentElement.setAttribute('data-theme', resolved);
    doc.querySelectorAll('meta[name="color-scheme"]').forEach((m) => m.setAttribute('content', resolved));
    doc.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', THEME_COLOR[resolved]));
  }
  for (const fn of [...subscribers]) {
    try { fn({ choice: c, resolved }); } catch { /* a subscriber must not stop the others */ }
  }
  return resolved;
}

/**
 * Store and apply a choice. Match device stores the literal 'system'.
 * An invalid choice is ignored.
 * @returns {'light'|'dark'|'system'} the choice now in effect
 */
export function setThemeChoice(choice) {
  if (!THEME_CHOICES.includes(choice)) return getThemeChoice();
  try {
    globalThis.localStorage.setItem(THEME_STORAGE_KEY, choice);
    memoryChoice = null;
  } catch {
    memoryChoice = choice; // storage blocked or full: keep it for this page view
  }
  applyTheme(choice);
  return choice;
}

/** @param {(state: { choice: string, resolved: string }) => void} fn @returns {() => void} */
export function subscribeTheme(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

/**
 * Once per page: apply the stored choice, follow live OS changes while the choice is
 * Match device, and follow a choice made in another tab. Safe to call twice.
 * @returns {() => void} dispose (tests)
 */
export function initTheme() {
  if (disposeInit) return disposeInit;
  applyTheme();
  const win = globalThis.window;
  const cleanups = [];
  let mql = null;
  try { mql = win?.matchMedia?.(DARK_QUERY) ?? null; } catch { mql = null; }
  if (mql) {
    const onOsChange = () => { if (getThemeChoice() === 'system') applyTheme('system'); };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onOsChange);
      cleanups.push(() => mql.removeEventListener('change', onOsChange));
    } else if (typeof mql.addListener === 'function') { // Safari before 14
      mql.addListener(onOsChange);
      cleanups.push(() => mql.removeListener(onOsChange));
    }
  }
  if (win?.addEventListener) {
    const onStorage = (e) => {
      if (e.key !== THEME_STORAGE_KEY && e.key !== null) return;
      memoryChoice = null;
      applyTheme();
    };
    win.addEventListener('storage', onStorage);
    cleanups.push(() => win.removeEventListener('storage', onStorage));
  }
  disposeInit = () => {
    cleanups.forEach((fn) => fn());
    disposeInit = null;
  };
  return disposeInit;
}

/** Tests only: drop listeners, subscribers and the in-memory fallback. */
export function _resetThemeForTests() {
  disposeInit?.();
  disposeInit = null;
  memoryChoice = null;
  subscribers.clear();
}
