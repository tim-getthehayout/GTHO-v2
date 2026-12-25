/** @file Shared sync-state icon, health snapshot, and scrubbed failed-write export. */

import { el } from './dom.js';
import { t } from '../i18n/i18n.js';
import { pullAllRemote, getLastPulledAt } from '../data/pull-remote.js';
import { getLocalTodayStr } from '../utils/date-utils.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STALE_THRESHOLD_MS = 15 * 60 * 1000;

/** Keys whose names must never leave the device in a failed-write export. */
const SECRET_KEY = /auth|token|cookie|header|jwt|secret|apikey|api_key|password/i;

/**
 * One distinct silhouette per state. Stroke uses currentColor so the CSS
 * state class supplies the color; the shape still differs when color is absent.
 * @type {Record<string, string>}
 */
export const SYNC_STATE_ICONS = {
  'sync-ok': 'M2.8 7.2 5.7 10.2 11.4 3.6',
  'sync-pending': 'M11 4.2A4.3 4.3 0 0 0 3.4 6.1L2.2 4.4M3.4 6.1 5.2 5.2M3 9.8A4.3 4.3 0 0 0 10.6 7.9L11.8 9.6M10.6 7.9 8.8 8.8',
  'sync-stale': 'M7 1.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM7 4v3.2l2.3 1.4',
  'sync-off': 'M7 1.7a5.3 5.3 0 1 0 0 10.6 5.3 5.3 0 0 0 0-10.6zM3.1 10.9 10.9 3.1',
  'sync-err': 'M7 1.3 12.8 12.4H1.2L7 1.3zM7 5.2v3.3M7 10.3h.01',
  'sync-failed': 'M4.1 1.4h5.8l2.7 2.7v5.8l-2.7 2.7H4.1L1.4 9.9V4.1L4.1 1.4zM4.8 4.8l4.4 4.4M9.2 4.8 4.8 9.2',
};

function knownDotClass(dotClass) {
  return Object.prototype.hasOwnProperty.call(SYNC_STATE_ICONS, dotClass) ? dotClass : 'sync-off';
}

function syncSvg(dotClass) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('viewBox', '0 0 14 14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', SYNC_STATE_ICONS[dotClass]);
  svg.appendChild(path);
  return svg;
}

/**
 * Wrapper span for a sync state. Keeps the historical `sync-dot` class so
 * existing selectors and tests still match, and adds a distinct inline SVG.
 * @param {string} dotClass
 * @returns {HTMLSpanElement}
 */
export function renderSyncIcon(dotClass) {
  const known = knownDotClass(dotClass);
  const span = el('span', {
    className: `sync-dot ${known}`,
    'data-sync-state': known,
  });
  span.appendChild(syncSvg(known));
  return span;
}

/**
 * Point an existing indicator at `dotClass`, creating the icon span if needed.
 * The span's class stays `sync-dot ${dotClass}`.
 * @param {HTMLElement} container - The control, or the `.sync-dot` itself.
 * @param {string} dotClass
 * @returns {HTMLElement|null}
 */
export function updateSyncIcon(container, dotClass) {
  if (!container) return null;
  const known = knownDotClass(dotClass);
  const dot = container.classList?.contains('sync-dot') ? container : container.querySelector('.sync-dot');
  if (!dot) {
    const created = renderSyncIcon(known);
    container.appendChild(created);
    return created;
  }
  dot.className = `sync-dot ${known}`;
  dot.setAttribute('data-sync-state', known);
  const svg = syncSvg(known);
  const existing = dot.querySelector('svg');
  if (existing) existing.replaceWith(svg);
  else dot.appendChild(svg);
  return dot;
}

/**
 * Combined push + dead-letter health. Prefers `getSyncHealth()` and falls
 * back to the momentary status flag when that read is missing or throws.
 * @param {{ getSyncHealth?: Function, getStatus?: Function }|null|undefined} adapter
 * @returns {{ status: string, queueLength: number, deadLetterCount: number }}
 */
