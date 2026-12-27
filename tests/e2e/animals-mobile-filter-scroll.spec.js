/** @file Animals mobile: the filter block scrolls with the list.
 * Brief session_briefs/ANIMALS_MOBILE_FILTER_SCROLL_FIX_2026-12-27.md §6.
 * Local seeded demo session, mocked 127.0.0.1:5999, farmer@example.com.
 */

import { test, expect } from '@playwright/test';

const OP = 'op-demo';
const FARM = 'farm-demo';
const HERD_A = 'group-herd-a';
const HERD_B = 'group-herd-b';
const SCROLLS = [0, 350, 700, 1400];
const HERD_A_COUNT = 45;
const HERD_B_COUNT = 15;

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
  const animals = [];
  const animalGroupMemberships = [];
  const total = HERD_A_COUNT + HERD_B_COUNT;
  for (let i = 0; i < total; i += 1) {
    const herdA = i < HERD_A_COUNT;
    const n = String(herdA ? i + 1 : i - HERD_A_COUNT + 1).padStart(2, '0');
    const id = 'animal-' + i;
    animals.push({
      id,
      operationId: OP,
      classId: 'class-cow',
      tagNum: (herdA ? 'HA-' : 'HB-') + n,
      name: (herdA ? 'Cow ' : 'Yearling ') + n,
      sex: 'female',
      active: true,
      confirmedBred: false,
      weaned: true,
    });
    animalGroupMemberships.push({
      id: 'mem-' + i,
      operationId: OP,
      animalId: id,
      groupId: herdA ? HERD_A : HERD_B,
      dateJoined: '2026-01-01',
      dateLeft: null,
      reason: 'initial',
    });
  }
  return {
    operations: [{ id: OP, name: 'Demo Pasture Co', unitSystem: 'imperial', timezone: 'America/New_York', schemaVersion: 78, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
    farms: [{ id: FARM, operationId: OP, name: 'Demo Farm' }],
    farmSettings: [{ id: 'fs-demo', farmId: FARM, operationId: OP }],
    userPreferences: [{ id: 'pref-demo', operationId: OP, userId: 'demo-user-0001' }],
    operationMembers: [{ id: 'm-demo', operationId: OP, userId: 'demo-user-0001', role: 'owner', status: 'accepted', isDev: true }],
    locations,
    animalClasses: [{
      id: 'class-cow', operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
      defaultWeightKg: 550, dmiPct: 2.5, archived: false,
    }],
    groups: [
      { id: HERD_A, operationId: OP, name: 'Cow-Calf Herd', color: '#3B6D11', isMilking: false },
      { id: HERD_B, operationId: OP, name: 'Yearlings', color: '#8A5A00', isMilking: false },
    ],
    animals,
    animalGroupMemberships,
  };
}

const SESSION = {
  access_token: 'fake-access-token', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'fake-refresh-token',
  user: { id: 'demo-user-0001', aud: 'authenticated', role: 'authenticated', email: 'farmer@example.com', app_metadata: { provider: 'email' }, user_metadata: { full_name: 'Demo Farmer' }, created_at: '2026-01-01T00:00:00Z' },
};

/** Seed a local demo session. Needs the dev server started with VITE_SUPABASE_URL=http://127.0.0.1:5999 (mocked here). */
async function seedSignedIn(page, theme) {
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
  await page.addInitScript(({ session, data, theme: choice }) => {
    localStorage.setItem('gtho_theme', choice);
    for (const [k, v] of Object.entries(data)) localStorage.setItem('gtho_v2_' + k, JSON.stringify(v));
    localStorage.setItem('gtho_v2_cache_scope', JSON.stringify({ userId: session.user.id, operationId: 'op-demo' }));
    localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
  }, { session: SESSION, data: seedData(), theme });
}

async function openAnimals(page) {
  await page.goto('/#/animals', { waitUntil: 'networkidle' });
  await page.waitForSelector('.app-header', { timeout: 15000 });
  const later = page.getByRole('button', { name: 'Later' });
  if (await later.isVisible().catch(() => false)) await later.click();
  await page.waitForSelector('[data-testid="animals-list"]', { timeout: 20000 });
  await page.waitForSelector('.agc-wrap', { timeout: 15000 });
  await expect(page.locator('[data-testid^="animal-row-"]').first()).toBeVisible();
}

function readLayout(page) {
  return page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, width: b.width, height: b.height };
    };
    const content = document.querySelector('main.app-content');
    const wrap = document.querySelector('.agc-wrap');
    const groups = document.querySelector('.animals-groups-filter-row');
    const list = document.querySelector('[data-testid="animals-list"]');
    const header = document.querySelector('.app-header');
    let sort = null;
    if (list) {
      for (const child of list.children) {
        if ((child.textContent || '').includes('Tag / ID')) {
          sort = child;
          break;
        }
      }
    }
    const phone = window.innerWidth <= 899;
    const contentBox = box(content);
    const headerBottom = header ? header.getBoundingClientRect().bottom : 0;
    const port = phone
      ? contentBox
      : { top: headerBottom, bottom: window.innerHeight, left: 0, right: window.innerWidth, width: window.innerWidth, height: window.innerHeight - headerBottom };
    const groupsBox = box(groups);
    const onScreen = !!(groupsBox && port && groupsBox.bottom > port.top + 0.5 && groupsBox.top < port.bottom - 0.5 && groupsBox.height > 0);
    const hits = [];
    if (onScreen && groupsBox.top > port.top + 0.5 && list) {
      const bandTop = port.top;
      const bandBottom = groupsBox.top;
      const yStep = Math.max(4, Math.min(8, (bandBottom - bandTop) / 4));
      for (let y = bandTop + 1; y < bandBottom - 0.5; y += yStep) {
        for (let x = port.left + 4; x < port.right - 4; x += 12) {
          const el = document.elementFromPoint(x, y);
          if (el && list.contains(el)) hits.push({ x: Math.round(x), y: Math.round(y), text: (el.textContent || '').slice(0, 80) });
        }
      }
    }
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      position: wrap ? getComputedStyle(wrap).position : null,
      content: contentBox,
      wrap: box(wrap),
      groups: groupsBox,
      list: box(list),
      sort: box(sort),
      port,
      groupsOnScreen: onScreen,
      hitsAboveGroups: hits,
      contentScrollTop: content ? content.scrollTop : null,
      windowScrollY: window.scrollY,
      contentMaxScroll: content ? content.scrollHeight - content.clientHeight : 0,
      windowMaxScroll: document.documentElement.scrollHeight - window.innerHeight,
    };
  });
}

