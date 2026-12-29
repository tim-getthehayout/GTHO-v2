/**
 * @file First-load panel and gate runner (#648).
 * Renders an app-level status in <main> while the first full pull runs.
 */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getSyncAdapter } from '../../data/store.js';
import { getLastPulledAt, pullAllRemote, subscribePullProgress, resetPullProgress } from '../../data/pull-remote.js';
import {
  FIRST_LOAD_SLOW_MS,
  readFirstLoadInput,
  setInitialPullStarted,
  setInitialPullComplete,
  setFirstLoadGateActive,
} from './first-load-state.js';

export {
  INITIAL_PULL_STARTED_KEY,
  INITIAL_PULL_COMPLETE_KEY,
  FIRST_LOAD_SLOW_MS,
  FIRST_LOAD_DOMAIN_TYPES,
  decideFirstLoad,
  readFirstLoadInput,
  hasDomainCache,
  isInitialPullStarted,
  isInitialPullComplete,
  setInitialPullStarted,
  setInitialPullComplete,
  isInitialPullIncomplete,
  isFirstLoadGateActive,
  setFirstLoadGateActive,
  _resetFirstLoadGateForTests,
} from './first-load-state.js';

/**
 * @returns {{ lastPulledAt: number | null, pullStarted: boolean, pullComplete: boolean, hasDomainCache: boolean }}
 */
export function currentFirstLoadInput() {
  return readFirstLoadInput({ getLastPulledAt, getAll });
}

/**
 * @param {import('../../data/custom-sync.js').CustomSync | { isOnline?: Function } | null} adapter
 * @returns {Promise<boolean>}
 */
export async function isFirstLoadOffline(adapter) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!adapter || typeof adapter.isOnline !== 'function') return false;
  try {
    return !(await adapter.isOnline());
  } catch {
    return true;
  }
}

/**
 * Mount the first-load panel into `container` and return a controller.
 * @param {HTMLElement} container
 * @param {{ onRetry?: () => void }} [options]
 */
export function renderFirstLoadPanel(container, options = {}) {
  clear(container);

  const progressEl = el('p', {
    'data-testid': 'first-load-progress',
    style: { color: 'var(--text2)', display: 'none' },
  });
  const slowEl = el('p', {
    'data-testid': 'first-load-slow',
    style: { color: 'var(--text2)', display: 'none' },
  }, [t('firstLoad.slow')]);
  const errorEl = el('p', {
    'data-testid': 'first-load-error',
    style: { display: 'none', marginTop: 'var(--space-4)' },
  });
  const retryBtn = el('button', {
    className: 'btn btn-green',
    type: 'button',
    'data-testid': 'first-load-retry',
    style: { display: 'none', marginTop: 'var(--space-4)' },
    onClick: () => { options.onRetry?.(); },
  }, [t('firstLoad.retry')]);

  const root = el('div', {
    className: 'first-load-status',
    'data-testid': 'first-load-status',
    style: { padding: 'var(--space-6)', textAlign: 'center', maxWidth: '32rem', margin: '0 auto' },
  }, [
    el('p', {}, [t('firstLoad.title')]),
    el('p', { style: { color: 'var(--text2)' } }, [t('firstLoad.subline')]),
    progressEl,
    slowEl,
    errorEl,
    retryBtn,
  ]);
  container.appendChild(root);

  let slowTimer = null;

  function clearSlowTimer() {
    if (slowTimer != null) {
      clearTimeout(slowTimer);
      slowTimer = null;
    }
  }

  function startSlowTimer() {
    clearSlowTimer();
    slowEl.style.display = 'none';
    slowTimer = setTimeout(() => {
      slowEl.style.display = '';
    }, FIRST_LOAD_SLOW_MS);
  }

  function hideError() {
    errorEl.style.display = 'none';
    errorEl.textContent = '';
    retryBtn.style.display = 'none';
    retryBtn.disabled = false;
  }

  return {
    root,
    setProgress(done, total) {
      if (total == null || total < 0) {
        progressEl.style.display = 'none';
        return;
      }
      progressEl.textContent = t('firstLoad.progress', { done, total });
      progressEl.style.display = '';
    },
    showLoading() {
      hideError();
      progressEl.style.display = 'none';
      startSlowTimer();
    },
    showError(kind) {
      clearSlowTimer();
      slowEl.style.display = 'none';
      errorEl.textContent = kind === 'offline' ? t('firstLoad.offline') : t('firstLoad.failed');
      errorEl.style.display = '';
      retryBtn.style.display = '';
      retryBtn.disabled = false;
    },
    setRetryDisabled(disabled) {
      retryBtn.disabled = !!disabled;
    },
    dispose() {
      clearSlowTimer();
    },
  };
}

