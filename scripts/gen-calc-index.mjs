#!/usr/bin/env node
/**
 * @file OI-0297 P1 — regenerates the §4.0 registry index in V2_CALCULATION_SPEC.md from the calc
 * registry. Only the text between `<!-- calc-index:start -->` and `<!-- calc-index:end -->` changes.
 *
 *   node scripts/gen-calc-index.mjs          rewrite the block
 *   node scripts/gen-calc-index.mjs --check  exit 1 (no write) when the block is stale
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import '../src/calcs/register-all.js';
import { replaceCalcIndex } from '../src/utils/calc-catalog.js';

const SPEC = fileURLToPath(new URL('../V2_CALCULATION_SPEC.md', import.meta.url));
const current = readFileSync(SPEC, 'utf8');
const next = replaceCalcIndex(current);

if (process.argv.includes('--check')) {
  if (next !== current) {
    console.error('V2_CALCULATION_SPEC.md §4.0 is stale. Run: node scripts/gen-calc-index.mjs');
    process.exit(1);
  }
  console.log('§4.0 registry index is up to date.');
} else if (next === current) {
  console.log('§4.0 registry index already up to date.');
} else {
  writeFileSync(SPEC, next);
  console.log('Rewrote the §4.0 registry index block in V2_CALCULATION_SPEC.md.');
}
