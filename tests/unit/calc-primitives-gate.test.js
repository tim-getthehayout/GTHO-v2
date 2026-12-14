/**
 * CALC_PRIMITIVES §6 gate (part A rules T1–T5): a static scan of src/ for
 * hand-rolled time math outside src/calcs/primitives/**. Ratchet: every hit
 * must be listed in tests/fixtures/calc-primitives-allowlist.json with its
 * exact count; a new hit or a higher count fails, and so does a listed entry
 * whose hits are gone or fewer (lower the count or drop the entry).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import allowlist from '../fixtures/calc-primitives-allowlist.json';

const ROOT = join(__dirname, '..', '..');
const SRC = join(ROOT, 'src');

/** UI-layout exempt list (brief §6), each with its reason. */
export const UI_LAYOUT_EXEMPT = {
  'src/features/events/rotation-calendar/timeline.js': 'pixel math for the calendar layout',
  'src/features/events/rotation-calendar/calendar-grid.js': 'stub span for layout',
  'src/features/events/rotation-calendar/scroll-rail.js': 'scroll rail layout',
  'src/features/connector/activity-data.js': '7-day activity filter',
  'src/features/settings/member-management.js': 'invite expiry display',
  'src/features/connector/server/provision.js': 'token TTL',
  'src/features/health/breeding.js': 'until migrated (calving date input)',
};

/** Per-line UI exemption (dashboard activity-feed period cutoffs only). */
export const UI_LINE_TAG = 'calc-gate: ui-layout';

/** Entries that are not calc code: kept, with the purpose named. */
export const NON_CALC = {
  'src/features/connector/activity-list.js': 'activity list date display',
  'src/features/onboarding/client/upload-xlsx.js': 'Excel serial date import',
  'src/features/onboarding/server/handler.js': 'upload link TTL',
  'src/features/onboarding/server/upload-files.js': 'upload file TTL',
  'src/utils/date-format.js': 'date display formatting',
};

const RULES = {
  T1: { re: /86_?400_?000|3_?600_?000|24 \* 60 \* 60/g },
  T2: { re: /\.set(UTC)?Date\(/g },
  T3: { re: /new Date\(\s*\w+\s*,\s*\w+\s*-\s*1\s*,/g },
  T4: { re: /T00:00:00(?![.\d]*Z)/g },
  T5: { re: /'(23:59|00:00|12:00)'/g, calcOnly: true },
  T9: { re: /\.get(FullYear|Month|Date|Day|Hours|Minutes|Seconds|TimezoneOffset)\(/g, calcOnly: true },
};

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(js|mjs|ts)$/.test(name)) out.push(p);
  }
  return out;
}

/** Per-line T5 exemption: a clock literal inside a registry example fixture is data. */
export const EXAMPLE_DATA_TAG = 'calc-gate: example-data';

/**
 * Hits of one rule in a file; lines tagged 'calc-gate: ui-layout' are UI layout,
 * not calc (exempt). For rule T5 only, lines tagged 'calc-gate: example-data' are
 * registry example data (exempt).
 */
export function countHits(text, re, rule) {
  return text.split('\n')
    .filter((line) => !line.includes(UI_LINE_TAG))
    .filter((line) => rule !== 'T5' || !line.includes(EXAMPLE_DATA_TAG))
    .reduce((sum, line) => sum + (line.match(re) || []).length, 0);
}

export function scan() {
  const hits = new Map();
  for (const abs of walk(SRC)) {
    const file = relative(ROOT, abs).split('\\').join('/');
    if (file.startsWith('src/calcs/primitives/') || UI_LAYOUT_EXEMPT[file]) continue;
    const text = readFileSync(abs, 'utf8');
    for (const [rule, { re, calcOnly }] of Object.entries(RULES)) {
      if (calcOnly && !file.startsWith('src/calcs/')) continue;
      const n = countHits(text, re, rule);
      if (n) hits.set(file + '|' + rule, n);
    }
  }
  return hits;
}

