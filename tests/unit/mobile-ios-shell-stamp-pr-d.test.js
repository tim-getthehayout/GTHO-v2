/** @file PR D: iPhone shell uses the page height, and the header stamp is a short tappable button. */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { _reset, add } from '../../src/data/store.js';
import { readMainCssSource } from '../helpers/main-css-source.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as MemberEntity from '../../src/entities/operation-member.js';
import { buildStampShortLabel, buildStampLabel } from '../../src/ui/build-stamp.js';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';

const css = readMainCssSource();

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const TIM = '00000000-0000-0000-0000-0000000000c2';
const COPY_FAILED = 'Copy not available. Select the version above to copy it.';
const DIAG = /^(standalone|browser) · inner \d+ · vv (\d+|-) · screen \d+ · safe \d+\/\d+$/;

vi.mock('../../src/features/auth/session.js', () => ({
  getUser: vi.fn(),
  logout: vi.fn(),
}));

import { getUser } from '../../src/features/auth/session.js';

let clipboardDescriptor = null;

function installClipboard(writeText) {
  clipboardDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'clipboard')
    || Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText == null ? undefined : { writeText },
  });
}

function restoreClipboard() {
  if (!clipboardDescriptor) {
    try { delete navigator.clipboard; } catch { /* jsdom leaves it non-configurable */ }
    return;
  }
  try {
    Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  } catch {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  }
}

function mediaBlockAt(start) {
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  throw new Error('unclosed media query');
}

async function settle() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

async function mount() {
  const { renderHeader } = await import('../../src/ui/header.js');
  const app = document.createElement('div');
  app.id = 'app';
  document.body.appendChild(app);
  renderHeader(app);
  return app;
}

beforeAll(() => setLocale('en', enLocale));

beforeEach(() => {
  resetSheetScrollLock();
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  window.location.hash = '#/';
  document.querySelector('meta[name="app-version"]')?.remove();
  const meta = document.createElement('meta');
  meta.setAttribute('name', 'app-version');
  meta.setAttribute('content', '0.1.0');
  document.head.appendChild(meta);
  getUser.mockReset();
  getUser.mockReturnValue({ id: TIM, email: 'tim@example.com' });
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  add('operationMembers', MemberEntity.create({
    operationId: OP, userId: TIM, displayName: 'Tim', email: 'tim@example.com', role: 'owner', isDev: false,
  }), MemberEntity.validate, MemberEntity.toSupabaseShape, 'operation_members');
});

afterEach(() => {
  resetSheetScrollLock();
  restoreClipboard();
  clipboardDescriptor = null;
  try { delete navigator.standalone; } catch { /* not set */ }
});

describe('buildStampShortLabel', () => {
  it('keeps the time and commit tail of a baked stamp', () => {
    expect(buildStampShortLabel('b2026-12-24.1551-e1550ae')).toBe('1551-e1550ae');
    expect(buildStampShortLabel('b2026-12-24.1756-52f8104')).toBe('1756-52f8104');
  });

  it('returns dev, a version number, and empty values unchanged', () => {
    expect(buildStampShortLabel('dev')).toBe('dev');
    expect(buildStampShortLabel('0.1.0')).toBe('0.1.0');
    expect(buildStampShortLabel(null)).toBe(null);
    expect(buildStampShortLabel(undefined)).toBe(undefined);
  });
});

