/**
 * CALC_PRIMITIVES part A: the shared time core (src/calcs/primitives/time.js,
 * windows.js). Brief §8 fixtures F1–F8, the noon constant, zone plumbing
 * (withZone stays synchronous; farm switch), and the open-day feed clamp
 * (Design ruling on the untimed-open blocker, option b).
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  DEFAULT_UNTIMED_TIME, presence, dayFraction, localInstantMs, localDayStartMs, localHoursInDay,
  addDays, withZone, activeZone, getDefaultZone, setDefaultZone, zoneEpochValue, farmZone, _resetTimeModule,
} from '../../src/calcs/primitives/time.js';
import { feedAllocationStamp } from '../../src/calcs/primitives/windows.js';
import { rowInstant } from '../../src/utils/date-utils.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { computeLocationMetrics, eventAllocationForMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { loc, closedBaleEvent, ctxOf } from '../fixtures/bale-grazed-533.js';

const NY = 'America/New_York';
const ZONES = ['UTC', 'America/New_York', 'Europe/Berlin', 'Australia/Sydney'];
const d = (open, close, tz = NY) => presence({ open, close, tz }).days;

/** Run fn with the process (device) zone set to tz; the farm zone stays explicit. */
function inProcessZone(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try { return fn(); } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; }
}

afterEach(() => { _resetTimeModule(); _resetMetricsMemo(); });

describe('brief §8 fixtures (farm zone America/New_York), identical in every device zone', () => {
  const fixtures = () => ({
    F1: d({ date: '2026-03-04', time: null }, { date: '2026-03-09', time: null }),
    F2: d({ date: '2026-03-04', time: '08:00' }, { date: '2026-03-09', time: '14:00' }),
    F3: d({ date: '2026-10-30', time: null }, { date: '2026-11-03', time: null }),
    F4: d({ date: '2026-03-04', time: '18:00' }, { date: '2026-03-06', time: '14:00' }),
    F5: presence({ open: { date: '2026-03-04', time: null }, through: '2026-03-09', tz: NY }).days,
    F6: d({ date: '2026-03-04', time: null }, { date: '2026-03-04', time: null }),
    F7: dayFraction('2026-03-09', localDayStartMs('2026-03-09', { tz: NY }), localInstantMs('2026-03-09', null, { tz: NY }), { tz: NY }),
    F8: d({ date: '2026-03-08', time: '00:00' }, { date: '2026-03-09', time: '00:00' }),
    dstSpring: localHoursInDay('2026-03-08', { tz: NY }),
    dstFall: localHoursInDay('2026-11-01', { tz: NY }),
    addDaysEast: addDays('2026-03-31', 1),
    addDaysBack: addDays('2026-03-01', -1),
  });
  const expected = {
    F1: 5, F2: 5.25, F3: 4, F4: 1.8333, F5: 5.5, F6: 0, F7: 0.5, F8: 1,
    dstSpring: 23, dstFall: 25, addDaysEast: '2026-04-01', addDaysBack: '2026-02-28',
  };
  for (const zone of ZONES) {
    it('device zone ' + zone, () => {
      const got = inProcessZone(zone, fixtures);
      for (const [k, v] of Object.entries(expected)) {
        if (typeof v === 'number') expect(got[k], k).toBeCloseTo(v, 4);
        else expect(got[k], k).toBe(v);
      }
    });
  }
  it('G-3 F1 figure: 5.0 days × 19.58 lb/day ≈ 97.9 lb', () => {
    expect(19.58 * expected.F1).toBeCloseTo(97.9, 1);
  });
});

describe('DEFAULT_UNTIMED_TIME', () => {
  it('is noon, and a missing clock equals an explicit 12:00 everywhere it is read', () => {
    expect(DEFAULT_UNTIMED_TIME).toBe('12:00');
    expect(localInstantMs('2026-06-01', null, { tz: NY })).toBe(localInstantMs('2026-06-01', '12:00', { tz: NY }));
    expect(localInstantMs('2026-06-01', '', { tz: NY })).toBe(localInstantMs('2026-06-01', '12:00', { tz: NY }));
    expect(rowInstant('2026-06-01', null)).toBe(rowInstant('2026-06-01', '12:00'));
  });
});

