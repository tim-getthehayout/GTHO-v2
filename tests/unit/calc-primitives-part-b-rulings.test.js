/**
 * @file Calendar primitives part B, Design rulings (2026-12-14): readiness survey dates in the farm
 * zone (4), invalid calendar dates rejected by the time primitive and bull daysSince null (9),
 * one throwing step in the run rate (7), breeding due date +283 in one calendar frame (A).
 * Synthetic ids only.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import { addDays, calendarDaysBetween, withZone, _resetTimeModule } from '../../src/calcs/primitives/time.js';
import { addDaysStrict } from '../../src/utils/date-utils.js';
import { daysSince, addDaysToDateOnly } from '../../src/calcs/bull-exposure.js';
import { localDateOf } from '../../src/features/events/rotation-calendar/readiness.js';
import { shiftDate as runRateShiftDate } from '../../src/calcs/feed-run-rate.js';

afterEach(() => _resetTimeModule());

describe('ruling 4: readiness localDateOf dates a timestamp in the farm zone', () => {
  // 01:30 UTC on Sep 21 is 9:30 PM ET on Sep 20.
  it('an evening survey keeps its farm-local date whatever the runtime zone', () => {
    withZone('America/New_York', () => {
      expect(localDateOf('2026-09-21T01:30:00Z')).toBe('2026-09-20');
      expect(localDateOf(new Date('2026-09-21T01:30:00Z'))).toBe('2026-09-20');
    });
    withZone('Australia/Sydney', () => {
      expect(localDateOf('2026-09-21T01:30:00Z')).toBe('2026-09-21');
    });
  });
  it('bare dates pass through; empty and bad values are null', () => {
    expect(localDateOf('2026-09-20')).toBe('2026-09-20');
    expect(localDateOf('')).toBeNull();
    expect(localDateOf(null)).toBeNull();
    expect(localDateOf('not a date')).toBeNull();
  });
  it('TZ=UTC runtime with the farm zone New York dates the evening survey on Sep 20', () => {
    const script = "const r = await import(" + JSON.stringify(resolve(__dirname, '../../src/features/events/rotation-calendar/readiness.js')) + ");"
      + "const t = await import(" + JSON.stringify(resolve(__dirname, '../../src/calcs/primitives/time.js')) + ");"
      + "console.log(t.withZone('America/New_York', () => r.localDateOf('2026-09-21T01:30:00Z')));";
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: 'UTC' }, encoding: 'utf8' });
    expect(out.stdout.trim()).toBe('2026-09-20');
  });
});

describe('ruling 9: invalid calendar dates are rejected, not rolled over', () => {
  it('month outside 1–12 or day outside 1–31 is invalid', () => {
    expect(addDays('2026-13-45', 1)).toBe('NaN-NaN-NaN');
    expect(addDays('2026-00-10', 1)).toBe('NaN-NaN-NaN');
    expect(addDays('2026-12-32', 1)).toBe('NaN-NaN-NaN');
    expect(addDays('2026-12-00', 1)).toBe('NaN-NaN-NaN');
    expect(calendarDaysBetween('2026-13-45', '2026-12-14')).toBeNaN();
    expect(calendarDaysBetween('2026-12-14', '2026-00-10')).toBeNaN();
  });
  it('a day past the month length still rolls over, as before', () => {
    expect(addDays('2026-02-30', 0)).toBe('2026-03-02');
    expect(addDays('2026-02-30', 1)).toBe('2026-03-03');
  });
  it('addDaysStrict throws RangeError on an invalid date (the #486 contract)', () => {
    expect(() => addDaysStrict('2026-13-45', 1)).toThrow(RangeError);
    expect(() => addDaysStrict('2026-12-32', 1)).toThrow(RangeError);
    expect(() => addDaysStrict('2026-00-10', 1)).toThrow(RangeError);
    expect(() => addDaysStrict('not-a-date', 1)).toThrow(RangeError);
    expect(addDaysStrict('2026-03-08', 1)).toBe('2026-03-09');
  });
  it('bull daysSince returns null on an invalid date, numbers otherwise', () => {
    expect(daysSince('2026-13-45', '2026-12-14')).toBeNull();
    expect(daysSince('2026-12-14', '2026-13-45')).toBeNull();
    expect(daysSince('2026-00-10', '2026-01-10')).toBeNull();
    expect(daysSince('2026-12-32', '2026-12-14')).toBeNull();
    expect(daysSince('2026-03-01', '2026-03-15')).toBe(14);
    expect(daysSince(null, '2026-03-15')).toBeNull();
    expect(addDaysToDateOnly('2026-13-45', 1)).toBeNull();
  });
});

describe('ruling 7: the run-rate step is the shared throwing step', () => {
  it('shiftDate is addDaysStrict and still throws on invalid dates', () => {
    expect(runRateShiftDate).toBe(addDaysStrict);
    expect(() => runRateShiftDate('2026-13-45', 1)).toThrow(RangeError);
    expect(runRateShiftDate('2026-03-01', 5)).toBe('2026-03-06');
  });
});

describe('ruling A: breeding due date +283 in one calendar frame', () => {
  it('Mar 1 + 283 = Dec 9 in TZ Pacific/Auckland (the old local setDate gave Dec 8)', () => {
    const script = "const t = await import(" + JSON.stringify(resolve(__dirname, '../../src/calcs/primitives/time.js')) + ");"
      + "console.log(t.addDays('2026-03-01', 283));";
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: 'Pacific/Auckland' }, encoding: 'utf8' });
    expect(out.stdout.trim()).toBe('2026-12-09');
    expect(addDays('2026-03-01', 283)).toBe('2026-12-09');
  });
  it('the breeding sheet calls addDays and has no local setDate', () => {
    const src = readFileSync(resolve(__dirname, '../../src/features/health/breeding.js'), 'utf8');
    expect(src).toMatch(/calvingDateInput\.value = addDays\(dateInput\.value, 283\);/);
    expect(src).not.toMatch(/\.setDate\(/);
  });
});