export function getSyncHealthSafe(adapter) {
  try {
    if (adapter && typeof adapter.getSyncHealth === 'function') {
      const health = adapter.getSyncHealth();
      return {
        status: health?.status ?? 'offline',
        queueLength: health?.queueLength || 0,
        deadLetterCount: health?.deadLetterCount || 0,
      };
    }
    return {
      status: adapter ? adapter.getStatus() : 'offline',
      queueLength: 0,
      deadLetterCount: 0,
    };
  } catch {
    return { status: 'offline', queueLength: 0, deadLetterCount: 0 };
  }
}

/** Clock time for "Synced at 2:32 PM" and the header's last-refresh label. */
export function formatSyncClock(epochMs) {
  if (!epochMs) return '';
  return new Date(epochMs).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/**
 * Header and Settings share this mapping so a non-empty dead-letter queue
 * stays failed even when the momentary status flag says idle.
 * @param {{ status?: string, queueLength?: number, deadLetterCount?: number }} health
 * @param {{ lastPulledAt?: number|null, firstLoadActive?: boolean }} [opts]
 * @returns {{ status: string, dotClass: string, label: string }}
 */
export function presentSyncState(health, opts = {}) {
  const deadLetterCount = health?.deadLetterCount || 0;
  const queueLength = health?.queueLength || 0;
  const status = health?.status || 'offline';

  if (deadLetterCount > 0) {
    return {
      status: 'failed',
      dotClass: 'sync-failed',
      label: t('sync.failed', { count: deadLetterCount }),
    };
  }

  if (status === 'signedOut') {
    return {
      status: 'signedOut',
      dotClass: 'sync-off',
      label: t('sync.signedOut', { count: queueLength }),
    };
  }

  if (status !== 'idle') {
    const dotClass = { syncing: 'sync-pending', error: 'sync-err', offline: 'sync-off' }[status] || 'sync-off';
    const label = { syncing: 'Syncing...', error: 'Sync error', offline: 'Offline' }[status] || 'Offline';
    return { status, dotClass, label };
  }

  if (opts.firstLoadActive) {
    return { status: 'syncing', dotClass: 'sync-pending', label: t('sync.refreshing') };
  }

  const lastPulled = opts.lastPulledAt;
  const isStale = !lastPulled || (Date.now() - lastPulled > STALE_THRESHOLD_MS);
  if (isStale) {
    return { status: 'idle', dotClass: 'sync-stale', label: t('sync.stale') };
  }
  return {
    status: 'idle',
    dotClass: 'sync-ok',
    label: t('sync.lastRefreshAt', { time: formatSyncClock(lastPulled) }),
  };
}

/**
 * pullAllRemote() resolves without throwing when the device is offline, when
 * table pulls fail, or when a superseded pull is discarded. Those results are
 * not a successful refresh.
 * @param {{ offline?: boolean, discarded?: boolean, errors?: number|unknown[] }|null|undefined} result
 * @returns {boolean}
 */
function pullDidNotSucceed(result) {
  if (!result || typeof result !== 'object') return true;
  if (result.offline || result.discarded) return true;
  const errors = result.errors;
  if (Array.isArray(errors)) return errors.length > 0;
  return Number(errors) > 0;
}

/**
 * Retry dead letters (when any), flush, then pull. Otherwise pull only.
 * `onStatus` receives the progress line, then the outcome line.
 * @param {{ retryDeadLetters?: Function, flush?: Function, getSyncHealth?: Function, getStatus?: Function }|null} adapter
 * @param {{ onStatus?: (message: string) => void }} [hooks]
 */
export async function runSyncRecovery(adapter, hooks = {}) {
  const before = getSyncHealthSafe(adapter);
  const hasDead = before.deadLetterCount > 0;
  hooks.onStatus?.(hasDead ? t('sync.retryingFailed') : t('sync.refreshing'));
  try {
    if (hasDead && adapter) {
      if (typeof adapter.retryDeadLetters === 'function') adapter.retryDeadLetters();
      if (typeof adapter.flush === 'function') await adapter.flush();
    }
    const pullResult = await pullAllRemote();
    const after = getSyncHealthSafe(adapter);
    let outcome;
    let ok = true;
    if (after.deadLetterCount > 0) {
      outcome = t('sync.writesStillFailed', { count: after.deadLetterCount });
    } else if (pullDidNotSucceed(pullResult)) {
      outcome = t('sync.refreshFailed');
      ok = false;
    } else {
      const lastPulled = getLastPulledAt();
      const time = formatSyncClock(lastPulled);
      outcome = time ? t('sync.syncedAt', { time }) : t('sync.synced');
    }
    hooks.onStatus?.(outcome);
    return { ok, outcome, health: after };
  } catch {
    const outcome = t('sync.refreshFailed');
    hooks.onStatus?.(outcome);
    return { ok: false, outcome, health: getSyncHealthSafe(adapter) };
  }
}

function isSecretKey(key) {
  return SECRET_KEY.test(String(key));
}

function scrubValue(value, seen) {
  if (Array.isArray(value)) return value.map(item => scrubValue(item, seen));
  if (value && typeof value === 'object') {
    if (seen.has(value)) return null;
    seen.add(value);
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (isSecretKey(key)) continue;
      out[key] = scrubValue(child, seen);
    }
    return out;
  }
  return value;
}

