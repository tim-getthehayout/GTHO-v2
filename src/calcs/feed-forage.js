import { poolHistory, replayFeedPools, poolDailyActual, elapsedDayShares } from './feed-pools.js';
import { feedSnapshot, dmKg } from './primitives/feed-dm.js';
import { effectiveAreaHa } from './primitives/area-share.js';
/** @file Feed/forage calculation registrations — CP-46/CP-54. 21 formulas (DMI, FOR, CST, FED domains). */

import { rowInstant } from '../utils/date-utils.js';
import { addDays as timeAddDays, calendarDaysBetween } from './primitives/time.js';
import { registerCalc } from '../utils/calc-registry.js';
import { groupWindowsDailyDmiKg, groupWindowsDailyRateKg } from './window-helpers.js';
import { isConfinementLocation } from './location-type.js';
import { firstDayClockMs, lastDayCloseMs } from './partial-day-demand.js';
import { localInstantMs as timeLocalInstantMs, untimedClock } from './primitives/time.js';
import { al1EventDayAllocation, f1HaySpans, NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK, isGrazingPaddockWindow } from './f1-close-allocation.js';
import { deriveEventStartDate, deriveEventStartTime } from '../features/events/rotation-calendar/location-metrics.js';
import { resolveEventCloseTime } from './primitives/windows.js';

/**
 * Pick pre-graze paddock_observation for a paddock window (DMI-8 / dashboard).
 * Prefer sourceId === pw.id; else newest same-location open/event observation.
 */
export function pickPreGraze(pw, observations = []) {
  // #621 / Mt1: no_pasture windows never borrow a prior same-paddock pre-graze.
  if (!isGrazingPaddockWindow(pw)) return null;
  const candidates = (observations || [])
    .filter((o) => o.locationId === pw.locationId && o.type === 'open' && o.source === 'event');
  return candidates.find((o) => o.sourceId === pw.id)
    || [...candidates].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0]
    || null;
}

/**
 * Aggregate standing forage across open paddock windows (A1+B1+C1).
 * Sums FOR-1 per open grazing land PW using shared pickPreGraze; missing usable
 * pre-graze contributes 0 DM; display height is area-weighted over PWs with height.
 * Confinement and no_pasture windows are skipped (OI-0209 / #621 Mt1).
 * Uses the registered FOR-1 formula (no utilization) so single-PW cards stay stable.
 *
 * @param {Array} openPws
 * @param {object} opts
 * @param {Array} [opts.observations]
 * @param {object} [opts.locations] locationId -> { areaHa, type, forageTypeId? }
 * @param {object} [opts.forageTypes] locationId -> { dmKgPerCmPerHa, minResidualHeightCm }
 * @param {Function} [opts.for1Fn] FOR-1 calc fn
 * @param {number} [opts.defaultCoverPct=80]
 * @returns {{ availableDmKg: number, heightCm: number|null, missingPreGraze: number, landOpenCount: number, withUsablePreGraze: number, partial: boolean }}
 */
export function aggregateOpenPaddockForage(openPws, {
  observations = [],
  locations = {},
  forageTypes = {},
  for1Fn = null,
  defaultCoverPct = 80,
} = {}) {
  let availableDmKg = 0;
  let heightAreaSum = 0;
  let heightCmAreaProduct = 0;
  let missingPreGraze = 0;
  let landOpenCount = 0;
  let withUsablePreGraze = 0;

  for (const pw of openPws || []) {
    const loc = locations[pw.locationId];
    // OI-0209 / #621: confinement and no_pasture contribute no standing forage
    // and must not borrow another event's pre-graze.
    if (isConfinementLocation(loc) || !isGrazingPaddockWindow(pw)) continue;
    landOpenCount += 1;

    const obs = pickPreGraze(pw, observations);
    const hasHeight = !!(obs && obs.forageHeightCm);
    const areaHa = loc?.areaHa ?? 0;
    const areaPct = pw.areaPct ?? 100;
    const effectiveArea = effectiveAreaHa({ locationId: 'loc', areaPct }, { loc: { areaHa } });

    if (!hasHeight) {
      missingPreGraze += 1;
    } else if (effectiveArea > 0) {
      heightAreaSum += effectiveArea;
      heightCmAreaProduct += obs.forageHeightCm * effectiveArea;
    }

    const ft = forageTypes[pw.locationId];
    if (!hasHeight || !ft?.dmKgPerCmPerHa || !(areaHa > 0) || !for1Fn) {
      continue;
    }

    const residualCm = ft.minResidualHeightCm ?? 5;
    const coverPct = obs.forageCoverPct ?? defaultCoverPct;
    const dm = for1Fn({
      forageHeightCm: obs.forageHeightCm,
      residualHeightCm: residualCm,
      areaHectares: areaHa,
      areaPct,
      coverPct,
      dmKgPerCmPerHa: ft.dmKgPerCmPerHa,
    });
    availableDmKg += Math.max(0, dm);
    withUsablePreGraze += 1;
  }

  return {
    availableDmKg,
    heightCm: heightAreaSum > 0 ? heightCmAreaProduct / heightAreaSum : null,
    missingPreGraze,
    landOpenCount,
    withUsablePreGraze,
    partial: landOpenCount > 0 && missingPreGraze > 0 && withUsablePreGraze > 0,
  };
}


// DMI-1: Consumed DM from Feed
registerCalc({
  name: 'DMI-1',
  title: 'Consumed DM from Feed',
  category: 'dmi',
  description: 'Total DM consumed from stored feed, adjusted for residual',
  formula: 'consumed_dm = sum(qty × dm_pct/100) - remaining_dm',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.2 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  screens: ['dashboard'],
  connector: { tools: ['herd_intake'] },
  notes: 'v2 fix: residual applied by check date, not array index. event_feed_check_items are time-filtered.',
  inputs: [
    { name: 'entries', type: 'array', unit: '{ qtyKg, dmPct }' },
    { name: 'remainingDmKg', type: 'number', unit: 'kg' },
  ],
  output: { type: 'number', unit: 'kg' },
  example: {
    inputs: { entries: [{ qtyKg: 100, dmPct: 88 }, { qtyKg: 50, dmPct: 90 }], remainingDmKg: 10 },
    output: 123,
  },
  fn({ entries, remainingDmKg }) {
    const totalDelivered = entries.reduce((sum, e) => sum + e.qtyKg * (e.dmPct / 100), 0);
    return totalDelivered - remainingDmKg;
  },
});

// DMI-1a: startedUnits Display
registerCalc({
  name: 'DMI-1a',
  title: 'startedUnits Display',
  category: 'dmi',
  description: '"Started: X units" shown on feed check sheet — last check remaining + new entries since check',
  formula: 'started_units = last_check_remaining + new_entries_since_check',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.2 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  connector: { tools: ['herd_intake'] },
  notes: 'v2 fix: was all-time cumulative. Display with .toFixed(1). Both main sheet AND move wizard must implement.',
  inputs: [
    { name: 'lastCheckRemaining', type: 'number', unit: 'units' },
    { name: 'newEntriesSinceCheck', type: 'number', unit: 'units' },
  ],
  output: { type: 'number', unit: 'units (display .toFixed(1))' },
  example: {
    inputs: { lastCheckRemaining: 3.5, newEntriesSinceCheck: 2 },
    output: 5.5,
  },
  fn({ lastCheckRemaining, newEntriesSinceCheck }) {
    return lastCheckRemaining + newEntriesSinceCheck;
  },
});

