/**
 * Schema 72 is RELEASED: a Farm Assistant transfer preview succeeds at the compiled ceiling.
 * File name kept from the held PR. This file does not mock the schema ceiling.
 */
import { describe, it, expect } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, isConnectorBatchTransferReleased,
  isConnectorBatchAtomicsReleased,
} from '../../../src/data/schema-release.js';
import {
  createFakeSupabase, writeBegin, botJwt, OP_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const BATCH = '00000000-0000-4000-8000-0000000000b1';
const FROM = '00000000-0000-4000-8000-0000000000c1';
const TO = '00000000-0000-4000-8000-0000000000c2';

describe('released gate (§4.4, §7 item 5)', () => {
  it('an explicit held set [72] still refuses; (72, []) is released and (71, []) is not', () => {
    expect(isConnectorBatchTransferReleased(72, [72])).toBe(false);
    expect(isConnectorBatchTransferReleased(72, [])).toBe(true);
    expect(isConnectorBatchTransferReleased(71, [])).toBe(false);
  });

  it('the compiled release is 72, 73 and 74 are held, and the 16-bale move preview succeeds', async () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(72);
    expect(HELD_SCHEMA_VERSIONS).toEqual([73, 74]);
    expect(STAGED_COLUMNS[72]).toEqual({});
    expect(STAGED_COLUMNS[73]).toEqual({});
    expect(isConnectorBatchTransferReleased()).toBe(true);
    expect(isConnectorBatchAtomicsReleased()).toBe(false);
    expect(isConnectorBatchTransferReleased(72, [])).toBe(true);
    expect(isConnectorBatchTransferReleased(71, [])).toBe(false);
    const fake = createFakeSupabase({
      begin: () => writeBegin({ schema_version: 72 }),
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
    expect(out.isError).toBe(false);
    const row = out.envelope.result.rows[0];
    expect(row.names).toEqual({ batch: 'Orchard squares', from_location: 'J3 - 1', to_location: 'K - 5', unit: 'bales' });
    expect(row.transfer).toEqual({ from_before: 16, from_after: 0, to_before: 0, to_after: 16, unit: 'bales' });
    expect(fake.requests.map((r) => r.path).join(' ')).toContain('connector_issue_confirm_token');
  });
});
