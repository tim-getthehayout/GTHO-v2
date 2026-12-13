/**
 * #437 guided setup PR C — the run-time driver loader and its manifest checks (runtime driver brief
 * session_briefs/GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md §8, R1 to R11). Injected fetch and clock.
 */
import { describe, it, expect } from 'vitest';
import { createDriverLoader, parseRuntimePin, DRIVER_CACHE_MS, DRIVER_BUCKET } from '../../../src/features/onboarding/server/driver-loader.js';
import { sha256Hex, verifyDriverText, unregisteredTokens, namedTools } from '../../../src/features/onboarding/server/driver-manifest.js';

const URL0 = 'https://sb.test';
const KEY = 'service-key-secret-value';
const BUNDLED = Object.freeze({ version: '0.3.1', instructions: 'Bundled instructions. Use `context`.' });

async function driverOf(version, instructions = `Driver ${version}. ` + 'Use `context` and `bulk_insert` for `animal_classes`.', over = {}) {
  return { schema: 1, version, instructions, sha256: await sha256Hex(instructions), tools: ['context', 'bulk_insert'], terms: ['animal_classes'], source_commit: 'abc', published_at: 't', card: 't1s1', ...over };
}
const pointerOf = (d, over = {}) => ({ schema: 1, version: d.version, sha256: d.sha256, previous: null, blocked: [], activated_at: 't', card: 't1s1', ...over });

/** A fake Storage: objects by path; a fetch that records calls and can be told to fail. */
function storage() {
  const objects = new Map();
  const calls = [];
  const s = { objects, calls, mode: 'ok' };
  s.fetch = async (url, init) => {
    calls.push({ url, init });
    if (s.mode === 'throw') throw new Error('network down');
    if (s.mode === 'hang') return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    if (s.mode === '500') return new Response('{}', { status: 500 });
    const prefix = `${URL0}/storage/v1/object/${DRIVER_BUCKET}/`;
    const path = url.startsWith(prefix) ? url.slice(prefix.length) : null;
    if (path === null || !objects.has(path)) return new Response(JSON.stringify({ statusCode: '404', error: 'not_found' }), { status: 400 });
    return new Response(objects.get(path), { status: 200 });
  };
  s.set = (path, value) => objects.set(path, typeof value === 'string' ? value : JSON.stringify(value));
  s.publish = async (d, activate = true, pointerOver = {}) => {
    s.set(`versions/${d.version}/driver.json`, d);
    if (activate) s.set('active.json', pointerOf(d, pointerOver));
  };
  return s;
}

function loaderOn(s, extra = {}) {
  const clock = { t: 1_000_000 };
  const logs = [];
  const loader = createDriverLoader({ fetch: s.fetch, supabaseUrl: URL0, serviceKey: KEY, bundled: BUNDLED, now: () => clock.t, log: (e) => logs.push(e), ...extra });
  return { loader, clock, logs };
}

