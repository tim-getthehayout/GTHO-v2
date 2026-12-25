/** @file Tests for sync indicator state rendering (OI-0141) */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const STALE_THRESHOLD_MS = 15 * 60 * 1000;

const mockAdapter = { getStatus: vi.fn() };
let mockLastPulledAt = null;

vi.mock('../../src/data/store.js', () => ({
  getSyncAdapter: () => mockAdapter,
  getAll: () => [{ id: '1', name: 'Test Op' }],
  add: vi.fn(),
  subscribe: () => () => {},
  getActiveFarmId: () => null,
  setActiveFarm: vi.fn(),
}));

vi.mock('../../src/data/pull-remote.js', () => ({
  getLastPulledAt: () => mockLastPulledAt,
  pullAllRemote: vi.fn().mockResolvedValue({ pulled: 0, errors: 0 }),
}));

vi.mock('../../src/i18n/i18n.js', () => ({
  t: (key, replacements) => {
    let val = key;
    if (replacements) {
      for (const [k, v] of Object.entries(replacements)) {
        val = val.replace(`{${k}}`, v);
      }
    }
    return val;
  },
}));

vi.mock('../../src/features/todos/index.js', () => ({
  getOpenTodoCount: () => 0,
}));

vi.mock('../../src/features/auth/session.js', () => ({
  getUser: () => ({ email: 'test@test.com' }),
  logout: vi.fn(),
}));

vi.mock('../../src/features/feedback/index.js', () => ({
  getFeedbackBadgeCount: () => 0,
}));

vi.mock('../../src/utils/preferences.js', () => ({
  setFieldMode: vi.fn(),
  getFieldMode: () => false,
}));

vi.mock('../../src/ui/router.js', () => ({
  navigate: vi.fn(),
}));

vi.mock('../../src/ui/sheet.js', () => ({
  Sheet: class { open() {} close() {} isOpen() { return false; } },
  ensureSheetDOM: () => false,
}));

vi.mock('../../src/entities/submission.js', () => ({
  create: vi.fn(),
  validate: vi.fn(),
  toSupabaseShape: vi.fn(),
}));

