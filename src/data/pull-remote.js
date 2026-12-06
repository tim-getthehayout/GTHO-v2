/** @file Pull remote data from Supabase and merge into the store.
 *  Called on boot (after store init) and on reconnect (after queue flush).
 */

import { getSyncAdapter, mergeRemote, beginBatch, endBatch, clearEntities } from './store.js';
import { SYNC_REGISTRY } from './sync-registry.js';
import { isTableReleased, RELEASED_SCHEMA_VERSION } from './schema-release.js';
import { logger } from '../utils/logger.js';
import { flushLoggerBuffer } from './log-flush.js';
import { supabase } from './supabase-client.js';
import { fetchAllPages } from './supabase-pagination.js';
import { isInitialPullIncomplete } from '../features/auth/first-load-state.js';

const LAST_PULLED_KEY = 'gtho_last_pulled_at';

/**
 * @returns {number | null} Epoch ms of the last successful pull, or null.
 */
export function getLastPulledAt() {
  try {
    const val = localStorage.getItem(LAST_PULLED_KEY);
    return val ? Number(val) || null : null;
  } catch { return null; }
}

// OI-0149: re-entry guard. A second caller while a pull is in flight (cold
// boot still draining + visibilitychange firing on tab foreground, two quick
// alt-tabs, online + visibilitychange firing back-to-back, etc.) shares the
// same in-flight promise instead of starting a parallel full-table pull.
// Mirrors the `_flushing` guard in CustomSync.flush() (custom-sync.js:259).
let inFlight = null;
// #478: bumped on sign-out / account or operation switch. A pull started under
// an older generation drops its results instead of merging them.
let pullGeneration = 0;

/** @type {{ done: number, total: number } | null} */
let pullProgress = null;
const progressListeners = new Set();

function releasedRegistryEntries() {
  return Object.entries(SYNC_REGISTRY).filter(([, reg]) => isTableReleased(reg.table, RELEASED_SCHEMA_VERSION));
}

function emitPullProgress(done, total) {
  pullProgress = { done, total };
  for (const cb of progressListeners) {
    try { cb(pullProgress); } catch { /* a listener must not break the pull */ }
  }
}

/** @returns {{ done: number, total: number } | null} */
export function getPullProgress() {
  return pullProgress;
}

/** Drop the last run's counts so a Retry / new pull does not flash "N of N tables". */
export function resetPullProgress() {
  pullProgress = null;
}

/**
 * Subscribe to per-table progress of the current (or next) full pull.
 * @param {(progress: { done: number, total: number }) => void} cb
 * @returns {() => void} unsubscribe
 */
export function subscribePullProgress(cb) {
  progressListeners.add(cb);
  if (pullProgress) {
    try { cb(pullProgress); } catch { /* ignore */ }
  }
  return () => { progressListeners.delete(cb); };
}

/** #478: discard every pull already in flight (their rows are never merged). */
export function invalidateRemotePulls() {
  pullGeneration++;
  inFlight = null;
}

/**
 * Pull all tables from Supabase and merge into the local store.
 * Skips tables where the pull fails (logs error, continues).
 * Concurrent callers share a single in-flight pull (OI-0149).
 * @returns {Promise<{ pulled: number, errors: number }>}
 */
export function pullAllRemote() {
  if (inFlight) return inFlight;
  resetPullProgress();
  const pull = _doPullAllRemote().finally(() => { if (inFlight === pull) inFlight = null; });
  inFlight = pull;
  return pull;
}

/**
 * #476: after a wholesale restore, clear the local copy of the given entity
 * types (memory + persisted keys) and re-hydrate them from Supabase. Waits for
 * any pull already in flight so it cannot merge stale rows back afterwards.
 * mergeRemote() never deletes and empty remote tables are skipped, so without
 * the clear, removed rows would survive as ghosts.
 * @param {string[]} entityTypes
 * @returns {Promise<{ pulled: number, errors: number }>}
 */
export async function pullAllRemoteReplacing(entityTypes) {
  if (inFlight) { try { await inFlight; } catch { /* the replacing pull below is authoritative */ } }
  beginBatch();
  try { clearEntities(entityTypes); } finally { endBatch(); }
  return pullAllRemote();
}

/**
 * Pull a few tables and surface errors. Used by the boot gate so an existing
 * operation can hydrate before the new-operation wizard is considered.
 * Unlike pullAll(), a Supabase error is not reported as an empty table.
 * Does not take the full-pull inFlight lock — the later fire-and-forget
 * pullAllRemote() still owns that.
 * #485: each table is read in ordered 1,000-row pages (past the PostgREST cap),
 * checking the #478 pull generation between pages. Every table is fetched
 * first and merged only when all succeeded: an error on any page, a superseded
 * session or the page cap merges nothing (no partial table, no partial set).
 * @param {string[]} entityTypes
 * @returns {Promise<{ ok: boolean, error: string|null, byType: Record<string, { pulled: number, error: string|null }> }>}
 */
