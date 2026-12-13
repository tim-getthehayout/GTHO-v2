#!/usr/bin/env node
/**
 * #437 guided setup PR C — publish the setup driver to the private Storage bucket (brief
 * session_briefs/GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md §3.3, §3.4, §3.6 and §6).
 *
 * The repo folder bots/templates/gtho-onboarding/ is the reviewed source. This script copies a
 * landed version into the bucket as an immutable, hashed object and repoints active.json. It is
 * the ONLY writer; the function and the model have no write path.
 *
 *   node scripts/publish-onboarding-driver.mjs                       dry run (default): build, check, print the card summary
 *   node scripts/publish-onboarding-driver.mjs --init --card <id>    create the private bucket (one time, rides on the go-live card)
 *   node scripts/publish-onboarding-driver.mjs --publish <v> --card <id>   write versions/<v>/driver.json (never overwrites)
 *   node scripts/publish-onboarding-driver.mjs --activate <v> --card <id>  repoint active.json (+ one history/ object)
 *   node scripts/publish-onboarding-driver.mjs --block <v> --card <id>     add a version to blocked
 *   node scripts/publish-onboarding-driver.mjs --rollback --by <Build|Orchestrator> --reason "<words>" [--block-current]
 *       back to the previous approved version, no card (Tim, card t2129s8526, Q-R1 A); tell Tim right away.
 *
 * Every write except --rollback needs --card (Tim's card id, Q2 A). The service key comes from the
 * environment only (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEYS); it is never
 * an argument and never printed.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { readTemplate, TEMPLATE_DIR } from './bundle-onboarding-prompt.mjs';
import { REVIEWED_DRIVER_TERMS } from './onboarding-driver-terms.mjs';
import { serviceKey as readServiceKey } from '../src/features/connector/server/config.js';
import {
  DRIVER_SCHEMA, DRIVER_MAX_BYTES, namedTools, unregisteredTokens, sha256Hex, verifyDriver, verifyDriverText, verifyPointerText, isSemver,
} from '../src/features/onboarding/server/driver-manifest.js';
import { DRIVER_BUCKET, ACTIVE_OBJECT, versionObject } from '../src/features/onboarding/server/driver-loader.js';

const CARD = /^t\d+s\d+$/;
export const ROLLBACK_BY = Object.freeze(['Build', 'Orchestrator']);
const MODES = ['--init', '--publish', '--activate', '--block', '--rollback', '--dry-run'];

/** Storage REST as the service role. Errors carry the HTTP status only (never a body or the key). */
export function createStorage({ fetch: fetchFn, supabaseUrl, serviceKey, bucket = DRIVER_BUCKET }) {
  const base = supabaseUrl.replace(/\/$/, '');
  const headers = (extra = {}) => ({ apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, ...extra });
  return {
    async get(path) {
      const res = await fetchFn(`${base}/storage/v1/object/${bucket}/${path}`, { method: 'GET', headers: headers() });
      return { status: res.status, text: res.ok ? await res.text() : null };
    },
    async put(path, text, { upsert = false } = {}) {
      const res = await fetchFn(`${base}/storage/v1/object/${bucket}/${path}`, {
        method: 'POST', headers: headers({ 'Content-Type': 'application/json', 'x-upsert': upsert ? 'true' : 'false' }), body: text,
      });
      return { status: res.status };
    },
    async list(prefix) {
      const res = await fetchFn(`${base}/storage/v1/object/list/${bucket}`, {
        method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefix, limit: 1000, offset: 0 }),
      });
      if (!res.ok) return { status: res.status, names: [] };
      const rows = await res.json();
      return { status: res.status, names: (Array.isArray(rows) ? rows : []).map((r) => r.name).filter(Boolean) };
    },
    async getBucket() {
      const res = await fetchFn(`${base}/storage/v1/bucket/${bucket}`, { method: 'GET', headers: headers() });
      return { status: res.status, bucket: res.ok ? await res.json() : null };
    },
    async createBucket() {
      const res = await fetchFn(`${base}/storage/v1/bucket`, {
        method: 'POST', headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: bucket, name: bucket, public: false, file_size_limit: DRIVER_MAX_BYTES, allowed_mime_types: ['application/json'] }),
      });
      return { status: res.status };
    },
  };
}

class UsageError extends Error {}

