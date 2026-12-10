/** @file Calculation registry — metadata-driven formula registration. See V2_CALCULATION_SPEC.md §1. */

/** @type {Map<string, object>} */
const registry = new Map();
/** Old ids still resolved by getCalcByName (OI-0297 R9: 'Lactation status' → 'ANI-LAC'). @type {Map<string, string>} */
const aliasIndex = new Map();

/** Allowed `connector` forms (OI-0297 §5): named reads, applied inside every read, or planned. */
const CONNECTOR_PLANNED = /^OI-\d{4} P\d+$/;

/**
 * Validate the optional `connector` metadata. Completeness (every calc has one) is the sync test's job;
 * a present value must be exactly one of the three forms.
 * @param {string} name
 * @param {*} connector
 */
function checkConnector(name, connector) {
  if (connector === undefined) return;
  const forms = connector && typeof connector === 'object' ? Object.keys(connector) : [];
  const bad = () => new Error(`registerCalc: '${name}' connector must be exactly one of { tools: string[] }, { folded: string }, { planned: 'OI-NNNN Pn' }`);
  if (forms.length !== 1) throw bad();
  const [form] = forms;
  const value = connector[form];
  if (form === 'tools' && Array.isArray(value) && value.length > 0 && value.every((x) => typeof x === 'string' && x)) return;
  if (form === 'folded' && typeof value === 'string' && value.trim()) return;
  if (form === 'planned' && typeof value === 'string' && CONNECTOR_PLANNED.test(value)) return;
  throw bad();
}

/**
 * Register a calculation with metadata.
 *
 * @param {object} calc
 * @param {string} calc.name - Unique identifier (the calc id), e.g. 'NPK-1'
 * @param {string[]} [calc.aliases] - Old ids still resolved by getCalcByName (OI-0297 §5)
 * @param {string} [calc.title] - Short name for lists (description doubles as the name when absent)
 * @param {string} calc.category - Category key, e.g. 'npk', 'dmi', 'forage'
 * @param {string} calc.description - Plain-English summary
 * @param {string} calc.formula - Mathematical formula representation
 * @param {string} [calc.source] - External basis (a standard, a rule), or 'GTHO rule'
 * @param {string} [calc.ruling] - Decision trail: Tim decision id and/or brief path
 * @param {string} [calc.specRef] - Prose entry in V2_CALCULATION_SPEC.md
 * @param {string[]} [calc.method] - Helpers the calc relies on
 * @param {string[]} [calc.screens] - Where farmers see it (dashboard, event, locations, ...)
 * @param {{tools: string[]}|{folded: string}|{planned: string}} [calc.connector] - Assistant exposure (OI-0297 §5)
 * @param {string} [calc.notes] - Contextual notes
 * @param {Array<{name: string, type: string, unit: string, notes?: string, configKey?: string}>} calc.inputs
 * @param {{type: string, shape?: string, unit: string}} calc.output
 * @param {{inputs: object, output: *}} [calc.example] - Example becomes first unit test
 * @param {Function} calc.fn - The actual calculation function
 */
export function registerCalc(calc) {
  if (!calc.name) throw new Error('registerCalc: name is required');
  if (!calc.category) throw new Error('registerCalc: category is required');
  if (!calc.fn || typeof calc.fn !== 'function') throw new Error('registerCalc: fn must be a function');
  if (registry.has(calc.name) || aliasIndex.has(calc.name)) throw new Error(`registerCalc: '${calc.name}' is already registered`);
  checkConnector(calc.name, calc.connector);
  const aliases = calc.aliases ?? [];
  if (!Array.isArray(aliases) || aliases.some((a) => typeof a !== 'string' || !a)) {
    throw new Error(`registerCalc: '${calc.name}' aliases must be a list of ids`);
  }
  for (const alias of aliases) {
    if (registry.has(alias) || aliasIndex.has(alias)) throw new Error(`registerCalc: alias '${alias}' is already registered`);
  }

  registry.set(calc.name, Object.freeze({ ...calc }));
  for (const alias of aliases) aliasIndex.set(alias, calc.name);
}

/**
 * Get all registered calculations.
 * @returns {object[]}
 */
export function getAllCalcs() {
  return Array.from(registry.values());
}

/**
 * Get calculations filtered by category.
 * @param {string} category
 * @returns {object[]}
 */
export function getCalcsByCategory(category) {
  return Array.from(registry.values()).filter(c => c.category === category);
}

/**
 * Get a single calculation by name or by an old id it lists in `aliases`.
 * @param {string} name
 * @returns {object|undefined}
 */
export function getCalcByName(name) {
  return registry.get(name) ?? registry.get(aliasIndex.get(name));
}

/**
 * Clear the registry. For testing only.
 */
export function _clearRegistry() {
  registry.clear();
  aliasIndex.clear();
}
