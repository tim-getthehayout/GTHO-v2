/** @file Sync status icons, Settings health parity, scrubbed export, and the status sheet. */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { _reset, setSyncAdapter } from '../../src/data/store.js';
import { _resetFirstLoadGateForTests } from '../../src/features/auth/first-load-state.js';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';

const pull = vi.hoisted(() => ({
  pullAllRemote: vi.fn(async () => ({ pulled: 0, errors: 0 })),
}));

vi.mock('../../src/data/pull-remote.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    pullAllRemote: (...args) => pull.pullAllRemote(...args),
  };
});

import {
  SYNC_STATE_ICONS, renderSyncIcon, buildScrubbedFailedWritesPayload, runSyncRecovery,
} from '../../src/ui/sync-indicator.js';
import { renderHeader, openSyncStatusSheet } from '../../src/ui/header.js';
import { renderSyncSection } from '../../src/features/settings/index.js';

const SECRET_SAMPLES = [
  'Bearer super-secret-auth',
  'access-token-value',
  'cookie-value',
  'header-secret',
  'jwt-value',
  'api-key-value',
  'password-value',
  'top-token-value',
  'top-cookie-value',
  'top-header',
  'top-jwt-value',
  'top-api-key',
  'top-password',
  'top-auth',
];

function failedLetters() {
  return [
    {
      table: 'animals',
      operation: 'update',
      record: {
        id: 'a1',
        name: 'Bessie',
        authorization: 'Bearer super-secret-auth',
        access_token: 'access-token-value',
        nested: {
          cookie: 'cookie-value',
          headers: { Authorization: 'header-secret' },
          note: 'keep-me',
          apiKey: 'api-key-value',
          jwt: 'jwt-value',
          password: 'password-value',
        },
      },
      reason: 'server rejected',
      error: 'row missing',
      attempts: 4,
      origin_at: '2026-12-24T00:00:00.000Z',
      dead_lettered_at: '2026-12-24T01:00:00.000Z',
      token: 'top-token-value',
      cookie: 'top-cookie-value',
      headers: { Authorization: 'top-header' },
      jwt: 'top-jwt-value',
      apiKey: 'top-api-key',
      password: 'top-password',
      authorization: 'top-auth',
    },
    {
      table: 'events',
      operation: 'push',
      record: { id: 'e1', token: 'access-token-value', note: 'second' },
      reason: 'timeout',
      error: 'still waiting',
      attempts: 2,
      origin_at: '2026-12-24T02:00:00.000Z',
      dead_lettered_at: '2026-12-24T03:00:00.000Z',
    },
  ];
}

function install(health, extra = {}) {
  const state = health;
  if (state.queueLength == null) state.queueLength = 0;
  if (state.deadLetterCount == null) state.deadLetterCount = 0;
  if (state.status == null) state.status = 'idle';
  const adapter = {
    getStatus: extra.getStatus || (() => 'idle'),
    getSyncHealth: () => ({ ...state }),
    retryDeadLetters: extra.retryDeadLetters || vi.fn(),
    flush: extra.flush || vi.fn(async () => {}),
    getDeadLetters: extra.getDeadLetters || (() => []),
    state,
  };
  setSyncAdapter(adapter);
  return adapter;
}

function fill(template, count) {
  return template.replace('{count}', String(count));
}

function mountHeader() {
  const app = document.createElement('div');
  document.body.appendChild(app);
  renderHeader(app);
  return app;
}

async function settle() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

beforeAll(() => setLocale('en', enLocale));

beforeEach(() => {
  pull.pullAllRemote.mockReset();
  pull.pullAllRemote.mockImplementation(async () => {
    localStorage.setItem('gtho_last_pulled_at', String(Date.now()));
    return { pulled: 0, errors: 0 };
  });
  resetSheetScrollLock();
  _reset();
  _resetFirstLoadGateForTests();
  localStorage.clear();
  document.body.innerHTML = '';
  window.location.hash = '#/';
});

afterEach(() => {
  document.querySelector('[data-testid="sync-sheet-close"]')?.click();
  resetSheetScrollLock();
  document.body.innerHTML = '';
});