/** Parses the arguments; throws UsageError with a plain message. */
export function parseArgs(argv) {
  const opts = { mode: 'dry-run', version: null, card: null, by: null, reason: null, blockCurrent: false };
  let modes = 0;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const value = () => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`${a} needs a value`);
      i += 1;
      return v;
    };
    if (/key|secret|token/i.test(a)) throw new UsageError('the service key is read from the environment only, never from an argument');
    if (MODES.includes(a)) {
      modes += 1;
      opts.mode = a.slice(2);
      if (['--publish', '--activate', '--block'].includes(a)) opts.version = value();
    } else if (a === '--card') opts.card = value();
    else if (a === '--by') opts.by = value();
    else if (a === '--reason') opts.reason = value();
    else if (a === '--block-current') opts.blockCurrent = true;
    else throw new UsageError(`unknown argument ${a}`);
  }
  if (modes > 1) throw new UsageError('choose one of --init, --publish, --activate, --block, --rollback, --dry-run');
  if (opts.version !== null && !isSemver(opts.version)) throw new UsageError('the version must be semver, for example 0.3.1');
  if (opts.card !== null && !CARD.test(opts.card)) throw new UsageError('--card must be a card id such as t2124s8505');
  if (opts.mode === 'rollback') {
    if (opts.card !== null) throw new UsageError('--rollback takes no --card: it returns only to the previous approved version (Q-R1 A)');
    if (!ROLLBACK_BY.includes(opts.by)) throw new UsageError('--rollback needs --by Build or --by Orchestrator');
    if (!opts.reason || !opts.reason.trim()) throw new UsageError('--rollback needs --reason "<plain words>"');
  } else {
    if (opts.by !== null || opts.reason !== null || opts.blockCurrent) throw new UsageError('--by, --reason and --block-current go with --rollback only');
    if (!['dry-run'].includes(opts.mode) && opts.card === null) throw new UsageError(`--${opts.mode} writes to production and needs --card <Tim's card id> (Q2 A)`);
  }
  return opts;
}

/** The driver object for the template folder (§3.3). Throws with the unexplained tokens or tools. */
export async function buildDriver({ template, reviewedTerms = REVIEWED_DRIVER_TERMS, sourceCommit, card = null, publishedAt = null }) {
  if (!template) throw new Error(`${TEMPLATE_DIR} has no INSTRUCTIONS.md and VERSION`);
  const unexplained = unregisteredTokens(template.instructions).filter((t) => !reviewedTerms.includes(t));
  if (unexplained.length) throw new Error(`unexplained backticked names (add them to scripts/onboarding-driver-terms.mjs after Design review, or fix the text): ${unexplained.join(', ')}`);
  const driver = {
    schema: DRIVER_SCHEMA,
    version: template.version,
    instructions: template.instructions,
    sha256: await sha256Hex(template.instructions),
    tools: namedTools(template.instructions),
    terms: unregisteredTokens(template.instructions),
    source_commit: sourceCommit,
    published_at: publishedAt,
    card,
  };
  const checked = await verifyDriver(driver);
  if (!checked.ok) throw new Error(`the driver fails the ${checked.reason} check (runtime driver brief §3.5)`);
  if (new TextEncoder().encode(JSON.stringify(driver)).length > DRIVER_MAX_BYTES) throw new Error('driver.json is over 256 KiB');
  return driver;
}

const stampKey = (iso) => iso.replace(/[:.]/g, '-');

async function readActive(storage) {
  const got = await storage.get(ACTIVE_OBJECT);
  if (got.status === 404 || got.status === 400) return null;
  if (got.status !== 200) throw new Error(`reading active.json failed (HTTP ${got.status})`);
  const checked = verifyPointerText(got.text);
  if (!checked.ok) throw new Error(`active.json fails the ${checked.reason} check`);
  return checked.pointer;
}

async function readVersion(storage, version, sha256) {
  const got = await storage.get(versionObject(version));
  if (got.status === 404 || got.status === 400) return null;
  if (got.status !== 200) throw new Error(`reading version ${version} failed (HTTP ${got.status})`);
  const checked = await verifyDriverText(got.text, sha256 ? { version, sha256 } : { version });
  if (!checked.ok) throw new Error(`version ${version} fails the ${checked.reason} check`);
  return checked.driver;
}

async function mustWrite(storage, path, value, upsert) {
  const res = await storage.put(path, JSON.stringify(value, null, 2), { upsert });
  if (res.status < 200 || res.status >= 300) throw new Error(`writing ${path} failed (HTTP ${res.status})`);
}

/**
 * Writes the pointer, then its history object (§3.6 History). Review fix (Design comment 4410):
 * the pointer goes first, so a failed pointer write never leaves a history row that claims a
 * version was active (the rollback check reads history to see whether `previous` was ever active).
 * If the history write then fails, the pointer still stands and the error says so.
 */
