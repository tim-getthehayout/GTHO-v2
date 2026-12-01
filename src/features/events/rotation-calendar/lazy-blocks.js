/**
 * @file #445 lazy past-block fill for the Calendar mount.
 *
 * The past blocks' label metrics (`computePaddockWindowMetrics`) were most of
 * the cold-mount cost and most of it was for blocks that are not on screen. A
 * block whose metrics are not cached is painted as a placeholder (same box,
 * `data-pending` + `aria-busy`) and filled afterwards, in time slices:
 *
 *  - one IntersectionObserver per render, root = the scroll body, rootMargin
 *    '100% 100%' (one viewport each side); no scroll listener is added;
 *  - blocks inside that box fill first, in short macrotask slices;
 *  - the rest fill in idle slices (requestIdleCallback, setTimeout fallback);
 *  - a slice runs at most SLICE_MS of wall time (plus the one block it was
 *    in), so no slice becomes a long task;
 *  - `data-fill-complete="1"` goes on the body when the last block is filled;
 *  - `cancel()` (teardownScrollSurface) disconnects the observer, clears every
 *    timer and stops all writes. Nothing writes to a detached body.
 *
 * Without IntersectionObserver (jsdom, very old browsers) the caller fills
 * eagerly, exactly as before; this module is not used.
 */

export const SLICE_MS = 16;
export const ROOT_MARGIN = '100% 100%';
/** If the observer never reports, start the idle fill anyway after this long. */
const NO_OBSERVER_REPORT_MS = 500;

const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

/** True when lazy filling can run here (IntersectionObserver exists). */
export function lazyBlocksSupported() {
  return typeof globalThis.IntersectionObserver === 'function';
}

/**
 * @param {HTMLElement} body - the single scroll owner (observer root, gets data-fill-complete)
 * @param {{ runInPass?: (fn: () => void) => void }} [opts] - wraps a slice in the render's metrics pass
 * @returns {{ add: (node: HTMLElement, fill: () => void) => void, start: () => void,
 *   cancel: () => void, pending: () => number, isComplete: () => boolean }}
 */
export function createLazyBlockFill(body, { runInPass = fn => fn() } = {}) {
  /** @type {Map<Element, { fill: () => void, done: boolean }>} */
  const items = new Map();
  const visible = new Set();
  let remaining = 0;
  let io = null;
  let cancelled = false;
  let complete = false;
  let reported = false;
  let macroTimer = null;
  let idleHandle = null;
  let idleIsCallback = false;
  let fallbackTimer = null;

  function markComplete() {
    if (complete || cancelled) return;
    complete = true;
    if (io) { io.disconnect(); io = null; }
    clearTimers();
    body.setAttribute('data-fill-complete', '1');
  }

  function clearTimers() {
    if (macroTimer != null) { clearTimeout(macroTimer); macroTimer = null; }
    if (idleHandle != null) {
      if (idleIsCallback && typeof globalThis.cancelIdleCallback === 'function') globalThis.cancelIdleCallback(idleHandle);
      else clearTimeout(idleHandle);
      idleHandle = null;
    }
    if (fallbackTimer != null) { clearTimeout(fallbackTimer); fallbackTimer = null; }
  }

  function nextItem() {
    const v = firstVisible();
    if (v) return v;
    if (!reported) return null; // wait for the first observer report: visible blocks go first
    for (const [node, it] of items) if (!it.done) return node;
    return null;
  }

  function fillOne(node) {
    const it = items.get(node);
    if (!it || it.done) return;
    it.done = true;
    remaining -= 1;
    visible.delete(node);
    if (io) io.unobserve(node);
    if (node.isConnected && body.isConnected) it.fill();
  }

  /** Fill until `budgetMs` of wall time is used; at least one block per slice. */
  function runSlice(budgetMs, visibleOnly) {
    if (cancelled) return;
    if (!body.isConnected) { api.cancel(); return; } // detached: write nothing
    const t0 = now();
    runInPass(() => {
      let did = 0;
      for (;;) {
        if (cancelled) return;
        const node = visibleOnly ? firstVisible() : nextItem();
        if (!node) return;
        fillOne(node);
        did += 1;
        if (now() - t0 >= budgetMs && did >= 1) return;
      }
    });
    if (remaining === 0) markComplete();
  }

  function firstVisible() {
    for (const node of visible) {
      const it = items.get(node);
      if (it && !it.done) return node;
    }
    return null;
  }

  function hasVisiblePending() {
    return firstVisible() != null;
  }

  function schedule() {
    if (cancelled || complete) return;
    if (hasVisiblePending()) {
      if (idleHandle != null) clearTimers();
      if (macroTimer == null) {
        macroTimer = setTimeout(() => {
          macroTimer = null;
          runSlice(SLICE_MS, true);
          schedule();
        }, 0);
      }
      return;
    }
    if (remaining > 0 && reported && idleHandle == null && macroTimer == null) {
      const onIdle = (deadline) => {
        idleHandle = null;
        const left = deadline && typeof deadline.timeRemaining === 'function' ? deadline.timeRemaining() : SLICE_MS;
        runSlice(Math.max(1, Math.min(SLICE_MS, left)), false);
        schedule();
      };
      if (typeof globalThis.requestIdleCallback === 'function') {
        idleIsCallback = true;
        idleHandle = globalThis.requestIdleCallback(onIdle, { timeout: 200 });
      } else {
        idleIsCallback = false;
        idleHandle = setTimeout(() => onIdle(null), 16);
      }
    }
  }

  function onReport(entries) {
    if (cancelled) return;
    reported = true;
    if (fallbackTimer != null) { clearTimeout(fallbackTimer); fallbackTimer = null; }
    for (const e of entries) {
      if (e.isIntersecting) visible.add(e.target);
      else visible.delete(e.target);
    }
    schedule();
  }

  const api = {
    add(node, fill) {
      if (cancelled || complete) return;
      items.set(node, { fill, done: false });
      remaining += 1;
    },
    /** Call once the blocks are attached to the (connected) body. */
    start() {
      if (cancelled) return;
      if (remaining === 0) { markComplete(); return; }
      io = new globalThis.IntersectionObserver(onReport, { root: body, rootMargin: ROOT_MARGIN });
      for (const node of items.keys()) io.observe(node);
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (!reported) { reported = true; schedule(); }
      }, NO_OBSERVER_REPORT_MS);
    },
    cancel() {
      cancelled = true;
      if (io) { io.disconnect(); io = null; }
      clearTimers();
      items.clear();
      visible.clear();
      remaining = 0;
    },
    pending: () => remaining,
    isComplete: () => complete,
  };
  return api;
}
