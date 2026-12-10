/** @file Core calculation registrations — CP-45. 9 immediately-available formulas. */

import { registerCalc } from '../utils/calc-registry.js';
import { DEFAULT_EXCRETION_RATES } from './excretion-defaults.js';

// NPK-1: Excretion
registerCalc({
  name: 'NPK-1',
  title: 'Excretion',
  category: 'npk',
  description: 'Total N, P, K deposited by animals on a location',
  formula: 'N = headCount × avgWeight/1000 × days × nExcRate',
  source: 'USDA NRCS Nutrient Management Standard',
  specRef: 'V2_CALCULATION_SPEC.md §4.1',
  screens: ['dashboard', 'event', 'locations', 'reports'],
  connector: { planned: 'OI-0297 P2' },
  inputs: [
    { name: 'headCount', type: 'integer', unit: 'head' },
    { name: 'avgWeightKg', type: 'number', unit: 'kg' },
    { name: 'days', type: 'number', unit: 'days' },
    { name: 'excretionNRate', type: 'number', unit: 'kg/1000kg BW/day', configKey: 'npk.nExcRate' },
    { name: 'excretionPRate', type: 'number', unit: 'kg/1000kg BW/day', configKey: 'npk.pExcRate' },
    { name: 'excretionKRate', type: 'number', unit: 'kg/1000kg BW/day', configKey: 'npk.kExcRate' },
  ],
  output: { type: 'object', shape: '{ nKg, pKg, kKg }', unit: 'kg' },
  example: {
    // #459/#462: NRCS beef-cow default (DEFAULT_EXCRETION_RATES), elemental P and K.
    // Rates come from the shared constant (0.35/0.08/0.25) so the literals stay in one module.
    inputs: {
      headCount: 50, avgWeightKg: 545, days: 14,
      excretionNRate: DEFAULT_EXCRETION_RATES.n,
      excretionPRate: DEFAULT_EXCRETION_RATES.p,
      excretionKRate: DEFAULT_EXCRETION_RATES.k,
    },
    output: { nKg: 133.525, pKg: 30.52, kKg: 95.375 },
  },
  fn({ headCount, avgWeightKg, days, excretionNRate, excretionPRate, excretionKRate }) {
    const bwFactor = headCount * (avgWeightKg / 1000) * days;
    return {
      nKg: bwFactor * excretionNRate,
      pKg: bwFactor * excretionPRate,
      kKg: bwFactor * excretionKRate,
    };
  },
});

// NPK-3: Paddock Attribution
registerCalc({
  name: 'NPK-3',
  title: 'Paddock Attribution',
  category: 'npk',
  description: 'Splits event NPK across paddocks proportional to time × effective area',
  formula: 'attributedN = totalN × (duration × effectiveArea) / sumOf(duration × effectiveArea)',
  source: 'NRCS allocation standard',
  specRef: 'V2_CALCULATION_SPEC.md §4.1',
  connector: { planned: 'OI-0297 P2' },
  inputs: [
    { name: 'windows', type: 'array', unit: '{ durationHours, areaHectares, areaPct }' },
    { name: 'totalNKg', type: 'number', unit: 'kg' },
    { name: 'totalPKg', type: 'number', unit: 'kg' },
    { name: 'totalKKg', type: 'number', unit: 'kg' },
  ],
  output: { type: 'array', shape: '{ nKg, pKg, kKg }', unit: 'kg' },
  example: {
    inputs: {
      windows: [
        { durationHours: 48, areaHectares: 2, areaPct: 100 },
        { durationHours: 24, areaHectares: 4, areaPct: 100 },
      ],
      totalNKg: 100,
      totalPKg: 20,
      totalKKg: 80,
    },
    output: [{ nKg: 50, pKg: 10, kKg: 40 }, { nKg: 50, pKg: 10, kKg: 40 }],
  },
  fn({ windows, totalNKg, totalPKg, totalKKg }) {
    const weighted = windows.map(w => {
      const effectiveArea = w.areaHectares * (w.areaPct || 100) / 100;
      return { ...w, weight: w.durationHours * effectiveArea };
    });
    const totalWeight = weighted.reduce((sum, w) => sum + w.weight, 0);
    if (totalWeight === 0) return windows.map(() => ({ nKg: 0, pKg: 0, kKg: 0 }));
    return weighted.map(w => ({
      nKg: totalNKg * (w.weight / totalWeight),
      pKg: totalPKg * (w.weight / totalWeight),
      kKg: totalKKg * (w.weight / totalWeight),
    }));
  },
});

