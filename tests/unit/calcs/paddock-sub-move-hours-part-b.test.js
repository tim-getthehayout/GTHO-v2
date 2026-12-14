import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import {
  paddockWindowSpanOnDate, paddockWindowDayFractions, paddockWindowDayShares, paddockWindowsWithHoursOnDate,
} from '../../../src/calcs/primitives/windows.js';
import { openPaddockWindowsOnDate, baleGrazedDays } from '../../../src/calcs/location-type.js';
import { acreShareAmong } from '../../../src/calcs/f1-close-allocation.js';
import { acreShareInPool } from '../../../src/features/events/rotation-calendar/location-metrics.js';

// Part B pins: paddock sub-move days by hours (ruling 6; set 2 B2, B3, B5, A5). Dates avoid DST except the DST pins.
const D = '2026-10-14';
const pw = (o) => ({ eventId: 'ev', areaPct: 100, dateClosed: null, ...o });
const old14 = pw({ id: 'old', locationId: 'A', dateOpened: '2026-10-10', dateClosed: D, timeClosed: '14:00' });
const new14 = pw({ id: 'new', locationId: 'B', dateOpened: D, timeOpened: '14:00' });
const locs = new Map([['A', { id: 'A', areaHectares: 2 }], ['B', { id: 'B', areaHectares: 2 }], ['C', { id: 'C', areaHectares: 6 }]]);
const area = p => locs.get(p.locationId).areaHectares * (p.areaPct / 100);
const sum = m => [...m.values()].reduce((s, v) => s + v, 0);

describe('ruling 6: hours per strip, then area share', () => {
  it('a 14:00 sub-move gives the old strip 14/24 and the new strip 10/24', () => {
    const f = paddockWindowDayFractions([old14, new14], D, area);
    expect(f.get(old14)).toBeCloseTo(14 / 24, 9);
    expect(f.get(new14)).toBeCloseTo(10 / 24, 9);
    expect(sum(f)).toBeCloseTo(1, 9);
  });
  it('an untimed sub-move is 0.5 / 0.5', () => {
    const a = pw({ id: 'a', locationId: 'A', dateOpened: '2026-10-10', dateClosed: D });
    const b = pw({ id: 'b', locationId: 'B', dateOpened: D });
    const s = paddockWindowDayShares([a, b], D, area);
    expect(s.get(a)).toBeCloseTo(0.5, 9);
    expect(s.get(b)).toBeCloseTo(0.5, 9);
  });
  it('two overlapping strips split their shared hours by area share', () => {
    const c = pw({ id: 'c', locationId: 'C', dateOpened: '2026-10-10' }); // open all day, 6 ha
    const f = paddockWindowDayFractions([old14, new14, c], D, area);
    // 00-14: A 2 ha + C 6 ha; 14-24: B 2 ha + C 6 ha.
    expect(f.get(old14)).toBeCloseTo((14 / 24) * 0.25, 9);
    expect(f.get(new14)).toBeCloseTo((10 / 24) * 0.25, 9);
    expect(f.get(c)).toBeCloseTo(0.75, 9);
    expect(sum(f)).toBeCloseTo(1, 9);
  });
  it('strip fractions sum to the event fraction on the day (timed and untimed, event open at 08:00)', () => {
    const first = pw({ id: 'f', locationId: 'A', dateOpened: D, timeOpened: '08:00', dateClosed: D, timeClosed: '15:00' });
    const next = pw({ id: 'n', locationId: 'B', dateOpened: D, timeOpened: '15:00' });
    expect(sum(paddockWindowDayFractions([first, next], D, area))).toBeCloseTo(16 / 24, 9);
    const u1 = pw({ id: 'u1', locationId: 'A', dateOpened: '2026-10-10', dateClosed: D });
    const u2 = pw({ id: 'u2', locationId: 'B', dateOpened: D });
    expect(sum(paddockWindowDayFractions([u1, u2], D, area))).toBeCloseTo(1, 9);
  });
  it('spring-forward and fall-back days (23 h, 25 h in DST zones) still sum to 1.0', () => {
    for (const day of ['2026-03-08', '2026-11-01', '2026-03-29', '2026-10-25', '2026-04-05', '2026-10-04']) {
      const a = pw({ id: 'a', locationId: 'A', dateOpened: '2026-01-01', dateClosed: day, timeClosed: '14:00' });
      const b = pw({ id: 'b', locationId: 'B', dateOpened: day, timeOpened: '14:00' });
      expect(sum(paddockWindowDayFractions([a, b], day, area))).toBeCloseTo(1, 9);
    }
  });
  it('a strip opened and closed at the same instant has 0 h and is not present', () => {
    const same = pw({ id: 's', locationId: 'A', dateOpened: D, dateClosed: D });
    expect(paddockWindowSpanOnDate(same, D)).toBeNull();
    expect(paddockWindowDayFractions([same, new14], D, area).has(same)).toBe(false);
  });
  it('on the event close date the strips end at the event close; an untimed close there is the event close', () => {
    const a = pw({ id: 'a', locationId: 'A', dateOpened: '2026-10-10', dateClosed: D });
    const span = paddockWindowSpanOnDate(a, D, { dateOut: D, closeTime: '16:00' });
    expect((span.endMs - span.startMs) / 3.6e6).toBeCloseTo(16, 9);
  });
});


