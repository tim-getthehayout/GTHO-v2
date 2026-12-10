/**
 * @file E2E smoke: Settings → Tools → Calculations (OI-0297 P1). Registry-only screen, so nothing is
 * written or read from Supabase; the login is only the way into the app. Skips when env vars are missing.
 */
import { test, expect } from '@playwright/test';

const TEST_EMAIL = process.env.E2E_EMAIL;
const TEST_PASSWORD = process.env.E2E_PASSWORD;
const SKIP = !TEST_EMAIL || !TEST_PASSWORD;

async function login(page) {
  await page.goto('/');
  await page.fill('[data-testid="auth-email"]', TEST_EMAIL);
  await page.fill('[data-testid="auth-password"]', TEST_PASSWORD);
  await page.click('[data-testid="auth-submit"]');
  await page.waitForSelector('[data-testid="app-container"]', { timeout: 10000 });
}

test.describe('OI-0297 P1 — Settings → Tools → Calculations', () => {
  test.skip(SKIP, 'E2E_EMAIL / E2E_PASSWORD missing.');

  test('opens from the Tools card, lists the registry, searches, and deep-links', async ({ page }) => {
    await login(page);
    await page.evaluate(() => { window.location.hash = '#/settings'; });
    await page.waitForSelector('[data-testid="settings-tools-section"]');
    await page.locator('[data-testid="settings-calculations-link"]').click();
    await expect(page.locator('[data-testid="calculations-screen"]')).toBeVisible();
    await expect(page.locator('[data-testid="calculations-counts"]')).toContainText('66 calculations');
    expect(await page.locator('[data-calc-id]').count()).toBe(66);

    await page.fill('[data-testid="calculations-search"]', 'weaning');
    await expect(page.locator('[data-testid="calc-ANI-3"]')).toBeVisible();
    await expect(page.locator('[data-testid="calc-FED-8"]')).toBeHidden();

    await page.evaluate(() => { window.location.hash = '#/settings/calculations?id=FED-8'; });
    await expect(page.locator('[data-testid="calc-FED-8"]')).toHaveAttribute('open', '');
    await expect(page.locator('[data-testid="calc-exposure-FED-8"]')).toContainText('feed_inventory');

    await page.evaluate(() => { window.location.hash = '#/reports'; });
    await page.waitForSelector('[data-testid="reports-tab-strip"]');
    await expect(page.locator('[data-testid="reports-tab-reference"]')).toHaveCount(0);
  });
});
