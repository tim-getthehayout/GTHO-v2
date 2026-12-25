/** calendarDateOf caches timestamptz strings by farm zone, and nothing else. */
import { describe, it, expect } from 'vitest';
import { calendarDateOf } from '../../src/calcs/lactation.js';
import { withZone } from '../../src/calcs/primitives/time.js';

// 04:30Z is 00:30 in New York (EDT, UTC-4) and 18:30 the previous day in Honolulu (HST, UTC-10).
const JUNE = '2026-06-15T04:30:00.000Z';
const JULY = '2026-07-15T04:30:00.000Z';
const AUGUST = '2026-08-15T04:30:00.000Z';

function datesInOrder(stamp, first, second) {
  return [
    withZone(first, () => calendarDateOf(stamp)),
    withZone(second, () => calendarDateOf(stamp)),
  ];
}

/** How many Date.parse calls `fn` makes. Proves a hit did not recompute. */
function parseCount(fn) {
  const real = Date.parse;
  let n = 0;
  Date.parse = (value) => {
    n += 1;
    return real(value);
  };
  try {
    return { value: fn(), parses: n };
  } finally {
    Date.parse = real;
  }
}

describe('calendarDateOf zone cache', () => {
  it('returns each zone local date for one timestamptz, in both orders', () => {
    // Cold keys: June is New York then Honolulu, July is the reverse order.
    expect(datesInOrder(JUNE, 'America/New_York', 'Pacific/Honolulu')).toEqual(['2026-06-15', '2026-06-14']);
    expect(datesInOrder(JULY, 'Pacific/Honolulu', 'America/New_York')).toEqual(['2026-07-14', '2026-07-15']);
    expect(datesInOrder(AUGUST, 'UTC', 'Pacific/Honolulu')).toEqual(['2026-08-15', '2026-08-14']);
    expect(datesInOrder(AUGUST, 'Pacific/Honolulu', 'UTC')).toEqual(['2026-08-14', '2026-08-15']);
    // A later call in the opposite order still returns that zone, from the cache.
    expect(withZone('Pacific/Honolulu', () => calendarDateOf(JUNE))).toBe('2026-06-14');
    expect(withZone('America/New_York', () => calendarDateOf(JUNE))).toBe('2026-06-15');
  });

  it('caches a null result and still returns null', () => {
    const bad = 'not-a-timestamp';
    const first = parseCount(() => withZone('UTC', () => calendarDateOf(bad)));
    const second = parseCount(() => withZone('UTC', () => calendarDateOf(bad)));
    expect(first.value).toBe(null);
    expect(second.value).toBe(null);
    expect(first.parses).toBeGreaterThan(0);
    expect(second.parses).toBe(0);
    expect(withZone('America/New_York', () => calendarDateOf(bad))).toBe(null);
  });

  it('does not cache date-only strings, Date objects, or other non-strings', () => {
    const instant = new Date(JUNE);
    expect(withZone('America/New_York', () => calendarDateOf(instant))).toBe('2026-06-15');
    expect(withZone('Pacific/Honolulu', () => calendarDateOf(instant))).toBe('2026-06-14');
    expect(withZone('UTC', () => calendarDateOf(instant))).toBe('2026-06-15');
    // Same Date, same zone, twice: a cache would skip the second parse.
    const firstDate = parseCount(() => withZone('UTC', () => calendarDateOf(instant)));
    const secondDate = parseCount(() => withZone('UTC', () => calendarDateOf(instant)));
    expect(firstDate.value).toBe('2026-06-15');
    expect(secondDate.value).toBe('2026-06-15');
    expect(secondDate.parses).toBeGreaterThan(0);

    const ms = Date.parse(JUNE);
    const firstNum = parseCount(() => withZone('America/New_York', () => calendarDateOf(ms)));
    const secondNum = parseCount(() => withZone('Pacific/Honolulu', () => calendarDateOf(ms)));
    expect(secondNum.parses).toBeGreaterThan(0);
    expect(firstNum.value).toBe(secondNum.value);

    // Date-only strings are not stored, so they cannot evict a cached timestamptz.
    withZone('UTC', () => calendarDateOf(JUNE));
    withZone('UTC', () => {
      for (let i = 0; i < 5001; i += 1) {
        const year = 1000 + Math.floor(i / 28);
        const day = String((i % 28) + 1).padStart(2, '0');
        calendarDateOf(`${year}-01-${day}`);
      }
    });
    const again = parseCount(() => withZone('UTC', () => calendarDateOf(JUNE)));
    expect(again.value).toBe('2026-06-15');
    expect(again.parses).toBe(0);

    expect(withZone('UTC', () => calendarDateOf('2026-06-15'))).toBe('2026-06-15');
    expect(withZone('Pacific/Honolulu', () => calendarDateOf('2026-06-15'))).toBe('2026-06-15');
  });

  it('still returns the zone date after the timestamptz cache passes 5000 entries', () => {
    const stamp = '2026-11-20T04:30:00.000Z';
    withZone('UTC', () => {
      const start = Date.UTC(2031, 0, 1);
      for (let i = 0; i < 5001; i += 1) calendarDateOf(new Date(start + i * 1000).toISOString());
      expect(calendarDateOf(stamp)).toBe('2026-11-20');
    });
    expect(withZone('Pacific/Honolulu', () => calendarDateOf(stamp))).toBe('2026-11-19');
  });
});
