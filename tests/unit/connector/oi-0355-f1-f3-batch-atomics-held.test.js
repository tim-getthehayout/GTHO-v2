/**
 * Schema 73 is HELD: real compiled schema-release.js keeps F2 and F3 at today's behavior.
 * This file does not mock src/data/schema-release.js.
 */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import {
  RELEASED_SCHEMA_VERSION,
  HELD_SCHEMA_VERSIONS,
  CONNECTOR_BATCH_ATOMICS_SCHEMA_VERSION,
  STAGED_COLUMNS,
  isConnectorBatchAtomicsReleased,
} from '../../../src/data/schema-release.js';
import {
  createFakeSupabase, writeBegin, botJwt, OP_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const BATCH = '00000000-0000-4000-8000-0000000000b1';
const SHED = '00000000-0000-4000-8000-0000000000c1';
const PADDOCK = '00000000-0000-4000-8000-0000000000c2';
const EVENT = '00000000-0000-4000-8000-0000000000e1';

describe('schema 73 held gate (unmocked schema-release.js)', () => {
  it('compiled ceiling is 72 with [73, 74] held; helper flips true only for (73, [])', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(72);
    expect(HELD_SCHEMA_VERSIONS).toEqual([73, 74]);
    expect(CONNECTOR_BATCH_ATOMICS_SCHEMA_VERSION).toBe(73);
    expect(STAGED_COLUMNS[73]).toEqual({});
    expect(isConnectorBatchAtomicsReleased()).toBe(false);
    expect(isConnectorBatchAtomicsReleased(73, [73])).toBe(false);
    expect(isConnectorBatchAtomicsReleased(72, [])).toBe(false);
    expect(isConnectorBatchAtomicsReleased(73, [])).toBe(true);
  });

  it('while 73 is held, first placement with no balance is still refused and delivery has no stock block', async () => {
    const fake = createFakeSupabase({
      begin: () => writeBegin({ schema_version: 72 }),
      tables: {
        batches: [{ id: BATCH, operation_id: OP_A, name: 'Orchard squares', unit: 'bales', remaining: 16, archived: false }],
        locations: [
          { id: SHED, operation_id: OP_A, name: 'Barn A', archived: false },
          { id: PADDOCK, operation_id: OP_A, name: 'North 1', archived: false },
        ],
        batch_location_balances: [],
        grazing_events: [{ id: EVENT, operation_id: OP_A, archived: false }],
      },
    });
    const db = createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
    const placeOut = await runToolCall({
      name: 'insert',
      args: {
        intent: 'Place hay in Barn A',
        table: 'batch_moves',
        rows: [{ batch_id: BATCH, to_location_id: SHED, quantity: 16, moved_at: '2026-12-23' }],
      },
      db, now: () => Date.UTC(2026, 11, 23, 12, 0),
    });
    expect(placeOut.isError).toBe(true);
    expect(placeOut.envelope.error.code).toBe('validation');
    expect(JSON.stringify(placeOut.envelope.error)).toContain('A placement move must match the quantity at that place.');

    const feedOut = await runToolCall({
      name: 'insert',
      args: {
        intent: 'Feed hay to North 1',
        table: 'event_feed_entries',
        rows: [{ event_id: EVENT, batch_id: BATCH, location_id: PADDOCK, date: '2026-12-23', quantity: 4, entry_type: 'delivery' }],
      },
      db, now: () => Date.UTC(2026, 11, 23, 12, 0),
    });
    expect(feedOut.isError).toBe(false);
    expect(feedOut.envelope.result.rows[0].delivery).toBeUndefined();
  });
});
