/**
 * @file Guided-setup 60-day window — migration 071 is RELEASED:
 * ceiling 76, nothing held (file name kept from the held PR).
 * The SQL behaviour is asserted from the file, not a database.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS,
  GUIDED_SETUP_60_DAY_SCHEMA_VERSION, isGuidedSetup60DayReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';

const ROOT = path.resolve(__dirname, '../..');
const SQL = readFileSync(path.join(ROOT, 'supabase/migrations/071_guided_setup_60_days.sql'), 'utf8');
const code = SQL.replace(/--[^\n]*/g, '');

describe('071 guided-setup 60-day window released bookkeeping', () => {
  it('ceiling 76, nothing held, empty staged proof, gate on', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77]);
    expect(GUIDED_SETUP_60_DAY_SCHEMA_VERSION).toBe(71);
    expect(STAGED_COLUMNS[71]).toEqual({});
    expect(isGuidedSetup60DayReleased()).toBe(true);
    expect(isGuidedSetup60DayReleased(71, [71])).toBe(false);
    expect(isGuidedSetup60DayReleased(70, [])).toBe(false);
    expect(isGuidedSetup60DayReleased(70, [71])).toBe(false);
    expect(isGuidedSetup60DayReleased(71, [])).toBe(true);
    expect(isGuidedSetup60DayReleased(72, [])).toBe(true);
    expect(isGuidedSetup60DayReleased(70.5, [])).toBe(false);
    expect(isGuidedSetup60DayReleased('71', [])).toBe(false);
  });

  it('backup 70 → 71 is a no-op stamp; onboarding_sessions is not a backup table', () => {
    const b = { schema_version: 70, tables: { operations: [{ id: 'op', schema_version: 70 }] } };
    const out = BACKUP_MIGRATIONS[70](structuredClone(b));
    expect(out.schema_version).toBe(71);
    expect(out.tables.operations[0].schema_version).toBe(71);
    expect(Object.keys(out.tables)).toEqual(['operations']);
    expect(Object.keys(BACKUP_TABLES)).not.toContain('onboarding_sessions');
  });

  it('074 is the newest file; 071 keeps the 60-day check, column comment, stamp 71, no session write, idempotent', () => {
    const files = readdirSync(path.join(ROOT, 'supabase/migrations')).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
    expect(files.at(-1)).toBe('077_certification_seasons_supplements_attachments.sql');
    expect(files[files.indexOf('070_signup_alerts.sql') + 1]).toBe('071_guided_setup_60_days.sql');
    expect(SQL).toContain("FILE ONLY until Tim's apply card with a verified backup");
    expect(code).toMatch(/DROP CONSTRAINT IF EXISTS onboarding_sessions_expires_check/);
    expect(code).toMatch(/ADD CONSTRAINT onboarding_sessions_expires_check\s+CHECK \(expires_at > started_at AND expires_at <= started_at \+ interval '60 days'\)/);
    expect(code).toMatch(/COMMENT ON COLUMN public\.onboarding_sessions\.expires_at/);
    expect(code).toContain('The DB allows up to 60 days from started_at');
    expect(code).toMatch(/schema_version = 71 WHERE schema_version < 71/);
    expect(code).not.toMatch(/(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(public\.)?onboarding_sessions/i);
    expect(code).not.toMatch(/CREATE POLICY|\bGRANT\b|\bREVOKE\b|CREATE (OR REPLACE )?FUNCTION|ENABLE ROW LEVEL SECURITY|CREATE TRIGGER/i);
    expect(code).toMatch(/\bBEGIN\s*;/);
    expect(code).toMatch(/\bCOMMIT\s*;/);
  });
});