describe('calc primitives gate (T1–T5 ratchet)', () => {
  const hits = scan();
  const listed = new Map(allowlist.map((e) => [e.file + '|' + e.rule, e]));

  it('every allowlist entry has a reason and a removedBy', () => {
    for (const e of allowlist) {
      expect(e.reason, e.file).toBeTruthy();
      expect(e.removedBy, e.file).toBeTruthy();
      // A calc entry names the part that removes it; only NON_CALC files keep.
      if (NON_CALC[e.file]) expect(e.removedBy, e.file).toBe('kept (non-calc: ' + NON_CALC[e.file] + ')');
      else expect(e.removedBy, e.file).toMatch(/^OI-\d{4} [A-Z]$/);
      expect(Number.isInteger(e.count) && e.count > 0, e.file).toBe(true);
    }
  });

  it('no part entry is left: OI-0310 B moved the date-only rest onto primitives/time.js (only kept non-calc entries remain)', () => {
    const count = (label) => allowlist.filter((e) => e.removedBy === label).length;
    expect(count('OI-0309 B')).toBe(0);
    expect(count('OI-0310 B')).toBe(0);
    expect(count('OI-0310 A')).toBe(0);
    expect(allowlist.every((e) => e.removedBy.startsWith('kept'))).toBe(true);
    expect(allowlist.length).toBe(5);
    // The connector review route moved to the calendar primitives: it is no longer a kept entry.
    expect(allowlist.some((e) => e.file === 'src/features/connector/client/review.js')).toBe(false);
  });

  it('no new hits and no count above the allowlist', () => {
    const over = [];
    for (const [key, n] of hits) {
      const e = listed.get(key);
      if (!e || n > e.count) over.push(key + ' ' + n + ' > ' + (e?.count ?? 0));
    }
    expect(over).toEqual([]);
  });

  it('the ui-layout tag exempts only its own line: an untagged neighbour still counts', () => {
    const text = [
      "    case '24h': cutoffMs = 24 * 60 * 60 * 1000; break; // " + UI_LINE_TAG + ' (period cutoff)',
      "    const ageDays = ageMs / (24 * 60 * 60 * 1000);",
      "    case '7d':  cutoffMs = 7 * 24 * 60 * 60 * 1000; break; // " + UI_LINE_TAG + ' (period cutoff)',
    ].join('\n');
    expect(countHits(text, RULES.T1.re)).toBe(1);
    expect(countHits(text.split(UI_LINE_TAG).join('x'), RULES.T1.re)).toBe(3);
  });

  it('the example-data tag exempts only its own line and only for T5', () => {
    const tagged = "        feedChecks: [{ date: '2026-10-11', time: '00:00' }], // " + EXAMPLE_DATA_TAG;
    const text = [tagged, "  const close = '23:59';"].join('\n');
    expect(countHits(text, RULES.T5.re, 'T5')).toBe(1);
    expect(countHits(text.split(EXAMPLE_DATA_TAG).join('x'), RULES.T5.re, 'T5')).toBe(2);
    const t1 = "  const ms = 86400000; // " + EXAMPLE_DATA_TAG;
    expect(countHits(t1, RULES.T1.re, 'T1')).toBe(1);
  });

  it('no stale entries (a hit gone or fewer: lower the count or drop the entry)', () => {
    const stale = [];
    for (const [key, e] of listed) {
      const n = hits.get(key) ?? 0;
      if (n < e.count) stale.push(key + ' ' + n + ' < ' + e.count);
    }
    expect(stale).toEqual([]);
  });
});

/** T6: names that moved into src/calcs/primitives/ (a declaration elsewhere fails). */
export const MOVED_NAMES = [
  'effectiveAreaHa', 'acreShareForLocation', 'acreShareInPool', 'acreShareAmong', 'paddockWindowAreaWeight',
  'eachDateInclusive', 'deriveEventCloseTime', 'classMapOf', 'feedSnapshot', 'isStampedFeedRow',
  'resolveResidualNpkPercents', 'residualFeedNpkForLocation', 'npkDollarValue', 'pickNpkPrices',
  'groupDayExcretionRates', 'groupDayMembers', 'getLiveWindowHeadCount', 'getLiveWindowAvgWeight',
  'deriveEventStartDate', 'deriveEventStartTime', 'crossEventKeepFn', 'groupWindowDaySpanFn',
  'groupWindowsForEventDay', 'eventOpenOn', 'snapDm', 'prorateSpanHayByDemand',
  // OI-0310 B: date-only copies replaced by primitives/time.js (addDays, calendarDaysBetween, localDateOf).
  'dayDiff', 'shiftDays', 'localCalendarDate',
];

