/** @file #655 (OI-0295 R7) measured run-out line on Event Detail (`detail-feed-runout-<eventId>`):
 * shows on a no_pasture (hay-only, non-confinement) event such as J3-3 even though the calculated
 * feed-remaining line stays hidden (OI-0209); hidden when hay is within 10% of target or the event grazes.
 * Brief: session_briefs/FEED_BARS_MEASURED_CONSUMPTION_2026-12-06.md §9.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '../../../src/calcs/core.js';
import '../../../src/calcs/feed-forage.js';
import { openEventDetailSheet } from '../../../src/features/events/detail.js';
import { OP, FARM, EVT, seedJ33 } from '../helpers/j3-3-655-store.js';

const runout = () => document.querySelector(`[data-testid="detail-feed-runout-${EVT}"]`);

function open() {
  document.body.innerHTML = '';
  openEventDetailSheet({ id: EVT }, OP, FARM);
}

describe('Event Detail R7 run-out line', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); localStorage.clear(); });
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

  it('J3-3 Dec 6 morning: shows the already-past line; the calculated feed-remaining line stays hidden (no_pasture, not confinement)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 6, 8, 30));
    open();
    expect(runout().textContent).toBe('Ran out about Sun Dec 6 at that rate · feed check needed');
    expect(document.querySelector(`[data-testid="detail-feed-remaining-${EVT}"]`)).toBeNull();
    expect(runout().textContent).not.toContain('end-of-today daily-model estimate');
  });

  it('J3-3 Dec 4 afternoon: future wording matches Home (same helper)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    open();
    expect(runout().textContent).toMatch(/^At the rate your last checks show \(1,99\d lb\/day, 83% over target\) the hay runs out about Sun Dec 6$/);
  });

  it('hidden when hay is within 10% of target', () => {
    seedJ33({ animals: 100 });
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    open();
    expect(document.querySelector('[data-testid="detail-dmi-chart"]').children.length).toBeGreaterThan(0);
    expect(runout()).toBeNull();
  });

  it('hidden on a grazing event', () => {
    seedJ33({ grazing: true });
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    open();
    expect(document.querySelector('[data-testid="detail-dmi-chart"]').children.length).toBeGreaterThan(0);
    expect(runout()).toBeNull();
  });
});
