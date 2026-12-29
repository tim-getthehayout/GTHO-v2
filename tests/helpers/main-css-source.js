import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const STYLES_DIR = resolve(ROOT, 'src/styles');

export function readMainCssSource() {
  const raw = readFileSync(resolve(STYLES_DIR, 'main.css'), 'utf8');
  return raw.replace(/^@import "\.\/([^"]+\.css)";\r?\n?/gm, (_, file) => readFileSync(resolve(STYLES_DIR, file), 'utf8'));
}
