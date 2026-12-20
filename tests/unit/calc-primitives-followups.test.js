/**
 * Follow-ups to the shared time core review (Design, Dec 13 9:17 AM):
 * (1a) the open-day pre-open feed-check clamp on the F1 path;
 * (1b) pool-ledger afterObservation orders a missing time at noon;
 * (3) the connector's async farm-read port is zone-scoped (explicit tz, never
 *     withZone or the module default) and matches the client path.
 * Both (1a) and (1b) change only stored-feed allocation and observation
 * ordering, never presence.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { feedAllocationStamp, feedReadingAllocationInstant } from '../../src/calcs/primitives/windows.js';
import { localInstantMs, setDefaultZone, _resetTimeModule } from '../../src/calcs/primitives/time.js';
import { rowInstant } from '../../src/utils/date-utils.js';
import { _resetMetricsMemo } from '../../src/calcs/metrics-memo.js';
import { computeLocationMetrics, eventAllocationForMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { afterObservation } from '../../src/features/feed/pool-ledger.js';
import { createFarmReadPort } from '../../src/features/assistant/farm-reads.js';
import { lastClosedGraze } from '../../src/features/map/grazing-evidence.js';
import { loc, event, pw, gw, bales, ctxOf, BALE_DM_KG } from '../fixtures/bale-grazed-533.js';

afterEach(() => { _resetTimeModule(); _resetMetricsMemo(); });

function withProcessTz(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  const restore = () => { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; };
  try {
    const out = fn();
    if (out && typeof out.then === 'function') return out.finally(restore);
    restore();
    return out;
  } catch (e) { restore(); throw e; }
}

describe('(1a) open-day pre-open feed check clamp on the F1 path', () => {
  const L1 = loc('L1');
  /** OI-0285 golden shape: 4 bales at 08:00 on the untimed open day, a check at 08:00 holding 4, a close check at 0. */
  const ctx = () => ctxOf({
    locations: [L1],
    events: [event('ev1', '2026-10-10')],
    paddockWindows: [pw('pw1', 'ev1', 'L1', '2026-10-01', '2026-10-10')],
    groupWindows: [gw('gw1', 'ev1', '2026-10-01', '2026-10-10')],
    feedEntries: [bales('ev1', 'L1', '2026-10-01', 4)],
    checks: [
      { feedChecks: [{ id: 'fc1', eventId: 'ev1', date: '2026-10-01', time: '08:00', isCloseReading: false }],
        feedCheckItems: [{ id: 'i1', feedCheckId: 'fc1', locationId: 'L1', feedTypeId: 'hay', remainingQuantity: 4, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85 }] },
      { feedChecks: [{ id: 'fc2', eventId: 'ev1', date: '2026-10-10', time: '08:00', isCloseReading: true }],
        feedCheckItems: [{ id: 'i2', feedCheckId: 'fc2', locationId: 'L1', feedTypeId: 'hay', remainingQuantity: 0, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85 }] },
    ],
  });

  it('the 08:00 reading is read at the noon open (stamp and instant)', () => {
    const r = feedReadingAllocationInstant({ date: '2026-10-01', time: '08:00' }, '2026-10-01', null);
    expect(r.stamp).toBe(rowInstant('2026-10-01', '12:00'));
    expect(r.ms).toBe(localInstantMs('2026-10-01', '12:00'));
    const later = feedReadingAllocationInstant({ date: '2026-10-01', time: '15:00' }, '2026-10-01', null);
    expect(later.stamp).toBe(rowInstant('2026-10-01', '15:00'));
    expect(feedAllocationStamp({ date: '2026-10-01', time: '08:00' }, '2026-10-01', null)).toBe(r.stamp);
  });

  it('OI-0350: equal-stamp open-clamped check (4) precedes delivery (+4) → 3,400 kg', () => {
    const m = computeLocationMetrics(L1, ctx());
    expect(m.storedFeedDmiKg).toBeCloseTo(8 * BALE_DM_KG, 6);
    expect(8 * BALE_DM_KG).toBeCloseTo(3400, 9);
  });

  it('presence is unchanged by the clamp: the untimed open day still counts half', () => {
    const c = ctx();
    const a = eventAllocationForMetrics(c.events[0], c);
    expect(a.byDate.get('2026-10-01').frac).toBeCloseTo(0.5, 9);
  });
});

