/**
 * @file #437 PR B P2a (#554) — gtho-mcp transport and the five read tools, against a fake
 * PostgREST/Auth (synthetic ids). Brief BOT_CONNECTOR_PR_B_2026-12-04.md §4 and §9 tests 1–4.
 * The SQL side (begin_call members, gate, isolation) is tests/sql/run-connector-share-members-061.mjs
 * and tests/sql/run-bot-connector-060.mjs.
 */
import { describe, it, expect } from 'vitest';
import { createMcpHandler, PRM_PATH } from '../../../src/features/connector/server/mcp.js';
import { NAMED_READ_NAMES } from '../../../src/features/connector/server/named-reads.js';
import { TOOL_NAMES, TOOL_DEFS, encodeCursor } from '../../../src/features/connector/server/tools.js';
import { readMcpConfig, CONNECTOR_VERSION, TOOL_VERSION, LIMITS } from '../../../src/features/connector/server/config.js';
import { RELEASED_SCHEMA_VERSION } from '../../../src/data/schema-release.js';
import { NEVER_OFFERED } from '../../../src/features/connector/table-rules.js';
import {
  createFakeSupabase, beginReply, callerError, OP_A, OP_B, FARM_A, CALL_A, SUPABASE_URL, ANON, GATE, SERVICE,
} from './fake-supabase.js';

const config = readMcpConfig({
  GTHO_CONNECTOR_ENABLED: 'true', GTHO_CONNECTOR_GATE_KEY: GATE, SUPABASE_URL, SUPABASE_ANON_KEY: ANON,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE,
}).config;
const FN = `${SUPABASE_URL}/functions/v1/gtho-mcp`;

