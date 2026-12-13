/* global AbortController */
/**
 * @file #437 guided setup PR C — the run-time driver loader (brief
 * session_briefs/GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md §3.5 and §3.6).
 *
 * Loads the setup prompt from the private Storage bucket with the service key: `active.json`, then
 * `versions/<v>/driver.json`. Both are cached about 5 minutes (version objects are immutable, so a
 * verified one is kept). Every object is checked (manifest.js); on ANY problem the turn uses the
 * last good copy of the same version, else the active version, else the bundled copy. A guided
 * setup never stops because the loader failed.
 *
 * Logs one line {type:'driver-fallback', reason, version} per reason per cache window: no driver
 * text, no key, no object URL. The loaded text is only ever the model's instructions (I8).
 */
import { verifyDriverText, verifyPointerText, isSemver } from './driver-manifest.js';
import { ONBOARDING_RUNTIME } from './config.js';

export const DRIVER_BUCKET = 'gtho-onboarding-driver';
export const DRIVER_CACHE_MS = 300_000;
export const DRIVER_FETCH_TIMEOUT_MS = 2_000;
export const ACTIVE_OBJECT = 'active.json';
export const versionObject = (version) => `versions/${version}/driver.json`;
/** The suffix on a session pin when the bundled copy was used (§3.6, R9). */
export const BUNDLED_SUFFIX = '+bundled';
const VERSION_CACHE_MAX = 8;

/** gtho-onboarding@<version>[+bundled] → {version, bundled}; null for anything else. */
export function parseRuntimePin(pin) {
  const m = /^([a-z-]+)@(\d+\.\d+\.\d+)(\+bundled)?$/.exec(String(pin ?? ''));
  if (!m || m[1] !== ONBOARDING_RUNTIME) return null;
  return { version: m[2], bundled: !!m[3] };
}

class DriverFetchError extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

/**
 * @param {{fetch: typeof fetch, supabaseUrl: string, serviceKey: string,
 *   bundled: {version: string, instructions: string}, now?: () => number, log?: Function,
 *   bucket?: string, cacheMs?: number, timeoutMs?: number,
 *   setTimer?: Function, clearTimer?: Function}} deps
 */
