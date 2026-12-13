/**
 * Performance pin (Design review of 3f35eb28): the device zone is cached.
 * With no farm zone set, every day-bounds / instant call falls back to
 * deviceZone(), which must not build a new Intl.DateTimeFormat each time.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  deviceZone, setDefaultZone, getDefaultZone, localDayBounds, _resetTimeModule, __resetDeviceZoneCacheForTests,
} from '../../src/calcs/primitives/time.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { loc, event, pw, gw, bales, ctxOf } from '../fixtures/bale-grazed-533.js';

const RealDTF = Intl.DateTimeFormat;
let constructions = 0;
function spy() {
  constructions = 0;
  function Wrapped(...args) { constructions += 1; return new RealDTF(...args); }
  Wrapped.prototype = RealDTF.prototype;
  Wrapped.supportedLocalesOf = RealDTF.supportedLocalesOf;
  Intl.DateTimeFormat = Wrapped;
}
function unspy() { Intl.DateTimeFormat = RealDTF; }

afterEach(() => { unspy(); _resetTimeModule(); _resetMetricsMemo(); });

describe('device zone cache', () => {
  it('deviceZone() builds Intl.DateTimeFormat once, and again only when process.env.TZ changes', () => {
    const prev = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      __resetDeviceZoneCacheForTests();
      spy();
      for (let i = 0; i < 1000; i += 1) expect(deviceZone()).toBe('America/New_York');
      expect(constructions).toBe(1);
      process.env.TZ = 'Australia/Sydney';
      expect(deviceZone()).toBe('Australia/Sydney');
      expect(constructions).toBe(2);
    } finally {
      if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev;
    }
  });

  it('_resetTimeModule() also forgets the cached device zone', () => {
    deviceZone();
    spy();
    _resetTimeModule();
    deviceZone();
    expect(constructions).toBe(1); // pins __resetDeviceZoneCacheForTests() inside _resetTimeModule()
  });

  it('with no farm zone, many day-bounds calls build a small bounded number of formatters', () => {
    setDefaultZone(null);
    expect(getDefaultZone()).toBe(null);
    __resetDeviceZoneCacheForTests();
    spy();
    for (let d = 1; d <= 28; d += 1) localDayBounds('2026-02-' + String(d).padStart(2, '0'));
    for (let d = 1; d <= 28; d += 1) localDayBounds('2026-02-' + String(d).padStart(2, '0'));
    // one device-zone read plus one formatter per zone, not one per call
    expect(constructions).toBeLessThanOrEqual(3);
  });

  it('a no-farm-zone metrics run builds a bounded number of Intl.DateTimeFormat objects', () => {
    setDefaultZone(null);
    const L1 = loc('L1');
    const c = ctxOf({
      locations: [L1],
      events: [event('ev1', '2026-10-20')],
      paddockWindows: [pw('pw1', 'ev1', 'L1', '2026-10-01', '2026-10-20')],
      groupWindows: [gw('gw1', 'ev1', '2026-10-01', '2026-10-20')],
      feedEntries: [bales('ev1', 'L1', '2026-10-01', 4)],
    });
    computeLocationMetrics(L1, c); // warm module-level caches
    _resetMetricsMemo();
    __resetDeviceZoneCacheForTests();
    spy();
    const m = computeLocationMetrics(L1, c);
    unspy();
    expect(m).toBeTruthy();
    // Before the cache this grew with the number of day-bounds / instant calls.
    expect(constructions).toBeLessThanOrEqual(5);
  });
});
