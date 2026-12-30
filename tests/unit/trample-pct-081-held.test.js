/**
 * Migration 081 (paddock_observations.trample_pct) — release proof.
 * PR 4 releases schema 81: ceiling 81, HELD_SCHEMA_VERSIONS []. Writes include trample_pct.
 * Explicit held arguments still prove the gate stays closed below 81 or while 81 is held.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  RELEASED_SCHEMA_VERSION,
  HELD_SCHEMA_VERSIONS,
  STAGED_COLUMNS,
  TRAMPLE_PCT_SCHEMA_VERSION,
  isTramplePctReleased,
} from '../../src/data/schema-release.js';
import {
  FIELDS,
  create,
  validate,
  toSupabaseShape,
  fromSupabaseShape,
} from '../../src/entities/paddock-observation.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { CURRENT_SCHEMA_VERSION, validateBackup } from '../../src/data/backup-import.js';

const OP_ID = '550e8400-e29b-41d4-a716-446655440000';
const LOC_ID = '880e8400-e29b-41d4-a716-446655440000';
const OBS_AT = '2026-12-29T15:00:00Z';

function baseRecord(overrides = {}) {
  return create({
    operationId: OP_ID,
    locationId: LOC_ID,
    observedAt: OBS_AT,
    type: 'close',
    source: 'event',
    ...overrides,
  });
}

describe('migration 081 (paddock_observations.trample_pct) — released gate', () => {
  it('releases ceiling 81 with nothing held and registers STAGED_COLUMNS[81]', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
    expect(TRAMPLE_PCT_SCHEMA_VERSION).toBe(81);
    expect(isTramplePctReleased()).toBe(true);
    expect(isTramplePctReleased(80, [81])).toBe(false);
    expect(isTramplePctReleased(81, [81])).toBe(false);
    expect(isTramplePctReleased(80, [])).toBe(false);
    expect(isTramplePctReleased(81, [])).toBe(true);
    expect(STAGED_COLUMNS[81]).toEqual({ paddock_observations: ['trample_pct'] });
  });

  it('ships migration 081 SQL with nullable numeric column and 0..100 CHECK', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(files.at(-1)).toBe('081_paddock_observation_trample_pct.sql');
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/081_paddock_observation_trample_pct.sql'),
      'utf8',
    );
        expect(sql).toMatch(/ALTER TABLE\s+public\.paddock_observations[\s\S]*ADD COLUMN IF NOT EXISTS\s+trample_pct\s+numeric\s+NULL/i);
    expect(sql).toMatch(/CHECK\s*\(\s*trample_pct\s+IS\s+NULL\s+OR\s*\(\s*trample_pct\s*>=\s*0\s+AND\s+trample_pct\s*<=\s*100\s*\)\s*\)/i);
    expect(sql).toMatch(/UPDATE\s+public\.operations\s+SET\s+schema_version\s*=\s*81\s+WHERE\s+schema_version\s*<\s*81/i);
  });

  it('maps tramplePct on the entity, validates 0..100, writes trample_pct once released, and coerces reads', () => {
    expect(FIELDS.tramplePct).toEqual({ type: 'numeric', required: false, sbColumn: 'trample_pct' });

    const blank = baseRecord();
    expect(blank.tramplePct).toBeNull();
    expect(validate(blank)).toEqual({ valid: true, errors: [] });

    for (const good of [0, 33, 33.5, 100]) {
      const rec = baseRecord({ tramplePct: good });
      expect(rec.tramplePct).toBe(good);
      expect(validate(rec)).toEqual({ valid: true, errors: [] });
      // Released: trample_pct is written, including an explicit null when blank.
      expect(toSupabaseShape(rec).trample_pct).toBe(good);
    }
    expect(toSupabaseShape(blank)).toHaveProperty('trample_pct', null);

    for (const bad of [-0.1, -1, 100.1, 101, Number.NaN, Number.POSITIVE_INFINITY, '33']) {
      const res = validate(baseRecord({ tramplePct: bad }));
      expect(res.valid, `expected ${String(bad)} to be invalid`).toBe(false);
    }

    // PostgREST stringified numeric coercion on read.
    expect(fromSupabaseShape({ id: 'o1', trample_pct: '33' }).tramplePct).toBe(33);
    expect(fromSupabaseShape({ id: 'o2', trample_pct: '0' }).tramplePct).toBe(0);
    expect(fromSupabaseShape({ id: 'o3', trample_pct: '33.5' }).tramplePct).toBe(33.5);
    expect(fromSupabaseShape({ id: 'o4', trample_pct: null }).tramplePct).toBeNull();
    expect(fromSupabaseShape({ id: 'o5' }).tramplePct).toBeNull();
  });

  it('accepts a backup carrying released trample_pct, accepts older backups without it, and migrates 80 -> 81', () => {
    const baseBackup = {
      format: 'gtho-v2-backup',
      schema_version: 80,
      operation_id: OP_ID,
      tables: {
        operations: [{ id: OP_ID, schema_version: 80 }],
        paddock_observations: [
          { id: 'obs-1', operation_id: OP_ID, location_id: LOC_ID, observed_at: OBS_AT, type: 'close', source: 'event' },
        ],
      },
    };
    expect(validateBackup(baseBackup)).toEqual({ valid: true });

    const withStaged = {
      ...baseBackup,
      tables: {
        ...baseBackup.tables,
        paddock_observations: [
          { ...baseBackup.tables.paddock_observations[0], trample_pct: 33 },
        ],
      },
    };
    expect(validateBackup(withStaged)).toEqual({ valid: true });

    const migInput = {
      schema_version: 80,
      tables: {
        operations: [{ id: OP_ID, schema_version: 80 }],
        paddock_observations: [
          { id: 'obs-absent' },
          { id: 'obs-keep', trample_pct: 33 },
          { id: 'obs-zero', trample_pct: 0 },
        ],
      },
    };
    const migrated = BACKUP_MIGRATIONS[80](migInput);
    expect(migrated.schema_version).toBe(81);
    expect(migrated.tables.operations[0].schema_version).toBe(81);
    expect(migrated.tables.paddock_observations).toEqual([
      { id: 'obs-absent', trample_pct: null },
      { id: 'obs-keep', trample_pct: 33 },
      { id: 'obs-zero', trample_pct: 0 },
    ]);
  });
});
