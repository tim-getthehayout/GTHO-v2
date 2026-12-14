import { describe, it, expect } from 'vitest';
import { groupWindowsDailyDemand, groupWindowsDailyDmiKg, groupWindowsDailyRateKg } from '../../../src/calcs/window-helpers.js';
import { needOnDate } from '../../../src/calcs/stored-feed-plan.js';
import { localInstantMs } from '../../../src/calcs/primitives/time.js';
import { _expectedDemand } from '../../../src/calcs/feed-check-plausibility.js';

// Part B pins: group-level hours in demand (rulings 2, 3, 4, 5, 13). 10 head × 500 kg × 2.5 % = 125 kg/day.
const KG = 125;
const gw = (o) => ({ id: o.id || 'gw', eventId: 'ev', groupId: o.groupId || 'g', headCount: 10, avgWeightKg: 500, dateLeft: null, ...o });
const ev = (o = {}) => ({ id: 'ev', dateIn: '2026-11-11', dateOut: null, timeOut: null, ...o });
const amount = (dt, groupWindows, events, extra = {}) => groupWindowsDailyDmiKg(dt, { groupWindows, events, ...extra });

describe('part B: a group\'s day amount is kg × its own hours that day', () => {
  it('untimed first day of the event is half a day, never a quarter (ruling 2)', () => {
    expect(amount('2026-11-11', [gw({ dateJoined: '2026-11-11' })], [ev()])).toBeCloseTo(0.5 * KG, 9);
    expect(amount('2026-11-12', [gw({ dateJoined: '2026-11-11' })], [ev()])).toBeCloseTo(KG, 9);
  });
  it('an untimed close day counts to noon once (ruling 2)', () => {
    const events = [ev({ dateOut: '2026-11-15' })];
    expect(amount('2026-11-15', [gw({ dateJoined: '2026-11-11', timeJoined: '00:00' })], events)).toBeCloseTo(0.5 * KG, 9);
    expect(amount('2026-11-16', [gw({ dateJoined: '2026-11-11', timeJoined: '00:00' })], events)).toBe(0);
  });
  it('a group joining at 18:00 on the event\'s third day gives 0.25 × kg once', () => {
    expect(amount('2026-11-13', [gw({ dateJoined: '2026-11-13', timeJoined: '18:00' })], [ev()])).toBeCloseTo(0.25 * KG, 9);
  });
  it('a 14:00 join inside an event span that opened at 08:00 gives 10/24, not 10/24 × 16/24', () => {
    const clip = { startMs: localInstantMs('2026-11-11', '08:00'), endMs: Infinity };
    expect(amount('2026-11-11', [gw({ dateJoined: '2026-11-11', timeJoined: '14:00' })], [ev()], { clip })).toBeCloseTo(KG * 10 / 24, 9);
  });
  it('close day: a group\'s own earlier timed timeLeft wins over the event close (ruling 3)', () => {
    const events = [ev({ dateOut: '2026-11-15', timeOut: '16:00' })];
    const early = gw({ dateJoined: '2026-11-11', timeJoined: '00:00', dateLeft: '2026-11-15', timeLeft: '10:00' });
    expect(amount('2026-11-15', [early], events)).toBeCloseTo(KG * 10 / 24, 9);
    const untimed = gw({ dateJoined: '2026-11-11', timeJoined: '00:00', dateLeft: '2026-11-15' });
    expect(amount('2026-11-15', [untimed], events)).toBeCloseTo(KG * 16 / 24, 9);
  });
  it('the close day is counted on its own date, with no day-after shift (ruling 3)', () => {
    const events = [ev({ dateOut: '2026-11-15', timeOut: '06:00' })];
    const w = gw({ dateJoined: '2026-11-11', timeJoined: '00:00', dateLeft: '2026-11-15' });
    expect(amount('2026-11-15', [w], events)).toBeCloseTo(KG * 6 / 24, 9);
    expect(amount('2026-11-14', [w], events)).toBeCloseTo(KG, 9);
  });
  it('a mid-event leave counts to its leave instant; an untimed handoff sums to one day (ruling 4)', () => {
    const events = [ev(), { id: 'ev2', dateIn: '2026-11-14', dateOut: null }];
    const a = gw({ id: 'a', dateJoined: '2026-11-11', timeJoined: '00:00', dateLeft: '2026-11-14' });
    const b = { ...gw({ id: 'b', dateJoined: '2026-11-14' }), eventId: 'ev2' };
    expect(amount('2026-11-14', [a], events)).toBeCloseTo(0.5 * KG, 9);
    expect(amount('2026-11-14', [a, b], events)).toBeCloseTo(KG, 9);
    const timed = gw({ id: 'a', dateJoined: '2026-11-11', timeJoined: '00:00', dateLeft: '2026-11-14', timeLeft: '06:00' });
    expect(amount('2026-11-14', [timed], events)).toBeCloseTo(KG * 6 / 24, 9);
  });
  it('rows carry the full-day rate (kg) and the day amount (need = kg × fraction) (ruling 13)', () => {
    const opts = { groupWindows: [gw({ dateJoined: '2026-11-13', timeJoined: '18:00' })], events: [ev()] };
    const [row] = groupWindowsDailyDemand('2026-11-13', opts);
    expect(row.kg).toBeCloseTo(KG, 9);
    expect(row.fraction).toBeCloseTo(0.25, 9);
    expect(row.need).toBeCloseTo(row.kg * row.fraction, 9);
    expect(groupWindowsDailyRateKg('2026-11-13', opts)).toBeCloseTo(KG, 9);
  });
});

