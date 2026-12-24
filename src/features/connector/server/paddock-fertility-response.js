/**
 * @file Connector named read: paddock_fertility_response (OI-0300 phase A, 6b).
 * Calls the shared pure helper computeFertilityResponse (FOR-7 & FOR-8) inside
 * withZone(facts.tz, () => inMetricsPass(...)), returning metric values plus
 * display strings in the farm unit system. Read-only, store-free.
 */
import {
  computeFertilityResponse,
  FERTILITY_RESPONSE_THRESHOLDS,
} from '../../../calcs/fertility-response.js';
import { formatMeasure, formatPerArea } from '../../../utils/units-core.js';
import { isLactationPeriodsReleased, LACTATION_PERIODS_SCHEMA_VERSION } from '../../../data/schema-release.js';
import { ToolError } from './tools-errors.js';
import { createRowLoader } from './read-rows.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fmtNpk(kg, unitSystem) {
  return kg == null ? '—' : formatMeasure(kg, 'npk', { unitSystem });
}
function fmtNpkPerArea(kgPerHa, unitSystem) {
  return kgPerHa == null ? null : formatPerArea(kgPerHa, 'npk', { unitSystem });
}
function fmtWeight(kg, unitSystem) {
  return kg == null ? '—' : formatMeasure(kg, 'weight', { unitSystem });
}
function fmtWeightPerArea(kgPerHa, unitSystem) {
  return kgPerHa == null ? null : formatPerArea(kgPerHa, 'weight', { unitSystem });
}
function fmtArea(ha, unitSystem) {
  if (ha == null || !Number.isFinite(ha) || ha <= 0) return null;
  return formatMeasure(ha, 'area', { unitSystem });
}
function fmtAudsPerArea(audsPerHa, unitSystem) {
  if (audsPerHa == null || !Number.isFinite(audsPerHa)) return null;
  return formatPerArea(audsPerHa, 'count', { unitSystem, decimals: 2 });
}

function decorateNpkBlock(block, unitSystem) {
  if (!block) return null;
  return {
    ...block,
    display: {
      n: fmtNpk(block.n_kg, unitSystem),
      p: fmtNpk(block.p_kg, unitSystem),
      k: fmtNpk(block.k_kg, unitSystem),
      n_per_area: fmtNpkPerArea(block.n_per_ha, unitSystem),
      p_per_area: fmtNpkPerArea(block.p_per_ha, unitSystem),
      k_per_area: fmtNpkPerArea(block.k_per_ha, unitSystem),
    },
  };
}

