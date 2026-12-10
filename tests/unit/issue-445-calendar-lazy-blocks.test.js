/**
 * @file #445 — Calendar cold mount: past-block label metrics fill lazily.
 * A block whose metrics are not cached paints as a placeholder (same box, data-pending +
 * aria-busy) and is filled when in or near view (one IntersectionObserver, no scroll listener)
 * or in idle slices. Every number stays identical to the eager render.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import { _reset, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as GwEntity from '../../src/entities/event-group-window.js';
import { resetCalendarState, setView } from '../../src/features/events/calendar-state.js';
import { renderCalendarGrid, teardownScrollSurface } from '../../src/features/events/rotation-calendar/calendar-grid.js';
import { renderPastBlock, fillPastBlock } from '../../src/features/events/rotation-calendar/past-block.js';
import { SLICE_MS, ROOT_MARGIN, createLazyBlockFill } from '../../src/features/events/rotation-calendar/lazy-blocks.js';
import {
  bumpMetricsStoreVersion, metricsStoreVersion, memoByStoreVersion, memoAtStoreVersion, peekMemoByStoreVersion,
  inMetricsPass, metricsPassHandle, runInMetricsPass, passMemo, _resetMetricsMemo,
} from '../../src/calcs/metrics-memo.js';
import { computePaddockWindowMetrics } from '../../src/features/events/rotation-calendar/past-window.js';

vi.mock('../../src/features/events/rotation-calendar/past-window.js', async (original) => {
  const actual = await original();
  return { ...actual, computePaddockWindowMetrics: vi.fn(actual.computePaddockWindowMetrics) };
});

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-0000000445aa';
const FARM = '00000000-0000-4000-8000-0000000445bb';
const G1 = '00000000-0000-4000-8000-000000044501';
const G2 = '00000000-0000-4000-8000-000000044502';
const N = 5; // locations, each with one past event
const LOCS = Array.from({ length: N }, (_, i) => `00000000-0000-4000-8000-0000000445c${i}`);
const EVTS = Array.from({ length: N }, (_, i) => `00000000-0000-4000-8000-0000000445e${i}`);
const PWS = Array.from({ length: N }, (_, i) => `00000000-0000-4000-8000-0000000445f${i}`);
const iso = (offset) => {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function seed() {
  _reset();
  _resetMetricsMemo();
  localStorage.clear();
  resetCalendarState();
  window.history.replaceState(null, '', '#/events');
  document.body.innerHTML = '';
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  for (const [id, name] of [[G1, 'Cattle'], [G2, 'Sheep']]) {
    add('groups', GroupEntity.create({ id, operationId: OP, name }),
      GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  }
  for (let i = 0; i < N; i++) {
    add('locations', LocationEntity.create({
      id: LOCS[i], operationId: OP, farmId: FARM, name: `P-${i}`, type: 'land', landUse: 'pasture', areaHectares: 3 + i,
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    add('events', EventEntity.create({ id: EVTS[i], operationId: OP, farmId: FARM, dateOut: iso(-2 - i) }),
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', PwEntity.create({
      id: PWS[i], operationId: OP, eventId: EVTS[i], locationId: LOCS[i], dateOpened: iso(-9 - i), dateClosed: iso(-2 - i),
      areaPct: 100, noPasture: i === 3,
    }), PwEntity.validate, PwEntity.toSupabaseShape, 'event_paddock_windows');
    add('eventGroupWindows', GwEntity.create({
      operationId: OP, eventId: EVTS[i], groupId: G1, dateJoined: iso(-9 - i), dateLeft: iso(-2 - i), headCount: 20 + i, avgWeightKg: 450,
    }), GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows');
    if (i % 2 === 0) {
      add('eventGroupWindows', GwEntity.create({
        operationId: OP, eventId: EVTS[i], groupId: G2, dateJoined: iso(-8 - i), dateLeft: iso(-3 - i), headCount: 10, avgWeightKg: 70,
      }), GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows');
    }
  }
}

/** Observer double: records instances, observed nodes and disconnects; the test sends the reports. */
let observers;
class FakeIO {
  constructor(cb, opts) { this.cb = cb; this.opts = opts; this.nodes = new Set(); this.disconnected = false; observers.push(this); }
  observe(n) { this.nodes.add(n); }
  unobserve(n) { this.nodes.delete(n); }
  disconnect() { this.disconnected = true; this.nodes.clear(); }
  report(visibleNodes, all = [...this.nodes]) {
    this.cb(all.map(target => ({ target, isIntersecting: visibleNodes.includes(target) })), this);
  }
}
let resizeObservers;
class FakeRO {
  constructor() { resizeObservers.push(this); }
  observe() {}
  unobserve() {}
  disconnect() {}
}
let idleQueue;
let idleCalls;
const flushIdle = (timeRemaining = 50) => {
  const batch = idleQueue.splice(0);
  for (const cb of batch) cb({ timeRemaining: () => timeRemaining, didTimeout: false });
};