describe('sync state icons', () => {
  const cases = [
    { dot: 'sync-ok', health: { status: 'idle' }, fresh: true, label: /^Synced · last refresh / },
    { dot: 'sync-pending', health: { status: 'syncing', queueLength: 1 }, fresh: false, label: 'Syncing...' },
    { dot: 'sync-stale', health: { status: 'idle' }, fresh: false, label: enLocale.sync.stale },
    { dot: 'sync-off', health: { status: 'offline' }, fresh: true, label: 'Offline' },
    { dot: 'sync-err', health: { status: 'error' }, fresh: true, label: 'Sync error' },
    { dot: 'sync-failed', health: { status: 'idle', deadLetterCount: 2 }, fresh: true, label: 'Sync failed · 2 pending' },
  ];

  it('renders six distinct SVG silhouettes, labels, aria-labels, and data-sync-state', () => {
    expect(Object.keys(SYNC_STATE_ICONS)).toEqual(cases.map(item => item.dot));
    expect(new Set(Object.values(SYNC_STATE_ICONS)).size).toBe(6);

    const paths = [];
    const labels = [];
    for (const item of cases) {
      const icon = renderSyncIcon(item.dot);
      const path = icon.querySelector('path');
      const svg = icon.querySelector('svg');
      expect(path).toBeTruthy();
      expect(path.getAttribute('d')).toBe(SYNC_STATE_ICONS[item.dot]);
      expect(path.getAttribute('d').length).toBeGreaterThan(0);
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('width')).toBe('14');
      expect(svg.getAttribute('height')).toBe('14');
      expect(svg.getAttribute('stroke')).toBe('currentColor');
      expect(icon.className).toBe(`sync-dot ${item.dot}`);
      expect(icon.getAttribute('data-sync-state')).toBe(item.dot);
      expect(icon.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
      paths.push(path.getAttribute('d'));

      document.body.innerHTML = '';
      localStorage.removeItem('gtho_last_pulled_at');
      if (item.fresh) localStorage.setItem('gtho_last_pulled_at', String(Date.now()));
      install(item.health, { getStatus: () => 'idle' });
      const app = mountHeader();
      const btn = app.querySelector('[data-testid="header-sync-status"]');
      const strip = app.querySelector('[data-testid="dsk-sync-strip"]');
      const label = btn.getAttribute('aria-label');
      if (item.label instanceof RegExp) expect(label).toMatch(item.label);
      else expect(label).toBe(item.label);
      expect(btn.getAttribute('title')).toBe(label);
      expect(btn.getAttribute('data-sync-state')).toBe(item.dot);
      expect(btn.querySelector('.sync-dot').className).toBe(`sync-dot ${item.dot}`);
      expect(btn.querySelector('.sync-dot').getAttribute('data-sync-state')).toBe(item.dot);
      expect(btn.querySelector('path').getAttribute('d')).toBe(SYNC_STATE_ICONS[item.dot]);
      expect(strip.getAttribute('data-sync-state')).toBe(item.dot);
      expect(strip.querySelector('.sync-label').textContent).toBe(label);
      expect(strip.querySelector('path').getAttribute('d')).toBe(SYNC_STATE_ICONS[item.dot]);
      labels.push(label);
    }
    expect(new Set(paths).size).toBe(6);
    expect(new Set(labels).size).toBe(6);
    const failedBtn = document.querySelector('[data-testid="header-sync-status"]');
    expect(failedBtn.querySelector('[data-testid="header-sync-failed-count"]').textContent).toBe('2');
  });
});

describe('Settings sync health parity', () => {
  it('uses getSyncHealth() even when getStatus() is idle', () => {
    const adapter = install(
      { status: 'failed', queueLength: 0, deadLetterCount: 2 },
      { getStatus: () => 'idle' },
    );
    expect(adapter.getStatus()).toBe('idle');
    const card = renderSyncSection();
    document.body.appendChild(card);
    const status = card.querySelector('[data-testid="settings-sync-status"]');
    expect(status.getAttribute('data-sync-state')).toBe('sync-failed');
    expect(status.querySelector('.sync-dot').className).toBe('sync-dot sync-failed');
    expect(status.querySelector('path').getAttribute('d')).toBe(SYNC_STATE_ICONS['sync-failed']);
    expect(status.textContent).toContain('Sync failed · 2 pending');
    expect(card.querySelector('[data-testid="settings-retry-failed-writes-btn"]').textContent).toBe('Retry failed writes');
    expect(card.querySelector('[data-testid="settings-export-failed-writes-btn"]').textContent).toBe('Export failed writes');
  });

  it('hides export and retry when nothing has failed, and notes a waiting queue', () => {
    install({ status: 'syncing', queueLength: 3, deadLetterCount: 0 });
    const card = renderSyncSection();
    expect(card.querySelector('[data-testid="settings-export-failed-writes-btn"]')).toBeNull();
    expect(card.querySelector('[data-testid="settings-retry-failed-writes-btn"]')).toBeNull();
    expect(card.querySelector('[data-testid="settings-sync-status"]').getAttribute('data-sync-state')).toBe('sync-pending');
    const note = card.querySelector('[data-testid="settings-sync-action-note"]');
    expect(note.textContent).toBe('3 items queued');
    expect(note.classList.contains('is-muted')).toBe(true);
  });

  it('retries with progress and a result, then re-renders without the export button', async () => {
    const health = { status: 'failed', queueLength: 0, deadLetterCount: 2 };
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    pull.pullAllRemote.mockImplementation(() => gate);
    install(health, {
      getStatus: () => 'idle',
      retryDeadLetters: () => {
        health.deadLetterCount = 0;
        health.status = 'idle';
      },
      getDeadLetters: () => failedLetters(),
    });
    const card = renderSyncSection();
    document.body.appendChild(card);
    card.querySelector('[data-testid="settings-retry-failed-writes-btn"]').click();
    expect(card.querySelector('[data-testid="settings-sync-action-note"]').textContent).toBe(enLocale.sync.retryingFailed);
    localStorage.setItem('gtho_last_pulled_at', String(Date.now()));
    release({ pulled: 0, errors: 0 });
    await gate;
    await settle();
    const note = document.querySelector('[data-testid="settings-sync-action-note"]');
    expect(note.textContent).toMatch(/^Synced at /);
    expect(document.querySelector('[data-testid="settings-export-failed-writes-btn"]')).toBeNull();
    expect(document.querySelector('[data-testid="settings-retry-failed-writes-btn"]')).toBeNull();
    expect(document.querySelector('[data-testid="settings-sync-status"]').getAttribute('data-sync-state')).not.toBe('sync-failed');
  });
});

