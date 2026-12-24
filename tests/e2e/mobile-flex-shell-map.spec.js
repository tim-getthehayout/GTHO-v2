/** @file PR B: phone 100dvh flex shell, in-flow bottom nav, and Map portrait clearance (mobile layout checks). */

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

test.describe('PR B mobile flex shell', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }) => {
    await seedSignedIn(page);
  });

  test('header stays at the top and the in-flow bottom nav sits on the viewport bottom', async ({ page }) => {
    await open(page, '#/events');
    await page.evaluate(() => { const c = document.querySelector('main.app-content'); c.scrollTop = c.scrollHeight; });
    const m = await shellMetrics(page);
    expect(m.header.top).toBeGreaterThanOrEqual(0);
    expect(m.navPosition).toBe('relative');
    expect(Math.abs(m.nav.bottom - m.viewportHeight)).toBeLessThanOrEqual(1);
    expect(m.content.bottom).toBeLessThanOrEqual(m.nav.top + 1);
    expect(m.windowScrollY).toBe(0);
  });

  for (const mode of ['normal', 'heat', 'bale', 'bale_fed', 'imported']) {
    test('Map mode ' + mode + ': the whole map frame sits above the bottom nav when scrolled to the bottom', async ({ page }) => {
      await open(page, '#/events?view=map');
      await page.waitForSelector('[data-testid="map-controls-toggle"]', { state: 'attached', timeout: 20000 });
      // PR C: on a narrow phone the layer tabs start tucked in the collapsed controls drawer.
      const toggle = page.locator('[data-testid="map-controls-toggle"]');
      if (await toggle.isVisible() && (await toggle.getAttribute('aria-expanded')) === 'false') {
        await toggle.click();
        await page.waitForTimeout(300);
      }
      await page.waitForSelector('[data-testid="map-layer-' + mode + '"]', { timeout: 20000 });
      await page.click('[data-testid="map-layer-' + mode + '"]');
      await page.waitForSelector('.leaflet-control-attribution', { timeout: 20000 });
      await page.waitForTimeout(800);
      await page.evaluate(() => { const c = document.querySelector('main.app-content'); c.scrollTop = c.scrollHeight; });
      await page.waitForTimeout(300);
      const m = await shellMetrics(page);
      expect(m.header.top).toBeGreaterThanOrEqual(0);
      expect(Math.abs(m.nav.bottom - m.viewportHeight)).toBeLessThanOrEqual(1);
      expect(m.canvas.bottom).toBeLessThanOrEqual(m.nav.top);
      expect(m.attribution.bottom).toBeLessThanOrEqual(m.nav.top);
    });
  }

  test('changing screens resets the content scroll to the top', async ({ page }) => {
    await open(page, '#/events');
    await page.click('[data-testid="view-toggle-list"]');
    await page.waitForTimeout(600);
    const before = await page.evaluate(() => { const c = document.querySelector('main.app-content'); c.scrollTop = c.scrollHeight; return c.scrollTop; });
    expect(before).toBeGreaterThan(0);
    await page.click('.bottom-nav [data-testid="bnav-animals"], .bottom-nav a[href="#/animals"]');
    await page.waitForTimeout(800);
    const m = await shellMetrics(page);
    expect(m.contentScrollTop).toBe(0);
  });
});
