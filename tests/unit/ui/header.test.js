/** @file OI-0153 — header [DEV] chip is updated in place via a stable
 * `updateDevChip(container)` callback registered against `operationMembers`,
 * not by re-invoking `renderHeader(container)`.
 *
 * The pre-OI-0153 callback (`clear(container); renderHeader(container);`)
 * wiped the entire app shell, including the `<main>` content area built
 * by `initRouter(content)` — leaving every route blank after the boot
 * pull's notify settled. This test fixes that contract: notify cycles
 * mutate only the chip; sibling DOM under `container` is preserved.
 */
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import {
  _reset,
  add,
  getAll,
  mergeRemote,
} from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as FarmSettingEntity from '../../../src/entities/farm-setting.js';
import * as MemberEntity from '../../../src/entities/operation-member.js';

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const TIM = '00000000-0000-0000-0000-0000000000c2';

vi.mock('../../../src/features/auth/session.js', () => ({
  getUser: vi.fn(),
  logout: vi.fn(),
}));

import { getUser } from '../../../src/features/auth/session.js';

beforeAll(() => setLocale('en', enLocale));

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  window.location.hash = '';
  getUser.mockReset();
  getUser.mockReturnValue({ id: TIM, email: 'tim@example.com' });

  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
});

function flagDev(userId, isDev) {
  add('operationMembers', MemberEntity.create({
    operationId: OP, userId, displayName: 'X', email: 'x@y.com', role: 'owner', isDev,
  }), MemberEntity.validate, MemberEntity.toSupabaseShape, 'operation_members');
}

