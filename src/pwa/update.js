/* global __BUILD_STAMP__, MessageChannel */
/** @file PWA registration and the update decision. OI-0192. */

import { logger } from '../utils/logger.js';
import { hideUpdateBanner, isUpdateBannerShowing, showUpdateBanner } from './banner.js';

const ACCEPT_KEY = 'gtho_pwa_update_accepted';
/** U1: reload anyway when the new worker has not taken control by then. */
export const UPDATE_FALLBACK_MS = 3000;
/** How long the page waits for a waiting worker to answer GET_STAMP. */
export const WAITING_STAMP_TIMEOUT_MS = 500;
/** A visible page asks for an update this often. A hidden tick does not. */
export const UPDATE_CHECK_INTERVAL_MS = 300000;
/** Focus asks again only when the last check started at least this long ago. */
export const FOCUS_CHECK_GAP_MS = 60000;

/**
 * Decide whether to show the update bar, and which apply path it uses.
 * An equal non-empty remote stamp means the page already runs the newest
 * deploy, so a waiting worker for that same version is not an update.
 * @param {{ localStamp: string, remoteStamp: string|null, hasWaitingWorker: boolean, waitingStamp?: string|null, updateDismissed: boolean, isDev: boolean }} input
 * @returns {'none'|'apply-worker'|'reload-document'}
 */
export function decideUpdateAction({
  localStamp,
  remoteStamp,
  hasWaitingWorker,
  waitingStamp = null,
  updateDismissed,
  isDev,
}) {
  if (isDev) return 'none';
  if (updateDismissed) return 'none';
  if (typeof remoteStamp === 'string' && remoteStamp.length > 0 && remoteStamp === localStamp) {
    return 'none';
  }
  if (hasWaitingWorker) {
    if (typeof waitingStamp === 'string' && waitingStamp.length > 0 && waitingStamp === localStamp) {
      if (typeof remoteStamp === 'string' && remoteStamp.length > 0 && remoteStamp !== localStamp) {
        return 'reload-document';
      }
      return 'none';
    }
    return 'apply-worker';
  }
  if (typeof remoteStamp === 'string' && remoteStamp.length > 0 && remoteStamp !== localStamp) {
    return 'reload-document';
  }
  return 'none';
}

/**
 * Ask the waiting worker for its stamp only when that answer can change the
 * decision. An equal remote stamp already settles the bug case.
 * @param {{ isDev: boolean, updateDismissed: boolean, localStamp: string, remoteStamp: string|null, hasWaitingWorker: boolean }} input
 * @returns {boolean}
 */
export function needsWaitingStamp({
  isDev,
  updateDismissed,
  localStamp,
  remoteStamp,
  hasWaitingWorker,
}) {
  if (isDev || updateDismissed || !hasWaitingWorker) return false;
  if (typeof remoteStamp === 'string' && remoteStamp.length > 0 && remoteStamp === localStamp) return false;
  return true;
}

function readLocalStamp() {
  return typeof __BUILD_STAMP__ === 'undefined' ? 'dev' : __BUILD_STAMP__;
}

/**
 * U1 fallback. After Update now posts SKIP_WAITING, reload once if
 * controllerchange has not reloaded within `delayMs`. Clears the session flag
 * first, so a controllerchange on the reloaded page cannot reload it again.
 * @param {{ setTimer?: Function, delayMs?: number, hasReloaded: () => boolean, markReloaded: () => void, clearAccepted: () => void, reload: () => void }} deps
 * @returns {*} the timer handle
 */
export function scheduleUpdateFallback({
  setTimer = (fn, ms) => setTimeout(fn, ms),
  delayMs = UPDATE_FALLBACK_MS,
  hasReloaded,
  markReloaded,
  clearAccepted,
  reload,
}) {
  return setTimer(() => {
    if (hasReloaded()) return;
    markReloaded();
    clearAccepted();
    reload();
  }, delayMs);
}

function clearAcceptedFlag() {
  try {
    sessionStorage.removeItem(ACCEPT_KEY);
  } catch {
    // Clearing the flag is what stops the next page from reloading again.
  }
}

let started = false;
let updateDismissed = false;
let reloadedForUpdate = false;
let registration = null;
let remoteStamp = null;
let remoteStampKnown = false;
let updateChecksInFlight = 0;
let checkQueued = false;
let lastCheckStartedAt = null;
let updateCheckTimer = null;
/** Bumped on test reset so a check still running cannot finish into a later session. */
let checkEpoch = 0;
const detachUpdateListeners = [];
const updateEvalWaiters = [];
const waitingStampCache = new WeakMap();

/** Controlling worker at page start, captured once before any registration. */
let pageStartCaptured = false;
let controlledAtPageStart = false;

/**
 * Record whether this page load started with a controlling service worker.
 * The first call wins for the page session. A throw counts as brand-new.
 * @returns {boolean} true when the device is returning
 */
