/**
 * @file First-load detector and flag helpers (#648).
 * A new device (empty cache, no completed first pull) must not paint a
 * misleading empty farm while the first full pull is still running.
 * Paint-first stays for a device that already has a cache or a completed
 * first pull.
 */

export const INITIAL_PULL_STARTED_KEY = 'gtho_initial_pull_started';
export const INITIAL_PULL_COMPLETE_KEY = 'gtho_initial_pull_complete';
export const FIRST_LOAD_SLOW_MS = 10000;

/** Entity types that count as a real farm cache. operations / operationMembers alone do not. */
export const FIRST_LOAD_DOMAIN_TYPES = Object.freeze([
  'farms', 'locations', 'animals', 'groups', 'events', 'batches', 'animalClasses',
]);

let firstLoadGateActive = false;

function readFlag(key) {
  try {
    const val = localStorage.getItem(key);
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

function writeFlag(key) {
  try { localStorage.setItem(key, '1'); } catch { /* quota / unavailable */ }
}

/** @returns {boolean} */
export function isInitialPullStarted() {
  return readFlag(INITIAL_PULL_STARTED_KEY);
}

/** @returns {boolean} */
export function isInitialPullComplete() {
  return readFlag(INITIAL_PULL_COMPLETE_KEY);
}

export function setInitialPullStarted() {
  writeFlag(INITIAL_PULL_STARTED_KEY);
}

export function setInitialPullComplete() {
  writeFlag(INITIAL_PULL_COMPLETE_KEY);
}

/**
 * True while a first full pull has begun and has not finished with errors === 0.
 * Used so a partial first pull does not stamp last-pulled as if the farm were ready.
 * @returns {boolean}
 */
export function isInitialPullIncomplete() {
  return isInitialPullStarted() && !isInitialPullComplete();
}

/** @param {boolean} active */
export function setFirstLoadGateActive(active) {
  firstLoadGateActive = !!active;
}

/** @returns {boolean} */
export function isFirstLoadGateActive() {
  return firstLoadGateActive;
}

/** Test seam: drop the in-memory gate flag. */
export function _resetFirstLoadGateForTests() {
  firstLoadGateActive = false;
}

/**
 * @param {(entityType: string) => unknown[]} getAllFn
 * @returns {boolean}
 */
export function hasDomainCache(getAllFn) {
  if (typeof getAllFn !== 'function') return false;
  return FIRST_LOAD_DOMAIN_TYPES.some((type) => {
    try {
      const rows = getAllFn(type);
      return Array.isArray(rows) && rows.length > 0;
    } catch {
      return false;
    }
  });
}

/**
 * Decide whether to show the first-load gate or paint the app immediately.
 * First matching rule wins.
 *
 * @param {{
 *   lastPulledAt: number | null | undefined,
 *   pullStarted: boolean,
 *   pullComplete: boolean,
 *   hasDomainCache: boolean,
 * }} input
 * @returns {'gate' | 'app'}
 */
export function decideFirstLoad({ lastPulledAt, pullStarted, pullComplete, hasDomainCache: domainCache }) {
  if (lastPulledAt || pullComplete) return 'app';
  if (pullStarted && !pullComplete) return 'gate';
  if (domainCache) return 'app';
  return 'gate';
}

/**
 * @param {{
 *   getLastPulledAt?: () => number | null,
 *   getAll?: (entityType: string) => unknown[],
 * }} [readers]
 * @returns {{ lastPulledAt: number | null, pullStarted: boolean, pullComplete: boolean, hasDomainCache: boolean }}
 */
export function readFirstLoadInput(readers = {}) {
  const lastPulledAt = readers.getLastPulledAt ? readers.getLastPulledAt() : null;
  const getAll = readers.getAll;
  return {
    lastPulledAt,
    pullStarted: isInitialPullStarted(),
    pullComplete: isInitialPullComplete(),
    hasDomainCache: hasDomainCache(getAll),
  };
}
