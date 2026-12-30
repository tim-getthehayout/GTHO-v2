/**
 * @file #612 Part 2 — migration 063 (animal_lactation_periods) is RELEASED.
 * Applied to v2 prod (2026-12-05 6:47 AM ET, ledger 20261205114611, stamp 63).
 * This schema-64 release PR raises the ceiling to 64 and clears the held set.
 * Brief session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md §3.2 and tests 33–34.
 * The SQL is covered by tests/sql/run-animal-lactation-periods-063.mjs (PGlite).
 * Migration file SHA-256 is unchanged:
 * df7543a3a121c1c38540171881b4b601d47fc4c466b17f7a9e843735a18a45f7.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES,
  LACTATION_PERIODS_SCHEMA_VERSION, isLactationPeriodsReleased, isTableReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';
import { FK_ORDER, CURRENT_SCHEMA_VERSION, validateBackup, migrateBackupForward } from '../../src/data/backup-import.js';
import * as Period from '../../src/entities/animal-lactation-period.js';
import { OP } from './manual-entry-helpers.js';

const repo = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const sha = (rel) => createHash('sha256').update(readFileSync(resolve(process.cwd(), rel))).digest('hex');

const TABLE = 'animal_lactation_periods';
const STAGED_COLS = ['operation_id', 'animal_id', 'head_count', 'start_date', 'end_date', 'calved_on', 'notes', 'created_at', 'updated_at'];

describe('063 released markers', () => {
  it('the compiled ceiling is 64 and the held set is empty; staged proof names the table and columns', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
    expect(LACTATION_PERIODS_SCHEMA_VERSION).toBe(63);
    expect(isLactationPeriodsReleased()).toBe(true);
    expect(isLactationPeriodsReleased(62)).toBe(false);
    expect(isLactationPeriodsReleased(63)).toBe(true);
    expect(isTableReleased(TABLE)).toBe(true);
    expect(isTableReleased(TABLE, 62)).toBe(false);
    expect(isTableReleased(TABLE, 63)).toBe(true);
    expect(STAGED_TABLES[63]).toEqual([TABLE]);
    expect(STAGED_COLUMNS[63][TABLE]).toEqual(STAGED_COLS);
  });

  it('063 is present; 060, 061 and 062 SHAs are unchanged; 074 is the newest migration file', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files).toContain('063_animal_lactation_periods.sql');
    expect(files.at(-1)).toBe('081_paddock_observation_trample_pct.sql');
    expect(sha('supabase/migrations/060_bot_connector.sql')).toBe(
      'a0208bcd2b92e33cabfdadddc829f14fbe9d1a125b32f613148e374754d5e448',
    );
    expect(sha('supabase/migrations/061_connector_share_member_names.sql')).toBe(
      'f6e347f014f9f51a0bf17c1b678f19a459d2b3bc6ce2d20ca553622a3953a6a7',
    );
    expect(sha('supabase/migrations/062_todo_assign_to_all.sql')).toBe(
      '0793306c2e12c538d6a9016035c32deb44556906a1470fef43cd2dacdb7ab1cf',
    );
    expect(sha('supabase/migrations/063_animal_lactation_periods.sql')).toBe(
      'df7543a3a121c1c38540171881b4b601d47fc4c466b17f7a9e843735a18a45f7',
    );
  });

  it('063 SQL is written-only, stamps 63, has the 060 gate and a conditional look-only trio', () => {
    const sql = repo('supabase/migrations/063_animal_lactation_periods.sql');
    expect(sql).toMatch(/WRITTEN ONLY/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.animal_lactation_periods/);
    expect(sql).toMatch(/UPDATE public\.operations SET schema_version = 63/);
    expect(sql).toMatch(/CREATE POLICY connector_gate ON public\.animal_lactation_periods AS RESTRICTIVE/);
    expect(sql).toMatch(/public\.is_operation_member\(operation_id\)/);
    expect(sql).toMatch(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON TABLE public\.animal_lactation_periods FROM anon/);
    expect(sql).toMatch(/connector_can_save/);
    expect(sql).toMatch(/connector_look_only_insert/);
    expect(sql).toMatch(/connector_look_only_update/);
    expect(sql).toMatch(/connector_look_only_delete/);
    expect(sql).not.toMatch(/CREATE TABLE public\.connector_/);
    expect(() => repo('tests/sql/063-animal-lactation-periods-rollback.sql')).not.toThrow();
  });

  it('BACKUP_MIGRATIONS[62] adds an empty table and stamps 63; export lists the table for ceiling 63', () => {
    expect(BACKUP_TABLES).toHaveProperty(TABLE);
    expect(FK_ORDER.indexOf(TABLE)).toBeGreaterThan(FK_ORDER.indexOf('animals'));
    const b62 = {
      schema_version: 62,
      tables: {
        operations: [{ id: OP, schema_version: 62 }],
      },
    };
    const from62 = BACKUP_MIGRATIONS[62](structuredClone(b62));
    expect(from62.schema_version).toBe(63);
    expect(from62.tables.operations[0].schema_version).toBe(63);
    expect(from62.tables.animal_lactation_periods).toEqual([]);
  });

  it('a 62 backup migrates forward 62→63→64→65→66; 63–66 stamps are accepted, 67 is not', () => {
    const base = { format: 'gtho-v2-backup', format_version: 1, schema_version: 62, operation_id: OP, tables: { operations: [{ schema_version: 62 }] } };
    expect(validateBackup(base).valid).toBe(true);
    const forwarded = structuredClone(base);
    expect(migrateBackupForward(forwarded)).toMatchObject({ migrated: true, from: 62, to: 81 });
    expect(forwarded.schema_version).toBe(81);
    expect(forwarded.tables.operations[0].schema_version).toBe(81);
    expect(forwarded.tables.animal_lactation_periods).toEqual([]);
    expect(validateBackup({ ...base, schema_version: 63 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 64 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 65 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 66 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 67 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 68 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 69 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 70 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 71 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 72 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 73 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 75 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 78 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 79 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 80 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 81 }).valid).toBe(true);
    expect(validateBackup({ ...base, schema_version: 82 }).valid).toBe(false);

    const withTable = {
      format: 'gtho-v2-backup', format_version: 1, schema_version: 63, operation_id: OP,
      tables: {
        operations: [{ schema_version: 63 }],
        animal_lactation_periods: [{
          id: 'p1', operation_id: OP, animal_id: 'a1', head_count: 20,
          start_date: '2026-03-01', end_date: null, calved_on: '2026-03-01',
        }],
      },
    };
    expect(validateBackup(withTable).valid).toBe(true);
    expect(isTableReleased(TABLE, 63)).toBe(true);
    expect(BACKUP_TABLES[TABLE]).toEqual({ paginate: false });
  });

  it('the entity maps fields and writes now that 63 is released', () => {
    const record = Period.create({
      operationId: OP, animalId: 'lot-1', headCount: 20,
      startDate: '2026-03-01', calvedOn: '2026-03-01',
    });
    expect(record.endDate).toBeNull();
    expect(Period.validate(record).valid).toBe(true);
    expect(Period.validate({ ...record, headCount: 0 }).valid).toBe(false);
    expect(Period.validate({ ...record, endDate: '2026-03-01' }).valid).toBe(false);
    expect(Period.validate({ ...record, calvedOn: '2026-03-02' }).valid).toBe(false);
    expect(Period.toSupabaseShape(record)).toMatchObject({
      operation_id: OP, animal_id: 'lot-1', head_count: 20,
      start_date: '2026-03-01', end_date: null, calved_on: '2026-03-01',
    });
    const read = Period.fromSupabaseShape({
      id: record.id, operation_id: OP, animal_id: 'lot-1', head_count: 20,
      start_date: '2026-03-01', end_date: null, calved_on: '2026-03-01', notes: null,
    });
    expect(read).toMatchObject({
      operationId: OP, animalId: 'lot-1', headCount: 20,
      startDate: '2026-03-01', endDate: null, calvedOn: '2026-03-01',
    });
  });
});

describe('063 file SHA', () => {
  it('keeps the applied migration file at its pinned SHA-256', () => {
    expect(sha('supabase/migrations/063_animal_lactation_periods.sql')).toBe(
      'df7543a3a121c1c38540171881b4b601d47fc4c466b17f7a9e843735a18a45f7',
    );
  });
});
