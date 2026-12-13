/**
 * Test follow-up for the cross-event group-day dedupe (Refs OI-0322): the
 * stored-feed line in baseEventAllocationForMetrics on the past-block path,
 * with a bale fed AFTER the move date (the earlier test only feeds before it).
 * Pre-fix overlap data: the herd is still open in event 1 to Nov 1 although it
 * moved to event 2 on Oct 11 00:00; a third bale goes out on event 1 on Oct 15.
 */
import { describe, it, expect } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { computePaddockWindowMetrics } from '../../src/features/events/rotation-calendar/past-window.js';
import { ctxOf, loc, event, pw, bales, check, BALE_DM_KG } from '../fixtures/bale-grazed-533.js';

const L1 = loc('L1');
const L2 = loc('L2');

function fixture(windowEnd = '2026-11-30') {
  return ctxOf({
    locations: [L1, L2],
    events: [event('ev1', '2026-11-01'), event('ev2', null)],
    paddockWindows: [
      pw('pw-1', 'ev1', 'L1', '2026-10-01', '2026-11-01'),
      pw('pw-2', 'ev2', 'L2', '2026-10-11', null, { noPasture: false }),
    ],
    groupWindows: [
      { id: 'gw-1', eventId: 'ev1', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2026-10-01', dateLeft: '2026-11-01', timeLeft: null, headCount: 10, avgWeightKg: 453.6 },
      { id: 'gw-2', eventId: 'ev2', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2026-10-11', timeJoined: '00:00', dateLeft: null, headCount: 10, avgWeightKg: 453.6 },
    ],
    feedEntries: [bales('ev1', 'L1', '2026-10-01', 2), { ...bales('ev1', 'L1', '2026-10-15', 1), id: 'fe-late' }],
    checks: [check('ev1', 'L1', '2026-11-01', 0, { close: true })],
    today: '2026-11-20',
    windowStart: '2026-10-01',
    windowEnd,
  });
}

describe('past block stored feed with a bale fed after the move date', () => {
  it('the past-block figure equals Locations for the same event and allocates all the hay delivered', () => {
    const ctx = fixture();
    const ev1 = ctx.events.find((e) => e.id === 'ev1');
    const pw1 = ctx.paddockWindows.find((p) => p.id === 'pw-1');
    const block = computePaddockWindowMetrics(pw1, L1, ev1, { start: '2026-10-01', end: '2026-11-01' }, ctx).raw;
    const locations = computeLocationMetrics(L1, ctx);
    const delivered = 3 * BALE_DM_KG;
    expect(Number.isFinite(block.storedFeedDmiKg)).toBe(true);
    // All 3 bales are allocated (none lost), and both paths agree.
    expect(block.storedFeedDmiKg).toBeCloseTo(delivered, 3);
    expect(block.storedFeedDmiKg).toBeCloseTo(locations.storedFeedDmiKg, 6);
  });
});
