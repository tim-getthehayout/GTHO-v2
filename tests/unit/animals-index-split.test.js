/**
 * @file Animals index.js split guards (PR 1).
 * Modeled on tests/unit/refactor-486.test.js and brief §5.
 */
import { describe, it, expect } from 'vitest';
import { Linter } from 'eslint';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { readAnimalsSplitFiles } from '../helpers/animals-split-source.js';
import * as AnimalsIndex from '../../src/features/animals/index.js';

const ROOT = process.cwd();
const INDEX_REL = 'src/features/animals/index.js';
const INDEX_ABS = resolve(ROOT, INDEX_REL);
const SPLIT_FOLDERS = [
  'state',
  'screen',
  'filters',
  'list',
  'groups',
  'managers',
  'weights',
  'reproduction',
  'forms',
  'detail',
];
const MODULE_LETS = [
  'unsubs',
  'selectedGroupIds',
  'cullsSelected',
  'selectedSpecies',
  'selectedClassIds',
  'selectedStatuses',
  'missingWeightFilter',
  'searchQuery',
  'showArchivedGroups',
  'showArchivedAnimals',
  'sortColumn',
  'sortAsc',
  'groupSheet',
  'classSheet',
  'animalSheet',
];
const PUBLIC_EXPORTS = [
  'findAnimalChildRecords',
  'openAnimalSheet',
  'openClassesManager',
  'openGroupSheet',
  'renderAnimalsScreen',
];
const ALLOWED_INTERNAL = {
  'src/features/animals/state/animals-state.js': [],
  'src/features/animals/groups/group-sheet.js': [],
  'src/features/animals/groups/split-group-sheet.js': [],
  'src/features/animals/managers/classes-manager.js': [],
  'src/features/animals/managers/treatments-manager.js': [],
  'src/features/animals/managers/ai-sires-manager.js': [],
  'src/features/animals/weights/group-weights-sheet.js': [],
  'src/features/animals/reproduction/preg-check-settings-dialog.js': [],
  'src/features/animals/detail/animal-removal.js': [
    'src/features/animals/state/animals-state.js',
  ],
  'src/features/animals/forms/save-animal.js': [
    'src/features/animals/state/animals-state.js',
  ],
  'src/features/animals/forms/animal-identity-fields.js': [
    'src/features/animals/state/animals-state.js',
  ],
  'src/features/animals/forms/animal-weight-fields.js': [
    'src/features/animals/state/animals-state.js',
  ],
  'src/features/animals/forms/animal-dam-fields.js': [
    'src/features/animals/state/animals-state.js',
  ],
  'src/features/animals/forms/animal-sire-fields.js': [
    'src/features/animals/managers/ai-sires-manager.js',
  ],
  'src/features/animals/detail/animal-detail-sections.js': [
    'src/features/animals/state/animals-state.js',
  ],
  'src/features/animals/forms/animal-sheet.js': [
    'src/features/animals/state/animals-state.js',
    'src/features/animals/detail/animal-removal.js',
    'src/features/animals/forms/save-animal.js',
    'src/features/animals/forms/animal-identity-fields.js',
    'src/features/animals/forms/animal-weight-fields.js',
    'src/features/animals/forms/animal-dam-fields.js',
    'src/features/animals/forms/animal-sire-fields.js',
    'src/features/animals/detail/animal-detail-sections.js',
  ],
  'src/features/animals/filters/animal-filter-pipeline.js': [
    'src/features/animals/state/animals-state.js',
  ],
  'src/features/animals/screen/animals-actions-bar.js': [
    'src/features/animals/state/animals-state.js',
    'src/features/animals/managers/classes-manager.js',
    'src/features/animals/managers/treatments-manager.js',
    'src/features/animals/managers/ai-sires-manager.js',
    'src/features/animals/weights/group-weights-sheet.js',
    'src/features/animals/forms/animal-sheet.js',
    'src/features/animals/reproduction/preg-check-settings-dialog.js',
  ],
  'src/features/animals/groups/groups-list.js': [
    'src/features/animals/state/animals-state.js',
    'src/features/animals/groups/group-sheet.js',
  ],
  'src/features/animals/list/animal-list.js': [
    'src/features/animals/state/animals-state.js',
    'src/features/animals/forms/animal-sheet.js',
  ],
  'src/features/animals/filters/animal-filter-header.js': [
    'src/features/animals/state/animals-state.js',
    'src/features/animals/groups/group-sheet.js',
    'src/features/animals/groups/split-group-sheet.js',
  ],
  'src/features/animals/screen/animals-screen.js': [
    'src/features/animals/state/animals-state.js',
    'src/features/animals/filters/animal-filter-pipeline.js',
    'src/features/animals/screen/animals-actions-bar.js',
    'src/features/animals/groups/groups-list.js',
    'src/features/animals/list/animal-list.js',
    'src/features/animals/filters/animal-filter-header.js',
  ],
  'src/features/animals/index.js': [
    'src/features/animals/screen/animals-screen.js',
    'src/features/animals/groups/group-sheet.js',
    'src/features/animals/managers/classes-manager.js',
    'src/features/animals/forms/animal-sheet.js',
    'src/features/animals/detail/animal-removal.js',
  ],
};
const MODULE_LET_OWNERS = {
  unsubs: 'src/features/animals/state/animals-state.js',
  selectedGroupIds: 'src/features/animals/state/animals-state.js',
  cullsSelected: 'src/features/animals/state/animals-state.js',
  selectedSpecies: 'src/features/animals/state/animals-state.js',
  selectedClassIds: 'src/features/animals/state/animals-state.js',
  selectedStatuses: 'src/features/animals/state/animals-state.js',
  missingWeightFilter: 'src/features/animals/state/animals-state.js',
  searchQuery: 'src/features/animals/state/animals-state.js',
  showArchivedGroups: 'src/features/animals/state/animals-state.js',
  showArchivedAnimals: 'src/features/animals/state/animals-state.js',
  sortColumn: 'src/features/animals/state/animals-state.js',
  sortAsc: 'src/features/animals/state/animals-state.js',
  groupSheet: 'src/features/animals/groups/group-sheet.js',
  classSheet: 'src/features/animals/managers/classes-manager.js',
  animalSheet: 'src/features/animals/state/animals-state.js',
};
const IMPLEMENTATION_EXPORTS = [
  ['src/features/animals/screen/animals-screen.js', 'renderAnimalsScreen'],
  ['src/features/animals/groups/group-sheet.js', 'openGroupSheet'],
  ['src/features/animals/managers/classes-manager.js', 'openClassesManager'],
  ['src/features/animals/detail/animal-removal.js', 'findAnimalChildRecords'],
  ['src/features/animals/forms/animal-sheet.js', 'openAnimalSheet'],
];

