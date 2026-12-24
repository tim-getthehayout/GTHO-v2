/** @file Core calculation registrations — CP-45. 9 immediately-available formulas. */

import { registerCalc } from '../utils/calc-registry.js';
import { presence, calendarDaysTouched, addDays } from './primitives/time.js';
import { DEFAULT_EXCRETION_RATES } from './excretion-defaults.js';
import { excretion } from './primitives/npk-deposition.js';
import { effectiveAreaHa } from './primitives/area-share.js';
import { animalUnits, animalUnitDays } from './primitives/animal-days.js';

// NPK-1: Excretion
registerCalc({
  name: 'NPK-1',
  primitives: ['npk.deposition', 'rates.excretion'],
  title: 'Excretion',
  category: 'npk',
  description: 'Total N, P, K deposited by animals on a location',
  formula: 'N = headCount × avgWeight/1000 × days × nExcRate',
  source: 'USDA NRCS Nutrient Management Standard',
  specRef: 'V2_CALCULATION_SPEC.md §4.1',
  screens: ['dashboard', 'event', 'locations', 'reports'],
  connector: { tools: ['paddock_nutrient_deposition', 'paddock_fertility_response'] },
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
    return excretion({ headCount, avgWeightKg, days, rates: { n: excretionNRate, p: excretionPRate, k: excretionKRate } });
  },
});

// NPK-3: Paddock Attribution
registerCalc({
  name: 'NPK-3',
  primitives: ['area.effectiveHa'],
  title: 'Paddock Attribution',
  category: 'npk',
  description: 'Splits event NPK across paddocks proportional to time × effective area',
  formula: 'attributedN = totalN × (duration × effectiveArea) / sumOf(duration × effectiveArea)',
  source: 'NRCS allocation standard',
  specRef: 'V2_CALCULATION_SPEC.md §4.1',
  connector: { tools: ['paddock_nutrient_deposition'] },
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
      const effectiveArea = effectiveAreaHa({ locationId: 'w', areaPct: w.areaPct }, { w: { areaHectares: w.areaHectares } });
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
  connector: { tools: ['group_metrics'] },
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
  connector: { tools: ['group_metrics'] },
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
  primitives: ['time.calendar'],
  title: 'Weaning Target Date',
  category: 'animal',
  description: 'Expected weaning date for calf',
  formula: 'target_date = birth_date + weaning_age_days',
  source: 'Class-specific standards',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  connector: { tools: ['group_metrics'] },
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
    // Date-only calendar step in one frame (S8): no DST day lost on a spring-crossing span.
    return addDays(String(birthDate).slice(0, 10), weaningAgeDays);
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
  primitives: ['animal.au'],
  title: 'Animal Units',
  category: 'animal',
  description: 'Convert head count + average live weight to Animal Units',
  formula: 'au = (headCount × avgWeightKg) / 453.6',
  source: '1 AU = 1000 lb base cow = 453.6 kg (USDA NRCS standard)',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  screens: ['dashboard', 'event', 'locations'],
  connector: { tools: ['group_metrics', 'paddock_fertility_response'] },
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
    return animalUnits(headCount, avgWeightKg);
  },
});

// ANI-AUD: Animal Unit Days
registerCalc({
  name: 'ANI-AUD',
  primitives: ['animal.au', 'npk.storedShare'],
  title: 'Animal-Unit-Days',
  category: 'animal',
  // OI-0343 (Tim t2396s9529): forage AUDs; the stored-feed share of the day is excluded.
  description: 'Animal-unit days supported by pasture forage; stored-feed share excluded. Optional stored-feed share (0 to 1) removes that share of the AU-days.',
  formula: 'auds = au × days × (1 − storedShare)',
  source: 'Standard livestock accounting',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  screens: ['dashboard', 'locations'],
  connector: { tools: ['group_metrics', 'paddock_fertility_response'] },
  inputs: [
    { name: 'au', type: 'number', unit: 'AU' },
    { name: 'days', type: 'number', unit: 'days' },
    { name: 'storedShare', type: 'number', unit: 'share', notes: 'Optional, 0 to 1, default 0: the stored-feed share of the day (npk.storedShare). 0 gives AU-days present.' },
  ],
  output: { type: 'number', unit: 'AU-days' },
  example: {
    // 60 × 14 × (1 − 0.5) = 420: a 50% stored-feed share counts half the AU-days.
    inputs: { au: 60, days: 14, storedShare: 0.5 },
    output: 420,
  },
  fn({ au, days, storedShare = 0 }) {
    return animalUnitDays(au, days, storedShare);
  },
});

