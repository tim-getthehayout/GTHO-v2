/**
 * Schema 72 is released by default. This file forces an EXPLICIT held set [72] at ceiling 72
 * and checks that a Farm Assistant transfer is still refused as a first placement (brief §4.4, §7 item 5).
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, RELEASED_SCHEMA_VERSION: 72, HELD_SCHEMA_VERSIONS: [72] };
});

import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, isConnectorBatchTransferReleased,
} from '../../../src/data/schema-release.js';
import {
  createFakeSupabase, writeBegin, botJwt, OP_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const BATCH = '00000000-0000-4000-8000-0000000000b1';
const FROM = '00000000-0000-4000-8000-0000000000c1';
const TO = '00000000-0000-4000-8000-0000000000c2';

describe('explicit held [72] gate', () => {
  it('with ceiling 72 and an explicit held set [72], a transfer is refused with today\'s first-placement sentence', async () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(72);
    expect(HELD_SCHEMA_VERSIONS).toEqual([72]);
    // Default arguments read the module's own bindings, which a vi.mock spread does not change,
    // so check the explicit pair; the tool call below uses the mocked exports.
    expect(isConnectorBatchTransferReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS)).toBe(false);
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
    expect(out.isError).toBe(true);
    expect(JSON.stringify(out.envelope)).toContain('A first placement comes from nowhere (from_location_id is null).');
    expect(fake.requests.map((r) => r.path).join(' ')).not.toContain('connector_issue_confirm_token');
  });
});