describe('(1b) afterObservation orders a missing time at noon', () => {
  it('a missing time sits after 11:59 and before 12:01 on the same day', () => {
    const at = afterObservation('2026-11-10', null);
    const stamp = rowInstant(at.date, at.time);
    expect(stamp > rowInstant('2026-11-10', '11:59')).toBe(true);
    expect(stamp > rowInstant('2026-11-10', null)).toBe(true);
    expect(stamp < rowInstant('2026-11-10', '12:01')).toBe(true);
    expect(rowInstant(at.date, at.time)).toBe(rowInstant('2026-11-10', '12:00:00.001'));
  });
  it('an explicit time is unchanged (just after it)', () => {
    const at = afterObservation('2026-11-10', '09:30');
    expect(rowInstant(at.date, at.time)).toBe(rowInstant('2026-11-10', '09:30:00.001'));
  });
  // The move-wizard save case (untimed close reading, then the removal) is
  // tests/unit/move-wizard-step3-close-check.test.js "Move uses entered qty for
  // close-reading remaining and dest pool_carry" and tests/unit/events/
  // oi-0102-multi-paddock.test.js "move-wizard feed select defaults ...": both
  // failed with the save-error toast before this change.
});

describe('(3) connector async farm-read port is zone-scoped', () => {
  const OP = '00000000-0000-4000-8000-000000000001';
  const ACTOR = '00000000-0000-4000-8000-000000000002';
  const LOC = '00000000-0000-4000-8000-000000000003';
  // Rows near local midnight in the farm zone (America/New_York), on the spring DST date.
  const windows = [
    { id: 'w1', operationId: OP, eventId: 'e1', locationId: LOC, dateOpened: '2026-03-01', dateClosed: '2026-03-08', timeClosed: '23:59' },
    { id: 'w2', operationId: OP, eventId: 'e2', locationId: LOC, dateOpened: '2026-03-02', dateClosed: '2026-03-09', timeClosed: '00:01' },
    { id: 'w3', operationId: OP, eventId: 'e3', locationId: LOC, dateOpened: '2026-03-03', dateClosed: '2026-03-09', timeClosed: null },
    { id: 'w4', operationId: OP, eventId: 'e4', locationId: LOC, dateOpened: '2026-03-03', dateClosed: '2026-03-09', timeClosed: '11:59' },
  ];
  const tables = {
    operations: [{ id: OP, operationId: OP, timezone: 'America/New_York', unitSystem: 'imperial' }],
    locations: [{ id: LOC, operationId: OP, name: 'P1', areaHectares: 2 }],
    events: ['e1', 'e2', 'e3', 'e4'].map((id) => ({ id, operationId: OP })),
    eventPaddockWindows: windows,
  };
  const port = (tz) => createFarmReadPort({ authorize: async () => true, getAll: async (t) => tables[t] || [], tz });

  for (const processTz of ['Pacific/Kiritimati', 'Australia/Sydney', 'UTC']) {
    it('process TZ ' + processTz + ', farm America/New_York: async port matches the client path', async () => {
      await withProcessTz(processTz, async () => {
        const explicit = await port('America/New_York')({ operationId: OP, actorId: ACTOR }, 'paddock-grazing-evidence', { locationId: LOC });
        await Promise.resolve();
        const fromOperation = await port(null)({ operationId: OP, actorId: ACTOR }, 'paddock-grazing-evidence', { locationId: LOC });
        setDefaultZone('America/New_York');
        const client = lastClosedGraze(LOC, windows);
        // The untimed Mar 9 close is noon, after 00:01 and 11:59 that day.
        expect(client.id).toBe('w3');
        expect(explicit.lastClosed.value.id).toBe(client.id);
        expect(fromOperation.lastClosed.value.id).toBe(client.id);
      });
    });
  }
});
