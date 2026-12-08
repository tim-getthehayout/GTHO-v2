/**
 * @file #437 P6f — migration 066 (guided-setup lifecycle) is held. Brief
 * session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md §7 and the SQL appendix
 * ONBOARDING_SETUP_LIFECYCLE_066_SQL_2026-12-08.md. RELEASED stays 65, HELD [66], STAGED_COLUMNS[66]
 * is an empty proof, BACKUP_MIGRATIONS[65] stamps 66, the three tables are not in BACKUP_TABLES,
 * STAGED_TABLES or the sync registry, the file is the appendix text verbatim, and 065 keeps its
 * applied SHA-256. The SQL itself is covered by tests/sql/run-setup-lifecycle-066.mjs (PGlite).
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
import { CURRENT_SCHEMA_VERSION, validateBackup } from '../../src/data/backup-import.js';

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

describe('066 held markers', () => {
  it('RELEASED stays 65; 66 is held; the staged proof is empty; the lifecycle is not released', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(65);
    expect(CURRENT_SCHEMA_VERSION).toBe(65);
    expect(HELD_SCHEMA_VERSIONS).toEqual([66]);
    expect(SETUP_LIFECYCLE_SCHEMA_VERSION).toBe(66);
    expect(STAGED_COLUMNS[66]).toEqual({});
    expect(isSetupLifecycleReleased()).toBe(false);
    expect(isSetupLifecycleReleased(66)).toBe(true);
  });

  it('the three tables are not in BACKUP_TABLES, STAGED_TABLES or the sync registry', () => {
    for (const t of TABLES) {
      expect(BACKUP_TABLES).not.toHaveProperty(t);
      expect(Object.values(STAGED_TABLES).flat()).not.toContain(t);
      expect(JSON.stringify(SYNC_REGISTRY)).not.toContain(t);
    }
  });

  it('066 is the last migration, the appendix SQL verbatim, with the rollback and pre-check beside it; 065 is unchanged', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files.at(-1)).toBe('066_setup_lifecycle.sql');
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
  });

  it('BACKUP_MIGRATIONS[65] stamps 66 and changes nothing else', () => {
    const b = { schema_version: 65, tables: { operations: [{ id: OP, schema_version: 65 }], animals: [{ id: 'a1' }] } };
    const out = BACKUP_MIGRATIONS[65](structuredClone(b));
    expect(out).toEqual({ schema_version: 66, tables: { operations: [{ id: OP, schema_version: 66 }], animals: [{ id: 'a1' }] } });
  });

  it('a 65 backup is accepted; a 66 stamp is refused while 066 is held', () => {
    const b65 = { format: 'gtho-v2-backup', format_version: 1, schema_version: 65, operation_id: OP, tables: { operations: [{ schema_version: 65 }] } };
    expect(validateBackup(b65).valid).toBe(true);
    expect(validateBackup({ ...b65, schema_version: 66, tables: { operations: [{ schema_version: 66 }] } }).valid).toBe(false);
  });
});