export function capturePageStartControl() {
  if (pageStartCaptured) return controlledAtPageStart;
  pageStartCaptured = true;
  try {
    controlledAtPageStart = !!(typeof navigator !== 'undefined'
      && navigator.serviceWorker
      && navigator.serviceWorker.controller);
  } catch {
    controlledAtPageStart = false;
  }
  return controlledAtPageStart;
}

/** @returns {boolean} */
export function wasControlledAtPageStart() {
  return controlledAtPageStart;
}

/** Test hook. Production never calls this. */
export function resetPageStartCaptureForTests() {
  pageStartCaptured = false;
  controlledAtPageStart = false;
}

function bindUpdateListener(target, type, handler) {
  target.addEventListener(type, handler);
  detachUpdateListeners.push(() => target.removeEventListener(type, handler));
}

/** Test hook. Production never calls this. */
export function resetPwaForTests() {
  checkEpoch += 1;
  if (updateCheckTimer != null) {
    clearInterval(updateCheckTimer);
    updateCheckTimer = null;
  }
  const detach = detachUpdateListeners.splice(0);
  detach.forEach((fn) => fn());
  started = false;
  updateDismissed = false;
  reloadedForUpdate = false;
  registration = null;
  remoteStamp = null;
  remoteStampKnown = false;
  updateChecksInFlight = 0;
  checkQueued = false;
  lastCheckStartedAt = null;
  updateEvalWaiters.splice(0);
  resetPageStartCaptureForTests();
  hideUpdateBanner();
}

function waitingWorkerReady() {
  return !!(registration && registration.waiting && navigator.serviceWorker.controller);
}

/**
 * Ask one waiting worker for the stamp baked into it. Timeout, throw, or a
 * missing port resolves to null. The answer is cached for that worker object.
 * @param {ServiceWorker|null|undefined} worker
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<string|null>}
 */
export function readWaitingWorkerStamp(worker, { timeoutMs = WAITING_STAMP_TIMEOUT_MS } = {}) {
  if (!worker) return Promise.resolve(null);
  if (waitingStampCache.has(worker)) return Promise.resolve(waitingStampCache.get(worker));
  return queryWorkerStamp(worker, timeoutMs).then((stamp) => {
    waitingStampCache.set(worker, stamp);
    return stamp;
  });
}

function queryWorkerStamp(worker, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer != null) clearTimeout(timer);
      resolve(typeof value === 'string' && value.length > 0 ? value : null);
    };
    let channel;
    try {
      if (typeof MessageChannel !== 'function') {
        finish(null);
        return;
      }
      channel = new MessageChannel();
    } catch {
      finish(null);
      return;
    }
    timer = setTimeout(() => finish(null), timeoutMs);
    try {
      channel.port1.onmessage = (event) => {
        finish(event && typeof event.data === 'string' ? event.data : null);
      };
      worker.postMessage('GET_STAMP', [channel.port2]);
    } catch {
      finish(null);
    }
  });
}

function flushUpdateEvalWaiters() {
  const showing = isUpdateBannerShowing();
  const waiters = updateEvalWaiters.splice(0);
  waiters.forEach((resolve) => {
    try { resolve(showing); } catch { /* a waiter must not break the next one */ }
  });
}

/**
 * Resolves once the first stamp-aware update check has finished, with whether
 * the Update now banner is showing. Resolves false immediately when there is
 * nothing to wait for (dev stamp, no service worker, registration not started).
 * @returns {Promise<boolean>}
 */
export function whenUpdateBannerSettled() {
  if (readLocalStamp() === 'dev') return Promise.resolve(false);
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return Promise.resolve(false);
  if (!started) return Promise.resolve(false);
  if (remoteStampKnown && updateChecksInFlight === 0) return Promise.resolve(isUpdateBannerShowing());
  return new Promise((resolve) => { updateEvalWaiters.push(resolve); });
}

