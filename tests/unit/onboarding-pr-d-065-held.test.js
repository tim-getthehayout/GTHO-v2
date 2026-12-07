/**
 * @file #437 PR D Phase 1a — migration 065 (bulk_insert caps, set-based bulk insert, source
 * tagging, G1 onboarding-live check, G5 transcript session link) is held.
 * Brief session_briefs/ONBOARDING_PR_D_2026-12-06.md §3.6, §9 and §12 (S0 rulings, 2026-12-06
 * ~8:10 PM ET). RELEASED stays 64, HELD [65], STAGED_COLUMNS[65] proves
 * assistant_conversations.session_id, BACKUP_MIGRATIONS[64] defaults it to null, and 060 / 061 /
 * 062 / 064 stay byte-identical to their applied SHA-256. The SQL is covered by
 * tests/sql/run-onboarding-pr-d-065.mjs (PGlite). Synthetic ids only.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES, ONBOARDING_PR_D_SCHEMA_VERSION,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';
import { CURRENT_SCHEMA_VERSION, validateBackup, migrateBackupForward } from '../../src/data/backup-import.js';

const repo = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const sha = (rel) => createHash('sha256').update(readFileSync(resolve(process.cwd(), rel))).digest('hex');
const OP = '00000000-0000-4000-8000-0000000065aa';

describe('065 held markers', () => {
  it('RELEASED stays 64; 65 is held; the staged proof names assistant_conversations.session_id', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(64);
    expect(CURRENT_SCHEMA_VERSION).toBe(64);
    expect(HELD_SCHEMA_VERSIONS).toEqual([65]);
    expect(ONBOARDING_PR_D_SCHEMA_VERSION).toBe(65);
    expect(STAGED_COLUMNS[65]).toEqual({ assistant_conversations: ['session_id'] });
    expect(STAGED_COLUMNS[64]).toEqual({});
    expect(Object.values(STAGED_TABLES).flat()).not.toContain('assistant_conversations');
    expect(BACKUP_TABLES).toHaveProperty('assistant_conversations');
  });

  it('065 is a written-only file and the last migration; 060, 061, 062 and 064 stay at their applied SHA-256', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files.at(-1)).toBe('065_onboarding_pr_d.sql');
    expect(files.filter((f) => f.startsWith('058_'))).toEqual([]);
    const sql = repo('supabase/migrations/065_onboarding_pr_d.sql');
    expect(sql).toMatch(/WRITTEN ONLY \/ NOT APPLIED/);
    expect(sql).toMatch(/row_count BETWEEN 1 AND 200 OR \(tool = 'bulk_insert' AND row_count BETWEEN 1 AND 400\)/);
    expect(sql).toMatch(/tool = 'bulk_insert' AND octet_length\(payload::text\) <= 1048576/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS source_document text/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.connector_session_live\(\)/);
    expect(sql).toMatch(/>>> CONNECTOR ONBOARDING LIVE >>>/);
    expect(sql).toMatch(/<<< END CONNECTOR ONBOARDING LIVE <<</);
    expect(sql).toMatch(/jsonb_populate_recordset/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES public\.onboarding_sessions\(id\)/);
    expect(sql).toMatch(/UPDATE public\.operations SET schema_version = 65 WHERE schema_version < 65;/);
    expect(sql).not.toMatch(/CREATE TABLE/);
    expect(sql).not.toMatch(/cron\.schedule/);
    expect(sha('supabase/migrations/060_bot_connector.sql')).toBe('a0208bcd2b92e33cabfdadddc829f14fbe9d1a125b32f613148e374754d5e448');
    expect(sha('supabase/migrations/061_connector_share_member_names.sql')).toBe('f6e347f014f9f51a0bf17c1b678f19a459d2b3bc6ce2d20ca553622a3953a6a7');
    expect(sha('supabase/migrations/062_todo_assign_to_all.sql')).toBe('0793306c2e12c538d6a9016035c32deb44556906a1470fef43cd2dacdb7ab1cf');
    expect(sha('supabase/migrations/064_connector_writes.sql')).toBe('9de204ff9629daf3abc1c0063fbd4b0ef7bd0ca75501fc75c114420a2cbddb15');
  });

  it('BACKUP_MIGRATIONS[64] stamps 65, adds no session_id and drops any onboarding transcript (§13 ruling 3)', () => {
    const b = {
      schema_version: 64,
      tables: {
        operations: [{ id: OP, schema_version: 64 }],
        assistant_conversations: [{ id: 'c1' }, { id: 'c2', session_id: 's-1' }],
        assistant_transcript_turns: [{ id: 't1', conversation_id: 'c1' }, { id: 't2', conversation_id: 'c2' }],
      },
    };
    const out = BACKUP_MIGRATIONS[64](structuredClone(b));
    expect(out.schema_version).toBe(65);
    expect(out.tables.operations[0].schema_version).toBe(65);
    expect(out.tables.assistant_conversations).toEqual([{ id: 'c1' }]);
    expect(out.tables.assistant_transcript_turns).toEqual([{ id: 't1', conversation_id: 'c1' }]);
    expect(BACKUP_MIGRATIONS[64]({ schema_version: 64, tables: {} }).schema_version).toBe(65);
  });

  it('a 64 backup is accepted; a 65 stamp or a session_id column is refused while 065 is held', () => {
    const b64 = { format: 'gtho-v2-backup', format_version: 1, schema_version: 64, operation_id: OP, tables: { operations: [{ schema_version: 64 }] } };
    expect(validateBackup(b64).valid).toBe(true);
    expect(migrateBackupForward(structuredClone(b64))).toMatchObject({ migrated: false, from: 64, to: 64 });
    expect(validateBackup({ ...b64, tables: { operations: [{ schema_version: 65 }] } }).valid).toBe(false);
    const withSession = { ...b64, tables: { ...b64.tables, assistant_conversations: [{ id: 'c1', session_id: null }] } };
    expect(validateBackup(withSession)).toMatchObject({ valid: false });
    expect(validateBackup(withSession).error).toMatch(/unreleased schema 65/);
  });
});
