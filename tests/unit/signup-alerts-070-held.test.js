/**
 * @file Signup alert (brief design-scratch/SIGNUP_ALERT_2026-12-14.md §4, §8 test 10) — 070 signup_alerts is RELEASED:
 * ceiling 76, nothing held, nothing reads it (file name kept from the held PR). The SQL behaviour (trigger, Vault, privileges, backfill;
 * tests 1–9) is in tests/sql/run-signup-alerts-070.mjs; the function in tests/unit/signup-alert/.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, SIGNUP_ALERTS_SCHEMA_VERSION, isSignupAlertsReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';

const ROOT = path.resolve(__dirname, '../..');
const SQL = readFileSync(path.join(ROOT, 'supabase/migrations/070_signup_alerts.sql'), 'utf8');

describe('070 signup_alerts released bookkeeping', () => {
  it('ceiling 76, nothing held, empty staged proof, gate on', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77]);
    expect(SIGNUP_ALERTS_SCHEMA_VERSION).toBe(70);
    expect(STAGED_COLUMNS[70]).toEqual({});
    expect(isSignupAlertsReleased()).toBe(true);
    expect(isSignupAlertsReleased(70, [70])).toBe(false);
    expect(isSignupAlertsReleased(70, [])).toBe(true);
    expect(isSignupAlertsReleased(69, [])).toBe(false);
  });

  it('backup 69 → 70 is a no-op stamp; signup_alerts is server only, never in a farm backup', () => {
    const b = { schema_version: 69, tables: { operations: [{ id: 'op', schema_version: 69 }] } };
    const out = BACKUP_MIGRATIONS[69](structuredClone(b)) ?? b;
    expect(out.schema_version).toBe(70);
    expect(out.tables.operations[0].schema_version).toBe(70);
    expect(Object.keys(out.tables)).toEqual(['operations']);
    expect(Object.keys(BACKUP_TABLES)).not.toContain('signup_alerts');
  });

  it('070 keeps its SQL: pg_net, a server-only table, the guarded trigger, Vault-keyed calls, stamp 70; 074 is the newest file', () => {
    const files = readdirSync(path.join(ROOT, 'supabase/migrations')).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
    expect(files).toContain('070_signup_alerts.sql');
    expect(files.at(-1)).toBe('077_certification_seasons_supplements_attachments.sql');
    expect(SQL).toContain('CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;');
    expect(SQL).toMatch(/user_id\s+uuid NOT NULL UNIQUE REFERENCES auth\.users\(id\) ON DELETE CASCADE/);
    expect(SQL).toMatch(/REVOKE ALL ON TABLE public\.signup_alerts FROM PUBLIC, anon, authenticated;/);
    expect(SQL).toMatch(/GRANT ALL ON TABLE public\.signup_alerts TO service_role;/);
    expect(SQL).not.toMatch(/GRANT[^;]*ON TABLE public\.signup_alerts TO (anon|authenticated)/i);
    expect(SQL).toMatch(/ALTER TABLE public\.signup_alerts ENABLE ROW LEVEL SECURITY/);
    expect(SQL).toMatch(/connector_onboarding_live ON public\.signup_alerts AS RESTRICTIVE/);
    expect(SQL.match(/CREATE POLICY/g)).toHaveLength(1); // only the restrictive one: no client ever sees a row
    expect(SQL).toMatch(/AFTER INSERT OR UPDATE ON public\.user_profiles\s+FOR EACH ROW\s+WHEN \(NEW\.profile_completed_at IS NOT NULL AND NEW\.grandfathered IS NOT TRUE\)/);
    expect(SQL).toContain("name = 'signup_alert_function_url'");
    expect(SQL).toContain("name = 'signup_alert_trigger_secret'");
    expect(SQL).not.toMatch(/https?:\/\//); // the function URL lives in Vault, never in the file
    expect(SQL).toMatch(/schema_version = 70 WHERE schema_version < 70/);
    expect(SQL).not.toMatch(/CREATE TRIGGER[^;]*ON auth\./i); // no auth trigger: signup can never be blocked
    expect(SQL).not.toMatch(/vault\.create_secret/); // Vault entries are Tim's card, never the migration
  });

  it('the pre-check and rollback sit beside it; clone and demo scripts never create the Vault entries', () => {
    expect(readFileSync(path.join(ROOT, 'tests/sql/070-signup-alerts-precheck.sql'), 'utf8')).toMatch(/to_regclass\('public\.signup_alerts'\)/);
    const rb = readFileSync(path.join(ROOT, 'tests/sql/070-signup-alerts-rollback.sql'), 'utf8');
    expect(rb).toMatch(/DROP TRIGGER IF EXISTS signup_alert_on_profile_complete/);
    expect(rb).toMatch(/DROP TABLE IF EXISTS public\.signup_alerts/);
    for (const f of readdirSync(path.join(ROOT, 'scripts'))) {
      if (!/\.(m?js|sh|sql)$/.test(f)) continue;
      expect(readFileSync(path.join(ROOT, 'scripts', f), 'utf8'), f).not.toMatch(/signup_alert_(function_url|trigger_secret)/);
    }
  });
});