describe('header version sheet', () => {
  it('renders a button whose label names the full stamp and whose spans hold the full and short text', async () => {
    const app = await mount();
    const full = buildStampLabel();
    const stamp = app.querySelector('[data-testid="header-build-stamp"]');
    expect(stamp.tagName).toBe('BUTTON');
    expect(stamp.getAttribute('type')).toBe('button');
    expect(stamp.classList.contains('header-build-stamp')).toBe(true);
    expect(stamp.classList.contains('header-build-stamp-btn')).toBe(true);
    expect(stamp.querySelector('.header-build-stamp-full').textContent).toBe(full);
    expect(stamp.querySelector('.header-build-stamp-short').textContent).toBe(buildStampShortLabel(full));
    expect(stamp.querySelector('.header-build-stamp-short').getAttribute('aria-hidden')).toBe('true');
    expect(stamp.getAttribute('aria-label')).toContain(full);
    expect(stamp.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('opens the App version sheet from the stamp, copies the full stamp, and closes', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    installClipboard(writeText);
    const app = await mount();
    const full = buildStampLabel();
    app.querySelector('[data-testid="header-build-stamp"]').click();

    const wrap = document.getElementById('version-sheet-wrap');
    expect(wrap.classList.contains('open')).toBe(true);
    expect(wrap.classList.contains('sheet-wrap')).toBe(true);
    expect(wrap.classList.contains('version-sheet-wrap')).toBe(true);
    const panel = document.getElementById('version-sheet-panel');
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(panel.getAttribute('aria-label')).toBe('App version');
    expect(panel.querySelector('h2').textContent).toBe('App version');
    expect(panel.querySelector('.sheet-handle')).toBeTruthy();
    expect(document.querySelector('[data-testid="version-sheet-stamp"]').textContent).toBe(full);
    expect(document.querySelector('[data-testid="version-sheet-app-version"]').textContent).toBe('App version: 0.1.0');
    expect(document.querySelector('[data-testid="version-sheet-copy"]').textContent).toBe('Copy');
    expect(document.querySelector('[data-testid="version-sheet-copy-status"]').textContent).toBe('');
    expect(document.querySelector('[data-testid="version-sheet-copy-status"]').getAttribute('aria-live')).toBe('polite');
    expect(document.querySelector('[data-testid="version-sheet-diagnostics"]').textContent).toMatch(DIAG);

    document.querySelector('[data-testid="version-sheet-copy"]').click();
    await settle();
    expect(writeText).toHaveBeenCalledWith(full);
    expect(document.querySelector('[data-testid="version-sheet-copy-status"]').textContent).toBe('Copied');

    document.querySelector('[data-testid="version-sheet-close"]').click();
    expect(wrap.classList.contains('open')).toBe(false);

    app.querySelector('[data-testid="header-build-stamp"]').click();
    expect(document.getElementById('version-sheet-wrap').classList.contains('open')).toBe(true);
    expect(document.querySelector('[data-testid="version-sheet-copy-status"]').textContent).toBe('');
    document.querySelector('[data-testid="version-sheet-backdrop"]').click();
    expect(document.getElementById('version-sheet-wrap').classList.contains('open')).toBe(false);
  });

  it('shows the fallback when the clipboard is missing or the write is rejected', async () => {
    installClipboard(null);
    const app = await mount();
    app.querySelector('[data-testid="header-build-stamp"]').click();
    document.querySelector('[data-testid="version-sheet-copy"]').click();
    await settle();
    expect(document.querySelector('[data-testid="version-sheet-copy-status"]').textContent).toBe(COPY_FAILED);

    document.querySelector('[data-testid="version-sheet-close"]').click();
    installClipboard(vi.fn().mockRejectedValue(new Error('denied')));
    app.querySelector('[data-testid="header-build-stamp"]').click();
    expect(document.querySelector('[data-testid="version-sheet-copy-status"]').textContent).toBe('');
    document.querySelector('[data-testid="version-sheet-copy"]').click();
    await settle();
    expect(document.querySelector('[data-testid="version-sheet-copy-status"]').textContent).toBe(COPY_FAILED);
  });

  it('refreshes diagnostics, including standalone, each time the sheet opens', async () => {
    const app = await mount();
    app.querySelector('[data-testid="header-build-stamp"]').click();
    expect(document.querySelector('[data-testid="version-sheet-diagnostics"]').textContent.startsWith('browser')).toBe(true);

    navigator.standalone = true;
    const inner = Object.getOwnPropertyDescriptor(window, 'innerHeight');
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 852 });
    app.querySelector('[data-testid="header-build-stamp"]').click();
    const line = document.querySelector('[data-testid="version-sheet-diagnostics"]').textContent;
    expect(line.startsWith('standalone')).toBe(true);
    expect(line).toContain('inner 852');
    expect(line).toMatch(DIAG);
    if (inner) Object.defineProperty(window, 'innerHeight', inner);
  });
});

describe('PR D shell and stamp CSS', () => {
  it('sizes the phone #app to the page height, with no viewport units in that rule', () => {
    const start = css.search(/@media \(max-width: 899px\) \{\s*html,\s*body/);
    expect(start).toBeGreaterThan(-1);
    const block = mediaBlockAt(start);
    const app = block.match(/#app\s*\{([^}]*)\}/);
    expect(app[1]).toMatch(/(?:^|[^-])height:\s*100%/);
    expect(app[1]).toMatch(/max-height:\s*100%/);
    expect(app[1]).not.toMatch(/dvh/);
    expect(app[1]).not.toMatch(/vh/);
    expect(app[1]).toMatch(/overflow:\s*hidden/);
    expect(app[1]).toMatch(/display:\s*flex/);
    expect(app[1]).toMatch(/flex-direction:\s*column/);
  });

  it('does not set direction rtl on the stamp or the version sheet', () => {
    const stampRules = css.split('}').filter(block => block.includes('header-build-stamp') || block.includes('version-sheet')).join('}');
    expect(stampRules).not.toMatch(/direction:\s*rtl/);
  });

  it('keeps the authenticated stamp visible below 360px', () => {
    expect(css).toMatch(/\.header-build-stamp\.header-build-stamp-btn \{\s*display:\s*inline-flex;\s*\}/);
  });
});
