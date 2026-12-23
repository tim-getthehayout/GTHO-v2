/**
 * @file #437 PR D D1b-2 — the guided setup is unreachable against schema 64 (Design rule 4), and
 * any failure shows the four-step wizard (brief §3.1, T2, T33). Schema 65 is released (verified
 * apply 2026-12-07 10:24:10 AM ET, ledger 20261207152410), so the compiled client offers it.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS } from '../../../src/data/schema-release.js';
import { chooseSetupScreen, isGuidedSetupReleased, GUIDED_SETUP_SCHEMA_VERSION } from '../../../src/features/onboarding/guided-gate.js';
import { createOnboardingApi } from '../../../src/features/onboarding/client/api.js';

const api = (reply) => ({ eligibility: vi.fn(async () => (reply instanceof Error ? Promise.reject(reply) : reply)) });

describe('guided setup gate', () => {
  it('the client ceiling is 73 and 65 is not held, so the guided path is on', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(73);
    expect(HELD_SCHEMA_VERSIONS).not.toContain(65);
    expect(GUIDED_SETUP_SCHEMA_VERSION).toBe(65);
    expect(isGuidedSetupReleased()).toBe(true);
    expect(isGuidedSetupReleased(64)).toBe(false);
    expect(isGuidedSetupReleased(65)).toBe(true);
  });

  it('at schema 64 the wizard shows and no eligibility request is made, even if the server would say guided', async () => {
    const yes = api({ guided: true });
    expect(await chooseSetupScreen({ api: yes, timeoutMs: 1000, released: 64 })).toBe('wizard');
    expect(yes.eligibility).not.toHaveBeenCalled();
  });

  it('at the compiled ceiling (65) guided:true opens the bootstrap', async () => {
    const yes = api({ guided: true });
    expect(await chooseSetupScreen({ api: yes, timeoutMs: 1000 })).toBe('guided');
    expect(yes.eligibility).toHaveBeenCalledTimes(1);
  });

  it('once 65 is released, only guided:true opens the bootstrap', async () => {
    expect(await chooseSetupScreen({ api: api({ guided: true }), timeoutMs: 1000, released: 65 })).toBe('guided');
    for (const reply of [{ guided: false }, { guided: 'true' }, {}, null, new Error('503')]) {
      expect(await chooseSetupScreen({ api: api(reply), timeoutMs: 1000, released: 65 })).toBe('wizard');
    }
  });

  it('offline, no api, no timeout or a slow answer shows the wizard (a sign-up never dead-ends)', async () => {
    const yes = api({ guided: true });
    expect(await chooseSetupScreen({ api: yes, online: false, timeoutMs: 1000, released: 65 })).toBe('wizard');
    expect(await chooseSetupScreen({ api: null, timeoutMs: 1000, released: 65 })).toBe('wizard');
    expect(await chooseSetupScreen({ api: yes, timeoutMs: undefined, released: 65 })).toBe('wizard');
    expect(yes.eligibility).not.toHaveBeenCalled();
    let aborted = false;
    const slow = { eligibility: ({ signal }) => new Promise((resolve) => { signal.addEventListener('abort', () => { aborted = true; }); setTimeout(() => resolve({ guided: true }), 200); }) };
    expect(await chooseSetupScreen({ api: slow, timeoutMs: 20, released: 65 })).toBe('wizard');
    expect(aborted).toBe(true);
  });

  it('main.js asks for eligibility only behind isGuidedSetupReleased()', () => {
    const main = readFileSync(join(process.cwd(), 'src/main.js'), 'utf8');
    expect(main).toMatch(/api: isGuidedSetupReleased\(\) \? await getOnboardingApi\(\)/);
    expect(main).toMatch(/if \(screen === 'guided'\) renderGuidedBootstrap/);
    expect(main).toMatch(/else renderOnboarding\(onboardingContainer, finish\)/);
  });
});

describe('onboarding client api', () => {
  it("posts eligibility with the caller's own JWT and maps errors to a code only", async () => {
    const calls = [];
    const fetch = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ guided: false }), { status: 200 }); };
    const client = createOnboardingApi({ supabaseUrl: 'https://x.test/', anonKey: 'anon', getAccessToken: async () => 'user-jwt', fetch });
    expect(await client.eligibility()).toEqual({ guided: false });
    expect(calls[0].url).toBe('https://x.test/functions/v1/gtho-onboarding');
    expect(JSON.parse(calls[0].init.body)).toEqual({ action: 'eligibility' });
    expect(calls[0].init.headers.authorization).toBe('Bearer user-jwt');
    const failing = createOnboardingApi({ supabaseUrl: 'https://x.test', anonKey: 'anon', getAccessToken: async () => 'user-jwt', fetch: async () => new Response(JSON.stringify({ error: 'onboarding-paused' }), { status: 503 }) });
    await expect(failing.eligibility()).rejects.toMatchObject({ status: 503, code: 'onboarding-paused' });
    const signedOut = createOnboardingApi({ supabaseUrl: 'https://x.test', anonKey: 'anon', getAccessToken: async () => null, fetch });
    await expect(signedOut.eligibility()).rejects.toMatchObject({ status: 401 });
  });
});
