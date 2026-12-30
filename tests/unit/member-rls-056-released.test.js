/**
 * @file #536 member permissions — migration 056 is RELEASED. Applied to v2 prod 2026-12-02
 * 5:07 AM ET (ledger 20261202100736 operation_members_owner_admin_rls; Tim card t1843s7330).
 * Release wiring and file-shape proofs. The RLS behaviour itself is covered on a disposable
 * PGlite database by tests/sql/run-member-rls.mjs (brief §6 matrix).
 * Brief: session_briefs/MEMBER_RLS_056_2026-12-01.md (docs/member-rls-056 @ ab3e103, amended by 545a8f2 for Mv0).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { CURRENT_SCHEMA_VERSION, migrateBackupForward, validateBackup } from '../../src/data/backup-import.js';

const root = resolve(import.meta.dirname, '../..');
const sql = readFileSync(resolve(root, 'supabase/migrations/056_operation_members_owner_admin_rls.sql'), 'utf8');

describe('#536 migration 056 is released', () => {
  it('keeps 056 released; the compiled ceiling is 64 and the held set is empty', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
  });

  it('has no staged column or table (policy and trigger only); STAGED_COLUMNS[56] is an empty proof', () => {
    expect(STAGED_COLUMNS[56]).toEqual({});
    expect(STAGED_TABLES[56]).toBeUndefined();
    expect(sql).not.toMatch(/\bCREATE TABLE\b|\bADD COLUMN\b|\bDROP COLUMN\b|\bALTER COLUMN\b/i);
  });

  it('BACKUP_MIGRATIONS[55] only stamps 56 and leaves every table alone', () => {
    expect(BACKUP_MIGRATIONS[55]).toBeTypeOf('function');
    const backup = {
      schema_version: 55,
      tables: { operations: [{ id: 'op', schema_version: 55 }], animals: [{ id: 'a1' }] },
    };
    const out = BACKUP_MIGRATIONS[55](structuredClone(backup));
    expect(out.schema_version).toBe(56);
    expect(out.tables.operations[0].schema_version).toBe(56);
    expect(out.tables.animals).toEqual([{ id: 'a1' }]);
    expect(Object.keys(out.tables).sort()).toEqual(['animals', 'operations']);
  });

  it('a 55 backup migrates forward to 66 and 56–66 stamps are accepted', () => {
    const b55 = { format: 'gtho-v2-backup', format_version: 1, schema_version: 55, operation_id: 'op', tables: { operations: [{ schema_version: 55 }] } };
    expect(validateBackup(b55).valid).toBe(true);
    expect(migrateBackupForward(structuredClone(b55))).toMatchObject({ migrated: true, from: 55, to: 81 });
    expect(validateBackup({ ...b55, schema_version: 56 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 57 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 58 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 59 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 60 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 61 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 62 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 63 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 64 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 65 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 66 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 67 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 68 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 69 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 73 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 75 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 78 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 79 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 80 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 81 }).valid).toBe(true);
    expect(validateBackup({ ...b55, schema_version: 82 }).valid).toBe(false);
  });

  it('no client code is gated on 56', () => {
    const src = readFileSync(resolve(root, 'src/features/settings/member-management.js'), 'utf8');
    expect(src).not.toMatch(/schema-release/);
    expect(readFileSync(resolve(root, 'src/data/schema-release.js'), 'utf8')).not.toMatch(/MEMBER_RLS|isMemberRls/);
  });
});

describe('#536 migration 056 file shape', () => {
  it('stamps 56 once, inside one transaction', () => {
    expect(sql).toMatch(/UPDATE public\.operations SET schema_version = 56 WHERE schema_version < 56;/);
    expect(sql.match(/^BEGIN;$/gm)).toHaveLength(1);
    expect(sql.match(/^COMMIT;$/gm)).toHaveLength(1);
  });

  it('defines five SECURITY DEFINER STABLE helpers with a fixed search_path, executable by authenticated only', () => {
    const helpers = ['is_operation_member', 'is_operation_admin', 'is_operation_owner', 'operation_has_members', 'operation_member_row_exists'];
    for (const name of helpers) {
      expect(sql, name).toMatch(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([^)]*\\)\\s+RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS`));
      expect(sql, name).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon;`));
      expect(sql, name).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\)\\s+TO authenticated;`));
    }
    expect(sql.match(/SECURITY DEFINER SET search_path = public AS/g)).toHaveLength(5);
  });

  it('replaces the four 020 policies TO authenticated, including the upsert INSERT branch', () => {
    for (const cmd of ['select', 'insert', 'update', 'delete']) {
      expect(sql).toMatch(new RegExp(`DROP POLICY IF EXISTS operation_members_${cmd} ON public\\.operation_members;`));
      expect(sql).toMatch(new RegExp(`CREATE POLICY operation_members_${cmd} ON public\\.operation_members FOR ${cmd.toUpperCase()} TO authenticated`));
    }
    expect(sql).toMatch(/\(c\) upsert of an existing row in the same operation/);
    expect(sql).toMatch(/public\.operation_member_row_exists\(id, operation_id\)/);
    expect(sql).not.toMatch(/FORCE ROW LEVEL SECURITY|DISABLE ROW LEVEL SECURITY/i);
  });

  it('adds the SECURITY INVOKER update guard as a BEFORE UPDATE row trigger', () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.guard_operation_member_update\(\)\s+RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS/);
    expect(sql).toMatch(/CREATE TRIGGER operation_members_update_guard\s+BEFORE UPDATE ON public\.operation_members\s+FOR EACH ROW EXECUTE FUNCTION public\.guard_operation_member_update\(\);/);
  });
});
