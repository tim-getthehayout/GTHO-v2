/**
 * Release gate (OI-0324, brief ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md "Dec 13 ruling" R8): a function whose
 * bundle compiles in the schema ceiling must not be deployed or activated below the stamped prod schema.
 * A fake prod read; nothing touches the network.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  run, parseArgs, evaluateGate, readProdStamp, reachableFiles, ceilingBoundFunctions, PROD_PROJECT_REF, CEILING_FILE,
} from '../../../scripts/check-release-ceiling.mjs';
import { RELEASED_SCHEMA_VERSION } from '../../../src/data/schema-release.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PROD_URL = 'https://' + PROD_PROJECT_REF + '.supabase.co';
const KEY = 'sb_secret_TESTKEY_never_printed';

function capture() {
  const lines = { out: [], err: [] };
  return { lines, out: (l) => lines.out.push(l), err: (l) => lines.err.push(l), text: () => [...lines.out, ...lines.err].join('\n') };
}

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    const r = handler(url, init);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body, headers: { get: (n) => (r.headers ?? {})[n.toLowerCase()] ?? null } };
  };
  fn.calls = calls;
  return fn;
}

const baseDeps = (over = {}) => ({
  root: ROOT, cwd: ROOT, ceiling: 67, held: [], functions: ['gtho-onboarding', 'gtho-mcp', 'gtho-assistant'], bound: ['gtho-onboarding', 'gtho-mcp'], head: 'abc1234', treeDirty: false,
  readStamp: async () => ({ stamp: 67, farms: 3 }), ...over,
});

describe('arguments', () => {
  it('needs a function folder name', () => {
    expect(() => parseArgs([])).toThrow(/--function/);
    expect(() => parseArgs(['--function', '../x'])).toThrow(/folder name/);
    expect(parseArgs(['--function', 'gtho-onboarding'])).toEqual({ fn: 'gtho-onboarding', stamp: null });
  });
  it('takes a whole-number stamp only', () => {
    expect(parseArgs(['--function', 'gtho-mcp', '--stamp', '67']).stamp).toBe(67);
    for (const bad of ['0', '6.7', 'abc', '-1']) expect(() => parseArgs(['--function', 'gtho-mcp', '--stamp', bad])).toThrow(/whole number/);
  });
  it('never takes a key from an argument', () => {
    expect(() => parseArgs(['--function', 'gtho-mcp', '--service-key', 'x'])).toThrow(/environment only/);
    expect(() => parseArgs(['--function', 'gtho-mcp', '--whatever'])).toThrow(/unknown argument/);
  });
});

describe('the decision', () => {
  it('passes at or above the stamp and refuses below it', () => {
    expect(evaluateGate({ ceiling: 67, stamp: 67 })).toMatchObject({ ok: true, code: 0 });
    expect(evaluateGate({ ceiling: 68, stamp: 67 })).toMatchObject({ ok: true, code: 0 });
    expect(evaluateGate({ ceiling: 66, stamp: 67, held: [67] })).toMatchObject({ ok: false, code: 1 });
    expect(evaluateGate({ ceiling: 66, stamp: 67, held: [67] }).reason).toMatch(/held: 67.*below the prod stamp 67.*schema_ahead/);
  });
  it('cannot decide on a value that is not a whole number, and refuses', () => {
    expect(evaluateGate({ ceiling: 'x', stamp: 67 })).toMatchObject({ ok: false, code: 2 });
    expect(evaluateGate({ ceiling: 67, stamp: null })).toMatchObject({ ok: false, code: 2 });
    expect(evaluateGate({ ceiling: 67, stamp: 0 })).toMatchObject({ ok: false, code: 2 });
    expect(evaluateGate({ ceiling: 67, stamp: Number.NaN })).toMatchObject({ ok: false, code: 2 });
  });
});

describe('the command (G1 to G6)', () => {
  it('G1 replays the Dec 13 incident: ceiling 66 with 67 held against stamp 67 is refused, exit 1', async () => {
    const c = capture();
    const code = await run(['--function', 'gtho-onboarding'], baseDeps({ ceiling: 66, held: [67], out: c.out, err: c.err }));
    expect(code).toBe(1);
    expect(c.lines.err.join('\n')).toMatch(/REFUSED: ceiling 66 \(held: 67\) is below the prod stamp 67/);
    expect(c.lines.err.join('\n')).toMatch(/Do not deploy or activate gtho-onboarding.*release PR.*raises RELEASED_SCHEMA_VERSION to 67/);
    expect(c.lines.out.join('\n')).not.toMatch(/PASS/);
  });

  it('G2 passes at ceiling 67 against stamp 67 and prints both numbers and the source', async () => {
    const c = capture();
    expect(await run(['--function', 'gtho-onboarding'], baseDeps({ out: c.out, err: c.err }))).toBe(0);
    const text = c.lines.out.join('\n');
    expect(text).toMatch(/Build ceiling .*: 67, held \[\]/);
    expect(text).toMatch(/Prod stamp .*read from prod operations \(3 farms\)\): 67/);
    expect(text).toMatch(/PASS: ceiling 67 is at least the stamp 67\. Safe to deploy gtho-onboarding/);
    expect(c.lines.err).toEqual([]);
  });

  it('G3 gates the connector build too, and checks the same ceiling file', async () => {
    const c = capture();
    expect(await run(['--function', 'gtho-mcp'], baseDeps({ ceiling: 66, out: c.out, err: c.err }))).toBe(1);
    expect(await run(['--function', 'gtho-mcp'], baseDeps({ ceiling: 67, out: c.out, err: c.err }))).toBe(0);
  });

  it('G4 fails closed when the stamp cannot be read: no key, a failed read, or a wrong folder, all exit 2', async () => {
    const c = capture();
    expect(await run(['--function', 'gtho-onboarding'], baseDeps({ readStamp: async () => null, out: c.out, err: c.err }))).toBe(2);
    expect(c.lines.err.join('\n')).toMatch(/select max\(schema_version\) from public\.operations/);
    const c2 = capture();
    expect(await run(['--function', 'gtho-onboarding'], baseDeps({ readStamp: async () => { throw new Error('reading the stamp failed (HTTP 503)'); }, out: c2.out, err: c2.err }))).toBe(2);
    expect(c2.lines.err.join('\n')).toMatch(/HTTP 503.*Not deploying/);
    const c3 = capture();
    expect(await run(['--function', 'gtho-onboarding'], baseDeps({ cwd: resolve(ROOT, 'src'), out: c3.out, err: c3.err }))).toBe(2);
    expect(c3.lines.err.join('\n')).toMatch(/repo root of the checkout you deploy from/);
    expect(c3.lines.out.join('\n')).not.toMatch(/PASS/);
  });

  it('G5 --stamp is the read-only SQL path: it skips the prod read and is still compared', async () => {
    let reads = 0;
    const readStamp = async () => { reads += 1; return { stamp: 1, farms: 1 }; };
    const c = capture();
    expect(await run(['--function', 'gtho-onboarding', '--stamp', '68'], baseDeps({ readStamp, out: c.out, err: c.err }))).toBe(1);
    expect(reads).toBe(0);
    expect(c.lines.out.join('\n')).toMatch(/given with --stamp\): 68/);
    expect(await run(['--function', 'gtho-onboarding', '--stamp', '67'], baseDeps({ readStamp, out: c.out, err: c.err }))).toBe(0);
  });

  it('G6 an unknown function folder is a usage error; a function with no compiled ceiling has nothing to check', async () => {
    const c = capture();
    expect(await run(['--function', 'gtho-nope'], baseDeps({ out: c.out, err: c.err }))).toBe(2);
    const c2 = capture();
    expect(await run(['--function', 'gtho-assistant'], baseDeps({ ceiling: 1, out: c2.out, err: c2.err }))).toBe(0);
    expect(c2.lines.out.join('\n')).toMatch(/does not compile in the schema ceiling/);
  });

  it('warns, but still decides, when src/ or supabase/ has uncommitted changes (the deploy bundles them)', async () => {
    const c = capture();
    expect(await run(['--function', 'gtho-onboarding'], baseDeps({ treeDirty: true, out: c.out, err: c.err }))).toBe(0);
    expect(c.lines.out.join('\n')).toMatch(/abc1234 \(uncommitted changes under src\/ or supabase\//);
  });
});

describe('the prod read (R1 to R5)', () => {
  const ok = (rows, headers) => fakeFetch(() => ({ status: 200, body: rows, headers }));

  it('R1 reads the highest stamp as the service role from the prod project and counts the farms', async () => {
    const f = ok([{ schema_version: 67 }], { 'content-range': '0-0/3' });
    expect(await readProdStamp({ fetch: f, supabaseUrl: PROD_URL + '/', serviceKey: KEY })).toEqual({ stamp: 67, farms: 3 });
    expect(f.calls).toHaveLength(1);
    const { url, init } = f.calls[0];
    expect(url).toBe(PROD_URL + '/rest/v1/operations?select=schema_version&schema_version=not.is.null&order=schema_version.desc&limit=1');
    expect(init.headers).toMatchObject({ apikey: KEY, Authorization: 'Bearer ' + KEY, Prefer: 'count=exact' });
    expect(init.method ?? 'GET').toBe('GET');
    expect(init.body).toBeUndefined();
  });

  it('R2 refuses a URL that is not the prod project, without calling it', async () => {
    const f = ok([{ schema_version: 67 }]);
    await expect(readProdStamp({ fetch: f, supabaseUrl: 'https://other.supabase.co', serviceKey: KEY })).rejects.toThrow(/not the prod project/);
    await expect(readProdStamp({ fetch: f, supabaseUrl: 'not a url', serviceKey: KEY })).rejects.toThrow(/not a URL/);
    expect(f.calls).toHaveLength(0);
  });

  it('R3 errors carry the status only, never a body or the key', async () => {
    const f = fakeFetch(() => ({ status: 401, body: { message: 'bad key ' + KEY } }));
    const err = await readProdStamp({ fetch: f, supabaseUrl: PROD_URL, serviceKey: KEY }).catch((e) => e);
    expect(err.message).toBe('reading the stamp failed (HTTP 401)');
    expect(err.message).not.toContain(KEY);
  });

  it('R4 an empty or malformed answer is an error, never a pass', async () => {
    for (const body of [[], [{ schema_version: null }], [{ schema_version: 'x' }], {}, null]) {
      await expect(readProdStamp({ fetch: ok(body), supabaseUrl: PROD_URL, serviceKey: KEY })).rejects.toThrow(/no usable schema_version/);
    }
  });

  it('R5 the key never reaches the printed output, even when a read fails', async () => {
    const f = fakeFetch(() => ({ status: 500, body: {} }));
    const c = capture();
    const code = await run(['--function', 'gtho-onboarding'], baseDeps({ readStamp: () => readProdStamp({ fetch: f, supabaseUrl: PROD_URL, serviceKey: KEY }), out: c.out, err: c.err }));
    expect(code).toBe(2);
    expect(c.text()).not.toContain(KEY);
  });
});

describe('which functions are gated (the real tree)', () => {
  it('T1 gtho-onboarding and gtho-mcp both compile in the ceiling file, so the gate cannot silently skip them', () => {
    const bound = ceilingBoundFunctions(ROOT);
    expect(bound).toContain('gtho-onboarding');
    expect(bound).toContain('gtho-mcp');
    expect(reachableFiles(resolve(ROOT, 'supabase/functions/gtho-onboarding/index.js'), ROOT)).toContain(CEILING_FILE);
  });

  it('T2 the crawl follows static, re-export and dynamic relative imports and ignores npm: and Deno specifiers', () => {
    // schema-release.js has no imports, so it reaches only itself.
    expect(reachableFiles(resolve(ROOT, CEILING_FILE), ROOT)).toEqual([CEILING_FILE]);
    expect(reachableFiles(resolve(ROOT, 'supabase/functions/_shared/live.js'), ROOT).length).toBeGreaterThan(1);
  });

  it('T3 the ceiling this checkout compiles in is the number the gate reads', async () => {
    const c = capture();
    const code = await run(['--function', 'gtho-onboarding', '--stamp', String(RELEASED_SCHEMA_VERSION)], { out: c.out, err: c.err, cwd: ROOT, root: ROOT });
    expect(code).toBe(0);
    expect(c.lines.out.join('\n')).toContain('RELEASED_SCHEMA_VERSION in src/data/schema-release.js): ' + RELEASED_SCHEMA_VERSION);
    const c2 = capture();
    expect(await run(['--function', 'gtho-onboarding', '--stamp', String(RELEASED_SCHEMA_VERSION + 1)], { out: c2.out, err: c2.err, cwd: ROOT, root: ROOT })).toBe(1);
  });

  it('T4 the command line exits 0 to deploy and 1 to refuse (so && stops the deploy)', () => {
    const go = (stamp) => spawnSync(process.execPath, ['scripts/check-release-ceiling.mjs', '--function', 'gtho-mcp', '--stamp', String(stamp)], { cwd: ROOT, encoding: 'utf8' });
    expect(go(RELEASED_SCHEMA_VERSION).status).toBe(0);
    const refused = go(RELEASED_SCHEMA_VERSION + 1);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/REFUSED/);
  });
});

describe('the runbooks name the gate as the step before the deploy (R6)', () => {
  const DEPLOY = (fn) => 'npx -y supabase@2.122.1 functions deploy ' + fn + ' --project-ref ' + PROD_PROJECT_REF;
  for (const fn of ['gtho-onboarding', 'gtho-mcp']) {
    it('R6 ' + fn + '/RUNBOOK.md runs the check, chained with && before the pinned deploy command', () => {
      const text = readFileSync(resolve(ROOT, 'supabase/functions', fn, 'RUNBOOK.md'), 'utf8');
      const line = 'node scripts/check-release-ceiling.mjs --function ' + fn + ' && ' + DEPLOY(fn);
      expect(text).toContain(line);
      expect(text).toMatch(/OI-0324/);
      expect(text).toMatch(/release PR/);
      // The deploy command never appears without the check in front of it.
      const deploys = text.split('\n').filter((l) => l.includes('functions deploy'));
      expect(deploys.length).toBeGreaterThan(0);
      for (const l of deploys) expect(l).toContain('check-release-ceiling.mjs');
    });
  }
});
