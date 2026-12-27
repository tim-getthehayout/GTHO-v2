/**
 * @file Signup hardening (brief SIGNUP_HARDENING_2026-12-14 §5, §7) — 069 user_profiles is RELEASED: ceiling 73,
 * 74 held, profile storage and the email + profile gate are on. The SQL behaviour (RLS, guard, grandfather backfill;
 * tests 12, 19, 24) is in tests/sql/run-user-profiles-069.mjs.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, USER_PROFILES_SCHEMA_VERSION, isUserProfilesReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';

const ROOT = path.resolve(__dirname, '../..');
const SQL = readFileSync(path.join(ROOT, 'supabase/migrations/069_user_profiles.sql'), 'utf8');

describe('069 user_profiles released bookkeeping', () => {
  it('ceiling 76, nothing held, empty staged proof, gate on', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77]);
    expect(USER_PROFILES_SCHEMA_VERSION).toBe(69);
    expect(STAGED_COLUMNS[69]).toEqual({});
    expect(isUserProfilesReleased()).toBe(true);
    expect(isUserProfilesReleased(69, [69])).toBe(false);
    expect(isUserProfilesReleased(69, [])).toBe(true);
    expect(isUserProfilesReleased(68, [])).toBe(false);
  });

  it('backup 68 → 69 is a no-op stamp; user_profiles is per person, never in a farm backup', () => {
    const b = { schema_version: 68, tables: { operations: [{ id: 'op', schema_version: 68 }] } };
    const out = BACKUP_MIGRATIONS[68](structuredClone(b)) ?? b;
    expect(out.schema_version).toBe(69);
    expect(Object.keys(out.tables)).toEqual(['operations']);
    expect(Object.keys(BACKUP_TABLES)).not.toContain('user_profiles');
  });

  it('069 sits just before 070; own-row RLS with (select auth.uid()), no delete, bots refused, stamp 69', () => {
    const files = readdirSync(path.join(ROOT, 'supabase/migrations')).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
    expect(files[files.indexOf('069_user_profiles.sql') + 1]).toBe('070_signup_alerts.sql');
    expect(files.at(-1)).toBe('077_certification_seasons_supplements_attachments.sql');
    expect(SQL).toMatch(/ENABLE ROW LEVEL SECURITY/);
    for (const p of ['user_profiles_own_select', 'user_profiles_own_insert', 'user_profiles_own_update']) expect(SQL).toContain('CREATE POLICY ' + p);
    expect(SQL.match(/\(SELECT auth\.uid\(\)\)/gi)?.length).toBeGreaterThanOrEqual(3);
    expect(SQL).not.toMatch(/FOR DELETE/i);
    expect(SQL).toMatch(/connector_onboarding_live ON public\.user_profiles AS RESTRICTIVE/);
    expect(SQL).toMatch(/REVOKE ALL ON (TABLE )?public\.user_profiles FROM PUBLIC/i);
    expect(SQL).not.toMatch(/GRANT (INSERT|UPDATE)[^;]*\bgrandfathered\b[^;]*TO authenticated/i);
    expect(SQL).toMatch(/schema_version = 69 WHERE schema_version < 69/);
    expect(SQL).not.toMatch(/UPDATE auth\.users|DELETE FROM auth\.users|CREATE TRIGGER[^;]*ON auth\./i); // no auth trigger: signup can never be blocked
  });

  it('the pre-check and rollback sit beside it', () => {
    expect(readFileSync(path.join(ROOT, 'tests/sql/069-user-profiles-precheck.sql'), 'utf8')).toMatch(/to_regclass\('public\.user_profiles'\)/);
    expect(readFileSync(path.join(ROOT, 'tests/sql/069-user-profiles-rollback.sql'), 'utf8')).toMatch(/DROP TABLE[^;]*user_profiles/i);
  });
});
