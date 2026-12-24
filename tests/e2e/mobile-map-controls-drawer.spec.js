/** @file PR C: mobile (< 480px) collapsible Farm Map controls drawer (collapsed default, toggle, no auto-close, clearance above the bottom menu). */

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

async function openMap(page) {
  await page.goto('/#/events?view=map', { waitUntil: 'networkidle' });
  await page.waitForSelector('.app-header', { timeout: 15000 });
  const later = page.getByRole('button', { name: 'Later' });
  if (await later.isVisible().catch(() => false)) await later.click();
  await page.waitForSelector('.leaflet-control-attribution', { timeout: 20000 });
  await page.waitForTimeout(800);
}

function mapMetrics(page) {
  return page.evaluate(() => {
    const rect = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height }; };
    const toggle = document.querySelector('[data-testid="map-controls-toggle"]');
    const panel = document.querySelector('[data-testid="map-controls-panel"]');
    return {
      viewportHeight: window.innerHeight,
      nav: rect('.bottom-nav'),
      canvas: rect('.farm-map-canvas'),
      attribution: rect('.leaflet-control-attribution'),
      toggleVisible: !!toggle && toggle.getBoundingClientRect().width > 0,
      toggleText: toggle ? toggle.textContent.trim() : null,
      expanded: toggle ? toggle.getAttribute('aria-expanded') : null,
      panelShown: !!panel && panel.getBoundingClientRect().height > 0,
      toolbarShown: (() => { const e = document.querySelector('.farm-map-toolbar'); return !!e && e.getBoundingClientRect().height > 0; })(),
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });
}

/** Toggle label / chevron fit inside the Controls button, and the map header stays one row. */
function toggleFit(page) {
  return page.evaluate(() => {
    const toggle = document.querySelector('[data-testid="map-controls-toggle"]');
    const label = toggle.querySelector('.farm-map-controls-toggle-label');
    const chevron = toggle.querySelector('.farm-map-controls-chevron');
    const header = document.querySelector('.farm-map-header');
    const t = toggle.getBoundingClientRect();
    const c = chevron.getBoundingClientRect();
    const h = header.getBoundingClientRect();
    const canvas = document.querySelector('.farm-map-canvas').getBoundingClientRect();
    return {
      text: toggle.textContent.trim(),
      ariaExpanded: toggle.getAttribute('aria-expanded'),
      toggleRight: t.right,
      headerRight: h.right,
      headerHeight: h.height,
      chevronRight: c.right,
      labelScrollWidth: label.scrollWidth,
      labelClientWidth: label.clientWidth,
      canvasPct: (canvas.height / window.innerHeight) * 100,
    };
  });
}

function expectToggleFits(f) {
  expect(f.toggleRight, f.text + ': toggle inside header').toBeLessThanOrEqual(f.headerRight);
  expect(f.chevronRight, f.text + ': chevron inside button border').toBeLessThanOrEqual(f.toggleRight - 2);
  expect(f.labelScrollWidth, f.text + ': label not truncated').toBeLessThanOrEqual(f.labelClientWidth + 1);
  expect(f.headerHeight, f.text + ': header stays one row').toBeLessThanOrEqual(44);
}

