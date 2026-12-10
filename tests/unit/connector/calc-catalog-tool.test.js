/**
 * @file OI-0297 P1 — the `calc_catalog` named read: the app's own calc metadata, no farm rows.
 * Brief: session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md §6.
 */
import { describe, it, expect } from 'vitest';
import { runToolCall, TOOL_NAMES, TOOL_DEFS, ONBOARDING_TOOL_NAMES, UnknownToolError } from '../../../src/features/connector/server/tools.js';
import { NAMED_READ_NAMES, CALC_IDS } from '../../../src/features/connector/server/named-reads.js';
import { getAllCalcs } from '../../../src/utils/calc-registry.js';
import { filterCalcs, sortedCalcs } from '../../../src/utils/calc-catalog.js';
import { READ_TOOLS } from '../../../src/features/connector/activity-data.js';

const OP = '00000000-0000-4000-8000-000000100001';

/** A database that fails the test if the tool reads or writes any farm table. */
function createDb({ level = 'look_only' } = {}) {
  const calls = { rpc: [], select: [] };
  const begin = {
    call_id: '00000000-0000-4000-8000-000000000077', allowed: true, refusal: null,
    farm: { operation_id: OP, operation_name: 'Test Farm', farms: [] },
    connection: { id: '00000000-0000-4000-8000-000000000090', kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', access_level: level },
    onboarding_session: null, schema_version: 64,
  };
  return {
    actorUserId: '00000000-0000-4000-8000-000000000066',
    calls,
    async rpc(name, args) { calls.rpc.push({ name, args }); return name === 'connector_begin_call' ? begin : null; },
    async select(table) { calls.select.push(table); throw new Error('calc_catalog must not read farm rows'); },
  };
}

const call = (db, args = {}) => runToolCall({ name: 'calc_catalog', args: { intent: 'what does the app calculate', ...args }, db });
const resultOf = async (args, db = createDb()) => {
  const out = await call(db, args);
  expect(out.isError, JSON.stringify(out.envelope.error)).toBe(false);
  return out.envelope.result;
};

describe('calc_catalog', () => {
  it('is a registered read-only named read, listed in the activity read tools', () => {
    expect(NAMED_READ_NAMES).toContain('calc_catalog');
    expect(TOOL_NAMES).toContain('calc_catalog');
    expect(READ_TOOLS).toContain('calc_catalog');
    const def = TOOL_DEFS.find((t) => t.name === 'calc_catalog');
    expect(def.annotations.readOnlyHint).toBe(true);
    expect(def.inputSchema.required).toEqual(['intent']);
    expect(Object.keys(def.inputSchema.properties).sort()).toEqual(['category', 'cursor', 'id', 'intent', 'page_size', 'q']);
    expect(CALC_IDS.calc_catalog).toEqual([]);
  });

  it('is on the MCP connector surface only, not the onboarding tool loop (its prompt names exactly the onboarding tools)', async () => {
    expect(ONBOARDING_TOOL_NAMES).not.toContain('calc_catalog');
    await expect(runToolCall({ name: 'calc_catalog', args: { intent: 'x' }, db: createDb(), surface: 'onboarding' })).rejects.toBeInstanceOf(UnknownToolError);
  });

  it('the context and list_tables text point at it', () => {
    for (const name of ['context', 'list_tables']) {
      expect(TOOL_DEFS.find((t) => t.name === name).description).toContain('calc_catalog');
    }
  });

  it('reads no farm rows and writes nothing, and the call is begun and finished like any other', async () => {
    const db = createDb();
    await resultOf({}, db);
    expect(db.calls.select).toEqual([]);
    expect(db.calls.rpc.map((c) => c.name)).toEqual(['connector_begin_call', 'connector_finish_call']);
    expect(db.calls.rpc[0].args.p_tool).toBe('calc_catalog');
    expect(db.calls.rpc[1].args.p_status).toBe('ok');
    expect(db.calls.rpc.some((c) => c.name === 'connector_issue_confirm_token')).toBe(false);
  });

  it('pages through every registered calc exactly once, in id order, with no function in the output', async () => {
    const seen = [];
    let cursor;
    let pages = 0;
    do {
      const r = await resultOf({ page_size: 25, ...(cursor ? { cursor } : {}) });
      expect(r.total).toBe(getAllCalcs().length);
      expect(r.matched).toBe(r.total);
      expect(r.calc_ids).toEqual(r.calcs.map((c) => c.id));
      expect(r.unknown).toEqual([]);
      expect(r).not.toHaveProperty('as_of');
      expect(r).not.toHaveProperty('unit_system');
      seen.push(...r.calc_ids);
      cursor = r.next_cursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect([...seen].sort()).toEqual(getAllCalcs().map((c) => c.name).sort());
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('metadata carries the §5 fields and never `fn`', async () => {
    const r = await resultOf({ id: 'FED-8' });
    expect(r.calcs).toHaveLength(1);
    const c = r.calcs[0];
    expect(c).not.toHaveProperty('fn');
    expect(JSON.stringify(r)).not.toMatch(/=>|function/);
    expect(c).toMatchObject({ id: 'FED-8', category: 'feed', connector: { tools: ['feed_inventory'] } });
    for (const key of ['aliases', 'title', 'description', 'formula', 'inputs', 'output', 'source', 'ruling', 'spec_ref', 'screens', 'example']) {
      expect(c, key).toHaveProperty(key);
    }
    expect(c.inputs.every((i) => 'name' in i && 'unit' in i)).toBe(true);
  });

  it('filters by id (an alias too), category and q', async () => {
    expect((await resultOf({ id: 'ANI-LAC' })).calc_ids).toEqual(['ANI-LAC']);
    expect((await resultOf({ id: 'Lactation status' })).calc_ids).toEqual(['ANI-LAC']);
    const npk = await resultOf({ category: 'npk', page_size: 25 });
    expect(npk.calc_ids.length).toBeGreaterThan(0);
    expect(npk.calcs.every((c) => c.category === 'npk')).toBe(true);
    const q = await resultOf({ q: 'weaning', page_size: 25 });
    expect(q.calc_ids).toContain('ANI-3');
    expect((await resultOf({ id: 'NOPE-9' })).calc_ids).toEqual([]);
    expect((await resultOf({ category: 'feed', q: 'plausib' })).calc_ids).toEqual(['FED-7']);
  });

  it('refuses a bad argument, a bad page size and a cursor from another filter', async () => {
    for (const args of [{ page_size: 0 }, { page_size: 26 }, { page_size: 1.5 }, { id: '' }, { id: 7 }, { q: 'x'.repeat(201) }, { extra: 1 }]) {
      const out = await call(createDb(), args);
      expect(out.isError, JSON.stringify(args)).toBe(true);
      expect(out.envelope.error.code).toBe('validation');
    }
    const first = await resultOf({ page_size: 5 });
    const other = await call(createDb(), { category: 'feed', cursor: first.next_cursor });
    expect(other.isError).toBe(true);
    expect(other.envelope.error.code).toBe('validation');
    const junk = await call(createDb(), { cursor: 'not-a-cursor' });
    expect(junk.isError).toBe(true);
  });

  it('works for a look-only connection (it is not a write tool)', async () => {
    const db = createDb({ level: 'look_only' });
    const out = await call(db, { id: 'FED-8' });
    expect(out.isError).toBe(false);
  });
});

describe('calc_catalog cursor with non-ASCII filter text (PR #699 review B1)', () => {
  const b64url = (buf) => Buffer.from(buf).toString('base64url');
  const SYMBOLS = ['—', '×', '≤', '°', '₂'];

  it.each(SYMBOLS)('q %j paged one at a time returns every match once, with no internal error', async (q) => {
    const seen = [];
    let cursor;
    let pages = 0;
    do {
      const out = await call(createDb(), { q, page_size: 1, ...(cursor ? { cursor } : {}) });
      expect(out.isError, JSON.stringify(out.envelope.error)).toBe(false);
      seen.push(...out.envelope.result.calc_ids);
      cursor = out.envelope.result.next_cursor;
      pages += 1;
    } while (cursor && pages < 70);
    expect(cursor).toBeFalsy();
    expect(new Set(seen).size).toBe(seen.length);
    const direct = filterCalcs(sortedCalcs(), { q }).map((c) => c.name);
    expect(seen).toEqual(direct);
  });

  it("Design's repro: q '—' with page_size 1 returns a cursor that the next page accepts", async () => {
    const first = await resultOf({ q: '—', page_size: 1 });
    expect(first.matched).toBeGreaterThan(1);
    expect(first.next_cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    const second = await resultOf({ q: '—', page_size: 1, cursor: first.next_cursor });
    expect(second.calc_ids).toHaveLength(1);
    expect(second.calc_ids[0]).not.toBe(first.calc_ids[0]);
  });

  it('a cursor that is not base64url of UTF-8 JSON, or is tampered, is a validation error, never internal', async () => {
    const key = (q) => JSON.stringify([null, null, q]);
    const bad = {
      garbage: 'not-a-cursor',
      'non-ascii cursor': '—',
      'invalid utf-8': b64url(Buffer.from([0xff, 0xfe, 0xfd])),
      'json string': b64url(Buffer.from('"text"', 'utf8')),
      'negative offset': b64url(Buffer.from(JSON.stringify({ v: 1, o: -1, k: key(null) }), 'utf8')),
      'wrong version': b64url(Buffer.from(JSON.stringify({ v: 2, o: 0, k: key(null) }), 'utf8')),
      'number cursor': 5,
      'object cursor': { a: 1 },
      'empty cursor': '',
    };
    for (const [name, cursor] of Object.entries(bad)) {
      const out = await call(createDb(), { cursor });
      expect(out.isError, name).toBe(true);
      expect(out.envelope.error.code, name).toBe('validation');
    }
    // A valid cursor for '—' used with a different q is refused too.
    const first = await resultOf({ q: '—', page_size: 1 });
    const other = await call(createDb(), { q: '×', page_size: 1, cursor: first.next_cursor });
    expect(other.isError).toBe(true);
    expect(other.envelope.error.code).toBe('validation');
  });

  it('a cursor from before this fix (ASCII filter) still decodes', async () => {
    const legacy = Buffer.from(JSON.stringify({ v: 1, o: 2, k: JSON.stringify([null, null, 'kg']) }), 'latin1').toString('base64url');
    const out = await resultOf({ q: 'kg', page_size: 2, cursor: legacy });
    expect(out.calc_ids.length).toBeGreaterThan(0);
  });
});