// DMI-2: Daily DMI Target
registerCalc({
  name: 'DMI-2',
  title: 'Daily DMI Target',
  category: 'dmi',
  description: 'Total daily DM demand for a group, lactation-aware',
  formula: 'group_dmi_kg_per_day = headCount × avgWeightKg × (isLactating ? dmiPctLactating : dmiPct) / 100',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.2 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  screens: ['dashboard', 'event', 'feed', 'reports'],
  connector: { tools: ['herd_intake'] },
  notes: 'v2 fix: no lactation adjustment in v1. isLactating comes from lactationStatusOn (calving and weaning records, compute-on-read).',
  inputs: [
    { name: 'headCount', type: 'integer', unit: 'head' },
    { name: 'avgWeightKg', type: 'number', unit: 'kg' },
    { name: 'dmiPct', type: 'number', unit: '%', configKey: 'animal_classes.dmi_pct' },
    { name: 'dmiPctLactating', type: 'number', unit: '%', configKey: 'animal_classes.dmi_pct_lactating' },
    { name: 'isLactating', type: 'boolean', unit: 'derived' },
  ],
  output: { type: 'number', unit: 'kg/day' },
  example: {
    inputs: { headCount: 20, avgWeightKg: 500, dmiPct: 2.5, dmiPctLactating: 3.0, isLactating: false },
    output: 250,
  },
  fn({ headCount, avgWeightKg, dmiPct, dmiPctLactating, isLactating }) {
    const pct = isLactating ? dmiPctLactating : dmiPct;
    return headCount * avgWeightKg * (pct / 100);
  },
});

// DMI-3: Event Daily DMI
registerCalc({
  name: 'DMI-3',
  title: 'Event Daily DMI',
  category: 'dmi',
  description: 'Combined daily DMI for all active groups on an event',
  formula: 'total_event_dmi_kg_per_day = sum(groupDmiKgPerDay) for active event_group_windows',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.2 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  connector: { tools: ['herd_intake'] },
  inputs: [
    { name: 'groupDmiTargets', type: 'array', unit: '{ groupDmiKgPerDay }' },
  ],
  output: { type: 'number', unit: 'kg/day' },
  example: {
    inputs: { groupDmiTargets: [{ groupDmiKgPerDay: 250 }, { groupDmiKgPerDay: 150 }] },
    output: 400,
  },
  fn({ groupDmiTargets }) {
    return groupDmiTargets.reduce((sum, g) => sum + g.groupDmiKgPerDay, 0);
  },
});

// DMI-4: Pasture vs Stored Feed Split
registerCalc({
  name: 'DMI-4',
  title: 'Pasture vs Stored Feed Split',
  category: 'dmi',
  description: 'How much DMI came from pasture vs stored feed (mass balance)',
  formula: 'pasture_dmi_kg = min(available_pasture, max(0, total_dmi - stored_consumed)); pasture_pct = pasture_dmi / total_dmi × 100',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.2 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  screens: ['dashboard'],
  connector: { tools: ['herd_intake'] },
  notes: 'Pasture never goes negative. When availablePastureDmKg is passed, pasture also cannot exceed that FOR-1 estimate; demand beyond it stays with stored feed. storedDmiKg remains the stored-consumed input.',
  inputs: [
    { name: 'totalDmiKg', type: 'number', unit: 'kg' },
    { name: 'storedConsumedKg', type: 'number', unit: 'kg' },
    { name: 'availablePastureDmKg', type: 'number', unit: 'kg', notes: 'Optional FOR-1 cap. Omit to floor at 0 only.' },
  ],
  output: { type: 'object', shape: '{ pastureDmiKg, storedDmiKg, pasturePct }', unit: 'kg / %' },
  example: {
    inputs: { totalDmiKg: 400, storedConsumedKg: 100 },
    output: { pastureDmiKg: 300, storedDmiKg: 100, pasturePct: 75 },
  },
  fn({ totalDmiKg, storedConsumedKg, availablePastureDmKg }) {
    let pastureDmiKg = Math.max(0, totalDmiKg - storedConsumedKg);
    if (typeof availablePastureDmKg === 'number' && Number.isFinite(availablePastureDmKg)) {
      pastureDmiKg = Math.min(Math.max(0, availablePastureDmKg), pastureDmiKg);
    }
    return {
      pastureDmiKg,
      storedDmiKg: storedConsumedKg,
      pasturePct: totalDmiKg > 0 ? (pastureDmiKg / totalDmiKg) * 100 : 0,
    };
  },
});

// DMI-5: Daily Stored DMI by Date
registerCalc({
  name: 'DMI-5',
  title: 'Daily Stored DMI by Date',
  category: 'dmi',
  description: 'Stored feed consumption on a specific date, spreading each interval between feed checks over local days by elapsed time',
  formula: 'intake_i = max(0, prevRemaining + delivered(prev, next] - nextRemaining); daily_stored_kg(d) = Σ_i intake_i × hours(d ∩ interval_i) / hours(interval_i)',
  source: 'GTHO rule',
  ruling: 'session_briefs/FEED_CHECK_PLAUSIBILITY_2026-11-17.md §3.3',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  connector: { tools: ['herd_intake'] },
  notes: 'Shared split elapsedDayShares (feed-pools.js) for the pool path and the older non-pool path. Days are local calendar dates; hours are real elapsed hours (23 h / 25 h on DST days); a missing clock is local midnight, so time-less checks split by whole days. A day is measured only when a check dated on or before it and one dated after it exist. On the first check\'s date, hours before that check take the first interval\'s rate. This registry fn is the one-interval rate with daysBetweenChecks = elapsed hours ÷ 24.',
  inputs: [
    { name: 'prevCheckRemainingKg', type: 'number', unit: 'kg' },
    { name: 'nextCheckRemainingKg', type: 'number', unit: 'kg' },
    { name: 'daysBetweenChecks', type: 'number', unit: 'days (elapsed hours ÷ 24)' },
  ],
  output: { type: 'number', unit: 'kg/day' },
  example: {
    inputs: { prevCheckRemainingKg: 200, nextCheckRemainingKg: 150, daysBetweenChecks: 5 },
    output: 10,
  },
  fn({ prevCheckRemainingKg, nextCheckRemainingKg, daysBetweenChecks }) {
    if (daysBetweenChecks <= 0) return 0;
    return (prevCheckRemainingKg - nextCheckRemainingKg) / daysBetweenChecks;
  },
});

// DMI-6: DMI Variance (Confinement)
registerCalc({
  name: 'DMI-6',
  title: 'DMI Variance (Confinement)',
  category: 'dmi',
  description: 'Actual vs expected DMI for confinement events',
  formula: 'variance_kg = actual - expected; variance_pct = variance_kg / expected × 100',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.2 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  connector: { tools: ['herd_intake'] },
  inputs: [
    { name: 'actualConsumedKg', type: 'number', unit: 'kg' },
    { name: 'expectedDmiKg', type: 'number', unit: 'kg' },
  ],
  output: { type: 'object', shape: '{ varianceKg, variancePct }', unit: 'kg / %' },
  example: {
    inputs: { actualConsumedKg: 380, expectedDmiKg: 400 },
    output: { varianceKg: -20, variancePct: -5 },
  },
  fn({ actualConsumedKg, expectedDmiKg }) {
    const varianceKg = actualConsumedKg - expectedDmiKg;
    return {
      varianceKg,
      variancePct: expectedDmiKg > 0 ? (varianceKg / expectedDmiKg) * 100 : 0,
    };
  },
});

// DMI-7: Grass DMI by Paddock
registerCalc({
  name: 'DMI-7',
  title: 'Grass DMI by Paddock',
  category: 'dmi',
  description: 'Per-paddock grass consumption using mass balance per paddock window',
  formula: 'grass_dmi_kg = window_dmi_kg - stored_feed_in_window_kg',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.2 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  connector: { tools: ['herd_intake'] },
  inputs: [
    { name: 'windowDmiKg', type: 'number', unit: 'kg' },
    { name: 'storedFeedInWindowKg', type: 'number', unit: 'kg' },
  ],
  output: { type: 'number', unit: 'kg' },
  example: {
    inputs: { windowDmiKg: 500, storedFeedInWindowKg: 80 },
    output: 420,
  },
  fn({ windowDmiKg, storedFeedInWindowKg }) {
    return windowDmiKg - storedFeedInWindowKg;
  },
});