export function createDriverLoader(deps) {
  const {
    fetch: fetchFn, supabaseUrl, serviceKey, bundled, now = () => Date.now(), log = () => {},
    bucket = DRIVER_BUCKET, cacheMs = DRIVER_CACHE_MS, timeoutMs = DRIVER_FETCH_TIMEOUT_MS,
    setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t),
  } = deps;
  const bundledDriver = Object.freeze({
    version: bundled.version, instructions: bundled.instructions, source: 'bundled',
    runtimePin: `${ONBOARDING_RUNTIME}@${bundled.version}${BUNDLED_SUFFIX}`,
  });
  /** {at, pointer?, reason?}: the last active.json read (a failed read is also kept for the window). */
  let active = null;
  /** The last good pointer, used when a refresh fails. */
  let lastPointer = null;
  /** version → verified driver (immutable objects). */
  const versions = new Map();
  /** version → {at, reason}: a failed version read, kept for the window. */
  const versionFailures = new Map();
  const logged = new Map();

  function fallbackLog(reason, version) {
    const t = now();
    const last = logged.get(reason);
    if (last !== undefined && t - last < cacheMs) return;
    logged.set(reason, t);
    log({ type: 'driver-fallback', reason, version: version ?? null });
  }

  async function getText(path) {
    const ctrl = new AbortController();
    const timer = setTimer(() => ctrl.abort(), timeoutMs);
    try {
      let res;
      try {
        res = await fetchFn(`${supabaseUrl}/storage/v1/object/${bucket}/${path}`, {
          method: 'GET', headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }, signal: ctrl.signal,
        });
      } catch {
        throw new DriverFetchError(ctrl.signal.aborted ? 'timeout' : 'storage-error');
      }
      if (res.status === 404) throw new DriverFetchError('not-found');
      // Storage answers a missing object (or bucket) with 400 and body {statusCode:'404', error:...}.
      // Review fix (Design comment 4410): any other 400 is a Storage error, not "not found".
      if (res.status === 400) {
        let body = null;
        try { body = JSON.parse(await res.text()); } catch { body = null; }
        throw new DriverFetchError(String(body?.statusCode ?? '') === '404' ? 'not-found' : 'storage-error');
      }
      if (!res.ok) throw new DriverFetchError('storage-error');
      try { return await res.text(); } catch { throw new DriverFetchError(ctrl.signal.aborted ? 'timeout' : 'storage-error'); }
    } finally {
      clearTimer(timer);
    }
  }

  /** The active pointer: {pointer} or {reason}; cached for the window, failures included. */
  async function getActive() {
    const t = now();
    if (active && t - active.at < cacheMs) return active;
    try {
      const checked = verifyPointerText(await getText(ACTIVE_OBJECT));
      if (!checked.ok) active = { at: t, reason: checked.reason };
      else { active = { at: t, pointer: checked.pointer }; lastPointer = checked.pointer; }
    } catch (err) {
      const reason = err.reason === 'not-found' ? 'not-published' : err.reason;
      active = { at: t, reason };
    }
    return active;
  }

  /** A verified version: {driver} or {reason}. */
  async function getVersion(version, sha256) {
    const cached = versions.get(version);
    if (cached) {
      if (sha256 !== undefined && cached.sha256 !== sha256) return { reason: 'hash' };
      return { driver: cached };
    }
    const t = now();
    const failed = versionFailures.get(version);
    if (failed && t - failed.at < cacheMs) return { reason: failed.reason };
    let reason;
    try {
      const checked = await verifyDriverText(await getText(versionObject(version)), { version, sha256 });
      if (checked.ok) {
        const d = checked.driver;
        const driver = Object.freeze({
          version: d.version, instructions: d.instructions, sha256: d.sha256, source: 'storage',
          runtimePin: `${ONBOARDING_RUNTIME}@${d.version}`,
        });
        if (versions.size >= VERSION_CACHE_MAX) versions.delete(versions.keys().next().value);
        versions.set(version, driver);
        versionFailures.delete(version);
        return { driver };
      }
      reason = checked.reason;
    } catch (err) {
      reason = err.reason === 'not-found' ? 'version-missing' : err.reason;
    }
    versionFailures.set(version, { at: t, reason });
    return { reason };
  }

  async function activeDriver() {
    const a = await getActive();
    const pointer = a.pointer ?? lastPointer;
    if (!pointer) {
      fallbackLog(a.reason ?? 'not-published', null);
      return bundledDriver;
    }
    if (a.reason) fallbackLog(a.reason, pointer.version);
    if (pointer.blocked.includes(pointer.version)) {
      fallbackLog('blocked', pointer.version);
      return bundledDriver;
    }
    const got = await getVersion(pointer.version, pointer.sha256);
    if (got.driver) return got.driver;
    fallbackLog(got.reason, pointer.version);
    return bundledDriver;
  }

  /**
   * The driver for one turn (§3.6): the session's pin if it has one, else the active version.
   * A pinned version that is blocked or cannot load moves to the active version (the pin on the
   * row is never rewritten). A session pinned to the bundled copy keeps it while this deploy's
   * bundled version matches.
   * @param {string | null} pin the conversation's conversation_runtime_pin, null for a new session
   * @returns {Promise<{version: string, instructions: string, source: 'storage'|'bundled', runtimePin: string}>}
   */
  async function resolve(pin = null) {
    const parsed = pin ? parseRuntimePin(pin) : null;
    if (!parsed) return activeDriver();
    const a = await getActive();
    const pointer = a.pointer ?? lastPointer;
    // Review fix (Design comment 4410): blocked applies to pinned sessions too (§3.3, §3.6),
    // including a session pinned to the bundled copy.
    if (pointer?.blocked.includes(parsed.version)) {
      fallbackLog('pin-blocked', parsed.version);
      return activeDriver();
    }
    if (parsed.bundled && parsed.version === bundled.version) return bundledDriver;
    if (pointer && pointer.version === parsed.version) return activeDriver();
    if (!isSemver(parsed.version)) return activeDriver();
    const got = await getVersion(parsed.version);
    if (got.driver) return got.driver;
    fallbackLog('pin-unavailable', parsed.version);
    return activeDriver();
  }

  return { resolve, bundled: bundledDriver };
}