async function repoint(storage, { from, to, kind, card, at, extra = {} }) {
  await mustWrite(storage, ACTIVE_OBJECT, to, true);
  const path = `history/${stampKey(at)}-${to.version}.json`;
  try {
    await mustWrite(storage, path, { kind, from, to, card, at, ...extra }, false);
  } catch (e) {
    throw new Error(`active.json now points at ${to.version}, but writing ${path} failed (${e.message}); the change is live and has no history row`);
  }
}

/** The plain-words summary for Tim's card (§5). */
function cardSummary(driver, active, changelog) {
  return [
    `Setup instructions ${active ? active.version : '(none active)'} -> ${driver.version}`,
    `What changed: ${changelog || "see bots/templates/gtho-onboarding/CHANGELOG.md"}`,
    `sha256 ${driver.sha256}, ${driver.instructions.length} characters, source ${driver.source_commit ?? 'unknown'}`,
    `Tools named (${driver.tools.length}): ${driver.tools.join(', ')}`,
    `Declared terms (${driver.terms.length}): ${driver.terms.join(', ')}`,
    'Risk: the walls, tools, limits and model are unchanged (a driver cannot add a tool, widen a limit or turn off a wall).',
    `Rollback target: ${active ? active.version : 'the bundled copy'}`,
  ];
}

/**
 * Runs one command. Returns the exit code; prints through out/err only.
 * @param {string[]} argv
 * @param {{storage?: object, template?: object|null, sourceCommit?: string, templateClean?: boolean,
 *   changelog?: string, now?: () => Date, out?: Function, err?: Function, reviewedTerms?: string[]}} deps
 */
