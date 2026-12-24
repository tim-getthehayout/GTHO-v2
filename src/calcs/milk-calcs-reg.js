/**
 * @file Registry entry for MLK-1 (OI-0297 P4, PR-2).
 * Keeps registerCalc() under src/calcs/ (calc-catalog-sync rule 6) while delegating to
 * src/features/milk/milk-calcs.js (pure, store-free).
 */
import { registerCalc } from '../utils/calc-registry.js';
import {
  perPickupTotals, spreadDailyTotals, milkingGrazingOn, summarizeGrazingBlocks,
} from '../features/milk/milk-calcs.js';

registerCalc({
  name: 'MLK-1',
  primitives: ['time.calendar'],
  title: 'Milk Totals',
  category: 'animal',
  description: 'Per-pickup totals (pickup + calf milk since previous pickup), even daily spread across pickup spans, and milking-group grazing blocks offset by farm settings',
  formula: 'pickup_total = pickup_kg + calf_milk_since_prev_pickup; daily_spread = pickup_kg / span_days + day_calf_milk; grazing_date = milk_date - offset_days',
  source: 'GTHO rule',
  ruling: 'session_briefs/DAIRY_MILK_2026-11-24.md (#449, #494) — dairy-gated milk totals and grazing blocks',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  screens: ['Milk'],
  connector: { tools: ['milk_summary'] },
  inputs: [
    { name: 'pickups', type: 'array', unit: 'milk_pickups rows' },
    { name: 'feedings', type: 'array', unit: 'calf_milk_feedings rows' },
    { name: 'grazing', type: 'object', unit: 'optional { milkDate, offsetDays, groups, groupWindows, paddockWindows, locations, today, farmId }' },
  ],
  output: { type: 'object', shape: '{ pickups, daily, grazing }', unit: 'kg + grazing blocks' },
  example: {
    inputs: { pickups: [], feedings: [] },
    output: { pickups: { rows: [], sinceLast: [] }, daily: [], grazing: null },
  },
  fn({ pickups = [], feedings = [], grazing = null }) {
    const perPickup = perPickupTotals(pickups, feedings);
    const daily = [...spreadDailyTotals(pickups, feedings).values()].sort((a, b) => a.date.localeCompare(b.date));
    let grazingOut = null;
    if (grazing && grazing.milkDate) {
      const g = milkingGrazingOn(grazing.milkDate, grazing);
      grazingOut = { grazingDate: g.grazingDate, blocks: g.blocks, summary: summarizeGrazingBlocks(g.blocks) };
    }
    return { pickups: perPickup, daily, grazing: grazingOut };
  },
});