// FOR-1: Standing Forage DM
registerCalc({
  name: 'FOR-1',
  primitives: ['area.effectiveHa', 'feed.dmKg'],
  title: 'Standing Forage DM',
  category: 'forage',
  description: 'Harvestable dry matter available for grazing',
  formula: 'available_dm_kg = (forage_height_cm - residual_height_cm) × area_ha × cover_pct/100 × dm_kg_per_cm_per_ha',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.3 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.3',
  screens: ['dashboard', 'locations'],
  connector: { tools: ['paddock_readiness', 'paddock_fertility_response'] },
  notes: 'v2 fix: per-forage-type utilization_pct (not global). Strip grazing: use area_ha × area_pct/100.',
  inputs: [
    { name: 'forageHeightCm', type: 'number', unit: 'cm' },
    { name: 'residualHeightCm', type: 'number', unit: 'cm' },
    { name: 'areaHectares', type: 'number', unit: 'ha' },
    { name: 'areaPct', type: 'number', unit: '%', notes: 'Strip grazing only; use 100 for whole paddock' },
    { name: 'coverPct', type: 'number', unit: '%' },
    { name: 'dmKgPerCmPerHa', type: 'number', unit: 'kg/cm/ha', configKey: 'forage_types.dm_kg_per_cm_per_ha' },
  ],
  output: { type: 'number', unit: 'kg' },
  example: {
    inputs: { forageHeightCm: 25, residualHeightCm: 5, areaHectares: 2, areaPct: 100, coverPct: 80, dmKgPerCmPerHa: 110 },
    output: 3520,
  },
  fn({ forageHeightCm, residualHeightCm, areaHectares, areaPct, coverPct, dmKgPerCmPerHa }) {
    const grazableHeight = forageHeightCm - residualHeightCm;
    const effectiveArea = effectiveAreaHa({ locationId: 'loc', areaPct }, { loc: { areaHectares } });
    return grazableHeight * effectiveArea * (coverPct / 100) * dmKgPerCmPerHa;
  },
});

// FOR-2: Available AUDs
registerCalc({
  name: 'FOR-2',
  title: 'Available AUDs',
  category: 'forage',
  description: 'Animal unit days a location can support',
  formula: 'available_auds = available_dm_kg / dm_per_aud_kg',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.3 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.3',
  screens: ['dashboard'],
  connector: { tools: ['paddock_readiness'] },
  inputs: [
    { name: 'availableDmKg', type: 'number', unit: 'kg' },
    { name: 'dmPerAudKg', type: 'number', unit: 'kg/AUD' },
  ],
  output: { type: 'number', unit: 'AUDs' },
  example: {
    inputs: { availableDmKg: 3520, dmPerAudKg: 11 },
    output: 320,
  },
  fn({ availableDmKg, dmPerAudKg }) {
    if (dmPerAudKg <= 0) return 0;
    return availableDmKg / dmPerAudKg;
  },
});

// FOR-3: Estimated Graze Days
registerCalc({
  name: 'FOR-3',
  title: 'Estimated Graze Days',
  category: 'forage',
  description: 'How many days a group can graze a location',
  formula: 'days = round2(available_dm_kg / group_dmi_kg_per_day)',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.3 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.3',
  screens: ['dashboard'],
  connector: { tools: ['paddock_readiness'] },
  inputs: [
    { name: 'availableDmKg', type: 'number', unit: 'kg' },
    { name: 'groupDmiKgPerDay', type: 'number', unit: 'kg/day' },
  ],
  output: { type: 'number', unit: 'days' },
  example: {
    inputs: { availableDmKg: 3520, groupDmiKgPerDay: 400 },
    output: 8.8,
  },
  fn({ availableDmKg, groupDmiKgPerDay }) {
    if (groupDmiKgPerDay <= 0) return 0;
    return Math.round((availableDmKg / groupDmiKgPerDay) * 100) / 100;
  },
});

// FOR-4: Days Remaining (Active Event)
registerCalc({
  name: 'FOR-4',
  title: 'Days Remaining (Active Event)',
  category: 'forage',
  description: 'How many more days animals can stay on current location',
  formula: 'days_remaining = round2((remaining_stored_dm + forage_estimate_kg) / group_dmi_kg_per_day)',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.3 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.3',
  screens: ['dashboard', 'event'],
  connector: { tools: ['event_feed_outlook'] },
  inputs: [
    { name: 'remainingStoredDmKg', type: 'number', unit: 'kg' },
    { name: 'forageEstimateKg', type: 'number', unit: 'kg' },
    { name: 'groupDmiKgPerDay', type: 'number', unit: 'kg/day' },
  ],
  output: { type: 'number', unit: 'days' },
  example: {
    inputs: { remainingStoredDmKg: 200, forageEstimateKg: 1800, groupDmiKgPerDay: 400 },
    output: 5,
  },
  fn({ remainingStoredDmKg, forageEstimateKg, groupDmiKgPerDay }) {
    if (groupDmiKgPerDay <= 0) return 0;
    return Math.round(((remainingStoredDmKg + forageEstimateKg) / groupDmiKgPerDay) * 100) / 100;
  },
});

// FOR-5: Stocking Efficiency
registerCalc({
  name: 'FOR-5',
  title: 'Stocking Efficiency',
  category: 'forage',
  description: 'Actual AUDs used vs estimated AUDs available',
  formula: 'efficiency_pct = actual_auds / estimated_auds × 100',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.3 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.3',
  connector: { tools: ['herd_intake'] },
  inputs: [
    { name: 'actualAuds', type: 'number', unit: 'AUDs', notes: 'forage AUDs (OI-0343)' },
    { name: 'estimatedAuds', type: 'number', unit: 'AUDs' },
  ],
  output: { type: 'number', unit: '%' },
  example: {
    inputs: { actualAuds: 288, estimatedAuds: 320 },
    output: 90,
  },
  fn({ actualAuds, estimatedAuds }) {
    if (estimatedAuds <= 0) return 0;
    return (actualAuds / estimatedAuds) * 100;
  },
});

// CST-1: Feed Entry Cost
registerCalc({
  name: 'CST-1',
  title: 'Feed Entry Cost',
  category: 'cost',
  description: 'Cost of feed deliveries for an event',
  formula: 'cost = sum(qty × cost_per_unit)',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.5 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.5',
  screens: ['dashboard', 'event', 'reports'],
  connector: { tools: ['farm_costs'] },
  inputs: [
    { name: 'entries', type: 'array', unit: '{ qtyUnits, costPerUnit }' },
  ],
  output: { type: 'number', unit: '$' },
  example: {
    inputs: { entries: [{ qtyUnits: 10, costPerUnit: 15 }, { qtyUnits: 5, costPerUnit: 20 }] },
    output: 250,
  },
  fn({ entries }) {
    return entries.reduce((sum, e) => sum + e.qtyUnits * e.costPerUnit, 0);
  },
});

// CST-2: Batch Unit Cost
registerCalc({
  name: 'CST-2',
  title: 'Batch Unit Cost',
  category: 'cost',
  description: 'Unit cost of a batch (bidirectional)',
  formula: 'cost_per_unit = cost_total / quantity_original',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.5 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.5',
  connector: { tools: ['farm_costs'] },
  inputs: [
    { name: 'costTotal', type: 'number', unit: '$' },
    { name: 'quantityOriginal', type: 'number', unit: 'units' },
  ],
  output: { type: 'number', unit: '$/unit' },
  example: {
    inputs: { costTotal: 750, quantityOriginal: 50 },
    output: 15,
  },
  fn({ costTotal, quantityOriginal }) {
    if (quantityOriginal <= 0) return 0;
    return costTotal / quantityOriginal;
  },
});