describe('part B: future days use the herd present at the end of today at full-day kg (ruling 5)', () => {
  const events = [ev(), { id: 'ev2', dateIn: '2026-11-14', dateOut: null }];
  it('a group that joined today at 18:00 counts in full tomorrow; today is its hours', () => {
    const demandOpts = { groupWindows: [{ ...gw({ dateJoined: '2026-11-14', timeJoined: '18:00' }), eventId: 'ev2' }], events };
    expect(needOnDate('2026-11-14', { today: '2026-11-14', demandOpts })).toBeCloseTo(0.25 * KG, 9);
    expect(needOnDate('2026-11-15', { today: '2026-11-14', demandOpts })).toBeCloseTo(KG, 9);
  });
  it('a group that left today counts none tomorrow', () => {
    const demandOpts = { groupWindows: [gw({ dateJoined: '2026-11-11', timeJoined: '00:00', dateLeft: '2026-11-14', timeLeft: '06:00' })], events };
    expect(needOnDate('2026-11-14', { today: '2026-11-14', demandOpts })).toBeCloseTo(KG * 6 / 24, 9);
    expect(needOnDate('2026-11-15', { today: '2026-11-14', demandOpts })).toBe(0);
  });
});

describe('part B: plausibility uses each group\'s interval overlap, never need × another fraction (ruling 13)', () => {
  it('a group that joined at 14:00 counts from 14:00 inside a 12:00-24:00 check interval', () => {
    const demand = { groupWindows: [gw({ dateJoined: '2026-11-13', timeJoined: '14:00' })], events: [ev()] };
    const from = localInstantMs('2026-11-13', '12:00');
    const to = localInstantMs('2026-11-14', '00:00');
    const r = _expectedDemand(from, to, demand);
    expect(r.skip).toBe(false);
    // kg × 10 h ÷ 24 h over 12 h ÷ 24 h of presence days = kg × 10 / 12.
    expect(r.expected).toBeCloseTo(KG * 10 / 12, 6);
  });
  it('second pin (review M04): a part-day join over a multi-day interval uses kg, not need (need would read 0.78 × kg)', () => {
    const demand = { groupWindows: [gw({ dateJoined: '2026-11-13', timeJoined: '18:00' })], events: [ev()] };
    const from = localInstantMs('2026-11-13', '12:00');
    const to = localInstantMs('2026-11-15', '12:00');
    const r = _expectedDemand(from, to, demand);
    expect(r.skip).toBe(false);
    // kg × (6/24 + 1 + 12/24) over 2 presence days = 0.875 × kg; need × overlap would give 0.78125 × kg.
    expect(r.expected).toBeCloseTo(KG * 0.875, 6);
    // Untimed first day (half a day): a whole-day interval expects kg × 12/24, not need × 12/24.
    const half = _expectedDemand(localInstantMs('2026-11-11', '00:00'), localInstantMs('2026-11-12', '00:00'),
      { groupWindows: [gw({ dateJoined: '2026-11-11' })], events: [ev()] });
    expect(half.expected).toBeCloseTo(KG * 0.5, 6);
  });
});
