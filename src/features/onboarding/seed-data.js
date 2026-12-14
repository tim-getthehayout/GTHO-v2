/** @file Seed data for onboarding — NRCS defaults, system categories, reference units */

// Class defaults live in the calc primitives (pure); re-exported for onboarding callers.
export { SEED_EXCRETION_RATES, ANIMAL_CLASSES_BY_SPECIES } from '../../calcs/primitives/class-defaults.js';

/** Default treatment categories (A31) — is_default: true */
export const DEFAULT_TREATMENT_CATEGORIES = [
  'Antibiotic',
  'Parasiticide',
  'Reproductive',
  'Other',
];

/** Default input product categories (A35) — is_default: true */
export const DEFAULT_INPUT_PRODUCT_CATEGORIES = [
  'Fertilizer',
  'Compost',
  'Lime',
  'Other',
];

/** Default dose units — shared reference, no operation_id */
export const DEFAULT_DOSE_UNITS = [
  'ml', 'cc', 'mg', 'tablet', 'capsule', 'pump',
];

/** Default input product units — shared reference, no operation_id */
export const DEFAULT_INPUT_PRODUCT_UNITS = [
  'ton', 'bag', 'lb', 'kg', 'gallon',
];

/**
 * Common forage types by species group.
 * Not spec'd in detail — these are reasonable defaults.
 */
export const DEFAULT_FORAGE_TYPES = [
  { name: 'Tall Fescue',        dmPct: 30, dmKgPerCmPerHa: 250, minResidualHeightCm: 8,  utilizationPct: 65 },
  { name: 'Bermudagrass',       dmPct: 28, dmKgPerCmPerHa: 300, minResidualHeightCm: 5,  utilizationPct: 70 },
  { name: 'Perennial Ryegrass', dmPct: 20, dmKgPerCmPerHa: 280, minResidualHeightCm: 5,  utilizationPct: 70 },
  { name: 'Orchardgrass',       dmPct: 25, dmKgPerCmPerHa: 220, minResidualHeightCm: 8,  utilizationPct: 65 },
  { name: 'White Clover',       dmPct: 18, dmKgPerCmPerHa: 200, minResidualHeightCm: 5,  utilizationPct: 75 },
  { name: 'Native Pasture',     dmPct: 35, dmKgPerCmPerHa: 180, minResidualHeightCm: 10, utilizationPct: 50 },
];
