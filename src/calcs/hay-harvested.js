/**
 * @file OI-0299 (6c) — Hay harvested per field (calc FOR-9).
 * Pure, store-free calculation: groups harvest rows by field and farm season,
 * lists cuttings in order (numbered ascending, unrecorded last), reuses
 * valueHarvestRow unchanged for per-row DM valuation, keeps mixed units separate,
 * never treats unknown weight/DM as 0, and stands on its own (never added to
 * pasture DM eaten or labelled production/growth/yield).
 */
import { valueHarvestRow } from './nutrient-flow.js';
import { resolveFarmSeason } from './farm-season.js';
import { periodContaining } from './budget-period.js';
import { foldFeedUnit } from './primitives/feed-dm.js';
import { addDays } from './primitives/time.js';
import { registerCalc } from '../utils/calc-registry.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function positive(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function validDateStr(value) {
  return typeof value === 'string' && DATE_RE.test(value);
}

function mapById(list) {
  const map = new Map();
  for (const row of list || []) {
    if (row && row.id != null) map.set(row.id, row);
  }
  return map;
}

function parseCuttingNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Resolve the farm season containing a given date (YYYY-MM-DD).
 * Falls back to calendar year (Jan 1 – Dec 31) when farmSettings has no season default.
 * @param {string} on YYYY-MM-DD
 * @param {object|null} [farmSettings]
 * @returns {{ start: string, end: string }}
 */

