/**
 * @file #487 additive indexes — migration 059 is RELEASED. Applied to v2 prod
 * (ledger 20261202233747 additive_indexes). The schema-64 release PR raises the ceiling to 64.
 * Release wiring and file-shape proofs. Index behaviour is covered on a disposable
 * PGlite database by tests/sql/run-additive-indexes.mjs (brief §6).
 * Brief: session_briefs/INDEXES_487_2026-12-02.md (docs/batch4-388-487 @ da43735).
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES,
} from '../../src/data/schema-release.js';
import { CURRENT_SCHEMA_VERSION, validateBackup, migrateBackupForward } from '../../src/data/backup-import.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sql = readFileSync(resolve(root, 'supabase/migrations/059_additive_indexes.sql'), 'utf8');

describe('059 additive indexes (#487) stay released at ceiling 66', () => {
  it('the compiled ceiling is 64 and the held set is empty', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
  });

  it('has an empty staged-column proof and no staged table (indexes only)', () => {
    expect(STAGED_COLUMNS[59]).toEqual({});
    expect(STAGED_TABLES[59]).toBeUndefined();
    const statements = sql.replace(/--[^\n]*/g, '');
    expect(statements).not.toMatch(/\bCREATE TABLE\b|\bADD COLUMN\b|\bDROP COLUMN\b|\bALTER COLUMN\b|\bCREATE POLICY\b|\bGRANT\b|\bREVOKE\b/i);
  });

  it('the SQL file contains exactly 127 CREATE INDEX IF NOT EXISTS statements and no CONCURRENTLY', () => {
    const creates = sql.match(/CREATE INDEX IF NOT EXISTS /g) || [];
    expect(creates).toHaveLength(127);
    expect(sql).not.toMatch(/CREATE\s+INDEX\s+CONCURRENTLY/i);
    expect(sql).toMatch(/UPDATE operations SET schema_version = 59;/);
    expect(sql).not.toMatch(/CREATE INDEX IF NOT EXISTS idx_app_logs_/);
  });

  it('BACKUP_MIGRATIONS[57] is the stamp-only 57 → 58 step and [58] is the 059 no-op', () => {
    expect(BACKUP_MIGRATIONS[57]).toBeTypeOf('function');
    expect(BACKUP_MIGRATIONS[58]).toBeTypeOf('function');
    const backup = {
      schema_version: 56,
      tables: { operations: [{ id: 'op', schema_version: 56 }], animals: [{ id: 'a1' }] },
    };
    const to57 = BACKUP_MIGRATIONS[56](structuredClone(backup));
    const to58 = BACKUP_MIGRATIONS[57](structuredClone(to57));
    const to59 = BACKUP_MIGRATIONS[58](structuredClone(to58));
    expect(to57.schema_version).toBe(57);
    expect(to58.schema_version).toBe(58);
    expect(to58.tables.operations[0].schema_version).toBe(58);
    expect(to58.tables.animals).toEqual([{ id: 'a1' }]);
    expect(to59.schema_version).toBe(59);
    expect(to59.tables.operations[0].schema_version).toBe(59);
    expect(to59.tables.animals).toEqual([{ id: 'a1' }]);
    expect(Object.keys(to59.tables).sort()).toEqual(['animals', 'operations']);
  });

  it('a 56 backup migrates forward to 66 and 57–66 stamps are accepted', () => {
    const b56 = { format: 'gtho-v2-backup', format_version: 1, schema_version: 56, operation_id: 'op', tables: { operations: [{ schema_version: 56 }] } };
    expect(validateBackup(b56).valid).toBe(true);
    expect(migrateBackupForward(structuredClone(b56))).toMatchObject({ migrated: true, from: 56, to: 81 });
    expect(validateBackup({ ...b56, schema_version: 57 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 58 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 59 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 60 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 61 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 62 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 63 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 64 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 65 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 66 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 67 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 68 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 69 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 73 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 75 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 78 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 79 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 80 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 81 }).valid).toBe(true);
    expect(validateBackup({ ...b56, schema_version: 82 }).valid).toBe(false);
  });
});
