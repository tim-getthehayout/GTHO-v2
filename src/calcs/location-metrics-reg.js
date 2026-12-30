/**
 * @file Registry entries for Locations paddock metrics (LOC-1) and period totals (LOC-2) — OI-0297 PR-1.
 * Calls computeLocationMetrics and aggregatePeriodTotals from rotation-calendar/location-metrics.js unchanged.
 */
import { registerCalc } from '../utils/calc-registry.js';
import {
  computeLocationMetrics, aggregatePeriodTotals,
} from '../features/events/rotation-calendar/location-metrics.js';

registerCalc({
  name: 'LOC-1',
  title: 'Locations Paddock Metrics',
  category: 'npk',
  formula: 'Per paddock over [windowStart, min(windowEnd, today)]: area-weighted daily share across open paddock windows of grazing N/P/K deposition + leftover hay at close + implied pasture DM eaten + stored feed + forage-only AUD + bale-grazed days',
  description: 'Computes per-paddock metrics over the Locations window (pasture DM eaten, stored feed, AUD, elemental N/P/K, bale-grazed days) across open and closed events with leftover hay credit.',
  inputs: [
    { name: 'location', type: 'object', unit: 'location' },
    { name: 'ctx', type: 'object', unit: 'farm rows' },
    { name: 'windowStart', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'windowEnd', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'today', type: 'date', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', unit: 'paddock metrics' },
  source: 'GTHO rule',
  ruling: 'Locations screen paddock metric loop (computeLocationMetrics); area-weighted share among open paddock windows each day; leftover hay per OI-0276 / OI-0304.',
  specRef: 'V2_CALCULATION_SPEC.md §4.1',
  screens: ['Locations', 'Map'],
  primitives: ['time.calendar', 'windows.span', 'area.share', 'npk.deposition', 'npk.residualCredit', 'npk.trampleCredit'],
  example: {
    inputs: { location: { id: 'p1', areaHectares: 4 }, ctx: {}, windowStart: '2026-01-01', windowEnd: '2026-01-01', today: '2026-01-01' },
    output: { npkKnown: true, nKg: 0, pKg: 0, kKg: 0, dmiKnown: true, dmiKg: 0 },
  },
  connector: { tools: ['paddock_nutrient_deposition', 'paddock_fertility_response'] },
  fn: ({ location, ctx, windowStart, windowEnd, today }) => computeLocationMetrics(location, { ...ctx, windowStart, windowEnd, today }),
});

registerCalc({
  name: 'LOC-2',
  title: 'Locations Period Totals',
  category: 'npk',
  formula: 'Farm totals row summing per-paddock metrics over the Locations paddock set; winter hay history adds to the DM side only (never NPK)',
  description: 'Aggregates per-paddock Locations metric rows into a farm-wide period totals row (elemental N/P/K, pasture DM eaten, stored feed, AUD).',
  inputs: [
    { name: 'rows', type: 'array', unit: 'paddock metric rows' },
  ],
  output: { type: 'object', unit: 'farm period totals' },
  source: 'GTHO rule',
  ruling: 'Locations screen period totals strip (aggregatePeriodTotals); winter hay history adds to DM side only.',
  specRef: 'V2_CALCULATION_SPEC.md §4.1',
  screens: ['Locations'],
  example: {
    inputs: {"rows": [{"locationId": "p1", "locationName": "", "areaHectares": 4, "hasArea": true, "dmiKg": 0, "dmiKnown": true, "dmiPartial": false, "auds": 0, "audsKnown": true, "nKg": 0, "pKg": 0, "kKg": 0, "npkKnown": true, "npkPartial": false, "storedFeedDmiKg": 0, "stripPastureDmiKg": 0, "stripDmiPartial": false, "eventCount": 0, "countedDays": 0}]},
    output: { npkKnown: true, nKg: 0, pKg: 0, kKg: 0, pastureDmiKg: 0, storedFeedDmiKg: 0, totalDmiKg: 0 },
  },
  connector: { tools: ['paddock_nutrient_deposition'] },
  fn: ({ rows }) => aggregatePeriodTotals(rows),
});
