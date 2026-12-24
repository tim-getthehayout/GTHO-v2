/** @file PR D: compact inline header stamp, App version sheet, and bottom menu on screen. */

import { test, expect } from '@playwright/test';

const OP = 'op-demo';
const FARM = 'farm-demo';

// Optional: point Playwright at a system Chromium (e.g. /usr/bin/chromium) when its bundled browser is not installed.
test.use({ launchOptions: process.env.GTHO_CHROMIUM_EXECUTABLE ? { executablePath: process.env.GTHO_CHROMIUM_EXECUTABLE } : {} });

function polygon(x, y) {
  return { type: 'Polygon', coordinates: [[[x, y], [x + 0.004, y], [x + 0.004, y + 0.003], [x, y + 0.003], [x, y]]] };
}

function seedData() {
  const locations = [];
  for (let i = 0; i < 14; i += 1) {
    locations.push({
      id: 'loc-' + i, operationId: OP, farmId: FARM, name: 'Paddock ' + (i + 1), type: 'land', landUse: 'pasture',
      acres: 5 + i, geojson: polygon(-78.5 + (i % 4) * 0.0045, 38.0 + Math.floor(i / 4) * 0.0035), mapSource: 'drawn',
    });
  }
  return {
    operations: [{ id: OP, name: 'Demo Pasture Co', unitSystem: 'imperial', timezone: 'America/New_York', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
    farms: [{ id: FARM, operationId: OP, name: 'Demo Farm' }],
    farmSettings: [{ id: 'fs-demo', farmId: FARM, operationId: OP }],
    userPreferences: [{ id: 'pref-demo', operationId: OP, userId: 'demo-user-0001' }],
    operationMembers: [{ id: 'm-demo', operationId: OP, userId: 'demo-user-0001', role: 'owner', status: 'accepted', isDev: true }],
    locations,
  };
}

const SESSION = {
  access_token: 'fake-access-token', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'fake-refresh-token',
  user: { id: 'demo-user-0001', aud: 'authenticated', role: 'authenticated', email: 'farmer@example.com', app_metadata: { provider: 'email' }, user_metadata: { full_name: 'Demo Farmer' }, created_at: '2026-01-01T00:00:00Z' },
};

/** Seed a local demo session. Needs the dev server started with VITE_SUPABASE_URL=http://127.0.0.1:5999 (mocked here). */
async function seedSignedIn(page) {
  await page.route('http://127.0.0.1:5999/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/auth/v1/user')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SESSION.user) });
    if (url.includes('/rest/v1/user_profiles')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ user_id: 'demo-user-0001', full_name: 'Demo Farmer', country: 'US', completed_at: '2026-01-01T00:00:00Z' }]) });
    if (url.includes('/rest/v1/operation_members')) {
      const rows = [{ id: 'm-demo', operation_id: OP, user_id: 'demo-user-0001', role: 'owner', status: 'accepted', is_dev: true }];
      const single = String(route.request().headers()['accept'] || '').includes('pgrst.object');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(single ? rows[0] : rows) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.addInitScript(({ session, data }) => {
    for (const [k, v] of Object.entries(data)) localStorage.setItem('gtho_v2_' + k, JSON.stringify(v));
    localStorage.setItem('gtho_v2_cache_scope', JSON.stringify({ userId: session.user.id, operationId: 'op-demo' }));
    localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
  }, { session: SESSION, data: seedData() });
}

async function open(page, hash) {
  await page.goto('/' + hash, { waitUntil: 'networkidle' });
  await page.waitForSelector('.app-header', { timeout: 15000 });
  const later = page.getByRole('button', { name: 'Later' });
  if (await later.isVisible().catch(() => false)) await later.click();
  await page.waitForTimeout(500);
}

function shellMetrics(page) {
  return page.evaluate(() => {
    const rect = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height }; };
    const nav = document.querySelector('.bottom-nav');
    const content = document.querySelector('main.app-content');
    return {
      header: rect('.app-header'),
      nav: rect('.bottom-nav'),
      navDisplay: nav ? getComputedStyle(nav).display : null,
      navPosition: nav ? getComputedStyle(nav).position : null,
      content: rect('main.app-content'),
      contentScrollTop: content ? content.scrollTop : null,
      windowScrollY: window.scrollY,
      viewportHeight: window.innerHeight,
      mapScreen: rect('.farm-map-screen'),
      canvas: rect('.farm-map-canvas'),
      attribution: rect('.leaflet-control-attribution'),
    };
  });
}

function shortTail(full) {
  const match = String(full || '').match(/^b\d{4}-\d{2}-\d{2}\.(\d{4}-[0-9a-f]+)$/);
  return match ? match[1] : full;
}

function headerMetrics(page) {
  return page.evaluate(() => {
    const stamp = document.querySelector('[data-testid="header-build-stamp"]');
    const right = document.querySelector('.header-right');
    const farm = document.querySelector('[data-testid="header-farm-label"], [data-testid="header-farm-picker"]');
    const sub = document.querySelector('.header-sub-row');
    const user = document.querySelector('[data-testid="header-field-mode-toggle"]');
    const sb = stamp.getBoundingClientRect();
    const rb = right.getBoundingClientRect();
    const ub = user.getBoundingClientRect();
    const mid = (sb.top + sb.bottom) / 2;
    const full = stamp.querySelector('.header-build-stamp-full');
    const shortEl = stamp.querySelector('.header-build-stamp-short');
    return {
      full: full ? full.textContent : '',
      short: shortEl ? shortEl.textContent : '',
      fullDisplay: full ? getComputedStyle(full).display : '',
      shortDisplay: shortEl ? getComputedStyle(shortEl).display : '',
      inRight: right.contains(stamp),
      overlapsControls: mid >= ub.top - 1 && mid <= ub.bottom + 1,
      stampRight: sb.right,
      rightRight: rb.right,
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      farmTop: farm.getBoundingClientRect().top,
      rightTop: rb.top,
      subTop: sub.getBoundingClientRect().top,
    };
  });
}

