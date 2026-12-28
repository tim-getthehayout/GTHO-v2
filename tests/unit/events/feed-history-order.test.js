/** @file Newest-first feed history comparator. */
import { describe, it, expect } from 'vitest';
import { compareFeedHistoryNewestFirst } from '../../../src/features/events/feed-history-order.js';

function row(overrides) {
  return {
    id: 'id-a',
    date: '2026-04-02',
    time: '10:00',
    createdAt: '2026-04-02T10:00:00.000Z',
    ...overrides,
  };
}

function idsOf(rows) {
  return rows.slice().sort(compareFeedHistoryNewestFirst).map(item => item.id);
}

describe('compareFeedHistoryNewestFirst', () => {
  it('orders different days newest first, even when the older day has a later clock and a newer createdAt', () => {
    const olderDay = row({
      id: 'older-day',
      date: '2026-04-01',
      time: '23:00',
      createdAt: '2026-04-03T00:00:00.000Z',
    });
    const newerDay = row({
      id: 'newer-day',
      date: '2026-04-02',
      time: '01:00',
      createdAt: '2026-04-01T00:00:00.000Z',
    });
    expect(idsOf([olderDay, newerDay])).toEqual(['newer-day', 'older-day']);
  });

  it('orders the same day by time, newest first', () => {
    const morning = row({ id: 'morning', time: '08:00', createdAt: '2026-04-03T00:00:00.000Z' });
    const evening = row({ id: 'evening', time: '16:00', createdAt: '2026-04-01T00:00:00.000Z' });
    expect(idsOf([morning, evening])).toEqual(['evening', 'morning']);
  });

  it('sorts a missing or blank time as noon: after 13:00 and before 11:00', () => {
    const late = row({ id: 'at-13', time: '13:00', createdAt: '2026-01-01T00:00:00.000Z' });
    const untimed = row({ id: 'untimed', time: null, createdAt: '2026-06-01T00:00:00.000Z' });
    const blank = row({ id: 'blank', time: '', createdAt: '2026-06-01T00:00:00.000Z' });
    const early = row({ id: 'at-11', time: '11:00', createdAt: '2026-08-01T00:00:00.000Z' });
    expect(idsOf([early, blank, untimed, late])).toEqual(['at-13', 'untimed', 'blank', 'at-11']);
  });

  it('treats an explicit noon the same as a missing time, then uses createdAt', () => {
    const noon = row({ id: 'noon', time: '12:00', createdAt: '2026-04-01T00:00:00.000Z' });
    const missing = row({ id: 'missing', time: null, createdAt: '2026-04-02T00:00:00.000Z' });
    expect(idsOf([noon, missing])).toEqual(['missing', 'noon']);
  });

  it('breaks a date and time tie with newer createdAt, then a higher id', () => {
    const olderCreated = row({ id: 'zzz', createdAt: '2026-04-01T00:00:00.000Z' });
    const newerCreated = row({ id: 'aaa', createdAt: '2026-04-02T00:00:00.000Z' });
    expect(idsOf([olderCreated, newerCreated])).toEqual(['aaa', 'zzz']);

    const lowId = row({ id: 'aaa', createdAt: '2026-04-02T10:00:00.000Z' });
    const highId = row({ id: 'zzz', createdAt: '2026-04-02T10:00:00.000Z' });
    expect(idsOf([lowId, highId])).toEqual(['zzz', 'aaa']);
  });

  it('keeps item rows of one check adjacent and in their existing order', () => {
    const newer = row({ id: 'check-new', date: '2026-04-03', createdAt: '2026-04-03T10:00:00.000Z' });
    const older = row({ id: 'check-old', date: '2026-04-01', createdAt: '2026-04-01T10:00:00.000Z' });
    const rows = [
      { itemId: 'new-2', check: newer },
      { itemId: 'old-1', check: older },
      { itemId: 'new-1', check: newer },
    ];
    const before = rows.map(item => item.itemId);
    const sorted = rows.slice().sort((a, b) => compareFeedHistoryNewestFirst(a.check, b.check));
    expect(rows.map(item => item.itemId)).toEqual(before);
    expect(sorted.map(item => item.itemId)).toEqual(['new-2', 'new-1', 'old-1']);
    expect(compareFeedHistoryNewestFirst(newer, { ...newer })).toBe(0);
  });

  it('uses checkDate only when date is missing on an old check row', () => {
    const dated = row({ id: 'dated', date: '2026-04-01', checkDate: '2026-04-09' });
    const legacy = row({ id: 'legacy', date: null, checkDate: '2026-04-02', createdAt: '2026-01-01T00:00:00.000Z' });
    expect(idsOf([dated, legacy])).toEqual(['legacy', 'dated']);
  });

  it('does not mutate the input array or the records', () => {
    const older = Object.freeze(row({ id: 'older', date: '2026-04-01' }));
    const newer = Object.freeze(row({ id: 'newer', date: '2026-04-03' }));
    const input = Object.freeze([older, newer]);
    const sorted = input.slice().sort(compareFeedHistoryNewestFirst);
    expect(compareFeedHistoryNewestFirst(older, newer)).toBeGreaterThan(0);
    expect(input[0]).toBe(older);
    expect(input[1]).toBe(newer);
    expect(sorted.map(item => item.id)).toEqual(['newer', 'older']);
    expect(older).toEqual(row({ id: 'older', date: '2026-04-01' }));
    expect(newer).toEqual(row({ id: 'newer', date: '2026-04-03' }));
  });
});