// Flip is_dev on Tim's existing operation_members row by merging a remote
// version of the same row with a newer updatedAt + the new isDev value.
// This triggers `notify('operationMembers')` exactly the way a Supabase
// pull would.
async function flipIsDev(nextIsDev) {
  const member = getAll('operationMembers').find(m => m.userId === TIM);
  expect(member).toBeTruthy();
  mergeRemote('operationMembers', [{
    ...member,
    isDev: nextIsDev,
    updatedAt: new Date(Date.now() + 60_000).toISOString(),
  }]);
  // OI-0151 microtask-coalesced drain runs on the next microtask.
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('OI-0153 — header dev-chip updates in place; <main> sibling preserved', () => {
  it('toggling is_dev mutates only the chip; renderHeader is not re-invoked', async () => {
    flagDev(TIM, false);

    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    app.id = 'app';
    document.body.appendChild(app);
    renderHeader(app);

    // Simulate main.js's boot order: content <main> is appended under `app`
    // AFTER renderHeader runs. This is the element OI-0153 protects.
    const mainEl = document.createElement('main');
    mainEl.setAttribute('data-testid', 'app-main');
    mainEl.className = 'app-content';
    mainEl.textContent = 'Dashboard content (built by initRouter)';
    app.appendChild(mainEl);

    // Capture identity of header-built children so we can assert renderHeader
    // did NOT rebuild them on the operationMembers notify.
    const originalSidebar = app.querySelector('[data-testid="dsk-sidebar"]');
    const originalHeader = app.querySelector('[data-testid="app-header"]');
    const originalBottomNav = app.querySelector('[data-testid="bottom-nav"]');
    const originalAnchor = app.querySelector('[data-testid="header-dev-chip-anchor"]');
    expect(originalSidebar).toBeTruthy();
    expect(originalHeader).toBeTruthy();
    expect(originalBottomNav).toBeTruthy();
    expect(originalAnchor).toBeTruthy();

    // Pre-flip: non-dev → no chip; <main> present.
    expect(app.querySelector('[data-testid="header-dev-mode-chip"]')).toBeFalsy();
    expect(app.querySelector('[data-testid="app-main"]')).toBe(mainEl);
    expect(mainEl.textContent).toBe('Dashboard content (built by initRouter)');

    // Flip is_dev: false → true. Chip should appear; nothing else changes.
    await flipIsDev(true);

    expect(app.querySelector('[data-testid="header-dev-mode-chip"]')).toBeTruthy();
    // Identity-stable assertions: header / sidebar / bottom-nav / anchor and
    // most importantly the <main> element are the same node references they
    // were before. If renderHeader had been re-invoked, container would have
    // been cleared and these would be different nodes (or, in the case of
    // <main>, gone entirely because renderHeader doesn't build <main>).
    expect(app.querySelector('[data-testid="dsk-sidebar"]')).toBe(originalSidebar);
    expect(app.querySelector('[data-testid="app-header"]')).toBe(originalHeader);
    expect(app.querySelector('[data-testid="bottom-nav"]')).toBe(originalBottomNav);
    expect(app.querySelector('[data-testid="header-dev-chip-anchor"]')).toBe(originalAnchor);
    expect(app.querySelector('[data-testid="app-main"]')).toBe(mainEl);
    expect(mainEl.textContent).toBe('Dashboard content (built by initRouter)');

    // Flip is_dev: true → false. Chip should disappear; everything else stays.
    await flipIsDev(false);

    expect(app.querySelector('[data-testid="header-dev-mode-chip"]')).toBeFalsy();
    expect(app.querySelector('[data-testid="dsk-sidebar"]')).toBe(originalSidebar);
    expect(app.querySelector('[data-testid="app-main"]')).toBe(mainEl);
    expect(mainEl.textContent).toBe('Dashboard content (built by initRouter)');
  });

  it('chip newly inserted (false → true) lands inside the header-right anchor', async () => {
    flagDev(TIM, false);

    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);

    expect(app.querySelector('[data-testid="header-dev-mode-chip"]')).toBeFalsy();

    await flipIsDev(true);

    const chip = app.querySelector('[data-testid="header-dev-mode-chip"]');
    expect(chip).toBeTruthy();
    const anchor = app.querySelector('[data-testid="header-dev-chip-anchor"]');
    expect(anchor.contains(chip)).toBe(true);
    // OI-0153 places the chip leftmost inside the anchor (matching the build
    // path order: chip → sync → build stamp → field mode → user menu).
    expect(anchor.firstElementChild).toBe(chip);
  });

  it('initial dev-true render carries the chip-anchor testid on the parent (OI-0153 contract)', async () => {
    flagDev(TIM, true);

    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);

    // Anchor exists, chip is inside it.
    const anchor = app.querySelector('[data-testid="header-dev-chip-anchor"]');
    const chip = app.querySelector('[data-testid="header-dev-mode-chip"]');
    expect(anchor).toBeTruthy();
    expect(chip).toBeTruthy();
    expect(anchor.contains(chip)).toBe(true);
  });
});