describe('failed-write export', () => {
  it('keeps only safe fields and matches the dead-letter count', () => {
    const payload = buildScrubbedFailedWritesPayload(failedLetters(), 'b2026-12-24.1200-abc1234');
    expect(payload.count).toBe(2);
    expect(payload.buildStamp).toBe('b2026-12-24.1200-abc1234');
    expect(payload.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(payload.entries[0]).toEqual({
      table: 'animals',
      operation: 'update',
      record: { id: 'a1', name: 'Bessie', nested: { note: 'keep-me' } },
      reason: 'server rejected',
      error: 'row missing',
      attempts: 4,
      origin_at: '2026-12-24T00:00:00.000Z',
      dead_lettered_at: '2026-12-24T01:00:00.000Z',
    });
    expect(payload.entries[1].record).toEqual({ id: 'e1', note: 'second' });
    const raw = JSON.stringify(payload);
    for (const secret of SECRET_SAMPLES) expect(raw).not.toContain(secret);
    for (const key of ['authorization', 'access_token', 'cookie', 'headers', 'jwt', 'apiKey', 'password', 'token']) {
      expect(raw.toLowerCase()).not.toContain(`"${key.toLowerCase()}"`);
    }
  });

  it('downloads a local-dated JSON file from Settings', async () => {
    const letters = failedLetters();
    install(
      { status: 'failed', queueLength: 0, deadLetterCount: letters.length },
      { getStatus: () => 'idle', getDeadLetters: () => letters },
    );
    const card = renderSyncSection();
    document.body.appendChild(card);
    const blobs = [];
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
      blobs.push(blob);
      return 'blob:failed-writes';
    });
    const downloads = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function patched() {
      if (this.download) downloads.push(this.download);
    };
    try {
      card.querySelector('[data-testid="settings-export-failed-writes-btn"]').click();
      expect(downloads).toEqual([`gtho-failed-writes-${getLocalTodayStr()}.json`]);
      const saved = JSON.parse(await blobs[0].text());
      expect(saved.count).toBe(letters.length);
      const raw = JSON.stringify(saved);
      for (const secret of SECRET_SAMPLES) expect(raw).not.toContain(secret);
      expect(card.querySelector('[data-testid="settings-sync-action-note"]').textContent)
        .toBe(fill(enLocale.sync.savedFailedWrites, letters.length));
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
      createSpy.mockRestore();
    }
  });
});

