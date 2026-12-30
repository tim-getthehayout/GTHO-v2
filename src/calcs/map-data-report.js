/**
 * @file MAP-7 map data table. Same numbers as the map layers, over the report period.
 * The caller passes today.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { computeMapHeat } from './map-heat.js';
import { computeBaleGrazedAll } from './bale-grazed.js';
import { computeImportedFertilityMap } from './imported-fertility.js';
import { withZone } from './primitives/time.js';

export const MAP_DATA_LAYERS = ['normal', 'heat', 'bale', 'bale_fed', 'imported'];

function activeLocations(locations) {
  return (locations || []).filter((loc) => loc && !loc.archived);
}

function heatStatus(row) {
  if (!row || !row.eligible) return 'notEligible';
  if (row.reason === 'noAcreage') return 'noAcreage';
  if (row.reason === 'noData' || row.status !== 'known') return 'noData';
  return 'known';
}

function importedStatus(row) {
  if (!row || row.status === 'ineligible' || row.eligible === false) return 'notEligible';
  if (row.status === 'noAcreage') return 'noAcreage';
  if (row.status === 'known') return 'known';
  return 'noData';
}

function emptyResult(layer) {
  return { layer, emptyRange: true, rows: [] };
}

function clipWindow(windowStart, windowEnd, today) {
  if (!today || !windowStart || !windowEnd || windowEnd < windowStart) return null;
  const through = windowEnd > today ? today : windowEnd;
  if (through < windowStart) return null;
  return { windowStart, windowEnd: through, today };
}

/**
 * @param {{ layer?: string, locations?: object[], ctx?: object, windowStart?: string, windowEnd?: string, today?: string, tz?: string }} args
 */
export function computeMapDataReport(args = {}) {
  const run = () => buildMapData(args);
  return args.tz ? withZone(args.tz, run) : run();
}