function installBrowserApis() {
  observers = [];
  resizeObservers = [];
  idleQueue = [];
  idleCalls = 0;
  vi.stubGlobal('IntersectionObserver', FakeIO);
  vi.stubGlobal('ResizeObserver', FakeRO);
  vi.stubGlobal('requestIdleCallback', (cb) => { idleCalls += 1; idleQueue.push(cb); return idleQueue.length; });
  vi.stubGlobal('cancelIdleCallback', () => { idleQueue.length = 0; });
}

/**
 * Drain every idle slice the scheduler queues (bounded). Each slice is capped at SLICE_MS of real
 * performance.now(), so under CI load one flushIdle() can leave blocks pending (Pages flake at
 * e25276cf: pending 1, not 0). Looping on the queue, not on a wall-clock wait, is deterministic.
 */
const drainIdle = (maxSlices = 50) => {
  for (let i = 0; i < maxSlices && idleQueue.length; i++) flushIdle();
};
/**
 * Run every queued visible-first macro task (bounded). A slice cut short by the SLICE_MS wall-time
 * cap re-queues another 0 ms task from inside the running task. In Vitest 4 fake timers,
 * vi.advanceTimersByTime(0) does not run a 0 ms task queued that way (seen with a clock that jumps
 * 60 ms per performance.now() call: one pass filled 1 of 2 visible blocks, later passes none),
 * while vi.runOnlyPendingTimers() does (second visible block filled on the next pass).
 * Call only after the observer has reported, so the 500 ms no-report fallback is already cleared.
 */
const drainMacroTasks = (maxPasses = 50) => {
  for (let i = 0; i < maxPasses && vi.getTimerCount() > 0; i++) vi.runOnlyPendingTimers();
};