describe('Sync status sheet', () => {
  it('opens from the header, shows progress and outcome, and hides export when nothing failed', async () => {
    const health = { status: 'failed', queueLength: 1, deadLetterCount: 2 };
    const letters = failedLetters();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    pull.pullAllRemote.mockImplementation(() => gate);
    install(health, {
      getStatus: () => 'idle',
      retryDeadLetters: () => {
        health.deadLetterCount = 0;
        health.queueLength = 0;
        health.status = 'idle';
      },
      getDeadLetters: () => letters,
    });
    localStorage.setItem('gtho_last_pulled_at', String(Date.now()));
    const app = mountHeader();
    const btn = app.querySelector('[data-testid="header-sync-status"]');
    btn.click();

    const wrap = document.getElementById('sync-status-sheet-wrap');
    expect(wrap.classList.contains('open')).toBe(true);
    expect(wrap.classList.contains('sheet-wrap')).toBe(true);
    expect(document.querySelector('[data-testid="sync-sheet-headline"]').textContent).toBe('Sync failed · 2 pending');
    expect(document.querySelector('[data-testid="sync-sheet-queue"]').textContent).toBe('Queued changes: 1');
    expect(document.querySelector('[data-testid="sync-sheet-failed"]').textContent).toBe('Failed writes: 2');
    expect(document.querySelector('[data-testid="sync-sheet-last-refresh"]').textContent).toMatch(/^Last refresh /);
    expect(document.querySelector('[data-testid="sync-sheet-primary"]').textContent).toBe('Retry failed writes');
    expect(document.querySelector('[data-testid="sync-export-failed-btn"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="header-sync-live"]').textContent).toContain('Sync failed');
    expect(document.querySelector('[data-testid="header-sync-live"]').getAttribute('aria-live')).toBe('polite');
    expect(document.querySelector('[data-testid="sync-sheet-status"]').getAttribute('aria-live')).toBe('polite');

    const blobs = [];
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
      blobs.push(blob);
      return 'blob:failed-writes';
    });
    const downloads = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function patched() {
      if (this.download) downloads.push(this.download);
    };
    try {
      document.querySelector('[data-testid="sync-export-failed-btn"]').click();
      expect(downloads).toEqual([`gtho-failed-writes-${getLocalTodayStr()}.json`]);
      const saved = JSON.parse(await blobs[0].text());
      expect(saved.count).toBe(2);
      for (const secret of SECRET_SAMPLES) expect(JSON.stringify(saved)).not.toContain(secret);
      expect(document.querySelector('[data-testid="sync-sheet-status"]').textContent)
        .toBe(fill(enLocale.sync.savedFailedWrites, 2));
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
      createSpy.mockRestore();
    }

    document.querySelector('[data-testid="sync-sheet-primary"]').click();
    expect(document.querySelector('[data-testid="sync-sheet-status"]').textContent).toBe(enLocale.sync.retryingFailed);
    release({ pulled: 0, errors: 0 });
    await gate;
    await settle();
    expect(document.querySelector('[data-testid="sync-sheet-status"]').textContent).toMatch(/^Synced at /);
    expect(document.querySelector('[data-testid="sync-export-failed-btn"]')).toBeNull();
    expect(document.querySelector('[data-testid="sync-sheet-primary"]').textContent).toBe('Retry / Refresh now');
    expect(document.querySelector('[data-testid="header-sync-failed-count"]')).toBeNull();
  });

  it('hides export at count 0 and reports a failed refresh', async () => {
    install({ status: 'idle', queueLength: 0, deadLetterCount: 0 });
    localStorage.setItem('gtho_last_pulled_at', String(Date.now()));
    pull.pullAllRemote.mockRejectedValueOnce(new Error('offline'));
    const app = mountHeader();
    app.querySelector('[data-testid="header-sync-status"]').click();
    expect(document.querySelector('[data-testid="sync-export-failed-btn"]')).toBeNull();
    expect(document.querySelector('[data-testid="sync-sheet-primary"]').textContent).toBe('Retry / Refresh now');
    document.querySelector('[data-testid="sync-sheet-primary"]').click();
    expect(document.querySelector('[data-testid="sync-sheet-status"]').textContent).toBe(enLocale.sync.refreshing);
    await settle();
    expect(document.querySelector('[data-testid="sync-sheet-status"]').textContent).toBe(enLocale.sync.refreshFailed);
    expect(document.querySelector('[data-testid="header-sync-live"]').textContent).toBe(enLocale.sync.refreshFailed);
  });

  it('says how many writes are still failed', async () => {
    install(
      { status: 'failed', queueLength: 0, deadLetterCount: 2 },
      { getStatus: () => 'idle', retryDeadLetters: vi.fn() },
    );
    mountHeader();
    document.querySelector('[data-testid="header-sync-status"]').click();
    document.querySelector('[data-testid="sync-sheet-primary"]').click();
    await settle();
    expect(document.querySelector('[data-testid="sync-sheet-status"]').textContent)
      .toBe(fill(enLocale.sync.writesStillFailed, 2));
    expect(document.querySelector('[data-testid="sync-export-failed-btn"]')).toBeTruthy();
  });

  it('closes on Escape and returns focus to the trigger', () => {
    install({ status: 'idle', queueLength: 0, deadLetterCount: 0 });
    localStorage.setItem('gtho_last_pulled_at', String(Date.now()));
    const app = mountHeader();
    const btn = app.querySelector('[data-testid="header-sync-status"]');
    btn.focus();
    btn.click();
    const wrap = document.getElementById('sync-status-sheet-wrap');
    expect(wrap.classList.contains('open')).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('[data-testid="sync-sheet-primary"]'));
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(wrap.classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(btn);
  });

  it('closes from the backdrop and the Close button', () => {
    install({ status: 'offline', queueLength: 0, deadLetterCount: 0 });
    const app = mountHeader();
    const strip = app.querySelector('[data-testid="dsk-sync-strip"]');
    openSyncStatusSheet(strip);
    expect(document.getElementById('sync-status-sheet-wrap').classList.contains('open')).toBe(true);
    document.querySelector('[data-testid="sync-status-sheet-backdrop"]').click();
    expect(document.getElementById('sync-status-sheet-wrap').classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(strip);

    app.querySelector('[data-testid="header-sync-status"]').click();
    document.querySelector('[data-testid="sync-sheet-close"]').click();
    expect(document.getElementById('sync-status-sheet-wrap').classList.contains('open')).toBe(false);
  });
});