async function pollRemoteStamp(base) {
  try {
    const res = await fetch(base + 'version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return null;
    const body = await res.json();
    if (!body || typeof body.stamp !== 'string' || body.stamp.length === 0) return null;
    return body.stamp;
  } catch {
    // A failed poll is not a banner. The waiting worker is the other signal.
    return null;
  }
}

async function evaluate() {
  const localStamp = readLocalStamp();
  const isDev = localStamp === 'dev';
  const hasWaitingWorker = waitingWorkerReady();
  let waitingStamp = null;
  if (needsWaitingStamp({
    isDev,
    updateDismissed,
    localStamp,
    remoteStamp,
    hasWaitingWorker,
  })) {
    waitingStamp = await readWaitingWorkerStamp(registration.waiting);
  }
  const action = decideUpdateAction({
    localStamp,
    remoteStamp,
    hasWaitingWorker,
    waitingStamp,
    updateDismissed,
    isDev,
  });
  if (action === 'none') {
    hideUpdateBanner();
    return;
  }
  const stampForReload = remoteStamp;
  showUpdateBanner({
    onNow: () => applyUpdate(action, stampForReload),
    onLater: () => {
      updateDismissed = true;
      hideUpdateBanner();
    },
  });
}

/**
 * Startup, worker install, visibility, and pageshow queue one follow-up when
 * a check is already running. Timer, focus, and online do not: a busy check
 * makes those triggers do nothing extra.
 * @param {boolean} queueIfBusy
 */
function beginUpdateCheck(queueIfBusy) {
  if (!registration) return;
  if (updateChecksInFlight > 0) {
    if (queueIfBusy) checkQueued = true;
    return;
  }
  void runUpdateCheck();
}

function checkForUpdate() {
  beginUpdateCheck(true);
}

function onVisibleInterval() {
  if (document.visibilityState !== 'visible') return;
  beginUpdateCheck(false);
}

function onFocusUpdateCheck() {
  if (document.visibilityState !== 'visible') return;
  if (lastCheckStartedAt != null && Date.now() - lastCheckStartedAt < FOCUS_CHECK_GAP_MS) return;
  beginUpdateCheck(false);
}

function onOnlineUpdateCheck() {
  if (document.visibilityState !== 'visible') return;
  beginUpdateCheck(false);
}

async function runUpdateCheck() {
  const epoch = checkEpoch;
  updateChecksInFlight += 1;
  lastCheckStartedAt = Date.now();
  let queued = false;
  try {
    try {
      await registration.update();
    } catch {
      // Offline or a failed update check. The poll below still runs.
    }
    if (epoch === checkEpoch) {
      remoteStamp = await pollRemoteStamp(import.meta.env.BASE_URL);
      remoteStampKnown = true;
      await evaluate();
    }
  } catch {
    // A thrown check must still release the notice wait. The poll itself already returns null.
    if (epoch === checkEpoch) remoteStampKnown = true;
  } finally {
    if (epoch === checkEpoch) {
      updateChecksInFlight -= 1;
      queued = checkQueued;
      if (queued) checkQueued = false;
    }
  }
  if (epoch !== checkEpoch) return;
  // The follow-up poll flushes waiters. Flushing here would settle on a stale stamp.
  if (queued) {
    checkForUpdate();
    return;
  }
  if (remoteStampKnown && updateChecksInFlight === 0) flushUpdateEvalWaiters();
}

function applyUpdate(action, stampForReload) {
  try {
    sessionStorage.setItem(ACCEPT_KEY, '1');
  } catch {
    // sessionStorage can throw in private mode. The replace path still runs.
  }
  if (action === 'apply-worker') {
    const worker = registration && registration.waiting;
    if (worker) worker.postMessage('SKIP_WAITING');
    scheduleUpdateFallback({
      hasReloaded: () => reloadedForUpdate,
      markReloaded: () => { reloadedForUpdate = true; },
      clearAccepted: clearAcceptedFlag,
      reload: () => window.location.reload(),
    });
    return;
  }
  if (action === 'reload-document' && stampForReload) {
    const url = new URL(window.location.href);
    url.searchParams.delete('update');
    url.searchParams.set('update', stampForReload);
    window.location.replace(url.pathname + url.search + url.hash);
  }
}

/**
 * Register the worker and start update checks. Not awaited by boot.
 * No-op when the baked stamp is `dev`, or when the page has no service worker.
 */
export function initPwa() {
  capturePageStartControl();
  if (started) return;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (readLocalStamp() === 'dev') return;
  if (!('serviceWorker' in navigator)) return;
  started = true;

  // clients.claim() on the first activate also fires controllerchange.
  // Reload only after Update now set the session flag, and only once.
  bindUpdateListener(navigator.serviceWorker, 'controllerchange', () => {
    if (reloadedForUpdate) return;
    let accepted = false;
    try {
      accepted = sessionStorage.getItem(ACCEPT_KEY) === '1';
    } catch {
      // sessionStorage unavailable: leave accepted false so claim() cannot reload.
    }
    if (!accepted) return;
    reloadedForUpdate = true;
    clearAcceptedFlag();
    window.location.reload();
  });

  const base = import.meta.env.BASE_URL;
  navigator.serviceWorker.register(base + 'sw.js', { scope: base, updateViaCache: 'none' })
    .then((reg) => {
      registration = reg;
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            void checkForUpdate();
          }
        });
      });
      bindUpdateListener(document, 'visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        updateDismissed = false;
        checkForUpdate();
      });
      bindUpdateListener(window, 'pageshow', () => {
        updateDismissed = false;
        checkForUpdate();
      });
      // Later stays dismissed for these. visibilitychange and pageshow still clear it.
      bindUpdateListener(window, 'focus', onFocusUpdateCheck);
      bindUpdateListener(window, 'online', onOnlineUpdateCheck);
      updateCheckTimer = setInterval(onVisibleInterval, UPDATE_CHECK_INTERVAL_MS);
      checkForUpdate();
    })
    .catch((err) => {
      logger.error('pwa', 'service worker registration failed', { error: String(err && err.message ? err.message : err) });
      remoteStampKnown = true;
      updateChecksInFlight = 0;
      checkQueued = false;
      flushUpdateEvalWaiters();
    });
}
