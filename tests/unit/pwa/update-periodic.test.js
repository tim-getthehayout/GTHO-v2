/** @file Visible-tab update checks. session_briefs/UPDATE_PROMPT_DETECTION_FIX_2026-12-28.md §4. */
/* global __BUILD_STAMP__ */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import en from '../../../src/i18n/locales/en.json';

const UPDATE_CHECK_INTERVAL_MS = 300000;
const FOCUS_CHECK_GAP_MS = 60000;
/** @type {() => void} */
let initPwa;
/** @type {() => void} */
let hideUpdateBanner;

const STAMP_A = __BUILD_STAMP__;
const STAMP_B = STAMP_A + '-next';
const ACCEPT_KEY = 'gtho_pwa_update_accepted';

let visibility = 'visible';
let remote = STAMP_A;
let networkUp = true;
let hangUpdate = false;
let releaseUpdate = () => {};
let updates = 0;
let fetches = [];
let messages = [];
let registerMock = null;
let boundListeners = [];

function versionFetches() {
  return fetches.filter((href) => href.includes('version.json')).length;
}

function updateImpl() {
  updates += 1;
  if (hangUpdate) {
    hangUpdate = false;
    return new Promise((resolve) => { releaseUpdate = resolve; });
  }
  if (!networkUp) return Promise.reject(new Error('offline'));
  return Promise.resolve();
}

function fetchImpl(url) {
  const href = String(url);
  fetches.push(href);
  if (!networkUp) return Promise.reject(new Error('offline'));
  if (!href.includes('version.json')) return Promise.reject(new Error('unexpected ' + href));
  return Promise.resolve({
    ok: true,
    json: () => Promise.resolve({ stamp: remote }),
  });
}

function waitingWorker(reply) {
  return {
    postMessage(data, ports) {
      messages.push(data);
      const port = ports && ports[0];
      if (data === 'GET_STAMP' && port && typeof port.postMessage === 'function') {
        port.postMessage(reply);
      }
    },
  };
}