function mount() {
  const c = document.createElement('div');
  document.body.appendChild(c);
  renderCalendarGrid(c);
  return c;
}
const body = c => c.querySelector('[data-testid="loc-mgmt-body"]');
const blocks = c => [...c.querySelectorAll('[data-testid="past-block"]')];
const pending = c => blocks(c).filter(b => b.hasAttribute('data-pending'));
const byPw = c => Object.fromEntries(blocks(c).map(b => [b.dataset.paddockWindowId, b]));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  seed();
  vi.mocked(computePaddockWindowMetrics).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('#445 lazy fill: placeholders, then the same blocks', () => {
  it('without an observer (jsdom) every block is filled at once and the grid is complete', () => {
    const c = mount();
    expect(blocks(c)).toHaveLength(N);
    expect(pending(c)).toHaveLength(0);
    expect(body(c).getAttribute('data-fill-complete')).toBe('1');
    expect(vi.mocked(computePaddockWindowMetrics)).toHaveBeenCalledTimes(N);
  });

  it('with an observer, uncached blocks paint as pending placeholders with no numbers', () => {
    installBrowserApis();
    const c = mount();
    expect(pending(c)).toHaveLength(N);
    for (const b of blocks(c)) {
      expect(b.getAttribute('aria-busy')).toBe('true');
      expect(b.dataset.pending).toBe('1');
      expect(b.querySelector('.past-block__line2').textContent).toBe('');
      expect(b.querySelector('.past-block__line1').textContent).not.toMatch(/AUDS/);
      expect(b.title).toBe('');
    }
    expect(body(c).hasAttribute('data-fill-complete')).toBe(false);
    expect(vi.mocked(computePaddockWindowMetrics)).not.toHaveBeenCalled();
  });

  it('a filled lazy block renders the same markup and text as the eager render', () => {
    const eager = mount();
    const eagerHtml = Object.fromEntries(Object.entries(byPw(eager)).map(([id, b]) => [id, b.outerHTML]));
    expect(Object.keys(eagerHtml)).toHaveLength(N);

    document.body.innerHTML = '';
    bumpMetricsStoreVersion(); // a cold cache, as on a fresh mount
    installBrowserApis();
    const lazy = mount();
    expect(pending(lazy)).toHaveLength(N);
    observers[0].report(blocks(lazy));
    vi.runAllTimers();
    drainIdle();
    expect(pending(lazy)).toHaveLength(0);
    expect(body(lazy).getAttribute('data-fill-complete')).toBe('1');
    for (const [id, b] of Object.entries(byPw(lazy))) {
      expect(b.outerHTML).toBe(eagerHtml[id]);
      expect(b.textContent).toBe(new DOMParser().parseFromString(eagerHtml[id], 'text/html').body.textContent);
    }
  });

  it('a placeholder has the same box geometry, classes and click target as the filled block', () => {
    installBrowserApis();
    const c = mount();
    const before = Object.fromEntries(Object.entries(byPw(c)).map(([id, b]) => [id, {
      left: b.style.left, width: b.style.width, aria: b.getAttribute('aria-label'), testid: b.dataset.testid,
      eventId: b.dataset.eventId, role: b.getAttribute('role'), tabindex: b.getAttribute('tabindex'),
      cls: b.className, parent: b.parentElement,
    }]));
    const nodes = byPw(c);
    observers[0].report(blocks(c));
    vi.runAllTimers();
    drainIdle();
    for (const [id, b] of Object.entries(byPw(c))) {
      expect(b).toBe(nodes[id]); // same node: focus, click handler and position are kept
      expect(b.style.left).toBe(before[id].left);
      expect(b.style.width).toBe(before[id].width);
      expect(b.getAttribute('aria-label')).toBe(before[id].aria);
      expect(b.dataset.eventId).toBe(before[id].eventId);
      expect(b.getAttribute('role')).toBe(before[id].role);
      expect(b.getAttribute('tabindex')).toBe(before[id].tabindex);
      expect(b.parentElement).toBe(before[id].parent);
      // The stored-feed paint is known up front (pw.noPasture), so the colour does not change either.
      expect(b.className).toBe(before[id].cls);
    }
  });

  it('renderPastBlock({ pending }) + fillPastBlock reproduce the eager block exactly', () => {
    const args = {
      leftPx: 40, widthPx: 120, groups: [{ id: 'g', name: 'Cattle' }], auds: 12, days: 6, pasturePct: 80, feedPct: 20,
      dmi: 311.2, headCount: 20, headLabel: '20 hd', hoverLines: ['Stored feed eaten (event): 10 lb DM'], isActive: true,
      isStripGraze: false, strips: [], stripNote: null, isLinkedSecondary: false, storedFeedOnly: false,
      eventId: 'e1', paddockWindowId: 'pw1', onClickBlock: () => {},
    };
    const ph = renderPastBlock({ ...args, auds: 0, pasturePct: null, feedPct: null, dmi: null, headLabel: null, hoverLines: [], pending: true });
    expect(ph.hasAttribute('data-pending')).toBe(true);
    expect(ph.title).toBe('');
    fillPastBlock(ph, renderPastBlock(args));
    expect(ph.outerHTML).toBe(renderPastBlock(args).outerHTML);
  });
});

