// @vitest-environment node
/**
 * gtho-mcp boot gate. Loads the real Edge Function entry with Node's native ESM loader in a child
 * process, so every local module in its import graph is linked exactly as Deno links it at deploy.
 * (Vitest's own module runner does not enforce named exports, so a plain import() here would pass
 * even when the deployed function fails to boot.) Only the Deno global is stubbed in the child.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const entryUrl = new URL('../../../supabase/functions/gtho-mcp/index.js', import.meta.url).href;

const childScript = `
const served = [];
globalThis.Deno = {
  env: { toObject: () => ({}), get: () => undefined },
  serve: (...args) => { served.push(args); return { finished: Promise.resolve(), shutdown: async () => {} }; },
};
try {
  const mod = await import(${JSON.stringify(entryUrl)});
  console.log(JSON.stringify({ ok: true, exports: Object.keys(mod), served: served.length }));
} catch (err) {
  console.log(JSON.stringify({ ok: false, name: err?.name, message: String(err?.message ?? err) }));
  process.exitCode = 1;
}
`;

describe('gtho-mcp Edge Function entry', () => {
  it('links supabase/functions/gtho-mcp/index.js and every local module in its graph under native ESM', () => {
    expect(entryUrl.startsWith('file:')).toBe(true);
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      encoding: 'utf8',
      timeout: 60000,
    });
    const line = res.stdout.trim().split('\n').filter(Boolean).pop() || '{}';
    const out = JSON.parse(line);
    expect(out.ok, `gtho-mcp/index.js failed to load: ${out.name}: ${out.message}\n${res.stderr}`).toBe(true);
    expect(res.status).toBe(0);
    expect(out.exports).toContain('createMcpHandler');
    expect(out.served).toBe(0);
  });
});
