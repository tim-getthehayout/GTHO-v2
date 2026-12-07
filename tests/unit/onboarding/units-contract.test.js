/**
 * @file #437 PR D D1b-2 slice 4 — Design's streaming-check point (prompt v0.1.0, point 6): bulk_insert
 * takes STORED metric values as `describe` lists them, and set_farm_settings takes the farm's
 * DISPLAY units and converts them with the Settings screen's toStoredValue. Synthetic ids only.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (orig) => ({ ...(await orig()), RELEASED_SCHEMA_VERSION: 65 }));

import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { createFakeSupabase, writeBegin, botJwt, SUPABASE_URL, ANON, GATE, OP_A, FARM_A } from '../connector/fake-supabase.js';
import { create, toSupabaseShape } from '../../../src/entities/farm-setting.js';
import { toStoredValue } from '../../../src/features/settings/unit-descriptor.js';
import { FARM_FIELD_DESCRIPTORS } from '../../../src/features/settings/farm-field-descriptors.js';

const begin = () => writeBegin({
  schema_version: 65,
  connection: { ...writeBegin().connection, kind: 'onboarding', client: 'gtho_hosted', label: 'Onboarding' },
  onboarding_session: { id: '00000000-0000-4000-8000-00000000a901', expires_at: '2026-12-13T12:00:00Z' },
});
const FS = { ...toSupabaseShape(create({ id: '00000000-0000-4000-8000-00000000f501', farmId: FARM_A, operationId: OP_A, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' })) };
function world(issued) {
  return createFakeSupabase({
    begin,
    tables: {
      farm_settings: [FS],
      operations: [{ id: OP_A, unit_system: 'imperial', timezone: 'America/New_York' }],
      animal_classes: [{ operation_id: OP_A, species: 'beef_cattle', archived: false }],
    },
    issue: (b) => { issued.push(b); return { preview_id: 'gtp_UnitsPreview012345', token_id: '00000000-0000-4000-8000-00000000a601', token_hint: 'UnitsPre', expires_at: '2026-12-07T12:10:00Z' }; },
  });
}
const run = (fake, name, args) => runToolCall({
  name, args: { intent: 'units check', ...args }, surface: 'onboarding', now: () => Date.parse('2026-12-07T12:00:00Z'),
  db: createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() }),
});

describe('Design prompt v0.1.0 point 6: which units each write tool takes', () => {
  it('bulk_insert: values are stored metric as describe lists them, on an imperial farm too (no conversion)', async () => {
    const issued = [];
    const fake = world(issued);
    const desc = await run(fake, 'describe', { table: 'animal_classes' });
    expect(desc.envelope.result.columns.find((c) => c.column === 'default_weight_kg').unit).toBe('kg');
    const loc = await run(fake, 'describe', { table: 'locations' });
    expect(loc.envelope.result.columns.find((c) => c.column === 'area_hectares').unit).toBe('hectares');
    const out = await run(fake, 'bulk_insert', { table: 'animal_classes', source_document: 'typed in chat', rows: [{ name: 'Cows', species: 'beef_cattle', role: 'cow', default_weight_kg: 545 }] });
    expect(out.envelope.error).toBeUndefined();
    expect(JSON.stringify(issued[0].p_payload.rows[0])).toContain('"default_weight_kg":545');
  });

  it('set_farm_settings: values are the farm\'s display units, converted with the Farm card\'s toStoredValue', async () => {
    const issued = [];
    const out = await run(world(issued), 'set_farm_settings', { section: 'grazing', values: { default_au_weight_kg: 1000 } });
    expect(out.envelope.error).toBeUndefined();
    const stored = issued[0].p_payload.rows[0].after.default_au_weight_kg;
    expect(stored).toBe(toStoredValue(1000, FARM_FIELD_DESCRIPTORS.find((f) => f.key === 'defaultAuWeightKg'), 'imperial'));
    expect(stored).not.toBe(1000);
    const shown = out.envelope.result.settings.columns.find((c) => c.column === 'default_au_weight_kg');
    expect(shown.after).toBeCloseTo(1000, 6);
  });
});
