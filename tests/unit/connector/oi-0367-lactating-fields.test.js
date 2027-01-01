import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { lactationStatusOn, lactatingHeadsOnLot } from '../../../src/calcs/lactation.js';

const OP = '00000000-0000-4000-8000-0000000a0001';
const COW = '00000000-0000-4000-8000-0000000a0101';
const CALF = '00000000-0000-4000-8000-0000000a0102';
const BULL = '00000000-0000-4000-8000-0000000a0103';
const LOT = '00000000-0000-4000-8000-0000000a0104';
const CLASS = '00000000-0000-4000-8000-0000000a0201';
const DAIRY = '00000000-0000-4000-8000-0000000a0202';

function dbFor(tables, schema = 81) {
  const calls = { select: [] };
  return {
    calls,
    async rpc(name) {
      if (name === 'connector_begin_call') {
        return {
          call_id: '00000000-0000-4000-8000-0000000a0077', allowed: true, refusal: null,
          farm: { operation_id: OP, operation_name: 'Test Farm', farms: [] },
          connection: { id: '00000000-0000-4000-8000-0000000a0090', kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', access_level: 'can_save' },
          onboarding_session: null, schema_version: schema,
        };
      }
      return null;
    },
    async select(table, params) {
      calls.select.push(table);
      let rows = tables[table] ?? [];
      const filter = params.get('operation_id') ?? params.get('id');
      if (filter?.startsWith('eq.')) {
        const want = filter.slice(3);
        rows = rows.filter((r) => (table === 'operations' ? r.id : r.operation_id) === want || (params.get('id') && r.id === want));
      }
      const idEq = params.getAll('id').find((v) => v.startsWith('eq.') && v !== `eq.${OP}`);
      if (idEq) rows = rows.filter((r) => r.id === idEq.slice(3));
      const limit = Number(params.get('limit') || rows.length);
      const offset = Number(params.get('offset') || 0);
      return rows.slice(offset, offset + limit);
    },
  };
}

function world() {
  return {
    operations: [{ id: OP, timezone: 'America/New_York', unit_system: 'imperial' }],
    animal_classes: [
      { id: CLASS, operation_id: OP, name: 'Cow', species: 'beef_cattle', role: 'cow' },
      { id: DAIRY, operation_id: OP, name: 'Dairy cow', species: 'dairy_cattle', role: 'cow' },
    ],
    animals: [
      { id: COW, operation_id: OP, sex: 'female', class_id: CLASS, is_bulk: false, tag_num: 'C1' },
      { id: CALF, operation_id: OP, sex: 'female', class_id: CLASS, is_bulk: false, dam_id: COW, tag_num: 'K1', weaned_date: null },
      { id: BULL, operation_id: OP, sex: 'male', class_id: CLASS, is_bulk: false, tag_num: 'B1' },
      { id: LOT, operation_id: OP, sex: 'female', class_id: CLASS, is_bulk: true, bulk_head_count: 10, tag_num: 'L1' },
    ],
    animal_calving_records: [
      { id: '00000000-0000-4000-8000-0000000a0301', operation_id: OP, dam_id: COW, calf_id: CALF, calved_at: '2026-05-01T12:00:00.000Z', stillbirth: false, dried_off_date: null },
    ],
    animal_lactation_periods: [
      { id: '00000000-0000-4000-8000-0000000a0401', operation_id: OP, animal_id: LOT, head_count: 4, start_date: '2026-04-01', end_date: null },
      { id: '00000000-0000-4000-8000-0000000a0402', operation_id: OP, animal_id: LOT, head_count: 3, start_date: '2026-04-15', end_date: '2026-06-01' },
    ],
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-05-20T16:00:00Z'));
});
afterEach(() => vi.useRealTimers());

const call = (db, name, args) => runToolCall({ name, args: { intent: 'test', ...args }, db, now: () => Date.now() });

describe('OI-0367 derived lactating fields', () => {
  it('adds lactating and lactating_heads on list and get', async () => {
    const db = dbFor(world());
    const listed = await call(db, 'list', { table: 'animals' });
    expect(listed.isError, JSON.stringify(listed)).toBe(false);
    const rows = listed.envelope.result.rows;
    const cow = rows.find((r) => r.id === COW);
    const bull = rows.find((r) => r.id === BULL);
    const lot = rows.find((r) => r.id === LOT);
    expect(cow.lactating).toBe(true);
    expect(cow.lactating_heads).toBe(1);
    expect(bull.lactating).toBe(false);
    expect(bull.lactating_heads).toBe(0);
    expect(lot.lactating).toBe(true);
    expect(lot.lactating_heads).toBe(7);
    const got = await call(dbFor(world()), 'get', { table: 'animals', id: COW });
    expect(got.envelope.result.row.lactating).toBe(cow.lactating);
    expect(got.envelope.result.row.lactating_heads).toBe(1);
  });

  it('describes the derived fields without changing stored columns', async () => {
    const out = await call(dbFor(world()), 'describe', { table: 'animals' });
    const fields = out.envelope.result.derived_fields;
    expect(fields.map((f) => f.field)).toEqual(['lactating', 'lactating_heads']);
    expect(fields.every((f) => f.read_only === true && f.registry_id === 'ANI-LAC')).toBe(true);
    expect(out.envelope.result.columns.some((c) => c.column === 'lactating')).toBe(false);
  });

  it('returns null and an unknown flag when lactation periods cannot be read for a bulk lot', async () => {
    const out = await call(dbFor(world(), 62), 'list', { table: 'animals' });
    const lot = out.envelope.result.rows.find((r) => r.id === LOT);
    expect(lot.lactating).toBe(null);
    expect(lot.lactating_heads).toBe(null);
    expect(out.envelope.result.unknown).toContain('lactation-status-not-included');
    const cow = out.envelope.result.rows.find((r) => r.id === COW);
    expect(cow.lactating).toBe(true);
  });
});