/** Declarations of NAME (function or arrow const); re-exports and plain variables are not hits. */
export function declarationHits(text, name) {
  const fn = new RegExp('^[ \\t]*(?:export\\s+)?(?:async\\s+)?function\\s+' + name + '\\s*\\(', 'gm');
  const arrow = new RegExp('^[ \\t]*(?:export\\s+)?const\\s+' + name + '\\s*=\\s*(?:async\\s*)?\\(?[^=;]*\\)?\\s*=>', 'gm');
  return (text.match(fn) || []).length + (text.match(arrow) || []).length;
}

const NPK_COPY_RE = /getCalcByName\(\s*['"]NPK-[12]['"]\s*\)/g;

/** T8: what a primitive may import (besides other primitives). */
export const PRIMITIVE_IMPORT_ALLOW = [
  'src/calcs/excretion-defaults.js', 'src/calcs/metrics-memo.js', 'src/calcs/lactation.js',
  'src/utils/logger.js', 'src/utils/date-utils.js',
];

function importSpecs(text) {
  const out = [];
  const res = [/\bfrom\s+['"]([^'"]+)['"]/g, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g, /^\s*import\s+['"]([^'"]+)['"]/gm];
  for (const re of res) for (const m of text.matchAll(re)) out.push(m[1]);
  return out;
}

const srcFiles = () => walk(SRC).map((abs) => ({ abs, file: relative(ROOT, abs).split('\\').join('/') }));

describe('calc primitives gate (T6–T8, zero, no allowlist)', () => {
  it('T6: no moved function is declared outside src/calcs/primitives/', () => {
    const hits = [];
    for (const { abs, file } of srcFiles()) {
      if (file.startsWith('src/calcs/primitives/')) continue;
      const text = readFileSync(abs, 'utf8');
      for (const name of MOVED_NAMES) if (declarationHits(text, name)) hits.push(file + ' ' + name);
    }
    expect(hits).toEqual([]);
  });

  it('T6 pattern: declarations count, re-exports and plain variables do not', () => {
    expect(declarationHits('export function effectiveAreaHa(pw) {}', 'effectiveAreaHa')).toBe(1);
    expect(declarationHits('const snapDm = (q, s) => q * s;', 'snapDm')).toBe(1);
    expect(declarationHits("export { feedSnapshot } from './primitives/feed-dm.js';", 'feedSnapshot')).toBe(0);
    expect(declarationHits('const effectiveArea = 3;', 'effectiveAreaHa')).toBe(0);
  });

  it('T7: no NPK-1 / NPK-2 registry lookups outside primitives and dev-mode', () => {
    const hits = [];
    for (const { abs, file } of srcFiles()) {
      if (file.startsWith('src/calcs/primitives/') || file.startsWith('src/features/dev-mode/')) continue;
      const n = (readFileSync(abs, 'utf8').match(NPK_COPY_RE) || []).length;
      if (n) hits.push(file + ' ' + n);
    }
    expect(hits).toEqual([]);
  });

  it('T8: primitives import only primitives and the layering allow-list, and read no clock', () => {
    const bad = [];
    for (const { abs, file } of srcFiles()) {
      if (!file.startsWith('src/calcs/primitives/')) continue;
      const text = readFileSync(abs, 'utf8');
      for (const spec of importSpecs(text)) {
        const target = relative(ROOT, join(abs, '..', spec)).split('\\').join('/');
        if (!target.startsWith('src/calcs/primitives/') && !PRIMITIVE_IMPORT_ALLOW.includes(target)) bad.push(file + ' imports ' + target);
      }
      if (file === 'src/calcs/primitives/time.js') continue;
      for (const re of [/Date\.now\(/g, /new Date\(\s*\)/g, /getLocalTodayStr/g, /getTimezoneOffset/g]) {
        if (re.test(text)) bad.push(file + ' ' + re.source);
      }
    }
    expect(bad).toEqual([]);
  });
});