/**
 * Run the first-load gate: show the panel, pull, then complete or stay on error + Retry.
 * @param {HTMLElement} container
 * @param {{ flush?: Function, isOnline?: Function } | null} syncAdapter
 * @param {{
 *   isCurrent?: () => boolean,
 *   onComplete?: () => void,
 *   onSyncChange?: () => void,
 * }} [hooks]
 */
let activeFirstLoadGate = null;

/** Clear the active first-load gate (10 s timer and progress subscription) so it cannot fire on a detached node. */
export function disposeFirstLoadGate() {
  if (!activeFirstLoadGate) return;
  const gate = activeFirstLoadGate;
  activeFirstLoadGate = null;
  gate.dispose();
}

export function startFirstLoadGate(container, syncAdapter, hooks = {}) {
  disposeFirstLoadGate();
  const isCurrent = hooks.isCurrent || (() => true);

  setInitialPullStarted();
  setFirstLoadGateActive(true);
  hooks.onSyncChange?.();

  const panel = renderFirstLoadPanel(container, {
    onRetry: () => { runPull(); },
  });

  let unsubProgress = null;
  let running = false;

  function stopProgress() {
    if (unsubProgress) {
      unsubProgress();
      unsubProgress = null;
    }
  }

  async function finishSuccess() {
    if (!isCurrent()) return;
    setInitialPullComplete();
    setFirstLoadGateActive(false);
    hooks.onSyncChange?.();
    stopProgress();
    panel.dispose();
    activeFirstLoadGate = null;
    hooks.onComplete?.();
  }

  async function runPull() {
    if (running) return;
    if (!isCurrent()) return;
    running = true;
    panel.setRetryDisabled(true);
    panel.showLoading();

    try {
      const adapter = syncAdapter || getSyncAdapter();
      if (!adapter) {
        panel.showError('failed');
        return;
      }
      if (await isFirstLoadOffline(adapter)) {
        if (!isCurrent()) return;
        panel.showError('offline');
        return;
      }
      if (!isCurrent()) return;

      stopProgress();
      resetPullProgress();
      unsubProgress = subscribePullProgress(({ done, total }) => {
        panel.setProgress(done, total);
      });

      if (typeof adapter.flush === 'function') await adapter.flush();
      if (!isCurrent()) return;

      const result = await pullAllRemote();
      if (!isCurrent()) return;
      // Redraw after the pull settles, including a failed, offline, or discarded pull.
      hooks.onSyncChange?.();

      if (result?.discarded) {
        panel.showError('failed');
        return;
      }
      if (result?.offline) {
        panel.showError('offline');
        return;
      }
      if ((result?.errors ?? 0) > 0) {
        const nowOffline = await isFirstLoadOffline(adapter);
        if (!isCurrent()) return;
        panel.showError(nowOffline ? 'offline' : 'failed');
        return;
      }

      await finishSuccess();
    } catch {
      if (isCurrent()) {
        panel.showError('failed');
        hooks.onSyncChange?.();
      }
    } finally {
      running = false;
      panel.setRetryDisabled(false);
    }
  }

  const gate = {
    retry: runPull,
    dispose() {
      stopProgress();
      panel.dispose();
      if (activeFirstLoadGate === gate) activeFirstLoadGate = null;
    },
  };
  activeFirstLoadGate = gate;
  runPull();
  return gate;
}
