/** @file #648 — first-load gate detector, panel states, runner, and cache-scope keys. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const pull = vi.hoisted(() => ({
  pullAllRemote: vi.fn(),
  subscribePullProgress: vi.fn(() => () => {}),
  getLastPulledAt: vi.fn(() => null),
  invalidateRemotePulls: vi.fn(),
}));

vi.mock('../../src/data/pull-remote.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getLastPulledAt: (...a) => pull.getLastPulledAt(...a),
    pullAllRemote: (...a) => pull.pullAllRemote(...a),
    subscribePullProgress: (...a) => pull.subscribePullProgress(...a),
    invalidateRemotePulls: (...a) => pull.invalidateRemotePulls(...a),
  };
});

import { setLocale, t } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import {
  decideFirstLoad,
  hasDomainCache,
  FIRST_LOAD_DOMAIN_TYPES,
  FIRST_LOAD_SLOW_MS,
  INITIAL_PULL_STARTED_KEY,
  INITIAL_PULL_COMPLETE_KEY,
  isInitialPullStarted,
  isInitialPullComplete,
  setInitialPullStarted,
  setInitialPullComplete,
  isInitialPullIncomplete,
  isFirstLoadGateActive,
  setFirstLoadGateActive,
  _resetFirstLoadGateForTests,
  renderFirstLoadPanel,
  startFirstLoadGate,
  disposeFirstLoadGate,
  isFirstLoadOffline,
} from '../../src/features/auth/first-load.js';
import { clearLocalUserData, USER_LOCAL_KEYS } from '../../src/data/cache-scope.js';

describe('decideFirstLoad', () => {
  it('empty / boot-gate-only cache, no last-pulled, not complete → gate', () => {
    expect(decideFirstLoad({
      lastPulledAt: null, pullStarted: false, pullComplete: false, hasDomainCache: false,
    })).toBe('gate');
  });

  it('lastPulledAt set → app, even if the store is empty', () => {
    expect(decideFirstLoad({
      lastPulledAt: Date.now(), pullStarted: false, pullComplete: false, hasDomainCache: false,
    })).toBe('app');
  });

  it('pullComplete set → app, even if the store is empty', () => {
    expect(decideFirstLoad({
      lastPulledAt: null, pullStarted: true, pullComplete: true, hasDomainCache: false,
    })).toBe('app');
  });

  it('hasDomainCache true and started/complete unset → app (onboarding / upgrade)', () => {
    expect(decideFirstLoad({
      lastPulledAt: null, pullStarted: false, pullComplete: false, hasDomainCache: true,
    })).toBe('app');
  });

  it('pullStarted true, pullComplete false → gate even when some domain rows exist (resume)', () => {
    expect(decideFirstLoad({
      lastPulledAt: null, pullStarted: true, pullComplete: false, hasDomainCache: true,
    })).toBe('gate');
  });

  it('gate is not used for a second pull after complete', () => {
    expect(decideFirstLoad({
      lastPulledAt: Date.now(), pullStarted: true, pullComplete: true, hasDomainCache: true,
    })).toBe('app');
  });
});

describe('hasDomainCache', () => {
  it('ignores operations and operationMembers alone', () => {
    const rows = {
      operations: [{ id: 'op-1' }],
      operationMembers: [{ id: 'm-1' }],
    };
    expect(hasDomainCache((type) => rows[type] || [])).toBe(false);
  });

  it('is true when any listed domain collection has a row', () => {
    for (const type of FIRST_LOAD_DOMAIN_TYPES) {
      expect(hasDomainCache((tpe) => (tpe === type ? [{ id: 'x' }] : []))).toBe(true);
    }
  });
});

describe('i18n firstLoad keys', () => {
  beforeEach(() => setLocale('en', en));

  it('resolves every firstLoad string, including progress interpolation', () => {
    expect(t('firstLoad.title')).toBe('Downloading your farm data…');
    expect(t('firstLoad.subline')).toBe('This happens once on a new device.');
    expect(t('firstLoad.slow')).toBe('Still working. A first download can take a minute on a slow connection.');
    expect(t('firstLoad.progress', { done: 3, total: 10 })).toBe('3 of 10 tables');
    expect(t('firstLoad.offline')).toBe("Can't download your farm data. Check your connection and try again.");
    expect(t('firstLoad.failed')).toBe("Couldn't download your farm data. Try again.");
    expect(t('firstLoad.retry')).toBe('Retry');
  });
});

describe('first-load flags and cache-scope wipe', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    _resetFirstLoadGateForTests();
  });

  it('started / complete flags round-trip and mark an incomplete first pull', () => {
    expect(isInitialPullStarted()).toBe(false);
    expect(isInitialPullComplete()).toBe(false);
    expect(isInitialPullIncomplete()).toBe(false);
    setInitialPullStarted();
    expect(isInitialPullStarted()).toBe(true);
    expect(isInitialPullIncomplete()).toBe(true);
    setInitialPullComplete();
    expect(isInitialPullComplete()).toBe(true);
    expect(isInitialPullIncomplete()).toBe(false);
  });

  it('new cache-scope keys are in USER_LOCAL_KEYS and wiped by clearLocalUserData', () => {
    expect(USER_LOCAL_KEYS).toContain(INITIAL_PULL_STARTED_KEY);
    expect(USER_LOCAL_KEYS).toContain(INITIAL_PULL_COMPLETE_KEY);
    setInitialPullStarted();
    setInitialPullComplete();
    setFirstLoadGateActive(true);
    clearLocalUserData();
    expect(localStorage.getItem(INITIAL_PULL_STARTED_KEY)).toBeNull();
    expect(localStorage.getItem(INITIAL_PULL_COMPLETE_KEY)).toBeNull();
    expect(isFirstLoadGateActive()).toBe(false);
  });
});

describe('first-load panel', () => {
  beforeEach(() => {
    setLocale('en', en);
    document.body.innerHTML = '<main id="main"></main>';
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows title and subline, not a farm empty state', () => {
    const main = document.getElementById('main');
    renderFirstLoadPanel(main);
    const root = main.querySelector('[data-testid="first-load-status"]');
    expect(root).toBeTruthy();
    expect(root.textContent).toContain('Downloading your farm data…');
    expect(root.textContent).toContain('This happens once on a new device.');
    expect(root.textContent).not.toContain('No groups');
    expect(root.textContent).not.toContain('0 head');
    expect(main.querySelector('[data-testid="first-load-slow"]').style.display).toBe('none');
    expect(main.querySelector('[data-testid="first-load-retry"]').style.display).toBe('none');
  });

  it('reveals the slow line after 10 seconds and hides it on error', () => {
    const main = document.getElementById('main');
    const panel = renderFirstLoadPanel(main);
    panel.showLoading();
    expect(main.querySelector('[data-testid="first-load-slow"]').style.display).toBe('none');
    vi.advanceTimersByTime(FIRST_LOAD_SLOW_MS - 1);
    expect(main.querySelector('[data-testid="first-load-slow"]').style.display).toBe('none');
    vi.advanceTimersByTime(1);
    const slow = main.querySelector('[data-testid="first-load-slow"]');
    expect(slow.style.display).not.toBe('none');
    expect(slow.textContent).toBe('Still working. A first download can take a minute on a slow connection.');
    panel.showError('failed');
    expect(slow.style.display).toBe('none');
    expect(main.querySelector('[data-testid="first-load-error"]').textContent)
      .toBe("Couldn't download your farm data. Try again.");
    expect(main.querySelector('[data-testid="first-load-retry"]').style.display).not.toBe('none');
  });

  it('shows the offline error and Retry, and Retry calls onRetry', () => {
    const onRetry = vi.fn();
    const main = document.getElementById('main');
    const panel = renderFirstLoadPanel(main, { onRetry });
    panel.showError('offline');
    expect(main.querySelector('[data-testid="first-load-error"]').textContent)
      .toBe("Can't download your farm data. Check your connection and try again.");
    main.querySelector('[data-testid="first-load-retry"]').click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('updates the quiet progress line', () => {
    const main = document.getElementById('main');
    const panel = renderFirstLoadPanel(main);
    expect(main.querySelector('[data-testid="first-load-progress"]').style.display).toBe('none');
    panel.setProgress(4, 61);
    const progress = main.querySelector('[data-testid="first-load-progress"]');
    expect(progress.style.display).not.toBe('none');
    expect(progress.textContent).toBe('4 of 61 tables');
  });
});

describe('isFirstLoadOffline', () => {
  it('is true when navigator.onLine is false', async () => {
    const original = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    try {
      expect(await isFirstLoadOffline({ isOnline: async () => true })).toBe(true);
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => original });
    }
  });

  it('is true when the adapter reports offline', async () => {
    expect(await isFirstLoadOffline({ isOnline: async () => false })).toBe(true);
    expect(await isFirstLoadOffline({ isOnline: async () => true })).toBe(false);
  });
});

describe('startFirstLoadGate', () => {
  beforeEach(() => {
    setLocale('en', en);
    localStorage.clear();
    _resetFirstLoadGateForTests();
    document.body.innerHTML = '<main id="main"></main>';
    pull.pullAllRemote.mockReset();
    pull.subscribePullProgress.mockReset();
    pull.subscribePullProgress.mockReturnValue(() => {});
    pull.getLastPulledAt.mockReset();
    pull.getLastPulledAt.mockReturnValue(null);
  });
  afterEach(() => {
    _resetFirstLoadGateForTests();
  });

  function adapter(overrides = {}) {
    return {
      flush: vi.fn(async () => {}),
      isOnline: vi.fn(async () => true),
      ...overrides,
    };
  }

  async function flush() {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }

  it('sets started, completes only when errors === 0, and then calls onComplete', async () => {
    pull.pullAllRemote.mockResolvedValue({ pulled: 12, errors: 0 });
    const onComplete = vi.fn();
    const sync = adapter();
    startFirstLoadGate(document.getElementById('main'), sync, { onComplete });
    expect(isInitialPullStarted()).toBe(true);
    expect(isFirstLoadGateActive()).toBe(true);
    expect(document.querySelector('[data-testid="first-load-status"]')).toBeTruthy();
    await flush();
    expect(sync.flush).toHaveBeenCalledTimes(1);
    expect(pull.pullAllRemote).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(isInitialPullComplete()).toBe(true);
    expect(isFirstLoadGateActive()).toBe(false);
  });

  it('a partial first pull (errors > 0) does not set complete and leaves the panel in the error state', async () => {
    pull.pullAllRemote.mockResolvedValue({ pulled: 8, errors: 2 });
    const onComplete = vi.fn();
    startFirstLoadGate(document.getElementById('main'), adapter(), { onComplete });
    await flush();
    expect(onComplete).not.toHaveBeenCalled();
    expect(isInitialPullComplete()).toBe(false);
    expect(isFirstLoadGateActive()).toBe(true);
    expect(document.querySelector('[data-testid="first-load-error"]').textContent)
      .toBe("Couldn't download your farm data. Try again.");
    expect(document.querySelector('[data-testid="first-load-retry"]')).toBeTruthy();
  });

  it('offline at the start shows the offline error and does not call pullAllRemote', async () => {
    const onComplete = vi.fn();
    startFirstLoadGate(document.getElementById('main'), adapter({ isOnline: vi.fn(async () => false) }), { onComplete });
    await flush();
    expect(pull.pullAllRemote).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(isInitialPullComplete()).toBe(false);
    expect(document.querySelector('[data-testid="first-load-error"]').textContent)
      .toBe("Can't download your farm data. Check your connection and try again.");
  });

  it('Retry after a failed pull runs pullAllRemote again and completes on success', async () => {
    pull.pullAllRemote
      .mockResolvedValueOnce({ pulled: 3, errors: 1 })
      .mockResolvedValueOnce({ pulled: 20, errors: 0 });
    const onComplete = vi.fn();
    startFirstLoadGate(document.getElementById('main'), adapter(), { onComplete });
    await flush();
    expect(onComplete).not.toHaveBeenCalled();
    document.querySelector('[data-testid="first-load-retry"]').click();
    await flush();
    expect(pull.pullAllRemote).toHaveBeenCalledTimes(2);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(isInitialPullComplete()).toBe(true);
  });

  it('dispose() / disposeFirstLoadGate() clears the 10 s timer so it does not fire on a detached node', async () => {
    vi.useFakeTimers();
    try {
      pull.pullAllRemote.mockImplementation(() => new Promise(() => {}));
      startFirstLoadGate(document.getElementById('main'), adapter());
      await flush();
      const slow = document.querySelector('[data-testid="first-load-slow"]');
      expect(slow.style.display).toBe('none');
      disposeFirstLoadGate();
      vi.advanceTimersByTime(FIRST_LOAD_SLOW_MS + 100);
      expect(slow.style.display).toBe('none');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('first-load panel dispose', () => {
  beforeEach(() => {
    setLocale('en', en);
    document.body.innerHTML = '<main id="main"></main>';
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('panel.dispose() prevents the slow line from appearing after 10 s', () => {
    const main = document.getElementById('main');
    const panel = renderFirstLoadPanel(main);
    panel.showLoading();
    const slow = main.querySelector('[data-testid="first-load-slow"]');
    panel.dispose();
    vi.advanceTimersByTime(FIRST_LOAD_SLOW_MS + 100);
    expect(slow.style.display).toBe('none');
  });
});
