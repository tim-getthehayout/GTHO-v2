/**
 * Schema 73 is released by default. This file forces an EXPLICIT held set [73] at ceiling 73
 * and checks that a first placement is still refused and a feeding preview has no delivery block.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, RELEASED_SCHEMA_VERSION: 73, HELD_SCHEMA_VERSIONS: [73] };
});

import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, isConnectorBatchAtomicsReleased,
} from '../../../src/data/schema-release.js';
import {
  createFakeSupabase, writeBegin, botJwt, OP_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const BATCH = '00000000-0000-4000-8000-0000000000b1';
const SHED = '00000000-0000-4000-8000-0000000000c1';
const PADDOCK = '00000000-0000-4000-8000-0000000000c2';
const EVENT = '00000000-0000-4000-8000-0000000000e1';

describe('explicit held [73] gate', () => {
  it('with ceiling 73 and an explicit held set [73], a first placement is refused and a feeding preview has no delivery block', async () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(73);
    expect(HELD_SCHEMA_VERSIONS).toEqual([73]);
    // Default arguments read the module's own bindings, which a vi.mock spread does not change,
    // so check the explicit pair; the tool calls below use the mocked exports.
    expect(isConnectorBatchAtomicsReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS)).toBe(false);
    const fake = createFakeSupabase({
      begin: () => writeBegin({ schema_version: 73 }),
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
    expect(JSON.stringify(placeOut.envelope)).toContain('A placement move must match the quantity at that place.');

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