export async function run(argv, deps = {}) {
  const { out = console.log, err = console.error, now = () => new Date() } = deps;
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    if (e instanceof UsageError) { err(`publish-onboarding-driver: ${e.message}`); return 2; }
    throw e;
  }
  const at = now().toISOString();
  try {
    const storage = deps.storage ?? null;
    if (opts.mode === 'dry-run') {
      const driver = await buildDriver({ template: deps.template, reviewedTerms: deps.reviewedTerms, sourceCommit: deps.sourceCommit ?? null });
      let active = null;
      if (storage) {
        active = await readActive(storage);
        if (await readVersion(storage, driver.version).catch(() => true)) out(`Note: version ${driver.version} is already published; a change needs a new VERSION.`);
      } else {
        out('No Storage settings in the environment: checked the driver only (no active version read).');
      }
      out('DRY RUN: nothing written.');
      for (const line of cardSummary(driver, active, deps.changelog)) out(line);
      return 0;
    }
    if (!storage) { err('publish-onboarding-driver: SUPABASE_URL and the service key must be set in the environment'); return 2; }

    if (opts.mode === 'init') {
      const found = await storage.getBucket();
      if (found.status === 200) {
        if (found.bucket?.public !== false) { err(`bucket ${DRIVER_BUCKET} exists and is NOT private: stop and fix it by hand`); return 1; }
        out(`Bucket ${DRIVER_BUCKET} already exists and is private. Nothing written.`);
        return 0;
      }
      const made = await storage.createBucket();
      if (made.status < 200 || made.status >= 300) { err(`creating the bucket failed (HTTP ${made.status})`); return 1; }
      out(`Created private bucket ${DRIVER_BUCKET} (card ${opts.card}).`);
      return 0;
    }

    if (opts.mode === 'publish') {
      if (deps.templateClean === false) { err(`${TEMPLATE_DIR} has uncommitted changes: publish only a landed version`); return 1; }
      const driver = await buildDriver({ template: deps.template, reviewedTerms: deps.reviewedTerms, sourceCommit: deps.sourceCommit ?? null, card: opts.card, publishedAt: at });
      if (driver.version !== opts.version) { err(`the template VERSION is ${driver.version}, not ${opts.version}`); return 1; }
      const existing = await storage.get(versionObject(driver.version));
      if (existing.status === 200) { err(`version ${driver.version} is already published and is never overwritten: publish a new version`); return 1; }
      const res = await storage.put(versionObject(driver.version), JSON.stringify(driver, null, 2), { upsert: false });
      if (res.status === 409 || res.status === 400) { err(`version ${driver.version} is already published and is never overwritten`); return 1; }
      if (res.status < 200 || res.status >= 300) { err(`writing the version failed (HTTP ${res.status})`); return 1; }
      out(`Published ${driver.version} (sha256 ${driver.sha256}, card ${opts.card}). Not active until --activate.`);
      return 0;
    }

    const active = await readActive(storage);

    if (opts.mode === 'activate') {
      const driver = await readVersion(storage, opts.version);
      if (!driver) { err(`version ${opts.version} is not published`); return 1; }
      if (active?.blocked.includes(opts.version)) { err(`version ${opts.version} is blocked`); return 1; }
      if (active?.version === opts.version) { err(`version ${opts.version} is already active`); return 1; }
      const to = {
        schema: DRIVER_SCHEMA, version: driver.version, sha256: driver.sha256, previous: active?.version ?? null,
        blocked: active?.blocked ?? [], activated_at: at, card: opts.card, kind: 'activate',
      };
      await repoint(storage, { from: active, to, kind: 'activate', card: opts.card, at });
      out(`Activated ${driver.version} (previous ${to.previous ?? 'none'}, card ${opts.card}). New sessions get it within about 5 minutes.`);
      return 0;
    }

    if (opts.mode === 'block') {
      if (!active) { err('nothing is active yet'); return 1; }
      if (active.version === opts.version) { err('that is the active version: use --rollback --block-current, or --activate another version first'); return 1; }
      if (active.blocked.includes(opts.version)) { out(`${opts.version} is already blocked. Nothing written.`); return 0; }
      // Review fix (Design comment 4410): keep the pointer's kind, so a --block after a rollback
      // still reads as a rollback and a second --rollback stays refused (undoing it is a card decision).
      const to = { ...active, blocked: [...active.blocked, opts.version], activated_at: at, card: opts.card };
      await repoint(storage, { from: active, to, kind: 'block', card: opts.card, at });
      out(`Blocked ${opts.version} (card ${opts.card}). Sessions pinned to it move to the active version on their next turn.`);
      return 0;
    }

    // --rollback (Q-R1 A): only the previous approved version, no card.
    if (!active) { err('nothing is active: there is nothing to roll back'); return 1; }
    if (active.kind === 'rollback') { err('the active version is itself a rollback: going back to the version just left is a card decision (--activate <v> --card <id>)'); return 1; }
    const target = active.previous;
    if (!target) { err('active.json has no previous version: rollback refused'); return 1; }
    if (active.blocked.includes(target)) { err(`the previous version ${target} is blocked: rollback refused`); return 1; }
    const history = await storage.list('history/');
    let wasActive = false;
    for (const name of history.names) {
      const got = await storage.get(`history/${name}`);
      if (got.status !== 200) continue;
      try {
        const h = JSON.parse(got.text);
        if (h?.to?.version === target && h.kind !== 'block') { wasActive = true; break; }
      } catch { /* not a history object */ }
    }
    if (!wasActive) { err(`the previous version ${target} was never active: rollback refused`); return 1; }
    const driver = await readVersion(storage, target);
    if (!driver) { err(`the previous version ${target} is not published: rollback refused`); return 1; }
    const to = {
      schema: DRIVER_SCHEMA, version: driver.version, sha256: driver.sha256, previous: active.version,
      blocked: opts.blockCurrent ? [...new Set([...active.blocked, active.version])] : active.blocked,
      activated_at: at, card: null, kind: 'rollback',
    };
    await repoint(storage, {
      from: active, to, kind: 'rollback', card: null, at,
      extra: { by: opts.by, reason: opts.reason.trim(), notified_orchestrator_at: at, from_version: active.version, to_version: target },
    });
    out(`Rolled the setup instructions back from ${active.version} to ${target}. Tell Tim right away (Q-R1 A).`);
    return 0;
  } catch (e) {
    err(`publish-onboarding-driver: ${e.message}`);
    return 1;
  }
}

function changelogLine(version) {
  const file = join(TEMPLATE_DIR, 'CHANGELOG.md');
  if (!existsSync(file)) return '';
  const line = readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith(`- ${version} `));
  return line ? line.replace(/^[#\-*\s|]+/, '').trim().slice(0, 500) : '';
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const env = process.env;
  const key = readServiceKey(env);
  const url = typeof env.SUPABASE_URL === 'string' && env.SUPABASE_URL.trim() ? env.SUPABASE_URL.trim() : null;
  const git = (args) => { try { return execFileSync('git', args, { encoding: 'utf8' }).trim(); } catch { return null; } };
  const template = readTemplate(TEMPLATE_DIR);
  const code = await run(process.argv.slice(2), {
    storage: key && url ? createStorage({ fetch: globalThis.fetch, supabaseUrl: url, serviceKey: key }) : null,
    template,
    sourceCommit: git(['rev-parse', 'HEAD']),
    templateClean: git(['status', '--porcelain', '--', TEMPLATE_DIR]) === '',
    changelog: template ? changelogLine(template.version) : '',
  });
  process.exit(code);
}
