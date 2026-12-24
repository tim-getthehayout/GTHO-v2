/** @file Shared event-scoped end-of-today feed-days projection (OI-0209 / FOR-4).
 *
 * Pure confinement cards replace the pasture-capacity line with
 * "Est. feed remaining: ~N days" (end-of-today daily-model estimate).
 * Dashboard and Event Detail must call this once — do not use farm-wide
 * Feed-screen days or the dashboard feed-mass fallback.
 */

import { registerCalc } from '../utils/calc-registry.js';
import { isPureConfinementOnDate, hasInvalidFeedConversion } from './location-type.js';
import { hasUnknownLiveWindowWeights } from './primitives/animal-days.js';

const HIDDEN = Object.freeze({
  visible: false,
  days: null,
  remainingStoredDmKg: null,
  remainingPastureDmKg: null,
  demandKg: null,
  isPureConfinement: false,
  reason: 'hidden',
});

function hide(reason, extra = {}) {
  return { ...HIDDEN, reason, ...extra };
}

/**
 * @param {object} opts
 * @param {Function} opts.dmi8Fn  DMI-8 calc function
 * @param {Function} opts.for4Fn  FOR-4 calc function
 * @param {object} opts.ctx       buildDmi8ChartContext result (or equivalent)
 * @param {string} opts.today     YYYY-MM-DD
 * @returns {{ visible: boolean, days: number|null, remainingStoredDmKg: number|null,
 *   remainingPastureDmKg: number|null, demandKg: number|null,
 *   isPureConfinement: boolean, reason: string, dmi8?: object }}
 */
export function projectEventFeedDays({ dmi8Fn, for4Fn, ctx, today } = {}) {
  if (!dmi8Fn || !for4Fn || !ctx?.event || !today) {
    return hide('missing_context');
  }

  const eventId = ctx.event.id;
  const isPureConfinement = isPureConfinementOnDate({
    paddockWindows: ctx.paddockWindows,
    locations: ctx.locations,
    eventId,
    date: today,
  });

  if (hasInvalidFeedConversion(ctx.feedEntries, ctx.feedCheckItems, ctx.batches)) {
    return hide('invalid_conversion', { isPureConfinement });
  }

  const result = dmi8Fn({
    event: ctx.event,
    date: today,
    groupWindows: ctx.groupWindows,
    memberships: ctx.memberships,
    animals: ctx.animals,
    animalWeightRecords: ctx.animalWeightRecords,
    calvingRecords: ctx.calvingRecords,
    animalLactationPeriods: ctx.animalLactationPeriods,
    feedEntries: ctx.feedEntries,
    feedChecks: ctx.feedChecks,
    feedCheckItems: ctx.feedCheckItems,
    batches: ctx.batches,
    feedTypes: ctx.feedTypes,
    paddockWindows: ctx.paddockWindows,
    observations: ctx.observations,
    forageTypes: ctx.forageTypes,
    locations: ctx.locations,
    animalClasses: ctx.animalClasses,
  });

  if (!result || result.status === 'no_animals') {
    return hide('zero_demand', { isPureConfinement, dmi8: result });
  }
  if (result.status === 'no_pasture_data' || result.status === 'needs_check') {
    return hide(result.status, { isPureConfinement, dmi8: result });
  }

  // FOR-4 denominator is the unfractioned daily rate, not a partial-day total.
  const demandKg = Number(result.dailyDemandKg ?? result.totalDmiKg);
  if (!Number.isFinite(demandKg) || demandKg <= 0) {
    return hide('zero_demand', { isPureConfinement, dmi8: result });
  }

  const openGroups = (ctx.groupWindows || []).filter(gw => gw.eventId === eventId && !gw.dateLeft);
  const weightOpts = {
    memberships: ctx.memberships,
    animals: ctx.animals,
    animalClasses: ctx.animalClasses,
    animalWeightRecords: ctx.animalWeightRecords,
    now: today,
  };
  if (openGroups.some(gw => hasUnknownLiveWindowWeights(gw, weightOpts))) {
    return hide('unknown_weight', { isPureConfinement, dmi8: result, demandKg });
  }

  const remainingStoredDmKg = Number(result.remainingStoredDmKg);
  const remainingPastureDmKg = isPureConfinement ? 0 : Number(result.remainingPastureDmKg);
  if (!Number.isFinite(remainingStoredDmKg) || remainingStoredDmKg < 0
      || !Number.isFinite(remainingPastureDmKg) || remainingPastureDmKg < 0) {
    return hide('invalid_remaining', { isPureConfinement, dmi8: result });
  }

  const days = for4Fn({
    remainingStoredDmKg,
    forageEstimateKg: remainingPastureDmKg,
    groupDmiKgPerDay: demandKg,
  });
  if (!Number.isFinite(days) || days < 0) {
    return hide('invalid_days', { isPureConfinement, dmi8: result, demandKg, remainingStoredDmKg, remainingPastureDmKg });
  }

  return {
    visible: true,
    days,
    remainingStoredDmKg,
    remainingPastureDmKg,
    demandKg,
    isPureConfinement,
    reason: remainingStoredDmKg === 0 && remainingPastureDmKg === 0 ? 'depleted' : 'ok',
    dmi8: result,
  };
}

