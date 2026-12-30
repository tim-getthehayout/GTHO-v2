/**
 * @file Connector named read: hay_harvested_by_field (OI-0299, 6c).
 * Calls the shared pure helper computeHayHarvestedByField (FOR-9) inside
 * withZone(facts.tz, ...), returning metric values plus display strings in
 * the farm's unit system. Read-only, connector-only, store-free.
 */
import { computeHayHarvestedByField } from '../../../calcs/hay-harvested.js';
import { withZone } from '../../../calcs/primitives/time.js';
import {
  formatHayWeight,
  formatHayPerArea,
  formatHayQuantity,
  formatAsHarvestedList,
} from '../../../utils/hay-harvested-format.js';
import { ToolError } from './tools-errors.js';
import { createRowLoader } from './read-rows.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

function mapAsHarvested(items) {
  return items.map((item) => ({
    unit: item.unit,
    quantity: item.quantity,
    display: formatHayQuantity(item.quantity, item.unit),
  }));
}

function buildDisplayBlock(agg, unitSystem) {
  return {
    as_harvested: formatAsHarvestedList(agg.asHarvested),
    as_harvested_weight: formatHayWeight(agg.asHarvestedWeightKg, unitSystem),
    dm: formatHayWeight(agg.dmKg, unitSystem),
    ...('dmPerHa' in agg ? { dm_per_area: formatHayPerArea(agg.dmPerHa, unitSystem) } : {}),
  };
}

export async function handleHayHarvestedByField(args, ctx, helpers) {
  const { onlyArgs, uuidArg, farmFacts, finish, calcIds } = helpers;
  onlyArgs(args, ['location_id', 'season_on', 'as_of']);

  const locationId = uuidArg(args, 'location_id', { optional: true });
  if (args?.season_on !== undefined && !validDate(args.season_on)) {
    throw new ToolError('validation', 'season_on must be a date, YYYY-MM-DD.');
  }

  const rows = createRowLoader({ ...ctx, tool: 'hay_harvested_by_field' });
  const facts = await farmFacts({ rows, now: ctx.now, args });

  const [
    harvestEvents,
    harvestEventFields,
    batches,
    feedTypes,
    locations,
    settings,
  ] = await Promise.all([
    rows('harvestEvents'),
    rows('harvestEventFields'),
    rows('batches'),
    rows('feedTypes'),
    rows('locations'),
    rows('farmSettings'),
  ]);

  if (locationId) {
    const found = locations.find((loc) => loc.id === locationId);
    if (!found) throw new ToolError('not_found', 'No such location on this farm.');
  }

  const farmSettings = settings[0] ?? null;
  const unitSystem = facts.unitSystem;
  const seasonOn = args?.season_on ?? facts.asOf;

  const computed = withZone(facts.tz, () => computeHayHarvestedByField({
    harvestEvents,
    harvestEventFields,
    batches,
    feedTypes,
    locations,
    farmSettings,
    today: facts.asOf,
    on: seasonOn,
    locationId,
  }));

  const unknown = [...facts.unknown, ...computed.unknown];

  const farm_total = {
    as_harvested: mapAsHarvested(computed.farmTotal.asHarvested),
    as_harvested_weight_kg: computed.farmTotal.asHarvestedWeightKg,
    dm_kg: computed.farmTotal.dmKg,
    dm_per_ha: computed.farmTotal.dmPerHa,
    as_harvested_weight_partial: computed.farmTotal.asHarvestedWeightPartial,
    dm_partial: computed.farmTotal.dmPartial,
    dm_per_ha_partial: computed.farmTotal.dmPerHaPartial,
    display: buildDisplayBlock(computed.farmTotal, unitSystem),
  };

  const fields = computed.fields.map((field) => ({
    location_id: field.locationId,
    name: field.name,
    archived: field.archived,
    area_hectares: field.areaHectares,
    as_harvested: mapAsHarvested(field.asHarvested),
    as_harvested_weight_kg: field.asHarvestedWeightKg,
    dm_kg: field.dmKg,
    dm_per_ha: field.dmPerHa,
    as_harvested_weight_partial: field.asHarvestedWeightPartial,
    dm_partial: field.dmPartial,
    dm_per_ha_partial: field.dmPerHaPartial,
    display: buildDisplayBlock(field, unitSystem),
    cuttings: field.cuttings.map((cutting) => ({
      cutting_number: cutting.cuttingNumber,
      as_harvested: mapAsHarvested(cutting.asHarvested),
      as_harvested_weight_kg: cutting.asHarvestedWeightKg,
      as_harvested_weight_partial: cutting.asHarvestedWeightPartial,
      dm_kg: cutting.dmKg,
      dm_partial: cutting.dmPartial,
      display: buildDisplayBlock(cutting, unitSystem),
      lines: cutting.lines.map((line) => ({
        row_id: line.rowId,
        date: line.date,
        feed_type_id: line.feedTypeId,
        feed_type_name: line.feedTypeName,
        unit: line.unit,
        quantity: line.quantity,
        as_harvested_weight_kg: line.asHarvestedWeightKg,
        dm_kg: line.dmKg,
        dm_pct: line.dmPct,
        dm_pct_source: line.dmPctSource,
        unknown: line.unknown,
        display: {
          as_harvested: formatHayQuantity(line.quantity, line.unit),
          as_harvested_weight: formatHayWeight(line.asHarvestedWeightKg, unitSystem),
          dm: formatHayWeight(line.dmKg, unitSystem),
        },
      })),
    })),
  }));

  return finish(facts, {
    calcIds,
    unknown,
    rows: fields.length,
    table: 'locations',
    season: {
      start: computed.season.start,
      end: computed.season.end,
      in_progress: computed.season.inProgress,
    },
    farm_total,
    undated_rows: computed.undatedRows,
    outside_season_rows: computed.outsideSeasonRows,
    fields,
  });
}