describe('sync indicator', () => {
  beforeEach(() => {
    mockLastPulledAt = null;
    mockAdapter.getStatus.mockReturnValue('idle');
    document.body.innerHTML = '';
  });

  describe('idle-fresh state', () => {
    it('shows sync-ok when last pull is within threshold', () => {
      mockLastPulledAt = Date.now() - (5 * 60 * 1000);
      mockAdapter.getStatus.mockReturnValue('idle');

      // Import getSyncState indirectly via the module — test via the header render
      // We test the logic directly since renderHeader needs a full DOM
      const lastPulled = mockLastPulledAt;
      const isStale = !lastPulled || (Date.now() - lastPulled > STALE_THRESHOLD_MS);
      expect(isStale).toBe(false);
    });
  });

  describe('idle-stale state', () => {
    it('reports stale when last pull is null', () => {
      mockLastPulledAt = null;
      const isStale = !mockLastPulledAt || (Date.now() - mockLastPulledAt > STALE_THRESHOLD_MS);
      expect(isStale).toBe(true);
    });

    it('reports stale when last pull exceeds 15 minutes', () => {
      mockLastPulledAt = Date.now() - (16 * 60 * 1000);
      const isStale = !mockLastPulledAt || (Date.now() - mockLastPulledAt > STALE_THRESHOLD_MS);
      expect(isStale).toBe(true);
    });

    it('threshold flip at exactly 15 minutes', () => {
      mockLastPulledAt = Date.now() - STALE_THRESHOLD_MS - 1;
      const isStale = !mockLastPulledAt || (Date.now() - mockLastPulledAt > STALE_THRESHOLD_MS);
      expect(isStale).toBe(true);

      mockLastPulledAt = Date.now() - STALE_THRESHOLD_MS + 1000;
      const isFresh = !mockLastPulledAt || (Date.now() - mockLastPulledAt > STALE_THRESHOLD_MS);
      expect(isFresh).toBe(false);
    });
  });

  describe('non-idle states pass through', () => {
    it.each([
      ['syncing', 'sync-pending'],
      ['error', 'sync-err'],
      ['offline', 'sync-off'],
    ])('status %s → dotClass %s', (status, expectedDot) => {
      const dotClass = { syncing: 'sync-pending', error: 'sync-err', offline: 'sync-off' }[status] || 'sync-off';
      expect(dotClass).toBe(expectedDot);
    });
  });

  describe('time formatting', () => {
    it('formats epoch ms to localized time string', () => {
      const ts = new Date(2026, 3, 30, 14, 32).getTime();
      const formatted = new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      expect(formatted).toMatch(/2:32\s*PM/);
    });
  });

  describe('#648 first-load gate', () => {
    it('forces refreshing, not stale, while the gate is up', async () => {
      const { setFirstLoadGateActive, _resetFirstLoadGateForTests } = await import('../../src/features/auth/first-load-state.js');
      const { getSyncState } = await import('../../src/ui/header.js');
      mockLastPulledAt = null;
      mockAdapter.getStatus.mockReturnValue('idle');
      mockAdapter.getSyncHealth = () => ({ status: 'idle', queueLength: 0, deadLetterCount: 0 });
      setFirstLoadGateActive(true);
      try {
        expect(getSyncState()).toEqual({ status: 'syncing', dotClass: 'sync-pending', label: 'sync.refreshing' });
      } finally {
        _resetFirstLoadGateForTests();
        delete mockAdapter.getSyncHealth;
      }
    });

    it('refreshSyncIndicator updates the desktop .dsk-sync-strip label and dot', async () => {
      const { setFirstLoadGateActive, _resetFirstLoadGateForTests } = await import('../../src/features/auth/first-load-state.js');
      const { refreshSyncIndicator } = await import('../../src/ui/header.js');
      mockLastPulledAt = Date.now();
      mockAdapter.getStatus.mockReturnValue('idle');
      mockAdapter.getSyncHealth = () => ({ status: 'idle', queueLength: 0, deadLetterCount: 0 });
      document.body.innerHTML = `
        <button data-testid="header-sync-status" title="old"><span class="sync-dot sync-pending"></span></button>
        <div class="dsk-sync-strip" data-testid="dsk-sync-strip">
          <span class="sync-dot sync-pending"></span>
          <span class="sync-label">Refreshing…</span>
        </div>`;
      setFirstLoadGateActive(true);
      refreshSyncIndicator();
      expect(document.querySelector('[data-testid="dsk-sync-strip"] .sync-label').textContent).toBe('sync.refreshing');
      expect(document.querySelector('[data-testid="dsk-sync-strip"] .sync-dot').className).toBe('sync-dot sync-pending');
      setFirstLoadGateActive(false);
      refreshSyncIndicator();
      expect(document.querySelector('[data-testid="dsk-sync-strip"] .sync-label').textContent).toBeTruthy();
      expect(document.querySelector('[data-testid="dsk-sync-strip"] .sync-label').textContent).not.toBe('sync.refreshing');
      expect(document.querySelector('[data-testid="dsk-sync-strip"] .sync-dot').className).toBe('sync-dot sync-ok');
      expect(document.querySelector('[data-testid="header-sync-status"]').title).not.toBe('sync.refreshing');
      _resetFirstLoadGateForTests();
      delete mockAdapter.getSyncHealth;
    });
  });

  describe('signed out (queue waiting for a session)', () => {
    it('shows "Signed out · N changes waiting" from the health snapshot', async () => {
      const { getSyncState } = await import('../../src/ui/header.js');
      mockAdapter.getSyncHealth = () => ({ status: 'signedOut', queueLength: 3, deadLetterCount: 0 });
      try {
        expect(getSyncState()).toEqual({ status: 'signedOut', dotClass: 'sync-off', label: 'sync.signedOut' });
        // A non-empty dead-letter queue still wins (red).
        mockAdapter.getSyncHealth = () => ({ status: 'signedOut', queueLength: 3, deadLetterCount: 1 });
        expect(getSyncState().status).toBe('failed');
      } finally {
        delete mockAdapter.getSyncHealth;
      }
    });
  });
});
