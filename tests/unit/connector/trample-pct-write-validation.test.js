/**
 * Design follow-up from #5293: connector writes of paddock_observations.trample_pct
 * follow the UI rule — only whole numbers 0–100, or null. Decimals and out-of-range
 * values are rejected with a clear error and never rounded.
 */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import {
  createFakeSupabase, writeBegin, botJwt, OP_A, LOC_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const OBS = '990e8400-e29b-41d4-a716-446655440081';

function dbFor(fake) {
  return createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
}
async function tool(fake, name, args) {
  return runToolCall({ name, args: { intent: 'trample test', ...args }, db: dbFor(fake), now: () => 1_000 });
}
const farm81 = () => createFakeSupabase({ begin: () => writeBegin({ schema_version: 81 }) });
const messages = (out) => (out.envelope.error?.rows || []).flatMap((r) => r.validation || []);

const baseRow = { location_id: LOC_A, observed_at: '2026-12-20T12:00:00Z', type: 'close', source: 'event' };

describe('Design #5293: connector trample_pct writes are whole numbers 0–100 or null', () => {
  for (const bad of [33.5, 0.5, -1, 101, 100.5, '33.5']) {
    it('insert rejects trample_pct ' + JSON.stringify(bad) + ' without rounding', async () => {
      const out = await tool(farm81(), 'insert', { table: 'paddock_observations', rows: [{ ...baseRow, trample_pct: bad }] });
      expect(out.isError).toBe(true);
      expect(out.envelope.error.code).toBe('validation');
      expect(messages(out)).toContainEqual({ column: 'trample_pct', message: 'trample_pct must be a whole number from 0 to 100, or null.' });
    });
  }

  for (const good of [0, 33, 100, null]) {
    it('insert accepts trample_pct ' + JSON.stringify(good), async () => {
      const out = await tool(farm81(), 'insert', { table: 'paddock_observations', rows: [{ ...baseRow, trample_pct: good }] });
      expect(out.isError, JSON.stringify(out.envelope)).toBe(false);
      expect(out.envelope.result.rows[0].after.trample_pct).toBe(good);
    });
  }

  it('update rejects a decimal trample_pct and accepts a whole number', async () => {
    const before = {
      id: OBS, operation_id: OP_A, location_id: LOC_A, observed_at: '2026-12-20T12:00:00Z', type: 'close', source: 'event',
      source_id: null, forage_height_cm: null, forage_cover_pct: null, forage_quality: null, forage_condition: null,
      bale_ring_residue_count: null, residual_height_cm: 8, trample_pct: 20, recovery_min_days: null, recovery_max_days: null,
      notes: null, created_at: '2026-12-20T12:00:00Z', updated_at: '2026-12-20T12:00:00Z',
    };
    const bad = await tool(createFakeSupabase({ begin: () => writeBegin({ schema_version: 81 }), tables: { paddock_observations: [before] } }),
      'update', { table: 'paddock_observations', rows: [{ id: OBS, changes: { trample_pct: 33.5 } }] });
    expect(bad.isError).toBe(true);
    expect(messages(bad)).toContainEqual({ column: 'trample_pct', message: 'trample_pct must be a whole number from 0 to 100, or null.' });

    const ok = await tool(createFakeSupabase({ begin: () => writeBegin({ schema_version: 81 }), tables: { paddock_observations: [before] } }),
      'update', { table: 'paddock_observations', rows: [{ id: OBS, changes: { trample_pct: 34 } }] });
    expect(ok.isError, JSON.stringify(ok.envelope)).toBe(false);
    expect(ok.envelope.result.rows[0].after.trample_pct).toBe(34);
  });
});
