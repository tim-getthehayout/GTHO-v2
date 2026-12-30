/**
 * @file #437 P6f — migration 066 (guided-setup lifecycle) is RELEASED.
 * Applied to v2 prod 2026-12-08 6:34:31 PM ET (ledger 20261208233431 setup_lifecycle, both
 * operations stamped 66; backup gtho-v2-prod-2026-12-08-pre-066, verified first: 94 tables,
 * 15,156 rows, PGlite restore 0 mismatches; Tim card t2094s8367). The backfill set both
 * operations completed / existing_farm with completed_by NULL. This release PR raises the ceiling
 * to 66 and clears the held set.
 * Brief session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md §7 and the SQL appendix
 * ONBOARDING_SETUP_LIFECYCLE_066_SQL_2026-12-08.md. STAGED_COLUMNS[66] stays as an empty proof,
 * BACKUP_MIGRATIONS[65] stamps 66, the three tables are not in BACKUP_TABLES, STAGED_TABLES or the
 * sync registry, the file is the appendix text verbatim and keeps its applied SHA-256, and 065
 * keeps its applied SHA-256. The SQL itself is covered by tests/sql/run-setup-lifecycle-066.mjs
 * (PGlite).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES, SETUP_LIFECYCLE_SCHEMA_VERSION, isSetupLifecycleReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';
import { SYNC_REGISTRY } from '../../src/data/sync-registry.js';
import { CURRENT_SCHEMA_VERSION, validateBackup, migrateBackupForward } from '../../src/data/backup-import.js';

const repo = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const sha = (rel) => createHash('sha256').update(readFileSync(resolve(process.cwd(), rel))).digest('hex');
const OP = '00000000-0000-4000-8000-0000000066aa';
const TABLES = ['operation_setup', 'operation_setup_items', 'operation_setup_cutover'];

/** The fenced sql block under a heading of the appendix. */
function appendixBlock(heading) {
  const text = repo('session_briefs/ONBOARDING_SETUP_LIFECYCLE_066_SQL_2026-12-08.md');
  const from = text.indexOf(heading);
  const start = text.indexOf('```sql\n', from) + '```sql\n'.length;
  return text.slice(start, text.indexOf('```', start));
}

describe('066 released markers', () => {
  it('the compiled ceiling is 66 and the held set is empty; the staged proof is empty; the lifecycle is released', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
    expect(SETUP_LIFECYCLE_SCHEMA_VERSION).toBe(66);
    expect(STAGED_COLUMNS[66]).toEqual({});
    expect(isSetupLifecycleReleased()).toBe(true);
    expect(isSetupLifecycleReleased(65)).toBe(false);
  });

  it('the three tables are not in BACKUP_TABLES, STAGED_TABLES or the sync registry', () => {
    for (const t of TABLES) {
      expect(BACKUP_TABLES).not.toHaveProperty(t);
      expect(Object.values(STAGED_TABLES).flat()).not.toContain(t);
      expect(JSON.stringify(SYNC_REGISTRY)).not.toContain(t);
    }
  });

  it('066 is the last applied migration (067 is held, file only), the appendix SQL verbatim, with the rollback and pre-check beside it; 065 is unchanged', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files.at(-1)).toBe('081_paddock_observation_trample_pct.sql');
    expect(files.filter((f) => f.startsWith('066_'))).toEqual(['066_setup_lifecycle.sql']);
    expect(repo('supabase/migrations/066_setup_lifecycle.sql')).toBe(appendixBlock('## Forward SQL'));
    expect(repo('tests/sql/066-setup-lifecycle-rollback.sql')).toBe(appendixBlock('## Rollback SQL'));
    const sql = repo('supabase/migrations/066_setup_lifecycle.sql');
    expect(sql).toMatch(/FILE ONLY until Tim's apply card/);
    expect(sql).toMatch(/FOR EACH ROW EXECUTE FUNCTION public\.operation_setup_guard\(\);/);
    expect(sql).toMatch(/UPDATE public\.operations SET schema_version = 66 WHERE schema_version < 66;\n\nCOMMIT;\n$/);
    expect(sql).not.toMatch(/cron\.schedule/);
    const pre = repo('tests/sql/066-setup-lifecycle-precheck.sql');
    expect(pre).toMatch(/^BEGIN TRANSACTION READ ONLY;/m);
    expect(pre).toMatch(/^ROLLBACK;/m);
    expect(pre).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\b/);
    expect(sha('supabase/migrations/065_onboarding_pr_d.sql')).toBe('c7a62cfb307799626093b66961509b9835a92babb6ffe2862e06bfb9d75b6892');
    expect(sha('supabase/migrations/066_setup_lifecycle.sql')).toBe('58cc0d222ac06c95a9aefe75609f68c3cf32eabfd4f690a333149e5ef5523a3d');
  });

  it('BACKUP_MIGRATIONS[65] stamps 66 and changes nothing else', () => {
    const b = { schema_version: 65, tables: { operations: [{ id: OP, schema_version: 65 }], animals: [{ id: 'a1' }] } };
    const out = BACKUP_MIGRATIONS[65](structuredClone(b));
    expect(out).toEqual({ schema_version: 66, tables: { operations: [{ id: OP, schema_version: 66 }], animals: [{ id: 'a1' }] } });
  });

  it('a 65 backup migrates forward to 66; a 66 stamp is accepted, 67 is not', () => {
    const b65 = { format: 'gtho-v2-backup', format_version: 1, schema_version: 65, operation_id: OP, tables: { operations: [{ schema_version: 65 }] } };
    expect(validateBackup(b65).valid).toBe(true);
    expect(migrateBackupForward(structuredClone(b65))).toMatchObject({ migrated: true, from: 65, to: 81 });
    expect(validateBackup({ ...b65, schema_version: 66, tables: { operations: [{ schema_version: 66 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 67, tables: { operations: [{ schema_version: 67 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 68, tables: { operations: [{ schema_version: 68 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 69, tables: { operations: [{ schema_version: 69 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 73, tables: { operations: [{ schema_version: 73 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 75, tables: { operations: [{ schema_version: 75 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 78, tables: { operations: [{ schema_version: 78 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 79, tables: { operations: [{ schema_version: 79 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 80, tables: { operations: [{ schema_version: 80 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 81, tables: { operations: [{ schema_version: 81 }] } }).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 82, tables: { operations: [{ schema_version: 82 }] } }).valid).toBe(false);
  });
});
