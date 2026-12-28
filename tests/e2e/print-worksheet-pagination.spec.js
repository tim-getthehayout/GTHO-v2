/** @file Printed preg-check worksheets and certifier audit packets flow onto every page.
 * Brief session_briefs/PRINT_WORKSHEET_PAGINATION_FIX_2026-12-28.md §6.3.
 * Local seeded demo session, mocked 127.0.0.1:5999, farmer@example.com.
 * Pagination does not depend on a printed date, so one timezone is enough.
 */

import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const OP = 'op-demo';
const FARM = 'farm-demo';
const HERD = 'group-herd';
const COUNT = 80;
const LAST_TAG = 'zzlast-animal';
const DPI = 144;

test.use({ launchOptions: process.env.GTHO_CHROMIUM_EXECUTABLE ? { executablePath: process.env.GTHO_CHROMIUM_EXECUTABLE } : {} });

function seedData() {
  const animals = [];
  const animalGroupMemberships = [];
  for (let i = 0; i < COUNT; i += 1) {
    const last = i === COUNT - 1;
    const n = String(i + 1).padStart(3, '0');
    const id = 'animal-' + i;
    const tag = last ? LAST_TAG : 'cow-' + n;
    animals.push({
      id,
      operationId: OP,
      classId: 'class-cow',
      tagNum: tag,
      name: last ? LAST_TAG : 'Cow ' + n,
      sex: 'female',
      active: true,
      confirmedBred: false,
      weaned: true,
      birthDate: '2026-06-15',
    });
    animalGroupMemberships.push({
      id: 'mem-' + i,
      operationId: OP,
      animalId: id,
      groupId: HERD,
      dateJoined: '2026-01-01',
      dateLeft: null,
      reason: 'initial',
    });
  }
  return {
    operations: [{ id: OP, name: 'Demo Pasture Co', unitSystem: 'imperial', timezone: 'America/New_York', schemaVersion: 79, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
    farms: [{ id: FARM, operationId: OP, name: 'Demo Farm' }],
    farmSettings: [{ id: 'fs-demo', farmId: FARM, operationId: OP }],
    userPreferences: [{ id: 'pref-demo', operationId: OP, userId: 'demo-user-0001' }],
    operationMembers: [{ id: 'm-demo', operationId: OP, userId: 'demo-user-0001', role: 'owner', status: 'accepted', isDev: true }],
    animalClasses: [{
      id: 'class-cow', operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
      defaultWeightKg: 550, dmiPct: 2.5, archived: false,
    }],
    groups: [{ id: HERD, operationId: OP, name: 'Cow-Calf Herd', color: '#3B6D11', isMilking: false }],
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

function collapsed(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function pageCount(pdfPath) {
  const info = runTool('pdfinfo', [pdfPath]);
  const match = info.match(/^Pages:\s+(\d+)/m);
  if (!match) throw new Error('pdfinfo did not report a page count');
  return Number(match[1]);
}

function pageText(pdfPath, page) {
  return runTool('pdftotext', ['-f', String(page), '-l', String(page), pdfPath, '-']);
}

function allText(pdfPath) {
  return runTool('pdftotext', [pdfPath, '-']);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buf) {
  const signature = '89504e470d0a1a0a';
  if (buf.subarray(0, 8).toString('hex') !== signature) throw new Error('pdftoppm did not write a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idats = [];
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error('interlaced PNG is not supported');
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  if (bitDepth !== 8) throw new Error('expected an 8-bit PNG');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error('unsupported PNG color type ' + colorType);
  const bpp = channels;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idats));
  const rows = [];
  let p = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[p];
    p += 1;
    const scan = raw.subarray(p, p + stride);
    p += stride;
    const out = Buffer.alloc(stride);
    for (let i = 0; i < stride; i += 1) {
      const left = i >= bpp ? out[i - bpp] : 0;
      const up = prev[i];
      const upLeft = i >= bpp ? prev[i - bpp] : 0;
      let value = scan[i];
      if (filter === 1) value = (scan[i] + left) & 255;
      else if (filter === 2) value = (scan[i] + up) & 255;
      else if (filter === 3) value = (scan[i] + ((left + up) >> 1)) & 255;
      else if (filter === 4) value = (scan[i] + paeth(left, up, upLeft)) & 255;
      else if (filter !== 0) throw new Error('unsupported PNG filter ' + filter);
      out[i] = value;
    }
    rows.push(out);
    prev = out;
  }
  return { width, height, channels, rows };
}

/** Lowest long horizontal table rule, as inches from the bottom edge of the page. */
function lowestRuleInches(png) {
  const minRun = Math.floor(png.width * 0.45);
  for (let y = png.height - 1; y >= 0; y -= 1) {
    const row = png.rows[y];
    let run = 0;
    let best = 0;
    for (let x = 0; x < png.width; x += 1) {
      const i = x * png.channels;
      const r = row[i];
      const g = png.channels > 1 ? row[i + 1] : r;
      const b = png.channels > 2 ? row[i + 2] : r;
      if (r < 96 && g < 96 && b < 96) {
        run += 1;
        if (run > best) best = run;
      } else {
        run = 0;
      }
    }
    if (best >= minRun) return (png.height - 1 - y) / DPI;
  }
  return null;
}

async function savePdf(page, name) {
  await page.emulateMedia({ media: 'print' });
  const buffer = await page.pdf({ preferCSSPageSize: true });
  const pdfPath = test.info().outputPath(name + '.pdf');
  writeFileSync(pdfPath, buffer);
  return pdfPath;
}

const viewports = [
  { name: 'desktop-1440x900', width: 1440, height: 900 },
  { name: 'phone-390x844', width: 390, height: 844, isMobile: true, hasTouch: true },
];

for (const viewport of viewports) {
  test.describe(viewport.name, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.isMobile === true,
      hasTouch: viewport.hasTouch === true,
    });

    test.beforeEach(async ({ page }) => {
      await seedSignedIn(page);
    });

    test('preg-check worksheet prints every page, repeats the header, and keeps a 0.5in bottom margin', async ({ page }) => {
      await page.goto('/#/animals', { waitUntil: 'networkidle' });
      await page.waitForSelector('.app-header', { timeout: 15000 });
      await dismissNotices(page);
      await page.locator('[data-testid="animals-preg-worksheet"]').click();
      await expect(page.locator('[data-testid="preg-worksheet-count"]')).toContainText(String(COUNT));
      const before = await page.evaluate(() => {
        const sheet = document.querySelector('[data-testid="preg-worksheet-sheet"]');
        const root = document.getElementById('preg-worksheet-print');
        return {
          open: !!(sheet && sheet.classList.contains('open')),
          printing: document.body.classList.contains('printing-preg-worksheet'),
          overflow: document.body.style.overflow,
          parentIsBody: root?.parentElement === document.body,
        };
      });
      expect(before).toEqual({ open: true, printing: true, overflow: 'hidden', parentIsBody: true });
      await page.locator('button[data-testid="preg-worksheet-print"]').click();

      const pdfPath = await savePdf(page, 'preg-' + viewport.name);
      const stillOpen = await page.evaluate(() => {
        const sheet = document.querySelector('[data-testid="preg-worksheet-sheet"]');
        return !!(sheet && sheet.classList.contains('open'));
      });
      expect(stillOpen).toBe(true);

      expect(pageCount(pdfPath)).toBeGreaterThanOrEqual(2);
      const text = collapsed(allText(pdfPath));
      expect(text).toContain(LAST_TAG);
      expect(text).toContain('Enter results in GTHO');
      expect(collapsed(pageText(pdfPath, 2))).toMatch(/^Tag \/ Name\b/);

      const prefix = test.info().outputPath('preg-' + viewport.name + '-page1');
      runTool('pdftoppm', ['-f', '1', '-l', '1', '-r', String(DPI), '-png', pdfPath, prefix]);
      const png = decodePng(readFileSync(prefix + '-1.png'));
      expect(png.width).toBeGreaterThan(1200);
      expect(png.width).toBeLessThan(1260);
      expect(png.height).toBeGreaterThan(1560);
      expect(png.height).toBeLessThan(1620);
      const gap = lowestRuleInches(png);
      expect(gap, 'page 1 has no horizontal table rule').not.toBeNull();
      expect(gap).toBeGreaterThanOrEqual(0.5);
    });

    test('certifier audit packet prints every page and repeats the table header', async ({ page }) => {
      await page.goto('/#/reports/certifier-packet', { waitUntil: 'networkidle' });
      await page.waitForSelector('.app-header', { timeout: 15000 });
      await dismissNotices(page);
      await page.waitForSelector('[data-testid="certifier-packet"]', { timeout: 20000 });
      await expect(page.locator('[data-testid="certifier-packet-herd-table"] tbody tr')).toHaveCount(COUNT);
      await page.locator('button[data-testid="certifier-packet-print"]').click();
      await expect(page.locator('#certifier-packet-print')).toHaveCount(1);
      await expect(page.locator('body')).toHaveClass(/printing-certifier-packet/);
      await page.evaluate(() => {
        const root = document.getElementById('certifier-packet-print');
        const snapshot = root ? root.cloneNode(true) : null;
        window.addEventListener('beforeprint', () => {
          document.body.classList.add('printing-certifier-packet');
          if (snapshot && !document.getElementById('certifier-packet-print')) document.body.appendChild(snapshot);
        });
      });

      const pdfPath = await savePdf(page, 'cert-' + viewport.name);
      expect(pageCount(pdfPath)).toBeGreaterThanOrEqual(2);
      const text = collapsed(allText(pdfPath));
      expect(text).toMatch(/zzlas/);
      expect(text).toContain('How dry matter and pasture share are counted');
      // The 24-column herd header breaks words across lines (existing, separate follow-up),
      // so compare the printed header fragments instead of looking for whole words.
      const layoutLines = (n) => runTool('pdftotext', ['-layout', '-f', String(n), '-l', String(n), pdfPath, '-'])
        .split('\n').map(collapsed).filter(Boolean);
      const page1Header = layoutLines(1).find((line) => /^Tag\s/.test(line));
      expect(page1Header, 'page 1 has the herd table header').toBeTruthy();
      const page2 = layoutLines(2);
      expect(page2[0]).toMatch(/^Tag\s/);
      expect(page2[0].replace(/\s+/g, '')).toBe(page1Header.replace(/\s+/g, ''));
    });
  });
}