const linter = new Linter({ configType: 'flat' });

export function importSpecifiers(text) {
  const specifiers = [];
  const take = n => {
    if (n.source && n.source.type === 'Literal') specifiers.push(n.source.value);
  };
  const messages = linter.verify(text, [{
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    plugins: { local: { rules: { collect: { create() {
      return {
        ImportDeclaration: take,
        ExportNamedDeclaration: take,
        ExportAllDeclaration: take,
        ImportExpression: take,
      };
    } } } } },
    rules: { 'local/collect': 'error' },
  }]);
  if (messages.some(m => m.fatal)) throw new Error(messages.map(m => m.message).join('\n'));
  return specifiers;
}

function toRel(abs) {
  return relative(ROOT, abs).split('\\').join('/');
}

function lineCount(text) {
  if (text.length === 0) return 0;
  const n = text.split('\n').length;
  return text.endsWith('\n') ? n - 1 : n;
}

function resolveRelative(fromAbs, spec) {
  const stripped = spec.split('?')[0];
  const base = resolve(dirname(fromAbs), stripped);
  const candidates = [base, `${base}.js`, join(base, 'index.js')];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function listSplitModules() {
  const files = [];
  for (const folder of SPLIT_FOLDERS) {
    const dir = resolve(ROOT, 'src/features/animals', folder);
    if (!existsSync(dir)) continue;
    const walk = (absDir) => {
      for (const name of readdirSync(absDir)) {
        const abs = join(absDir, name);
        const st = statSync(abs);
        if (st.isDirectory()) walk(abs);
        else if (st.isFile() && name.endsWith('.js')) files.push(abs);
      }
    };
    walk(dir);
  }
  files.sort();
  return files;
}

function isUnderSrc(abs) {
  const rel = toRel(abs);
  return rel === 'src' || rel.startsWith('src/');
}

function buildGraph(entryAbsList) {
  const graph = new Map();
  const unresolved = [];
  const queue = [...entryAbsList];
  const seen = new Set();
  while (queue.length) {
    const abs = queue.pop();
    if (seen.has(abs)) continue;
    seen.add(abs);
    const text = readFileSync(abs, 'utf8');
    const deps = [];
    for (const spec of importSpecifiers(text)) {
      if (!spec.startsWith('.')) continue;
      const resolved = resolveRelative(abs, spec);
      if (!resolved) {
        unresolved.push(`${toRel(abs)} -> ${spec}`);
        continue;
      }
      if (!isUnderSrc(resolved)) continue;
      deps.push(resolved);
      if (!seen.has(resolved)) queue.push(resolved);
    }
    graph.set(abs, deps);
  }
  return { graph, unresolved };
}

function findWatchedCycles(graph, watched) {
  const cycles = [];
  const visiting = new Set();
  const visited = new Set();
  const stack = [];

  const visit = (node) => {
    if (visiting.has(node)) {
      const start = stack.indexOf(node);
      const cycle = stack.slice(start).concat(node);
      if (cycle.some(n => watched.has(n))) {
        cycles.push(cycle.map(toRel).join(' -> '));
      }
      return;
    }
    if (visited.has(node)) return;
    visiting.add(node);
    stack.push(node);
    for (const dep of graph.get(node) || []) visit(dep);
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  };

  for (const node of graph.keys()) visit(node);
  return cycles;
}

describe('animals index.js split', () => {
  it('resolves every relative import in the local src graph', () => {
    const entries = [INDEX_ABS, ...listSplitModules()];
    const { unresolved } = buildGraph(entries);
    expect(unresolved).toEqual([]);
  });

  it('has no import cycle that includes animals/index.js or a split module', () => {
    const splitAbs = listSplitModules();
    const watched = new Set([INDEX_ABS, ...splitAbs]);
    const { graph } = buildGraph([INDEX_ABS, ...splitAbs]);
    const cycles = findWatchedCycles(graph, watched);
    expect(cycles).toEqual([]);
  });

  it('keeps split modules from importing animals/index.js and honors §3.0 internal edges', () => {
    const splitAbs = listSplitModules();
    const splitRels = new Set(splitAbs.map(toRel));
    splitRels.add(INDEX_REL);
    const badIndex = [];
    const badEdges = [];
    for (const abs of splitAbs) {
      const rel = toRel(abs);
      const allowed = new Set(ALLOWED_INTERNAL[rel] || []);
      const text = readFileSync(abs, 'utf8');
      for (const spec of importSpecifiers(text)) {
        if (!spec.startsWith('.')) continue;
        const resolved = resolveRelative(abs, spec);
        if (!resolved) continue;
        const dest = toRel(resolved);
        if (dest === INDEX_REL) badIndex.push(`${rel} -> ${dest}`);
        if (splitRels.has(dest) && dest !== INDEX_REL && !allowed.has(dest)) {
          badEdges.push(`${rel} -> ${dest}`);
        }
      }
    }
    expect(badIndex).toEqual([]);
    expect(badEdges).toEqual([]);
  });

  it('keeps exactly the five public exports', async () => {
    expect(Object.keys(AnimalsIndex).sort()).toEqual(PUBLIC_EXPORTS);
    for (const [rel, name] of IMPLEMENTATION_EXPORTS) {
      const abs = resolve(ROOT, rel);
      if (!existsSync(abs)) continue;
      const impl = await import(abs);
      expect(AnimalsIndex[name]).toBe(impl[name]);
    }
  });

  it('declares each of the 15 module-level let variables exactly once', () => {
    const owners = {};
    for (const name of MODULE_LETS) owners[name] = [];
    for (const file of readAnimalsSplitFiles()) {
      for (const m of file.content.matchAll(/^(?:export )?let (\w+)/gm)) {
        if (owners[m[1]]) owners[m[1]].push(file.path);
      }
    }
    for (const name of MODULE_LETS) {
      expect(owners[name], name).toHaveLength(1);
      expect(owners[name][0], name).toBe(MODULE_LET_OWNERS[name]);
    }
  });

  it('keeps split modules and index.js at or under 500 lines', () => {
    const over = [];
    for (const abs of listSplitModules()) {
      const rel = toRel(abs);
      const lines = lineCount(readFileSync(abs, 'utf8'));
      if (lines > 500) over.push(`${rel}: ${lines}`);
    }
    const indexLines = lineCount(readFileSync(INDEX_ABS, 'utf8'));
    if (indexLines > 500) over.push(`${INDEX_REL}: ${indexLines}`);
    expect(over).toEqual([]);
  });
});