describe('header build stamp', () => {
  it('uses the same label the login overlay shows', async () => {
    flagDev(TIM, false);

    const { renderHeader } = await import('../../../src/ui/header.js');
    const { buildStampLabel } = await import('../../../src/ui/build-stamp.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);

    const stamp = app.querySelector('[data-testid="header-build-stamp"]');
    expect(stamp).toBeTruthy();
    expect(stamp.classList.contains('header-build-stamp')).toBe(true);
    const full = stamp.querySelector('.header-build-stamp-full');
    expect(full.textContent).toBe(buildStampLabel());
    expect(full.textContent).toMatch(/^b\d{4}-\d{2}-\d{2}\.\d{4}-[0-9a-f]+$/);
  });
});

describe('OI-0154 — sidebar + bottom-nav active-class follows hashchange', () => {
  it('initial mount at #/: Dashboard sidebar item has the active class', async () => {
    flagDev(TIM, false);
    window.location.hash = '#/';

    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);

    const dashboardItem = app.querySelector('[data-testid="nav-dashboard"]');
    const animalsItem = app.querySelector('[data-testid="nav-animals"]');
    expect(dashboardItem).toBeTruthy();
    expect(animalsItem).toBeTruthy();
    expect(dashboardItem.classList.contains('active')).toBe(true);
    expect(animalsItem.classList.contains('active')).toBe(false);
  });

  it('hashchange to #/animals moves the active class from Dashboard to Animals; chrome is not rebuilt', async () => {
    flagDev(TIM, false);
    window.location.hash = '#/';

    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);

    // Capture identity of structural elements so we can assert renderHeader
    // did NOT rebuild them on the hashchange.
    const originalSidebar = app.querySelector('[data-testid="dsk-sidebar"]');
    const originalHeader = app.querySelector('[data-testid="app-header"]');
    const originalBottomNav = app.querySelector('[data-testid="bottom-nav"]');
    const dashboardItem = app.querySelector('[data-testid="nav-dashboard"]');
    const animalsItem = app.querySelector('[data-testid="nav-animals"]');
    expect(dashboardItem.classList.contains('active')).toBe(true);

    // Simulate navigation. Assigning location.hash triggers hashchange in
    // jsdom for browsers that support it; dispatching the event explicitly
    // is the deterministic path for the test.
    window.location.hash = '#/animals';
    window.dispatchEvent(new HashChangeEvent('hashchange'));

    expect(dashboardItem.classList.contains('active')).toBe(false);
    expect(animalsItem.classList.contains('active')).toBe(true);

    // Identity-stable assertions: the chrome stays put. If renderHeader had
    // been re-invoked the references below would no longer match.
    expect(app.querySelector('[data-testid="dsk-sidebar"]')).toBe(originalSidebar);
    expect(app.querySelector('[data-testid="app-header"]')).toBe(originalHeader);
    expect(app.querySelector('[data-testid="bottom-nav"]')).toBe(originalBottomNav);
    // The same dashboard / animals nodes are still in the DOM (mutated, not
    // replaced) — toggle, not rebuild.
    expect(app.querySelector('[data-testid="nav-dashboard"]')).toBe(dashboardItem);
    expect(app.querySelector('[data-testid="nav-animals"]')).toBe(animalsItem);
  });

  it('hashchange across three routes moves the active class correctly each time', async () => {
    flagDev(TIM, false);
    window.location.hash = '#/';

    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);

    const navigateTo = (h) => {
      window.location.hash = h;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    };
    const isActive = (testid) => {
      const el = app.querySelector(`[data-testid="${testid}"]`);
      return el ? el.classList.contains('active') : false;
    };

    expect(isActive('nav-dashboard')).toBe(true);

    navigateTo('#/animals');
    expect(isActive('nav-dashboard')).toBe(false);
    expect(isActive('nav-animals')).toBe(true);
    expect(isActive('nav-settings')).toBe(false);

    navigateTo('#/settings');
    expect(isActive('nav-dashboard')).toBe(false);
    expect(isActive('nav-animals')).toBe(false);
    expect(isActive('nav-settings')).toBe(true);

    navigateTo('#/');
    expect(isActive('nav-dashboard')).toBe(true);
    expect(isActive('nav-settings')).toBe(false);
  });

  it('bottom-nav items toggle their active class on hashchange (DOM contract; CSS hookup deferred)', async () => {
    flagDev(TIM, false);
    window.location.hash = '#/';

    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);

    const home = app.querySelector('[data-testid="bnav-home"]');
    const animals = app.querySelector('[data-testid="bnav-animals"]');
    expect(home).toBeTruthy();
    expect(animals).toBeTruthy();
    expect(home.classList.contains('active')).toBe(true);
    expect(animals.classList.contains('active')).toBe(false);

    window.location.hash = '#/animals';
    window.dispatchEvent(new HashChangeEvent('hashchange'));

    expect(home.classList.contains('active')).toBe(false);
    expect(animals.classList.contains('active')).toBe(true);
  });

  it('every sidebar + bottom-nav item carries data-href equal to its route hash (OI-0154 contract)', async () => {
    flagDev(TIM, false);
    window.location.hash = '#/';

    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);

    // Sidebar — covers the main routes the desktop sidebar exposes.
    const expected = {
      'nav-dashboard': '#/',
      'nav-animals': '#/animals',
      'nav-events': '#/events',
      'nav-feed': '#/feed',
      'nav-feed-budget': '#/feed-budget',
      'nav-todos': '#/todos',
      'nav-reports': '#/reports',
      'nav-settings': '#/settings',
      'nav-feedback': '#/feedback',
    };
    for (const [testid, href] of Object.entries(expected)) {
      const item = app.querySelector(`[data-testid="${testid}"]`);
      expect(item, `sidebar item ${testid} should be present`).toBeTruthy();
      expect(item.getAttribute('data-href'), `sidebar item ${testid} should have data-href`).toBe(href);
    }

    // Bottom nav — covers the 5 mobile-bar route links + bnav-more (Reports hub Phase 0: More replaces Settings).
    const bnav = {
      'bnav-home': '#/',
      'bnav-animals': '#/animals',
      'bnav-todos': '#/todos',
      'bnav-events': '#/events',
      'bnav-feed': '#/feed',
    };
    for (const [testid, href] of Object.entries(bnav)) {
      const item = app.querySelector(`[data-testid="${testid}"]`);
      expect(item, `bottom-nav item ${testid} should be present`).toBeTruthy();
      expect(item.getAttribute('data-href'), `bottom-nav item ${testid} should have data-href`).toBe(href);
    }

    // OI-0265 Nv1: the standalone Locations menu item is retired everywhere.
    expect(app.querySelector('[data-testid="nav-locations"]')).toBeNull();
    expect(app.querySelector('[data-testid="bnav-locations"]')).toBeNull();
    expect(app.querySelector('[data-href="#/locations"]')).toBeNull();
  });
});