describe('runSyncRecovery pull result', () => {
  function adapter() {
    return install({ status: 'idle', queueLength: 0, deadLetterCount: 0 });
  }

  it('reports Refresh failed when pullAllRemote resolves offline', async () => {
    const sync = adapter();
    localStorage.removeItem('gtho_last_pulled_at');
    pull.pullAllRemote.mockResolvedValueOnce({ pulled: 0, errors: 0, offline: true });
    const seen = [];
    const result = await runSyncRecovery(sync, { onStatus: (message) => seen.push(message) });
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe(enLocale.sync.refreshFailed);
    expect(result.outcome).not.toMatch(/^Synced at /);
    expect(seen.at(-1)).toBe(enLocale.sync.refreshFailed);
    expect(localStorage.getItem('gtho_last_pulled_at')).toBeNull();
  });

  it('reports Refresh failed when pullAllRemote resolves with table errors', async () => {
    const sync = adapter();
    localStorage.removeItem('gtho_last_pulled_at');
    pull.pullAllRemote.mockResolvedValueOnce({ pulled: 0, errors: 1 });
    const result = await runSyncRecovery(sync);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe(enLocale.sync.refreshFailed);
    expect(result.outcome).not.toMatch(/^Synced at /);
    expect(localStorage.getItem('gtho_last_pulled_at')).toBeNull();
  });

  it('reports Refresh failed when pullAllRemote resolves discarded', async () => {
    const sync = adapter();
    localStorage.removeItem('gtho_last_pulled_at');
    pull.pullAllRemote.mockResolvedValueOnce({ pulled: 0, errors: 0, discarded: true });
    const result = await runSyncRecovery(sync);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe(enLocale.sync.refreshFailed);
    expect(result.outcome).not.toMatch(/^Synced at /);
  });

  it('does not invent a Date.now timestamp when a successful pull left no last-pull time', async () => {
    const sync = adapter();
    localStorage.removeItem('gtho_last_pulled_at');
    pull.pullAllRemote.mockResolvedValueOnce({ pulled: 0, errors: 0 });
    const result = await runSyncRecovery(sync);
    expect(result.ok).toBe(true);
    expect(result.outcome).toBe(enLocale.sync.synced);
    expect(result.outcome).not.toMatch(/^Synced at /);
    expect(localStorage.getItem('gtho_last_pulled_at')).toBeNull();
  });

  it('reports Synced at the recorded pull time after a successful pull', async () => {
    const sync = adapter();
    const stamp = Date.UTC(2026, 11, 24, 22, 0, 0);
    pull.pullAllRemote.mockImplementationOnce(async () => {
      localStorage.setItem('gtho_last_pulled_at', String(stamp));
      return { pulled: 3, errors: 0 };
    });
    const result = await runSyncRecovery(sync);
    const time = new Date(stamp).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    expect(result.ok).toBe(true);
    expect(result.outcome).toBe(enLocale.sync.syncedAt.replace('{time}', time));
  });

  it('keeps the still-failed writes message when dead letters remain after retry', async () => {
    const sync = install(
      { status: 'failed', queueLength: 0, deadLetterCount: 2 },
      { retryDeadLetters: vi.fn() },
    );
    pull.pullAllRemote.mockResolvedValueOnce({ pulled: 0, errors: 0, offline: true });
    const result = await runSyncRecovery(sync);
    expect(result.outcome).toBe(enLocale.sync.writesStillFailed.replace('{count}', '2'));
  });
});