function oneYearLater(date) {
  const [y, m, d] = date.split('-').map(Number);
  const year = y + 1;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const day = (m === 2 && d === 29 && !leap) ? 28 : d;
  return String(year).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

export function hayHarvestedSeason(on, farmSettings = null) {
  if (!validDateStr(on)) throw new Error('hayHarvestedSeason requires a valid YYYY-MM-DD date');
  const period = periodContaining(on, resolveFarmSeason(farmSettings));
  return { start: period.start, end: period.end };
}

/**
 * Step to the previous or next farm season from a resolved season window.
 * @param {{ start: string, end: string }} season
 * @param {-1|1} delta
 * @param {object|null} [farmSettings]
 * @returns {{ start: string, end: string }}
 */
export function stepHayHarvestedSeason(season, delta, farmSettings = null) {
  const anchor = delta < 0 ? addDays(season.start, -1) : addDays(season.end, 1);
  return hayHarvestedSeason(anchor, farmSettings);
}

function aggregateGroup(lines) {
  const byUnit = new Map();
  let knownWeightSum = 0;
  let knownWeightCount = 0;
  let unknownWeightCount = 0;
  let knownDmSum = 0;
  let knownDmCount = 0;
  let unknownDmCount = 0;

  for (const line of lines) {
    if (line.qtyKnown) {
      byUnit.set(line.unit, (byUnit.get(line.unit) || 0) + line.quantity);
    }
    if (line.asHarvestedWeightKg != null) {
      knownWeightSum += line.asHarvestedWeightKg;
      knownWeightCount += 1;
    } else {
      unknownWeightCount += 1;
    }
    if (line.dmKg != null) {
      knownDmSum += line.dmKg;
      knownDmCount += 1;
    } else {
      unknownDmCount += 1;
    }
  }

  const asHarvested = [];
  for (const [unit, quantity] of byUnit.entries()) {
    asHarvested.push({ unit, quantity });
  }

  return {
    asHarvested,
    asHarvestedWeightKg: knownWeightCount > 0 ? knownWeightSum : null,
    asHarvestedWeightPartial: knownWeightCount > 0 && unknownWeightCount > 0,
    dmKg: knownDmCount > 0 ? knownDmSum : null,
    dmPartial: knownDmCount > 0 && unknownDmCount > 0,
  };
}

/**
 * Compute hay harvested per field for one farm season, with cuttings listed.
 * @param {object} params
 * @param {Array} [params.harvestEvents]
 * @param {Array} [params.harvestEventFields]
 * @param {Array} [params.batches]
 * @param {Array} [params.feedTypes]
 * @param {Array} [params.locations]
 * @param {object|null} [params.farmSettings]
 * @param {string} params.today Required farm-local YYYY-MM-DD date.
 * @param {string} [params.on] Any YYYY-MM-DD date inside the wanted season (defaults to today).
 * @param {string|null} [params.locationId] Optional single field UUID filter.
 */
export function computeHayHarvestedByField({
  harvestEvents = [],
  harvestEventFields = [],
  batches = [],
  feedTypes = [],
  locations = [],
  farmSettings = null,
  today,
  on = today,
  locationId = null,
} = {}) {
  if (!validDateStr(today)) throw new Error('computeHayHarvestedByField requires today (YYYY-MM-DD)');
  const targetOn = on ?? today;
  if (!validDateStr(targetOn)) throw new Error('computeHayHarvestedByField requires a valid on date (YYYY-MM-DD)');

  const { start, end } = hayHarvestedSeason(targetOn, farmSettings);
  const inProgress = today < end;

  const eventMap = mapById(harvestEvents);
  const batchMap = mapById(batches);
  const typeMap = mapById(feedTypes);
  const locationMap = mapById(locations);

  const unknownSet = new Set();
  let undatedRows = 0;
  let outsideSeasonRows = 0;
  // A +1 step anchors on the day after end. In a gap between seasons that day
  // still resolves to this season, so use the season that starts one year later.
  const stepped = stepHayHarvestedSeason({ start, end }, 1, farmSettings);
  const nextStart = (stepped.start === start && stepped.end === end)
    ? hayHarvestedSeason(oneYearLater(start), farmSettings).start
    : stepped.start;
  const rowsByField = new Map();

  for (const row of harvestEventFields || []) {
    if (!row) continue;
    if (locationId != null && row.locationId !== locationId) continue;

    const event = row.harvestEventId ? eventMap.get(row.harvestEventId) : null;
    const date = event?.date;
    if (!validDateStr(date)) {
      undatedRows += 1;
      unknownSet.add('harvest_date_missing');
      continue;
    }

    // Inclusive season window; do not cap at today.
    if (date < start || date > end) {
      // Dated rows in the gap right after this season, before the next season starts.
      if (date > end && date < nextStart) {
        outsideSeasonRows += 1;
        unknownSet.add('harvest_outside_season');
      }
      continue;
    }

    const batch = row.batchId ? (batchMap.get(row.batchId) ?? null) : null;
    const feedType = row.feedTypeId
      ? (typeMap.get(row.feedTypeId) ?? null)
      : (batch?.feedTypeId ? (typeMap.get(batch.feedTypeId) ?? null) : null);

    // Reuse valueHarvestRow unchanged for quantity/DM valuation.
    const valued = valueHarvestRow(row, { batch, feedType });
    const weight = positive(row.weightPerUnitKg) ?? positive(batch?.weightPerUnitKg);

    const rowDm = positive(row.dmPct);
    const batchDm = positive(batch?.dmPct);
    const typeDm = positive(feedType?.dmPct);
    let dmPct = null;
    let dmPctSource = null;
    if (rowDm != null) { dmPct = rowDm; dmPctSource = 'row'; }
    else if (batchDm != null) { dmPct = batchDm; dmPctSource = 'batch'; }
    else if (typeDm != null) { dmPct = typeDm; dmPctSource = 'feed_type'; }

    const qty = Number(row.quantity);
    const asHarvestedWeightKg = valued.qtyKnown && weight != null ? qty * weight : null;
    const dmKg = valued.dmKnown && dmPct != null ? valued.dm : null;

    const rowUnknown = [];
    if (!valued.qtyKnown) {
      rowUnknown.push('quantity_invalid');
    } else {
      if (weight == null) rowUnknown.push('weight_missing');
      if (dmPct == null) rowUnknown.push('dm_pct_missing');
    }
    for (const reason of rowUnknown) unknownSet.add(reason);

    const unit = foldFeedUnit(feedType?.unit ?? batch?.unit ?? '') || '';
    const line = {
      rowId: row.id ?? null,
      date,
      feedTypeId: feedType?.id ?? row.feedTypeId ?? batch?.feedTypeId ?? null,
      feedTypeName: feedType?.name ?? null,
      unit,
      quantity: valued.qtyKnown ? qty : null,
      qtyKnown: valued.qtyKnown,
      asHarvestedWeightKg,
      dmKg,
      dmPct,
      dmPctSource,
      cuttingNumber: parseCuttingNumber(row.cuttingNumber),
      unknown: rowUnknown,
    };

    const locKey = row.locationId ?? '';
    if (!rowsByField.has(locKey)) rowsByField.set(locKey, []);
    rowsByField.get(locKey).push(line);
  }

  const fields = [];
  const allSeasonLines = [];

  for (const [locId, fieldLines] of rowsByField.entries()) {
    allSeasonLines.push(...fieldLines);
    const loc = locationMap.get(locId) ?? null;
    const areaHectares = positive(loc?.areaHectares);

    // Group by cuttingNumber: numbered ascending, null last.
    const byCutting = new Map();
    for (const line of fieldLines) {
      const key = line.cuttingNumber;
      if (!byCutting.has(key)) byCutting.set(key, []);
      byCutting.get(key).push(line);
    }

    const cuttingKeys = [...byCutting.keys()].sort((a, b) => {
      if (a == null && b == null) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      return a - b;
    });

    const cuttings = cuttingKeys.map((cuttingNumber) => {
      const cLines = byCutting.get(cuttingNumber).slice().sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        return String(a.rowId ?? '').localeCompare(String(b.rowId ?? ''));
      });
      const agg = aggregateGroup(cLines);
      return {
        cuttingNumber,
        asHarvested: agg.asHarvested,
        asHarvestedWeightKg: agg.asHarvestedWeightKg,
        asHarvestedWeightPartial: agg.asHarvestedWeightPartial,
        dmKg: agg.dmKg,
        dmPartial: agg.dmPartial,
        lines: cLines.map(({ qtyKnown: _qk, cuttingNumber: _cn, ...rest }) => rest),
      };
    });

    const fieldAgg = aggregateGroup(fieldLines);
    const dmPerHa = fieldAgg.dmKg != null && areaHectares != null
      ? fieldAgg.dmKg / areaHectares
      : null;

    fields.push({
      locationId: locId,
      name: loc?.name ?? null,
      archived: Boolean(loc?.archived),
      areaHectares,
      asHarvested: fieldAgg.asHarvested,
      asHarvestedWeightKg: fieldAgg.asHarvestedWeightKg,
      asHarvestedWeightPartial: fieldAgg.asHarvestedWeightPartial,
      dmKg: fieldAgg.dmKg,
      dmPartial: fieldAgg.dmPartial,
      dmPerHa,
      dmPerHaPartial: dmPerHa != null && fieldAgg.dmPartial,
      cuttings,
    });
  }

  fields.sort((a, b) => {
    const aUnnamed = a.name == null || a.name === '';
    const bUnnamed = b.name == null || b.name === '';
    if (aUnnamed !== bUnnamed) return aUnnamed ? 1 : -1;
    if (!aUnnamed) {
      const an = a.name.toLowerCase();
      const bn = b.name.toLowerCase();
      if (an !== bn) return an < bn ? -1 : 1;
    }
    return String(a.locationId).localeCompare(String(b.locationId));
  });

  const farmAgg = aggregateGroup(allSeasonLines);
  let farmAreaHa = 0;
  let anyFieldLacksArea = false;
  for (const f of fields) {
    if (f.areaHectares != null) farmAreaHa += f.areaHectares;
    else anyFieldLacksArea = true;
  }
  const farmDmPerHa = farmAgg.dmKg != null && farmAreaHa > 0
    ? farmAgg.dmKg / farmAreaHa
    : null;

  const farmTotal = {
    asHarvested: farmAgg.asHarvested,
    asHarvestedWeightKg: farmAgg.asHarvestedWeightKg,
    asHarvestedWeightPartial: farmAgg.asHarvestedWeightPartial,
    dmKg: farmAgg.dmKg,
    dmPartial: farmAgg.dmPartial,
    dmPerHa: farmDmPerHa,
    dmPerHaPartial: farmDmPerHa != null && (farmAgg.dmPartial || anyFieldLacksArea),
  };

  return {
    season: { start, end, inProgress },
    farmTotal,
    undatedRows,
    outsideSeasonRows,
    unknown: [...unknownSet],
    fields,
  };
}

