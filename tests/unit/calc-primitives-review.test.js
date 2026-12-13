/**
 * Design review of the shared time core (Dec 13, 9:58 AM): the S6 close order,
 * the one untimed-clock constant, presence-day helpers, the store re-syncing
 * the farm zone, and the noon close-reading mechanism behind a moved
 * per-day stored-feed figure.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  resolveEventCloseTime, resolveEventCloseMs, feedAllocationStamp, eventPresenceDays,
} from '../../src/calcs/primitives/windows.js';
import {
  localInstantMs, presence, presenceDaysBetween, addPresenceDays, getDefaultZone, localDayStartMs,
  untimedClock, _setUntimedClockForTests, _resetTimeModule, DEFAULT_UNTIMED_TIME,
} from '../../src/calcs/primitives/time.js';
import { rowInstant } from '../../src/utils/date-utils.js';
import { memoByStoreVersion, _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { add, update, _reset } from '../../src/data/store.js';
import { eventAllocationForMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { loc, event, pw, gw, bales, ctxOf, BALE_DM_KG } from '../fixtures/bale-grazed-533.js';

afterEach(() => { _setUntimedClockForTests(null); _resetTimeModule(); _resetMetricsMemo(); });

describe('S6: event.timeOut is read first', () => {
  const ctx = {
    groupWindows: [{ id: 'g', eventId: 'e', dateLeft: '2026-05-10', timeLeft: '18:00' }],
    paddockWindows: [{ id: 'p', eventId: 'e', dateClosed: '2026-05-10', timeClosed: '20:00' }],
  };
  it('timeOut 08:00 beats a later group timeLeft and a later paddock timeClosed', () => {
    expect(resolveEventCloseTime('e', '2026-05-10', '08:00', ctx)).toBe('08:00');
    expect(resolveEventCloseMs('e', '2026-05-10', '08:00', ctx, { tz: 'UTC' })).toBe(localInstantMs('2026-05-10', '08:00', { tz: 'UTC' }));
  });
  it('without timeOut the latest group timeLeft wins, then the paddock', () => {
    expect(resolveEventCloseTime('e', '2026-05-10', null, ctx)).toBe('18:00');
    expect(resolveEventCloseTime('e', '2026-05-10', null, { paddockWindows: ctx.paddockWindows })).toBe('20:00');
  });
  it('eventPresenceDays closes at timeOut, not the later window times', () => {
    const d = eventPresenceDays({ id: 'e', dateOut: '2026-05-10', timeOut: '06:00' }, { date: '2026-05-09', time: '06:00' }, { ...ctx, tz: 'UTC' });
    expect(d).toBeCloseTo(1, 9);
  });
});

describe('spec §6.4: one untimed constant moves every path', () => {
  it('duration, ordering and the open-day clamp all follow the one clock', () => {
    expect(untimedClock()).toBe(DEFAULT_UNTIMED_TIME);
    const before = {
      days: presence({ open: { date: '2026-04-01' }, close: { date: '2026-04-02', time: '00:00' }, tz: 'UTC' }).days,
      stamp: rowInstant('2026-04-01', null),
      clamp: feedAllocationStamp({ date: '2026-04-01', time: '08:00' }, '2026-04-01', null),
    };
    expect(before.days).toBeCloseTo(0.5, 9);
    expect(before.clamp).toBe(rowInstant('2026-04-01', '12:00'));
    _setUntimedClockForTests('06:00');
    const after = {
      days: presence({ open: { date: '2026-04-01' }, close: { date: '2026-04-02', time: '00:00' }, tz: 'UTC' }).days,
      stamp: rowInstant('2026-04-01', null),
      clamp: feedAllocationStamp({ date: '2026-04-01', time: '08:00' }, '2026-04-01', null),
      closeMs: resolveEventCloseMs('e', '2026-04-01', null, {}, { tz: 'UTC' }),
    };
    expect(after.days).toBeCloseTo(0.75, 9);
    expect(after.stamp).toBe(rowInstant('2026-04-01', '06:00'));
    expect(after.stamp < rowInstant('2026-04-01', '07:00')).toBe(true);
    // 08:00 is now after the 06:00 open, so the clamp no longer lifts it.
    expect(after.clamp).toBe(rowInstant('2026-04-01', '08:00'));
    expect(after.closeMs).toBe(localInstantMs('2026-04-01', '06:00', { tz: 'UTC' }));
  });
});

describe('presence-day helpers (DST days at their own length)', () => {
  const tz = 'America/New_York';
  it('presenceDaysBetween counts the 23-hour spring-forward day as 1', () => {
    expect(presenceDaysBetween(localDayStartMs('2026-03-08', { tz }), localDayStartMs('2026-03-09', { tz }), { tz })).toBeCloseTo(1, 9);
  });
  it('addPresenceDays walks local days, not 24-hour blocks', () => {
    const start = localInstantMs('2026-03-07', '12:00', { tz });
    expect(addPresenceDays(start, 2, { tz })).toBe(localInstantMs('2026-03-09', '12:00', { tz }));
    expect(addPresenceDays(start, 0, { tz })).toBe(start);
    const back = addPresenceDays(start, 1.25, { tz });
    expect(presenceDaysBetween(start, back, { tz })).toBeCloseTo(1.25, 9);
  });
});

describe('ruling 13: the store re-syncs the farm zone and drops the memo', () => {
  beforeEach(() => { localStorage.clear(); _reset(); _resetTimeModule(); _resetMetricsMemo(); });
  it('changing the active operation timezone re-syncs the zone and recomputes a memoised metric', () => {
    const ok = () => ({ valid: true, errors: [] });
    const sb = (r) => ({ ...r });
    add('operations', { id: 'op1', name: 'Farm', timezone: 'America/New_York' }, ok, sb, 'operations');
    expect(getDefaultZone()).toBe('America/New_York');
    let runs = 0;
    const metric = () => memoByStoreVersion('day-start', () => { runs += 1; return localDayStartMs('2026-06-01'); });
    const ny = metric();
    expect(metric()).toBe(ny);
    expect(runs).toBe(1);
    update('operations', 'op1', { timezone: 'Australia/Sydney' }, ok, sb, 'operations');
    expect(getDefaultZone()).toBe('Australia/Sydney');
    const syd = metric();
    expect(runs).toBe(2);
    expect(syd).toBe(localDayStartMs('2026-06-01', { tz: 'Australia/Sydney' }));
    expect(syd).not.toBe(ny);
  });
});

describe('noon close reading: the close half-day gets its hay (per-day move only)', () => {
  // An untimed event with an untimed close reading holding 1 bale. The reading
  // is read at noon on the close day, so the close day's half (00:00-12:00)
  // eats hay; at 00:00 it ate none. The event total does not change.
  const L1 = loc('L1');
  const ctx = () => ctxOf({
    locations: [L1],
    events: [event('ev1', '2026-10-05')],
    paddockWindows: [pw('pw1', 'ev1', 'L1', '2026-10-01', '2026-10-05')],
    groupWindows: [gw('gw1', 'ev1', '2026-10-01', '2026-10-05')],
    feedEntries: [bales('ev1', 'L1', '2026-10-01', 4)],
    checks: [{
      feedChecks: [{ id: 'fc2', eventId: 'ev1', date: '2026-10-05', time: null, isCloseReading: true }],
      feedCheckItems: [{ id: 'i2', feedCheckId: 'fc2', locationId: 'L1', feedTypeId: 'hay', remainingQuantity: 1, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85 }],
    }],
  });
  it('the close day carries hay and the total is the 3 bales eaten', () => {
    const c = ctx();
    const a = eventAllocationForMetrics(c.events[0], c);
    const day = a.byDate.get('2026-10-05');
    expect(day.frac).toBeCloseTo(0.5, 9);
    const hayOf = (d) => Number(d.hay ?? 0);
    expect(hayOf(day)).toBeGreaterThan(0);
    let total = 0;
    for (const d of a.byDate.values()) total += hayOf(d);
    expect(total).toBeCloseTo(3 * BALE_DM_KG, 6);
    // Spread over 4 presence days (half, 3 full, half): the close half gets 1/8.
    expect(hayOf(day)).toBeCloseTo(3 * BALE_DM_KG / 8, 6);
  });
});

describe('first-delivery anchor: a reading before the open is before the anchor', () => {
  // Timed open Oct 1 14:00, empty pool, first delivery Oct 2 16:00 (after the
  // open, so the pool starts at that delivery: Oct 1 eats no hay). A reading
  // at 10:00 on the open day, before the open, holding 2 bales is still a
  // reading before the anchor, so the anchor is dropped and hay runs from the
  // open. (This was the open-day clamp's only job here; it is removed as dead
  // code because a pre-open reading is always before an after-open anchor.)
  const mk = (pre) => ctxOf({
    locations: [loc('L1')], events: [event('ev1', '2026-10-05')],
    paddockWindows: [pw('pw1', 'ev1', 'L1', '2026-10-01', '2026-10-05', { timeOpened: '14:00' })],
    groupWindows: [gw('gw1', 'ev1', '2026-10-01', '2026-10-05')],
    feedEntries: [bales('ev1', 'L1', '2026-10-02', 4, { time: '16:00' })],
    checks: [
      ...(pre ? [{ feedChecks: [{ id: 'fc0', eventId: 'ev1', date: '2026-10-01', time: pre, isCloseReading: false }],
        feedCheckItems: [{ id: 'i0', feedCheckId: 'fc0', locationId: 'L1', feedTypeId: 'hay', remainingQuantity: 2, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85 }] }] : []),
      { feedChecks: [{ id: 'fc2', eventId: 'ev1', date: '2026-10-05', time: '12:00', isCloseReading: true }],
        feedCheckItems: [{ id: 'i2', feedCheckId: 'fc2', locationId: 'L1', feedTypeId: 'hay', remainingQuantity: 0, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85 }] },
    ],
  });
  const openDayHay = (pre) => {
    const c = mk(pre);
    return Number(eventAllocationForMetrics(c.events[0], c).byDate.get('2026-10-01').hay || 0);
  };
  it('no reading: the anchor holds and the open day eats no hay', () => {
    expect(openDayHay(null)).toBe(0);
  });
  it('a 10:00 reading before the 14:00 open drops the anchor: the open day eats hay', () => {
    expect(openDayHay('10:00')).toBeGreaterThan(0);
  });
});