describe('#445 scheduling: visible first, idle for the rest, short slices', () => {
  it('uses one observer rooted on the scroll body with rootMargin 100% 100% and fills visible blocks first', () => {
    installBrowserApis();
    const c = mount();
    expect(observers).toHaveLength(1);
    expect(observers[0].opts.root).toBe(body(c));
    expect(observers[0].opts.rootMargin).toBe(ROOT_MARGIN);
    expect(ROOT_MARGIN).toBe('100% 100%');
    const [first, second, ...rest] = blocks(c);
    observers[0].report([first, second]);
    expect(idleCalls).toBe(0); // visible work goes first, nothing waits for idle time
    drainMacroTasks();
    expect(first.hasAttribute('data-pending')).toBe(false);
    expect(second.hasAttribute('data-pending')).toBe(false);
    expect(pending(c)).toHaveLength(rest.length);
    expect(body(c).hasAttribute('data-fill-complete')).toBe(false);
    // The rest wait for an idle slice.
    expect(idleQueue.length).toBeGreaterThan(0);
    drainIdle();
    expect(pending(c)).toHaveLength(0);
    expect(body(c).getAttribute('data-fill-complete')).toBe('1');
    expect(observers[0].disconnected).toBe(true);
  });

  it('no block is filled before the observer has reported (visible blocks must go first)', () => {
    installBrowserApis();
    const c = mount();
    flushIdle();
    vi.advanceTimersByTime(100);
    expect(pending(c)).toHaveLength(N);
  });

  it('if the observer never reports, idle filling still starts and completes', () => {
    installBrowserApis();
    const c = mount();
    expect(idleQueue).toHaveLength(0);
    vi.advanceTimersByTime(600);
    // After 500 ms with no observer report, start() flags the fill as reported
    // and schedule() queues an idle callback. Each slice is capped at SLICE_MS
    // (16) of real performance.now(), so one flushIdle can leave blocks pending
    // when a fill takes more than 16 ms (the Pages flake: pending 3 or 1, not 0).
    // Drain every slice the scheduler queues; do not extend a wall-clock timeout.
    expect(idleQueue.length).toBeGreaterThan(0);
    drainIdle();
    expect(pending(c)).toHaveLength(0);
    expect(body(c).getAttribute('data-fill-complete')).toBe('1');
  });

  it(`a slice stops after ${SLICE_MS} ms of wall time, so several slices fill many blocks`, () => {
    installBrowserApis();
    let t = 0;
    vi.spyOn(globalThis.performance, 'now').mockImplementation(() => { t += 10; return t; });
    const c = mount();
    observers[0].report([]);
    let filledPerSlice = [];
    let before = pending(c).length;
    for (let i = 0; i < 20 && pending(c).length; i++) {
      flushIdle();
      const now = pending(c).length;
      filledPerSlice.push(before - now);
      before = now;
    }
    expect(Math.max(...filledPerSlice)).toBeLessThanOrEqual(3);
    expect(filledPerSlice.filter(n => n > 0).length).toBeGreaterThan(1);
    expect(pending(c)).toHaveLength(0);
  });

  it('falls back to setTimeout when requestIdleCallback is missing', () => {
    installBrowserApis();
    vi.stubGlobal('requestIdleCallback', undefined);
    const c = mount();
    observers[0].report([]);
    vi.runAllTimers();
    expect(pending(c)).toHaveLength(0);
    expect(body(c).getAttribute('data-fill-complete')).toBe('1');
  });
});

describe('#445 teardown and detached bodies', () => {
  it('teardownScrollSurface disconnects the observer and cancels all pending work', () => {
    installBrowserApis();
    const c = mount();
    observers[0].report([blocks(c)[0]]);
    teardownScrollSurface(c);
    expect(observers[0].disconnected).toBe(true);
    flushIdle();
    vi.runAllTimers();
    expect(vi.mocked(computePaddockWindowMetrics)).not.toHaveBeenCalled();
    expect(pending(c).length).toBeGreaterThan(0); // nothing was filled after teardown
    expect(body(c).hasAttribute('data-fill-complete')).toBe(false);
  });

  it('a re-render tears the previous fill down and only the new render fills', () => {
    installBrowserApis();
    const c = mount();
    const first = observers[0];
    renderCalendarGrid(c);
    expect(first.disconnected).toBe(true);
    expect(observers).toHaveLength(2);
    observers[1].report(blocks(c));
    vi.runAllTimers();
    drainIdle();
    expect(pending(c)).toHaveLength(0);
    expect(vi.mocked(computePaddockWindowMetrics)).toHaveBeenCalledTimes(N);
  });

  it('nothing writes to a detached body', () => {
    installBrowserApis();
    const c = mount();
    const detached = body(c);
    const nodes = blocks(c);
    observers[0].report(nodes);
    c.remove(); // screen left without a teardown
    vi.runAllTimers();
    drainIdle();
    expect(vi.mocked(computePaddockWindowMetrics)).not.toHaveBeenCalled();
    expect(nodes.every(n => n.hasAttribute('data-pending'))).toBe(true);
    expect(detached.hasAttribute('data-fill-complete')).toBe(false);
  });

  it('createLazyBlockFill.cancel is idempotent and add after cancel is ignored', () => {
    installBrowserApis();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const fill = createLazyBlockFill(host);
    const fn = vi.fn();
    fill.add(document.createElement('div'), fn);
    fill.cancel();
    fill.cancel();
    fill.add(document.createElement('div'), fn);
    fill.start();
    vi.runAllTimers();
    expect(fn).not.toHaveBeenCalled();
    expect(fill.pending()).toBe(0);
  });
});