function clip(rect, port) {
  const top = Math.max(rect.top, port.top);
  const bottom = Math.min(rect.bottom, port.bottom);
  const left = Math.max(rect.left, port.left);
  const right = Math.min(rect.right, port.right);
  return { top, bottom, left, right, height: Math.max(0, bottom - top), width: Math.max(0, right - left) };
}

function overlapHeight(a, b) {
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.bottom, b.bottom);
  const left = Math.max(a.left, b.left);
  const right = Math.min(a.right, b.right);
  if (right - left <= 0) return 0;
  return Math.max(0, bottom - top);
}

async function scrollTo(page, y, phone) {
  if (phone) {
    return page.locator('main.app-content').evaluate((el, target) => {
      el.scrollTop = target;
      return el.scrollTop;
    }, y);
  }
  return page.evaluate((target) => {
    window.scrollTo(0, target);
    return window.scrollY;
  }, y);
}

async function expectScrollMatrix(page, { phone, theme, label }) {
  const before = await readLayout(page);
  expect(before.theme).toBe(theme);
  expect(before.position).toBe(phone ? 'static' : 'sticky');
  if (phone) expect(before.contentMaxScroll).toBeGreaterThanOrEqual(1400);
  else expect(before.windowMaxScroll).toBeGreaterThanOrEqual(1400);

  const seen = [];
  for (const y of SCROLLS) {
    const applied = await scrollTo(page, y, phone);
    expect(Math.abs(applied - y)).toBeLessThanOrEqual(1);
    await page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    const layout = await readLayout(page);
    expect(layout.position).toBe(phone ? 'static' : 'sticky');
    expect(layout.wrap).toBeTruthy();
    expect(layout.list).toBeTruthy();
    expect(layout.sort).toBeTruthy();
    expect(layout.groups).toBeTruthy();
    expect(layout.port).toBeTruthy();
    const wrapped = clip(layout.wrap, layout.port);
    const listed = clip(layout.list, layout.port);
    expect(overlapHeight(wrapped, listed)).toBeLessThanOrEqual(0.5);
    if (layout.groupsOnScreen) {
      expect(layout.hitsAboveGroups).toEqual([]);
      expect(layout.sort.top).toBeGreaterThanOrEqual(layout.groups.bottom - 0.5);
    }
    if (phone) {
      expect(layout.windowScrollY).toBe(0);
      expect(Math.abs(layout.contentScrollTop - y)).toBeLessThanOrEqual(1);
      seen.push(layout.contentScrollTop);
    } else {
      expect(Math.abs(layout.windowScrollY - y)).toBeLessThanOrEqual(1);
      expect(Math.abs(layout.contentScrollTop)).toBeLessThanOrEqual(0.5);
    }
    const png = await page.screenshot();
    await test.info().attach(label + '-scroll-' + y, { body: png, contentType: 'image/png' });
  }
  if (phone) {
    expect(seen[0]).toBeLessThanOrEqual(1);
    expect(seen[seen.length - 1]).toBeGreaterThan(seen[0]);
  }
}

for (const theme of ['light', 'dark']) {
  test.describe('phone 390x844 ' + theme, () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await seedSignedIn(page, theme);
    });

    test('the filter block scrolls away with the list', async ({ page }) => {
      await openAnimals(page);
      await expect(page.locator('[data-testid^="animal-row-"]')).toHaveCount(HERD_A_COUNT + HERD_B_COUNT);
      await expectScrollMatrix(page, { phone: true, theme, label: 'phone-390x844-' + theme });
    });
  });

  test.describe('desktop 1280x800 ' + theme, () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await seedSignedIn(page, theme);
    });

    test('the filter block stays sticky and still scrolls away with the window', async ({ page }) => {
      await openAnimals(page);
      await expect(page.locator('[data-testid^="animal-row-"]')).toHaveCount(HERD_A_COUNT + HERD_B_COUNT);
      await expectScrollMatrix(page, { phone: false, theme, label: 'desktop-1280x800-' + theme });
    });
  });
}

test.describe('phone 390x844 filtered lists', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await seedSignedIn(page, 'light');
  });

  test('a checked group card scrolls the same way', async ({ page }) => {
    await openAnimals(page);
    const check = page.locator('[data-testid="group-tile-check-' + HERD_A + '"]');
    await check.click();
    await expect(check).toBeChecked();
    await expect(page.locator('[data-testid^="animal-row-"]')).toHaveCount(HERD_A_COUNT);
    await expectScrollMatrix(page, { phone: true, theme: 'light', label: 'phone-390x844-light-group' });
  });

  test('a search term scrolls the same way', async ({ page }) => {
    await openAnimals(page);
    await page.locator('[data-testid="animals-search-input"]').fill('HA-');
    await expect(page.locator('[data-testid^="animal-row-"]')).toHaveCount(HERD_A_COUNT);
    await expectScrollMatrix(page, { phone: true, theme: 'light', label: 'phone-390x844-light-search' });
  });
});
