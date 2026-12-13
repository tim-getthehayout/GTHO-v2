import { describe, it, expect } from 'vitest';
import {
  paddockWindowSpanOnDate, paddockWindowDayFractions, paddockWindowDayShares,
} from '../../../src/calcs/primitives/windows.js';

// Part B pins: the paddock-window span and strip split by hours (ruling 6). Dates avoid DST except the DST pins.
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
