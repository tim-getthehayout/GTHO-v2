/** @file Sync status redraws after automatic pulls and as time passes.
 * Brief session_briefs/SYNC_STALE_AND_WHATS_NEW_2026-12-29.md §5.
 * Behavioral jsdom tests. The desktop strip and the header button both stay under test.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const FIFTEEN_MIN_MS = 15 * 60 * 1000;
const ONE_MIN_MS = 60 * 1000;

const fakeUser = { id: 'user-1', email: 'tim@example.com' };

let pullCalls = 0;
let pullQueue = [];
let holdPulls = false;
let releaseHeldPull = null;
let mockLastPulledAt = null;
let currentAdapter = null;
let latestAdapter = null;
let visibility = 'visible';
let boundListeners = [];
let icons = null;

function shouldStamp(result) {
  if (!result || result.offline || result.discarded) return false;
  const errors = Number(result.errors) || 0;
  const pulled = Number(result.pulled) || 0;
  if (errors > 0 && pulled === 0) return false;
  return pulled > 0 || errors === 0;
}

function setupMocks() {
  vi.doMock('../../src/ui/router.js', () => ({
    route: () => {},
    initRouter: () => {},
    navigate: vi.fn(),
    getRoutes: () => [],
    requireDev: (fn) => fn,
  }));

  vi.doMock('../../src/data/pull-remote.js', () => ({
    pullAllRemote: () => {
      pullCalls += 1;
      const result = pullQueue.length ? pullQueue.shift() : { pulled: 1, errors: 0 };
      const finish = () => {
        if (result?.offline && currentAdapter?.health) currentAdapter.health.status = 'offline';
        if (shouldStamp(result)) mockLastPulledAt = Date.now();
        return result;
      };
      if (holdPulls) {
        holdPulls = false;
        return new Promise((resolve) => {
          releaseHeldPull = () => resolve(finish());
        });
      }
      return Promise.resolve().then(finish);
    },
    pullEntitiesStrict: () => Promise.resolve({ ok: true, error: null, byType: {} }),
    getLastPulledAt: () => mockLastPulledAt,
    subscribePullProgress: () => () => {},
    resetPullProgress: () => {},
  }));

  vi.doMock('../../src/data/custom-sync.js', () => ({
    CustomSync: class {
      constructor() {
        this.health = { status: 'idle', queueLength: 0, deadLetterCount: 0 };
        this.listeners = new Set();
        latestAdapter = this;
      }
      flush() { return Promise.resolve(); }
      isOnline() { return Promise.resolve(true); }
      getStatus() { return this.health.status; }
      getSyncHealth() { return this.health; }
      onStatusChange(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
      }
      emit(status) {
        this.health.status = status;
        for (const fn of this.listeners) fn(this.health);
      }
    },
  }));

  vi.doMock('../../src/data/store.js', () => ({
    init: () => {},
    setSyncAdapter: (adapter) => { currentAdapter = adapter; },
    getSyncAdapter: () => currentAdapter,
    getAll: () => [],
    getById: () => null,
    mergeRemote: () => {},
    isCurrentUserDev: () => false,
    getActiveFarmId: () => null,
    setActiveFarm: () => {},
    add: () => {},
    getOperation: () => null,
    subscribe: () => () => {},
  }));

  vi.doMock('../../src/data/cache-scope.js', () => ({
    enforceCacheScope: () => 'kept',
    noteHydratedOperation: () => {},
  }));

  vi.doMock('../../src/data/one-time-fixes.js', () => ({
    closePaddockWindowOrphans: () => {},
  }));

  vi.doMock('../../src/data/log-flush.js', () => ({
    flushLoggerBuffer: () => Promise.resolve(),
  }));

  vi.doMock('../../src/features/profile/profile-prompt.js', () => ({
    startProfileFollowUps: () => Promise.resolve('none'),
  }));

  vi.doMock('../../src/features/auth/session.js', () => ({
    initSession: () => Promise.resolve(fakeUser),
    onAuthChange: () => {},
    getUser: () => fakeUser,
    logout: () => Promise.resolve(),
    verifyRecoveryOtp: () => Promise.resolve({ user: null, error: null }),
    isBotLogin: () => false,
    refuseBotLogin: () => Promise.resolve(),
    wasBotLoginRefused: () => false,
  }));

  vi.doMock('../../src/features/auth/index.js', () => ({
    renderAuthOverlay: () => {},
    renderChangePassword: () => {},
  }));

  vi.doMock('../../src/features/auth/invite-claim.js', () => ({
    extractInviteToken: () => null,
    clearInviteHash: () => {},
    claimInviteOnArrival: () => Promise.resolve({ outcome: 'already' }),
    claimInviteByToken: () => Promise.resolve({ success: true }),
    claimPendingInviteByEmail: () => Promise.resolve(),
    userHasOperation: () => Promise.resolve(true),
    lookupOperationMembership: () => Promise.resolve({ status: 'member', operationId: 'op-1' }),
  }));

  vi.doMock('../../src/features/onboarding/index.js', () => ({
    needsOnboarding: () => false,
    renderOnboarding: () => {},
  }));

  vi.doMock('../../src/utils/preferences.js', () => ({
    getFieldMode: () => false,
    setFieldMode: () => {},
    migrateUnitSystemFromLocalStorage: () => {},
  }));

  const rendererStub = () => {};
  vi.doMock('../../src/features/dashboard/index.js', () => ({ renderDashboard: rendererStub }));
  vi.doMock('../../src/features/events/index.js', () => ({ renderEventsScreen: rendererStub }));
  vi.doMock('../../src/features/feed/index.js', () => ({ renderFeedScreen: rendererStub, renderFeedBudgetScreen: rendererStub }));
  vi.doMock('../../src/features/milk/index.js', () => ({ renderMilkScreen: rendererStub }));
  vi.doMock('../../src/features/animals/index.js', () => ({ renderAnimalsScreen: rendererStub }));
  vi.doMock('../../src/features/reports/index.js', () => ({
    renderReportsScreen: rendererStub,
    renderReportRoute: () => rendererStub,
    REPORT_ROUTE_KEYS: [],
  }));
  vi.doMock('../../src/features/settings/index.js', () => ({ renderSettingsScreen: rendererStub }));
  vi.doMock('../../src/features/todos/index.js', () => ({ renderTodosScreen: rendererStub, getOpenTodoCount: () => 0 }));
  vi.doMock('../../src/features/surveys/index.js', () => ({ renderSurveysScreen: rendererStub }));
  vi.doMock('../../src/features/field-mode/index.js', () => ({ renderFieldModeHome: rendererStub }));
  vi.doMock('../../src/features/amendments/soil-tests.js', () => ({ renderSoilTestsScreen: rendererStub }));
  vi.doMock('../../src/features/amendments/entry.js', () => ({ renderAmendmentsScreen: rendererStub }));
  vi.doMock('../../src/features/amendments/manure.js', () => ({ renderManureScreen: rendererStub }));
  vi.doMock('../../src/features/amendments/npk-prices.js', () => ({ renderNpkPricesScreen: rendererStub }));
  vi.doMock('../../src/features/harvest/index.js', () => ({ renderHarvestScreen: rendererStub }));
  vi.doMock('../../src/features/feedback/index.js', () => ({ renderFeedbackScreen: rendererStub, getFeedbackBadgeCount: () => 0 }));
  vi.doMock('../../src/features/feed/quality.js', () => ({ renderFeedQualityScreen: rendererStub }));
  vi.doMock('../../src/features/dev-mode/index.js', () => ({
    renderDevHome: rendererStub,
    renderDevModeBadge: () => document.createElement('span'),
  }));
  vi.doMock('../../src/features/dev-mode/audit.js', () => ({ renderEventAudit: rendererStub }));
  vi.doMock('../../src/features/dev-mode/logs.js', () => ({ renderLogsViewer: rendererStub }));
  vi.doMock('../../src/features/dev-mode/schema.js', () => ({ renderSchemaReadout: rendererStub }));

  vi.doMock('../../src/calcs/core.js', () => ({}));
  vi.doMock('../../src/calcs/feed-forage.js', () => ({}));
  vi.doMock('../../src/calcs/advanced.js', () => ({}));
  vi.doMock('../../src/calcs/capacity.js', () => ({}));
  vi.doMock('../../src/calcs/survey-bale-ring.js', () => ({}));
}

function installListenerCapture() {
  boundListeners = [];
  for (const target of [window, document]) {
    const original = target.addEventListener;
    vi.spyOn(target, 'addEventListener').mockImplementation(function (type, listener, options) {
      boundListeners.push(() => target.removeEventListener(type, listener, options));
      return original.call(this, type, listener, options);
    });
  }
}

async function flushMicrotasks() {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

async function settle() {
  await flushMicrotasks();
  await vi.advanceTimersByTimeAsync(0);
  await flushMicrotasks();
}

async function boot() {
  const holding = holdPulls;
  await import('../../src/main.js');
  ({ SYNC_STATE_ICONS: icons } = await import('../../src/ui/sync-indicator.js'));
  for (let i = 0; i < 40; i += 1) {
    await flushMicrotasks();
    const painted = !!(strip() || document.querySelector('[data-testid="first-load-status"]'));
    const pullReady = holding ? typeof releaseHeldPull === 'function' : pullCalls >= 1;
    if (painted && pullReady) {
      if (!holding) await flushMicrotasks();
      return;
    }
    // The first locale import is real async work. setTimeout is not faked, so this waits on the clock.
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error(`boot did not settle pulls=${pullCalls} held=${releaseHeldPull == null} strip=${!!strip()}`);
}

function strip() {
  return document.querySelector('[data-testid="dsk-sync-strip"]');
}

function button() {
  return document.querySelector('[data-testid="header-sync-status"]');
}

function iconPath(node) {
  return node?.querySelector('path')?.getAttribute('d') || '';
}

function visibleText(node) {
  if (!node) return '';
  if (node.getAttribute('data-testid') === 'header-sync-status') return node.getAttribute('aria-label') || '';
  return node.querySelector('.sync-label')?.textContent || '';
}

function expectBoth(state, textCheck) {
  const nodes = [strip(), button()];
  expect(nodes[0]).toBeTruthy();
  expect(nodes[1]).toBeTruthy();
  for (const node of nodes) {
    expect(node.getAttribute('data-sync-state')).toBe(state);
    expect(textCheck(visibleText(node))).toBe(true);
    expect(iconPath(node)).toBe(icons[state]);
  }
  expect(visibleText(strip())).toBe(visibleText(button()));
  expect(button().getAttribute('title')).toBe(visibleText(button()));
}

function expectFresh() {
  expectBoth('sync-ok', (text) => /^Synced · last refresh /.test(text));
}

function expectStale() {
  expectBoth('sync-stale', (text) => text === 'Stale · refresh now');
}

describe('sync status redraws after automatic pulls and over time', () => {
  beforeEach(() => {
    pullCalls = 0;
    pullQueue = [];
    holdPulls = false;
    releaseHeldPull = null;
    currentAdapter = null;
    latestAdapter = null;
    visibility = 'visible';
    icons = null;
    // setTimeout stays real so the locale import can finish. The minute redraw is a setInterval.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    mockLastPulledAt = Date.now() - TWO_HOURS_MS;
    vi.resetModules();
    setupMocks();
    document.body.innerHTML = '<div id="app"></div>';
    window.location.hash = '#/';
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get() { return visibility; },
    });
    installListenerCapture();
  });

  afterEach(() => {
    boundListeners.splice(0).forEach((detach) => detach());
    boundListeners = [];
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    visibility = 'visible';
    delete document.visibilityState;
  });

  it('cached open with a 2-hour-old pull shows last refresh after the boot pull succeeds', async () => {
    pullQueue.push({ pulled: 4, errors: 0 });
    await boot();
    expect(pullCalls).toBe(1);
    expectFresh();
    expect(strip().getAttribute('data-sync-state')).not.toBe('sync-stale');
    expect(iconPath(strip())).not.toBe(icons['sync-stale']);
  });

  it('a visible tab leaves Stale after the visibility pull succeeds', async () => {
    pullQueue.push({ pulled: 0, errors: 2 }, { pulled: 1, errors: 0 });
    await boot();
    expectStale();
    expect(pullCalls).toBe(1);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(pullCalls).toBe(2);
    expectFresh();
  });

  it('coming online leaves Stale after the online pull succeeds', async () => {
    pullQueue.push({ pulled: 0, errors: 3 }, { pulled: 2, errors: 0 });
    await boot();
    expectStale();
    expect(pullCalls).toBe(1);
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(pullCalls).toBe(2);
    expectFresh();
  });

  it('a failed boot pull with nothing pulled stays Stale', async () => {
    const stampedAt = mockLastPulledAt;
    pullQueue.push({ pulled: 0, errors: 1 });
    await boot();
    expect(pullCalls).toBe(1);
    expect(mockLastPulledAt).toBe(stampedAt);
    expectStale();
    expect(strip().getAttribute('data-sync-state')).not.toBe('sync-ok');
  });

  it('an offline pull shows Offline on the strip and the header button', async () => {
    mockLastPulledAt = Date.now();
    pullQueue.push({ offline: true, pulled: 0, errors: 0 });
    await boot();
    expect(pullCalls).toBe(1);
    expectBoth('sync-off', (text) => text === 'Offline');
    expect(iconPath(strip())).toBe(icons['sync-off']);
    expect(iconPath(strip())).not.toBe(icons['sync-ok']);
    expect(strip().getAttribute('data-sync-state')).not.toBe('sync-ok');
  });

  it('a visible page turns Stale after 16 minutes and does not pull to do it', async () => {
    mockLastPulledAt = Date.now();
    pullQueue.push({ pulled: 1, errors: 0 });
    await boot();
    expectFresh();
    const pulls = pullCalls;
    await vi.advanceTimersByTimeAsync(FIFTEEN_MIN_MS);
    expectFresh();
    await vi.advanceTimersByTimeAsync(ONE_MIN_MS);
    expectStale();
    expect(iconPath(strip())).toBe(icons['sync-stale']);
    expect(iconPath(button())).toBe(icons['sync-stale']);
    expect(visibleText(strip())).toBe('Stale · refresh now');
    expect(pullCalls).toBe(pulls);
  });

  it('a hidden page does no timer redraw, and becoming visible re-reads before the pull settles', async () => {
    mockLastPulledAt = Date.now();
    pullQueue.push({ pulled: 1, errors: 0 });
    await boot();
    expectFresh();
    const pulls = pullCalls;
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(FIFTEEN_MIN_MS + ONE_MIN_MS);
    expectFresh();
    expect(pullCalls).toBe(pulls);

    holdPulls = true;
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expectStale();
    await settle();
    expect(pullCalls).toBe(pulls + 1);
    expectStale();
    expect(typeof releaseHeldPull).toBe('function');
    releaseHeldPull();
    await settle();
    expectFresh();
  });

  it('follows the adapter from Syncing back to idle without another pull', async () => {
    mockLastPulledAt = Date.now();
    pullQueue.push({ pulled: 1, errors: 0 });
    await boot();
    expectFresh();
    const pulls = pullCalls;
    latestAdapter.emit('syncing');
    expectBoth('sync-pending', (text) => text === 'Syncing...');
    expect(iconPath(strip())).toBe(icons['sync-pending']);
    expect(iconPath(strip())).not.toBe(icons['sync-ok']);
    expect(pullCalls).toBe(pulls);
    latestAdapter.emit('idle');
    expectFresh();
    expect(pullCalls).toBe(pulls);
  });

  it('the first-load gate shows Refreshing while the pull is in flight and last refresh after it succeeds', async () => {
    mockLastPulledAt = null;
    holdPulls = true;
    await boot();
    expect(document.querySelector('[data-testid="first-load-status"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="first-load-slow"]').style.display).toBe('none');
    expectBoth('sync-pending', (text) => text === 'Refreshing…');
    expect(iconPath(strip())).toBe(icons['sync-pending']);
    expect(pullCalls).toBe(1);
    expect(typeof releaseHeldPull).toBe('function');
    releaseHeldPull();
    await settle();
    expectFresh();
    expect(document.querySelector('[data-testid="first-load-slow"]').style.display).toBe('none');
    expect(visibleText(strip())).not.toBe('Refreshing…');
  });
});
