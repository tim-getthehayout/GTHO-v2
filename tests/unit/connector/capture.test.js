/**
 * @file #437 PR C1 #559/#560 — report_gap and file_feedback, plus capture linkage at the tool
 * layer. Brief: BOT_CONNECTOR_PR_C_2026-12-04.md §4.4, §7.1. Retention sweep tests that need a
 * live database are in the 064 PGlite harness (commit 5 / T10). Success paths mock the compiled
 * ceiling to 64.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return { ...actual, RELEASED_SCHEMA_VERSION: 64 };
});

import { runToolCall, TOOL_NAMES } from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import {
  createFakeSupabase, writeBegin, botJwt, TOKEN_A, BOT_USER_A, OP_A, SUPABASE_URL, ANON, GATE,
} from './fake-supabase.js';

const GAP_ID = '00000000-0000-4000-8000-00000000a801';
const INTENT = 'file a note';

function dbFor(fake, token = botJwt()) {
  return createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token });
}
async function tool(fake, name, args, token = botJwt()) {
  return runToolCall({ name, args: { intent: INTENT, ...args }, db: dbFor(fake, token), now: () => 1_000 });
}
const rpcNames = (fake) => fake.requests
  .filter((r) => r.path.startsWith('/rest/v1/rpc/'))
  .map((r) => r.path.split('/').pop());
const errorOf = (out) => out.envelope.error;

describe('report_gap (#559)', () => {
  it('logs a redacted gap and does not issue a token, including for a look-only connection', async () => {
    let logged;
    const look = writeBegin({ connection: { ...writeBegin().connection, access_level: 'look_only' } });
    const fake = createFakeSupabase({
      begin: () => look,
      logGap: (body) => { logged = body; return GAP_ID; },
    });
    const out = await tool(fake, 'report_gap', { asked: 'Can you email Pat at 555-1212?', reason: 'no email tool' });
    expect(out.isError).toBe(false);
    expect(out.envelope.result.gap_id).toBe(GAP_ID);
    expect(logged.p_call_id).toBe(look.call_id);
    expect(logged.p_asked).toBe('Can you email Pat at 555-1212?');
    expect(logged.p_asked_redacted).not.toMatch(/555-1212/);
    expect(logged.p_asked_redacted).toBe('Can you email Pat at ###-####?');
    expect(logged.p_reason).toBe('no email tool');
    expect(out.envelope.result.tell_farmer).toBe('Tell the farmer: I\'ve sent your full request and the reason I couldn\'t do it to the GTHO team. It\'s also in your farm\'s Feedback list, labeled "Assistant couldn\'t do".');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_log_gap', 'connector_finish_call']);
    expect(rpcNames(fake)).not.toContain('connector_issue_confirm_token');
  });

  it('replaces a reason that appears inside asked', async () => {
    let logged;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      logGap: (body) => { logged = body; return GAP_ID; },
    });
    const out = await tool(fake, 'report_gap', { asked: 'Please add no email tool soon', reason: 'no email tool' });
    expect(out.isError).toBe(false);
    expect(logged.p_asked_redacted).toBe('Please add [name] soon');
    expect(out.envelope.result.tell_farmer).toBe('Tell the farmer: I\'ve sent your full request and the reason I couldn\'t do it to the GTHO team. It\'s also in your farm\'s Feedback list, labeled "Assistant couldn\'t do".');
  });

  it('sends 1,000 characters unchanged and clips longer values without splitting a surrogate pair', async () => {
    const cases = [
      ['x'.repeat(1000), 'y'.repeat(1000), 'x'.repeat(1000), 'y'.repeat(1000)],
      ['x'.repeat(1001), 'y'.repeat(1001), 'x'.repeat(1000), 'y'.repeat(1000)],
      ['x'.repeat(1500), 'short reason', 'x'.repeat(1000), 'short reason'],
      ['short ask', 'y'.repeat(1500), 'short ask', 'y'.repeat(1000)],
    ];
    for (const [asked, reason, sentAsked, sentReason] of cases) {
      let logged;
      const fake = createFakeSupabase({
        begin: () => writeBegin(),
        logGap: (body) => { logged = body; return GAP_ID; },
      });
      const out = await tool(fake, 'report_gap', { asked, reason });
      expect(out.isError).toBe(false);
      expect(logged.p_asked).toBe(sentAsked);
      expect(logged.p_reason).toBe(sentReason);
      expect(out.envelope.result.tell_farmer).toBe('Tell the farmer: I\'ve sent your full request and the reason I couldn\'t do it to the GTHO team. It\'s also in your farm\'s Feedback list, labeled "Assistant couldn\'t do".');
    }
    const emoji = '\uD83D\uDE00';
    const split = `${'a'.repeat(999)}${emoji}`;
    expect(split.length).toBe(1001);
    expect(split.charCodeAt(999)).toBe(0xD83D);
    let logged;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      logGap: (body) => { logged = body; return GAP_ID; },
    });
    const out = await tool(fake, 'report_gap', { asked: split, reason: 'edge' });
    expect(out.isError).toBe(false);
    expect(logged.p_asked).toBe('a'.repeat(999));
    expect(logged.p_reason).toBe('edge');
  });

  it('still rejects more than 2,000 characters', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin() });
    const out = await tool(fake, 'report_gap', { asked: 'x'.repeat(2001), reason: 'too long' });
    expect(errorOf(out).code).toBe('too_large');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('requires asked and reason', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin() });
    const out = await tool(fake, 'report_gap', { asked: '  ', reason: 'missing' });
    expect(errorOf(out).code).toBe('validation');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });
});

describe('file_feedback (#559)', () => {
  it('is look_only refused and issues no token', async () => {
    const look = writeBegin({ connection: { ...writeBegin().connection, access_level: 'look_only' } });
    const fake = createFakeSupabase({ begin: () => look });
    const out = await tool(fake, 'file_feedback', { area: 'Home', text: 'The standing-forage card is confusing.' });
    expect(errorOf(out).code).toBe('look_only');
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
  });

  it('previews an insert into submissions with the bot as submitter, then commits the stored payload', async () => {
    let issued;
    const fake = createFakeSupabase({
      begin: () => writeBegin(),
      issue: (body) => { issued = body; return { token: 'tok-fb', token_hint: 'tok-…', expires_at: '2026-12-04T12:10:00Z', token_id: TOKEN_A }; },
      consume: () => ({
        status: 'ok', token_id: TOKEN_A, payload: issued.p_payload, payload_hash: issued.p_payload_hash,
        tool: issued.p_tool, target_table: issued.p_target_table,
      }),
    });
    const preview = await tool(fake, 'file_feedback', { area: 'Home', text: 'The standing-forage card is confusing.' });
    expect(preview.isError).toBe(false);
    expect(preview.envelope.result).toMatchObject({ tool: 'insert', table: 'submissions', token: 'tok-fb', row_count: 1 });
    const after = preview.envelope.result.rows[0].after;
    expect(after).toMatchObject({
      operation_id: OP_A,
      submitter_id: BOT_USER_A,
      type: 'feedback',
      area: 'Home',
      note: 'The standing-forage card is confusing.',
      first_note: 'The standing-forage card is confusing.',
      title: 'The standing-forage card is confusing.',
    });
    expect(issued.p_tool).toBe('insert');
    expect(issued.p_target_table).toBe('submissions');
    const committed = await tool(fake, 'commit', { token: 'tok-fb', idempotency_key: 'idem-fb-01' });
    expect(committed.envelope.result.status).toBe('committed');
    const apply = fake.requests.find((r) => r.path.endsWith('/connector_apply_rows'));
    expect(apply.body.p_op).toBe('insert');
    expect(apply.body.p_table).toBe('submissions');
    expect(apply.body.p_rows).toEqual(issued.p_payload.rows);
  });
});

describe('T17 no leftover write surfaces in this build', () => {
  it('registers no delete or bulk_insert tool', () => {
    expect(TOOL_NAMES).not.toContain('delete');
    expect(TOOL_NAMES).not.toContain('bulk_insert');
    expect(TOOL_NAMES).not.toContain('undo');
  });
});