describe('nav active state — feed vs feedback and root / sub-routes', () => {
  async function mountAt(hash) {
    window.location.hash = hash;
    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    app.id = 'app';
    document.body.appendChild(app);
    renderHeader(app);
    return app;
  }

  function isActive(app, testid) {
    const el = app.querySelector(`[data-testid="${testid}"]`);
    expect(el, `${testid} should be present`).toBeTruthy();
    return el.classList.contains('active');
  }

  function navigateTo(hash) {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }

  it('on #/feedback only Feedback is active; Feed is not', async () => {
    flagDev(TIM, false);
    const app = await mountAt('#/feedback');
    expect(isActive(app, 'nav-feedback')).toBe(true);
    expect(isActive(app, 'nav-feed')).toBe(false);
    expect(isActive(app, 'nav-dashboard')).toBe(false);
  });

  it('on #/feed only Feed is active; Feedback is not', async () => {
    flagDev(TIM, false);
    const app = await mountAt('#/feed');
    expect(isActive(app, 'nav-feed')).toBe(true);
    expect(isActive(app, 'nav-feedback')).toBe(false);
  });

  it('exact #/ activates only Dashboard; #/feed/... still highlights Feed', async () => {
    flagDev(TIM, false);
    const app = await mountAt('#/');
    expect(isActive(app, 'nav-dashboard')).toBe(true);
    expect(isActive(app, 'nav-feed')).toBe(false);
    expect(isActive(app, 'nav-feedback')).toBe(false);

    navigateTo('#/feed/inventory');
    expect(isActive(app, 'nav-feed')).toBe(true);
    expect(isActive(app, 'nav-feedback')).toBe(false);
    expect(isActive(app, 'nav-dashboard')).toBe(false);
  });

  it('hashchange sync agrees with initial render for feed and feedback', async () => {
    flagDev(TIM, false);
    const app = await mountAt('#/');
    expect(isActive(app, 'nav-dashboard')).toBe(true);

    navigateTo('#/feed');
    expect(isActive(app, 'nav-feed')).toBe(true);
    expect(isActive(app, 'nav-feedback')).toBe(false);
    expect(app.querySelector('[data-testid="bnav-feed"]').classList.contains('active')).toBe(true);

    navigateTo('#/feedback');
    expect(isActive(app, 'nav-feedback')).toBe(true);
    expect(isActive(app, 'nav-feed')).toBe(false);
    expect(app.querySelector('[data-testid="bnav-feed"]').classList.contains('active')).toBe(false);

    navigateTo('#/feed?tab=hay');
    expect(isActive(app, 'nav-feed')).toBe(true);
    expect(isActive(app, 'nav-feedback')).toBe(false);
  });
});


