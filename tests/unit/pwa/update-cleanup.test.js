/** @file Update prompt follow-ups from PR #836 comment #5169. */
/* global __BUILD_STAMP__, EventTarget */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ACCEPT_KEY = 'gtho_pwa_update_accepted';
const A = __BUILD_STAMP__;
const B = A + '-next';

let initPwa;
let sw;
let failure;
let remote;
let fetches;
let reload;
let replace;
let detach = [];

async function settle() {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

async function boot() {
  initPwa();
  await settle();
}

function banners() {
  return document.querySelectorAll('[data-testid="pwa-update-banner"]');
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '';
  failure = null;
  remote = A;
  fetches = 0;
  reload = vi.fn();
  replace = vi.fn();
  vi.stubGlobal('location', { href: window.location.href, reload, replace });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  sw = new EventTarget();
  const registration = Object.assign(new EventTarget(), {
    waiting: null,
    installing: null,
    update: async () => { if (failure) throw new Error('offline'); },
  });
  sw.controller = null;
  sw.register = async () => registration;
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
  detach = [];
  const originalAdd = window.addEventListener;
  vi.spyOn(window, 'addEventListener').mockImplementation(function (type, listener, options) {
    detach.push(() => window.removeEventListener(type, listener, options));
    return originalAdd.call(this, type, listener, options);
  });
  vi.stubGlobal('fetch', async () => {
    fetches += 1;
    if (failure === 'offline') throw new TypeError('Failed to fetch');
    if (failure === 'http') return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ stamp: remote }) };
  });
  vi.resetModules();
  ({ initPwa } = await import('../../../src/pwa/update.js'));
});

afterEach(() => {
  detach.splice(0).forEach((fn) => fn());
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  sessionStorage.clear();
  delete document.visibilityState;
  delete navigator.serviceWorker;
});

describe('update prompt follow-ups', () => {
  it('clears a leftover accepted flag on startup so a later controller change does not reload', async () => {
    sessionStorage.setItem(ACCEPT_KEY, '1');
    await boot();
    const afterBoot = sessionStorage.getItem(ACCEPT_KEY);

    sw.dispatchEvent(new Event('controllerchange'));
    await settle();

    expect(reload).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(afterBoot).toBeNull();
  });

  it('still reloads once when this document accepts the update and the controller changes', async () => {
    await boot();
    sessionStorage.setItem(ACCEPT_KEY, '1');
    initPwa();
    expect(sessionStorage.getItem(ACCEPT_KEY)).toBe('1');

    sw.dispatchEvent(new Event('controllerchange'));
    sw.dispatchEvent(new Event('controllerchange'));

    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(ACCEPT_KEY)).toBeNull();
  });

  it.each(['offline', 'http'])('keeps a showing banner through a failed check (%s) until a successful check finds the same build', async (kind) => {
    remote = B;
    await boot();
    expect(banners()).toHaveLength(1);
    const shown = banners()[0];

    failure = kind;
    const before = fetches;
    await vi.advanceTimersByTimeAsync(300000);
    await settle();
    window.dispatchEvent(new Event('online'));
    await settle();

    expect(fetches).toBe(before + 2);
    expect(banners()).toHaveLength(1);
    expect(banners()[0]).toBe(shown);

    failure = null;
    remote = A;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(banners()).toHaveLength(0);
  });

  it('checks on focus after the system clock moves backward', async () => {
    await boot();
    expect(fetches).toBe(1);
    remote = B;

    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(fetches).toBe(1);

    vi.setSystemTime(new Date(Date.now() - 60 * 60 * 1000));
    await vi.advanceTimersByTimeAsync(60000);
    window.dispatchEvent(new Event('focus'));
    await settle();

    expect(fetches).toBe(2);
    expect(banners()).toHaveLength(1);
    expect(reload).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