registerCalc({
  name: 'FOR-9',
  primitives: ['feed.dmKg', 'time.calendar'],
  title: 'Hay harvested per field',
  category: 'forage',
  description: 'Hay harvested per field per farm season, with cuttings listed in order: as harvested (count by unit and weight when known) with dry matter beside it, and DM per area when the field has an area. Reuses valueHarvestRow (row weight else batch; row DM % else batch else feed type). Missing weight or DM % stays unknown and is never filled in. Stands on its own and is never added to pasture DM eaten.',
  formula: 'as_harvested_weight_kg = Σ(quantity × weight_per_unit_kg); dm_kg = Σ(quantity × weight_per_unit_kg × dm_pct / 100); dm_per_ha = dm_kg / area_hectares',
  source: 'GTHO rule',
  ruling: 'Tim card t2641s10410 (Dec 23, 2026)',
  specRef: 'V2_CALCULATION_SPEC.md §4.3',
  screens: ['Reports'],
  connector: { tools: ['hay_harvested_by_field'] },
  inputs: [
    { name: 'quantity', type: 'number', unit: 'count' },
    { name: 'weightPerUnitKg', type: 'number', unit: 'kg/unit' },
    { name: 'dmPct', type: 'number', unit: '%' },
    { name: 'areaHectares', type: 'number', unit: 'ha' },
    { name: 'today', type: 'date', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', unit: 'kg DM' },
  example: {
    inputs: { quantity: 120, weightPerUnitKg: 54.43, dmPct: 85, areaHectares: 3.2375, today: '2026-07-15' },
    output: { as_harvested_weight_kg: 6531.6, dm_kg: 5551.86, dm_per_ha: 1714.86 },
  },
  fn({ quantity, weightPerUnitKg, dmPct, areaHectares }) {
    const w = positive(weightPerUnitKg);
    const d = positive(dmPct);
    const q = positive(quantity);
    const area = positive(areaHectares);
    const asHarvestedWeightKg = q != null && w != null ? q * w : null;
    const dmKg = asHarvestedWeightKg != null && d != null ? asHarvestedWeightKg * (d / 100) : null;
    const dmPerHa = dmKg != null && area != null ? dmKg / area : null;
    return {
      as_harvested_weight_kg: asHarvestedWeightKg,
      dm_kg: dmKg,
      dm_per_ha: dmPerHa,
    };
  },
});