// FED-1: Effective Feed Residual
registerCalc({
  name: 'FED-1',
  title: 'Effective Feed Residual',
  category: 'feed',
  description: 'Current remaining feed percentage from latest check',
  formula: 'remaining_pct = remaining_quantity / total_delivered × 100',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.6 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  connector: { tools: ['stored_feed_budget'] },
  inputs: [
    { name: 'remainingQuantity', type: 'number', unit: 'units' },
    { name: 'totalDelivered', type: 'number', unit: 'units' },
  ],
  output: { type: 'number', unit: '%' },
  example: {
    inputs: { remainingQuantity: 8, totalDelivered: 20 },
    output: 40,
  },
  fn({ remainingQuantity, totalDelivered }) {
    if (totalDelivered <= 0) return 0;
    return (remainingQuantity / totalDelivered) * 100;
  },
});

// FED-2: Feed DM Delivered to Date
registerCalc({
  name: 'FED-2',
  primitives: ['time.calendar'],
  title: 'Feed DM Delivered to Date',
  category: 'feed',
  description: 'Total DM delivered to a paddock by a cutoff date',
  formula: 'total_dm_kg = sum(qty × dm_pct/100) where entry_date ≤ cutoff_date',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.6 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Time-filtering is critical — do not count future deliveries when computing past checks.',
  inputs: [
    { name: 'entries', type: 'array', unit: '{ qtyKg, dmPct, entryDate }' },
    { name: 'cutoffDate', type: 'date', unit: 'ISO date' },
  ],
  output: { type: 'number', unit: 'kg' },
  example: {
    inputs: {
      entries: [
        { qtyKg: 100, dmPct: 88, entryDate: '2024-06-01' },
        { qtyKg: 50, dmPct: 90, entryDate: '2024-06-05' },
        { qtyKg: 50, dmPct: 88, entryDate: '2024-06-10' },
      ],
      cutoffDate: '2024-06-06',
    },
    output: 133,
  },
  fn({ entries, cutoffDate }) {
    return entries
      .filter(e => calendarDaysBetween(e.entryDate, cutoffDate) >= 0)
      .reduce((sum, e) => sum + e.qtyKg * (e.dmPct / 100), 0);
  },
});

// FED-3: Organic Matter Residual
registerCalc({
  name: 'FED-3',
  title: 'Organic Matter Residual',
  category: 'feed',
  description: 'Organic matter remaining from feed (OM ≈ DM × 0.93)',
  formula: 'om_kg = remaining_dm_kg × 0.93',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.6 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  connector: { tools: ['stored_feed_budget'] },
  inputs: [
    { name: 'remainingDmKg', type: 'number', unit: 'kg' },
  ],
  output: { type: 'number', unit: 'kg' },
  example: {
    inputs: { remainingDmKg: 100 },
    output: 93,
  },
  fn({ remainingDmKg }) {
    return remainingDmKg * 0.93;
  },
});

// FOR-6: Forecast Standing DM at Date
registerCalc({
  name: 'FOR-6',
  primitives: ['time.calendar'],
  title: 'Forecast Standing DM at Date',
  category: 'forage',
  description: 'Projected standing dry matter for a paddock at a future date, used by rotation calendar future forecast blocks',
  formula: "forecast_dm_kg = (residual_height_cm + growth_cm_per_day × days_since_close) × effective_area_ha × cover_pct/100 × dm_kg_per_cm_per_ha, where effective_area_ha = area_hectares × area_pct/100 and days_since_close = calendar days from observed_at to target_date; target_date < observed_at → forecast_dm_kg = 0, confidence = 'min'",
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.3 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.3',
  connector: { tools: ['paddock_readiness'] },
  notes: 'Forecast-only: target_date < observed_at is invalid. Strip grazing: each strip has its own close observation and forecast curve; whole-paddock forecast = sum of strip forecasts.',
  inputs: [
    { name: 'observedAt', type: 'date', unit: 'ISO date', notes: 'Close observation date (dated at paddock window close in farm zone, blank = noon)' },
    { name: 'residualHeightCm', type: 'number', unit: 'cm' },
    { name: 'targetDate', type: 'date', unit: 'ISO date' },
    { name: 'areaHectares', type: 'number', unit: 'ha' },
    { name: 'areaPct', type: 'number', unit: '%', notes: 'Strip grazing only; use 100 for whole paddock' },
    { name: 'coverPct', type: 'number', unit: '%' },
    { name: 'dmKgPerCmPerHa', type: 'number', unit: 'kg/cm/ha', configKey: 'forage_types.dm_kg_per_cm_per_ha' },
    { name: 'growthCmPerDay', type: 'number', unit: 'cm/day', configKey: 'forage_types.growth_cm_per_day' },
    { name: 'recoveryMinDays', type: 'integer', unit: 'days' },
    { name: 'recoveryMaxDays', type: 'integer', unit: 'days' },
  ],
  output: { type: 'object', shape: '{ forecastDmKg, confidence }', unit: 'kg / enum' },
  example: {
    inputs: {
      observedAt: '2024-06-01', residualHeightCm: 5, targetDate: '2024-06-22',
      areaHectares: 2, areaPct: 100, coverPct: 80, dmKgPerCmPerHa: 110,
      growthCmPerDay: 0.5, recoveryMinDays: 21, recoveryMaxDays: 35,
    },
    output: { forecastDmKg: 2728, confidence: 'min' },
  },
  fn({ observedAt, residualHeightCm, targetDate, areaHectares, areaPct, coverPct, dmKgPerCmPerHa, growthCmPerDay, recoveryMinDays, recoveryMaxDays }) {
    const daysSinceClose = calendarDaysBetween(observedAt, targetDate);
    if (daysSinceClose < 0) return { forecastDmKg: 0, confidence: 'min' };

    const effectiveArea = areaHectares * ((areaPct ?? 100) / 100);
    const grownHeight = growthCmPerDay * daysSinceClose;
    const totalHeight = residualHeightCm + grownHeight;
    const forecastDmKg = totalHeight * effectiveArea * (coverPct / 100) * dmKgPerCmPerHa;

    let confidence;
    if (daysSinceClose <= recoveryMinDays) {
      confidence = 'min';
    } else if (daysSinceClose < recoveryMaxDays) {
      confidence = 'mid';
    } else if (daysSinceClose === recoveryMaxDays) {
      confidence = 'max';
    } else {
      confidence = 'past_max';
    }

    return { forecastDmKg, confidence };
  },
});

// FED-4: Manure Batch Remaining
registerCalc({
  name: 'FED-4',
  title: 'Manure Batch Remaining',
  category: 'feed',
  description: 'Volume of manure left to apply (min 0)',
  formula: 'remaining_kg = max(0, total_kg - sum(applied_kg))',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.6 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  connector: { tools: ['stored_feed_budget'] },
  inputs: [
    { name: 'totalKg', type: 'number', unit: 'kg' },
    { name: 'transactions', type: 'array', unit: '{ appliedKg }' },
  ],
  output: { type: 'number', unit: 'kg' },
  example: {
    inputs: { totalKg: 5000, transactions: [{ appliedKg: 1500 }, { appliedKg: 2000 }] },
    output: 1500,
  },
  fn({ totalKg, transactions }) {
    const applied = transactions.reduce((sum, t) => sum + t.appliedKg, 0);
    return Math.max(0, totalKg - applied);
  },
});

// FED-5: Manure Batch Remaining NPK
registerCalc({
  name: 'FED-5',
  title: 'Manure Batch Remaining NPK',
  category: 'feed',
  description: 'NPK composition of remaining manure (proportional to volume remaining)',
  formula: 'remaining_npk = total_npk × (remaining_kg / total_kg)',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.6 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  connector: { tools: ['stored_feed_budget'] },
  inputs: [
    { name: 'totalNKg', type: 'number', unit: 'kg' },
    { name: 'totalPKg', type: 'number', unit: 'kg' },
    { name: 'totalKKg', type: 'number', unit: 'kg' },
    { name: 'remainingKg', type: 'number', unit: 'kg' },
    { name: 'totalKg', type: 'number', unit: 'kg' },
  ],
  output: { type: 'object', shape: '{ nKg, pKg, kKg }', unit: 'kg' },
  example: {
    inputs: { totalNKg: 20, totalPKg: 8, totalKKg: 15, remainingKg: 2500, totalKg: 5000 },
    output: { nKg: 10, pKg: 4, kKg: 7.5 },
  },
  fn({ totalNKg, totalPKg, totalKKg, remainingKg, totalKg }) {
    if (totalKg <= 0) return { nKg: 0, pKg: 0, kKg: 0 };
    const ratio = remainingKg / totalKg;
    return {
      nKg: totalNKg * ratio,
      pKg: totalPKg * ratio,
      kKg: totalKKg * ratio,
    };
  },
});