// ANI-ADA: Animal-Days per Acre
registerCalc({
  name: 'ANI-ADA',
  title: 'AU-Days per Acre (stocking density)',
  category: 'animal',
  // OI-0343: divides whatever AUDs it is given (forage AUDs on every screen).
  description: 'Stocking density expressed as AU-days per acre (forage AUDs on every screen)',
  formula: 'adaPerAc = auds / areaAcres',
  source: 'Standard pasture accounting',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  connector: { tools: ['group_metrics'] },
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

// TIM-1: Calendar days touched (labels only; Tim ruling t2169s8669)
registerCalc({
  name: 'TIM-1',
  primitives: ['time.calendar'],
  title: 'Days Between (Inclusive)',
  category: 'time',
  description: 'Calendar days an event touches, both ends counted (labels such as "6 days" for Mar 4–9). Labels only: no calculation takes its input from this count',
  formula: 'days = calendar days from dateA to dateB + 1 (calendarDaysTouched)',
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
    return calendarDaysTouched(dateA, dateB);
  },
});

// TIM-2: Presence days (elapsed time split per farm-local day)
registerCalc({
  name: 'TIM-2',
  primitives: ['time.presence'],
  title: 'Days Between (Exact)',
  category: 'time',
  description: 'Presence in days for pro-rata calculations: elapsed time split per farm-local day, each day divided by its own length (a DST day counts 1.0); a missing time is 12:00 noon',
  formula: 'days = Σ over each local day touched of (hours present that day ÷ that day\'s length); missing time = 12:00',
  source: 'Time standard (CALC_PRIMITIVES S2–S4)',
  specRef: 'V2_CALCULATION_SPEC.md §4.7',
  connector: { folded: 'day counts: applied inside every read that counts days' },
  inputs: [
    { name: 'dateOpened', type: 'date', unit: 'ISO date' },
    { name: 'timeOpened', type: 'text', unit: 'HH:MM' },
    { name: 'dateClosed', type: 'date', unit: 'ISO date' },
    { name: 'timeClosed', type: 'text', unit: 'HH:MM' },
  ],
  output: { type: 'number', unit: 'days' },
  example: {
    inputs: { dateOpened: '2026-06-01', timeOpened: null, dateClosed: '2026-06-03', timeClosed: null },
    output: 2,
  },
  fn({ dateOpened, timeOpened, dateClosed, timeClosed }) {
    return presence({
      open: dateOpened ? { date: dateOpened, time: timeOpened } : null,
      close: dateClosed ? { date: dateClosed, time: timeClosed } : null,
    }).days;
  },
});

// TIM-3: Paddock Window Duration (real elapsed hours)
registerCalc({
  name: 'TIM-3',
  primitives: ['time.presence'],
  title: 'Paddock Window Duration',
  category: 'time',
  description: 'Time spent in a location in real elapsed hours (farm time zone, no rounding); a missing time is 12:00 noon',
  formula: 'hours = (close instant − open instant) in hours, farm-local clock; missing time = 12:00',
  source: 'Time standard (CALC_PRIMITIVES S1–S3)',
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
    output: 30.1667,
  },
  fn({ dateOpened, timeOpened, dateClosed, timeClosed }) {
    const hours = presence({
      open: dateOpened ? { date: dateOpened, time: timeOpened } : null,
      close: dateClosed ? { date: dateClosed, time: timeClosed } : null,
    }).hours;
    return Math.round(hours * 10000) / 10000;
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