test.describe('PR C mobile Map controls drawer', () => {
  test.describe('narrow portrait phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test.beforeEach(async ({ page }) => {
      await seedSignedIn(page);
    });

    test('opens collapsed with most of the screen given to the map, and the toggle expands and collapses', async ({ page }) => {
      await openMap(page);
      const closed = await mapMetrics(page);
      expect(closed.toggleVisible).toBe(true);
      expect(closed.expanded).toBe('false');
      expect(closed.panelShown).toBe(false);
      expect(closed.toggleText).toContain('Controls');
      expect(closed.canvas.height / closed.viewportHeight).toBeGreaterThanOrEqual(0.6);
      expect(closed.canvas.bottom).toBeLessThanOrEqual(closed.nav.top);
      expect(closed.attribution.bottom).toBeLessThanOrEqual(closed.nav.top);

      await page.click('[data-testid="map-controls-toggle"]');
      await page.waitForTimeout(500);
      const open = await mapMetrics(page);
      expect(open.expanded).toBe('true');
      expect(open.panelShown).toBe(true);
      expect(open.toolbarShown).toBe(true);
      await expect(page.locator('[data-testid="map-layer-normal"]')).toBeVisible();

      // A layer tap does not close the drawer, and the toggle names the new layer.
      await page.click('[data-testid="map-layer-bale"]');
      await page.waitForTimeout(500);
      const layered = await mapMetrics(page);
      expect(layered.expanded).toBe('true');
      expect(layered.panelShown).toBe(true);
      expect(layered.toggleText).toContain('Top 10 bale');

      await page.click('[data-testid="map-controls-toggle"]');
      await page.waitForTimeout(500);
      const again = await mapMetrics(page);
      expect(again.expanded).toBe('false');
      expect(again.panelShown).toBe(false);
      expect(again.canvas.bottom).toBeLessThanOrEqual(again.nav.top);
      expect(again.canvas.height / again.viewportHeight).toBeGreaterThanOrEqual(0.6);
    });

    test('draw mode keeps the controls open and hides the toggle', async ({ page }) => {
      await openMap(page);
      await page.click('[data-testid="map-controls-toggle"]');
      await page.getByRole('button', { name: 'Draw perimeter' }).click();
      await page.waitForTimeout(1200);
      const m = await mapMetrics(page);
      expect(m.toggleVisible).toBe(false);
      expect(m.toolbarShown).toBe(true);
      await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Save perimeter' })).toBeVisible();
    });
  });

  for (const vp of [{ width: 375, height: 812 }, { width: 390, height: 844 }]) {
    test.describe('toggle fit at ' + vp.width + 'x' + vp.height, () => {
      test.use({ viewport: vp, isMobile: true, hasTouch: true });

      test('label and chevron sit inside the Controls button on all 5 modes, collapsed and expanded', async ({ page }) => {
        await seedSignedIn(page);
        await openMap(page);
        for (const mode of ['normal', 'heat', 'bale', 'bale_fed', 'imported']) {
          let f = await toggleFit(page);
          if (f.ariaExpanded === 'false') {
            await page.click('[data-testid="map-controls-toggle"]');
            await page.waitForTimeout(300);
          }
          await page.click('[data-testid="map-layer-' + mode + '"]');
          await page.waitForTimeout(500);
          const open = await toggleFit(page);
          expect(open.ariaExpanded).toBe('true');
          expectToggleFits(open);
          await page.click('[data-testid="map-controls-toggle"]');
          await page.waitForTimeout(400);
          const closed = await toggleFit(page);
          expect(closed.ariaExpanded).toBe('false');
          expectToggleFits(closed);
          expect(closed.canvasPct).toBeGreaterThanOrEqual(60);
        }
      });
    });
  }


  test.describe('paddock tap with the drawer expanded at 390x844', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    /** A point on a paddock that is actually the paddock: its centre when filled, otherwise a point on its stroke. */
    async function paddockPoint(page) {
      return page.evaluate(() => {
        const nav = document.querySelector('.bottom-nav').getBoundingClientRect();
        const canvas = document.querySelector('.farm-map-canvas').getBoundingClientRect();
        const visible = (x, y) => y > canvas.top + 4 && y < Math.min(nav.top, canvas.bottom) - 4 && x > canvas.left + 4 && x < canvas.right - 4;
        const paths = [...document.querySelectorAll('.leaflet-overlay-pane path.leaflet-interactive')];
        for (const path of paths) {
          const b = path.getBoundingClientRect();
          const cx = b.left + b.width / 2;
          const cy = b.top + b.height / 2;
          if (visible(cx, cy) && document.elementFromPoint(cx, cy) === path) {
            return { x: cx, y: cy, how: 'filled centre', fill: path.getAttribute('fill') };
          }
        }
        for (const path of paths) {
          const len = path.getTotalLength();
          const ctm = path.getScreenCTM();
          for (let k = 0; k < 80; k += 1) {
            const pt = path.getPointAtLength((len * k) / 80).matrixTransform(ctm);
            if (visible(pt.x, pt.y) && document.elementFromPoint(pt.x, pt.y) === path) {
              return { x: pt.x, y: pt.y, how: 'stroke', fill: path.getAttribute('fill') };
            }
          }
        }
        return null;
      });
    }

    /** An empty map spot: inside the visible canvas, not on a paddock, label, control or popup. */
    async function backgroundPoint(page) {
      return page.evaluate(() => {
        const nav = document.querySelector('.bottom-nav').getBoundingClientRect();
        const canvas = document.querySelector('.farm-map-canvas').getBoundingClientRect();
        // Search from the right edge: the zoom buttons sit at the top left, and a touch tap
        // lands on them from a few px outside their box.
        for (let y = canvas.top + 8; y < Math.min(nav.top, canvas.bottom) - 8; y += 6) {
          for (let x = canvas.right - 8; x > canvas.left + 8; x -= 6) {
            const e = document.elementFromPoint(x, y);
            if (e && e.closest('.farm-map-canvas') && !e.closest('.leaflet-interactive, .leaflet-marker-icon, .leaflet-control, .leaflet-popup')) {
              return { x, y, tag: e.tagName };
            }
          }
        }
        return null;
      });
    }

    function scrollTop(page) {
      return page.evaluate(() => document.querySelector('main.app-content').scrollTop);
    }

    for (const how of ['mouse', 'touch']) {
      test(how + ': tapping a paddock opens its popup and keeps the drawer open on all 5 modes', async ({ page }) => {
        await seedSignedIn(page);
        await openMap(page);
        for (const mode of ['normal', 'heat', 'bale', 'imported', 'bale_fed']) {
          if ((await page.getAttribute('[data-testid="map-controls-toggle"]', 'aria-expanded')) === 'false') {
            await page.click('[data-testid="map-controls-toggle"]');
            await page.waitForTimeout(300);
          }
          await page.click('[data-testid="map-layer-' + mode + '"]');
          await page.waitForTimeout(600);
          await page.evaluate(() => {
            const c = document.querySelector('main.app-content');
            c.scrollTop = 0;
            window.__scrollAtClick = null;
            window.__clickTarget = null;
            document.addEventListener('click', (e) => {
              if (window.__scrollAtClick === null && e.target.closest && e.target.closest('.farm-map-canvas')) {
                window.__scrollAtClick = c.scrollTop;
                window.__clickTarget = e.target.tagName.toLowerCase();
              }
            }, true);
          });
          await page.waitForTimeout(100);
          expect(await scrollTop(page), mode + ': starts at scrollTop 0').toBe(0);
          expect(await page.getAttribute('[data-testid="map-controls-toggle"]', 'aria-expanded')).toBe('true');
          const pt = await paddockPoint(page);
          expect(pt, mode + ': found a visible paddock point').not.toBeNull();
          if (how === 'touch') await page.touchscreen.tap(pt.x, pt.y);
          else await page.mouse.click(pt.x, pt.y);
          await page.waitForTimeout(600);
          const seen = await page.evaluate(() => ({
            scrollAtClick: window.__scrollAtClick,
            clickTarget: window.__clickTarget,
            scrollTop: document.querySelector('main.app-content').scrollTop,
            expanded: document.querySelector('[data-testid="map-controls-toggle"]').getAttribute('aria-expanded'),
            popupVisible: (() => { const p = document.querySelector('.leaflet-popup'); return !!p && p.getBoundingClientRect().height > 0; })(),
            label: document.querySelector('[data-testid="map-controls-toggle"]').textContent.trim(),
          }));
          console.log(how, mode, pt.how, 'fill=' + pt.fill, JSON.stringify(seen));
          expect(seen.clickTarget, mode + ' ' + how + ': click lands on the paddock').toBe('path');
          expect(seen.scrollAtClick, mode + ' ' + how + ': page did not scroll before click').toBe(0);
          expect(seen.popupVisible, mode + ' ' + how + ': popup opens (' + pt.how + ')').toBe(true);
          expect(seen.expanded, mode + ' ' + how + ': drawer stays open').toBe('true');
          await page.keyboard.press('Escape');
          await page.waitForTimeout(300);
        }

        // An empty background tap still tucks the drawer away.
        await page.evaluate(() => { document.querySelector('main.app-content').scrollTop = 0; });
        if ((await page.getAttribute('[data-testid="map-controls-toggle"]', 'aria-expanded')) === 'false') {
          await page.click('[data-testid="map-controls-toggle"]');
          await page.waitForTimeout(300);
        }
        const bg = await backgroundPoint(page);
        expect(bg, 'found an empty map spot').not.toBeNull();
        if (how === 'touch') await page.touchscreen.tap(bg.x, bg.y);
        else await page.mouse.click(bg.x, bg.y);
        await page.waitForTimeout(600);
        expect(await page.getAttribute('[data-testid="map-controls-toggle"]', 'aria-expanded'), how + ': background tap collapses the drawer').toBe('false');
      });
    }
  });

  test.describe('desktop', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('keeps the controls inline and hides the toggle', async ({ page }) => {
      await seedSignedIn(page);
      await openMap(page);
      const m = await mapMetrics(page);
      expect(m.toggleVisible).toBe(false);
      expect(m.toolbarShown).toBe(true);
      await expect(page.locator('[data-testid="map-layer-normal"]')).toBeVisible();
    });
  });
});
