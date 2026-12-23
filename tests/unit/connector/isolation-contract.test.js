/**
 * @file #437 PR C1 — T8 writable-list and T17 leftover-surface contract tests
 * (no database). SQL isolation is tests/sql/run-connector-writes-064.mjs.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { offeredTables, tableInfo } from '../../../src/features/connector/server/catalog.js';
import { TOOL_NAMES } from '../../../src/features/connector/server/tools.js';
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, CONNECTOR_WRITES_SCHEMA_VERSION } from '../../../src/data/schema-release.js';

const ARCHIVABLE = [
  'ai_bulls', 'animal_classes', 'batches', 'dose_units', 'farms', 'feed_types', 'forage_types',
  'groups', 'input_product_categories', 'input_product_units', 'input_products', 'locations',
  'offline_voice_notes', 'spreaders', 'treatment_categories', 'treatment_types',
];

describe('T8 writable list (§4.6)', () => {
  it('is true for exactly 59 offered tables and false for operations and the two historical tables', () => {
    const tables = offeredTables(64);
    expect(tables).toHaveLength(62);
    const info = tables.map(tableInfo);
    expect(info.filter((t) => t.table === 'operations' || t.table.startsWith('historical_')).every((t) => t.writable === false)).toBe(true);
    expect(info.filter((t) => t.writable).map((t) => t.table).sort()).toHaveLength(59);
    expect(info.find((t) => t.table === 'operations')).toMatchObject({ writable: false, archivable: false });
    expect(info.find((t) => t.table === 'historical_feedings').writable).toBe(false);
    expect(info.find((t) => t.table === 'historical_animal_basis').writable).toBe(false);
    for (const table of ARCHIVABLE) {
      expect(info.find((t) => t.table === table), table).toMatchObject({ writable: true, archivable: true });
    }
    expect(info.filter((t) => t.archivable)).toHaveLength(16);
    // 063 / catalog 63: writable through insert and update, never archivable (no archive column).
    expect(info.find((t) => t.table === 'animal_lactation_periods')).toMatchObject({ writable: true, archivable: false, has_entity_module: true });
  });
});

describe('T17 no leftovers', () => {
  it('the MCP surface registers no delete, bulk_insert or undo tool (bulk_insert is onboarding-only, PR D); 064, 065 and deploy register no cron', () => {
    expect(TOOL_NAMES).not.toContain('delete');
    expect(TOOL_NAMES).not.toContain('bulk_insert');
    expect(TOOL_NAMES).not.toContain('undo');
    expect(RELEASED_SCHEMA_VERSION).toBe(72);
    expect(HELD_SCHEMA_VERSIONS).toEqual([73, 74]);
    expect(CONNECTOR_WRITES_SCHEMA_VERSION).toBe(64);
    const sql = readFileSync(resolve('supabase/migrations/064_connector_writes.sql'), 'utf8');
    expect(sql).not.toMatch(/cron\.schedule|pg_cron/);
    expect(readFileSync(resolve('supabase/migrations/065_onboarding_pr_d.sql'), 'utf8')).not.toMatch(/cron\.schedule|pg_cron/);
    const deploy = readFileSync(resolve('.github/workflows/deploy.yml'), 'utf8');
    expect(deploy).not.toMatch(/connector_retention_sweep/);
  });
});
