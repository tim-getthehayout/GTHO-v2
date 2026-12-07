/**
 * @file #648 — a fetch error on the real CustomSync is counted as a pull
 * failure (CustomSync.pullAll returns [] unless options.strict is set).
 * Uses the #485 fake PostgREST server (srv.fail).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const srv = vi.hoisted(() => ({ tables: {}, ranges: [], fail: null, onPage: null, forever: false }));
vi.mock('../../src/data/supabase-client.js', () => {
  const builder = (table) => {
    const filters = [];
    let order = null;
    const b = {
      gt(col, value) { filters.push(row => row[col] > value); return b; },
      eq(col, value) { filters.push(row => row[col] === value); return b; },
      // 065 released: the transcript pull skips onboarding conversations (.is / .not).
      is(col, value) { filters.push(row => (value === null ? row[col] == null : row[col] === value)); return b; },
      not(col, op, value) { filters.push(row => (op === 'is' ? (value === null ? row[col] != null : row[col] !== value) : !String(value).slice(1, -1).split(',').includes(String(row[col])))); return b; },
      order(col, opts) { order = { col, opts }; return b; },
      async range(from, to) {
        srv.ranges.push({ table, from, to, order });
        const page = srv.ranges.filter(r => r.table === table).length;
        const result = srv.fail && srv.fail.table === table && srv.fail.page === page
          ? { data: null, error: { message: `page ${page} failed` } }
          : srv.forever
            ? { data: Array.from({ length: to - from + 1 }, (_, i) => ({ id: `f${from + i}` })), error: null }
            : { data: (srv.tables[table] || []).filter(row => filters.every(f => f(row))).sort((a, c) => (a.id < c.id ? -1 : a.id > c.id ? 1 : 0)).slice(from, to + 1).map(row => ({ ...row })), error: null };
        srv.onPage?.(table, page);
        return result;
      },
    };
    return b;
  };
  return { supabase: { from: table => ({ select: () => builder(table) }) } };
});

import { CustomSync } from '../../src/data/custom-sync.js';
import { pullAllRemote, getLastPulledAt, getPullProgress, invalidateRemotePulls } from '../../src/data/pull-remote.js';
import * as store from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import {
  startFirstLoadGate,
  disposeFirstLoadGate,
  isInitialPullComplete,
  isInitialPullStarted,
  _resetFirstLoadGateForTests,
} from '../../src/features/auth/first-load.js';


beforeEach(() => {
  srv.tables = {}; srv.ranges = []; srv.fail = null; srv.onPage = null; srv.forever = false;
  store._reset();
  localStorage.clear();
  invalidateRemotePulls();
  _resetFirstLoadGateForTests();
  disposeFirstLoadGate();
  setLocale('en', en);
  document.body.innerHTML = '<main id="main"></main>';
});

afterEach(() => {
  disposeFirstLoadGate();
  _resetFirstLoadGateForTests();
});

describe('#648 real CustomSync.pullAll strict errors', () => {
  it('pullAllRemote counts a srv.fail fetch as errors > 0 and does not stamp last-pulled during a first load', async () => {
    localStorage.setItem('gtho_initial_pull_started', '1');
    srv.fail = { table: 'animals', page: 1 };
    const adapter = new CustomSync();
    store.setSyncAdapter(adapter);
    const result = await pullAllRemote();
    expect(result.errors).toBeGreaterThan(0);
    expect(getLastPulledAt()).toBeNull();
    expect(isInitialPullComplete()).toBe(false);
  });

  it('the first-load gate stays on failed + Retry, and Retry after fixing the table completes', async () => {
    srv.fail = { table: 'animals', page: 1 };
    const adapter = new CustomSync();
    store.setSyncAdapter(adapter);
    const onComplete = vi.fn();
    startFirstLoadGate(document.getElementById('main'), adapter, { onComplete });
    // Allow the full released-table pull to finish.
    for (let i = 0; i < 200; i++) await Promise.resolve();
    // If the pull is still in flight (many tables), wait on a short poll via last result path:
    await vi.waitFor(() => {
      const err = document.querySelector('[data-testid="first-load-error"]');
      expect(err?.textContent).toBe("Couldn't download your farm data. Try again.");
      expect(document.querySelector('[data-testid="first-load-retry"]')?.style.display).not.toBe('none');
    }, { timeout: 5000 });

    expect(isInitialPullStarted()).toBe(true);
    expect(isInitialPullComplete()).toBe(false);
    expect(getLastPulledAt()).toBeNull();
    expect(onComplete).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="first-load-error"]').textContent)
      .toBe("Couldn't download your farm data. Try again.");

    srv.fail = null;
    srv.ranges = [];
    document.querySelector('[data-testid="first-load-retry"]').click();
    await vi.waitFor(() => {
      expect(onComplete).toHaveBeenCalledTimes(1);
    }, { timeout: 5000 });
    expect(isInitialPullComplete()).toBe(true);
    expect(getLastPulledAt()).toBeGreaterThan(0);
    expect(getPullProgress()?.done).toBe(getPullProgress()?.total);
  });
});