/** Display text for a visible pure-confinement estimate. */
export function formatFeedRemainingLabel(days) {
  const n = Math.round(Number(days) * 100) / 100;
  return `Est. feed remaining: ~${n.toFixed(2)} days`;
}

export const FEED_REMAINING_ESTIMATE_CAPTION = 'end-of-today daily-model estimate';

registerCalc({
  name: 'FED-25',
  title: 'Event Feed Days Left',
  category: 'feed',
  formula: 'days_left = remaining_event_feed_dm_kg / event_daily_stored_dm_demand_kg (end-of-today estimate)',
  description: 'End-of-today estimate of stored feed days remaining for an active event.',
  inputs: [
    { name: 'ctx', type: 'object', unit: 'event feed context' },
    { name: 'today', type: 'date', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', unit: 'days' },
  source: 'GTHO rule',
  ruling: 'Event feed days remaining estimate shown on Dashboard event cards and Feed screen (projectEventFeedDays).',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['Dashboard — Active events', 'Feed'],
  primitives: ['time.calendar', 'animal.headWeight'],
  example: { inputs: {"ctx": {"event": {"id": "ev", "dateIn": "2026-11-01", "dateOut": null}, "groupWindows": [{"id": "gw", "eventId": "ev", "groupId": "g1", "dateJoined": "2026-11-01", "timeJoined": "00:00", "dateLeft": null, "headCount": 10, "avgWeightKg": 453.6}], "memberships": [{"id": "ma0", "animalId": "a0", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma1", "animalId": "a1", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma2", "animalId": "a2", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma3", "animalId": "a3", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma4", "animalId": "a4", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma5", "animalId": "a5", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma6", "animalId": "a6", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma7", "animalId": "a7", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma8", "animalId": "a8", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}, {"id": "ma9", "animalId": "a9", "groupId": "g1", "dateJoined": "2026-01-01", "dateLeft": null}], "animals": [{"id": "a0", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a1", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a2", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a3", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a4", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a5", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a6", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a7", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a8", "classId": "ac1", "archived": false, "status": "active"}, {"id": "a9", "classId": "ac1", "archived": false, "status": "active"}], "animalClasses": {"ac1": {"id": "ac1", "species": "beef_cattle", "dmiPct": 2.5}}, "animalWeightRecords": [{"animalId": "a0", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a1", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a2", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a3", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a4", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a5", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a6", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a7", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a8", "weightKg": 453.6, "recordedAt": "2026-09-01"}, {"animalId": "a9", "weightKg": 453.6, "recordedAt": "2026-09-01"}], "feedEntries": [{"id": "fe", "eventId": "ev", "locationId": "C", "date": "2026-11-01", "time": "00:00", "quantity": 4, "weightPerUnitKgSnapshot": 500, "dmPctSnapshot": 85, "kind": "inventory_feeding", "feedTypeId": "hay"}], "feedChecks": [{"id": "fc0", "eventId": "ev", "date": "2026-11-05", "time": "00:00", "isCloseReading": false}], "feedCheckItems": [{"id": "fci0", "feedCheckId": "fc0", "locationId": "C", "feedTypeId": "hay", "remainingQuantity": 3, "weightPerUnitKgSnapshot": 500, "dmPctSnapshot": 85}], "paddockWindows": [{"id": "pw", "eventId": "ev", "locationId": "C", "dateOpened": "2026-11-01", "timeOpened": "00:00", "dateClosed": null, "areaPct": 100}], "locations": {"L": {"id": "L", "type": "land", "landUse": "pasture", "areaHa": 4}, "C": {"id": "C", "type": "confinement", "areaHa": 0.1}}, "batches": {}, "feedTypes": {"hay": {"id": "hay", "name": "Hay"}}}, "today": "2026-11-08"}, output: { visible: true, days: 7.24, remainingStoredDmKg: 821.4, demandKg: 113.4, isPureConfinement: true, reason: 'ok' } },
  connector: { tools: ['herd_intake'] },
  fn: ({ dmi8Fn, for4Fn, ctx, today }) => projectEventFeedDays({ dmi8Fn, for4Fn, ctx, today }),
});