function buildMapData({
  layer = 'normal',
  locations = [],
  ctx = {},
  windowStart,
  windowEnd,
  today,
} = {}) {
  const locs = activeLocations(locations);
  if (layer === 'normal') {
    return {
      layer: 'normal',
      emptyRange: false,
      rows: locs.map((loc) => ({
        locationId: loc.id,
        name: loc.name || '',
        type: loc.type || '',
        landUse: loc.landUse ?? null,
        areaHectares: loc.areaHectares ?? null,
      })),
    };
  }
  const win = clipWindow(windowStart, windowEnd, today);
  if (!win) return emptyResult(layer);
  const metricCtx = {
    ...ctx,
    locations: ctx.locations || locations,
    windowStart: win.windowStart,
    windowEnd: win.windowEnd,
    today: win.today,
  };

  if (layer === 'heat' || layer === 'bale') {
    const heat = computeMapHeat(locs, metricCtx, win);
    if (layer === 'bale') {
      return {
        layer: 'bale',
        emptyRange: !!heat.emptyRange,
        rows: (heat.ranked || []).map((row) => ({
          locationId: row.locationId,
          name: row.name || '',
          rank: row.rank,
          pastureDmPerHa: row.pastureDmPerHa ?? null,
          areaHectares: row.areaHectares ?? null,
        })),
      };
    }
    return {
      layer: 'heat',
      emptyRange: !!heat.emptyRange,
      rows: locs.map((loc) => {
        const row = heat.byLocation.get(loc.id);
        return {
          locationId: loc.id,
          name: row?.name || loc.name || '',
          pastureDmKg: row?.pastureDmKg ?? null,
          pastureDmPerHa: row?.pastureDmPerHa ?? null,
          countedDays: row?.countedDays ?? 0,
          bin: row?.bin ?? null,
          status: heatStatus(row),
          partial: !!row?.partial,
          feedCheckNeeded: !!row?.feedCheckNeeded,
          areaHectares: row?.areaHectares ?? loc.areaHectares ?? null,
        };
      }),
    };
  }

  if (layer === 'bale_fed') {
    const bale = computeBaleGrazedAll(locs, metricCtx);
    const rows = [];
    for (const [id, row] of bale.byLocation) {
      const loc = locs.find((item) => item.id === id);
      rows.push({
        locationId: id,
        name: loc?.name || row?.name || '',
        baleDays: row.baleDays ?? 0,
        hayDays: row.hayDays ?? 0,
        hayLeftOutDays: row.hayLeftOutDays ?? 0,
        hayDmKg: row.hayDmKg ?? null,
        hayDmPerHa: row.hayDmPerHa ?? null,
        feedCheckNeeded: !!row.feedCheckNeeded,
      });
    }
    return { layer: 'bale_fed', emptyRange: false, rows };
  }

  if (layer === 'imported') {
    const imported = computeImportedFertilityMap(locs, metricCtx, win);
    return {
      layer: 'imported',
      emptyRange: !!imported.emptyRange,
      rows: locs.map((loc) => {
        const row = imported.byLocation.get(loc.id) || {};
        return {
          locationId: loc.id,
          name: row.name || loc.name || '',
          status: importedStatus(row),
          livestockNKg: row.livestockBoughtNKg ?? null,
          livestockPKg: row.livestockBoughtPKg ?? null,
          livestockKKg: row.livestockBoughtKKg ?? null,
          residualNKg: row.residualNKg ?? null,
          residualPKg: row.residualPKg ?? null,
          residualKKg: row.residualKKg ?? null,
          trampleNKg: row.trampleNKg ?? null,
          tramplePKg: row.tramplePKg ?? null,
          trampleKKg: row.trampleKKg ?? null,
          fertilizerNKg: row.fertilizerNKg ?? null,
          fertilizerPKg: row.fertilizerPKg ?? null,
          fertilizerKKg: row.fertilizerKKg ?? null,
          transferredInNKg: row.transferredInNKg ?? null,
          transferredInPKg: row.transferredInPKg ?? null,
          transferredInKKg: row.transferredInKKg ?? null,
          transferredOutNKg: row.transferredOutNKg ?? null,
          transferredOutPKg: row.transferredOutPKg ?? null,
          transferredOutKKg: row.transferredOutKKg ?? null,
          harvestedOutNKg: row.transferredOutNKg ?? null,
          harvestedOutPKg: row.transferredOutPKg ?? null,
          harvestedOutKKg: row.transferredOutKKg ?? null,
          netNKg: row.netNKg ?? null,
          netPKg: row.netPKg ?? null,
          netKKg: row.netKKg ?? null,
          netNpkPerHa: row.netNpkPerHa ?? null,
        };
      }),
    };
  }

  return { layer, emptyRange: false, rows: [] };
}

registerCalc({
  name: 'MAP-7',
  primitives: ['time.calendar'],
  title: 'Map data table',
  category: 'map',
  description: 'The five map layers as a table for one date range: location and area, pasture dry matter, bale-grazing rank, bale-grazed days, and net nutrient flow. Archived locations are left out. The report passes today.',
  formula: 'normal = name, type, area; heat = MAP-1 pasture DM, per area, counted days, quintile, status; bale = MAP-1 top 10 by rank; bale_fed = MAP-2; imported = MAP-4. Window end is clipped to today.',
  source: 'GTHO rule',
  ruling: 'Reports Hub Phase 1 (ask-xs2jkc)',
  specRef: 'V2_CALCULATION_SPEC.md §4.13',
  screens: ['Reports'],
  connector: { folded: 'map layers: the report table reads the same MAP-1, MAP-2 and MAP-4 results the map draws' },
  inputs: [
    { name: 'layer', type: 'string', unit: 'normal | heat | bale | bale_fed | imported' },
    { name: 'locations', type: 'object[]', unit: 'locations' },
    { name: 'today', type: 'date', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', unit: 'rows' },
  example: {
    inputs: {
      layer: 'normal',
      locations: [{ id: 'north', name: 'North', type: 'land', landUse: 'pasture', areaHectares: 4, archived: false }],
      today: '2026-06-01',
      windowStart: '2026-01-01',
      windowEnd: '2026-06-01',
    },
    output: {
      layer: 'normal',
      emptyRange: false,
      rows: [{ locationId: 'north', name: 'North', areaHectares: 4 }],
    },
  },
  fn: computeMapDataReport,
});
