/**
 * @file #437 PR B P2a — src/features/connector/entity-fields.js is generated from the entity
 * FIELDS; this test fails on drift and regenerates it with CONNECTOR_ENTITY_FIELDS_WRITE=1.
 * Also checks the catalog covers exactly the offered tables (table-rules.js).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SYNC_REGISTRY } from '../../../src/data/sync-registry.js';
import { TABLE_COLUMNS, CATALOG_SCHEMA_VERSION } from '../../../src/features/connector/table-catalog.js';
import { NEVER_OFFERED, isOfferedTable } from '../../../src/features/connector/table-rules.js';
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS } from '../../../src/data/schema-release.js';

const modules = import.meta.glob('../../../src/entities/*.js', { eager: true });
const FILE = resolve(process.cwd(), 'src/features/connector/entity-fields.js');

function generate() {
  const lines = [];
  for (const table of Object.keys(TABLE_COLUMNS)) {
    const reg = Object.values(SYNC_REGISTRY).find((r) => r.table === table);
    const [path, m] = Object.entries(modules).find(([, mod]) => mod.fromSupabaseShape === reg.from);
    const pushed = Boolean(m.create && m.toSupabaseShape);
    const fields = Object.entries(m.FIELDS).map(([k, v]) => [k, v.sbColumn, v.type, Boolean(v.required)]);
    const entity = path.split('/').pop().replace(/\.js$/, '');
    lines.push(`  ${table}: { entity: ${JSON.stringify(entity)}, pushed: ${pushed}, fields: [\n${fields.map((x) => `    ${JSON.stringify(x)},`).join('\n')}\n  ] },`);
  }
  return `/**
 * @file GENERATED from src/entities/*.js FIELDS for the tables the farm connector offers
 * (table-catalog.js). Do not edit by hand: tests/unit/connector/entity-fields.test.js fails when
 * this file and the entity modules differ; regenerate with CONNECTOR_ENTITY_FIELDS_WRITE=1.
 * Pure data, so the gtho-mcp edge function does not load the browser entity modules.
 * Each field: [entity key, column, type, required].
 */
export const ENTITY_FIELDS = {
${lines.join('\n')}
};
`;
}

describe('connector entity fields', () => {
  it('matches the entity modules', () => {
    const expected = generate();
    if (process.env.CONNECTOR_ENTITY_FIELDS_WRITE === '1') writeFileSync(FILE, expected);
    expect(readFileSync(FILE, 'utf8')).toBe(expected);
  });

  it('every offered table has an entity module and every column an entity field or a DB default', async () => {
    const { ENTITY_FIELDS } = await import('../../../src/features/connector/entity-fields.js');
    expect(Object.keys(ENTITY_FIELDS).sort()).toEqual(Object.keys(TABLE_COLUMNS).sort());
    for (const [table, cols] of Object.entries(TABLE_COLUMNS)) {
      expect(isOfferedTable(table, cols.map(([c]) => c)), table).toBe(true);
      expect(NEVER_OFFERED, table).not.toContain(table);
    }
  });

  it('the catalog stays at 62 after 063 and 064 are released (063 table not offered; 064 adds none)', () => {
    // 064 adds no offered table or column, so the generated catalog stays at 62.
    // 063's animal_lactation_periods table is farm data but is not in TABLE_COLUMNS yet.
    // The 061 PGlite harness still generates the catalog from migrations 001–062 and
    // pins CATALOG_SCHEMA_VERSION === 62; that pin must stay unchanged.
    expect(CATALOG_SCHEMA_VERSION).toBe(62);
    expect(RELEASED_SCHEMA_VERSION).toBe(64);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
    expect(TABLE_COLUMNS).not.toHaveProperty('animal_lactation_periods');
  });
});
