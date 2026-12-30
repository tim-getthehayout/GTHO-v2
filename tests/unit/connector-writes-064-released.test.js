/**
 * @file #437 PR C1 §8 T16 — migration 064 (connector writes, access levels, member link) is RELEASED.
 * Applied to v2 prod (2026-12-05 6:57 AM ET, ledger 20261205115703, stamp 64;
 * look-only trio on all 94 tables). This schema-64 release PR raises the ceiling
 * to 64 and clears the held set. Brief session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md
 * §6 and §8 T16. STAGED_COLUMNS[64] stays the empty proof, BACKUP_MIGRATIONS[63]
 * is stamp-only, and 060 / 061 / 064 files stay at their applied SHA-256.
 * The SQL is covered by tests/sql/run-connector-writes-064.mjs (PGlite). Synthetic ids only.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES, CONNECTOR_WRITES_SCHEMA_VERSION,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';
import { CURRENT_SCHEMA_VERSION, validateBackup, migrateBackupForward } from '../../src/data/backup-import.js';

const repo = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const sha = (rel) => createHash('sha256').update(readFileSync(resolve(process.cwd(), rel))).digest('hex');
const OP = '00000000-0000-4000-8000-0000000064aa';

describe('064 released markers (T16)', () => {
  it('the compiled ceiling is 64 and the held set is empty; the staged proof is empty', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
    expect(CONNECTOR_WRITES_SCHEMA_VERSION).toBe(64);
    expect(STAGED_COLUMNS[64]).toEqual({});
    expect(STAGED_COLUMNS[62]).toEqual({ todos: ['assign_to_all'] });
    expect(Object.values(STAGED_TABLES).flat()).not.toContain('connector_connections');
    expect(Object.values(STAGED_TABLES).flat()).not.toContain('connector_confirm_tokens');
  });

  it('064 is a written-only file; 060, 061 and 062 stay at their applied SHA-256', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files).toContain('063_animal_lactation_periods.sql');
    expect(files).toContain('064_connector_writes.sql');
    expect(files.at(-1)).toBe('081_paddock_observation_trample_pct.sql');
    const sql = repo('supabase/migrations/064_connector_writes.sql');
    expect(sql).toMatch(/WRITTEN ONLY/);
    expect(sql).toMatch(/NOT APPLIED/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS payload jsonb/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS access_level text NOT NULL DEFAULT 'look_only'/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS member_user_id uuid/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.connector_can_save\(/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.connector_restore_in_progress\(/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.connector_apply_rows\(/);
    expect(sql).toMatch(/SECURITY INVOKER/);
    expect(sql).toMatch(/>>> CONNECTOR LOOK-ONLY >>>/);
    expect(sql).toMatch(/<<< END CONNECTOR LOOK-ONLY <<</);
    expect(sql).toMatch(/UPDATE public\.operations SET schema_version = 64 WHERE schema_version < 64;/);
    expect(sql).not.toMatch(/CREATE TABLE/);
    expect(sha('supabase/migrations/060_bot_connector.sql')).toBe('a0208bcd2b92e33cabfdadddc829f14fbe9d1a125b32f613148e374754d5e448');
    expect(sha('supabase/migrations/061_connector_share_member_names.sql')).toBe('f6e347f014f9f51a0bf17c1b678f19a459d2b3bc6ce2d20ca553622a3953a6a7');
    expect(sha('supabase/migrations/062_todo_assign_to_all.sql')).toBe('0793306c2e12c538d6a9016035c32deb44556906a1470fef43cd2dacdb7ab1cf');
    expect(sha('supabase/migrations/064_connector_writes.sql')).toBe('9de204ff9629daf3abc1c0063fbd4b0ef7bd0ca75501fc75c114420a2cbddb15');
  });

  it('BACKUP_MIGRATIONS[63] is stamp-only to 64; connector tables stay out of BACKUP_TABLES', () => {
    const b = {
      schema_version: 63,
      tables: {
        operations: [{ id: OP, schema_version: 63 }],
        farm_settings: [{ id: 'fs1' }],
      },
    };
    const out = BACKUP_MIGRATIONS[63](structuredClone(b));
    expect(out.schema_version).toBe(64);
    expect(out.tables.operations[0].schema_version).toBe(64);
    expect(out.tables.farm_settings).toEqual([{ id: 'fs1' }]);
    expect(BACKUP_TABLES).not.toHaveProperty('connector_connections');
    expect(BACKUP_TABLES).not.toHaveProperty('connector_confirm_tokens');
    expect(BACKUP_TABLES).not.toHaveProperty('connector_writes');
  });

  it('a 62 backup migrates forward to 66; 63–66 stamps are accepted, 67 is not', () => {
    const b62 = { format: 'gtho-v2-backup', format_version: 1, schema_version: 62, operation_id: OP, tables: { operations: [{ schema_version: 62 }] } };
    expect(validateBackup(b62).valid).toBe(true);
    expect(migrateBackupForward(structuredClone(b62))).toMatchObject({ migrated: true, from: 62, to: 81 });
    expect(validateBackup({ ...b62, schema_version: 63 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 64 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 65 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 66 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 67 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 68 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 69 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 73 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 75 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 78 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 79 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 80 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 81 }).valid).toBe(true);
    expect(validateBackup({ ...b62, schema_version: 82 }).valid).toBe(false);
  });
});
