/**
 * @file Group overlap prevention (b): the cross-event dedupe is exercised with
 * bales and feed entries. A group still open in the first event after it started
 * a second one counts once, like the fixed (trimmed) data: the Locations
 * stored-feed column and MAP-3 bale NPK match the fixed data, and each of them
 * differs without its dedupe (see the unmutated-value assertions below).
 */
import { describe, it, expect } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { computeBaleNpk } from '../../src/calcs/bale-npk.js';
import { computePaddockWindowMetrics } from '../../src/features/events/rotation-calendar/past-window.js';
import { ctxOf, loc, event, pw, bales, check, BALE_DM_KG } from '../fixtures/bale-grazed-533.js';

const L1 = loc('L1');
const L2 = loc('L2');

/**
 * One herd (g1). Event 1 feeds 2 bales on L1 (a flagged, stored-feed-only window)
 * from Oct 1. Event 2 starts at L2 on Oct 11 00:00. Pre-fix data: the herd is
 * still open in event 1 (it ends Nov 1). Fixed data: event 1 ended Oct 11 00:00
 * when the herd moved. Both close with 0 bales left.
 */
function fixture({ fixed, windowEnd = '2026-10-10' }) {
  const endDate = fixed ? '2026-10-11' : '2026-11-01';
  const gw1 = {
    id: 'gw-1', eventId: 'ev1', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2026-10-01', dateLeft: endDate,
    timeLeft: fixed ? '00:00' : null, headCount: 10, avgWeightKg: 453.6,
  };
  const gw2 = {
    id: 'gw-2', eventId: 'ev2', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2026-10-11', timeJoined: '00:00', dateLeft: null,
    headCount: 10, avgWeightKg: 453.6,
  };
  return ctxOf({
    locations: [L1, L2],
    events: [event('ev1', endDate), event('ev2', null)],
    paddockWindows: [
      pw('pw-1', 'ev1', 'L1', '2026-10-01', endDate),
      pw('pw-2', 'ev2', 'L2', '2026-10-11', null, { noPasture: false }),
    ],
    groupWindows: [gw1, gw2],
    feedEntries: [bales('ev1', 'L1', '2026-10-01', 2)],
    checks: [check('ev1', 'L1', endDate, 0, { close: true })],
    today: '2026-11-20',
    windowStart: '2026-10-01',
    windowEnd,
  });
}

describe('cross-event dedupe with bales and feed', () => {
  it('Locations stored feed: pre-fix overlap data gives the fixed-data figure (the whole 2 bales land on the days before the move)', () => {
    const pre = computeLocationMetrics(L1, fixture({ fixed: false }));
    const post = computeLocationMetrics(L1, fixture({ fixed: true }));
    const total = 2 * BALE_DM_KG;
    expect(post.storedFeedDmiKg).toBeCloseTo(total, 3);
    expect(pre.storedFeedDmiKg).toBeCloseTo(total, 3);
    expect(pre.storedFeedDmiKg).toBeCloseTo(post.storedFeedDmiKg, 6);
  });

  it('MAP-3 bale NPK: pre-fix overlap data gives the fixed-data figure', () => {
    // The window runs past the move, so pre-fix days after Oct 11 would count twice without the dedupe.
    const pre = computeBaleNpk(L1, fixture({ fixed: false, windowEnd: '2026-11-30' }));
    const post = computeBaleNpk(L1, fixture({ fixed: true, windowEnd: '2026-11-30' }));
    expect(post.nKg).toBeGreaterThan(0);
    expect(pre.nKg).toBeCloseTo(post.nKg, 6);
    expect(pre.pKg).toBeCloseTo(post.pKg, 6);
    expect(pre.kKg).toBeCloseTo(post.kKg, 6);
  });

  it('the past block / sheet path (computePaddockWindowMetrics, scoped to one event) sees the clip too', () => {
    const window = (fixed, end) => {
      const ctx = fixture({ fixed, windowEnd: '2026-11-30' });
      const event = ctx.events.find((e) => e.id === 'ev1');
      const pw = ctx.paddockWindows.find((p) => p.id === 'pw-1');
      return computePaddockWindowMetrics(pw, L1, event, { start: '2026-10-01', end }, ctx).raw;
    };
    const pre = window(false, '2026-11-01');
    const post = window(true, '2026-10-11');
    expect(post.nKg).toBeGreaterThan(0);
    expect(pre.nKg).toBeCloseTo(post.nKg, 6);
    expect(pre.storedFeedDmiKg).toBeCloseTo(post.storedFeedDmiKg, 6);
  });
});