describe('runtime driver loader (R1 to R11)', () => {
  it('R1 a valid active version is used as the instructions and is the session pin; the key goes in headers only', async () => {
    const s = storage();
    const d = await driverOf('0.4.0');
    await s.publish(d);
    const { loader, logs } = loaderOn(s);
    const got = await loader.resolve(null);
    expect(got).toMatchObject({ version: '0.4.0', instructions: d.instructions, source: 'storage', runtimePin: 'gtho-onboarding@0.4.0' });
    expect(logs).toEqual([]);
    expect(s.calls.map((c) => c.url.slice(URL0.length))).toEqual(['/storage/v1/object/gtho-onboarding-driver/active.json', '/storage/v1/object/gtho-onboarding-driver/versions/0.4.0/driver.json']);
    expect(s.calls[0].init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(s.calls.every((c) => !c.url.includes(KEY) && !c.url.includes('token'))).toBe(true);
  });

  it('R2 one fetch pair inside 5 minutes; active.json re-read after; a new version fetched once and cached', async () => {
    const s = storage();
    await s.publish(await driverOf('0.4.0'));
    const { loader, clock } = loaderOn(s);
    await loader.resolve(null);
    clock.t += DRIVER_CACHE_MS - 1;
    await loader.resolve(null);
    expect(s.calls).toHaveLength(2);
    clock.t += 2;
    await loader.resolve(null);
    expect(s.calls).toHaveLength(3); // active.json only; the version object is cached
    await s.publish(await driverOf('0.5.0'));
    clock.t += DRIVER_CACHE_MS;
    expect((await loader.resolve(null)).version).toBe('0.5.0');
    expect(s.calls).toHaveLength(5);
    await loader.resolve(null);
    expect(s.calls).toHaveLength(5);
  });

  it('R3 a hash mismatch against driver.json or active.json falls back to the bundled copy with one log line', async () => {
    for (const bad of ['object', 'pointer']) {
      const s = storage();
      const d = await driverOf('0.4.0');
      if (bad === 'object') await s.publish({ ...d, instructions: `${d.instructions} tampered` });
      else await s.publish(d, true, { sha256: 'a'.repeat(64) });
      const { loader, logs } = loaderOn(s);
      const got = await loader.resolve(null);
      expect(got).toMatchObject({ source: 'bundled', instructions: BUNDLED.instructions, runtimePin: 'gtho-onboarding@0.3.1+bundled' });
      await loader.resolve(null);
      expect(logs).toEqual([{ type: 'driver-fallback', reason: 'hash', version: '0.4.0' }]);
    }
  });

  it('R4 a tool not on the onboarding surface, commit, or a named tool missing from tools is rejected', async () => {
    const cases = [
      await driverOf('0.4.0', 'Use `context`.', { tools: ['context', 'calc_catalog'], terms: [] }),
      await driverOf('0.4.0', 'Use `context`.', { tools: ['context', 'commit'], terms: [] }),
      await driverOf('0.4.0', 'Use `context` then `commit`.', { tools: ['context'], terms: [] }),
      await driverOf('0.4.0', 'Use `context` and `bulk_insert`.', { tools: ['context'], terms: [] }),
    ];
    for (const d of cases) expect(await verifyDriverText(JSON.stringify(d))).toEqual({ ok: false, reason: 'tools' });
    const s = storage();
    await s.publish(cases[0]);
    const { loader, logs } = loaderOn(s);
    expect((await loader.resolve(null)).source).toBe('bundled');
    expect(logs[0]).toMatchObject({ reason: 'tools' });
  });

  it('R5 an undeclared backticked snake_case name is rejected; the same name in terms is accepted', async () => {
    const text = 'Use `context` and `make_paddock`.';
    expect(unregisteredTokens(text)).toEqual(['make_paddock']);
    expect(namedTools(text)).toEqual(['context']);
    expect(await verifyDriverText(JSON.stringify(await driverOf('0.4.0', text, { tools: ['context'], terms: [] })))).toEqual({ ok: false, reason: 'terms' });
    expect((await verifyDriverText(JSON.stringify(await driverOf('0.4.0', text, { tools: ['context'], terms: ['make_paddock'] })))).ok).toBe(true);
  });

  it('R6 oversize, bad JSON, wrong schema, wrong semver and a pointer/object version mismatch each fall back', async () => {
    const d = await driverOf('0.4.0');
    const big = 'x'.repeat(120_001);
    const variants = [
      ['oversize', JSON.stringify(await driverOf('0.4.0', big, { tools: [], terms: [] }))],
      ['oversize', JSON.stringify({ ...d, pad: 'y'.repeat(300 * 1024) })],
      ['bad-json', '{not json'],
      ['schema', JSON.stringify({ ...d, schema: 2 })],
      ['version', JSON.stringify({ ...d, version: '0.4' })],
      ['version', JSON.stringify({ ...d, version: '0.4.1' })],
    ];
    for (const [reason, raw] of variants) {
      const s = storage();
      s.set('versions/0.4.0/driver.json', raw);
      s.set('active.json', pointerOf(d));
      const { loader, logs } = loaderOn(s);
      expect((await loader.resolve(null)).source).toBe('bundled');
      expect(logs).toEqual([{ type: 'driver-fallback', reason, version: '0.4.0' }]);
    }
  });

  it('R7 a Storage error, a 404 and a timeout over 2 s fall back: last good copy first, then bundled; never throws', async () => {
    const s = storage();
    const { loader, clock, logs } = loaderOn(s);
    expect((await loader.resolve(null)).source).toBe('bundled');
    expect(logs).toEqual([{ type: 'driver-fallback', reason: 'not-published', version: null }]);
    await s.publish(await driverOf('0.4.0'));
    clock.t += DRIVER_CACHE_MS;
    expect((await loader.resolve(null)).version).toBe('0.4.0');
    for (const mode of ['500', 'throw']) {
      s.mode = mode;
      clock.t += DRIVER_CACHE_MS;
      expect((await loader.resolve(null)).version).toBe('0.4.0'); // last good copy of the same version
    }
    // One line per reason per cache window (each failure here is in a new window).
    expect(logs.map((l) => l.reason)).toEqual(['not-published', 'storage-error', 'storage-error']);
    const fresh = storage();
    fresh.mode = 'hang';
    const timers = [];
    const quick = loaderOn(fresh, { setTimer: (fn, ms) => { timers.push(ms); return setTimeout(fn, 5); } });
    expect((await quick.loader.resolve(null)).source).toBe('bundled');
    expect(timers).toEqual([2000]);
    expect(quick.logs).toEqual([{ type: 'driver-fallback', reason: 'timeout', version: null }]);
  });

  it('R8 a pin keeps its version after active moves; a blocked or missing pin uses the active version and logs it', async () => {
    const s = storage();
    const v2 = await driverOf('0.2.0');
    const v3 = await driverOf('0.3.0');
    await s.publish(v2);
    const { loader, clock, logs } = loaderOn(s);
    const first = await loader.resolve(null);
    expect(first.runtimePin).toBe('gtho-onboarding@0.2.0');
    await s.publish(v3);
    clock.t += DRIVER_CACHE_MS;
    expect((await loader.resolve(first.runtimePin)).version).toBe('0.2.0');
    expect((await loader.resolve(null)).version).toBe('0.3.0');
    s.set('active.json', pointerOf(v3, { blocked: ['0.2.0'] }));
    clock.t += DRIVER_CACHE_MS;
    expect((await loader.resolve('gtho-onboarding@0.2.0')).version).toBe('0.3.0');
    expect((await loader.resolve('gtho-onboarding@0.9.9')).version).toBe('0.3.0');
    expect(logs).toEqual([
      { type: 'driver-fallback', reason: 'pin-blocked', version: '0.2.0' },
      { type: 'driver-fallback', reason: 'pin-unavailable', version: '0.9.9' },
    ]);
  });

  it('R9 the bundled fallback pin carries +bundled, and a bundled-pinned session keeps the bundled copy', async () => {
    const s = storage();
    const { loader } = loaderOn(s);
    const got = await loader.resolve(null);
    expect(got.runtimePin).toBe('gtho-onboarding@0.3.1+bundled');
    await s.publish(await driverOf('0.4.0'));
    expect((await loader.resolve(got.runtimePin)).source).toBe('bundled');
  });

  it('R8/R9 (review fix, Design comment 4410) a +bundled pin whose version is blocked moves to the active version and logs pin-blocked', async () => {
    const s = storage();
    const { loader, clock, logs } = loaderOn(s);
    const got = await loader.resolve(null);
    expect(got.runtimePin).toBe('gtho-onboarding@0.3.1+bundled');
    const v4 = await driverOf('0.4.0');
    await s.publish(v4);
    clock.t += DRIVER_CACHE_MS;
    expect((await loader.resolve(got.runtimePin)).source).toBe('bundled'); // not blocked: keeps the bundled copy
    s.set('active.json', pointerOf(v4, { blocked: ['0.3.1'] }));
    clock.t += DRIVER_CACHE_MS;
    const moved = await loader.resolve(got.runtimePin);
    expect(moved).toMatchObject({ version: '0.4.0', source: 'storage' });
    // The first resolve (no bucket yet) logged not-published.
    expect(logs.filter((l) => l.reason === 'pin-blocked')).toEqual([{ type: 'driver-fallback', reason: 'pin-blocked', version: '0.3.1' }]);
    expect(got.runtimePin).toBe('gtho-onboarding@0.3.1+bundled');
  });

  it('R9 the pin format parses with and without +bundled', () => {
    expect(parseRuntimePin('gtho-onboarding@0.3.1+bundled')).toEqual({ version: '0.3.1', bundled: true });
    expect(parseRuntimePin('gtho-onboarding@0.3.1')).toEqual({ version: '0.3.1', bundled: false });
    expect(parseRuntimePin('other@0.3.1')).toBeNull();
  });

  it('R7 (review fix, Design comment 4410) a 400 whose body is not statusCode 404 is a storage-error, not not-published', async () => {
    const s = storage();
    const inner = s.fetch;
    s.fetch = async (url, init) => {
      const res = await inner(url, init);
      return res.status === 400 ? new Response(JSON.stringify({ statusCode: '400', error: 'InvalidRequest' }), { status: 400 }) : res;
    };
    const { loader, logs } = loaderOn(s);
    expect((await loader.resolve(null)).source).toBe('bundled');
    expect(logs).toEqual([{ type: 'driver-fallback', reason: 'storage-error', version: null }]);
  });

  it('R10 no log line carries the driver text, the key or an object URL', async () => {
    const s = storage();
    const d = await driverOf('0.4.0');
    await s.publish({ ...d, instructions: 'SECRET DRIVER TEXT' });
    const { loader, logs } = loaderOn(s);
    await loader.resolve(null);
    s.mode = 'throw';
    await loader.resolve('gtho-onboarding@0.7.0');
    const text = JSON.stringify(logs);
    expect(logs.length).toBeGreaterThan(0);
    for (const bad of ['SECRET DRIVER TEXT', KEY, 'storage/v1', 'http']) expect(text).not.toContain(bad);
  });
});
