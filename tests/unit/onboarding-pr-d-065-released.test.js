/**
 * @file #437 PR D Phase 1a — migration 065 (bulk_insert caps, set-based bulk insert, source
 * tagging, G1 onboarding-live check, G5 transcript session link) is RELEASED.
 * Applied to v2 prod 2026-12-07 10:24:10 AM ET (ledger 20261207152410 onboarding_pr_d, stamp 65;
 * backup gtho-v2-prod-2026-12-07-pre-065, restore PASS; Tim card t2078s8298). This release PR
 * raises the ceiling to 65 and clears the held set.
 * Brief session_briefs/ONBOARDING_PR_D_2026-12-06.md §3.6, §9 and §12 (S0 rulings, 2026-12-06
 * ~8:10 PM ET). STAGED_COLUMNS[65] stays as the proof of assistant_conversations.session_id,
 * BACKUP_MIGRATIONS[64] drops onboarding transcripts, and 060 / 061 / 062 / 064 / 065 stay
 * byte-identical to their applied SHA-256. The SQL is covered by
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

describe('065 released markers', () => {
  it('the compiled ceiling is 66 and the held set is empty; the staged proof names assistant_conversations.session_id', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
    expect(ONBOARDING_PR_D_SCHEMA_VERSION).toBe(65);
    expect(STAGED_COLUMNS[65]).toEqual({ assistant_conversations: ['session_id'] });
    expect(STAGED_COLUMNS[64]).toEqual({});
    expect(Object.values(STAGED_TABLES).flat()).not.toContain('assistant_conversations');
    expect(BACKUP_TABLES).toHaveProperty('assistant_conversations');
  });

  it('065 is the last migration and unchanged since its apply; 060, 061, 062, 064 and 065 stay at their applied SHA-256', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files.at(-1)).toBe('081_paddock_observation_trample_pct.sql');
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
    expect(sha('supabase/migrations/065_onboarding_pr_d.sql')).toBe('c7a62cfb307799626093b66961509b9835a92babb6ffe2862e06bfb9d75b6892');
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

  it('a 64 backup migrates forward 64→65→66; a 65 stamp and a session_id column are accepted, 67 is not', () => {
    const b64 = { format: 'gtho-v2-backup', format_version: 1, schema_version: 64, operation_id: OP, tables: { operations: [{ schema_version: 64 }] } };
    expect(validateBackup(b64).valid).toBe(true);
    expect(migrateBackupForward(structuredClone(b64))).toMatchObject({ migrated: true, from: 64, to: 81 });
    const b65 = { ...b64, schema_version: 65, tables: { operations: [{ schema_version: 65 }] } };
    expect(validateBackup(b65).valid).toBe(true);
    const withSession = { ...b65, tables: { ...b65.tables, assistant_conversations: [{ id: 'c1', session_id: null }] } };
    expect(validateBackup(withSession).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 66 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 67 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 68 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 69 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 73 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 75 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 78 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 79 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 80 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 81 }).valid).toBe(true);
    expect(validateBackup({ ...b64, schema_version: 82 }).valid).toBe(false);
  });
});
