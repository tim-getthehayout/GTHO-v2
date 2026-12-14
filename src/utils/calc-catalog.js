/**
 * @file OI-0297 P1 — read-only views of the calc registry (src/utils/calc-registry.js is the one
 * place a calc is described). Pure and store-free: shared by the Calculations screen, the connector
 * `calc_catalog` tool, scripts/gen-calc-index.mjs and the sync test. Nothing here reads farm data.
 */
import { getAllCalcs } from './calc-registry.js';

/** Id order humans expect: DMI-1, DMI-1a, DMI-2 … FED-9, FED-10 (digits compare as numbers). */
export function compareCalcIds(a, b) {
  return String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' });
}

/** The connector form a calc declares: 'tools' | 'folded' | 'planned', or null when it declares none. */
export function connectorKind(calc) {
  const c = calc?.connector;
  if (!c || typeof c !== 'object') return null;
  if (Array.isArray(c.tools)) return 'tools';
  if (typeof c.folded === 'string') return 'folded';
  if (typeof c.planned === 'string') return 'planned';
  return null;
}

/** One line for the spec index and the screen chip, e.g. "`paddock_readiness`", "folded", "planned (OI-0297 P3)". */
export function connectorLabel(calc) {
  const kind = connectorKind(calc);
  if (kind === 'tools') return calc.connector.tools.map((tool) => `\`${tool}\``).join(', ');
  if (kind === 'folded') return 'folded';
  if (kind === 'planned') return `planned (${calc.connector.planned})`;
  return 'missing';
}

/** All registered calcs, sorted category then id. */
export function sortedCalcs(calcs = getAllCalcs()) {
  return [...calcs].sort((a, b) => a.category.localeCompare(b.category) || compareCalcIds(a.name, b.name));
}

/**
 * The registry metadata of one calc without its function. JSON-safe: this is what the Calculations
 * screen shows and what `calc_catalog` returns.
 */
export function calcMetadata(calc) {
  const out = {
    id: calc.name,
    aliases: calc.aliases ?? [],
    title: calc.title ?? null,
    category: calc.category,
    description: calc.description,
    formula: calc.formula,
    inputs: (calc.inputs ?? []).map((i) => ({
      name: i.name, type: i.type, unit: i.unit,
      ...(i.notes ? { notes: i.notes } : {}),
      ...(i.configKey ? { config_key: i.configKey } : {}),
    })),
    output: calc.output ?? null,
    method: calc.method ?? [],
    source: calc.source ?? null,
    ruling: calc.ruling ?? null,
    spec_ref: calc.specRef ?? null,
    screens: calc.screens ?? [],
    connector: calc.connector ?? null,
    example: calc.example ?? null,
    notes: calc.notes ?? null,
    primitives: calc.primitives ?? [],
  };
  return JSON.parse(JSON.stringify(out));
}

/** Counts for the header line: total, readable through named tools, applied inside every read, planned. */
export function catalogCounts(calcs = getAllCalcs()) {
  const counts = { total: calcs.length, readable: 0, folded: 0, planned: 0, missing: 0 };
  for (const calc of calcs) {
    const kind = connectorKind(calc);
    if (kind === 'tools') counts.readable += 1;
    else if (kind === 'folded') counts.folded += 1;
    else if (kind === 'planned') counts.planned += 1;
    else counts.missing += 1;
  }
  return counts;
}

/**
 * Filter by exact id (or alias), category, and a free-text query over id, title, description and input names.
 * @param {object[]} calcs
 * @param {{ id?: string, category?: string, q?: string }} [filter]
 */
export function filterCalcs(calcs, { id, category, q } = {}) {
  const needle = typeof q === 'string' ? q.trim().toLowerCase() : '';
  return calcs.filter((calc) => {
    if (id && calc.name !== id && !(calc.aliases ?? []).includes(id)) return false;
    if (category && calc.category !== category) return false;
    if (needle) {
      const hay = [calc.name, ...(calc.aliases ?? []), calc.title, calc.description, ...(calc.inputs ?? []).map((i) => i.name)]
        .filter(Boolean).join('\n').toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

export const CALC_INDEX_START = '<!-- calc-index:start -->';
export const CALC_INDEX_END = '<!-- calc-index:end -->';

const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

/**
 * The spec §4.0 table, between (not including) the calc-index markers. One row per registered calc,
 * category then id; the Calc column shows the registry id (an alias is never an id).
 * @param {object[]} [calcs]
 * @returns {string}
 */
export function renderCalcIndex(calcs = getAllCalcs()) {
  const lines = ['| Calc | Category | Output unit | Assistant (connector) |', '|---|---|---|---|'];
  for (const calc of sortedCalcs(calcs)) {
    const unit = calc.output?.unit ? cell(calc.output.unit) : '—';
    lines.push(`| \`${cell(calc.name)}\` | ${cell(calc.category)} | ${unit} | ${connectorLabel(calc)} |`);
  }
  return lines.join('\n');
}

/** Replace the generated block of a spec text. Throws when the markers are missing or out of order. */
export function replaceCalcIndex(specText, calcs = getAllCalcs()) {
  const start = specText.indexOf(CALC_INDEX_START);
  const end = specText.indexOf(CALC_INDEX_END);
  if (start < 0 || end < start) throw new Error(`spec is missing ${CALC_INDEX_START} … ${CALC_INDEX_END}`);
  return `${specText.slice(0, start + CALC_INDEX_START.length)}\n${renderCalcIndex(calcs)}\n${specText.slice(end)}`;
}