// ANI-1: Group Totals
registerCalc({
  name: 'ANI-1',
  title: 'Group Totals',
  category: 'animal',
  description: 'Aggregated head count, total live weight, daily DMI target',
  formula: 'total_dmi = sum(headCount × avgWeight × dmiPct / 100)',
  source: 'Standard aggregation',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  connector: { planned: 'OI-0297 P4' },
  inputs: [
    { name: 'entries', type: 'array', unit: '{ headCount, avgWeightKg, dmiPct }' },
  ],
  output: { type: 'object', shape: '{ totalHead, totalWeightKg, avgWeightKg, totalDmiKgPerDay }', unit: 'mixed' },
  example: {
    inputs: {
      entries: [{ headCount: 20, avgWeightKg: 500, dmiPct: 2.5 }, { headCount: 10, avgWeightKg: 300, dmiPct: 3 }],
    },
    output: { totalHead: 30, totalWeightKg: 13000, avgWeightKg: 433.33, totalDmiKgPerDay: 340 },
  },
  fn({ entries }) {
    let totalHead = 0;
    let totalWeight = 0;
    let totalDmi = 0;
    for (const e of entries) {
      totalHead += e.headCount;
      totalWeight += e.headCount * e.avgWeightKg;
      totalDmi += e.headCount * e.avgWeightKg * (e.dmiPct / 100);
    }
    return {
      totalHead,
      totalWeightKg: totalWeight,
      avgWeightKg: totalHead > 0 ? totalWeight / totalHead : 0,
      totalDmiKgPerDay: totalDmi,
    };
  },
});

// ANI-2: Membership-Weighted Animal Days
registerCalc({
  name: 'ANI-2',
  title: 'Membership-Weighted Animal Days',
  category: 'animal',
  description: 'Precise animal-days accounting for mid-event joins/leaves',
  formula: 'animal_days = sum(headCount × daysInWindow)',
  source: 'Standard livestock accounting',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  connector: { planned: 'OI-0297 P4' },
  inputs: [
    { name: 'windows', type: 'array', unit: '{ headCount, daysInWindow }' },
  ],
  output: { type: 'number', unit: 'animal-days' },
  example: {
    inputs: { windows: [{ headCount: 20, daysInWindow: 10 }, { headCount: 5, daysInWindow: 4 }] },
    output: 220,
  },
  fn({ windows }) {
    return windows.reduce((sum, w) => sum + w.headCount * w.daysInWindow, 0);
  },
});

// ANI-3: Weaning Target Date
registerCalc({
  name: 'ANI-3',
  title: 'Weaning Target Date',
  category: 'animal',
  description: 'Expected weaning date for calf',
  formula: 'target_date = birth_date + weaning_age_days',
  source: 'Class-specific standards',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  connector: { planned: 'OI-0297 P4' },
  inputs: [
    { name: 'birthDate', type: 'date', unit: 'ISO date' },
    { name: 'weaningAgeDays', type: 'integer', unit: 'days' },
  ],
  output: { type: 'date', unit: 'ISO date' },
  example: {
    inputs: { birthDate: '2026-06-01', weaningAgeDays: 100 },
    output: '2026-09-09',
  },
  fn({ birthDate, weaningAgeDays }) {
    const d = new Date(birthDate);
    d.setDate(d.getDate() + weaningAgeDays);
    return d.toISOString().slice(0, 10);
  },
});

