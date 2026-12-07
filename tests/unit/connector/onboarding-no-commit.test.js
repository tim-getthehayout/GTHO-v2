/**
 * @file #437 PR D §14 ruling 5 (Design FAIL B1 on #671): the onboarding model can preview but can
 * never save. Contract: no model-facing tool list has `commit`; the only save is the farmer's
 * Approve (gtho-onboarding's owner-only approve action → runOnboardingApprove).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as tools from '../../../src/features/connector/server/tools.js';
import { createBotDb } from '../../../src/features/connector/server/rest.js';
import { createFakeSupabase, writeBegin, botJwt, SUPABASE_URL, ANON, GATE } from './fake-supabase.js';

const ROOT = join(import.meta.dirname, '../../..');
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
});
const SRC = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'supabase/functions'))];
const rel = (p) => p.slice(ROOT.length + 1);

describe('no model-facing onboarding tool list has commit', () => {
  it('ONBOARDING_TOOL_NAMES and ONBOARDING_TOOL_DEFS have no commit', () => {
    expect(tools.ONBOARDING_TOOL_NAMES).not.toContain('commit');
    expect(tools.ONBOARDING_TOOL_DEFS.map((d) => d.name)).not.toContain('commit');
    expect(tools.ONBOARDING_ONLY_TOOL_NAMES).not.toContain('commit');
    expect('ONBOARDING_COMMIT_TOOL_DEF' in tools).toBe(false);
  });

  it('every exported onboarding list is commit-free, and no onboarding description tells the model to commit', () => {
    for (const [name, value] of Object.entries(tools)) {
      if (!/ONBOARDING/.test(name) || !Array.isArray(value)) continue;
      const names = value.map((v) => (typeof v === 'string' ? v : v?.name));
      expect(names, name).not.toContain('commit');
    }
    for (const def of tools.ONBOARDING_TOOL_DEFS) {
      expect(def.description, def.name).not.toMatch(/call commit|returned token|commit with/i);
    }
    expect(tools.ONBOARDING_TOOL_DEFS.find((d) => d.name === 'bulk_insert').description).toMatch(/approves it in the app/);
  });

  it('runToolCall refuses commit on the onboarding surface and on any unknown surface', async () => {
    const fake = createFakeSupabase({ begin: () => writeBegin() });
    const db = createBotDb({ fetch: fake.fetch, supabaseUrl: SUPABASE_URL, anonKey: ANON, gateKey: GATE, token: botJwt() });
    const args = { intent: 'save it', preview_id: 'gtp_preview-0001-AbCdEf', idempotency_key: 'idem-0001' };
    for (const surface of ['onboarding', 'onboarding_approve', 'approve', 'toString', '__proto__']) {
      await expect(tools.runToolCall({ name: 'commit', args, db, surface })).rejects.toBeInstanceOf(tools.UnknownToolError);
    }
    expect(fake.requests).toHaveLength(0);
  });

  it('only gtho-onboarding (handler.js) calls runOnboardingApprove; no other module names it', () => {
    const users = SRC.filter((p) => readFileSync(p, 'utf8').includes('runOnboardingApprove')).map(rel).sort();
    expect(users).toEqual(['src/features/connector/server/tools.js', 'src/features/onboarding/server/handler.js']);
    const handler = readFileSync(join(ROOT, 'src/features/onboarding/server/handler.js'), 'utf8');
    expect(handler).not.toMatch(/name:\s*'commit'/);
  });

  it('no source file builds an onboarding tool list that adds commit back', () => {
    for (const p of SRC) {
      const text = readFileSync(p, 'utf8');
      for (const m of text.matchAll(/ONBOARDING_[A-Z_]*(?:NAMES|DEFS)[^\n]*/g)) expect(m[0], rel(p)).not.toMatch(/(?<!!== )'commit'|COMMIT_TOOL_DEF/);
    }
  });
});
