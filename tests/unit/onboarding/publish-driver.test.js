/**
 * #437 guided setup PR C — the driver publish script (runtime driver brief §3.4, §3.6 and §8,
 * P1 to P7). A fake Storage; nothing touches the network.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { run, parseArgs, buildDriver, createStorage } from '../../../scripts/publish-onboarding-driver.mjs';
import { readTemplate, TEMPLATE_DIR } from '../../../scripts/bundle-onboarding-prompt.mjs';
import { verifyDriverText } from '../../../src/features/onboarding/server/driver-manifest.js';

// Each run is one second after the last, so history keys (timestamp and version) never collide.
let tick = 0;
const NOW = () => new Date(Date.parse('2026-12-12T22:00:00.000Z') + 1000 * (tick++));

function fakeStorage() {
  const objects = new Map();
  const writes = [];
  return {
    objects, writes,
    async get(path) { return objects.has(path) ? { status: 200, text: objects.get(path) } : { status: 400, text: null }; },
    async put(path, text, { upsert = false } = {}) {
      if (objects.has(path) && !upsert) return { status: 409 };
      objects.set(path, text);
      writes.push({ path, upsert });
      return { status: 200 };
    },
    async list(prefix) { return { status: 200, names: [...objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)) }; },
    async getBucket() { return objects.has('__bucket') ? { status: 200, bucket: JSON.parse(objects.get('__bucket')) } : { status: 404, bucket: null }; },
    async createBucket() { objects.set('__bucket', JSON.stringify({ public: false })); writes.push({ path: '__bucket' }); return { status: 200 }; },
  };
}
const tpl = (version, extra = '') => ({ version, instructions: `Setup v${version}. ` + 'Use `context` and `bulk_insert` for `animal_classes`.' + extra + '\n' });

async function cli(argv, deps = {}) {
  const out = [];
  const err = [];
  const code = await run(argv, { now: NOW, sourceCommit: 'abc123', templateClean: true, reviewedTerms: ['animal_classes'], out: (l) => out.push(l), err: (l) => err.push(l), ...deps });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
/** Publish and activate a version as Tim's card would. */
async function live(storage, version, card = 't1s1') {
  expect((await cli(['--publish', version, '--card', card], { storage, template: tpl(version) })).code).toBe(0);
  expect((await cli(['--activate', version, '--card', card], { storage, template: tpl(version) })).code).toBe(0);
}
const active = (s) => JSON.parse(s.objects.get('active.json'));
const history = (s) => [...s.objects.keys()].filter((k) => k.startsWith('history/')).map((k) => JSON.parse(s.objects.get(k)));