describe('zone plumbing', () => {
  it('farmZone flags an unset or invalid farm zone and falls back to the device zone', () => {
    expect(farmZone({ timezone: NY }, 'UTC')).toMatchObject({ tz: NY, known: true });
    const unset = farmZone({ timezone: null }, 'Europe/Berlin');
    expect(unset.tz).toBe('Europe/Berlin');
    expect(unset.known).toBe(false);
    expect(unset.flags).toContain('farm-timezone-not-set');
  });

  it('a farm switch changes the default zone and the epoch (memo keys bust)', () => {
    setDefaultZone('Australia/Sydney');
    const e1 = zoneEpochValue();
    const sydney = localDayStartMs('2026-06-01');
    expect(setDefaultZone(NY)).toBe(true);
    expect(getDefaultZone()).toBe(NY);
    expect(zoneEpochValue()).not.toBe(e1);
    expect(localDayStartMs('2026-06-01')).not.toBe(sydney);
    expect(setDefaultZone(NY)).toBe(false);
  });

  it('withZone is synchronous: two interleaved requests with different zones do not leak', async () => {
    setDefaultZone('UTC');
    const request = async (tz, out) => {
      for (let i = 0; i < 3; i += 1) {
        out.push(withZone(tz, () => [activeZone(), localDayStartMs('2026-06-01')]));
        await Promise.resolve();
      }
    };
    const a = [];
    const b = [];
    await Promise.all([request('Europe/Berlin', a), request('Australia/Sydney', b)]);
    expect(a.every(([tz, ms]) => tz === 'Europe/Berlin' && ms === localDayStartMs('2026-06-01', { tz: 'Europe/Berlin' }))).toBe(true);
    expect(b.every(([tz, ms]) => tz === 'Australia/Sydney' && ms === localDayStartMs('2026-06-01', { tz: 'Australia/Sydney' }))).toBe(true);
    expect(activeZone()).toBe('UTC');
    expect(() => withZone(NY, () => { throw new Error('boom'); })).toThrow('boom');
    expect(activeZone()).toBe('UTC');
    expect(() => withZone(NY, async () => 1)).toThrow(TypeError);
    expect(activeZone()).toBe('UTC');
  });
});

describe('open-day feed clamp (allocation only; presence stays at the open)', () => {
  const L1 = loc('L1');
  const HAY_DM = 425;
  const run = (mutate) => {
    const spec = closedBaleEvent();
    mutate(spec);
    const ctx = ctxOf({ locations: [L1], ...spec });
    return { m: computeLocationMetrics(L1, ctx), a: eventAllocationForMetrics(spec.events[0], ctx) };
  };

  it('2 bales at 08:00, untimed open: 425 kg allocated, presence starts 12:00 (half day)', () => {
    const { m, a } = run(() => {});
    expect(m.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
    expect(a.byDate.get('2026-10-01').frac).toBeCloseTo(0.5, 9);
    expect(feedAllocationStamp({ date: '2026-10-01', time: '08:00' }, '2026-10-01', null)).toBe(rowInstant('2026-10-01', '12:00'));
  });

  it('timed open 14:00 with a 09:00 delivery: clamped to 14:00, hay kept', () => {
    const { m, a } = run((spec) => {
      spec.paddockWindows[0].timeOpened = '14:00';
      spec.groupWindows[0].timeJoined = '14:00';
      spec.feedEntries[0].time = '09:00';
    });
    expect(feedAllocationStamp({ date: '2026-10-01', time: '09:00' }, '2026-10-01', '14:00')).toBe(rowInstant('2026-10-01', '14:00'));
    expect(m.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
    expect(a.byDate.get('2026-10-01').frac).toBeCloseTo(10 / 24, 9);
  });

  it('a delivery after the open is unchanged', () => {
    expect(feedAllocationStamp({ date: '2026-10-01', time: '15:00' }, '2026-10-01', '14:00')).toBe(rowInstant('2026-10-01', '15:00'));
    expect(feedAllocationStamp({ date: '2026-10-02', time: '06:00' }, '2026-10-01', '14:00')).toBe(rowInstant('2026-10-02', '06:00'));
    const { m } = run((spec) => { spec.feedEntries[0].time = '15:00'; });
    expect(m.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
  });

  it('untimed delivery with an untimed open: equal at noon and counted', () => {
    expect(feedAllocationStamp({ date: '2026-10-01', time: null }, '2026-10-01', null)).toBe(rowInstant('2026-10-01', null));
    const { m } = run((spec) => { spec.feedEntries[0].time = null; });
    expect(m.storedFeedDmiKg).toBeCloseTo(HAY_DM, 6);
  });
});