describe('#445 no new listeners, one ResizeObserver, no recompute on re-render', () => {
  it('adds no scroll listener and keeps one ResizeObserver per render', () => {
    const scrollListeners = () => addSpy.mock.calls.filter(([type]) => type === 'scroll').length;
    const addSpy = vi.spyOn(globalThis.EventTarget.prototype, 'addEventListener');
    vi.stubGlobal('ResizeObserver', FakeRO);
    resizeObservers = [];
    mount(); // eager (no IntersectionObserver)
    const eagerScroll = scrollListeners();
    const eagerRO = resizeObservers.length;
    expect(eagerRO).toBe(1);

    document.body.innerHTML = '';
    addSpy.mockClear();
    resizeObservers = [];
    bumpMetricsStoreVersion();
    installBrowserApis();
    const c = mount();
    observers[0].report(blocks(c));
    vi.runAllTimers();
    drainIdle();
    expect(scrollListeners()).toBe(eagerScroll); // the existing #443 rail listener only; the fill adds none
    expect(resizeObservers).toHaveLength(1);
    expect(observers).toHaveLength(1);
  });

  it('a re-render at the same store version recomputes nothing and has no placeholders', () => {
    installBrowserApis();
    const c = mount();
    observers[0].report(blocks(c));
    vi.runAllTimers();
    drainIdle();
    expect(vi.mocked(computePaddockWindowMetrics)).toHaveBeenCalledTimes(N);
    vi.mocked(computePaddockWindowMetrics).mockClear();
    renderCalendarGrid(c);
    expect(vi.mocked(computePaddockWindowMetrics)).not.toHaveBeenCalled();
    expect(pending(c)).toHaveLength(0);
    expect(body(c).getAttribute('data-fill-complete')).toBe('1');
    expect(observers).toHaveLength(1); // nothing to fill, so no second observer
  });

  it('a new store version recomputes (the cache is per version)', () => {
    installBrowserApis();
    const c = mount();
    observers[0].report(blocks(c));
    vi.runAllTimers();
    drainIdle();
    vi.mocked(computePaddockWindowMetrics).mockClear();
    bumpMetricsStoreVersion();
    renderCalendarGrid(c);
    expect(pending(c)).toHaveLength(N);
  });

  it('the List never gets placeholders or a fill-complete flag', () => {
    installBrowserApis();
    const c = document.createElement('div');
    document.body.appendChild(c);
    setView('list');
    renderCalendarGrid(c);
    expect(pending(c)).toHaveLength(0);
  });
});

describe('#445 metrics-memo helpers', () => {
  beforeEach(() => _resetMetricsMemo());

  it('peekMemoByStoreVersion reports a hit only for a cached key at the current version', () => {
    expect(peekMemoByStoreVersion('k').hit).toBe(false);
    memoByStoreVersion('k', () => 7);
    expect(peekMemoByStoreVersion('k')).toEqual({ hit: true, value: 7 });
    bumpMetricsStoreVersion();
    expect(peekMemoByStoreVersion('k').hit).toBe(false);
  });

  it('memoAtStoreVersion caches at the render version and never files stale inputs under a newer one', () => {
    const v = metricsStoreVersion();
    expect(memoAtStoreVersion(v, 'a', () => 1)).toBe(1);
    expect(peekMemoByStoreVersion('a').hit).toBe(true);
    bumpMetricsStoreVersion();
    const compute = vi.fn(() => 2);
    expect(memoAtStoreVersion(v, 'a', compute)).toBe(2); // computed from the older inputs...
    expect(peekMemoByStoreVersion('a').hit).toBe(false); // ...and not cached under the new version
  });

  it('a pass handle re-opens the render pass cache and drops it after a store notify', () => {
    let handle = null;
    inMetricsPass(() => { passMemo('x', 'k', () => 1); handle = metricsPassHandle(); });
    expect(metricsPassHandle()).toBeNull();
    const compute = vi.fn(() => 2);
    expect(runInMetricsPass(handle, () => passMemo('x', 'k', compute))).toBe(1); // cached from the render
    expect(compute).not.toHaveBeenCalled();
    bumpMetricsStoreVersion();
    expect(runInMetricsPass(handle, () => passMemo('x', 'k', compute))).toBe(2); // stale cache dropped
    expect(metricsPassHandle()).toBeNull();
  });
});
