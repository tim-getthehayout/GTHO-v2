/**
 * @file Map To resets to today on a new tab and after the login screen.
 * Brief session_briefs/NUTRIENT_FLOW_RANGE_DEFAULT_2026-12-28.md §5 and §7.
 * Placeholder farm only. Run under UTC and America/New_York.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import '../../src/calcs/map-heat.js';
import '../../src/calcs/bale-grazed.js';
import '../../src/calcs/imported-fertility.js';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import { defaultMapWindow } from '../../src/calcs/map-heat.js';
import { setMapIntent } from '../../src/features/map/intent.js';
import { renderFarmMapScreen, unmountFarmMap } from '../../src/features/map/index.js';
import {
  currentMapRange, setCustomMapRange, clearMapHeatPrefs, RANGE_KEY, SESSION_END_KEY,
} from '../../src/features/map/heat-state.js';

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-00000000aa01';
const FARM = '00000000-0000-4000-8000-00000000aa02';
const PAD = '00000000-0000-4000-8000-00000000aa03';
const STALE_FROM = '2026-03-01';
const STALE_TO = '2026-12-10';
const PICKED_TO = '2026-06-15';
const square = {
  type: 'Polygon',
  coordinates: [[[-80, 35], [-79.995, 35], [-79.995, 35.005], [-80, 35.005], [-80, 35]]],
};

function seedFarm() {
  _reset();
  _resetMetricsMemo();
  clearMapHeatPrefs();
  sessionStorage.clear();
  add('operations', OperationEntity.create({ id: OP, name: 'Placeholder Farm', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Home' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  add('locations', LocationEntity.create({
    id: PAD, operationId: OP, farmId: FARM, name: 'Pad A', type: 'land', landUse: 'pasture',
    areaHectares: 4, geojson: square,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
}

function saveStaleRange() {
  localStorage.setItem(RANGE_KEY, JSON.stringify({ start: STALE_FROM, end: STALE_TO }));
}

function installLeaflet() {
  const group = () => ({ addTo() { return this; }, clearLayers() {}, getBounds: () => ({ pad: () => ({}) }) });
  window.L = {
    map: () => ({ setView() { return this; }, fitBounds() {}, on() {}, remove() {}, invalidateSize() {} }),
    tileLayer: () => ({ addTo() {} }),
    featureGroup: group,
    geoJSON: () => ({ bindPopup() {}, addTo() { return this; } }),
    divIcon: (o) => o,
    marker: () => ({ addTo() { return this; }, bindPopup() {}, remove() {} }),
    circleMarker: () => ({ addTo() {} }),
    polyline: () => ({ addTo() { return this; }, remove() {} }),
    polygon: () => ({ addTo() { return this; }, remove() {} }),
  };
}

async function mount(layer) {
  const c = document.createElement('div');
  document.body.appendChild(c);
  await renderFarmMapScreen(c);
  if (layer) c.querySelector(`[data-testid="map-layer-${layer}"]`).click();
  return c;
}

function dates(c) {
  return {
    start: c.querySelector('[data-testid="map-range-start"]').value,
    end: c.querySelector('[data-testid="map-range-end"]').value,
    resetDisabled: c.querySelector('[data-testid="map-range-reset"]').disabled,
  };
}

function pick(c, testid, value) {
  const input = c.querySelector(`[data-testid="${testid}"]`);
  input.value = value;
  input.dispatchEvent(new Event('change'));
}

async function remount(c, layer) {
  unmountFarmMap();
  c.remove();
  return mount(layer);
}

beforeEach(() => {
  seedFarm();
  installLeaflet();
  setMapIntent({ mode: 'view' });
  vi.stubGlobal('requestAnimationFrame', (cb) => { cb(); return 1; });
});

afterEach(() => {
  unmountFarmMap();
  delete window.L;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  clearMapHeatPrefs();
  sessionStorage.clear();
});

describe('map To on a new session', () => {
  it('uses a saved From and today when the saved To is from an older build', async () => {
    saveStaleRange();
    const today = getLocalTodayStr();
    const c = await mount('imported');
    expect(c.querySelector('[data-testid="map-layer-imported"]').textContent).toContain('Net Nutrient Flow');
    expect(dates(c)).toEqual({ start: STALE_FROM, end: today, resetDisabled: false });
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(RANGE_KEY))).toEqual({ start: STALE_FROM, end: STALE_TO });
    expect(currentMapRange()).toEqual({ start: STALE_FROM, end: today, isDefault: false });
  });

  it('keeps a To picked in this tab across leaving the map and a reload', async () => {
    saveStaleRange();
    let c = await mount('imported');
    pick(c, 'map-range-end', PICKED_TO);
    expect(dates(c).end).toBe(PICKED_TO);
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBe(PICKED_TO);
    c = await remount(c, 'imported');
    expect(dates(c)).toMatchObject({ start: STALE_FROM, end: PICKED_TO });
    c = await remount(c, 'imported');
    expect(dates(c)).toMatchObject({ start: STALE_FROM, end: PICKED_TO });
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBe(PICKED_TO);
  });

  it('a new tab with the same saved From starts To at today', async () => {
    setCustomMapRange(STALE_FROM, PICKED_TO);
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBe(PICKED_TO);
    sessionStorage.clear();
    const c = await mount('imported');
    expect(dates(c)).toEqual({
      start: STALE_FROM, end: getLocalTodayStr(), resetDisabled: false,
    });
  });

  it('Last 12 months clears the saved From and the session To', async () => {
    setCustomMapRange(STALE_FROM, PICKED_TO);
    const c = await mount('imported');
    expect(c.querySelector('[data-testid="map-range-reset"]').textContent).toBe('Last 12 months');
    expect(dates(c).resetDisabled).toBe(false);
    c.querySelector('[data-testid="map-range-reset"]').click();
    const today = getLocalTodayStr();
    expect(localStorage.getItem(RANGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBeNull();
    expect(dates(c)).toEqual({
      start: defaultMapWindow(today).start, end: today, resetDisabled: true,
    });
    expect(currentMapRange()).toEqual({
      start: defaultMapWindow(today).start, end: today, isDefault: true,
    });
  });

  it('Pasture heat, Bale-grazing top 10 and Bale-grazed use the same reset To', async () => {
    saveStaleRange();
    const today = getLocalTodayStr();
    const c = await mount('normal');
    expect(c.querySelector('[data-testid="map-range"]').hidden).toBe(true);
    for (const layer of ['heat', 'bale', 'bale_fed', 'imported']) {
      c.querySelector(`[data-testid="map-layer-${layer}"]`).click();
      expect(dates(c)).toMatchObject({ start: STALE_FROM, end: today });
    }
    c.querySelector('[data-testid="map-layer-normal"]').click();
    expect(c.querySelector('[data-testid="map-range"]').hidden).toBe(true);
  });

  it('isDefault is true only when From and the session To are both unset', () => {
    const today = getLocalTodayStr();
    expect(currentMapRange().isDefault).toBe(true);
    sessionStorage.setItem(SESSION_END_KEY, PICKED_TO);
    expect(currentMapRange()).toEqual({
      start: defaultMapWindow(today).start, end: PICKED_TO, isDefault: false,
    });
    sessionStorage.removeItem(SESSION_END_KEY);
    saveStaleRange();
    expect(currentMapRange()).toEqual({ start: STALE_FROM, end: today, isDefault: false });
  });
});

describe('login screen clears the session To; a restored session does not', () => {
  const auth = { listener: null, user: null };

  function installBootMocks() {
    vi.doMock('../../src/ui/router.js', () => ({
      route: () => {},
      initRouter: () => {},
      navigate: vi.fn(),
      requireDev: (fn) => fn,
    }));
    vi.doMock('../../src/data/pull-remote.js', () => ({
      pullAllRemote: () => Promise.resolve({ pulled: 0, errors: 0 }),
      pullEntitiesStrict: () => Promise.resolve({ ok: true, error: null, byType: {} }),
      getLastPulledAt: () => Date.now(),
      subscribePullProgress: () => () => {},
      resetPullProgress: () => {},
    }));
    vi.doMock('../../src/data/custom-sync.js', () => ({
      CustomSync: class {
        flush() { return Promise.resolve(); }
        isOnline() { return Promise.resolve(true); }
        getStatus() { return 'sync-ok'; }
      },
    }));
    vi.doMock('../../src/data/store.js', () => ({
      init: () => {},
      setSyncAdapter: () => {},
      getSyncAdapter: () => null,
      getAll: () => [],
      subscribe: () => () => {},
    }));
    vi.doMock('../../src/data/cache-scope.js', () => ({
      enforceCacheScope: () => 'kept',
      noteHydratedOperation: () => {},
    }));
    vi.doMock('../../src/data/one-time-fixes.js', () => ({ closePaddockWindowOrphans: () => {} }));
    vi.doMock('../../src/data/log-flush.js', () => ({ flushLoggerBuffer: () => Promise.resolve() }));
    vi.doMock('../../src/i18n/i18n.js', () => ({
      loadLocale: () => Promise.resolve(),
      t: (key) => key,
    }));
    vi.doMock('../../src/features/auth/session.js', () => ({
      initSession: () => Promise.resolve(auth.user),
      onAuthChange: (callback) => { auth.listener = callback; return () => {}; },
      getUser: () => auth.user,
      login: async (email) => {
        auth.user = { id: 'user-range-signed-in', email };
        return { user: auth.user, error: null };
      },
      logout: async () => { auth.user = null; },
      signup: async () => ({ user: null, error: null, needsConfirmation: false }),
      requestPasswordReset: async () => ({ error: null }),
      updatePassword: async () => ({ user: auth.user, error: null }),
      verifyRecoveryOtp: async () => ({ user: null, error: null }),
      isBotLogin: () => false,
      refuseBotLogin: () => Promise.resolve(),
      wasBotLoginRefused: () => false,
      BOT_LOGIN_REFUSED: 'bot_login_refused',
    }));
    vi.doMock('../../src/features/auth/invite-claim.js', () => ({
      extractInviteToken: () => null,
      clearInviteHash: () => {},
      claimInviteOnArrival: () => Promise.resolve({ outcome: 'already' }),
      claimPendingInviteByEmail: () => Promise.resolve(),
      lookupOperationMembership: () => Promise.resolve({ status: 'member', operationId: OP }),
      isInviteUuid: () => false,
      signupRedirectTo: () => '',
      fetchInvitePreview: () => Promise.resolve(null),
    }));
    vi.doMock('../../src/features/onboarding/index.js', () => ({
      needsOnboarding: () => false,
      renderOnboarding: () => {},
    }));
    vi.doMock('../../src/ui/header.js', () => ({
      renderHeader: () => {},
      refreshSyncIndicator: () => {},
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
      renderReportsScreen: rendererStub, renderReportRoute: () => rendererStub, REPORT_ROUTE_KEYS: [],
    }));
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
    vi.doMock('../../src/calcs/core.js', () => ({}));
    vi.doMock('../../src/calcs/feed-forage.js', () => ({}));
    vi.doMock('../../src/calcs/advanced.js', () => ({}));
    vi.doMock('../../src/calcs/capacity.js', () => ({}));
    vi.doMock('../../src/calcs/survey-bale-ring.js', () => ({}));
  }

  async function bootMain() {
    auth.listener = null;
    vi.resetModules();
    installBootMocks();
    document.body.innerHTML = '<div id="app"></div>';
    window.location.hash = '#/';
    await import('../../src/main.js');
    for (let i = 0; i < 40; i++) await Promise.resolve();
  }

  async function signInFromLoginScreen() {
    const email = document.querySelector('[data-testid="auth-email"]');
    const password = document.querySelector('[data-testid="auth-password"]');
    email.value = 'farmer@example.com';
    password.value = 'placeholder-secret';
    document.querySelector('[data-testid="auth-submit"]').click();
    for (let i = 0; i < 40; i++) await Promise.resolve();
  }

  it('boot with no session shows login, then the map To is today and From stays', async () => {
    saveStaleRange();
    sessionStorage.setItem(SESSION_END_KEY, STALE_TO);
    auth.user = null;
    await bootMain();
    expect(document.querySelector('[data-testid="auth-overlay"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="auth-form"]')).toBeTruthy();
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(RANGE_KEY)).start).toBe(STALE_FROM);
    await signInFromLoginScreen();
    expect(auth.user).toEqual({ id: 'user-range-signed-in', email: 'farmer@example.com' });
    expect(document.querySelector('[data-testid="auth-overlay"]')).toBeNull();
    installLeaflet();
    const c = await mount('imported');
    expect(dates(c)).toEqual({
      start: STALE_FROM, end: getLocalTodayStr(), resetDisabled: false,
    });
  });

  it('a stored session restored on reload keeps the session To through SIGNED_IN', async () => {
    saveStaleRange();
    sessionStorage.setItem(SESSION_END_KEY, STALE_TO);
    auth.user = { id: 'user-range-restored', email: 'farmer@example.com' };
    await bootMain();
    expect(document.querySelector('[data-testid="auth-overlay"]')).toBeNull();
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBe(STALE_TO);
    expect(auth.listener).toBeTypeOf('function');
    await auth.listener(auth.user, 'SIGNED_IN');
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(sessionStorage.getItem(SESSION_END_KEY)).toBe(STALE_TO);
    expect(document.querySelector('[data-testid="auth-overlay"]')).toBeNull();
    installLeaflet();
    const c = await mount('imported');
    expect(dates(c)).toMatchObject({ start: STALE_FROM, end: STALE_TO });
  });
});
