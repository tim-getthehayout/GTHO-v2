/**
 * While schema 72 is held, a Farm Assistant transfer is still refused as a first placement.
 * This file does not mock the schema ceiling: it uses the compiled release.
 */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, isConnectorBatchTransferReleased,
} from '../../../src/data/schema-release.js';
import {
  createFakeSupabase, writeBegin, botJwt, OP_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const BATCH = '00000000-0000-4000-8000-0000000000b1';
const FROM = '00000000-0000-4000-8000-0000000000c1';
const TO = '00000000-0000-4000-8000-0000000000c2';

describe('held gate (§7 item 5)', () => {
  it('keeps 72 held and refuses a transfer with today\'s first-placement sentence', async () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(71);
    expect(HELD_SCHEMA_VERSIONS).toEqual([72]);
    expect(STAGED_COLUMNS[72]).toEqual({});
    expect(isConnectorBatchTransferReleased()).toBe(false);
    expect(isConnectorBatchTransferReleased(72, [])).toBe(true);
    expect(isConnectorBatchTransferReleased(72, [72])).toBe(false);
    expect(isConnectorBatchTransferReleased(71, [])).toBe(false);
    const fake = createFakeSupabase({
      begin: () => writeBegin({ schema_version: 71 }),
      tables: {
        batches: [{ id: BATCH, operation_id: OP_A, name: 'Orchard squares', unit: 'bales', remaining: 16, archived: false }],
        locations: [
          { id: FROM, operation_id: OP_A, name: 'J3 - 1', archived: false },
          { id: TO, operation_id: OP_A, name: 'K - 5', archived: false },
        ],
        batch_location_balances: [{ batch_id: BATCH, location_id: FROM, quantity: 16, operation_id: OP_A }],
      },
    });
    const db = createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
    const out = await runToolCall({
      name: 'insert',
      args: {
        intent: 'Move the hay',
        table: 'batch_moves',
        rows: [{ batch_id: BATCH, from_location_id: FROM, to_location_id: TO, quantity: 16, moved_at: '2026-12-21' }],
      },
      db, now: () => Date.UTC(2026, 11, 21, 17, 0),
    });
    expect(out.isError).toBe(true);
    expect(JSON.stringify(out.envelope)).toContain('A first placement comes from nowhere (from_location_id is null).');
    expect(fake.requests.map((r) => r.path).join(' ')).not.toContain('connector_issue_confirm_token');
  });
});
