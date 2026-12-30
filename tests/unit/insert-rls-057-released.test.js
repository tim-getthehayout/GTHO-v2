/**
 * @file #388 insert RLS — migration 057 is RELEASED. Applied to v2 prod 2026-12-02
 * 5:46 PM ET (ledger 20261202224623). The schema-64 release PR raises the ceiling to 64.
 * Release wiring and file-shape proofs. The RLS behaviour itself is covered on a disposable
 * PGlite database by tests/sql/run-insert-rls.mjs (brief I.5 + T1–T3).
 * Brief: session_briefs/SYNC_SERVER_GUARDS_2026-11-18.md Part I.7.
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
const sql = readFileSync(resolve(root, 'supabase/migrations/057_insert_rls_anon_revoke.sql'), 'utf8');

describe('#388 migration 057 is released', () => {
  it('the compiled ceiling is 64 and the held set is empty', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
  });

  it('has an empty staged-column proof and no staged table (policy, grant and RPC only)', () => {
    expect(STAGED_COLUMNS[57]).toEqual({});
    expect(STAGED_TABLES[57]).toBeUndefined();
    expect(sql).not.toMatch(/\bCREATE TABLE\b|\bADD COLUMN\b|\bDROP COLUMN\b|\bALTER COLUMN\b/i);
    expect(sql).toMatch(/DROP TABLE IF EXISTS public\._bak_t1171_alfalfa_20261122;/);
  });

  it('BACKUP_MIGRATIONS[56] only stamps 57 and leaves every table alone', () => {
    expect(BACKUP_MIGRATIONS[56]).toBeTypeOf('function');
    const backup = {
      schema_version: 56,
      tables: { operations: [{ id: 'op', schema_version: 56 }], animals: [{ id: 'a1' }] },
    };
    const out = BACKUP_MIGRATIONS[56](structuredClone(backup));
    expect(out.schema_version).toBe(57);
    expect(out.tables.operations[0].schema_version).toBe(57);
    expect(out.tables.animals).toEqual([{ id: 'a1' }]);
    expect(Object.keys(out.tables).sort()).toEqual(['animals', 'operations']);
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

  it('no client code is gated on 57', () => {
    expect(readFileSync(resolve(root, 'src/data/schema-release.js'), 'utf8')).not.toMatch(/isInsertRls|INSERT_RLS_SCHEMA/);
  });
});

describe('#388 migration 057 file shape', () => {
  it('stamps 57 once, inside one transaction, and drops the bak table first', () => {
    expect(sql).toMatch(/UPDATE public\.operations SET schema_version = 57 WHERE schema_version < 57;/);
    expect(sql.match(/^BEGIN;$/gm)).toHaveLength(1);
    expect(sql.match(/^COMMIT;$/gm)).toHaveLength(1);
    const begin = sql.indexOf('BEGIN;');
    const drop = sql.indexOf('DROP TABLE IF EXISTS public._bak_t1171_alfalfa_20261122;');
    const firstPolicy = sql.indexOf('DROP POLICY IF EXISTS');
    expect(drop).toBeGreaterThan(begin);
    expect(firstPolicy).toBeGreaterThan(drop);
  });

  it('replaces INSERT policies TO authenticated with is_operation_member on the 47 tables', () => {
    const tables = [
      'ai_bulls', 'amendment_locations', 'amendments', 'animal_bcs_scores', 'animal_breeding_records',
      'animal_calving_records', 'animal_classes', 'animal_group_memberships', 'animal_heat_records',
      'animal_notes', 'animal_treatments', 'animal_weight_records', 'animals', 'batch_adjustments',
      'batch_location_balances', 'batch_moves', 'batch_nutritional_profiles', 'batches',
      'event_feed_check_items', 'event_feed_checks', 'event_feed_entries', 'event_group_windows',
      'event_paddock_windows', 'events', 'farm_settings', 'farms', 'feed_types', 'forage_types',
      'groups', 'harvest_event_fields', 'harvest_events', 'input_product_categories', 'input_products',
      'locations', 'manure_batch_transactions', 'manure_batches', 'npk_price_history',
      'paddock_observations', 'soil_tests', 'spreaders', 'submissions', 'survey_draft_entries',
      'surveys', 'todo_assignments', 'todos', 'treatment_categories', 'treatment_types',
    ];
    expect(tables).toHaveLength(47);
    for (const table of tables) {
      expect(sql, table).toMatch(new RegExp(`DROP POLICY IF EXISTS ${table}_insert ON public\\.${table};`));
      expect(sql, table).toMatch(new RegExp(`CREATE POLICY ${table}_insert ON public\\.${table}\\s+FOR INSERT TO authenticated\\s+WITH CHECK \\(public\\.is_operation_member\\(operation_id\\)\\);`));
    }
    expect(sql).not.toMatch(/operation_members_insert/);
    expect(sql).not.toMatch(/FORCE ROW LEVEL SECURITY|DISABLE ROW LEVEL SECURITY/i);
    expect(sql).not.toMatch(/\bis_bot\s*\(/);
  });

  it('tightens operations, app_logs and user_preferences INSERT policies per Ex1', () => {
    expect(sql).toMatch(/CREATE POLICY operations_insert ON public\.operations\s+FOR INSERT TO authenticated\s+WITH CHECK \(true\);/);
    expect(sql).toMatch(/CREATE POLICY app_logs_insert ON public\.app_logs\s+FOR INSERT TO authenticated\s+WITH CHECK \(/);
    expect(sql).toMatch(/user_id = \(SELECT auth\.uid\(\)\)\s+AND \(operation_id IS NULL OR public\.is_operation_member\(operation_id\)\)/);
    expect(sql).toMatch(/CREATE POLICY user_preferences_insert ON public\.user_preferences\s+FOR INSERT TO authenticated\s+WITH CHECK \(user_id = \(SELECT auth\.uid\(\)\)\);/);
  });

  it('revokes anon writes, hardens both claim RPCs, and keeps the two-argument signatures', () => {
    expect(sql).toMatch(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon;/);
    expect(sql).toMatch(/ALTER DEFAULT PRIVILEGES FOR ROLE %s IN SCHEMA public REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON TABLES FROM anon/);
    expect(sql).toMatch(/AND pg_has_role\(current_user, defaclrole, 'MEMBER'\)/);
    expect(sql).toMatch(/RAISE NOTICE '057 skipping default-privilege grantor % \(current_user is not a member\)'/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.claim_invite_by_token\(p_token uuid, p_user_id uuid\)/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.claim_pending_invite\(p_email text, p_user_id uuid\)/);
    expect(sql).toMatch(/SET search_path = public, pg_temp/g);
    expect(sql.match(/SET search_path = public, pg_temp/g)).toHaveLength(2);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.claim_invite_by_token\(uuid, uuid\) FROM PUBLIC, anon;/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.claim_pending_invite\(text, uuid\) FROM PUBLIC, anon;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.claim_invite_by_token\(uuid, uuid\) TO authenticated;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.claim_pending_invite\(text, uuid\) TO authenticated;/);
    expect(sql).toMatch(/p_user_id IS DISTINCT FROM auth\.uid\(\)/);
    expect(sql).toMatch(/lower\(auth\.jwt\(\) ->> 'email'\) IS DISTINCT FROM lower\(p_email\)/);
  });
});
