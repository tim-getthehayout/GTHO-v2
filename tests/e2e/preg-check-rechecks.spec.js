/** @file Include rechecks prints with the filtered Animals list.
 * Brief session_briefs/PREG_CHECK_RECHECKS_2026-12-28.md §8.3.
 * Local seeded demo session, mocked 127.0.0.1:5999, farmer@example.com.
 */

import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const OP = 'op-demo';
const FARM = 'farm-demo';
const HERD = 'group-herd';
const COW = 'class-cow';

test.use({ launchOptions: process.env.GTHO_CHROMIUM_EXECUTABLE ? { executablePath: process.env.GTHO_CHROMIUM_EXECUTABLE } : {} });

function seedData() {
  const animal = (id, tag, name, extra) => ({
    id,
    operationId: OP,
    classId: COW,
    tagNum: tag,
    name,
    sex: 'female',
    active: true,
    confirmedBred: false,
    weaned: true,
    birthDate: '2024-06-15',
    ...extra,
  });
  const member = (id, animalId) => ({
    id,
    operationId: OP,
    animalId,
    groupId: HERD,
    dateJoined: '2026-01-01',
    dateLeft: null,
    reason: 'initial',
  });
  return {
    operations: [{ id: OP, name: 'Demo Pasture Co', unitSystem: 'imperial', timezone: 'America/New_York', schemaVersion: 79, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
    farms: [{ id: FARM, operationId: OP, name: 'Demo Farm' }],
    farmSettings: [{ id: 'fs-demo', farmId: FARM, operationId: OP }],
    userPreferences: [{ id: 'pref-demo', operationId: OP, userId: 'demo-user-0001' }],
    operationMembers: [{ id: 'm-demo', operationId: OP, userId: 'demo-user-0001', role: 'owner', status: 'accepted', isDev: true }],
    animalClasses: [{
      id: COW, operationId: OP, name: 'Cows', species: 'beef_cattle', role: 'cow',
      defaultWeightKg: 550, dmiPct: 2.5, archived: false,
    }, {
      id: 'class-bull', operationId: OP, name: 'Bulls', species: 'beef_cattle', role: 'bull',
      defaultWeightKg: 800, dmiPct: 2.5, archived: false,
    }],
    groups: [{ id: HERD, operationId: OP, name: 'G-2', color: '#3B6D11', isMilking: false }],
    animals: [
      animal('animal-due', 'Due-1', 'Due'),
      animal('animal-rex', 'Rex-re', 'Rex', { confirmedBred: true, confirmedBredDate: '2026-01-15' }),
      animal('animal-skip', 'Skip-me', 'Skip', { confirmedBred: true, confirmedBredDate: '2026-01-15' }),
      animal('animal-bull', 'Bull-1', 'Bull', { sex: 'male', classId: 'class-bull', confirmedBred: false }),
    ],
    animalGroupMemberships: [
      member('mem-due', 'animal-due'),
      member('mem-rex', 'animal-rex'),
      member('mem-skip', 'animal-skip'),
      member('mem-bull', 'animal-bull'),
    ],
  };
}

const SESSION = {
  access_token: 'fake-access-token', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'fake-refresh-token',
  user: { id: 'demo-user-0001', aud: 'authenticated', role: 'authenticated', email: 'farmer@example.com', app_metadata: { provider: 'email' }, user_metadata: { full_name: 'Demo Farmer' }, created_at: '2026-01-01T00:00:00Z' },
};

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
    window.print = () => { window.__gthoPrintCalled = (window.__gthoPrintCalled || 0) + 1; };
    for (const [k, v] of Object.entries(data)) localStorage.setItem('gtho_v2_' + k, JSON.stringify(v));
    localStorage.setItem('gtho_v2_cache_scope', JSON.stringify({ userId: session.user.id, operationId: 'op-demo' }));
    localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
  }, { session: SESSION, data: seedData() });
}

async function dismissNotices(page) {
  const later = page.getByRole('button', { name: 'Later' });
  if (await later.isVisible().catch(() => false)) await later.click();
}

function runTool(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(cmd + ' failed: ' + (result.stderr || result.stdout || 'exit ' + result.status));
  }
  return result.stdout || '';
}

async function savePdf(page, name) {
  await page.emulateMedia({ media: 'print' });
  const buffer = await page.pdf({ preferCSSPageSize: true });
  const pdfPath = test.info().outputPath(name + '.pdf');
  writeFileSync(pdfPath, buffer);
  await page.emulateMedia({ media: 'screen' });
  return pdfPath;
}

test.beforeEach(async ({ page }) => {
  await seedSignedIn(page);
});

test('prints the filtered Animals list with Re-check, then without it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/animals', { waitUntil: 'networkidle' });
  await page.waitForSelector('.app-header', { timeout: 15000 });
  await dismissNotices(page);

  await page.locator('[data-testid="animals-chip-status-pregnancy-check"]').click();
  await page.locator('[data-testid="animals-chip-class-class-cow"]').click();
  await page.locator('[data-testid="animals-search-input"]').fill('Rex');
  await page.getByRole('checkbox', { name: 'Include rechecks' }).click();
  await page.locator('[data-testid="animals-preg-worksheet"]').click();
  await expect(page.locator('[data-testid="preg-worksheet-filter-summary"]')).toContainText('Pregnancy Check');
  await expect(page.locator('[data-testid="preg-worksheet-filter-summary"]')).toContainText('Include rechecks');
  await expect(page.locator('[data-testid="preg-worksheet-filter-summary"]')).toContainText('Class Cows');
  await expect(page.locator('[data-testid="preg-worksheet-filter-summary"]')).toContainText('Search "Rex"');

  const withRechecks = await savePdf(page, 'preg-rechecks-on');
  const onText = runTool('pdftotext', ['-layout', withRechecks, '-']);
  expect(onText).toContain('Re-check');
  expect(onText).toContain('Rex-re');
  expect(onText).toContain('Pregnancy Check');
  expect(onText).toContain('Include rechecks');
  expect(onText).toContain('Class Cows');
  expect(onText).not.toContain('Skip-me');

  await page.locator('[data-testid="preg-worksheet-close"]').click();
  await page.setViewportSize({ width: 390, height: 844 });
  const label = page.getByRole('checkbox', { name: 'Include rechecks' }).locator('xpath=ancestor::label[1]');
  await label.scrollIntoViewIfNeeded();
  const box = await label.boundingBox();
  expect(box).not.toBeNull();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(overflow).toBe(true);

  await page.getByRole('checkbox', { name: 'Include rechecks' }).click();
  await page.locator('[data-testid="animals-preg-worksheet"]').click();
  const without = await savePdf(page, 'preg-rechecks-off');
  const offText = runTool('pdftotext', ['-layout', without, '-']);
  expect(offText).not.toContain('Re-check');
});
