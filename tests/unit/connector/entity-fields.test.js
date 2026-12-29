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
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS } from '../../../src/data/schema-release.js';
import { TOOL_VERSION } from '../../../src/features/connector/server/config.js';

const modules = import.meta.glob('../../../src/entities/*.js', { eager: true });
const FILE = resolve(process.cwd(), 'src/features/connector/entity-fields.js');

// Connector read/write of batches.supplier (migration 075) is explicitly out of scope
// (MIGRATION_075_SUPPLIER_NAMES_LOCKED_2026-12-23.md §4, Tim card t2643s10422 Source B), so the
// connector catalog never lists it, even though 075 is released.
// The 25 migration-076 certification columns are also out of scope (brief §8, D4), including
// animals.archived_at and animal_treatments.archived_at, so the generated catalog stays unchanged
// after schema 76 is released. Migration 077 tables (grazing_seasons, supplement_logs,
// certification_attachments) are released and are not offered in this generated catalog (D4).
const OUT_OF_SCOPE_COLUMNS = {
  operations: ['certification_standards'],
  batches: [
    'supplier',
    'forage_crop_stage', 'grain_free_attested', 'organic_certified',
    'organic_certificate_ref', 'supplier_attestation_ref',
  ],
  animals: [
    'origin_type', 'born_raised_usa', 'source_farm', 'source_program_status',
    'acquired_date', 'aga_affidavit_received', 'aga_affidavit_ref',
    'exit_type', 'exit_destination',
    'disqualified_standards', 'disqualified_at', 'disqualification_reason', 'certifier_notified_at',
    'archived_at',
  ],
  animal_treatments: ['treatment_class', 'receipt_ref', 'archived_at'],
  event_paddock_windows: ['confinement_reason', 'confinement_note'],
  // Migration 078 ADG defaults stay out of the connector catalog after schema 78 is released.
  farm_settings: ['unweaned_adg_calf_kg_day', 'unweaned_adg_lamb_kg_day', 'unweaned_adg_kid_kg_day'],
};

function generate() {
  const lines = [];
  for (const table of Object.keys(TABLE_COLUMNS)) {
    const reg = Object.values(SYNC_REGISTRY).find((r) => r.table === table);
    const [path, m] = Object.entries(modules).find(([, mod]) => mod.fromSupabaseShape === reg.from);
    const pushed = Boolean(m.create && m.toSupabaseShape);
    // Held staged columns stay out of the connector catalog until that schema is released.
    const heldCols = new Set(HELD_SCHEMA_VERSIONS.flatMap((version) => STAGED_COLUMNS[version]?.[table] || []));
    const fields = Object.entries(m.FIELDS)
      .filter(([, v]) => !heldCols.has(v.sbColumn) && !(OUT_OF_SCOPE_COLUMNS[table] || []).includes(v.sbColumn))
      .map(([k, v]) => [k, v.sbColumn, v.type, Boolean(v.required)]);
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

  it('the catalog is 63: it includes animal_lactation_periods (063); 064 adds no offered table or column', () => {
    // CATALOG_SCHEMA_VERSION names the highest migration that changed the offered schema.
    // 063 added animal_lactation_periods; 064 changed no offered table or column, so it is 63, not 64.
    // The 061 PGlite harness generates the catalog from migrations 001–063 and pins 63.
    expect(CATALOG_SCHEMA_VERSION).toBe(63);
    expect(RELEASED_SCHEMA_VERSION).toBe(80);
    expect(HELD_SCHEMA_VERSIONS).toEqual([81]);
    expect(TOOL_VERSION).toBe('16');
    expect(TABLE_COLUMNS).not.toHaveProperty('grazing_seasons');
    expect(TABLE_COLUMNS).not.toHaveProperty('supplement_logs');
    expect(TABLE_COLUMNS).not.toHaveProperty('certification_attachments');
    expect(OUT_OF_SCOPE_COLUMNS).toEqual({
      operations: ['certification_standards'],
      batches: [
        'supplier',
        'forage_crop_stage', 'grain_free_attested', 'organic_certified',
        'organic_certificate_ref', 'supplier_attestation_ref',
      ],
      animals: [
        'origin_type', 'born_raised_usa', 'source_farm', 'source_program_status',
        'acquired_date', 'aga_affidavit_received', 'aga_affidavit_ref',
        'exit_type', 'exit_destination',
        'disqualified_standards', 'disqualified_at', 'disqualification_reason', 'certifier_notified_at',
        'archived_at',
      ],
      animal_treatments: ['treatment_class', 'receipt_ref', 'archived_at'],
      event_paddock_windows: ['confinement_reason', 'confinement_note'],
      farm_settings: ['unweaned_adg_calf_kg_day', 'unweaned_adg_lamb_kg_day', 'unweaned_adg_kid_kg_day'],
    });
    expect(TABLE_COLUMNS).toHaveProperty('animal_lactation_periods');
    expect(TABLE_COLUMNS.animal_lactation_periods.map(([c]) => c)).toEqual([
      'id', 'operation_id', 'animal_id', 'head_count', 'start_date', 'end_date', 'calved_on', 'notes', 'created_at', 'updated_at',
    ]);
  });
});
