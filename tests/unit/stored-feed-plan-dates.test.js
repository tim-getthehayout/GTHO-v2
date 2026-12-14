/** @file Stored-feed plan day walks keep the 800-day cap and the YYYY-MM-DD check (planDates). */
import { describe, it, expect, vi } from 'vitest';

const calls = { n: 0 };
vi.mock('../../src/calcs/window-helpers.js', async (importActual) => {
  const actual = await importActual();
  return { ...actual, groupWindowsDailyDmiKg: (...args) => { calls.n += 1; return actual.groupWindowsDailyDmiKg(...args); } };
});

const { planDates, PLAN_MAX_DAYS, farmStoredDmiByDate, summarizeStoredFeedPlan } = await import('../../src/calcs/stored-feed-plan.js');

describe('planDates', () => {
  it('lists the inclusive days', () => {
    expect(planDates('2026-01-01', '2026-01-03')).toEqual(['2026-01-01', '2026-01-02', '2026-01-03']);
    expect(planDates('2026-03-07', '2026-03-09')).toEqual(['2026-03-07', '2026-03-08', '2026-03-09']);
  });
  it('is empty when a date is not YYYY-MM-DD, missing or when start is after end', () => {
    expect(planDates('2026-1-5', '2026-01-09')).toEqual([]);
    expect(planDates('2026-01-05', '2026/01/09')).toEqual([]);
    expect(planDates(undefined, '2026-01-09')).toEqual([]);
    expect(planDates('2026-01-05', null)).toEqual([]);
    expect(planDates('', '')).toEqual([]);
    expect(planDates('2026-01-09', '2026-01-05')).toEqual([]);
  });
  it('stops at 800 days from the start', () => {
    expect(PLAN_MAX_DAYS).toBe(800);
    const d = planDates('1990-01-01', '2026-12-01');
    expect(d).toHaveLength(800);
    expect(d[0]).toBe('1990-01-01');
    expect(d[799]).toBe('1992-03-10');
    expect(planDates('2026-01-01', '2026-01-01')).toEqual(['2026-01-01']);
  });
});

describe('plan walks use it', () => {
  it('farmStoredDmiByDate does at most 800 day computations for a 1990 start, and none for malformed dates', () => {
    calls.n = 0;
    const byDate = farmStoredDmiByDate({ from: '1990-01-01', to: '2026-12-01', today: '2026-12-01', events: [] });
    expect(byDate.size).toBeLessThanOrEqual(800);
    expect(calls.n).toBeLessThanOrEqual(800);
    expect(calls.n).toBeGreaterThan(0);
    calls.n = 0;
    expect(farmStoredDmiByDate({ from: '1990-1-1', to: '2026-12-01', today: '2026-12-01' }).size).toBe(0);
    expect(farmStoredDmiByDate({ from: '1990-01-01', to: 'later' }).size).toBe(0);
    expect(calls.n).toBe(0);
  });

  it('the summary walk ignores a malformed period', () => {
    const plan = { periodStart: '2026-1-1', periodEnd: '2026-12-31' };
    const s = summarizeStoredFeedPlan({ plan, rows: [], eatenByDate: new Map(), today: '2026-06-01' });
    expect(s.countedDays ?? 0).toBe(0);
  });
});