export async function handlePaddockFertilityResponse(args, ctx, helpers) {
  const { onlyArgs, farmFacts, finish, calcIds } = helpers;
  onlyArgs(args, [
    'season_start', 'season_end', 'year', 'season',
    'anchor', 'lag_months', 'location_ids', 'as_of',
  ]);

  let locationIds = null;
  if (args?.location_ids !== undefined) {
    if (!Array.isArray(args.location_ids) || !args.location_ids.every((id) => typeof id === 'string' && UUID_RE.test(id))) {
      throw new ToolError('validation', 'location_ids must be an array of UUID strings.');
    }
    locationIds = args.location_ids;
  }

  const anchor = args?.anchor ?? 'first_graze';
  if (anchor !== 'first_graze' && anchor !== 'season_start') {
    throw new ToolError('validation', "anchor must be 'first_graze' or 'season_start'.");
  }

  const lagMonths = args?.lag_months ?? FERTILITY_RESPONSE_THRESHOLDS.DEFAULT_LAG_MONTHS;
  if (typeof lagMonths !== 'number' || !Number.isInteger(lagMonths)
    || lagMonths < FERTILITY_RESPONSE_THRESHOLDS.MIN_LAG_MONTHS
    || lagMonths > FERTILITY_RESPONSE_THRESHOLDS.MAX_LAG_MONTHS) {
    throw new ToolError('validation', `lag_months must be an integer between ${FERTILITY_RESPONSE_THRESHOLDS.MIN_LAG_MONTHS} and ${FERTILITY_RESPONSE_THRESHOLDS.MAX_LAG_MONTHS}.`);
  }

  const rows = createRowLoader({ ...ctx, tool: 'paddock_fertility_response' });
  const facts = await farmFacts({ rows, now: ctx.now, args });

  const stamp = ctx.begin.schema_version;
  const loadLactation = async () => {
    if (!isLactationPeriodsReleased(stamp) || stamp < LACTATION_PERIODS_SCHEMA_VERSION) {
      return { rows: [], unknown: true };
    }
    try {
      return { rows: await rows('animalLactationPeriods'), unknown: false };
    } catch {
      return { rows: [], unknown: true };
    }
  };

  const [
    locations, events, paddockWindows, groupWindows, memberships, animals,
    animalClasses, animalWeightRecords, calvingRecords, lactation,
    feedEntries, feedChecks, feedCheckItems, batches, feedTypes,
    forageTypes, batchNutritionalProfiles, settings, paddockObservations,
  ] = await Promise.all([
    rows('locations'), rows('events'), rows('eventPaddockWindows'), rows('eventGroupWindows'),
    rows('animalGroupMemberships'), rows('animals'), rows('animalClasses'), rows('animalWeightRecords'),
    rows('animalCalvingRecords'), loadLactation(),
    rows('eventFeedEntries'), rows('eventFeedChecks'), rows('eventFeedCheckItems'),
    rows('batches'), rows('feedTypes'), rows('forageTypes'), rows('batchNutritionalProfiles'),
    rows('farmSettings'), rows('paddockObservations'),
  ]);

  if (locationIds) {
    const locIdSet = new Set(locations.map((l) => l.id));
    const missing = locationIds.find((id) => !locIdSet.has(id));
    if (missing) throw new ToolError('not_found', `No such location on this farm: ${missing}`);
  }

  const farmSettings = settings[0] ?? null;
  const unitSystem = facts.unitSystem;

  let computed;
  try {
    computed = computeFertilityResponse({
      locations,
      events,
      paddockWindows,
      groupWindows,
      memberships,
      animals,
      animalClasses,
      animalWeightRecords,
      calvingRecords,
      animalLactationPeriods: lactation.rows,
      feedEntries,
      feedChecks,
      feedCheckItems,
      batches,
      feedTypes,
      forageTypes,
      batchNutritionalProfiles,
      farmSettings,
      observations: paddockObservations,
    }, {
      season_start: args?.season_start,
      season_end: args?.season_end,
      year: args?.year,
      season: args?.season,
      anchor,
      lag_months: lagMonths,
      location_ids: locationIds,
      today: facts.asOf,
      tz: facts.tz,
    });
  } catch (err) {
    throw new ToolError('validation', err?.message || 'Invalid fertility response parameters.');
  }

  const unknown = [...facts.unknown];
  if (lactation.unknown) unknown.push('lactation-periods-not-included');

  const decoratedRows = computed.rows.map((r) => {
    if (!r.eligible) unknown.push('not-a-pasture-paddock');
    return {
      ...r,
      area_display: fmtArea(r.area_hectares, unitSystem),
      npk_prior: decorateNpkBlock(r.npk_prior, unitSystem),
      npk_prior_bale: decorateNpkBlock(r.npk_prior_bale, unitSystem),
      npk_in_season: decorateNpkBlock(r.npk_in_season, unitSystem),
      display: {
        pasture_dm_eaten: fmtWeight(r.pasture_dm_eaten_kg, unitSystem),
        pasture_dm_eaten_per_area: fmtWeightPerArea(r.pasture_dm_eaten_per_ha, unitSystem),
        pasture_auds: r.pasture_auds == null ? '—' : `${r.pasture_auds.toFixed(1)} AU-d`,
        pasture_auds_per_area: fmtAudsPerArea(r.pasture_auds_per_ha, unitSystem),
        dm_per_aud: fmtWeight(r.dm_per_aud_kg, unitSystem),
        first_visit_dm_per_area: fmtWeightPerArea(r.first_visit_dm_per_ha, unitSystem),
        production_index: r.production_index == null ? '—' : r.production_index.toFixed(2),
      },
    };
  });

  const farm_summary = {
    ...computed.farm_summary,
    median_dm_per_area_display: fmtWeightPerArea(computed.farm_summary.median_dm_per_ha, unitSystem),
  };

  const out = finish(facts, {
    calcIds,
    unknown,
    rows: decoratedRows.length,
    table: 'locations',
    season: computed.season,
    anchor_mode: computed.anchor_mode,
    lag_months: computed.lag_months,
    farm_summary,
    assumption: computed.assumption,
    flag_legend: computed.flag_legend,
  });
  out.result.rows = decoratedRows;
  return out;
}