// DMI-8: Daily DMI Breakdown (cascade bucket model — OI-0119)
// Canonical spec: V2_CALCULATION_SPEC.md §4.2 DMI-8.
//
// Five statuses: actual, estimated, needs_check, no_animals, no_pasture_data.
// Cascade allocation per day: pasture → stored → deficit.
// Source-event bridge is date-routed by the caller (not inside DMI-8).
registerCalc({
  name: 'DMI-8',
  primitives: ['feed.dmKg', 'windows.groupPresence', 'time.presence'],
  title: 'Daily DMI Breakdown by Date (3-Day Chart)',
  category: 'dmi',
  description: 'Per-day DMI breakdown via cascade bucket walk (pasture → stored → deficit). Five statuses: actual | estimated | needs_check | no_animals | no_pasture_data.',
  formula: 'See V2_CALCULATION_SPEC.md §4.2 DMI-8 for the full cascade model.',
  source: 'GTHO rule',
  ruling: 'V2_CALCULATION_SPEC.md §4.2 (APPROVED spec; no separate ruling recorded)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  screens: ['dashboard', 'event'],
  connector: { tools: ['event_feed_outlook'] },
  inputs: [
    { name: 'event', type: 'object', unit: '{ id, dateIn, dateOut, sourceEventId } — dateIn is the DERIVED event start (getEventStartDate); caller decorates since events.date_in was dropped in migration 028 (OI-0117)' },
    { name: 'date', type: 'string', unit: 'YYYY-MM-DD' },
    { name: 'groupWindows', type: 'array', unit: '{ groupId, headCount, avgWeightKg, dateJoined, dateLeft } — no class column; per-class DMI % comes from members (OI-0279)' },
    { name: 'memberships', type: 'array', unit: '{ groupId, animalId, dateJoined, dateLeft }' },
    { name: 'animals', type: 'array', unit: '{ id, classId, isBulk, bulkHeadCount }' },
    { name: 'animalWeightRecords', type: 'array', unit: '{ animalId, weightKg, date }' },
    { name: 'feedEntries', type: 'array', unit: '{ batchId, locationId, date, quantity }' },
    { name: 'feedChecks', type: 'array', unit: '{ id, date }' },
    { name: 'feedCheckItems', type: 'array', unit: '{ feedCheckId, batchId, locationId, remainingQuantity }' },
    { name: 'batches', type: 'object', unit: '{ [batchId]: { weightPerUnitKg, dmPct } } — for DM conversion of feed entries + check items' },
    { name: 'feedTypes', type: 'array', unit: 'feed type rows (same as Locations F1 hayArgs; optional — feedSnapshot also falls back to batch.feedTypeId)' },
    { name: 'paddockWindows', type: 'array', unit: '{ id, eventId, locationId, dateOpened, dateClosed, areaPct }' },
    { name: 'observations', type: 'array', unit: 'paddock_observations[] (type=open, source=event). Calc picks per-window via locationId + sourceId fallback.' },
    { name: 'forageTypes', type: 'object', unit: '{ [locationId]: { dmKgPerCmPerHa, minResidualHeightCm, utilizationPct } }' },
    { name: 'locations', type: 'object', unit: '{ [locationId]: { type, areaHa, forageTypeId? } } — type is authoritative (confinement contributes zero pasture); areaHa = areaHectares ?? areaHa (caller handles fallback)' },
    { name: 'animalClasses', type: 'object', unit: '{ [classId]: { id, species, role, defaultWeightKg, dmiPct, dmiPctLactating, excretion*Rate } } — every class (OI-0279)' },
  ],
  output: { type: 'object', shape: '{ status, measured?, totalDmiKg?, storedDmiKg?, pastureDmiKg?, deficitKg?, reason?, hint? }', unit: 'kg' },
  example: {
    inputs: {
      event: { id: 'evt-1', dateIn: '2026-04-10', dateOut: null, sourceEventId: null },
      date: '2026-04-10',
      groupWindows: [{ headCount: 20, avgWeightKg: 500, animalClassId: null, dateJoined: '2026-04-10', dateLeft: null }],
      memberships: null,
      animals: [],
      animalWeightRecords: [],
      feedEntries: [],
      feedChecks: [],
      feedCheckItems: [],
      batches: {},
      paddockWindows: [
        {
          id: 'pw-1',
          eventId: 'evt-1',
          locationId: 'loc-1',
          dateOpened: '2026-04-10',
          dateClosed: null,
          areaPct: 100,
        },
      ],
      observations: [
        {
          id: 'obs-1',
          locationId: 'loc-1',
          type: 'open',
          source: 'event',
          sourceId: 'pw-1',
          forageHeightCm: 25,
          forageCoverPct: 80,
          createdAt: '2026-04-10T00:00:00Z',
        },
      ],
      forageTypes: { 'loc-1': { dmKgPerCmPerHa: 110, minResidualHeightCm: 5, utilizationPct: 100 } },
      locations: { 'loc-1': { areaHa: 2 } },
      animalClasses: {},
    },
    output: { status: 'estimated', totalDmiKg: 125, pastureDmiKg: 125, storedDmiKg: 0, deficitKg: 0 },
  },
  fn({ event, date, groupWindows, memberships, animals, animalWeightRecords,
       calvingRecords, animalLactationPeriods, feedEntries, feedChecks, feedCheckItems, batches, feedTypes,
       paddockWindows, observations, forageTypes, locations, animalClasses }) {

    // ---- Helpers -----------------------------------------------------------

    // Event-scoped collections: rows from another event must not change this
    // cascade (OI-0209). Rows without eventId stay (unit fixtures).
    const sameEvent = (row) => !row?.eventId || row.eventId === event.id;
    feedEntries = (feedEntries || []).filter(sameEvent);
    feedChecks = (feedChecks || []).filter(sameEvent);
    paddockWindows = (paddockWindows || []).filter(sameEvent);
    groupWindows = (groupWindows || []).filter(sameEvent);
    const checkIds = new Set((feedChecks || []).map((c) => c.id));
    feedCheckItems = (feedCheckItems || []).filter((item) => !item?.feedCheckId || checkIds.has(item.feedCheckId));


    // Daily demand (OI-0091: live recompute for open windows). Part B: each
    // group window counts for its own hours on the day (S4), cut to this
    // event's span; the close day ends at the S6 close or the window's own
    // earlier timeLeft. No close-day dateLeft shift and no second event
    // fraction (ruling 2).
    const demandEvent = { id: event.id, dateIn: event.dateIn, dateOut: event.dateOut ?? null, timeOut: event.timeOut ?? null };
    const demandBase = {
      groupWindows, memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods,
      event: demandEvent, paddockWindows,
    };
    // Full-day rate (kg / day) of the groups present on dt: FOR-4's
    // denominator and the actual-bar total (a rate, not a day amount).
    function dailyRate(dt) {
      return groupWindowsDailyRateKg(dt, demandBase);
    }
    // Estimated path (ruling 12): the event span starts at the first-day clock
    // (earliest stored-feed delivery, else paddock open, else group join) and
    // ends at the S6 close; a group's day amount is its overlap with that span.
    const estimatedClip = {
      startMs: event.dateIn ? firstDayClockMs(event.dateIn, { feedEntries, paddockWindows, groupWindows }) : -Infinity,
      endMs: event.dateOut ? lastDayCloseMs(event.dateOut, { event, paddockWindows, groupWindows }) : Infinity,
    };
    function estimatedNeed(dt) {
      return groupWindowsDailyDmiKg(dt, { ...demandBase, clip: estimatedClip });
    }

    // Shared paddock_observations picker (exported pickPreGraze).
    function pickPreGrazeLocal(pw) {
      return pickPreGraze(pw, observations);
    }

    // FOR-1: initial standing DM for a window. Returns 0 if inputs missing.
    // Emits hint='assumed_full_cover' when cover is null but height is present.
    function for1ForWindow(pw) {
      const ft = forageTypes?.[pw.locationId];
      const loc = locations?.[pw.locationId];
      // OI-0209: confinement contributes zero pasture, even with stale forage/area.
      // #613 / Mt1: no_pasture windows also contribute zero and must not borrow
      // another event's same-paddock pre-graze via pickPreGraze.
      if (isConfinementLocation(loc) || !isGrazingPaddockWindow(pw)) return { dm: 0, hint: null };
      const obs = pickPreGrazeLocal(pw);
      if (!obs || !obs.forageHeightCm || !ft?.dmKgPerCmPerHa || !loc?.areaHa) {
        return { dm: 0, hint: null };
      }
      const residualCm = ft.minResidualHeightCm ?? 5;
      const grazable = obs.forageHeightCm - residualCm;
      if (grazable <= 0) return { dm: 0, hint: null };
      const coverNull = obs.forageCoverPct == null;
      const coverPct = coverNull ? 100 : obs.forageCoverPct;
      const utilization = ft.utilizationPct ?? 100;
      const effectiveArea = effectiveAreaHa({ locationId: 'loc', areaPct: pw.areaPct }, { loc: { areaHa: loc.areaHa } });
      const dm = grazable * effectiveArea * (coverPct / 100) * (utilization / 100) * ft.dmKgPerCmPerHa;
      return { dm, hint: coverNull ? 'assumed_full_cover' : null };
    }

    // Convert a feed-entry quantity (batch units) to kg DM. Removals subtract.
    function entryDmKg(entry) {
      const snap = feedSnapshot(entry, batches);
      if (snap.weight == null || snap.dmPct == null) return 0;
      const sign = entry.entryType === 'removal' ? -1 : 1;
      // DMI-8 estimated: an unknown conversion counts 0 (its own unknown rule).
      return dmKg(sign * (entry.quantity ?? 0), snap) ?? 0;
    }

    function isAfterCheck(entry, check) {
      return rowInstant(entry.date, entry.time) > rowInstant(check.date, check.time);
    }

    // Convert a check item's remaining quantity to kg DM.
    function itemDmKg(item) {
      const snap = feedSnapshot(item, batches);
      if (snap.weight == null || snap.dmPct == null) return 0;
      return dmKg(item.remainingQuantity ?? 0, snap) ?? 0;
    }

    function sumCheckKg(check) {
      const items = feedCheckItems.filter(i => i.feedCheckId === check.id);
      return items.reduce((s, i) => s + itemDmKg(i), 0);
    }

    // Calendar step through the shared time primitive (the old local-midnight
    // + toISOString copy returned the previous day east of UTC).
    function dateAddDays(ymd, n) {
      return timeAddDays(ymd, n);
    }

    // Allocate demand across pasture + stored buckets per spec's table.
    // Mutates the passed bucket refs' .value and returns the day's allocation.
    function allocateDay(demand, pastureRef, storedRef) {
      const p = pastureRef.value;
      const s = storedRef.value;
      let pasture = 0, stored = 0, deficit = 0;
      if (p >= demand) {
        pasture = demand;
      } else if (p > 0) {
        pasture = p;
        const shortfall = demand - pasture;
        if (s >= shortfall) stored = shortfall;
        else { stored = Math.max(0, s); deficit = shortfall - stored; }
      } else {
        if (s >= demand) stored = demand;
        else { stored = Math.max(0, s); deficit = demand - stored; }
      }
      pastureRef.value = Math.max(0, p - pasture);
      storedRef.value = Math.max(0, s - stored);
      return { pasture, stored, deficit };
    }

    // ---- Step 0 — demand ---------------------------------------------------

    const totalDmiKg = dailyRate(date);
    if (totalDmiKg <= 0) return { status: 'no_animals' };

    // ---- Step 1 — gate: forage type + pre-graze per grazable land window ----

    const eventPws = (paddockWindows || []).filter(pw => pw.eventId === event.id);
    const openOnTarget = eventPws.filter(pw =>
      (pw.dateOpened || '9999-12-31') <= date &&
      (!pw.dateClosed || pw.dateClosed > date || (event.dateOut === date && pw.dateClosed === date)),
    );
    // No open windows on target date = no pasture to graze; treat as no_animals
    // rather than no_pasture_data (there's no window to CTA into). Windows that
    // close on dateOut still count so the last-day fraction can apply.
    if (openOnTarget.length === 0) return { status: 'no_animals' };

    const landOpenOnTarget = openOnTarget.filter(pw =>
      !isConfinementLocation(locations?.[pw.locationId]) && isGrazingPaddockWindow(pw));
    // OI-0209 / #613: true when every open window is confinement or no_pasture,
    // so a shortfall is deficit or stored feed, never estimated pasture.
    const pureConfinement = landOpenOnTarget.length === 0;

    let aggregateHint = null;
    // OI-0209 / #613: confinement and no_pasture windows skip forage/area/
    // pre-graze gates and never trigger no_pasture_data. Grazing land windows
    // in a mixed event still validate.
    for (const pw of landOpenOnTarget) {
      const loc = locations?.[pw.locationId];
      const ft = forageTypes?.[pw.locationId];
      if (!loc?.areaHa) {
        // Location row missing area — treat as missing forage type (user-fixable
        // in the Location edit sheet alongside forage type).
        return { status: 'no_pasture_data', reason: 'missing_forage_type', pwId: pw.id, locationId: pw.locationId };
      }
      if (!ft?.dmKgPerCmPerHa) {
        return { status: 'no_pasture_data', reason: 'missing_forage_type', pwId: pw.id, locationId: pw.locationId };
      }
      const obs = pickPreGrazeLocal(pw);
      if (!obs || !obs.forageHeightCm || obs.forageHeightCm <= 0) {
        return { status: 'no_pasture_data', reason: 'missing_observation', pwId: pw.id, locationId: pw.locationId };
      }
      if (obs.forageCoverPct == null) aggregateHint = 'assumed_full_cover';
    }

    // New shapes use independent pool anchors; old-only history keeps its exact
    // prior cascade. A partial pool observation must not zero any other pool.
    const poolMode = feedEntries.some(row => row.kind) || feedCheckItems.some(row => row.feedTypeId);
    const poolData = { eventId: event.id, entries: feedEntries, checks: feedChecks, items: feedCheckItems, batches };
    const poolRecords = poolMode ? poolHistory(poolData).records : [];
    if (poolMode && [...replayFeedPools(poolData, { through: rowInstant(date, '23:59:59.999') }).values()].some(pool => pool.d == null)) return { status: 'needs_check', reason: 'missing_conversion' };
    const storedByPool = new Map();

    // ---- Cascade walk setup ------------------------------------------------

    const startDate = event.dateIn;
    if (!startDate) return { status: 'needs_check' };

    // OI-0260 Ch1: known Al1 spans use the same allocation as Locations F1.
    // Dates must cover the full known span (not just through the query date)
    // so Sp-f totalDemand is the whole-span demand. Open stamp matches F1
    // (deriveEventStartDate/Time), including feedTypes on hayArgs.
    const al1LocationsById = new Map(
      Object.entries(locations || {}).map(([id, loc]) => [
        id,
        { ...loc, areaHectares: loc.areaHectares ?? loc.areaHa ?? loc.areaHectares },
      ]),
    );
    const al1OpenDate = deriveEventStartDate(event.id, { paddockWindows, groupWindows, event }) || startDate;
    const al1HayArgs = {
      eventId: event.id,
      openDate: al1OpenDate,
      openTime: deriveEventStartTime(event.id, al1OpenDate, { paddockWindows, groupWindows }),
      feedEntries,
      feedChecks,
      feedCheckItems,
      batches,
      feedTypes,
    };
    let al1End = date;
    for (const span of f1HaySpans(al1HayArgs).eventSpans || []) {
      if (span.endDate && span.endDate > al1End) al1End = span.endDate;
    }
    const al1Dates = [];
    {
      let cursorDate = startDate;
      let n = 0;
      while (cursorDate <= al1End && n++ < 400) {
        al1Dates.push(cursorDate);
        cursorDate = dateAddDays(cursorDate, 1);
      }
    }
    const al1CloseTime = resolveEventCloseTime(event.id, event.dateOut ?? null, event.timeOut ?? null, { paddockWindows, groupWindows });
    if (event.dateOut && event.dateOut > al1End) al1End = event.dateOut;
    if (event.dateOut && al1Dates.length && al1Dates[al1Dates.length - 1] < event.dateOut) {
      for (let d = dateAddDays(al1Dates[al1Dates.length - 1], 1), n = 0; d <= event.dateOut && n < 400; d = dateAddDays(d, 1), n += 1) al1Dates.push(d);
    }
    // F1 path: the day amount inside the event open instant → S6 close (ruling 2).
    const al1Clip = {
      startMs: timeLocalInstantMs(al1OpenDate, al1HayArgs.openTime || untimedClock()),
      endMs: event.dateOut ? timeLocalInstantMs(event.dateOut, al1CloseTime || untimedClock()) : Infinity,
    };
    const al1DemandByDate = new Map();
    for (const d of al1Dates) al1DemandByDate.set(d, groupWindowsDailyDmiKg(d, { ...demandBase, clip: al1Clip }));
    const al1ByDate = new Map();
    for (const d of al1Dates) {
      al1ByDate.set(d, al1EventDayAllocation({
        date: d,
        dates: al1Dates,
        hayArgs: al1HayArgs,
        demandByDate: al1DemandByDate,
        paddockWindows,
        locationsById: al1LocationsById,
        noPastureOnlyDayHay: NO_PASTURE_ONLY_DAY_HAY_SPAN_FALLBACK,
        // #541 Ch1: the event-wide allocation ends at the close instant.
        dateOut: event.dateOut ?? null,
        closeTime: al1CloseTime,
        through: al1End,
      }));
    }

    // Sort checks (entity-native: `.date`, not `.checkDate`).
    const sortedChecks = [...(feedChecks || [])]
      .filter(c => c.date)
      .sort((a, b) => rowInstant(a.date, a.time).localeCompare(rowInstant(b.date, b.time)));
    const prevCheck = sortedChecks.filter(c => c.date <= date).slice(-1)[0] || null;

    // Per-window pasture pools keyed by pwId — each pool tracks its own FOR-1
    // remainder so sub-move close can drop the closing window's share.
    const pools = new Map(); // pwId -> { initialDm, remainingDm, hint }
    function openWindowsByDate(dt) {
      return eventPws.filter(pw =>
        (pw.dateOpened || '9999-12-31') <= dt &&
        (!pw.dateClosed || pw.dateClosed > dt),
      );
    }
    function addWindowPool(pw) {
      if (pools.has(pw.id)) return;
      const { dm, hint } = for1ForWindow(pw);
      pools.set(pw.id, { initialDm: dm, remainingDm: dm, hint });
    }
    function dropWindowPool(pwId) {
      pools.delete(pwId);
    }
    function totalPasture() {
      let s = 0;
      for (const p of pools.values()) s += p.remainingDm;
      return s;
    }
    function decrementPoolsProportionally(amount) {
      const total = totalPasture();
      if (total <= 0 || amount <= 0) return;
      for (const p of pools.values()) {
        const share = p.remainingDm / total;
        p.remainingDm = Math.max(0, p.remainingDm - amount * share);
      }
    }

    // Seed pasture pools at walk start (event dateIn) with FOR-1 for every
    // window open on that date.
    for (const pw of openWindowsByDate(startDate)) addWindowPool(pw);

    // Seed stored bucket at walk start. If a check exists on or before
    // startDate, re-anchor to that check's kg. Otherwise start with deliveries
    // up to and including startDate.
    const preStartCheck = sortedChecks.filter(c => c.date <= startDate).slice(-1)[0] || null;
    let seedStoredKg = 0;
    let seedFromDate = startDate;
    if (preStartCheck) {
      seedStoredKg = sumCheckKg(preStartCheck);
      seedFromDate = preStartCheck.date;
      // Deliveries and removals strictly after the check (including later
      // the same day) and up to the walk start also count.
      for (const e of (feedEntries || [])) {
        if (isAfterCheck(e, preStartCheck) && e.date <= startDate) seedStoredKg += entryDmKg(e);
      }
    } else {
      for (const e of (feedEntries || [])) {
        if (e.date <= startDate) seedStoredKg += entryDmKg(e);
      }
    }

    if (poolMode) {
      for (const [key, pool] of replayFeedPools(poolData, { through: rowInstant(startDate, '23:59:59.999') })) storedByPool.set(key, pool.d ?? 0);
      seedStoredKg = [...storedByPool.values()].reduce((sum, value) => sum + value, 0);
    }

    const pastureRef = { value: totalPasture() };
    const storedRef = { value: seedStoredKg };

    // ---- Actual path (bracketed) -------------------------------------------
    // When prev + next checks bracket the date, use the DMI-5 elapsed-time
    // split across the intervals for storedDmiKg. Pasture fills the rest.
    const nextCheck = sortedChecks.find(c => c.date > date) || null;
    // Bracketing checks still produce actual stored/pasture bars below, but
    // remaining end-of-day buckets come from the cascade walk (needed for the
    // shared confinement feed-days projection). Do not return early.
    let actualBars = null;
    if (!poolMode && prevCheck && nextCheck) {
      // Each check-to-check interval's intake is spread over local days by
      // elapsed time, the same shared split as the pool path.
      const intervalKg = index => {
        const from = sortedChecks[index], to = sortedChecks[index + 1];
        let deliveriesBetween = 0;
        for (const e of (feedEntries || [])) {
          if (isAfterCheck(e, from) && !isAfterCheck(e, to)) deliveriesBetween += entryDmKg(e);
        }
        return Math.max(0, sumCheckKg(from) + deliveriesBetween - sumCheckKg(to));
      };
      const storedDmiKg = (elapsedDayShares(sortedChecks, date) || [])
        .reduce((sum, { index, share }) => sum + intervalKg(index) * share, 0);
      // OI-0209: never fill a pure-confinement shortfall with invented pasture.
      let pastureDmiKg;
      let deficitKg = 0;
      if (pureConfinement) {
        pastureDmiKg = 0;
        deficitKg = Math.max(0, totalDmiKg - storedDmiKg);
      } else {
        pastureDmiKg = Math.max(0, totalDmiKg - storedDmiKg);
      }
      actualBars = { status: 'actual', totalDmiKg, storedDmiKg, pastureDmiKg, deficitKg };
      if (aggregateHint) actualBars.hint = aggregateHint;
    }

    if (poolMode) {
      const observations = poolDailyActual(poolData, date);
      const activeKeys = new Set(poolRecords.filter(row => row.stamp <= rowInstant(date, '23:59:59.999')).map(row => row.key));
      if ([...activeKeys].some(key => observations.has(key) && observations.get(key) == null)) return { status: 'needs_check', reason: 'missing_conversion' };
      if (activeKeys.size && [...activeKeys].every(key => observations.has(key))) {
        const storedDmiKg = [...activeKeys].reduce((sum, key) => sum + observations.get(key), 0);
        actualBars = { status: 'actual', totalDmiKg, storedDmiKg, pastureDmiKg: pureConfinement ? 0 : Math.max(0, totalDmiKg - storedDmiKg), deficitKg: pureConfinement ? Math.max(0, totalDmiKg - storedDmiKg) : 0 };
        if (aggregateHint) actualBars.hint = aggregateHint;
      }
    }

    // OI-0260: on a completed/known Al1 span, chart bars use that allocation
    // (Cv1 + Sp-f), not only bracketing checks / poolDailyActual. Fw0 keeps
    // the cascade walk for days after the last known span (kind none/unknown).
    const al1Today = al1ByDate.get(date);
    if (al1Today?.kind === 'measured') {
      const storedDmiKg = Math.max(0, al1Today.storedDmiKg);
      // Pasture is L1 (demand − hay) from the shared Sp-f helper, not
      // unfractioned dailyDemand minus hay (that would inflate first/last days).
      let pastureDmiKg;
      let deficitKg = 0;
      if (pureConfinement) {
        pastureDmiKg = 0;
        deficitKg = Math.max(0, al1Today.pastureDmiKg);
      } else {
        pastureDmiKg = Math.max(0, al1Today.pastureDmiKg);
      }
      actualBars = { status: 'actual', totalDmiKg, storedDmiKg, pastureDmiKg, deficitKg };
      if (aggregateHint) actualBars.hint = aggregateHint;
    }

    // ---- Walk forward ------------------------------------------------------
    // Iterate day-by-day from startDate through date. At each day:
    //   (1) Sub-move opens on that day → add FOR-1 for new windows.
    //   (2) Deliveries on that day → add DM to stored bucket.
    //   (3) If a check lands on this day → re-anchor stored bucket.
    //   (4) Allocate today's demand via cascade table.
    //   (5) Sub-move closes on that day → drop the closing pool.

    const outRef = { pasture: 0, stored: 0, deficit: 0 };
    let cursor = startDate;
    let guard = 0;
    while (guard++ < 400) {
      // (1) Sub-move opens whose dateOpened === cursor (after seed day).
      if (cursor !== startDate) {
        for (const pw of eventPws) {
          if (pw.dateOpened === cursor && !pools.has(pw.id)) addWindowPool(pw);
        }
        pastureRef.value = totalPasture();
      }

      // (2)/(3) A check on this day is ground truth at its clock time.
      // Re-anchor first. Pool mode then keeps deliveries at or after that
      // check (a same-stamp delivery is not already inside the reading).
      // The legacy path keeps deliveries strictly after the check.
      // Adding every same-day delivery before the re-anchor used to wipe
      // bales placed later that day. Days with no check still add that
      // day's entries once (the walk-start seed is not added again).
      const cursorCheck = [...sortedChecks].reverse().find(c => c.date === cursor && (!preStartCheck || c.id !== preStartCheck.id));
      if (poolMode) {
        if (cursor !== startDate) {
          for (const key of new Set(poolRecords.map(row => row.key))) {
            const today = poolRecords.filter(row => row.key === key && row.stamp.slice(0, 10) === cursor);
            const anchor = today.filter(row => row.order === 1).at(-1);
            let value = anchor ? anchor.children.reduce((sum, child) => sum + itemDmKg(child.row), 0) : storedByPool.get(key) ?? 0;
            for (const row of today.filter(row => row.order === 0 && (!anchor || row.stamp >= anchor.stamp))) value += entryDmKg(row.row);
            storedByPool.set(key, Math.max(0, value));
          }
        }
        storedRef.value = [...storedByPool.values()].reduce((sum, value) => sum + value, 0);
      } else if (cursorCheck) {
        storedRef.value = sumCheckKg(cursorCheck);
        for (const e of (feedEntries || [])) {
          if (e.date === cursor && isAfterCheck(e, cursorCheck)) storedRef.value += entryDmKg(e);
        }
      } else if (cursor !== startDate && cursor !== seedFromDate) {
        for (const e of (feedEntries || [])) {
          if (e.date === cursor) storedRef.value += entryDmKg(e);
        }
      }

      // (4) Allocate. Estimated path multiplies demand by the Step 0b
      // first/last-day fraction; middle days and today-through-EOD stay 1.0.
      // OI-0260 Ch1: known Al1 days consume demand − hay (L1), not pasture-first
      // cascade, so remaining buckets stay on the same story. Fw0: other days
      // keep the existing cascade. A check already re-anchored remaining.
      const demand = estimatedNeed(cursor);
      const al1Cursor = al1ByDate.get(cursor);
      const storedBefore = storedRef.value;
      let allocated;
      if (al1Cursor?.kind === 'measured' && !cursorCheck) {
        const stored = Math.max(0, al1Cursor.storedDmiKg);
        const pasture = pureConfinement ? 0 : Math.max(0, al1Cursor.pastureDmiKg);
        const deficit = pureConfinement ? Math.max(0, al1Cursor.pastureDmiKg) : 0;
        allocated = { pasture, stored, deficit };
        storedRef.value = Math.max(0, storedRef.value - stored);
        pastureRef.value = Math.max(0, pastureRef.value - pasture);
      } else {
        allocated = allocateDay(demand, pastureRef, storedRef);
      }
      if (poolMode && storedBefore > 0) for (const [key, value] of storedByPool) storedByPool.set(key, Math.max(0, value - allocated.stored * value / storedBefore));
      // Decrement per-window pools proportionally so sub-move close drops the
      // right remainder.
      decrementPoolsProportionally(allocated.pasture);

      if (cursor === date) {
        outRef.pasture = allocated.pasture;
        outRef.stored = allocated.stored;
        outRef.deficit = allocated.deficit;
        // What's left after today's estimated intake. Tomorrow's countdown
        // starts here; a later feed check replaces it.
        outRef.remainingPasture = pastureRef.value;
        outRef.remainingStored = storedRef.value;
        break;
      }

      // (5) Sub-move closes whose dateClosed === cursor: drop their pool
      // (remaining pasture in the closed window is not carried over).
      for (const pw of eventPws) {
        if (pw.dateClosed === cursor && pools.has(pw.id)) dropWindowPool(pw.id);
      }
      pastureRef.value = totalPasture();

      cursor = dateAddDays(cursor, 1);
      if (cursor > date) break; // safety
    }

    // ---- Emit --------------------------------------------------------------

    // Legacy status=actual when a prev check anchor exists for the walk (we're
    // projecting forward from ground truth); estimated otherwise. Bracketing
    // checks keep their interpolated bar values but still expose remaining
    // buckets from the walk. Pool mode requires every active pool bracketed;
    // a partial anchor must not inherit the legacy whole-event actual label.
    const status = actualBars?.status || (!poolMode && prevCheck ? 'actual' : 'estimated');
    // Chart bars on estimated days use the same demand fraction as the walk.
    // dailyDemandKg stays the unfractioned DMI-3 total for FOR-4's denominator.
    const fractionedDemandKg = estimatedNeed(date);
    // #655 (OI-0295 R4): additive flag. `true` only when the day's bar values
    // come from something measured (Al1 span, pool observation, bracketing
    // checks). The legacy after-last-check `status: 'actual'` stays calculated
    // and reports `measured: false`; `status` itself is unchanged.
    const out = {
      status,
      measured: !!actualBars,
      dailyDemandKg: totalDmiKg,
      totalDmiKg: actualBars ? totalDmiKg : fractionedDemandKg,
      storedDmiKg: actualBars ? actualBars.storedDmiKg : outRef.stored,
      pastureDmiKg: actualBars ? actualBars.pastureDmiKg : outRef.pasture,
      deficitKg: actualBars ? actualBars.deficitKg : outRef.deficit,
      remainingPastureDmKg: outRef.remainingPasture,
      remainingStoredDmKg: outRef.remainingStored,
    };
    if (actualBars?.hint) out.hint = actualBars.hint;
    else if (aggregateHint) out.hint = aggregateHint;
    return out;
  },
});
