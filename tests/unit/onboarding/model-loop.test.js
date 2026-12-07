/**
 * @file #437 PR D D1b-2 — onboarding model loop core (brief §3.2, I5, I6, I9; Design D1b-2 rule 1:
 * the loop calls runToolCall with surface 'onboarding', so commit is never reachable).
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/features/connector/server/tools.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, runToolCall: vi.fn(actual.runToolCall) };
});
vi.mock('../../../src/data/schema-release.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, RELEASED_SCHEMA_VERSION: 65 };
});

import { runToolCall, ONBOARDING_TOOL_DEFS } from '../../../src/features/connector/server/tools.js';
import { runOnboardingTurn, providerTools } from '../../../src/features/onboarding/server/model-loop.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { createFakeSupabase, writeBegin, botJwt, SUPABASE_URL, ANON, GATE } from '../connector/fake-supabase.js';

const onboardingBegin = () => writeBegin({
  schema_version: 65,
  connection: { ...writeBegin().connection, kind: 'onboarding', client: 'gtho_hosted', label: 'Onboarding' },
  onboarding_session: { id: '00000000-0000-4000-8000-00000000a901', expires_at: '2026-12-13T12:00:00Z' },
});
const dbOf = (fake) => createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
const call = (name, args, id = `call_${name}`) => ({ type: 'function_call', call_id: id, name, arguments: JSON.stringify({ intent: 'farmer asked', ...args }) });
const say = (text) => ({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
const scripted = (...replies) => {
  const bodies = [];
  const respond = vi.fn(async (body) => { bodies.push(globalThis.structuredClone(body)); return replies.shift() ?? say('done'); });
  return { respond, bodies };
};
const base = (fake, respond, extra = {}) => ({
  respond, meter: vi.fn(), db: dbOf(fake), model: 'test-model', instructions: 'shared instructions',
  input: [{ role: 'user', content: 'Set up my farm' }], maxToolRounds: 3, maxOutputTokens: 500, ...extra,
});

describe('onboarding model loop', () => {
  it("calls every tool through runToolCall with surface 'onboarding' (Design rule 1)", async () => {
    runToolCall.mockClear();
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    const { respond } = scripted({ output: [call('context', {}), call('list_tables', {}, 'c2')] }, say('Here is your farm.'));
    const out = await runOnboardingTurn(base(fake, respond));
    expect(out).toMatchObject({ status: 'answered', text: 'Here is your farm.', rounds: 2 });
    expect(runToolCall).toHaveBeenCalledTimes(2);
    for (const [arg] of runToolCall.mock.calls) expect(arg.surface).toBe('onboarding');
  });

  it('offers exactly the onboarding tools (no commit), sends store:false and never a previous_response_id (I6)', async () => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    const { respond, bodies } = scripted({ id: 'resp_1', output: [call('context', {})] }, { id: 'resp_2', ...say('ok') });
    await runOnboardingTurn(base(fake, respond));
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(body.store).toBe(false);
      expect(body).not.toHaveProperty('previous_response_id');
      expect(JSON.stringify(body)).not.toContain('resp_1');
      expect(body.tools.map((t) => t.name)).toEqual(ONBOARDING_TOOL_DEFS.map((d) => d.name));
      expect(body.tools.map((t) => t.name)).not.toContain('commit');
      expect(body.max_output_tokens).toBe(500);
    }
    // The second call carries the whole context: the user turn, the call and its output.
    expect(bodies[1].input.map((i) => i.type ?? i.role)).toEqual(['user', 'function_call', 'function_call_output']);
    expect(providerTools()[0]).toMatchObject({ type: 'function', name: ONBOARDING_TOOL_DEFS[0].name, parameters: ONBOARDING_TOOL_DEFS[0].inputSchema });
  });

  it('a model commit (or any unknown tool) answers unknown_tool and makes no request', async () => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin(), consume: () => { throw new Error('must not consume'); } });
    const { respond, bodies } = scripted({ output: [call('commit', { preview_id: 'gtp_preview-0001-AbCdEf', idempotency_key: 'idem-0001' })] }, say('I cannot save; please press Approve.'));
    const out = await runOnboardingTurn(base(fake, respond));
    expect(fake.requests).toHaveLength(0);
    expect(out.toolCalls).toMatchObject([{ name: 'commit', isError: true }]);
    expect(JSON.parse(bodies[1].input.at(-1).output)).toEqual({ error: { code: 'unknown_tool', message: 'That tool is not available here.' } });
  });

  it('returns previews the farmer can Approve; the model never approves (I9)', async () => {
    const fake = createFakeSupabase({
      begin: () => onboardingBegin(),
      issue: () => ({ preview_id: 'gtp_preview-0001-AbCdEf', token_hint: 'preview-', expires_at: '2026-12-04T12:10:00Z', token_id: 'tid-1' }),
    });
    const rows = [{ name: 'North paddock', type: 'land' }];
    const { respond } = scripted({ output: [call('insert', { table: 'locations', source_document: 'typed in chat', rows })] }, say('Press Approve to save.'));
    const out = await runOnboardingTurn(base(fake, respond));
    expect(out.previews).toEqual([expect.objectContaining({ tool: 'insert', preview_id: 'gtp_preview-0001-AbCdEf' })]);
    expect(fake.requests.map((r) => r.path)).not.toContain('/rest/v1/rpc/connector_consume_confirm_token');
  });

  it('stops at maxToolRounds with a final tools-off call, and meters every provider call first', async () => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    const loop = { output: [call('context', {})] };
    const { respond, bodies } = scripted(loop, loop, { output: [call('context', {})] });
    const meter = vi.fn();
    const out = await runOnboardingTurn(base(fake, respond, { maxToolRounds: 2, meter }));
    expect(out.status).toBe('tool_rounds_exhausted');
    expect(bodies).toHaveLength(3);
    expect(bodies[2].tool_choice).toBe('none');
    expect(meter.mock.calls.map(([e]) => e.round)).toEqual([1, 2, 3]);
  });

  it('a provider failure propagates after it was metered (usage stays unreconciled, not zero)', async () => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    const meter = vi.fn();
    await expect(runOnboardingTurn(base(fake, async () => { throw new Error('timeout'); }, { meter }))).rejects.toThrow('timeout');
    expect(meter).toHaveBeenCalledTimes(1);
  });

  it('bad arguments answer validation without a call; missing bounds or bindings throw (no built-in limits)', async () => {
    const fake = createFakeSupabase({ begin: () => onboardingBegin() });
    const { respond, bodies } = scripted({ output: [{ type: 'function_call', call_id: 'x', name: 'context', arguments: '[1,2]' }] }, say('ok'));
    await runOnboardingTurn(base(fake, respond));
    expect(JSON.parse(bodies[1].input.at(-1).output).error.code).toBe('validation');
    expect(fake.requests).toHaveLength(0);
    for (const bad of [{ maxToolRounds: undefined }, { maxOutputTokens: 0 }, { meter: 'not-a-function' }, { db: null }, { model: '' }]) {
      await expect(runOnboardingTurn(base(fake, respond, bad))).rejects.toThrow(/onboarding-loop/);
    }
  });

  it('two farms interleaved: each turn sees only its own context and its own hosted login (I5)', async () => {
    const fakeA = createFakeSupabase({ begin: () => onboardingBegin() });
    const fakeB = createFakeSupabase({ begin: () => onboardingBegin() });
    const a = scripted({ output: [call('context', {})] }, say('A done'));
    const b = scripted({ output: [call('context', {})] }, say('B done'));
    const [outA, outB] = await Promise.all([
      runOnboardingTurn(base(fakeA, a.respond, { input: [{ role: 'user', content: 'farm-A-secret-note' }] })),
      runOnboardingTurn(base(fakeB, b.respond, { input: [{ role: 'user', content: 'farm-B-secret-note' }] })),
    ]);
    expect([outA.text, outB.text]).toEqual(['A done', 'B done']);
    expect(JSON.stringify(a.bodies)).not.toContain('farm-B');
    expect(JSON.stringify(b.bodies)).not.toContain('farm-A');
    expect(fakeA.requests.length).toBeGreaterThan(0);
    expect(fakeB.requests.length).toBeGreaterThan(0);
  });
});
