/** @file OI-0149 — boot-ordering invariant.
 *
 * `showApp()` must register routes + render the header + call
 * `initRouter(content)` BEFORE `adapter.pullAll(...)` resolves. The cold-boot
 * pull is fire-and-forget; first paint is unblocked. Mocks the heavy deps
 * imported by `src/main.js` and dynamically imports it so `boot()` runs.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const events = [];
function record(name, payload) {
  events.push({ name, at: Date.now(), payload });
}

// Adapter.pullAll resolution is gated on this deferred, so the test can
// assert that `route('#/', ...)` and `initRouter(content)` happened before
// the pull actually completed.
let resolvePull;
let pullPending;
function resetPullDeferred() {
  pullPending = new Promise((resolve) => { resolvePull = resolve; });
}

const fakeUser = { id: 'user-1', email: 'tim@example.com' };
// Auth-change listener registered by main.js, and the adapter the store hands out.
let authListener = null;
let currentAdapter = null;
// #648: OI-0149 paint-first tests use a completed first pull (cached open).
// First-load-gate tests set this to null.
let mockLastPulledAt = Date.now();
let mockOnline = true;

function setupMocks() {
  // Router — capture route(...) registrations and the initRouter(content) call.
  vi.doMock('../../src/ui/router.js', () => {
    const routes = {};
    return {
      route: (hash, fn) => { routes[hash] = fn; record('route', { hash, fnName: fn?.name || null }); },
      initRouter: (container) => { record('initRouter', { hasContainer: !!container }); },
      navigate: vi.fn(),
      getRoutes: () => Object.keys(routes),
      requireDev: (fn) => fn,
    };
  });

  // pullAllRemote — block on the test-controlled deferred so we can interleave
  // assertions before the pull settles.
  vi.doMock('../../src/data/pull-remote.js', () => ({
    pullAllRemote: () => {
      record('pullAllRemote.invoked');
      return pullPending.then((result) => {
        record('pullAllRemote.resolved');
        return result;
      });
    },
    pullEntitiesStrict: () => Promise.resolve({ ok: true, error: null, byType: {} }),
    getLastPulledAt: () => mockLastPulledAt,
    subscribePullProgress: () => () => {},
    resetPullProgress: () => {},
  }));

  // CustomSync — its flush() is awaited inside the `.then(() => pullAllRemote())`
  // chain. Resolve immediately so the chain reaches pullAllRemote.
  vi.doMock('../../src/data/custom-sync.js', () => ({
    CustomSync: class {
      flush() { record('syncAdapter.flush'); return Promise.resolve(); }
      isOnline() { return Promise.resolve(mockOnline); }
      getStatus() { return 'sync-ok'; }
    },
  }));

  // Store — no-op the side effects, capture init().
  vi.doMock('../../src/data/store.js', () => ({
    init: () => record('initStore'),
    setSyncAdapter: () => {},
    getSyncAdapter: () => currentAdapter,
    getAll: () => [],
    mergeRemote: () => {},
    isCurrentUserDev: () => false,
    getOperation: () => null,
    subscribe: () => () => {},
  }));

  // #478 cache-scope guard — record the order it runs in.
  vi.doMock('../../src/data/cache-scope.js', () => ({
    enforceCacheScope: (userId, operationId = null) => { record('enforceCacheScope', { userId, operationId }); return 'kept'; },
    noteHydratedOperation: () => {},
  }));

  vi.doMock('../../src/data/one-time-fixes.js', () => ({
    closePaddockWindowOrphans: () => {},
  }));

  vi.doMock('../../src/i18n/i18n.js', () => ({
    loadLocale: () => Promise.resolve(),
    t: (key) => key,
  }));

  vi.doMock('../../src/features/auth/session.js', () => ({
    initSession: () => Promise.resolve(fakeUser),
    onAuthChange: (callback) => { authListener = callback; },
    getUser: () => fakeUser,
    // #437 / #552: boot asks whether the login is a connected assistant.
    isBotLogin: () => false,
    refuseBotLogin: () => Promise.resolve(),
    wasBotLoginRefused: () => false,
  }));

  vi.doMock('../../src/features/auth/index.js', () => ({
    renderAuthOverlay: () => {},
  }));

  vi.doMock('../../src/features/auth/invite-claim.js', () => ({
    extractInviteToken: () => null,
    clearInviteHash: () => {},
    claimInviteByToken: () => Promise.resolve({ success: true }),
    claimPendingInviteByEmail: () => Promise.resolve(),
    userHasOperation: () => Promise.resolve(true),
    lookupOperationMembership: () => Promise.resolve({ status: 'member', operationId: 'op-1' }),
  }));

  vi.doMock('../../src/features/onboarding/index.js', () => ({
    needsOnboarding: () => false,
    renderOnboarding: () => {},
  }));

  vi.doMock('../../src/ui/header.js', () => ({
    renderHeader: () => record('renderHeader'),
    refreshSyncIndicator: () => record('refreshSyncIndicator'),
  }));

  vi.doMock('../../src/utils/preferences.js', () => ({
    getFieldMode: () => false,
    setFieldMode: () => {},
    migrateUnitSystemFromLocalStorage: () => {},
  }));

  // Feature renderers — no-op stubs (route registration just needs the symbol).
  const rendererStub = () => {};
  vi.doMock('../../src/features/dashboard/index.js', () => ({ renderDashboard: rendererStub }));
  vi.doMock('../../src/features/events/index.js', () => ({ renderEventsScreen: rendererStub }));
  // OI-0265 Rd1: main.js no longer routes renderLocationsScreen (#/locations redirects to the List view).
  vi.doMock('../../src/features/feed/index.js', () => ({ renderFeedScreen: rendererStub, renderFeedBudgetScreen: rendererStub }));
  vi.doMock('../../src/features/milk/index.js', () => ({ renderMilkScreen: rendererStub })); // #449
  vi.doMock('../../src/features/animals/index.js', () => ({ renderAnimalsScreen: rendererStub }));
  vi.doMock('../../src/features/reports/index.js', () => ({ renderReportsScreen: rendererStub, renderReportRoute: () => rendererStub, REPORT_ROUTE_KEYS: [] }));
  vi.doMock('../../src/features/settings/index.js', () => ({ renderSettingsScreen: rendererStub }));
  vi.doMock('../../src/features/todos/index.js', () => ({ renderTodosScreen: rendererStub }));
  vi.doMock('../../src/features/surveys/index.js', () => ({ renderSurveysScreen: rendererStub }));
  vi.doMock('../../src/features/field-mode/index.js', () => ({ renderFieldModeHome: rendererStub }));
  vi.doMock('../../src/features/amendments/soil-tests.js', () => ({ renderSoilTestsScreen: rendererStub }));
  vi.doMock('../../src/features/amendments/entry.js', () => ({ renderAmendmentsScreen: rendererStub }));
  vi.doMock('../../src/features/amendments/manure.js', () => ({ renderManureScreen: rendererStub }));
  vi.doMock('../../src/features/amendments/npk-prices.js', () => ({ renderNpkPricesScreen: rendererStub }));
  vi.doMock('../../src/features/harvest/index.js', () => ({ renderHarvestScreen: rendererStub }));
  vi.doMock('../../src/features/feedback/index.js', () => ({ renderFeedbackScreen: rendererStub }));
  vi.doMock('../../src/features/feed/quality.js', () => ({ renderFeedQualityScreen: rendererStub }));
  vi.doMock('../../src/features/dev-mode/index.js', () => ({ renderDevHome: rendererStub }));
  vi.doMock('../../src/features/dev-mode/audit.js', () => ({ renderEventAudit: rendererStub }));
  vi.doMock('../../src/features/dev-mode/logs.js', () => ({ renderLogsViewer: rendererStub }));
  vi.doMock('../../src/features/dev-mode/schema.js', () => ({ renderSchemaReadout: rendererStub }));

  // Calc registries — side-effect imports; safe to no-op.
  vi.doMock('../../src/calcs/core.js', () => ({}));
  vi.doMock('../../src/calcs/feed-forage.js', () => ({}));
  vi.doMock('../../src/calcs/advanced.js', () => ({}));
  vi.doMock('../../src/calcs/capacity.js', () => ({}));
  vi.doMock('../../src/calcs/survey-bale-ring.js', () => ({}));
}

describe('main.js boot ordering — OI-0149', () => {
  beforeEach(() => {
    events.length = 0;
    mockLastPulledAt = Date.now();
    mockOnline = true;
    resetPullDeferred();
    vi.resetModules();
    setupMocks();
    // Fresh #app element so renderHeader/initRouter have somewhere to write.
    document.body.innerHTML = '<div id="app"></div>';
    window.location.hash = '#/';
    try { localStorage.clear(); } catch { /* jsdom */ }
  });

  it('registers route("#/", renderDashboard) and calls initRouter(content) BEFORE adapter.pullAll(...) resolves', async () => {
    // Dynamically import main.js — boot() runs synchronously at module bottom.
    await import('../../src/main.js');

    // Drain the microtask queue so boot() reaches its post-auth showApp(app)
    // call and showApp finishes synchronously (now non-async per OI-0149).
    for (let i = 0; i < 30; i++) await Promise.resolve();

    // BEFORE we resolve the pull, the route map and initRouter must already
    // be in place. This is the load-bearing assertion: paint precedes pull.
    const routeNames = events.filter(e => e.name === 'route').map(e => e.payload.hash);
    expect(routeNames).toContain('#/');
    expect(events.find(e => e.name === 'initRouter')).toBeTruthy();

    // pullAllRemote was invoked but has NOT yet resolved.
    expect(events.find(e => e.name === 'pullAllRemote.invoked')).toBeTruthy();
    expect(events.find(e => e.name === 'pullAllRemote.resolved')).toBeFalsy();

    // Indices: every route(...) AND initRouter must come before
    // pullAllRemote.resolved in the event log.
    const idxRouteRoot = events.findIndex(e => e.name === 'route' && e.payload.hash === '#/');
    const idxInitRouter = events.findIndex(e => e.name === 'initRouter');
    const idxPullInvoked = events.findIndex(e => e.name === 'pullAllRemote.invoked');
    expect(idxRouteRoot).toBeGreaterThanOrEqual(0);
    expect(idxInitRouter).toBeGreaterThan(idxRouteRoot);
    expect(idxPullInvoked).toBeGreaterThan(idxInitRouter);

    // Now release the pull and confirm it resolves cleanly without altering
    // the prior ordering.
    resolvePull({ pulled: 0, errors: 0 });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    const idxPullResolved = events.findIndex(e => e.name === 'pullAllRemote.resolved');
    expect(idxPullResolved).toBeGreaterThan(idxInitRouter);
  });

  it('renderHeader runs before initRouter (header in place before first paint of route content)', async () => {
    await import('../../src/main.js');
    for (let i = 0; i < 30; i++) await Promise.resolve();

    const idxHeader = events.findIndex(e => e.name === 'renderHeader');
    const idxInitRouter = events.findIndex(e => e.name === 'initRouter');
    expect(idxHeader).toBeGreaterThanOrEqual(0);
    expect(idxInitRouter).toBeGreaterThan(idxHeader);

    resolvePull({ pulled: 0, errors: 0 });
  });

  it('flushes the current adapter when the session comes back (SIGNED_IN / TOKEN_REFRESHED), never a captured one', async () => {
    authListener = null; currentAdapter = null;
    await import('../../src/main.js');
    for (let i = 0; i < 30; i++) await Promise.resolve();
    expect(authListener).toBeTypeOf('function');
    const first = { flush: vi.fn(() => Promise.resolve()) };
    const second = { flush: vi.fn(() => Promise.resolve()) };
    currentAdapter = first;
    authListener(fakeUser, 'TOKEN_REFRESHED');
    expect(first.flush).toHaveBeenCalledTimes(1);
    currentAdapter = second;
    authListener(fakeUser, 'SIGNED_IN');
    expect(second.flush).toHaveBeenCalledTimes(1);
    expect(first.flush).toHaveBeenCalledTimes(1);
    authListener(null, 'SIGNED_OUT');
    expect(second.flush).toHaveBeenCalledTimes(1);
    currentAdapter = null;
    resolvePull({ pulled: 0, errors: 0 });
  });

  it('#478: the cache-scope guard runs before the store hydrates, with the confirmed operation', async () => {
    await import('../../src/main.js');
    for (let i = 0; i < 30; i++) await Promise.resolve();
    const idxGuard = events.findIndex(e => e.name === 'enforceCacheScope');
    expect(events[idxGuard].payload).toEqual({ userId: 'user-1', operationId: 'op-1' });
    expect(events.findIndex(e => e.name === 'initStore')).toBeGreaterThan(idxGuard);
    resolvePull({ pulled: 0, errors: 0 });
  });

  it('#478: on SIGNED_IN the guard runs before the queue flushes, and the new account\'s paint pulls again', async () => {
    authListener = null; currentAdapter = null;
    await import('../../src/main.js');
    for (let i = 0; i < 30; i++) await Promise.resolve();
    const adapter = { flush: vi.fn(() => { record('currentAdapter.flush'); return Promise.resolve(); }) };
    currentAdapter = adapter;
    events.length = 0;
    await authListener({ id: 'user-2', email: 'b@example.com' }, 'SIGNED_IN');
    for (let i = 0; i < 30; i++) await Promise.resolve();
    const idxGuard = events.findIndex(e => e.name === 'enforceCacheScope' && e.payload.userId === 'user-2');
    const idxFlush = events.findIndex(e => e.name === 'currentAdapter.flush');
    expect(idxGuard).toBeGreaterThanOrEqual(0);
    expect(idxFlush).toBeGreaterThan(idxGuard);
    expect(events.filter(e => e.name === 'pullAllRemote.invoked').length).toBeGreaterThanOrEqual(1);
    currentAdapter = null;
    resolvePull({ pulled: 0, errors: 0 });
  });

  it('#648: a cached open (lastPulledAt set) still paints the router before the pull resolves', async () => {
    mockLastPulledAt = Date.now();
    await import('../../src/main.js');
    for (let i = 0; i < 30; i++) await Promise.resolve();
    expect(events.find(e => e.name === 'initRouter')).toBeTruthy();
    expect(events.find(e => e.name === 'pullAllRemote.invoked')).toBeTruthy();
    expect(events.find(e => e.name === 'pullAllRemote.resolved')).toBeFalsy();
    expect(document.querySelector('[data-testid="first-load-status"]')).toBeNull();
    resolvePull({ pulled: 0, errors: 0 });
  });

  it('#648: a new device shows the first-load gate and does not initRouter until the pull succeeds', async () => {
    mockLastPulledAt = null;
    await import('../../src/main.js');
    for (let i = 0; i < 40; i++) await Promise.resolve();

    expect(events.find(e => e.name === 'renderHeader')).toBeTruthy();
    expect(events.find(e => e.name === 'initRouter')).toBeFalsy();
    expect(events.find(e => e.name === 'route')).toBeFalsy();
    expect(document.querySelector('[data-testid="first-load-status"]')).toBeTruthy();
    expect(events.find(e => e.name === 'pullAllRemote.invoked')).toBeTruthy();
    expect(events.find(e => e.name === 'pullAllRemote.resolved')).toBeFalsy();

    resolvePull({ pulled: 10, errors: 0 });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(events.find(e => e.name === 'pullAllRemote.resolved')).toBeTruthy();
    expect(events.find(e => e.name === 'initRouter')).toBeTruthy();
    expect(events.filter(e => e.name === 'route').map(e => e.payload.hash)).toContain('#/');
  });

  it('#648: a failed first pull stays on the gate with Retry and never mounts the router', async () => {
    mockLastPulledAt = null;
    await import('../../src/main.js');
    for (let i = 0; i < 40; i++) await Promise.resolve();
    resolvePull({ pulled: 2, errors: 3 });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(events.find(e => e.name === 'initRouter')).toBeFalsy();
    expect(document.querySelector('[data-testid="first-load-retry"]')).toBeTruthy();
  });

  it('#648: offline before the first pull shows the offline error, not an empty farm', async () => {
    mockLastPulledAt = null;
    mockOnline = false;
    await import('../../src/main.js');
    for (let i = 0; i < 40; i++) await Promise.resolve();
    expect(events.find(e => e.name === 'initRouter')).toBeFalsy();
    expect(document.querySelector('[data-testid="first-load-status"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="first-load-retry"]')).toBeTruthy();
    // Offline is detected before pullAllRemote is awaited.
    resolvePull({ pulled: 0, errors: 0, offline: true });
  });

  it('#648 showApp disposes any previous first-load gate', async () => {
    const firstLoad = await import('../../src/features/auth/first-load.js');
    const spy = vi.spyOn(firstLoad, 'disposeFirstLoadGate');
    await import('../../src/main.js');
    for (let i = 0; i < 30; i++) await Promise.resolve();
    expect(spy).toHaveBeenCalled();
    resolvePull({ pulled: 0, errors: 0 });
    spy.mockRestore();
  });
});