describe('set 2, B2: day counts keep the date meaning; only amounts follow hours', () => {
  const opts = { windowStart: '2026-10-01', windowEnd: '2026-10-31', today: '2026-10-31' };
  it('openPaddockWindowsOnDate is unchanged (close exclusive); the hours selection adds the old strip', () => {
    expect(openPaddockWindowsOnDate([old14, new14], { eventId: 'ev', date: D }).map(p => p.id)).toEqual(['new']);
    expect(paddockWindowsWithHoursOnDate([old14, new14], { eventId: 'ev', date: D }).map(p => p.id)).toEqual(['old', 'new']);
  });
  it('baleGrazedDays does not count a sub-move close day (timed 14:00 or untimed)', () => {
    const timed = pw({ id: 't', locationId: 'A', noPasture: true, dateOpened: '2026-10-12', dateClosed: D, timeClosed: '14:00' });
    const untimed = pw({ id: 'u', locationId: 'A', noPasture: true, dateOpened: '2026-10-12', dateClosed: D });
    expect([...baleGrazedDays([timed], 'A', opts)]).toEqual(['2026-10-12', '2026-10-13']);
    expect([...baleGrazedDays([untimed], 'A', opts)]).toEqual(['2026-10-12', '2026-10-13']);
  });
});

describe('set 2, B3: Down East edge cases', () => {
  it('a strip that closes before it opens on the same day (a082 6fb3 shape) has 0 h and leaves the share denominator', () => {
    const odd = pw({ id: 'odd', locationId: 'C', dateOpened: D, dateClosed: D, timeClosed: '09:00' }); // opens noon, closes 09:00
    expect(paddockWindowSpanOnDate(odd, D)).toBeNull();
    expect(paddockWindowsWithHoursOnDate([odd, old14, new14], { date: D }).map(p => p.id)).toEqual(['old', 'new']);
    const s = paddockWindowDayShares([odd, old14, new14], D, area);
    expect(s.get(odd)).toBe(0);
    expect(s.get(old14) + s.get(new14)).toBeCloseTo(1, 12);
  });
  it('a strip whose dateClosed is after the event close (a082 87a5 shape) is clamped to the event close', () => {
    const late = pw({ id: 'late', locationId: 'A', dateOpened: '2026-10-10', dateClosed: '2026-10-15' });
    const span = paddockWindowSpanOnDate(late, D, { dateOut: D, closeTime: '09:00' });
    expect((span.endMs - span.startMs) / (60 * 60 * 1000)).toBeCloseTo(9, 9);
  });
});

describe('step 3 timing: the no-sub-move fast path gives the same shares as the hour split', () => {
  // The slow path, written out: normalise paddockWindowDayFractions (what the fast path skips).
  const slow = (pool, date, opts = {}) => {
    const fr = paddockWindowDayFractions(pool, date, area, opts);
    let total = 0;
    for (const v of fr.values()) total += v;
    const out = new Map();
    if (total > 0) { for (const q of pool) out.set(q, (fr.get(q) || 0) / total); return out; }
    const ws = pool.map(q => area(q));
    const sw = ws.reduce((a, b) => a + b, 0);
    pool.forEach((q, i) => out.set(q, sw > 0 ? ws[i] / sw : 1 / Math.max(1, pool.length)));
    return out;
  };
  const same = (a, b) => { expect([...a.keys()]).toEqual([...b.keys()]); for (const [k, v] of a) expect(b.get(k)).toBeCloseTo(v, 12); };
  const A = pw({ id: 'A', locationId: 'A', dateOpened: '2026-10-10' });
  const C = pw({ id: 'C', locationId: 'C', dateOpened: '2026-10-11', areaPct: 50 });

  it('strips open all day: fast path = hour split, and = the area share', () => {
    const pool = [A, C];
    const fast = paddockWindowDayShares(pool, D, area);
    same(fast, slow(pool, D));
    expect(fast.get(A)).toBeCloseTo(2 / 5, 12);   // 2 ha vs 6 ha x 50 %
    expect(fast.get(C)).toBeCloseTo(3 / 5, 12);
  });
  it('a single strip open all day: 1', () => {
    same(paddockWindowDayShares([A], D, area), slow([A], D));
    expect(paddockWindowDayShares([A], D, area).get(A)).toBe(1);
  });
  it('sub-move day and event close day do not take the fast path, and still match the hour split', () => {
    same(paddockWindowDayShares([old14, new14], D, area), slow([old14, new14], D));
    expect(paddockWindowDayShares([old14, new14], D, area).get(old14)).toBeCloseTo(14 / 24, 12);
    const opts = { dateOut: D, closeTime: '09:00' };
    same(paddockWindowDayShares([A, C], D, area, opts), slow([A, C], D, opts));
  });
});

describe('set 2, B5: one strip share for NPK, AUD and pasture DMI', () => {
  it('Locations (NPK / AUD), MAP hay and the F1 day share agree on a sub-move day', () => {
    const day = { date: D, dateOut: null, closeTime: null };
    const shares = paddockWindowDayShares([old14, new14], D, area);
    expect(acreShareInPool([old14, new14], 'A', locs, day)).toBeCloseTo(shares.get(old14), 12);
    expect(acreShareAmong([old14, new14], 'A', locs, day)).toBeCloseTo(shares.get(old14), 12);
    expect(acreShareInPool([old14, new14], 'B', locs, day)).toBeCloseTo(10 / 24, 12);
  });
});

describe('set 2, A5: the test-only plausibility export stays out of src', () => {
  it('nothing in src imports _expectedDemand', () => {
    const out = execSync('git grep -n "_expectedDemand" -- src', { encoding: 'utf8', cwd: process.cwd() }).trim().split('\n');
    expect(out.every(l => l.startsWith('src/calcs/feed-check-plausibility.js'))).toBe(true);
  });
});
