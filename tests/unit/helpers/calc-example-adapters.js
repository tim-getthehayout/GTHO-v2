/**
 * @file OI-0297 P1 — runs a registered calc against its registry `example`. Examples are JSON, so
 * a calc whose function takes positional arguments, a Map or a function gets an adapter here that
 * rebuilds the real arguments from the example's named inputs; `plain()` turns a Map or Set result
 * into JSON so it can be compared with `example.output` (a subset of the result: toMatchObject).
 */

import { getCalcByName } from '../../../src/utils/calc-registry.js';

const asMap = (obj) => new Map(Object.entries(obj ?? {}));
const constant = (kg) => () => kg;

/** id → (fn, inputs) for calcs that are not `fn(inputs)` with a plain-object argument. */
export const ADAPTERS = {
  'FED-24': (fn, i) => fn(i.batch, i.ceiling),
  'FED-17': (fn, i) => fn(i.main, i.dmKg),
  'MAP-1': (fn, i) => fn(i.locations, i.ctx, i.window),
  'MAP-2': (fn, i) => fn(i.locations, i.ctx),
  'MAP-3': (fn, i) => fn(i.locations, i.ctx),
  'MAP-4': (fn, i) => fn(i.locations, i.ctx),
  'FED-9': (fn, i) => fn({ ...i, fedByDate: asMap(i.fedByDate) }),
  'FED-11': (fn, i) => fn({ ...i, eatenByDate: asMap(i.eatenByDate), fedByDate: asMap(i.fedByDate) }),
  'FED-12': (fn, i) => fn({
    ...i, appFedByDate: asMap(i.appFedByDate), eatenByDate: asMap(i.eatenByDate), needByDate: i.needByDate ? asMap(i.needByDate) : null,
  }),
  'FED-15': (fn, i) => fn({ ...i, needForDate: constant(i.needKgPerDay) }),
  'FED-16': (fn, i) => fn({ ...i, needForDate: constant(i.needKgPerDay) }),
  'FED-18': (fn, i) => fn({ ...i, needForDate: constant(i.needKgPerDay) }),
  'FED-22': (fn, i) => fn({ ...i, receipts: asMap(i.receipts) }),
  // FED-25 takes the DMI-8 and FOR-4 functions, which JSON example inputs cannot carry.
  'FED-25': (fn, i) => fn({ ...i, dmi8Fn: getCalcByName('DMI-8').fn, for4Fn: getCalcByName('FOR-4').fn }),
};

/** Call the calc's function the way its example describes. */
export function runExample(calc) {
  const adapt = ADAPTERS[calc.name] ?? ((fn, inputs) => fn(inputs));
  return adapt(calc.fn, structuredClone(calc.example.inputs));
}

/** JSON view of a result: Map → object, Set → array, NaN/Infinity → null, undefined keys dropped. */
export function plain(value) {
  return JSON.parse(JSON.stringify(value, (_key, v) => {
    if (v instanceof Map) return Object.fromEntries(v);
    if (v instanceof Set) return [...v];
    if (typeof v === 'number' && !Number.isFinite(v)) return null;
    return v;
  }));
}

const decimals = (n) => (String(n).split('.')[1] ?? '').length;

/**
 * Differences between a calc's real result and the `example.output` it documents. The example is a
 * subset: every key it lists must match; keys it leaves out are ignored. A number matches when the
 * result, rounded to the example's own number of decimals, equals it (the example may be rounded).
 * Arrays must have the same length. Returns [] when they agree.
 */
export function exampleMismatches(actual, expected, path = 'output') {
  if (expected === null || typeof expected !== 'object') {
    if (typeof expected === 'number' && typeof actual === 'number') {
      const rounded = Number(actual.toFixed(decimals(expected)));
      return rounded === expected ? [] : [`${path}: example ${expected}, real ${actual}`];
    }
    return actual === expected ? [] : [`${path}: example ${JSON.stringify(expected)}, real ${JSON.stringify(actual)}`];
  }
  if (actual === null || typeof actual !== 'object') return [`${path}: example is an object, real is ${JSON.stringify(actual)}`];
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return [`${path}: example has ${expected.length} items, real ${Array.isArray(actual) ? actual.length : 'is not a list'}`];
    return expected.flatMap((item, i) => exampleMismatches(actual[i], item, `${path}[${i}]`));
  }
  return Object.keys(expected).flatMap((key) => (key in actual
    ? exampleMismatches(actual[key], expected[key], `${path}.${key}`)
    : [`${path}.${key}: missing in the real result`]));
}
