/**
 * @file OI-0297 P1 — every registered calc's `example` is real: running the function on
 * `example.inputs` gives `example.output` (a subset, numbers rounded to the example's own decimals).
 * The example is what the Calculations screen and the `calc_catalog` tool show, so it must not drift.
 */
import { describe, it, expect } from 'vitest';
import '../../src/calcs/register-all.js';
import { getAllCalcs } from '../../src/utils/calc-registry.js';
import { runExample, plain, exampleMismatches } from './helpers/calc-example-adapters.js';

const calcs = [...getAllCalcs()].sort((a, b) => a.name.localeCompare(b.name));

describe('calc registry examples', () => {
  it('registers 66 calcs, every one with an example', () => {
    expect(calcs).toHaveLength(66);
    expect(calcs.filter((c) => !c.example?.inputs || !('output' in c.example)).map((c) => c.name)).toEqual([]);
  });

  it.each(calcs.map((c) => [c.name, c]))('%s: example output matches the function', (_name, calc) => {
    const actual = plain(runExample(calc));
    expect(exampleMismatches(actual, plain(calc.example.output))).toEqual([]);
  });

  it('example inputs are JSON (no Map, Set, function or Date)', () => {
    for (const calc of calcs) {
      expect(JSON.parse(JSON.stringify(calc.example.inputs)), calc.name).toEqual(calc.example.inputs);
    }
  });

  it('the example helper flags a drifted number and a missing key', () => {
    expect(exampleMismatches({ a: 1.234 }, { a: 1.23 })).toEqual([]);
    expect(exampleMismatches({ a: 1.236 }, { a: 1.23 })).toHaveLength(1);
    expect(exampleMismatches({ a: 1 }, { b: 1 })).toHaveLength(1);
  });
});
