/** @file #655 (OI-0295 R7): measured run-out projection. Rate = OI-0280 hay eaten
 * per day; residual = latest check; later deliveries are added at their own
 * time. Shown only on stored-only events whose checks run > 10 % off target.
 * Brief: session_briefs/FEED_BARS_MEASURED_CONSUMPTION_2026-12-06.md §9.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { computeEventDmiActual, projectMeasuredRunout } from '../../../src/calcs/event-dmi-actual.js';
import { measuredRunoutText, formatRunoutDate } from '../../../src/features/events/measured-runout-line.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import en from '../../../src/i18n/locales/en.json';
import { J33_EVT, J33_LB, J33_LOC, j33Ctx } from '../helpers/j3-3-655-fixture.js';

beforeAll(() => setLocale('en', en));

const LB = J33_LB;
const BALE_DM = 272.16 * 0.9; // kg DM
const local = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

function ctxOf(overrides = {}) {
  const { date: _date, ...ctx } = j33Ctx('2026-12-06', overrides);
  return ctx;
}
function run(overrides = {}, now = local(2026, 12, 6, 8, 30), today = '2026-12-06') {
  const ctx = ctxOf(overrides);
  const actual = computeEventDmiActual(ctx, { today });
  return { ctx, actual, runout: projectMeasuredRunout(actual, ctx, { now }) };
}

describe('J3-3 (acceptance 12)', () => {
  it('OI-0280 gives about 1,997 lb/day against 1,089 target; run-out is about Sun Dec 6', () => {
    const { actual, runout } = run();
    expect(actual).toMatchObject({ show: true, kind: 'stored', amber: true });
    expect(Math.round(actual.hayKgPerDay * LB)).toBeGreaterThanOrEqual(1990);
    expect(Math.round(actual.hayKgPerDay * LB)).toBeLessThanOrEqual(2005);
    expect(runout.show).toBe(true);
    expect(Math.round(runout.overPct)).toBe(83);
    expect(formatRunoutDate(runout.runOutAt)).toBe('Sun Dec 6');
    // 4.64 bales at 2:19 PM plus the 3:00 PM bale at the measured rate.
    const resid = 4.64 * BALE_DM;
    const perMs = actual.hayKgPerDay / 86400000;
    const t0 = local(2026, 12, 4, 14, 19);
    const tDel = local(2026, 12, 4, 15, 0);
    const expected = tDel + (resid - perMs * (tDel - t0) + BALE_DM) / perMs;
    expect(runout.runOutAt.getTime()).toBeCloseTo(expected, -3);
  });

  it('on Dec 6 morning the run-out instant is already past; on Dec 4 evening it is not', () => {
    expect(run().runout.alreadyPast).toBe(true);
    const dec4 = run({}, local(2026, 12, 4, 16, 0), '2026-12-04');
    expect(dec4.runout.show).toBe(true);
    expect(dec4.runout.alreadyPast).toBe(false);
  });

  it('display text: past form, future form, no clock time, farm units', () => {
    const past = measuredRunoutText(run().runout, 'imperial');
    expect(past).toBe('Ran out about Sun Dec 6 at that rate · feed check needed');
    const future = measuredRunoutText(run({}, local(2026, 12, 4, 16, 0), '2026-12-04').runout, 'imperial');
    expect(future).toMatch(/^At the rate your last checks show \(1,99\d lb\/day, 83% over target\) the hay runs out about Sun Dec 6$/);
    const metric = measuredRunoutText(run({}, local(2026, 12, 4, 16, 0), '2026-12-04').runout, 'metric');
    expect(metric).toMatch(/^At the rate your last checks show \(90\d kg\/day, 83% over target\) the hay runs out about Sun Dec 6$/);
    expect(future).not.toMatch(/\d:\d\d|AM|PM/);
  });
});

describe('R7 show / hide', () => {
  it('hay within 10% of target: hidden (acceptance 13)', () => {
    // 100 head doubles the target to ~2,178 lb vs 1,997 measured: -8%.
    const ctx = ctxOf({ groupWindows: [{ ...j33Ctx('x').groupWindows[0], headCount: 100 }] });
    const actual = computeEventDmiActual(ctx, { today: '2026-12-06' });
    expect(actual.show).toBe(true);
    expect(actual.amber).toBe(false);
    expect(projectMeasuredRunout(actual, ctx)).toEqual({ show: false, reason: 'within_band' });
  });

  it('more than 10% under target: shown with "% under target"', () => {
    const ctx = ctxOf({ groupWindows: [{ ...j33Ctx('x').groupWindows[0], headCount: 120 }] });
    const actual = computeEventDmiActual(ctx, { today: '2026-12-06' });
    const runout = projectMeasuredRunout(actual, ctx, { now: local(2026, 12, 4, 16, 0) });
    expect(runout.show).toBe(true);
    expect(runout.overPct).toBeLessThan(-10);
    expect(measuredRunoutText(runout, 'imperial')).toContain('% under target');
  });

  it('grazing event, even far off target: hidden (acceptance 14)', () => {
    const ctx = ctxOf({
      paddockWindows: [{ ...j33Ctx('x').paddockWindows[0], noPasture: false }],
    });
    const actual = computeEventDmiActual(ctx, { today: '2026-12-06' });
    expect(actual.kind).not.toBe('stored');
    expect(projectMeasuredRunout(actual, ctx)).toEqual({ show: false, reason: 'not_stored_only' });
  });

  it('no feed check, or no stored feed: hidden', () => {
    const noCheck = ctxOf({ feedChecks: [], feedCheckItems: [] });
    expect(projectMeasuredRunout(computeEventDmiActual(noCheck, { today: '2026-12-06' }), noCheck).show).toBe(false);
    const noFeed = ctxOf({ feedEntries: [], feedChecks: [], feedCheckItems: [] });
    expect(projectMeasuredRunout(computeEventDmiActual(noFeed, { today: '2026-12-06' }), noFeed).show).toBe(false);
  });

  it('one check only (opening delivery -> check window), more than 10% off: shows (acceptance 15)', () => {
    const base = j33Ctx('x');
    const ctx = ctxOf({
      feedChecks: [base.feedChecks[0]],
      feedCheckItems: [base.feedCheckItems[0]],
      feedEntries: [base.feedEntries[0]],
    });
    const actual = computeEventDmiActual(ctx, { today: '2026-12-06' });
    expect(actual).toMatchObject({ show: true, kind: 'stored', checks: 1, amber: true });
    const runout = projectMeasuredRunout(actual, ctx, { now: local(2026, 12, 4, 16, 0) });
    expect(runout.show).toBe(true);
    // OI-0280 one-check rate is about 895 kg/day over 1.5 counted days, 81% over the 494 target (noon join,
    // DEFAULT_UNTIMED_TIME, Tim card t2166s8658; was 679 kg/day, 37%). 8.1 bales (1,984 kg) at that rate
    // from Dec 3 3:52 PM runs out about Sat Dec 5.
    expect(Math.round(runout.overPct)).toBe(81);
    expect(formatRunoutDate(runout.runOutAt)).toBe('Sat Dec 5');
  });

  it('a check missing its unit conversion: hidden', () => {
    const base = j33Ctx('x');
    const ctx = ctxOf({
      feedCheckItems: [base.feedCheckItems[0], { ...base.feedCheckItems[1], weightPerUnitKgSnapshot: null, dmPctSnapshot: null }],
    });
    const actual = computeEventDmiActual(ctx, { today: '2026-12-06' });
    expect(projectMeasuredRunout(actual, ctx).show).toBe(false);
  });

  it('a rate of 0 is hidden', () => {
    expect(projectMeasuredRunout({ show: true, kind: 'stored', amber: true, hayKgPerDay: 0, targetKgPerDay: 100 }, ctxOf())).toEqual({ show: false, reason: 'no_rate' });
  });
});

describe('timed walk (acceptance 16)', () => {
  it('a delivery after the hay has run out restocks it: run-out is later than counting that delivery at the check', () => {
    const base = j33Ctx('x');
    const lateDelivery = { ...base.feedEntries[0], id: 'fe-late', eventId: J33_EVT, locationId: J33_LOC, date: '2026-12-07', time: '12:00', quantity: 1 };
    const { actual, runout } = run({ feedEntries: [base.feedEntries[0], lateDelivery] }, local(2026, 12, 7, 6, 0), '2026-12-07');
    const perMs = actual.hayKgPerDay / 86400000;
    const t0 = local(2026, 12, 4, 14, 19);
    const naive = t0 + (4.64 * BALE_DM + BALE_DM) / perMs; // delivery counted as on hand at the check
    const timed = local(2026, 12, 7, 12, 0) + BALE_DM / perMs;
    expect(runout.runOutAt.getTime()).toBeGreaterThan(naive);
    expect(runout.runOutAt.getTime()).toBeCloseTo(timed, -3);
  });

  it('a delivery that arrives before the hay runs out gives the same instant as counting it at the check', () => {
    const { actual, runout } = run();
    const perMs = actual.hayKgPerDay / 86400000;
    const naive = local(2026, 12, 4, 14, 19) + (4.64 * BALE_DM + BALE_DM) / perMs;
    expect(runout.runOutAt.getTime()).toBeCloseTo(naive, -3);
  });
});
