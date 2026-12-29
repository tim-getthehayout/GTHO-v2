/**
 * Migration 081 (paddock_observations.trample_pct) — explicit RELEASED proof.
 * Forces isTramplePctReleased() to (81, []) to verify round-trip serialization once released.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    isTramplePctReleased: (...args) => (args.length === 0
      ? actual.isTramplePctReleased(81, [])
      : actual.isTramplePctReleased(...args)),
  };
});

import { isTramplePctReleased } from '../../src/data/schema-release.js';
import { create, toSupabaseShape, fromSupabaseShape } from '../../src/entities/paddock-observation.js';

const OP_ID = '550e8400-e29b-41d4-a716-446655440000';
const LOC_ID = '880e8400-e29b-41d4-a716-446655440000';
const OBS_AT = '2026-12-29T15:00:00Z';

describe('migration 081 (paddock_observations.trample_pct) — released round-trip', () => {
  it('writes and round-trips trample_pct when schema 81 is released', () => {
    expect(isTramplePctReleased()).toBe(true);

    for (const val of [null, 0, 33, 33.5, 100]) {
      const rec = create({
        operationId: OP_ID,
        locationId: LOC_ID,
        observedAt: OBS_AT,
        type: 'close',
        source: 'event',
        tramplePct: val,
      });
      const row = toSupabaseShape(rec);
      expect(row).toHaveProperty('trample_pct', val);
      expect(fromSupabaseShape(row)).toEqual(rec);
      if (val != null) {
        expect(fromSupabaseShape({ ...row, trample_pct: String(val) })).toEqual(rec);
      }
    }
  });
});
