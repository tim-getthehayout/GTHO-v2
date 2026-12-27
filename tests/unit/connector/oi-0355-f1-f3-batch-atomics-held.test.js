/**
 * Schema 73 is RELEASED: a first placement of an unplaced batch succeeds, and a feeding
 * preview carries a delivery block, at the compiled ceiling.
 * File name kept from the held PR. This file does not mock the schema ceiling.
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

describe('released gate', () => {
  it('an explicit held set [73] still refuses; (73, []) is released and (72, []) is not', () => {
    expect(isConnectorBatchAtomicsReleased(73, [73])).toBe(false);
    expect(isConnectorBatchAtomicsReleased(73, [])).toBe(true);
    expect(isConnectorBatchAtomicsReleased(72, [])).toBe(false);
  });

  it('the compiled release is 76 with nothing held, a first placement succeeds, and a feeding preview carries a delivery block', async () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    expect(CONNECTOR_BATCH_ATOMICS_SCHEMA_VERSION).toBe(73);
    expect(STAGED_COLUMNS[73]).toEqual({});
    expect(isConnectorBatchAtomicsReleased()).toBe(true);
    expect(isConnectorBatchAtomicsReleased(73, [])).toBe(true);
    expect(isConnectorBatchAtomicsReleased(72, [])).toBe(false);
    const fake = createFakeSupabase({
      begin: () => writeBegin({ schema_version: 76 }),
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
    expect(placeOut.isError).toBe(false);
    expect(placeOut.envelope.result.rows[0].placement).toEqual({ quantity: 16, remaining: 16, creates_balance: true });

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
    expect(feedOut.envelope.result.rows[0].delivery).toEqual({
      stock_before: 16, stock_after: 12, remaining_before: 16, remaining_after: 12, unit: 'bales',
    });
  });
});
