/**
 * @file Guided chat polish review follow-up (Design comment 4380, item 3): the connector hides
 * farm_settings.default_manure_rate_kg_per_day (HIDDEN_COLUMNS) for describe, list and writes.
 * The DB column, the entity field and the v1 mapping stay.
 */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { HIDDEN_COLUMNS } from '../../../src/features/connector/table-rules.js';
import { createFakeSupabase, writeBegin, botJwt, OP_A, FARM_A, SUPABASE_URL, ANON, GATE } from './fake-supabase.js';

const FS_ID = '00000000-0000-4000-8000-00000000f501';
const FS_ROW = {
  id: FS_ID, operation_id: OP_A, farm_id: FARM_A, feed_day_goal: 90, default_manure_rate_kg_per_day: 27,
  updated_at: '2026-12-01T00:00:00Z',
};

function world(issued = []) {
  return createFakeSupabase({
    begin: () => writeBegin(),
    tables: { farm_settings: [{ ...FS_ROW }], operations: [{ id: OP_A, unit_system: 'metric', timezone: 'America/New_York' }] },
    issue: (body) => { issued.push(body); return { token: 'tok-1', token_hint: 'tok-…', expires_at: '2026-12-11T12:10:00Z', token_id: '00000000-0000-4000-8000-00000000a601' }; },
  });
}
const dbOf = (fake) => createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
const call = (fake, name, args) => runToolCall({ name, args: { intent: 'x', ...args }, db: dbOf(fake) });

describe('review follow-up (Design comment 4380): the connector hides default_manure_rate_kg_per_day', () => {
  it('HIDDEN_COLUMNS lists it for farm_settings', () => {
    expect(HIDDEN_COLUMNS.farm_settings).toContain('default_manure_rate_kg_per_day');
  });

  it('describe farm_settings does not show it', async () => {
    const out = await call(world(), 'describe', { table: 'farm_settings' });
    expect(out.isError).toBe(false);
    const cols = out.envelope.result.columns.map((c) => c.column);
    expect(cols).toContain('feed_day_goal');
    expect(cols).not.toContain('default_manure_rate_kg_per_day');
  });

  // The fake database ignores `select` and returns whole rows, so this checks the select list the
  // connector sends. PostgREST returns only the selected columns.
  it.each(['list', 'get'])('%s farm_settings never selects it', async (name) => {
    const fake = world();
    const out = await call(fake, name, name === 'get' ? { table: 'farm_settings', id: FS_ID } : { table: 'farm_settings' });
    expect(out.isError).toBe(false);
    const reads = fake.requests.filter((r) => r.path === '/rest/v1/farm_settings' && r.method === 'GET');
    const selects = reads.map((r) => r.url.searchParams.get('select')).filter((s) => s !== null);
    expect(selects.length).toBeGreaterThan(0);
    for (const sel of selects) {
      const cols = sel.split(',');
      expect(cols).toContain('feed_day_goal');
      expect(cols).not.toContain('default_manure_rate_kg_per_day');
    }
  });

  it('update naming it is refused and issues no preview', async () => {
    const issued = [];
    const out = await call(world(issued), 'update', { table: 'farm_settings', rows: [{ id: FS_ID, changes: { default_manure_rate_kg_per_day: 30 } }] });
    expect(out.isError).toBe(true);
    expect(out.envelope.error.code).toBe('not_writable');
    expect(issued).toHaveLength(0);
  });
});
