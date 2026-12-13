#!/usr/bin/env node
/**
 * Release gate: a guided-setup function (gtho-onboarding) or a connector build (gtho-mcp) must not be
 * deployed, or activated, with a compiled schema ceiling below the stamped prod schema.
 * (Brief session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md, "Dec 13 ruling" section, R8.)
 *
 *   node scripts/check-release-ceiling.mjs --function gtho-onboarding
 *   node scripts/check-release-ceiling.mjs --function gtho-mcp --stamp 67      (stamp read by hand, see below)
 *
 * Why: on 2026-12-13 migration 067 was applied at 9:09 AM ET and gtho-onboarding 0.7.0 was deployed
 * at 9:15 AM ET with ceiling 66 and held [67]. Every settings preview was refused with schema_ahead
 * (assertCeiling, src/features/connector/server/writes.js) until the release PR raised the ceiling
 * and the functions were redeployed.
 *
 * What it compares (read only, nothing is written anywhere):
 *   ceiling  RELEASED_SCHEMA_VERSION in src/data/schema-release.js of THIS checkout. The deploy bundles
 *            the checkout's files, so this is the ceiling the deployed function will have.
 *   stamp    the highest operations.schema_version across every farm in prod, because any farm above the
 *            ceiling is refused with schema_ahead. Read through PostgREST as the service role:
 *            GET {SUPABASE_URL}/rest/v1/operations?select=schema_version&order=schema_version.desc&limit=1
 *            with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEYS) in the environment,
 *            the same pattern as sweep-onboarding-files.mjs and publish-onboarding-driver.mjs. The key is
 *            never an argument and never printed. Without a key, read the stamp by hand with the read-only
 *            SQL  select max(schema_version) from public.operations;  and pass it as --stamp <n>.
 *
 * Exit codes (chain the deploy after it with &&):
 *   0  ceiling >= stamp (or the function has no compiled ceiling): safe to deploy
 *   1  refused: the ceiling is below the stamp. Merge the release PR (it raises RELEASED_SCHEMA_VERSION
 *      and clears HELD_SCHEMA_VERSIONS), pull main, then run this again
 *   2  could not decide (bad arguments, wrong checkout, stamp unreadable). Fails closed: do not deploy
 */
/* eslint-disable no-console -- a CLI that prints versions and counts only */
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS } from '../src/data/schema-release.js';
import { serviceKey as readServiceKey } from '../src/features/connector/server/config.js';

export const PROD_PROJECT_REF = 'sxkmultsfsmfcijvsauf';
export const CEILING_FILE = 'src/data/schema-release.js';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

class UsageError extends Error {}

/** Parses the arguments; throws UsageError with a plain message. */
export function parseArgs(argv) {
  const opts = { fn: null, stamp: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const value = () => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UsageError(a + ' needs a value');
      i += 1;
      return v;
    };
    if (/key|secret|token/i.test(a)) throw new UsageError('the service key is read from the environment only, never from an argument');
    if (a === '--function') opts.fn = value();
    else if (a === '--stamp') {
      const raw = value();
      if (!/^\d+$/.test(raw) || Number(raw) < 1) throw new UsageError('--stamp must be a whole number such as 67');
      opts.stamp = Number(raw);
    } else throw new UsageError('unknown argument ' + a);
  }
  if (!opts.fn) throw new UsageError('--function <name> is required, for example --function gtho-onboarding');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(opts.fn)) throw new UsageError('--function must be a function folder name such as gtho-onboarding');
  return opts;
}

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.{1,2}\/[^'"]+)\1/g;

/** Every repo file the entry file reaches through relative imports (static, re-export or dynamic). */
export function reachableFiles(entry, root = REPO_ROOT) {
  const seen = new Set();
  const stack = [resolve(entry)];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file) || !existsSync(file) || !statSync(file).isFile()) continue;
    seen.add(file);
    if (!/\.(m?js)$/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(IMPORT_RE)) stack.push(resolve(dirname(file), m[2]));
  }
  return [...seen].map((f) => relative(root, f));
}

/** Function folders under supabase/functions whose bundle reaches the compiled ceiling. */
export function ceilingBoundFunctions(root = REPO_ROOT) {
  const dir = join(root, 'supabase', 'functions');
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'index.js')))
    .map((d) => d.name)
    .filter((name) => reachableFiles(join(dir, name, 'index.js'), root).includes(CEILING_FILE))
    .sort();
}

/** The pure decision. A stamp above the ceiling is refused with schema_ahead at run time, so refuse it here. */
export function evaluateGate({ ceiling, stamp, held = [] }) {
  if (!Number.isInteger(ceiling)) return { ok: false, code: 2, reason: 'the compiled ceiling is not a whole number' };
  if (!Number.isInteger(stamp) || stamp < 1) return { ok: false, code: 2, reason: 'the prod stamp is not a whole number' };
  if (ceiling >= stamp) return { ok: true, code: 0, reason: 'ceiling ' + ceiling + ' is at least the stamp ' + stamp };
  const heldNote = held.length ? ' (held: ' + held.join(', ') + ')' : '';
  return {
    ok: false,
    code: 1,
    reason: 'ceiling ' + ceiling + heldNote + ' is below the prod stamp ' + stamp + ': every farm at ' + stamp + ' would be refused with schema_ahead',
  };
}

/**
 * The highest operations.schema_version in prod, read as the service role. Errors carry the HTTP status
 * only, never a body or the key. Returns { stamp, farms }.
 */