function installServiceWorker({ waiting = null, controller = null } = {}) {
  const listeners = new Map();
  const registration = {
    waiting,
    installing: null,
    addEventListener() {},
    removeEventListener() {},
    update: () => updateImpl(),
  };
  registerMock = vi.fn(() => Promise.resolve(registration));
  const sw = {
    controller,
    register: registerMock,
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      listeners.set(type, list.filter((item) => item !== fn));
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
}

async function settle() {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

async function start() {
  initPwa();
  await settle();
}

function bannerNodes() {
  return document.querySelectorAll('[data-testid="pwa-update-banner"]');
}

function expectNoBanner() {
  expect(bannerNodes()).toHaveLength(0);
}

function expectBanner() {
  const nodes = bannerNodes();
  expect(nodes).toHaveLength(1);
  expect(document.visibilityState).toBe('visible');
  expect(nodes[0].hidden).toBe(false);
  expect(nodes[0].textContent).toContain('A new version of GTHO is ready.');
  return nodes[0];
}

function expectNoApply(href) {
  expect(sessionStorage.getItem(ACCEPT_KEY)).toBeNull();
  expect(window.location.href).toBe(href);
  expect(messages).not.toContain('SKIP_WAITING');
}

async function setVisible(next) {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
}

describe('update checks while a tab stays open', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    remote = STAMP_A;
    networkUp = true;
    hangUpdate = false;
    releaseUpdate = () => {};
    updates = 0;
    fetches = [];
    messages = [];
    registerMock = null;
    visibility = 'visible';
    sessionStorage.clear();
    document.body.innerHTML = '';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get() { return visibility; },
    });
    boundListeners = [];
    for (const target of [window, document]) {
      const original = target.addEventListener;
      vi.spyOn(target, 'addEventListener').mockImplementation(function (type, listener, options) {
        boundListeners.push(() => target.removeEventListener(type, listener, options));
        return original.call(this, type, listener, options);
      });
    }
    vi.resetModules();
    ({ initPwa } = await import('../../../src/pwa/update.js'));
    ({ hideUpdateBanner } = await import('../../../src/pwa/banner.js'));
    const i18n = await import('../../../src/i18n/i18n.js');
    i18n.setLocale('en', en);
    vi.stubGlobal('fetch', (url) => fetchImpl(url));
  });

  afterEach(() => {
    boundListeners.splice(0).forEach((detach) => detach());
    hideUpdateBanner();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    sessionStorage.clear();
    delete document.visibilityState;
    if ('serviceWorker' in navigator) delete navigator.serviceWorker;
  });

  it('does nothing when the browser has no service worker', async () => {
    expect(STAMP_A).not.toBe('dev');
    expect('serviceWorker' in navigator).toBe(false);
    initPwa();
    initPwa();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS * 3);
    await settle();
    expect(versionFetches()).toBe(0);
    expect(updates).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expectNoBanner();
  });

  describe('after the service worker registers', () => {
    beforeEach(() => {
      installServiceWorker();
    });

    it('shows the banner 5 minutes later with no visibility, focus, or pageshow', async () => {
      const href = window.location.href;
      await start();
      expect(versionFetches()).toBe(1);
      expect(updates).toBe(1);
      expectNoBanner();
      remote = STAMP_B;
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS - 1);
      await settle();
      expect(versionFetches()).toBe(1);
      expectNoBanner();
      expectNoApply(href);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(versionFetches()).toBe(2);
      expect(updates).toBe(2);
      const banner = expectBanner();
      expect(banner.querySelector('[data-testid="pwa-update-now"]').textContent).toBe('Update now');
      expect(banner.querySelector('[data-testid="pwa-update-later"]').textContent).toBe('Later');
      expectNoApply(href);
    });

    it('stays quiet across ticks while the remote stamp still matches, even if a waiting worker reports this build', async () => {
      const href = window.location.href;
      installServiceWorker({ waiting: waitingWorker(STAMP_A), controller: {} });
      await start();
      expect(versionFetches()).toBe(1);
      expectNoBanner();
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS * 3);
      await settle();
      expect(versionFetches()).toBe(4);
      expect(updates).toBe(4);
      expectNoBanner();
      expectNoApply(href);
    });

    it('does not request a version while hidden, then shows the banner when the page becomes visible', async () => {
      await start();
      expect(versionFetches()).toBe(1);
      await setVisible('hidden');
      const fetchesBefore = versionFetches();
      const updatesBefore = updates;
      remote = STAMP_B;
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS * 3);
      await settle();
      expect(versionFetches()).toBe(fetchesBefore);
      expect(updates).toBe(updatesBefore);
      expectNoBanner();
      await setVisible('visible');
      expect(versionFetches()).toBe(fetchesBefore + 1);
      expect(updates).toBe(updatesBefore + 1);
      expectBanner();
    });

    it('does not check on focus or online while the page is hidden', async () => {
      await start();
      const fetchesBefore = versionFetches();
      const updatesBefore = updates;
      await setVisible('hidden');
      remote = STAMP_B;
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(FOCUS_CHECK_GAP_MS);
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(versionFetches()).toBe(fetchesBefore);
      expect(updates).toBe(updatesBefore);
      expectNoBanner();
    });

    it('shows the banner on focus after 60 seconds, and a focus inside that gap adds no check', async () => {
      const href = window.location.href;
      await start();
      expect(versionFetches()).toBe(1);
      remote = STAMP_B;
      await vi.advanceTimersByTimeAsync(FOCUS_CHECK_GAP_MS - 1);
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(versionFetches()).toBe(1);
      expectNoBanner();
      await vi.advanceTimersByTimeAsync(1);
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(versionFetches()).toBe(2);
      expectBanner();
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(versionFetches()).toBe(2);
      await vi.advanceTimersByTimeAsync(FOCUS_CHECK_GAP_MS - 1);
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(versionFetches()).toBe(2);
      expect(updates).toBe(2);
      expectBanner();
      expectNoApply(href);
    });

    it('shows the banner when the device comes back online after a failed check', async () => {
      const href = window.location.href;
      networkUp = false;
      await start();
      expect(versionFetches()).toBe(1);
      expect(updates).toBe(1);
      expectNoBanner();
      expectNoApply(href);
      networkUp = true;
      remote = STAMP_B;
      window.dispatchEvent(new Event('online'));
      await settle();
      expect(versionFetches()).toBe(2);
      expect(updates).toBe(2);
      expectBanner();
      expectNoApply(href);
    });

    it('keeps Later in place for timer and focus checks, and brings the banner back when the page is shown', async () => {
      const href = window.location.href;
      await start();
      remote = STAMP_B;
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
      await settle();
      expectBanner();
      document.querySelector('[data-testid="pwa-update-later"]').click();
      expectNoBanner();
      await vi.advanceTimersByTimeAsync(FOCUS_CHECK_GAP_MS);
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(versionFetches()).toBe(3);
      expectNoBanner();
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS - FOCUS_CHECK_GAP_MS);
      await settle();
      expect(versionFetches()).toBe(4);
      expectNoBanner();
      await setVisible('hidden');
      expectNoBanner();
      expect(versionFetches()).toBe(4);
      await setVisible('visible');
      expect(versionFetches()).toBe(5);
      expectBanner();
      document.querySelector('[data-testid="pwa-update-later"]').click();
      expectNoBanner();
      window.dispatchEvent(new Event('pageshow'));
      await settle();
      expect(versionFetches()).toBe(6);
      expectBanner();
      expectNoApply(href);
    });

    it('starts one interval when initPwa runs more than once', async () => {
      expect(UPDATE_CHECK_INTERVAL_MS).toBe(300000);
      expect(FOCUS_CHECK_GAP_MS).toBe(60000);
      initPwa();
      initPwa();
      await settle();
      initPwa();
      expect(registerMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(1);
      expect(versionFetches()).toBe(1);
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS - 1);
      await settle();
      expect(versionFetches()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(versionFetches()).toBe(2);
      expect(vi.getTimerCount()).toBe(1);
      initPwa();
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
      await settle();
      expect(versionFetches()).toBe(3);
      expect(registerMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(1);
    });

    it('does not start or queue a parallel check when a timer or focus arrives mid-check', async () => {
      hangUpdate = true;
      initPwa();
      await settle();
      expect(updates).toBe(1);
      expect(versionFetches()).toBe(0);
      await vi.advanceTimersByTimeAsync(FOCUS_CHECK_GAP_MS);
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync((UPDATE_CHECK_INTERVAL_MS * 2) - FOCUS_CHECK_GAP_MS);
      expect(updates).toBe(1);
      expect(versionFetches()).toBe(0);
      releaseUpdate();
      await settle();
      expect(updates).toBe(1);
      expect(versionFetches()).toBe(1);
      expectNoBanner();
    });

    it('still queues one follow-up when visibility changes during a check', async () => {
      hangUpdate = true;
      remote = STAMP_B;
      initPwa();
      await settle();
      expect(updates).toBe(1);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(updates).toBe(1);
      expect(versionFetches()).toBe(0);
      releaseUpdate();
      await settle();
      expect(updates).toBe(2);
      expect(versionFetches()).toBe(2);
      expectBanner();
    });
  });
});
