/**
 * @file Pure core for Event-level NPK to date (NPK-5, OI-0291 / #597 / OI-0297 PR-1).
 * Store-free: takes rows explicitly and requires today (never falls back to getLocalTodayStr()).
 * Browser src/calcs/event-npk.js is a thin store wrapper around computeEventNpkToDateCore.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { crossEventKeepFn } from './primitives/windows.js';
import { eventNpkToDate } from './primitives/npk-deposition.js';
import { npkPriceRow, npkValue } from './primitives/prices.js';

/**
 * Compute event-level N / P / K to date and dollar value from plain row arrays.
 * @param {object|null|undefined} event
 * @param {{
 *   events?: object[],
 *   groupWindows?: object[],
 *   paddockWindows?: object[],
 *   memberships?: object[],
 *   animals?: object[],
 *   animalClasses?: object[],
 *   animalWeightRecords?: object[],
 *   npkPriceHistory?: object[],
 * }} rows
 * @param {{ today: string, windowFilter?: Function|null }} opts - today (YYYY-MM-DD) is required.
 * @returns {{ nKg: number, pKg: number, kKg: number, value: number|null, hasGroups: boolean }}
 */
export function computeEventNpkToDateCore(event, rows, { today, windowFilter = null } = {}) {
  if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    throw new Error('computeEventNpkToDateCore requires today (YYYY-MM-DD)');
  }
  if (!event) return { nKg: 0, pKg: 0, kKg: 0, value: null, hasGroups: false };
  const groupWindows = rows?.groupWindows ?? [];
  if (!groupWindows.some((gw) => gw.eventId === event.id)) {
    return { nKg: 0, pKg: 0, kKg: 0, value: null, hasGroups: false };
  }
  const paddockWindows = rows?.paddockWindows ?? [];
  const ctx = {
    groupWindows,
    paddockWindows,
    memberships: rows?.memberships ?? [],
    animals: rows?.animals ?? [],
    animalClasses: rows?.animalClasses ?? [],
    animalWeightRecords: rows?.animalWeightRecords ?? [],
  };
  const crossKeep = crossEventKeepFn({
    events: rows?.events ?? [event],
    paddockWindows,
    groupWindows,
    today,
  });
  const { nKg, pKg, kKg } = eventNpkToDate(event, ctx, { today, crossKeep, windowFilter });
  const value = npkValue({ nKg, pKg, kKg }, npkPriceRow(rows?.npkPriceHistory ?? []));
  return { nKg, pKg, kKg, value, hasGroups: true };
}

registerCalc({
  name: 'NPK-5',
  title: 'Event NPK to Date',
  category: 'npk',
  formula: 'sum over event group windows of daily_head_weight_kg × excretion_rate_kg_per_1000kg_per_day × active_day_fraction (with cross-event group dedupe); dollar value = elemental_kg × latest_npk_price_per_kg',
  description: 'Event-level elemental N, P and K deposited to date across all paddocks and group windows of an event, plus optional dollar value at the latest NPK price row.',
  inputs: [
    { name: 'event', type: 'object', unit: 'event' },
    { name: 'rows', type: 'object', unit: 'farm rows' },
    { name: 'today', type: 'date', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', unit: 'kg N/P/K + USD' },
  source: 'GTHO rule',
  ruling: 'OI-0291 / #597 / OI-0308 — event-level total across all paddocks of the event with cross-event group dedupe; close-day and DST basis can differ from Locations (OI-0305 §3.3).',
  specRef: 'V2_CALCULATION_SPEC.md §4.1',
  screens: ['Dashboard — Event detail', 'Events — Past-event sheet'],
  primitives: ['windows.dedupe', 'npk.deposition', 'prices.npk'],
  example: {
    inputs: { event: null, rows: {}, today: '2026-06-01' },
    output: { nKg: 0, pKg: 0, kKg: 0, value: null, hasGroups: false },
  },
  connector: { tools: ['event_feed_outlook'] },
  fn: ({ event, rows, today }) => computeEventNpkToDateCore(event, rows, { today }),
});
