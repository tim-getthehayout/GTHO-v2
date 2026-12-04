/**
 * @file #437 PR B §6 Q-T3 — migration 061 (farm_settings.connector_share_member_names) is held.
 * Brief BOT_CONNECTOR_PR_B_2026-12-04.md §6 and §9 test 10. RELEASED stays 60, HELD [61, 62],
 * STAGED_COLUMNS[61] names the column, BACKUP_MIGRATIONS[60] adds it as false when absent, the
 * entity neither sends nor reads it below 61, and the switch is hidden until release.
 * The SQL is covered by tests/sql/run-connector-share-members-061.mjs (PGlite).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES, CONNECTOR_SHARE_MEMBERS_SCHEMA_VERSION,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';
import * as FarmSetting from '../../src/entities/farm-setting.js';
import { isShareMemberNamesReleased, setShareMemberNames, getShareMemberNames, canChangeShareMemberNames } from '../../src/features/connector/client/share-member-names.js';
import { renderShareMemberNamesToggle } from '../../src/features/connector/share-toggle.js';
import { OWNER_ONLY_COLUMNS } from '../../src/features/connector/table-rules.js';

const repo = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const OP = '00000000-0000-4000-8000-0000000061aa';
const FARM = '00000000-0000-4000-8000-0000000061bb';

beforeAll(() => setLocale('en', enLocale));

describe('061 held markers', () => {
  it('RELEASED stays 60; 61 is held; the staged proof names the one column', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(60);
    expect(HELD_SCHEMA_VERSIONS).toEqual([61, 62]);
    expect(CONNECTOR_SHARE_MEMBERS_SCHEMA_VERSION).toBe(61);
    expect(STAGED_COLUMNS[61]).toEqual({ farm_settings: ['connector_share_member_names'] });
    expect(STAGED_COLUMNS[60]).toEqual({});
    expect(Object.values(STAGED_TABLES).flat()).not.toContain('farm_settings');
  });

  it('061 is present and unchanged from its SHA-256; 062 is the newest file', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files).toContain('061_connector_share_member_names.sql');
    expect(files.at(-1)).toBe('062_todo_assign_to_all.sql');
    expect(files.filter((f) => f.startsWith('058_'))).toEqual([]);
    const sql = repo('supabase/migrations/061_connector_share_member_names.sql');
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS connector_share_member_names boolean NOT NULL DEFAULT false/);
    expect(sql).toMatch(/DROP INDEX IF EXISTS public\.connector_connections_farm_assistant_unique/);
    expect(sql).toMatch(/WRITTEN ONLY/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.connector_begin_call\(/);
    expect(sql).not.toMatch(/operation_members_.*POLICY|CREATE POLICY/i);
    expect(sql).not.toMatch(/ON public\.operations\b.*connector_share/);
    const sha060 = createHash('sha256').update(readFileSync(resolve(process.cwd(), 'supabase/migrations/060_bot_connector.sql'))).digest('hex');
    // The applied 060 (PROJECT_CHANGELOG, schema-60 release): never amended.
    expect(sha060).toBe('a0208bcd2b92e33cabfdadddc829f14fbe9d1a125b32f613148e374754d5e448');
    const sha061 = createHash('sha256').update(readFileSync(resolve(process.cwd(), 'supabase/migrations/061_connector_share_member_names.sql'))).digest('hex');
    expect(sha061).toBe('f6e347f014f9f51a0bf17c1b678f19a459d2b3bc6ce2d20ca553622a3953a6a7');
  });

  it('BACKUP_MIGRATIONS[60] adds the column as false only when absent, and stamps 61', () => {
    const b = {
      schema_version: 60,
      tables: {
        operations: [{ id: OP, schema_version: 60 }],
        farm_settings: [{ id: 'fs1', farm_id: FARM }, { id: 'fs2', farm_id: FARM, connector_share_member_names: true }],
      },
    };
    const out = BACKUP_MIGRATIONS[60](structuredClone(b));
    expect(out.schema_version).toBe(61);
    expect(out.tables.operations[0].schema_version).toBe(61);
    expect(out.tables.farm_settings.map((r) => r.connector_share_member_names)).toEqual([false, true]);
    expect(BACKUP_TABLES).not.toContain('connector_connections');
  });

  it('the entity has the field but neither sends nor reads it below 61', () => {
    expect(FarmSetting.FIELDS.connectorShareMemberNames).toMatchObject({ type: 'boolean', sbColumn: 'connector_share_member_names' });
    const record = FarmSetting.create({ farmId: FARM, operationId: OP });
    expect(record.connectorShareMemberNames).toBeNull();
    expect(FarmSetting.toSupabaseShape(record)).not.toHaveProperty('connector_share_member_names');
    // A value for the held column is refused (input kept), never sent.
    expect(() => FarmSetting.toSupabaseShape({ ...record, connectorShareMemberNames: true })).toThrow(/61/);
    expect(FarmSetting.fromSupabaseShape({ id: 'fs', farm_id: FARM, operation_id: OP, connector_share_member_names: true }).connectorShareMemberNames).toBeNull();
    expect(FarmSetting.FARM_SETTINGS_COLUMN_DEFAULTS.connectorShareMemberNames).toBe(false);
  });

  it('the switch is hidden and unwritable while held; only owner/admin may ever change it', () => {
    expect(isShareMemberNamesReleased()).toBe(false);
    expect(isShareMemberNamesReleased(61)).toBe(true);
    expect(renderShareMemberNamesToggle('owner')).toBeNull();
    expect(() => setShareMemberNames(true, 'owner', [])).toThrow(/schema 61/);
    expect(canChangeShareMemberNames('owner')).toBe(true);
    expect(canChangeShareMemberNames('admin')).toBe(true);
    for (const role of ['team_member', 'bot', null]) expect(canChangeShareMemberNames(role)).toBe(false);
    expect(getShareMemberNames([])).toBe(false);
    expect(getShareMemberNames([{ connectorShareMemberNames: true }, { connectorShareMemberNames: null }])).toBe(false);
    expect(getShareMemberNames([{ connectorShareMemberNames: true }])).toBe(true);
  });

  it('the bot can never be offered a write to the column (documented now for PR C)', () => {
    expect(OWNER_ONLY_COLUMNS.farm_settings).toEqual(['connector_share_member_names']);
  });
});