// OI-0157-B1: ANI-AU / ANI-AUD / ANI-ADA close inline `/ 453.6` drift in
// dashboard/index.js (4 sites) + events/detail.js (2 sites). Locked input
// shape `{ headCount, avgWeightKg }` for ANI-AU mirrors DMI-2 + the existing
// ANI patterns; pre-aggregated call sites compute
// `avgWeightKg = totalWeightKg / Math.max(totalHead, 1)` so the math is
// preserved and the empty-group corner case (totalHead=0) keeps yielding 0.

// ANI-AU: Animal Units
registerCalc({
  name: 'ANI-AU',
  title: 'Animal Units',
  category: 'animal',
  description: 'Convert head count + average live weight to Animal Units',
  formula: 'au = (headCount × avgWeightKg) / 453.6',
  source: '1 AU = 1000 lb base cow = 453.6 kg (USDA NRCS standard)',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  screens: ['dashboard', 'event', 'locations'],
  connector: { planned: 'OI-0297 P4' },
  inputs: [
    { name: 'headCount', type: 'integer', unit: 'head' },
    { name: 'avgWeightKg', type: 'number', unit: 'kg' },
  ],
  output: { type: 'number', unit: 'AU' },
  example: {
    inputs: { headCount: 50, avgWeightKg: 545 },
    // 50 × 545 / 453.6 = 60.075...
    output: 60.07495590828924,
  },
  fn({ headCount, avgWeightKg }) {
    return (headCount * avgWeightKg) / 453.6;
  },
});

// ANI-AUD: Animal Unit Days
registerCalc({
  name: 'ANI-AUD',
  title: 'Animal-Unit-Days',
  category: 'animal',
  description: 'Animal-Unit-Days for a window — AU multiplied by duration in days',
  formula: 'auds = au × days',
  source: 'Standard livestock accounting',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  screens: ['dashboard', 'locations'],
  connector: { planned: 'OI-0297 P4' },
  inputs: [
    { name: 'au', type: 'number', unit: 'AU' },
    { name: 'days', type: 'number', unit: 'days' },
  ],
  output: { type: 'number', unit: 'AU-days' },
  example: {
    inputs: { au: 60, days: 14 },
    output: 840,
  },
  fn({ au, days }) {
    return au * days;
  },
});

// ANI-ADA: Animal-Days per Acre
registerCalc({
  name: 'ANI-ADA',
  title: 'AU-Days per Acre (stocking density)',
  category: 'animal',
  description: 'Stocking density expressed as AU-days per acre',
  formula: 'adaPerAc = auds / areaAcres',
  source: 'Standard pasture accounting',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  connector: { planned: 'OI-0297 P4' },
  inputs: [
    { name: 'auds', type: 'number', unit: 'AU-days' },
    { name: 'areaAcres', type: 'number', unit: 'acres' },
  ],
  output: { type: 'number', unit: 'AU-days/ac' },
  example: {
    inputs: { auds: 840, areaAcres: 20 },
    output: 42,
  },
  fn({ auds, areaAcres }) {
    return areaAcres > 0 ? auds / areaAcres : 0;
  },
});

// TIM-1: Days Between (Inclusive)
registerCalc({
  name: 'TIM-1',
  title: 'Days Between (Inclusive)',
  category: 'time',
  description: 'Days on pasture where same-day = 1 day',
  formula: 'days = floor(dateB - dateA) + 1',
  source: 'Pasture accounting convention',
  specRef: 'V2_CALCULATION_SPEC.md §4.7',
  connector: { folded: 'day counts: applied inside every read that counts days' },
  inputs: [
    { name: 'dateA', type: 'date', unit: 'ISO date' },
    { name: 'dateB', type: 'date', unit: 'ISO date' },
  ],
  output: { type: 'integer', unit: 'days' },
  example: {
    inputs: { dateA: '2026-06-01', dateB: '2026-06-10' },
    output: 10,
  },
  fn({ dateA, dateB }) {
    const a = new Date(dateA);
    const b = new Date(dateB);
    const ms = b.getTime() - a.getTime();
    return Math.floor(ms / 86400000) + 1;
  },
});