export async function pullEntitiesStrict(entityTypes) {
  const byType = {};
  if (!supabase) return { ok: false, error: 'Supabase not configured', byType };
  const gen = pullGeneration;

  const adapter = getSyncAdapter();
  if (adapter) {
    const online = await adapter.isOnline();
    if (!online) return { ok: false, error: 'offline', byType };
  }

  const fetched = [];
  try {
    for (const entityType of entityTypes) {
      const reg = SYNC_REGISTRY[entityType];
      if (!reg) {
        byType[entityType] = { pulled: 0, error: 'unknown entity' };
        return { ok: false, error: `unknown entity ${entityType}`, byType };
      }
      const { data, error, offset, superseded } = await fetchAllPages(
        () => supabase.from(reg.table).select('*'),
        { isCurrent: () => gen === pullGeneration },
      );
      if (superseded || gen !== pullGeneration) return { ok: false, error: 'superseded', byType };
      if (error) {
        logger.error('sync', `strict pull failed for ${reg.table}`, { error: error.message, offset });
        byType[entityType] = { pulled: 0, error: error.message };
        return { ok: false, error: error.message, byType };
      }
      fetched.push({ entityType, records: data.map(row => reg.from(row)) });
      byType[entityType] = { pulled: 0, error: null };
    }
  } catch (err) {
    logger.error('sync', 'strict pull exception', { error: err.message });
    return { ok: false, error: err.message, byType };
  }

  beginBatch();
  try {
    for (const { entityType, records } of fetched) {
      if (records.length > 0) mergeRemote(entityType, records);
      byType[entityType] = { pulled: records.length, error: null };
    }
  } catch (err) {
    logger.error('sync', 'strict pull exception', { error: err.message });
    return { ok: false, error: err.message, byType };
  } finally {
    endBatch();
  }

  return { ok: true, error: null, byType };
}

async function _doPullAllRemote() {
  const gen = pullGeneration;
  const adapter = getSyncAdapter();
  if (!adapter) return { pulled: 0, errors: 0 };

  const online = await adapter.isOnline();
  if (!online) return { pulled: 0, errors: 0, offline: true };
  if (gen !== pullGeneration) return { pulled: 0, errors: 0, discarded: true };

  let pulled = 0;
  let errors = 0;
  const entries = releasedRegistryEntries();
  emitPullProgress(0, entries.length);

  // OI-0151: wrap the merge loop in a batch so per-table notify() calls
  // accumulate into one drain at endBatch() rather than firing N
  // notifications during the pull. Without this, a populated cold-load
  // pull triggers ~6 dashboard rerenders × 5 sections each on the
  // foreground thread between network awaits and saturates Chrome until
  // the tab is killed. The dirty-set + identity-dedupe drain runs exactly
  // once after the entire pull resolves.
  beginBatch();
  try {
    let done = 0;
    for (const [entityType, reg] of entries) {
      try {
        // #485: the adapter pages past the 1,000-row cap and stops between pages once superseded.
        const rows = await adapter.pullAll(reg.table, { isCurrent: () => gen === pullGeneration, strict: true });
        if (gen !== pullGeneration) return { pulled, errors, discarded: true };
        if (rows.length > 0) {
          const records = rows.map(row => reg.from(row));
          mergeRemote(entityType, records);
          pulled += rows.length;
        }
      } catch (err) {
        logger.error('sync', `pullAll failed for ${reg.table}`, { error: err.message });
        errors++;
      }
      done++;
      emitPullProgress(done, entries.length);
    }
  } finally {
    endBatch();
  }

  // #648: a partial first pull must not stamp last-pulled, or the next open
  // would skip the gate and paint an incomplete farm. Background refresh
  // after a completed first pull keeps the existing stamp rule.
  const mayStamp = isInitialPullIncomplete()
    ? errors === 0
    : (pulled > 0 || errors === 0);
  if (mayStamp) {
    try { localStorage.setItem(LAST_PULLED_KEY, String(Date.now())); } catch { /* quota */ }
    // OI-0150-C: opportunistic logger-buffer flush after every successful
    // pull. Piggybacks on the sync-event path so we don't need a separate
    // flush timer; if the buffer is empty this is a no-op. Failures here
    // never throw — the flush logs internally and leaves the buffer intact.
    try { await flushLoggerBuffer(); } catch { /* log flush is best-effort; the buffer is kept for the next flush */ }
  }

  return { pulled, errors };
}