function post(body, token = 'bot-jwt') {
  return new Request(FN, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}
const call = (name, args, id = 1) => post({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

async function run(fake, request) {
  const handler = createMcpHandler({ config, fetch: fake.fetch, now: () => 1000 });
  const response = await handler(request);
  const text = await response.text();
  return { response, body: text ? JSON.parse(text) : null };
}
const envelopeOf = (body) => body.result.structuredContent;
const rest = (fake) => fake.requests.filter((r) => r.path.startsWith('/rest/v1/'));
const rpcNames = (fake) => rest(fake).filter((r) => r.path.startsWith('/rest/v1/rpc/')).map((r) => r.path.split('/').pop());

describe('config', () => {
  it('is 503-unconfigured without the switch or the gate key, and never reads a service key', () => {
    expect(readMcpConfig({}).reason).toBe('missing:GTHO_CONNECTOR_ENABLED');
    expect(readMcpConfig({ GTHO_CONNECTOR_ENABLED: 'false', SUPABASE_URL, SUPABASE_ANON_KEY: ANON }).reason).toBe('disabled');
    expect(readMcpConfig({ GTHO_CONNECTOR_ENABLED: 'true', SUPABASE_URL, SUPABASE_ANON_KEY: ANON }).reason).toBe('missing:GTHO_CONNECTOR_GATE_KEY');
    expect(Object.keys(config)).toEqual(['supabaseUrl', 'anonKey', 'gateKey', 'resourceUrl']);
    expect(config.resourceUrl).toBe(FN);
  });
});

describe('transport', () => {
  it('serves protected-resource metadata pointing at Supabase Auth', async () => {
    const fake = createFakeSupabase();
    const { response, body } = await run(fake, new Request(`${FN}${PRM_PATH}`));
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ resource: FN, authorization_servers: [`${SUPABASE_URL}/auth/v1`], bearer_methods_supported: ['header'] });
    expect(fake.requests).toHaveLength(0);
  });

  it('answers 401 with the resource_metadata hint when there is no bearer token', async () => {
    const fake = createFakeSupabase();
    const { response } = await run(fake, post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${FN}${PRM_PATH}"`);
    expect(fake.requests).toHaveLength(0);
  });

  it('answers 401 invalid_token when Auth rejects the token', async () => {
    const fake = createFakeSupabase();
    const { response } = await run(fake, post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'expired'));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('initializes with a supported protocol version and tools capability', async () => {
    const fake = createFakeSupabase();
    const { body } = await run(fake, post({ jsonrpc: '2.0', id: 7, method: 'initialize', params: { protocolVersion: '2025-06-18' } }));
    expect(body.id).toBe(7);
    expect(body.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'gtho-mcp', version: CONNECTOR_VERSION } });
    const other = await run(fake, post({ jsonrpc: '2.0', id: 8, method: 'initialize', params: { protocolVersion: '1999-01-01' } }));
    expect(other.body.result.protocolVersion).toBe('2025-11-25');
  });

  it('accepts notifications with 202, refuses batches, GET streams and unknown methods', async () => {
    const fake = createFakeSupabase();
    expect((await run(fake, post({ jsonrpc: '2.0', method: 'notifications/initialized' }))).response.status).toBe(202);
    expect((await run(fake, post([{ jsonrpc: '2.0', id: 1, method: 'ping' }]))).body.error.code).toBe(-32600);
    expect((await run(fake, new Request(FN, { method: 'GET', headers: { authorization: 'Bearer x' } }))).response.status).toBe(405);
    expect((await run(fake, post({ jsonrpc: '2.0', id: 2, method: 'resources/list' }))).body.error.code).toBe(-32601);
    expect((await run(fake, post({ jsonrpc: '2.0', id: 3, method: 'ping' }))).body.result).toEqual({});
  });
});

describe('tools/list', () => {
  it('registers the five read tools, four write tools, two capture tools, six named reads, calc_catalog and paddock_imported_fertility; each requires intent', async () => {
    const fake = createFakeSupabase();
    const { body } = await run(fake, post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
    const names = body.result.tools.map((t) => t.name);
    expect(names).toEqual(['context', 'list_tables', 'describe', 'list', 'get', 'insert', 'update', 'archive', 'commit', 'report_gap', 'file_feedback',
      'animal_reproductive_evidence', 'open_animal_set', 'paddock_grazing_evidence', 'paddock_readiness', 'feed_inventory', 'event_feed_outlook', 'calc_catalog',
      'paddock_imported_fertility', 'paddock_nutrient_deposition', 'herd_intake', 'stored_feed_budget', 'group_metrics', 'farm_costs', 'milk_summary', 'paddock_fertility_response', 'hay_harvested_by_field']);
    expect(TOOL_NAMES).toEqual(names);
    for (const tool of TOOL_DEFS) {
      expect(tool.inputSchema.required[0]).toBe('intent');
      expect(tool.inputSchema.properties.intent).toMatchObject({ type: 'string', minLength: 1, maxLength: 500 });
    }
    for (const name of ['context', 'list_tables', 'describe', 'list', 'get', ...NAMED_READ_NAMES]) {
      expect(TOOL_DEFS.find((t) => t.name === name).annotations.readOnlyHint).toBe(true);
    }
    for (const name of ['insert', 'update', 'archive', 'commit', 'report_gap', 'file_feedback']) {
      expect(TOOL_DEFS.find((t) => t.name === name).annotations.readOnlyHint).toBe(false);
    }
    for (const later of ['bulk_insert', 'undo', 'delete']) expect(names).not.toContain(later);
  });

  it('refuses an unregistered tool as unknown, with no database call', async () => {
    const fake = createFakeSupabase();
    const { body } = await run(fake, call('bulk_insert', { intent: 'add many rows', table: 'animals', rows: [{}] }));
    expect(body.error).toMatchObject({ code: -32602 });
    expect(rest(fake)).toHaveLength(0);
  });
});

describe('every tool call is begin/finish captured with the envelope', () => {
  it('context: begin → finish, gate key + bot JWT + anon key on every REST call, envelope names the farm', async () => {
    const fake = createFakeSupabase();
    const { body } = await run(fake, call('context', { intent: 'who am I connected to' }));
    expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
    for (const r of rest(fake)) {
      expect(r.headers['x-gtho-connector-key']).toBe(GATE);
      expect(r.headers.authorization).toBe('Bearer bot-jwt');
      expect(r.headers.apikey).toBe(ANON);
      expect(JSON.stringify(r.headers)).not.toContain(SERVICE);
    }
    const begin = rest(fake)[0].body;
    expect(begin).toMatchObject({ p_tool: 'context', p_tool_version: TOOL_VERSION, p_connector_version: CONNECTOR_VERSION, p_intent: 'who am I connected to', p_args: {} });
    const finish = rest(fake)[1].body;
    expect(finish).toMatchObject({ p_call_id: CALL_A, p_status: 'ok', p_row_count: 0, p_error_code: null });
    const env = envelopeOf(body);
    expect(body.result.isError).toBe(false);
    expect(env).toMatchObject({
      farm: { operation_id: OP_A, operation_name: 'Test Farm A', farms: [{ id: FARM_A, name: 'Home' }] },
      connection: { label: 'Farm Assistant', kind: 'farm_assistant' },
      schema_version: 60, connector_version: CONNECTOR_VERSION, tool_version: TOOL_VERSION, call_id: CALL_A,
    });
    expect(Object.keys(env.connection)).toEqual(['label', 'kind']);
    expect(env.result).toMatchObject({ limits: LIMITS, schema_version: 60, ceiling: RELEASED_SCHEMA_VERSION, onboarding_session: null });
    expect(env.result.tables).toContain('operations');
    expect(env.result).not.toHaveProperty('members');
    expect(JSON.parse(body.result.content[0].text)).toEqual(env);
  });

  it('context returns members only when begin_call carries them (Q-T3 on)', async () => {
    const members = [{ user_id: '00000000-0000-4000-8000-00000000a401', display_name: 'Pat', role: 'owner' }];
    const fake = createFakeSupabase({ begin: () => beginReply({ members }) });
    const { body } = await run(fake, call('context', { intent: 'who works here' }));
    expect(envelopeOf(body).result.members).toEqual(members);
    // Members never go to the capture summary.
    expect(JSON.stringify(rest(fake)[1].body)).not.toContain('Pat');
  });

  it('intent is required: missing, empty or too long is a validation error and nothing is called', async () => {
    for (const args of [{}, { intent: '' }, { intent: '   ' }, { intent: 'x'.repeat(501) }, { intent: 5 }]) {
      const fake = createFakeSupabase();
      const { body } = await run(fake, call('list_tables', args));
      expect(body.result.isError).toBe(true);
      expect(envelopeOf(body).error.code).toBe('validation');
      expect(rest(fake)).toHaveLength(0);
    }
  });

  it('redacts digits and arg values into intent_redacted; the original intent is kept', async () => {
    const fake = createFakeSupabase();
    await run(fake, call('describe', { intent: 'what does "north pasture" table animals hold, 12 head', table: 'animals' }));
    expect(rest(fake)[0].body.p_intent_redacted).toBe('what does [name] table [name] hold, ## head');
    expect(rest(fake)[0].body.p_intent).toContain('12 head');
  });
});

describe('refusals and fail-closed', () => {
  const cases = [
    ['one-farm-per-account', 'one_farm_per_account'],
    ['not-connected', 'not_connected'],
    ['not-a-connected-assistant', 'not_connected'],
    ['wrong-client', 'wrong_client'],
    ['connector-gate-closed', 'connector_gate_closed'],
    ['onboarding-session-ended', 'onboarding_session_ended'],
  ];
  for (const [message, code] of cases) {
    it(`connector_caller ${message} → ${code}; no read, no finish`, async () => {
      const fake = createFakeSupabase({ begin: () => callerError(message) });
      const { body } = await run(fake, call('list', { intent: 'list animals', table: 'animals' }));
      expect(body.result.isError).toBe(true);
      expect(envelopeOf(body)).toMatchObject({ farm: null, call_id: null, error: { code } });
      expect(rpcNames(fake)).toEqual(['connector_begin_call']);
      expect(rest(fake).filter((r) => r.path === '/rest/v1/animals')).toHaveLength(0);
    });
  }

  it('a rate-limited (refused) call is returned with the farm; begin_call already closed it', async () => {
    const fake = createFakeSupabase({ begin: () => beginReply({ allowed: false, refusal: 'rate_limited_minute' }) });
    const { body } = await run(fake, call('context', { intent: 'again' }));
    expect(envelopeOf(body)).toMatchObject({ farm: { operation_id: OP_A }, call_id: CALL_A, error: { code: 'rate_limited', limit: 'minute' } });
    expect(rpcNames(fake)).toEqual(['connector_begin_call']);
  });

  it('a JWT PostgREST rejects is HTTP 401 so the client refreshes', async () => {
    const fake = createFakeSupabase({ begin: () => new Response(JSON.stringify({ code: 'PGRST303', message: 'JWT expired' }), { status: 401 }) });
    const { response } = await run(fake, call('context', { intent: 'hi' }));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('invalid_token');
  });

  it('a membership removed between begin and finish fails closed (no result returned)', async () => {
    const fake = createFakeSupabase({ finish: () => callerError('one-farm-per-account'), tables: { animals: [] } });
    const { body } = await run(fake, call('list', { intent: 'list', table: 'animals' }));
    expect(body.error).toMatchObject({ code: -32603 });
    expect(body.result).toBeUndefined();
  });
});

describe('hidden tables (Q-T1 / Q-T2)', () => {
  const hidden = ['operation_members', 'assistant_proposals', 'assistant_restore_fences', 'app_logs', 'connector_calls', 'user_preferences', 'release_notes', 'not_a_table'];
  it('list_tables offers no hidden table and marks operations read-only', async () => {
    const fake = createFakeSupabase();
    const { body } = await run(fake, call('list_tables', { intent: 'what can I see' }));
    const list = envelopeOf(body).result;
    const names = list.map((t) => t.table);
    for (const t of NEVER_OFFERED) expect(names).not.toContain(t);
    expect(list.find((t) => t.table === 'operations')).toEqual({ table: 'operations', writable: false, archivable: false, has_entity_module: true });
    expect(list.find((t) => t.table === 'historical_feedings').writable).toBe(false);
    expect(list.find((t) => t.table === 'historical_animal_basis').writable).toBe(false);
    expect(list.find((t) => t.table === 'animals')).toMatchObject({ writable: true, archivable: false });
    expect(list.find((t) => t.table === 'locations')).toMatchObject({ writable: true, archivable: true });
    expect(list.filter((t) => t.writable).length).toBe(list.length - 3);
    expect(rest(fake)[1].body.p_row_count).toBe(list.length);
  });

  it('list_tables offers animal_lactation_periods at stamp 63 and 64 (writable, not archivable) and not at 62', async () => {
    for (const stamp of [63, 64]) {
      const fake = createFakeSupabase({ begin: () => beginReply({ schema_version: stamp }) });
      const { body } = await run(fake, call('list_tables', { intent: 'what can I see' }));
      expect(envelopeOf(body).result.find((t) => t.table === 'animal_lactation_periods'), `stamp ${stamp}`)
        .toEqual({ table: 'animal_lactation_periods', writable: true, archivable: false, has_entity_module: true });
    }
    const old = createFakeSupabase({ begin: () => beginReply({ schema_version: 62 }) });
    const { body } = await run(old, call('list_tables', { intent: 'what can I see' }));
    expect(envelopeOf(body).result.map((t) => t.table)).not.toContain('animal_lactation_periods');
  });

  it('describe animal_lactation_periods gives ten columns with the cohort meanings; server-set columns are read-only', async () => {
    const fake = createFakeSupabase({ begin: () => beginReply({ schema_version: 64 }) });
    const { body } = await run(fake, call('describe', { intent: 'lactation cohorts', table: 'animal_lactation_periods' }));
    const cols = envelopeOf(body).result.columns;
    expect(cols.map((c) => c.column)).toEqual([
      'id', 'operation_id', 'animal_id', 'head_count', 'start_date', 'end_date', 'calved_on', 'notes', 'created_at', 'updated_at',
    ]);
    const by = Object.fromEntries(cols.map((c) => [c.column, c]));
    for (const c of ['id', 'operation_id', 'created_at', 'updated_at']) expect(by[c].read_only, c).toBe(true);
    for (const c of ['animal_id', 'head_count', 'start_date', 'end_date', 'calved_on', 'notes']) expect(by[c].read_only, c).toBe(false);
    expect(by.end_date.meaning).toMatch(/First dry day \(exclusive\)\. Empty means still lactating/);
    expect(by.start_date.meaning).toMatch(/inclusive/);
    expect(by.animal_id.meaning).toMatch(/female bulk lot/);
    expect(by.calved_on.meaning).toMatch(/on or before start_date/);
    expect(by.head_count.meaning).toMatch(/capped at the lot's head count/);
    expect(by.end_date).toMatchObject({ required: false, nullable: true });
  });

  for (const tool of ['describe', 'list', 'get']) {
    it(`${tool} refuses hidden tables with table_not_allowed (captured, no read)`, async () => {
      for (const table of hidden) {
        const fake = createFakeSupabase();
        const { body } = await run(fake, call(tool, { intent: 'peek', table, id: OP_A }));
        expect(envelopeOf(body).error.code).toBe('table_not_allowed');
        expect(rpcNames(fake)).toEqual(['connector_begin_call', 'connector_finish_call']);
        expect(rest(fake)[1].body).toMatchObject({ p_status: 'error', p_error_code: 'table_not_allowed' });
        expect(rest(fake).filter((r) => !r.path.startsWith('/rest/v1/rpc/'))).toHaveLength(0);
      }
    });
  }

  it('describe operations hides schema_version and marks every column read-only', async () => {
    const fake = createFakeSupabase();
    const { body } = await run(fake, call('describe', { intent: 'farm record', table: 'operations' }));
    const d = envelopeOf(body).result;
    expect(d.read_only).toBe(true);
    expect(d.columns.map((c) => c.column)).not.toContain('schema_version');
    expect(d.columns.every((c) => c.read_only)).toBe(true);
  });

  it('describe gives entity field, unit and meaning; server-set columns are read-only', async () => {
    const fake = createFakeSupabase();
    const { body } = await run(fake, call('describe', { intent: 'settings', table: 'farm_settings' }));
    const cols = Object.fromEntries(envelopeOf(body).result.columns.map((c) => [c.column, c]));
    expect(cols.default_au_weight_kg).toMatchObject({ field: 'defaultAuWeightKg', unit: 'kg', read_only: false });
    expect(cols.operation_id.read_only).toBe(true);
    expect(cols.id.read_only).toBe(true);
    // 061 is held: a farm at stamp 60 does not have the Q-T3 column, so it is not described.
    expect(cols.connector_share_member_names).toBeUndefined();
  });

  it('at stamp 61 the Q-T3 column is described as never assistant-settable', async () => {
    const fake = createFakeSupabase({ begin: () => beginReply({ schema_version: 61 }) });
    const { body } = await run(fake, call('describe', { intent: 'settings', table: 'farm_settings' }));
    const col = envelopeOf(body).result.columns.find((c) => c.column === 'connector_share_member_names');
    expect(col).toMatchObject({ type: 'bool', read_only: true });
  });
});

describe('list and get', () => {
  const animals = Array.from({ length: 5 }, (_, i) => ({ id: `00000000-0000-4000-8000-0000000c000${i}`, operation_id: OP_A, tag_num: `T${i}`, active: true }));
  const other = { id: '00000000-0000-4000-8000-0000000d0001', operation_id: OP_B, tag_num: 'B1' };

  it('scopes to the bot\'s farm, applies filters/order, pages with a cursor', async () => {
    const fake = createFakeSupabase({ tables: { animals: [...animals, other] } });
    const args = { intent: 'list animals', table: 'animals', filters: [{ column: 'tag_num', op: 'in', value: ['T1', 'T"2'] }, { column: 'active', op: 'eq', value: true }, { column: 'dam_id', op: 'is_null', value: true }], order: [{ column: 'tag_num', direction: 'desc' }], page_size: 2 };
    const { body } = await run(fake, call('list', args));
    const read = rest(fake).find((r) => r.path === '/rest/v1/animals');
    const q = read.url.searchParams;
    expect(q.get('operation_id')).toBe(`eq.${OP_A}`);
    expect(q.get('tag_num')).toBe('in.("T1","T\\"2")');
    expect(q.get('active')).toBe('eq.true');
    expect(q.get('dam_id')).toBe('is.null');
    expect(q.get('order')).toBe('tag_num.desc,id.asc');
    expect(q.get('limit')).toBe('3');
    expect(q.get('offset')).toBe('0');
    expect(q.get('select').split(',')).toContain('tag_num');
    expect(read.headers['x-gtho-connector-key']).toBe(GATE);
    const page = envelopeOf(body).result;
    expect(page.rows).toHaveLength(2);
    expect(page.next_cursor).toBeTruthy();

    const fake2 = createFakeSupabase({ tables: { animals: [...animals, other] } });
    const next = await run(fake2, call('list', { ...args, cursor: page.next_cursor }));
    expect(rest(fake2).find((r) => r.path === '/rest/v1/animals').url.searchParams.get('offset')).toBe('2');
    expect(envelopeOf(next.body).result.rows).toHaveLength(2);

    const fake3 = createFakeSupabase({ tables: { animals } });
    const wrong = await run(fake3, call('list', { intent: 'x', table: 'animals', cursor: page.next_cursor }));
    expect(envelopeOf(wrong.body).error.code).toBe('validation');
  });

  it('never returns another farm\'s rows (the read always names the bot\'s operation)', async () => {
    const fake = createFakeSupabase({ tables: { animals: [...animals, other] } });
    const { body } = await run(fake, call('list', { intent: 'everything', table: 'animals', page_size: 500 }));
    expect(envelopeOf(body).result.rows.map((r) => r.operation_id)).not.toContain(OP_B);
    const got = await run(createFakeSupabase({ tables: { animals: [other] } }), call('get', { intent: 'that one', table: 'animals', id: other.id }));
    expect(envelopeOf(got.body).error.code).toBe('not_found');
  });

  it('rejects bad filters, order, page sizes and ids as validation (captured)', async () => {
    const bad = [
      { table: 'animals', filters: [{ column: 'nope', op: 'eq', value: 1 }] },
      { table: 'animals', filters: [{ column: 'tag_num', op: 'like', value: 'x' }] },
      { table: 'animals', filters: [{ column: 'dam_id', op: 'eq', value: 'not-a-uuid' }] },
      { table: 'animals', filters: [{ column: 'tag_num', op: 'in', value: [] }] },
      { table: 'animals', order: [{ column: 'nope' }] },
      { table: 'animals', page_size: 501 },
      { table: 'animals', page_size: 0 },
    ];
    for (const args of bad) {
      const fake = createFakeSupabase({ tables: { animals } });
      const { body } = await run(fake, call('list', { intent: 'x', ...args }));
      expect(envelopeOf(body).error.code).toBe('validation');
      expect(rest(fake).at(-1).body).toMatchObject({ p_status: 'error', p_error_code: 'validation' });
    }
    const fake = createFakeSupabase();
    const { body } = await run(fake, call('get', { intent: 'x', table: 'animals', id: '12' }));
    expect(envelopeOf(body).error.code).toBe('validation');
  });

  it('get returns one row of the bot\'s farm; operations is read by its own id', async () => {
    const fake = createFakeSupabase({ tables: { animals, operations: [{ id: OP_A, name: 'Test Farm A' }] } });
    const { body } = await run(fake, call('get', { intent: 'cow T3', table: 'animals', id: animals[3].id }));
    expect(envelopeOf(body).result.row.tag_num).toBe('T3');
    expect(fake.requests.find((r) => String(r.path).includes('connector_finish_call'))?.body).toMatchObject({ p_status: 'ok', p_row_count: 1, p_result_summary: { tool: 'get', table: 'animals', rows: 1 } });
    const op = await run(fake, call('get', { intent: 'farm', table: 'operations', id: OP_A }));
    const read = fake.requests.filter((r) => r.path === '/rest/v1/operations').at(-1);
    expect(read.url.searchParams.getAll('id')).toEqual([`eq.${OP_A}`, `eq.${OP_A}`]);
    expect(read.url.searchParams.get('select')).not.toContain('schema_version');
    expect(envelopeOf(op.body).result.row.name).toBe('Test Farm A');
  });

  it('a cursor is opaque base64url and bound to table + filters + order', () => {
    expect(encodeCursor(10, 'k')).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});