/* ───────── OI-0317: theme control (Light / Dark / Match device) ───────── */
describe('OI-0317 header theme control', () => {
  const q = (id) => document.querySelector('[data-testid="' + id + '"]');
  let theme;
  async function mount() {
    theme = await import('../../../src/utils/theme.js');
    theme._resetThemeForTests();
    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    app.id = 'app';
    document.body.appendChild(app);
    renderHeader(app);
    const mainEl = document.createElement('main');
    mainEl.setAttribute('data-testid', 'app-main');
    app.appendChild(mainEl);
    return { app, mainEl };
  }
  beforeEach(() => {
    window.matchMedia = (query) => ({ media: query, matches: false, addEventListener() {}, removeEventListener() {} });
  });

  it('sits between the Field pill and the avatar with its label, popup role and Match device by default', async () => {
    await mount();
    const btn = q('header-theme-btn');
    expect(btn).toBeTruthy();
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('aria-label')).toBe('Theme: Match device');
    expect(btn.getAttribute('aria-haspopup')).toBe('menu');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.querySelector('svg[data-theme-icon="system"]')).toBeTruthy();
    expect(btn.previousElementSibling.getAttribute('data-testid')).toBe('header-field-mode-toggle');
    expect(btn.nextElementSibling.getAttribute('data-testid')).toBe('header-user-menu');
  });

  it('opens a three-row menu; the check mark and aria-checked follow the stored choice', async () => {
    localStorage.setItem('gtho_theme', 'dark');
    await mount();
    const btn = q('header-theme-btn');
    expect(btn.getAttribute('aria-label')).toBe('Theme: Dark');
    btn.click();
    const menu = q('theme-menu');
    expect(menu.getAttribute('role')).toBe('menu');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const rows = [...menu.querySelectorAll('[role="menuitemradio"]')];
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['theme-option-light', 'theme-option-dark', 'theme-option-system']);
    expect(rows.map((r) => r.textContent)).toEqual(['Light', 'Dark\u2713', 'Match device']);
    expect(rows.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(document.activeElement).toBe(q('theme-option-dark'));
    expect(menu.textContent.startsWith('Theme')).toBe(true);
  });

  it('choosing a row stores and applies it, closes the menu and updates the icon in place (no header rebuild)', async () => {
    const { app, mainEl } = await mount();
    const header = app.querySelector('[data-testid="app-header"]');
    const btn = q('header-theme-btn');
    btn.click();
    q('theme-option-dark').click();
    expect(localStorage.getItem('gtho_theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(q('theme-menu')).toBeNull();
    expect(q('theme-menu-backdrop')).toBeNull();
    expect(q('header-theme-btn')).toBe(btn);
    expect(app.querySelector('[data-testid="app-header"]')).toBe(header);
    expect(mainEl.isConnected).toBe(true);
    expect(btn.getAttribute('aria-label')).toBe('Theme: Dark');
    expect(btn.querySelector('svg[data-theme-icon="dark"]')).toBeTruthy();
    expect(document.activeElement).toBe(btn);
  });

  it('a choice made elsewhere (another tab, setThemeChoice) updates the button in place', async () => {
    await mount();
    theme.setThemeChoice('light');
    expect(q('header-theme-btn').getAttribute('aria-label')).toBe('Theme: Light');
    expect(q('header-theme-btn').querySelector('svg[data-theme-icon="light"]')).toBeTruthy();
  });

  it('keyboard: arrows move, Escape closes and returns focus to the button', async () => {
    await mount();
    const btn = q('header-theme-btn');
    btn.click();
    const menu = q('theme-menu');
    const key = (k) => menu.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    expect(document.activeElement).toBe(q('theme-option-system'));
    key('ArrowDown');
    expect(document.activeElement).toBe(q('theme-option-light'));
    key('ArrowUp');
    expect(document.activeElement).toBe(q('theme-option-system'));
    key('Home');
    expect(document.activeElement).toBe(q('theme-option-light'));
    key('End');
    expect(document.activeElement).toBe(q('theme-option-system'));
    key('Escape');
    expect(q('theme-menu')).toBeNull();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(btn);
    expect(localStorage.getItem('gtho_theme')).toBeNull();
  });

  it('a backdrop tap closes and returns focus to the button; Tab closes with no trap', async () => {
    await mount();
    const btn = q('header-theme-btn');
    btn.click();
    q('theme-menu-backdrop').click();
    expect(q('theme-menu')).toBeNull();
    expect(document.activeElement).toBe(btn);
    btn.click();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    q('theme-menu').dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    expect(q('theme-menu')).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it('only one popover is open at a time (theme menu, user menu)', async () => {
    await mount();
    q('header-theme-btn').click();
    expect(q('theme-menu')).toBeTruthy();
    q('header-user-menu').click();
    expect(q('user-menu-popover')).toBeTruthy();
    expect(q('theme-menu')).toBeNull();
    expect(q('theme-menu-backdrop')).toBeNull();
    q('header-theme-btn').click();
    expect(q('theme-menu')).toBeTruthy();
    expect(q('user-menu-popover')).toBeNull();
    expect(document.querySelector('.user-menu-backdrop')).toBeNull();
  });
});

describe('OI-0325 — the Guided setup item in the header', () => {
  it('is first in the sidebar nav (divider after it) and first in the phone row, hidden until the setup store says so; a repaint keeps it live', async () => {
    flagDev(TIM, false);
    const host = await import('../../../src/features/onboarding/client/setup-chat-host.js');
    host._resetSetupChatHost();
    const { renderHeader } = await import('../../../src/ui/header.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);
    const nav = app.querySelector('[data-testid="dsk-nav"]');
    const side = nav.children[0];
    expect(side.getAttribute('data-testid')).toBe('sidebar-setup-item');
    expect(nav.children[1].getAttribute('data-testid')).toBe('sidebar-setup-divider');
    expect(nav.children[2].getAttribute('data-testid')).toBe('nav-dashboard');
    const row = app.querySelector('.header-sub-row');
    expect(row.children[0].getAttribute('data-testid')).toBe('header-setup-item');
    expect(side.hidden).toBe(true);
    expect(row.children[0].hidden).toBe(true);
    // The bottom nav is untouched.
    expect(app.querySelector('[data-testid="bottom-nav"]').textContent).not.toMatch(/Guided setup/);
    const api = { setup: async () => ({ status: 'in_progress', role: 'owner', enabled: true, assistant_ready: true, session_active: false, can_start: true, progress: { done: 3, total: 13 } }) };
    await host.startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    expect(side.hidden).toBe(false);
    expect(row.children[0].hidden).toBe(false);
    expect(row.children[0].textContent).toBe('Guided setup · 3 of 13');
    // The sidebar item has no data-href, so the active-tab sweep leaves it alone.
    window.location.hash = '#/animals';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(side.classList.contains('active')).toBe(false);
    host._resetSetupChatHost();
  });
});
