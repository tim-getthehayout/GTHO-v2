/**
 * @file #437 guided setup PR C — the run-time driver's manifest checks, shared by the function's
 * loader and the publish script (brief session_briefs/GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md
 * §3.3 and §3.5). Pure: no network, no store, no DOM. Web Crypto only (Deno and Node both have it).
 *
 * A driver is the prompt text (what readTemplate produces) plus a small manifest. It can never add
 * a tool, widen a limit or turn off a wall: every tool it names must already be one of the running
 * function's ONBOARDING_TOOL_NAMES, and `commit` is never allowed.
 */
import { ONBOARDING_TOOL_NAMES, TOOL_NAMES } from '../../connector/server/tools.js';

export const DRIVER_SCHEMA = 1;
/** §3.3 size limits. */
export const DRIVER_MAX_INSTRUCTIONS = 120_000;
export const DRIVER_MAX_BYTES = 256 * 1024;
const SEMVER = /^\d+\.\d+\.\d+$/;
const SHA = /^[0-9a-f]{64}$/;

/** Every name the scan counts as a tool (the bundle test's set): any registered tool, plus commit. */
export const KNOWN_TOOL_NAMES = Object.freeze([...new Set(['commit', ...TOOL_NAMES, ...ONBOARDING_TOOL_NAMES])]);
const KNOWN = new Set(KNOWN_TOOL_NAMES);
const ALLOWED = new Set(ONBOARDING_TOOL_NAMES.filter((n) => n !== 'commit'));

export const isSemver = (v) => typeof v === 'string' && SEMVER.test(v);

/** The known tool names the text names in backticks (same scan as the bundled-prompt test). */
export function namedTools(text) {
  return [...new Set([...String(text).matchAll(/`([a-z_]+)`/g)].map((m) => m[1]).filter((n) => KNOWN.has(n)))].sort();
}

/** Backticked snake_case tokens with an underscore that are not tool names: these must be declared terms. */
export function unregisteredTokens(text) {
  return [...new Set([...String(text).matchAll(/`([a-z][a-z0-9_]*)`/g)].map((m) => m[1]).filter((n) => n.includes('_') && !KNOWN.has(n)))].sort();
}

/** Hex SHA-256 of the UTF-8 bytes of a string. */
export async function sha256Hex(text) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const strings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');

/**
 * Parses and checks a driver.json body. Returns {ok:true, driver} or {ok:false, reason} where reason
 * is one plain code: oversize, bad-json, schema, version, hash, tools, terms.
 * @param {string} raw the object's text
 * @param {{version?: string, sha256?: string}} expect the pointer's version and hash, when known
 */
export async function verifyDriverText(raw, expect = {}) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > DRIVER_MAX_BYTES) return { ok: false, reason: 'oversize' };
  let d;
  try { d = JSON.parse(raw); } catch { return { ok: false, reason: 'bad-json' }; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { ok: false, reason: 'bad-json' };
  return verifyDriver(d, expect);
}

/** The same checks on an already-parsed driver object (the publish script builds one). */
export async function verifyDriver(d, expect = {}) {
  if (d.schema !== DRIVER_SCHEMA) return { ok: false, reason: 'schema' };
  if (!isSemver(d.version) || (expect.version !== undefined && d.version !== expect.version)) return { ok: false, reason: 'version' };
  if (typeof d.instructions !== 'string' || !d.instructions.length) return { ok: false, reason: 'bad-json' };
  if (d.instructions.length > DRIVER_MAX_INSTRUCTIONS) return { ok: false, reason: 'oversize' };
  if (typeof d.sha256 !== 'string' || !SHA.test(d.sha256)) return { ok: false, reason: 'hash' };
  const actual = await sha256Hex(d.instructions);
  if (actual !== d.sha256 || (expect.sha256 !== undefined && actual !== expect.sha256)) return { ok: false, reason: 'hash' };
  if (!strings(d.tools) || !d.tools.every((n) => ALLOWED.has(n))) return { ok: false, reason: 'tools' };
  const tools = new Set(d.tools);
  if (!namedTools(d.instructions).every((n) => tools.has(n))) return { ok: false, reason: 'tools' };
  if (!strings(d.terms)) return { ok: false, reason: 'terms' };
  const terms = new Set(d.terms);
  if (!unregisteredTokens(d.instructions).every((n) => terms.has(n))) return { ok: false, reason: 'terms' };
  return { ok: true, driver: d };
}

/**
 * Parses and checks an active.json body: {schema:1, version, sha256, previous, blocked[]}.
 * @returns {{ok: true, pointer: object} | {ok: false, reason: string}}
 */
export function verifyPointerText(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > DRIVER_MAX_BYTES) return { ok: false, reason: 'oversize' };
  let p;
  try { p = JSON.parse(raw); } catch { return { ok: false, reason: 'bad-json' }; }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { ok: false, reason: 'bad-json' };
  if (p.schema !== DRIVER_SCHEMA) return { ok: false, reason: 'schema' };
  if (!isSemver(p.version)) return { ok: false, reason: 'version' };
  if (typeof p.sha256 !== 'string' || !SHA.test(p.sha256)) return { ok: false, reason: 'hash' };
  const blocked = p.blocked === undefined ? [] : p.blocked;
  if (!strings(blocked)) return { ok: false, reason: 'bad-json' };
  return { ok: true, pointer: { ...p, blocked } };
}
