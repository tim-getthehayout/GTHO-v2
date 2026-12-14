/**
 * @file OI-0297 P1 — the sync gate. The calc registry (src/utils/calc-registry.js) is the one place a
 * calc is described; this fails when the registry, the spec (V2_CALCULATION_SPEC.md §4), the connector's
 * named reads and `calc_catalog` stop agreeing. Brief: session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md §5.
 *
 * To fix a failure in check 2, run `node scripts/gen-calc-index.mjs` and commit the spec block it rewrites.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import '../../src/calcs/register-all.js';
import { getAllCalcs, getCalcByName } from '../../src/utils/calc-registry.js';
import {
  CALC_INDEX_START, CALC_INDEX_END, renderCalcIndex, connectorKind, calcMetadata,
} from '../../src/utils/calc-catalog.js';
import { CALC_IDS, NAMED_READ_NAMES } from '../../src/features/connector/server/named-reads.js';
import { PRIMITIVE_IDS, primitiveIdsOfModule } from '../../src/calcs/primitives/index.js';
import { runToolCall } from '../../src/features/connector/server/tools.js';

const ROOT = process.cwd();
const SPEC = readFileSync(resolve(ROOT, 'V2_CALCULATION_SPEC.md'), 'utf8');
const calcs = getAllCalcs();
const ids = calcs.map((c) => c.name);

/** `**ID: Title**` headings in §4.1–§4.13 (not §4.0, §4.P, §4.U), with the §4.n they sit under. */
function specHeadings() {
  const found = [];
  let section = null;
  for (const line of SPEC.split('\n')) {
    const sec = /^### (4\.(\d+)) /.exec(line);
    if (sec) { section = Number(sec[2]) >= 1 ? sec[1] : null; continue; }
    if (/^##? /.test(line) || /^### /.test(line)) { section = null; continue; }
    const head = /^\*\*([^:*]+): /.exec(line);
    if (section && head) found.push({ id: head[1].trim(), section });
  }
  return found;
}

function* jsFiles(dir) {
  for (const name of readdirSync(dir)) {
    const full = resolve(dir, name);
    if (statSync(full).isDirectory()) yield* jsFiles(full);
    else if (name.endsWith('.js')) yield full;
  }
}

/**
 * Check 7 time rule: date-only calcs whose hand-rolled date math OI-0310 B moves onto
 * primitives/time.js (gate allowlist T1/T2/T9). They gain a time.* id when they move.
 */
const TIME_RULE_PENDING_B = {
  'ANI-3': 'weaning date via Date setters (T2/T9 allowlist, OI-0310 B)',
  'FED-2': 'cutoff date compare via new Date (date-only, OI-0310 B)',
  'FOR-6': 'daysSinceClose via ms-per-day (T1 allowlist, OI-0310 B)',
  'REC-1': 'localCalendarDate via device getters (T9 allowlist, OI-0310 B)',
};

describe('calc catalog sync (OI-0297 §5 checks 1–6)', () => {
  it('1. registry ids equal the spec §4.1–§4.13 headings (an alias resolves to its id)', () => {
    const headings = specHeadings();
    const headingIds = headings.map((h) => getCalcByName(h.id)?.name ?? `UNREGISTERED:${h.id}`);
    expect(new Set(headingIds).size, 'a calc has two headings').toBe(headingIds.length);
    const missingInSpec = ids.filter((id) => !headingIds.includes(id));
    const missingInRegistry = headingIds.filter((id) => !ids.includes(id));
    expect({ missingInSpec, missingInRegistry }).toEqual({ missingInSpec: [], missingInRegistry: [] });
  });

  it('2. the generated §4.0 block equals the script output (a stale index fails)', () => {
    const start = SPEC.indexOf(CALC_INDEX_START);
    const end = SPEC.indexOf(CALC_INDEX_END);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = SPEC.slice(start + CALC_INDEX_START.length, end).trim();
    expect(block, 'run: node scripts/gen-calc-index.mjs').toBe(renderCalcIndex(calcs));
  });

  it('3. every calc has the §5 metadata, valid in form', () => {
    const problems = [];
    for (const c of calcs) {
      const need = (cond, what) => { if (!cond) problems.push(`${c.name}: ${what}`); };
      need(typeof c.title === 'string' && c.title.trim(), 'title');
      need(typeof c.formula === 'string' && c.formula.trim(), 'formula');
      need(typeof c.description === 'string' && c.description.trim(), 'description');
      need(Array.isArray(c.inputs) && c.inputs.every((i) => i.name && i.type && typeof i.unit === 'string' && i.unit.trim()), 'inputs[].unit');
      need(c.output && typeof c.output.type === 'string' && typeof c.output.unit === 'string' && c.output.unit.trim(), 'output.unit');
      need(typeof c.source === 'string' && c.source.trim(), 'source');
      need(c.source === 'GTHO rule' ? typeof c.ruling === 'string' && c.ruling.trim() : c.ruling === undefined || typeof c.ruling === 'string', 'ruling (required when source is "GTHO rule", optional when the source is external)');
      need(/^V2_CALCULATION_SPEC\.md §4\.\d+$/.test(c.specRef ?? ''), 'specRef (V2_CALCULATION_SPEC.md §4.n)');
      need(c.example && c.example.inputs && 'output' in c.example, 'example');
      need(connectorKind(c), 'connector (tools | folded | planned)');
      need(!c.screens || (Array.isArray(c.screens) && c.screens.every((s) => typeof s === 'string')), 'screens');
      need(!c.aliases || (Array.isArray(c.aliases) && c.aliases.every((s) => typeof s === 'string')), 'aliases');
    }
    expect(problems).toEqual([]);
  });

  it('3b. specRef names the §4.n section the calc\'s heading is in', () => {
    const where = new Map(specHeadings().map((h) => [getCalcByName(h.id)?.name, h.section]));
    const wrong = calcs.filter((c) => `V2_CALCULATION_SPEC.md §${where.get(c.name)}` !== c.specRef).map((c) => `${c.name}: ${c.specRef} vs §${where.get(c.name)}`);
    expect(wrong).toEqual([]);
  });

  it('3c. `planned` names OI-0297 and a phase, and is allowed only while OI-0297 is open', () => {
    const planned = calcs.filter((c) => connectorKind(c) === 'planned');
    for (const c of planned) expect(c.connector.planned, c.name).toMatch(/^OI-0297 P[2-4]$/);
    const row = readFileSync(resolve(ROOT, 'OPEN_ITEMS.md'), 'utf8').split('\n').find((l) => l.startsWith('| OI-0297 |'));
    expect(row, 'OI-0297 row in OPEN_ITEMS.md').toBeTruthy();
    const closed = /\|\s*\*\*(DONE|SHIPPED|CLOSED)\b/.test(row);
    if (closed) expect(planned.map((c) => c.name), 'OI-0297 is closed: no `planned` may remain').toEqual([]);
  });

  it('4. named-read CALC_IDS ⊆ registry, and registry `connector.tools` ⇄ CALC_IDS agree both ways', () => {
    expect(Object.keys(CALC_IDS).sort()).toEqual([...NAMED_READ_NAMES].sort());
    for (const [tool, list] of Object.entries(CALC_IDS)) {
      for (const id of list) expect(ids, `${tool} declares ${id}`).toContain(id);
    }
    for (const c of calcs) {
      if (connectorKind(c) !== 'tools') continue;
      expect(c.connector.tools.length, c.name).toBeGreaterThan(0);
      for (const tool of c.connector.tools) {
        expect(NAMED_READ_NAMES, `${c.name} names tool ${tool}`).toContain(tool);
        expect(CALC_IDS[tool], `${tool} must list ${c.name}`).toContain(c.name);
      }
    }
    for (const [tool, list] of Object.entries(CALC_IDS)) {
      for (const id of list) {
        const calc = getCalcByName(id);
        expect(calc.connector?.tools ?? [], `${id} is computed by ${tool}: its registry connector.tools must name it`).toContain(tool);
      }
    }
  });

  it('5. calc_catalog returns exactly the registry ids (and the same metadata the screen shows)', async () => {
    const db = {
      actorUserId: '00000000-0000-4000-8000-000000000066',
      async rpc(name) {
        return name === 'connector_begin_call' ? {
          call_id: '00000000-0000-4000-8000-000000000077', allowed: true, refusal: null,
          farm: { operation_id: '00000000-0000-4000-8000-000000100001', operation_name: 'Test Farm', farms: [] },
          connection: { id: '00000000-0000-4000-8000-000000000090', kind: 'farm_assistant', label: 'A', client: 'grok_bot', access_level: 'look_only' },
          onboarding_session: null, schema_version: 64,
        } : null;
      },
      async select() { throw new Error('no farm rows'); },
    };
    const got = [];
    const metadata = [];
    let cursor;
    do {
      const out = await runToolCall({ name: 'calc_catalog', args: { intent: 'sync test', page_size: 25, ...(cursor ? { cursor } : {}) }, db });
      expect(out.isError).toBe(false);
      got.push(...out.envelope.result.calc_ids);
      metadata.push(...out.envelope.result.calcs);
      cursor = out.envelope.result.next_cursor;
    } while (cursor);
    expect([...got].sort()).toEqual([...ids].sort());
    expect(metadata).toEqual(got.map((id) => calcMetadata(getCalcByName(id))));
  });

  it('6. registerCalc is called only under src/calcs/ or src/features/**/calcs/, and register-all imports every such file', () => {
    const allowed = (rel) => rel.startsWith(`src${sep}calcs${sep}`) || /^src[\\/]features[\\/].*[\\/]calcs[\\/]/.test(rel);
    const callers = [];
    for (const file of jsFiles(resolve(ROOT, 'src'))) {
      const rel = relative(ROOT, file);
      if (rel === `src${sep}utils${sep}calc-registry.js`) continue;
      if (/^\s*registerCalc\(/m.test(readFileSync(file, 'utf8'))) callers.push(rel);
    }
    expect(callers.filter((rel) => !allowed(rel)), 'registerCalc outside src/calcs').toEqual([]);
    // Resolve each import specifier against src/calcs/, so the match is by full path, not by file name:
    // a future src/features/**/calcs/x.js is '../features/.../calcs/x.js' and cannot be confused with src/calcs/x.js.
    const registerAll = readFileSync(resolve(ROOT, 'src/calcs/register-all.js'), 'utf8');
    const imported = new Set([...registerAll.matchAll(/^import\s+'([^']+)';/gm)]
      .map((m) => relative(ROOT, resolve(ROOT, 'src/calcs', m[1])).split(sep).join('/')));
    const notImported = callers.filter((rel) => !imported.has(rel.split(sep).join('/')));
    expect(notImported, 'add these to src/calcs/register-all.js').toEqual([]);
  });

  it('7. primitives: every id exists; each file lists an id of every primitive module it imports; date/HH:MM inputs list a time.* or windows.* id', () => {
    const calcFile = new Map();
    for (const file of jsFiles(resolve(ROOT, 'src'))) {
      const rel = relative(ROOT, file).split(sep).join('/');
      if (rel === 'src/utils/calc-registry.js') continue;
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/registerCalc\(\{\s*name:\s*'([^']+)'/g)) calcFile.set(m[1], { rel, text, abs: file });
    }
    const bad = [];
    const byFile = new Map();
    for (const calc of getAllCalcs()) {
      const ids = calc.primitives ?? [];
      for (const id of ids) if (!PRIMITIVE_IDS.includes(id)) bad.push(calc.name + ' lists unknown ' + id);
      const timed = (calc.inputs || []).some((i) => i.type === 'date' || (i.type === 'text' && i.unit === 'HH:MM'));
      if (timed && !TIME_RULE_PENDING_B[calc.name] && !ids.some((id) => id.startsWith('time.') || id.startsWith('windows.'))) bad.push(calc.name + ' has a date/HH:MM input but no time.* / windows.* id');
      const where = calcFile.get(calc.name);
      expect(where, calc.name + ' registration not found').toBeTruthy();
      if (!byFile.has(where.rel)) byFile.set(where.rel, { ...where, ids: new Set() });
      for (const id of ids) byFile.get(where.rel).ids.add(id);
    }
    for (const { rel, text, abs, ids } of byFile.values()) {
      const mods = new Set();
      for (const m of text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
        const target = relative(ROOT, resolve(abs, '..', m[1])).split(sep).join('/');
        if (target.startsWith('src/calcs/primitives/')) mods.add(target.slice('src/calcs/primitives/'.length));
      }
      for (const mod of mods) {
        const modIds = primitiveIdsOfModule(mod);
        if (modIds.length && !modIds.some((id) => ids.has(id))) bad.push(rel + ' imports ' + mod + ' but lists none of ' + modIds.join(', '));
      }
    }
    expect(bad).toEqual([]);
  });

  it('7a. TIME_RULE_PENDING_B has no stale entry: each still has a date/HH:MM input and no time.* / windows.* anchor', () => {
    const stale = [];
    for (const name of Object.keys(TIME_RULE_PENDING_B)) {
      const calc = getCalcByName(name);
      if (!calc) { stale.push(name + ' is not registered'); continue; }
      const timed = (calc.inputs || []).some((i) => i.type === 'date' || (i.type === 'text' && i.unit === 'HH:MM'));
      const anchored = (calc.primitives ?? []).some((id) => id.startsWith('time.') || id.startsWith('windows.'));
      if (!timed) stale.push(name + ' has no date/HH:MM input any more');
      if (anchored) stale.push(name + ' now has a real time anchor: delete it from TIME_RULE_PENDING_B');
    }
    expect(stale).toEqual([]);
    expect(Object.keys(TIME_RULE_PENDING_B).sort()).toEqual(['ANI-3', 'FED-2', 'FOR-6', 'REC-1']);
  });

  it('7b. calcMetadata returns primitives (default []) and calc_catalog carries them', () => {
    for (const calc of getAllCalcs()) expect(calcMetadata(calc).primitives).toEqual(calc.primitives ?? []);
    expect(calcMetadata(getCalcByName('NPK-1')).primitives).toEqual(['npk.deposition', 'rates.excretion']);
  });

  it('R5, R7, R9, R10: the Design ruling fixes are in the registry', () => {
    expect(getCalcByName('FOR-3').output.type).toBe('number');
    expect(getCalcByName('FOR-3').formula).toContain('round2');
    expect(getCalcByName('FOR-4').specRef).toBe('V2_CALCULATION_SPEC.md §4.3');
    expect(getCalcByName('Lactation status').name).toBe('ANI-LAC');
    expect(getCalcByName('ANI-LAC').aliases).toContain('Lactation status');
    expect(getCalcByName('FED-24').output.unit).toBe('flag');
  });

  it('R11: source is the external basis or "GTHO rule"; the decision trail is in ruling, never in source', () => {
    for (const c of calcs) {
      expect(c.source, c.name).not.toMatch(/(session_briefs|\bTim t\d|\bOI-\d{4}|\.md\b)/);
      if (c.source === 'GTHO rule') expect(c.ruling, c.name).toBeTruthy();
    }
  });
});
