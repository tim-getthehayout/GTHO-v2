import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ANIMALS_DIR = 'src/features/animals';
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

function collectJsFiles(absDir, out) {
  if (!existsSync(absDir)) return;
  for (const name of readdirSync(absDir)) {
    const abs = join(absDir, name);
    const st = statSync(abs);
    if (st.isDirectory()) collectJsFiles(abs, out);
    else if (st.isFile() && name.endsWith('.js')) out.push(abs);
  }
}

export function readAnimalsSplitFiles() {
  const root = process.cwd();
  const files = [];
  const indexAbs = join(root, ANIMALS_DIR, 'index.js');
  files.push({
    path: 'src/features/animals/index.js',
    content: readFileSync(indexAbs, 'utf8'),
  });
  for (const folder of SPLIT_FOLDERS) {
    const found = [];
    collectJsFiles(join(root, ANIMALS_DIR, folder), found);
    found.sort();
    for (const abs of found) {
      files.push({
        path: relative(root, abs).split('\\').join('/'),
        content: readFileSync(abs, 'utf8'),
      });
    }
  }
  return files;
}

export function readAnimalsSplitSource() {
  return readAnimalsSplitFiles().map(f => f.content).join('\n');
}