describe('publish-onboarding-driver (P1 to P7)', () => {
  it('P1 the default is a dry run that writes nothing and prints the card summary', async () => {
    const storage = fakeStorage();
    const r = await cli([], { storage, template: tpl('0.4.0') });
    expect(r.code).toBe(0);
    expect(storage.writes).toEqual([]);
    expect(r.out).toContain('DRY RUN: nothing written.');
    expect(r.out).toContain('Setup instructions (none active) -> 0.4.0');
    expect(r.out).toContain('the walls, tools, limits and model are unchanged');
    expect((await cli(['--dry-run'], { storage: null, template: tpl('0.4.0') })).code).toBe(0);
  });

  it('P2 every write without --card exits non-zero; --rollback takes no card', async () => {
    const storage = fakeStorage();
    for (const argv of [['--init'], ['--publish', '0.4.0'], ['--activate', '0.4.0'], ['--block', '0.4.0']]) {
      const r = await cli(argv, { storage, template: tpl('0.4.0') });
      expect(r.code).not.toBe(0);
      expect(r.err).toContain('needs --card');
    }
    expect((await cli(['--publish', '0.4.0', '--card', 'yes'], { storage, template: tpl('0.4.0') })).code).toBe(2);
    expect((await cli(['--rollback', '--by', 'Build', '--reason', 'bad', '--card', 't1s1'], { storage })).code).toBe(2);
    expect(storage.writes).toEqual([]);
  });

  it('P2a --rollback refuses with no previous, a blocked previous, a never-active previous, or no --by / --reason', async () => {
    expect(() => parseArgs(['--rollback', '--reason', 'x'])).toThrow(/--by/);
    expect(() => parseArgs(['--rollback', '--by', 'Tim', '--reason', 'x'])).toThrow(/--by/);
    expect(() => parseArgs(['--rollback', '--by', 'Build'])).toThrow(/--reason/);
    const rb = ['--rollback', '--by', 'Build', '--reason', 'new wording confuses farmers'];

    const none = fakeStorage();
    await live(none, '0.4.0');
    let before = none.writes.length;
    expect((await cli(rb, { storage: none })).err).toContain('no previous version');
    expect(none.writes.length).toBe(before);

    const blocked = fakeStorage();
    await live(blocked, '0.4.0');
    await live(blocked, '0.5.0');
    await cli(['--block', '0.4.0', '--card', 't2s2'], { storage: blocked });
    before = blocked.writes.length;
    expect((await cli(rb, { storage: blocked })).err).toContain('is blocked');
    expect(blocked.writes.length).toBe(before);

    const never = fakeStorage();
    await live(never, '0.5.0');
    never.objects.set('active.json', JSON.stringify({ ...active(never), previous: '0.4.0' }));
    before = never.writes.length;
    expect((await cli(rb, { storage: never })).err).toContain('was never active');
    expect(never.writes.length).toBe(before);
  });

  it('P2a (review fix, Design comment 4410) rollback, then --block another version, then --rollback is refused and nothing is written', async () => {
    const s = fakeStorage();
    await live(s, '0.3.0');
    await live(s, '0.4.0');
    await live(s, '0.5.0');
    expect((await cli(['--rollback', '--by', 'Build', '--reason', 'bad 0.5.0'], { storage: s })).code).toBe(0);
    expect(active(s)).toMatchObject({ version: '0.4.0', previous: '0.5.0', kind: 'rollback' });
    expect((await cli(['--block', '0.3.0', '--card', 't4s4'], { storage: s })).code).toBe(0);
    expect(active(s)).toMatchObject({ version: '0.4.0', previous: '0.5.0', blocked: ['0.3.0'], kind: 'rollback' });
    const before = s.writes.length;
    const again = await cli(['--rollback', '--by', 'Build', '--reason', 'undo without a card'], { storage: s });
    expect(again.code).toBe(1);
    expect(again.err).toContain('card decision');
    expect(s.writes.length).toBe(before);
    expect(active(s)).toMatchObject({ version: '0.4.0', previous: '0.5.0' });
  });

  it('P2b a rollback repoints active.json, writes one rollback history object and prints the notice; --block-current blocks the version left', async () => {
    const s = fakeStorage();
    await live(s, '0.4.0');
    await live(s, '0.5.0');
    const historyBefore = history(s).length;
    const r = await cli(['--rollback', '--by', 'Orchestrator', '--reason', 'farmers stuck at step 2', '--block-current'], { storage: s });
    expect(r.code).toBe(0);
    expect(r.out).toBe('Rolled the setup instructions back from 0.5.0 to 0.4.0. Tell Tim right away (Q-R1 A).');
    expect(active(s)).toMatchObject({ version: '0.4.0', previous: '0.5.0', blocked: ['0.5.0'], card: null, kind: 'rollback' });
    const rows = history(s);
    expect(rows.length).toBe(historyBefore + 1);
    expect(rows.find((h) => h.kind === 'rollback')).toMatchObject({ from_version: '0.5.0', to_version: '0.4.0', by: 'Orchestrator', reason: 'farmers stuck at step 2', notified_orchestrator_at: expect.stringMatching(/^2026-12-12T22:\d\d:\d\d\.000Z$/) });
    // Undoing the rollback (back to the version just left) is a card decision.
    expect((await cli(['--rollback', '--by', 'Build', '--reason', 'undo'], { storage: s })).err).toContain('card decision');
  });

  it('P3 --publish never overwrites an existing version, and needs the template VERSION and a clean template', async () => {
    const s = fakeStorage();
    expect((await cli(['--publish', '0.4.0', '--card', 't1s1'], { storage: s, template: tpl('0.4.0') })).code).toBe(0);
    const r = await cli(['--publish', '0.4.0', '--card', 't1s1'], { storage: s, template: tpl('0.4.0', ' changed') });
    expect(r.code).toBe(1);
    expect(r.err).toContain('never overwritten');
    expect((await cli(['--publish', '0.4.1', '--card', 't1s1'], { storage: s, template: tpl('0.4.0') })).err).toContain('VERSION is 0.4.0');
    expect((await cli(['--publish', '0.4.1', '--card', 't1s1'], { storage: s, template: tpl('0.4.1'), templateClean: false })).err).toContain('uncommitted');
    expect(s.writes.map((w) => w.path)).toEqual(['versions/0.4.0/driver.json']);
    const stored = JSON.parse(s.objects.get('versions/0.4.0/driver.json'));
    expect(stored).toMatchObject({ schema: 1, version: '0.4.0', card: 't1s1', source_commit: 'abc123', published_at: expect.stringMatching(/^2026-12-12T22:/), tools: ['bulk_insert', 'context'], terms: ['animal_classes'] });
  });

  it('P4 the instructions are byte-identical to readTemplate and the sha256 matches an independent hash (the real template)', async () => {
    const template = readTemplate(TEMPLATE_DIR);
    const d = await buildDriver({ template, sourceCommit: 'abc' });
    expect(d.instructions).toBe(template.instructions);
    expect(d.sha256).toBe(createHash('sha256').update(Buffer.from(template.instructions, 'utf8')).digest('hex'));
    expect((await verifyDriverText(JSON.stringify(d), { version: template.version, sha256: d.sha256 })).ok).toBe(true);
    // A temp folder gives the same result as readTemplate on it.
    const dir = mkdtempSync(join(tmpdir(), 'drv-'));
    mkdirSync(join(dir, 'skills'));
    writeFileSync(join(dir, 'VERSION'), '1.2.3\n');
    writeFileSync(join(dir, 'INSTRUCTIONS.md'), 'Hello `context`.\n');
    writeFileSync(join(dir, 'skills', '01-a.md'), 'Skill a.\n');
    const t = readTemplate(dir);
    expect((await buildDriver({ template: t, reviewedTerms: [], sourceCommit: 'x' })).instructions).toBe(t.instructions);
  });

  it('P5 the tool and term checks run at publish, so a bad driver never reaches the bucket', async () => {
    const s = fakeStorage();
    const typo = await cli(['--publish', '0.4.0', '--card', 't1s1'], { storage: s, template: tpl('0.4.0', ' Then `make_paddock`.') });
    expect(typo.code).toBe(1);
    expect(typo.err).toContain('unexplained backticked names');
    expect(typo.err).toContain('make_paddock');
    const commit = await cli(['--publish', '0.4.0', '--card', 't1s1'], { storage: s, template: tpl('0.4.0', ' Then `commit`.') });
    expect(commit.err).toContain('tools check');
    const other = await cli(['--publish', '0.4.0', '--card', 't1s1'], { storage: s, template: tpl('0.4.0', ' Then `calc_catalog`.') });
    expect(other.err).toContain('tools check');
    expect(s.writes).toEqual([]);
  });

  it('P6 --activate writes active.json and one history object; --block adds to blocked; --init makes a private bucket once', async () => {
    const s = fakeStorage();
    expect((await cli(['--init', '--card', 't9s9'], { storage: s })).code).toBe(0);
    expect((await cli(['--init', '--card', 't9s9'], { storage: s })).out).toContain('already exists and is private');
    await cli(['--publish', '0.4.0', '--card', 't1s1'], { storage: s, template: tpl('0.4.0') });
    const before = s.writes.length;
    expect((await cli(['--activate', '0.4.0', '--card', 't1s1'], { storage: s })).code).toBe(0);
    const paths = s.writes.slice(before).map((w) => w.path);
    expect(paths).toHaveLength(2);
    // Review fix (Design comment 4410): the pointer is written first, then its history row.
    expect(paths[0]).toBe('active.json');
    expect(paths[1]).toMatch(/^history\/2026-12-12T22-\d\d-\d\d-000Z-0\.4\.0\.json$/);
    expect(active(s)).toMatchObject({ schema: 1, version: '0.4.0', previous: null, blocked: [], card: 't1s1' });
    await live(s, '0.5.0', 't3s3');
    expect(active(s)).toMatchObject({ version: '0.5.0', previous: '0.4.0' });
    expect((await cli(['--block', '0.5.0', '--card', 't4s4'], { storage: s })).err).toContain('active version');
    expect((await cli(['--block', '0.4.0', '--card', 't4s4'], { storage: s })).code).toBe(0);
    expect(active(s).blocked).toEqual(['0.4.0']);
    expect((await cli(['--activate', '0.4.0', '--card', 't5s5'], { storage: s })).err).toContain('blocked');
  });

  it('P7 the service key is read from the environment only and never printed', async () => {
    expect(() => parseArgs(['--service-key', 'abc'])).toThrow(/environment only/);
    expect(() => parseArgs(['--publish', '0.4.0', '--card', 't1s1', '--token=abc'])).toThrow(/environment only/);
    const KEY = 'sb_secret_should_never_print';
    const calls = [];
    const fetch = async (url, init) => { calls.push({ url, init }); return new Response('{}', { status: 500 }); };
    const storage = createStorage({ fetch, supabaseUrl: 'https://sb.test', serviceKey: KEY });
    const r = await cli(['--activate', '0.4.0', '--card', 't1s1'], { storage });
    expect(r.code).toBe(1);
    expect(r.out + r.err).not.toContain(KEY);
    expect(r.err).toContain('HTTP 500');
    expect(calls.every((c) => !c.url.includes(KEY) && c.init.headers.Authorization === `Bearer ${KEY}`)).toBe(true);
  });
});