// TIM-2: Days Between (Exact)
registerCalc({
  name: 'TIM-2',
  title: 'Days Between (Exact)',
  category: 'time',
  description: 'Fractional days for pro-rata calculations',
  formula: 'fractional_days = dateB - dateA',
  source: 'Financial accounting convention',
  specRef: 'V2_CALCULATION_SPEC.md §4.7',
  connector: { folded: 'day counts: applied inside every read that counts days' },
  inputs: [
    { name: 'dateA', type: 'date', unit: 'ISO date' },
    { name: 'dateB', type: 'date', unit: 'ISO date' },
  ],
  output: { type: 'number', unit: 'days' },
  example: {
    inputs: { dateA: '2026-06-01', dateB: '2026-06-02T12:00:00Z' },
    output: 1.5,
  },
  fn({ dateA, dateB }) {
    const a = new Date(dateA);
    const b = new Date(dateB);
    return (b.getTime() - a.getTime()) / 86400000;
  },
});

// TIM-3: Paddock Window Duration
registerCalc({
  name: 'TIM-3',
  title: 'Paddock Window Duration',
  category: 'time',
  description: 'Time spent in a location, rounded to 0.25h',
  formula: 'hours = (closed - opened) in hours, rounded to 0.25',
  source: 'Time arithmetic standard',
  specRef: 'V2_CALCULATION_SPEC.md §4.7',
  connector: { folded: 'day counts: applied inside every read that counts days' },
  inputs: [
    { name: 'dateOpened', type: 'date', unit: 'ISO date' },
    { name: 'timeOpened', type: 'text', unit: 'HH:MM' },
    { name: 'dateClosed', type: 'date', unit: 'ISO date' },
    { name: 'timeClosed', type: 'text', unit: 'HH:MM' },
  ],
  output: { type: 'number', unit: 'hours' },
  example: {
    inputs: { dateOpened: '2026-06-01', timeOpened: '08:00', dateClosed: '2026-06-02', timeClosed: '14:10' },
    output: 30.25,
  },
  fn({ dateOpened, timeOpened, dateClosed, timeClosed }) {
    const openStr = `${dateOpened}T${timeOpened || '00:00'}:00Z`;
    const closeStr = `${dateClosed}T${timeClosed || '23:59'}:00Z`;
    const hours = (new Date(closeStr).getTime() - new Date(openStr).getTime()) / 3600000;
    return Math.round(hours * 4) / 4; // 0.25h precision
  },
});

// UNT-1: Metric ↔ Imperial Display
registerCalc({
  name: 'UNT-1',
  title: 'Metric ↔ Imperial Display',
  category: 'unit',
  description: 'Display conversion for all measurement types',
  formula: 'See units.js conversion table',
  source: 'Standard conversion factors',
  specRef: 'V2_CALCULATION_SPEC.md §4.10',
  connector: { folded: 'unit_system: every read returns metric values plus display strings in the farm unit system' },
  inputs: [
    { name: 'value', type: 'number', unit: 'metric' },
    { name: 'measureType', type: 'string', unit: 'weight|area|length|volume|temperature|yieldRate' },
    { name: 'direction', type: 'string', unit: 'toImperial|toMetric' },
  ],
  output: { type: 'number', unit: 'converted' },
  notes: 'Delegates to units.js convert(). Registered for reference console completeness.',
  example: {
    inputs: { value: 100, measureType: 'weight', direction: 'toImperial' },
    output: 220.46,
  },
  fn({ value, measureType, direction }) {
    // Inline conversion factors matching units.js
    const factors = {
      weight: 2.20462, area: 2.47105, length: 0.393701,
      volume: 0.264172, yieldRate: 0.892179,
    };
    if (measureType === 'temperature') {
      return direction === 'toImperial' ? (value * 9 / 5) + 32 : (value - 32) * 5 / 9;
    }
    const f = factors[measureType];
    if (!f) return value;
    return direction === 'toImperial' ? value * f : value / f;
  },
});