async function expectNavFullyVisible(page) {
  const m = await shellMetrics(page);
  expect(m.nav).toBeTruthy();
  expect(m.navDisplay).not.toBe('none');
  expect(m.nav.top).toBeGreaterThanOrEqual(0);
  expect(m.nav.height).toBeGreaterThan(0);
  expect(m.nav.bottom).toBeLessThanOrEqual(m.viewportHeight + 1);
  await expect(page.locator('.bottom-nav')).toBeVisible();
}

const PHONES = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 320, height: 700 },
];

for (const size of PHONES) {
  test.describe('PR D phone ' + size.width + 'x' + size.height, () => {
    test.use({ viewport: size, isMobile: true, hasTouch: true });

    test.beforeEach(async ({ page }) => {
      await seedSignedIn(page);
    });

    test('the short stamp sits inline in the right cluster and opens the version sheet', async ({ page }) => {
      await open(page, '#/');
      const stamp = page.locator('[data-testid="header-build-stamp"]');
      await expect(stamp).toBeVisible();
      await expect(stamp).toHaveAttribute('type', 'button');
      const m = await headerMetrics(page);
      expect(m.inRight).toBe(true);
      expect(m.overlapsControls).toBe(true);
      expect(m.stampRight).toBeLessThanOrEqual(m.innerWidth + 1);
      expect(m.rightRight).toBeLessThanOrEqual(m.innerWidth + 1);
      expect(m.scrollWidth).toBeLessThanOrEqual(m.innerWidth + 1);
      expect(m.rightTop).toBeGreaterThan(m.farmTop + 4);
      expect(m.subTop).toBeGreaterThan(m.rightTop + 4);
      expect(m.short).toBe(shortTail(m.full));
      expect(m.shortDisplay).not.toBe('none');
      if (m.short !== m.full) expect(m.fullDisplay).toBe('none');
      expect((await stamp.innerText()).trim()).toBe(shortTail(m.full));

      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await stamp.click();
      const sheet = page.locator('#version-sheet-wrap');
      await expect(sheet).toHaveClass(/open/);
      await expect(page.getByRole('heading', { name: 'App version' })).toBeVisible();
      await expect(page.locator('[data-testid="version-sheet-stamp"]')).toHaveText(m.full);
      const appVersion = await page.locator('meta[name="app-version"]').getAttribute('content');
      await expect(page.locator('[data-testid="version-sheet-app-version"]')).toHaveText('App version: ' + appVersion);
      await expect(page.locator('[data-testid="version-sheet-copy"]')).toBeVisible();
      await expect(page.locator('[data-testid="version-sheet-diagnostics"]')).toHaveText(/^(standalone|browser) · inner \d+ · vv (\d+|-) · screen \d+ · safe \d+\/\d+$/);
      await page.locator('[data-testid="version-sheet-copy"]').click();
      await expect(page.locator('[data-testid="version-sheet-copy-status"]')).toHaveText('Copied');
    });

    test('the bottom menu stays fully on screen on Home, Locations & Rotation, and Map', async ({ page }) => {
      await open(page, '#/');
      await expectNavFullyVisible(page);

      // Bottom nav labels this route "Locations & Rotation" (href #/events). There is no Locations tab.
      await open(page, '#/events');
      await expectNavFullyVisible(page);

      await open(page, '#/events?view=map');
      await page.waitForSelector('[data-testid="map-controls-toggle"]', { state: 'attached', timeout: 20000 });
      const toggle = page.locator('[data-testid="map-controls-toggle"]');
      if (await toggle.isVisible()) {
        expect(await toggle.getAttribute('aria-expanded')).toBe('false');
      }
      await expectNavFullyVisible(page);
    });
  });
}

test.describe('PR D desktop stamp', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.beforeEach(async ({ page }) => {
    await seedSignedIn(page);
  });

  test('shows the full stamp inline and opens the version sheet', async ({ page }) => {
    await open(page, '#/');
    const stamp = page.locator('[data-testid="header-build-stamp"]');
    await expect(stamp).toBeVisible();
    const m = await headerMetrics(page);
    expect(m.inRight).toBe(true);
    expect(m.overlapsControls).toBe(true);
    expect(m.fullDisplay).not.toBe('none');
    expect(m.shortDisplay).toBe('none');
    expect((await stamp.innerText()).trim()).toBe(m.full);

    await stamp.click();
    await expect(page.locator('#version-sheet-wrap')).toHaveClass(/open/);
    await expect(page.getByRole('heading', { name: 'App version' })).toBeVisible();
    await expect(page.locator('[data-testid="version-sheet-stamp"]')).toHaveText(m.full);
    const appVersion = await page.locator('meta[name="app-version"]').getAttribute('content');
    await expect(page.locator('[data-testid="version-sheet-app-version"]')).toHaveText('App version: ' + appVersion);
  });
});