export async function readProdStamp({ fetch: fetchFn, supabaseUrl, serviceKey, projectRef = PROD_PROJECT_REF }) {
  let host;
  try { host = new URL(supabaseUrl).hostname; } catch { throw new Error('SUPABASE_URL is not a URL'); }
  if (host !== projectRef + '.supabase.co') throw new Error('SUPABASE_URL is not the prod project (' + projectRef + '): refusing to read a stamp from it');
  const base = supabaseUrl.replace(/\/$/, '');
  const res = await fetchFn(base + '/rest/v1/operations?select=schema_version&schema_version=not.is.null&order=schema_version.desc&limit=1', {
    headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, Accept: 'application/json', Prefer: 'count=exact' },
  });
  if (!res.ok) throw new Error('reading the stamp failed (HTTP ' + res.status + ')');
  const rows = await res.json();
  const stamp = Array.isArray(rows) && rows.length ? Number(rows[0]?.schema_version) : NaN;
  if (!Number.isInteger(stamp) || stamp < 1) throw new Error('prod returned no usable schema_version');
  const total = /\/(\d+)$/.exec(res.headers?.get?.('content-range') ?? '');
  return { stamp, farms: total ? Number(total[1]) : null };
}

/**
 * Runs one check. Returns the exit code; prints through out/err only.
 * @param {string[]} argv
 * @param {{ceiling?: number, held?: number[], functions?: string[], bound?: string[], readStamp?: Function, cwd?: string,
 *   root?: string, treeDirty?: boolean|null, head?: string|null, out?: Function, err?: Function}} deps
 */
export async function run(argv, deps = {}) {
  const { out = console.log, err = console.error } = deps;
  const ceiling = deps.ceiling ?? RELEASED_SCHEMA_VERSION;
  const held = deps.held ?? HELD_SCHEMA_VERSIONS;
  const root = deps.root ?? REPO_ROOT;
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    if (e instanceof UsageError) { err('check-release-ceiling: ' + e.message); return 2; }
    throw e;
  }
  const known = deps.functions ?? readdirSync(join(root, 'supabase', 'functions'), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== '_shared').map((d) => d.name);
  if (!known.includes(opts.fn)) { err('check-release-ceiling: no function folder supabase/functions/' + opts.fn); return 2; }
  const bound = deps.bound ?? ceilingBoundFunctions(root);
  if (!bound.includes(opts.fn)) {
    out('check-release-ceiling: ' + opts.fn + ' does not compile in the schema ceiling (' + CEILING_FILE + ' is not in its bundle). Nothing to check.');
    return 0;
  }
  // The deploy bundles the checkout it runs in, so the ceiling read here must be that checkout's.
  const cwd = deps.cwd ?? process.cwd();
  if (realpathSync(cwd) !== realpathSync(root)) {
    err('check-release-ceiling: run this from the repo root of the checkout you deploy from (' + root + '), not ' + cwd);
    return 2;
  }
  let stamp = opts.stamp;
  let source = 'given with --stamp';
  if (stamp === null) {
    try {
      const read = await deps.readStamp();
      if (!read) { err('check-release-ceiling: SUPABASE_URL and the service key are not set, so the prod stamp cannot be read. Read it with select max(schema_version) from public.operations; and pass --stamp <n>.'); return 2; }
      stamp = read.stamp;
      source = 'read from prod operations' + (read.farms == null ? '' : ' (' + read.farms + ' farms)');
    } catch (e) {
      err('check-release-ceiling: ' + e.message + '. Not deploying: fix the read or pass --stamp <n> from a read-only SQL check.');
      return 2;
    }
  }
  const verdict = evaluateGate({ ceiling, stamp, held });
  out('Function: ' + opts.fn);
  out('Build ceiling (RELEASED_SCHEMA_VERSION in ' + CEILING_FILE + '): ' + ceiling + (held.length ? ', held [' + held.join(', ') + ']' : ', held []'));
  out('Prod stamp (highest operations.schema_version, ' + source + '): ' + stamp);
  out('Checkout: ' + (deps.head ?? 'unknown') + (deps.treeDirty ? ' (uncommitted changes under src/ or supabase/: the deploy bundles them)' : ''));
  if (verdict.ok) {
    out('PASS: ' + verdict.reason + '. Safe to deploy ' + opts.fn + '.');
    return 0;
  }
  err('REFUSED: ' + verdict.reason + '.');
  if (verdict.code === 1) err('Do not deploy or activate ' + opts.fn + '. Merge the release PR that raises RELEASED_SCHEMA_VERSION to ' + stamp + ' and clears HELD_SCHEMA_VERSIONS, pull main, then run this check again.');
  return verdict.code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const key = readServiceKey(env);
  const url = typeof env.SUPABASE_URL === 'string' && env.SUPABASE_URL.trim() ? env.SUPABASE_URL.trim() : null;
  const git = (args) => { try { return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim(); } catch { return null; } };
  const dirty = git(['status', '--porcelain', '--', 'src', 'supabase']);
  const code = await run(process.argv.slice(2), {
    readStamp: key && url ? () => readProdStamp({ fetch: globalThis.fetch, supabaseUrl: url, serviceKey: key }) : async () => null,
    head: git(['rev-parse', '--short', 'HEAD']),
    treeDirty: dirty === null ? null : dirty !== '',
  });
  process.exit(code);
}
