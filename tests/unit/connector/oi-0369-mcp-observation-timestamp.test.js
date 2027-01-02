/**
 * OI-0369: MCP & onboarding connector tests for paddock_observations.observed_at
 * derived from event_paddock_windows boundaries, commit-time recheck, and
 * follow_up_observations reporting on window edits.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runToolCall } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import {
  createFakeSupabase, writeBegin, botJwt,
  OP_A, OP_B, LOC_A, TOKEN_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const EVT = '110e8400-e29b-41d4-a716-446655440001';
const EVT_OPEN = '110e8400-e29b-41d4-a716-446655440099';
const PW_OPEN = '220e8400-e29b-41d4-a716-446655440002';
const PW_CLOSED = '330e8400-e29b-41d4-a716-446655440003';
const PW_OTHER_OP = '440e8400-e29b-41d4-a716-446655440004';
const OBS_ALIGNED = '550e8400-e29b-41d4-a716-446655440005';
const OBS_MISMATCH = '660e8400-e29b-41d4-a716-446655440006';

function dbFor(fake) {
  return createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
}
async function tool(fake, name, args, opts = {}) {
  return runToolCall({
    name,
    args: { intent: 'oi-0369 test', ...args },
    db: dbFor(fake),
    now: () => new Date('2026-12-31T23:26:00.000Z').getTime(),
    ...opts,
  });
}

function makeTables() {
  return {
    operations: [{ id: OP_A, name: 'Farm A', timezone: 'America/New_York' }],
    events: [
      { id: EVT, operation_id: OP_A, date_in: '2026-12-28', time_in: '09:00', date_out: '2026-12-31', time_out: '18:00' },
      { id: EVT_OPEN, operation_id: OP_A, date_in: '2026-12-28', time_in: '09:00', date_out: null, time_out: null },
    ],
    event_paddock_windows: [
      {
        id: PW_OPEN, operation_id: OP_A, event_id: EVT_OPEN, location_id: LOC_A,
        date_opened: '2026-12-28', time_opened: '09:00', date_closed: null, time_closed: null, area_pct: 100,
        is_strip_graze: false, strip_group_id: null, no_pasture: false, open_cohort_id: null, confinement_reason: null, confinement_note: null,
        created_at: '2026-12-28T14:00:00.000Z', updated_at: '2026-12-28T14:00:00.000Z',
      },
      {
        id: PW_CLOSED, operation_id: OP_A, event_id: EVT, location_id: LOC_A,
        date_opened: '2026-12-28', time_opened: '09:00', date_closed: '2026-12-31', time_closed: '11:00', area_pct: 100,
        is_strip_graze: false, strip_group_id: null, no_pasture: false, open_cohort_id: null, confinement_reason: null, confinement_note: null,
        created_at: '2026-12-28T14:00:00.000Z', updated_at: '2026-12-31T16:00:00.000Z',
      },
      {
        id: PW_OTHER_OP, operation_id: OP_B, event_id: EVT, location_id: LOC_A,
        date_opened: '2026-12-20', time_opened: '08:00', date_closed: '2026-12-22', time_closed: '10:00', area_pct: 100,
        updated_at: '2026-12-22T15:00:00.000Z',
      },
    ],
    paddock_observations: [
      {
        id: OBS_ALIGNED, operation_id: OP_A, location_id: LOC_A,
        observed_at: '2026-12-31T16:00:00.000Z', type: 'close', source: 'event', source_id: PW_CLOSED,
        residual_height_cm: 10, trample_pct: 20, notes: 'ok',
        created_at: '2026-12-31T16:05:00.000Z', updated_at: '2026-12-31T16:05:00.000Z',
      },
      {
        id: OBS_MISMATCH, operation_id: OP_A, location_id: LOC_A,
        observed_at: '2026-12-31T22:00:00.000Z', type: 'close', source: 'event', source_id: PW_CLOSED,
        residual_height_cm: 8, trample_pct: 15, notes: 'legacy',
        created_at: '2026-12-31T22:05:00.000Z', updated_at: '2026-12-31T22:05:00.000Z',
      },
    ],
  };
}

describe('OI-0369: connector observation timestamp rules', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T23:26:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('insert with omitted observed_at fills it from window boundary and marks defaulted', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 81 }), tables: makeTables() });
    const out = await tool(fake, 'insert', {
      table: 'paddock_observations',
      rows: [{ location_id: LOC_A, type: 'open', source: 'event', source_id: PW_CLOSED, forage_height_cm: 24 }],
    });
    expect(out.isError, JSON.stringify(out.envelope)).toBe(false);
    const row = out.envelope.result.rows[0];
    expect(row.after.observed_at).toBe('2026-12-28T14:00:00.000Z');
    expect(row.defaulted).toContainEqual({
      column: 'observed_at', value: '2026-12-28T14:00:00.000Z', source: 'paddock_window',
    });
  });

  it('insert accepts an equivalent instant in another offset and stores canonical UTC ISO', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 81 }), tables: makeTables() });
    const out = await tool(fake, 'insert', {
      table: 'paddock_observations',
      rows: [{
        location_id: LOC_A, type: 'close', source: 'event', source_id: PW_CLOSED,
        observed_at: '2026-12-31T11:00:00-05:00',
      }],
    });
    expect(out.isError, JSON.stringify(out.envelope)).toBe(false);
    expect(out.envelope.result.rows[0].after.observed_at).toBe('2026-12-31T16:00:00.000Z');
  });

  it('insert rejects mismatched observed_at naming expected time, and rejects close obs on open window', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 81 }), tables: makeTables() });
    const bad = await tool(fake, 'insert', {
      table: 'paddock_observations',
      rows: [{
        location_id: LOC_A, type: 'close', source: 'event', source_id: PW_CLOSED,
        observed_at: '2026-12-31T23:26:00.000Z',
      }],
    });
    expect(bad.isError).toBe(true);
    expect(bad.envelope.error.code).toBe('validation');
    expect(JSON.stringify(bad.envelope.error)).toContain('2026-12-31T16:00:00.000Z');

    const openClose = await tool(fake, 'insert', {
      table: 'paddock_observations',
      rows: [{ location_id: LOC_A, type: 'close', source: 'event', source_id: PW_OPEN }],
    });
    expect(openClose.isError).toBe(true);
    expect(JSON.stringify(openClose.envelope.error)).toMatch(/still open|close or save the window first/i);
  });

  it('does not reveal a window in another operation', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 81 }), tables: makeTables() });
    const out = await tool(fake, 'insert', {
      table: 'paddock_observations',
      rows: [{ location_id: LOC_A, type: 'open', source: 'event', source_id: PW_OTHER_OP }],
    });
    expect(out.isError).toBe(true);
    expect(JSON.stringify(out.envelope.error)).not.toContain('2026-12-20');
  });

  it('onboarding insert follows the same boundary fill and rejection rules', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 81, connection_kind: 'onboarding' }), tables: makeTables() });
    const ok = await tool(fake, 'insert', {
      table: 'paddock_observations',
      rows: [{ location_id: LOC_A, type: 'open', source: 'event', source_id: PW_CLOSED }],
    });
    expect(ok.isError, JSON.stringify(ok.envelope)).toBe(false);
    expect(ok.envelope.result.rows[0].after.observed_at).toBe('2026-12-28T14:00:00.000Z');

    const bad = await tool(fake, 'insert', {
      table: 'paddock_observations',
      rows: [{ location_id: LOC_A, type: 'open', source: 'event', source_id: PW_CLOSED, observed_at: '2026-12-31T00:00:00.000Z' }],
    });
    expect(bad.isError).toBe(true);
  });

  it('window update reports follow_up_observations for aligned obs only, and follow-up update succeeds', async () => {
    const tables = makeTables();
    let issued = null;
    const fake = createFakeSupabase({
      begin: () => writeBegin({ schema_version: 81 }),
      tables,
      issue: (b) => { issued = b; return { token: 'tok-win-1', token_hint: 'tok-…in-1', expires_at: '2026-12-31T23:36:00Z', token_id: TOKEN_A }; },
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload: issued.p_payload, payload_hash: issued.p_payload_hash, tool: issued.p_tool, target_table: issued.p_target_table }),
    });
    const prev = await tool(fake, 'update', {
      table: 'event_paddock_windows',
      rows: [{ id: PW_CLOSED, changes: { date_closed: '2026-12-31', time_closed: '15:00' } }],
    });
    expect(prev.isError, JSON.stringify(prev.envelope)).toBe(false);
    expect(prev.envelope.result.follow_up_observations).toEqual([{
      id: OBS_ALIGNED,
      location_id: LOC_A,
      source_id: PW_CLOSED,
      type: 'close',
      current_observed_at: '2026-12-31T16:00:00.000Z',
      required_observed_at: '2026-12-31T20:00:00.000Z',
    }]);

    // Commit window update -> also returns follow_up_observations
    const committed = await tool(fake, 'commit', {
      token: prev.envelope.result.token,
      idempotency_key: 'idem-oi0369-win-1',
    });
    expect(committed.isError, JSON.stringify(committed.envelope)).toBe(false);
    expect(committed.envelope.result.follow_up_observations).toEqual(prev.envelope.result.follow_up_observations);

    // Update fake table to reflect committed window change, then run follow-up obs update
    tables.event_paddock_windows[1].time_closed = '15:00';
    const obsPrev = await tool(fake, 'update', {
      table: 'paddock_observations',
      rows: [{ id: OBS_ALIGNED, changes: { observed_at: '2026-12-31T20:00:00.000Z' } }],
    });
    expect(obsPrev.isError, JSON.stringify(obsPrev.envelope)).toBe(false);
    expect(obsPrev.envelope.result.rows[0].after.observed_at).toBe('2026-12-31T20:00:00.000Z');
  });

  it('editing notes only on a legacy mismatched observation remains allowed and preserves observed_at', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 81 }), tables: makeTables() });
    const out = await tool(fake, 'update', {
      table: 'paddock_observations',
      rows: [{ id: OBS_MISMATCH, changes: { notes: 'updated note' } }],
    });
    expect(out.isError, JSON.stringify(out.envelope)).toBe(false);
    expect(out.envelope.result.rows[0].after.observed_at).toBe('2026-12-31T22:00:00.000Z');
    expect(out.envelope.result.rows[0].after.notes).toBe('updated note');
  });

  it('commit fails with conflict if the underlying paddock window changed after preview', async () => {
    const tables = makeTables();
    let issued = null;
    const fake = createFakeSupabase({
      begin: () => writeBegin({ schema_version: 81 }),
      tables,
      issue: (b) => { issued = b; return { token: 'tok-stale-1', token_hint: 'tok-…le-1', expires_at: '2026-12-31T23:36:00Z', token_id: TOKEN_A }; },
      consume: () => ({ status: 'ok', token_id: TOKEN_A, payload: issued.p_payload, payload_hash: issued.p_payload_hash, tool: issued.p_tool, target_table: issued.p_target_table }),
    });
    const prev = await tool(fake, 'insert', {
      table: 'paddock_observations',
      rows: [{ location_id: LOC_A, type: 'close', source: 'event', source_id: PW_CLOSED }],
    });
    expect(prev.isError).toBe(false);

    // Underlying window changes before commit
    tables.event_paddock_windows[1].time_closed = '14:00';
    const committed = await tool(fake, 'commit', {
      token: prev.envelope.result.token,
      idempotency_key: 'idem-oi0369-stale-1',
    });
    expect(committed.isError).toBe(true);
    expect(committed.envelope.error.code).toBe('conflict');
  });

  it('describe on paddock_observations includes observed_at column meaning', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin({ schema_version: 81 }), tables: makeTables() });
    const out = await tool(fake, 'describe', { table: 'paddock_observations' });
    expect(out.isError).toBe(false);
    const col = out.envelope.result.columns.find((c) => c.column === 'observed_at');
    expect(col?.meaning).toContain('date_opened');
    expect(col?.meaning).toContain('12:00 noon');
  });
});