function copyPlain(value) {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return undefined;
}

/**
 * Failed-write export body. Only safe fields are copied. Anything whose key
 * matches auth, token, cookie, header, jwt, secret, api key, or password is
 * dropped, including nested keys inside `record`.
 * @param {Array<object>|null|undefined} entries
 * @param {string|null|undefined} buildStamp
 * @returns {{ exportedAt: string, buildStamp: string|null, count: number, entries: object[] }}
 */
export function buildScrubbedFailedWritesPayload(entries, buildStamp) {
  const list = Array.isArray(entries) ? entries : [];
  const scrubbed = list.map(entry => {
    const src = entry && typeof entry === 'object' ? entry : {};
    const out = {};
    const table = copyPlain(src.table);
    const operation = copyPlain(src.operation);
    const reason = copyPlain(src.reason);
    const origin = copyPlain(src.origin_at);
    const deadAt = copyPlain(src.dead_lettered_at);
    if (table !== undefined) out.table = table;
    if (operation !== undefined) out.operation = operation;
    if (src.record && typeof src.record === 'object') out.record = scrubValue(src.record, new WeakSet());
    if (reason !== undefined) out.reason = reason;
    if (typeof src.error === 'string') out.error = src.error;
    const attempts = src.attempts != null ? src.attempts : src.retry_count;
    const attemptsPlain = copyPlain(attempts);
    if (attemptsPlain !== undefined) out.attempts = attemptsPlain;
    if (origin !== undefined) out.origin_at = origin;
    if (deadAt !== undefined) out.dead_lettered_at = deadAt;
    return out;
  });
  return {
    exportedAt: new Date().toISOString(),
    buildStamp: buildStamp ?? null,
    count: scrubbed.length,
    entries: scrubbed,
  };
}

function triggerJsonDownload(filename, json) {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    try { URL.revokeObjectURL(url); } catch { /* the blob URL may already be gone */ }
  }, 1000);
}

/**
 * Download `gtho-failed-writes-YYYY-MM-DD.json` (local date) for the adapter's
 * dead letters. Returns the scrubbed payload so the UI can confirm the count.
 * @param {{ getDeadLetters?: Function }|null|undefined} adapter
 * @param {{ buildStamp?: string|null }} [options]
 */
export function downloadFailedWrites(adapter, options = {}) {
  let entries = [];
  try {
    if (adapter && typeof adapter.getDeadLetters === 'function') {
      const read = adapter.getDeadLetters();
      if (Array.isArray(read)) entries = read;
    }
  } catch { entries = []; }
  const payload = buildScrubbedFailedWritesPayload(entries, options.buildStamp);
  triggerJsonDownload(`gtho-failed-writes-${getLocalTodayStr()}.json`, JSON.stringify(payload, null, 2));
  return payload;
}
