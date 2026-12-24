/**
 * @file REP-4 location report. One row per location for a date window.
 * Pasture intake is mapPastureForLocation. Harvest DM is valueHarvestRow.
 * Grazing deposition is computeLocationMetrics (leftover hay included).
 * The caller passes today. Amendment dates use the ledger's UTC date part.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { valueHarvestRow } from './nutrient-flow.js';
import { mapPastureForLocation } from './map-heat.js';
import { foldFeedUnit } from './primitives/feed-dm.js';
import { inMetricsPass } from './metrics-memo.js';
import { withZone } from './primitives/time.js';
import {
  computeLocationMetrics,
  isManagementLocation,
} from '../features/events/rotation-calendar/location-metrics.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const UNCATEGORIZED_KEY = 'uncategorized';

function mapById(list) {
  const map = new Map();
  for (const row of list || []) {
    if (row && row.id != null) map.set(row.id, row);
  }
  return map;
}

function num(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clipWindow(windowStart, windowEnd, today) {
  if (!DATE.test(today || '') || !DATE.test(windowStart || '') || !DATE.test(windowEnd || '')) return null;
  if (windowEnd < windowStart) return null;
  const through = windowEnd > today ? today : windowEnd;
  if (through < windowStart) return null;
  return { windowStart, windowEnd: through, today };
}

function pastureStatus(row) {
  if (!row || !row.eligible) return 'notEligible';
  if (row.reason === 'noAcreage') return 'noAcreage';
  if (row.status === 'known') return 'known';
  return 'noData';
}

function addKnown(total, value) {
  if (total.unknown) return total;
  const n = num(value);
  if (n == null) return { sum: null, unknown: true };
  return { sum: total.sum + n, unknown: false };
}

function blankNutrients() {
  return { n: { sum: 0, unknown: false }, p: { sum: 0, unknown: false }, k: { sum: 0, unknown: false } };
}

function nutrientFields(bucket) {
  const read = (part) => (part.unknown ? null : part.sum);
  return { nKg: read(bucket.n), pKg: read(bucket.p), kKg: read(bucket.k) };
}

function addQuantity(map, unit, quantity) {
  const n = num(quantity);
  if (n == null) return;
  const key = unit || '';
  map.set(key, (map.get(key) || 0) + n);
}

function quantitiesOf(map) {
  return [...map.entries()]
    .map(([unit, quantity]) => ({ unit, quantity }))
    .sort((a, b) => a.unit.localeCompare(b.unit));
}

function emptyBucket() {
  return { applications: 0, quantities: [], nKg: null, pKg: null, kKg: null };
}

function finishBucket(applications, qtyMap, nutrients) {
  if (!applications) return emptyBucket();
  return {
    applications,
    quantities: quantitiesOf(qtyMap),
    ...nutrientFields(nutrients),
  };
}

/**
 * Harvest lines in the window, valued like OI-0299 (valueHarvestRow, mixed units kept apart).
 */
function harvestFor(locationId, ctx, win) {
  const events = mapById(ctx.harvestEvents);
  const batches = mapById(ctx.batches);
  const types = mapById(ctx.feedTypes);
  const lines = [];
  for (const row of ctx.harvestEventFields || []) {
    if (!row || row.locationId !== locationId) continue;
    const date = events.get(row.harvestEventId)?.date;
    if (!DATE.test(date || '')) continue;
    if (date < win.windowStart || date > win.windowEnd) continue;
    const batch = row.batchId ? (batches.get(row.batchId) ?? null) : null;
    const feedType = row.feedTypeId
      ? (types.get(row.feedTypeId) ?? null)
      : (batch?.feedTypeId ? (types.get(batch.feedTypeId) ?? null) : null);
    const valued = valueHarvestRow(row, { batch, feedType });
    const qty = Number(row.quantity);
    lines.push({
      unit: foldFeedUnit(feedType?.unit ?? batch?.unit ?? '') || '',
      quantity: valued.qtyKnown ? qty : null,
      qtyKnown: valued.qtyKnown,
      dmKg: valued.dmKnown ? valued.dm : null,
    });
  }
  const byUnit = new Map();
  let dmSum = 0;
  let dmCount = 0;
  let dmMissing = 0;
  for (const line of lines) {
    if (line.qtyKnown) addQuantity(byUnit, line.unit, line.quantity);
    if (line.dmKg != null) {
      dmSum += line.dmKg;
      dmCount += 1;
    } else {
      dmMissing += 1;
    }
  }
  return {
    lineCount: lines.length,
    asHarvested: quantitiesOf(byUnit),
    dmKg: dmCount > 0 ? dmSum : null,
    dmPartial: dmCount > 0 && dmMissing > 0,
  };
}

function unitOf(amendment, units) {
  const name = units.get(amendment?.qtyUnitId)?.name || '';
  return foldFeedUnit(name) || name || '';
}

function categoryOf(amendment, products, categories) {
  const product = products.get(amendment?.inputProductId);
  const category = product?.categoryId ? categories.get(product.categoryId) : null;
  if (!category) return { key: UNCATEGORIZED_KEY, name: 'Uncategorized' };
  return { key: category.id, name: category.name || 'Uncategorized' };
}

function amendmentDate(amendment) {
  return typeof amendment?.appliedAt === 'string' ? amendment.appliedAt.slice(0, 10) : '';
}

/**
 * @param {object} args
 * @param {string} args.today Farm YYYY-MM-DD. Passed through to pasture and deposition. Never the device day.
 */
export function computeLocationReport(args = {}) {
  const run = () => inMetricsPass(() => buildLocationReport(args));
  return args.tz ? withZone(args.tz, run) : run();
}

function buildLocationReport(args) {
  const locations = (args.locations || []).filter((loc) => loc && loc.id);
  const win = clipWindow(args.windowStart, args.windowEnd, args.today);
  if (!win) return { emptyRange: true, categories: [], rows: [] };

  const products = mapById(args.inputProducts);
  const categories = mapById(args.inputProductCategories);
  const units = mapById(args.inputProductUnits);
  const amendments = mapById(args.amendments);
  const metricBase = {
    events: args.events || [],
    paddockWindows: args.paddockWindows || [],
    groupWindows: args.groupWindows || [],
    memberships: args.memberships || [],
    animals: args.animals || [],
    animalClasses: args.animalClasses || [],
    animalWeightRecords: args.animalWeightRecords || [],
    calvingRecords: args.calvingRecords || [],
    animalLactationPeriods: args.animalLactationPeriods || [],
    locations,
    observations: args.observations || [],
    feedEntries: args.feedEntries || [],
    feedChecks: args.feedChecks || [],
    feedCheckItems: args.feedCheckItems || [],
    batches: args.batches || [],
    feedTypes: args.feedTypes || [],
    forageTypes: args.forageTypes || [],
    batchNutritionalProfiles: args.batchNutritionalProfiles || [],
    windowStart: win.windowStart,
    windowEnd: win.windowEnd,
    today: win.today,
  };

  const appsByLocation = new Map();
  for (const row of args.amendmentLocations || []) {
    if (!row?.locationId) continue;
    const amendment = amendments.get(row.amendmentId);
    if (!amendment) continue;
    const date = amendmentDate(amendment);
    if (!DATE.test(date) || date < win.windowStart || date > win.windowEnd) continue;
    if (amendment.sourceType !== 'manure' && amendment.sourceType !== 'product') continue;
    if (!appsByLocation.has(row.locationId)) appsByLocation.set(row.locationId, []);
    appsByLocation.get(row.locationId).push({ row, amendment });
  }

  const categoryMeta = new Map();
  const rows = [];

  for (const loc of locations) {
    const harvest = harvestFor(loc.id, args, win);
    const apps = appsByLocation.get(loc.id) || [];
    const pasture = mapPastureForLocation(loc, metricBase, {
      windowStart: win.windowStart,
      windowEnd: win.windowEnd,
      today: win.today,
    });
    const manages = isManagementLocation(loc, { includeArchived: true });
    let deposition;
    let countedForActivity = 0;
    if (manages) {
      const metrics = computeLocationMetrics(loc, metricBase);
      countedForActivity = metrics.countedDays || 0;
      deposition = {
        eligible: true,
        nKg: metrics.nKg ?? null,
        pKg: metrics.pKg ?? null,
        kKg: metrics.kKg ?? null,
        npkKnown: !!metrics.npkKnown,
        npkPartial: !!metrics.npkPartial,
      };
    } else {
      deposition = {
        eligible: false,
        nKg: null,
        pKg: null,
        kKg: null,
        npkKnown: false,
        npkPartial: false,
      };
    }

    const active = !loc.archived;
    const activity = harvest.lineCount > 0 || apps.length > 0 || countedForActivity > 0;
    if (!active && !activity) continue;

    const manureQty = new Map();
    const manureNut = blankNutrients();
    let manureApps = 0;
    const productBuckets = new Map();

    for (const { row, amendment } of apps) {
      const unit = unitOf(amendment, units);
      if (amendment.sourceType === 'manure') {
        manureApps += 1;
        addQuantity(manureQty, unit, row.qty);
        manureNut.n = addKnown(manureNut.n, row.nKg);
        manureNut.p = addKnown(manureNut.p, row.pKg);
        manureNut.k = addKnown(manureNut.k, row.kKg);
        continue;
      }
      const category = categoryOf(amendment, products, categories);
      categoryMeta.set(category.key, category.name);
      if (!productBuckets.has(category.key)) {
        productBuckets.set(category.key, { applications: 0, qty: new Map(), nut: blankNutrients() });
      }
      const bucket = productBuckets.get(category.key);
      bucket.applications += 1;
      addQuantity(bucket.qty, unit, row.qty);
      bucket.nut.n = addKnown(bucket.nut.n, row.nKg);
      bucket.nut.p = addKnown(bucket.nut.p, row.pKg);
      bucket.nut.k = addKnown(bucket.nut.k, row.kKg);
    }

    const productsOut = {};
    for (const [key, bucket] of productBuckets) {
      productsOut[key] = finishBucket(bucket.applications, bucket.qty, bucket.nut);
    }

    rows.push({
      locationId: loc.id,
      name: loc.name || '',
      archived: !!loc.archived,
      pastureDmKg: pasture.pastureDmKg ?? null,
      pastureDmPerHa: pasture.pastureDmPerHa ?? null,
      countedDays: pasture.eligible ? (pasture.countedDays || 0) : null,
      pastureStatus: pastureStatus(pasture),
      pastureEligible: !!pasture.eligible,
      harvest,
      manure: finishBucket(manureApps, manureQty, manureNut),
      products: productsOut,
      deposition,
    });
  }

  rows.sort((a, b) => a.name.localeCompare(b.name) || String(a.locationId).localeCompare(String(b.locationId)));

  const categoryList = [...categoryMeta.entries()].map(([key, name]) => ({ key, name }));
  categoryList.sort((a, b) => {
    if (a.key === UNCATEGORIZED_KEY) return 1;
    if (b.key === UNCATEGORIZED_KEY) return -1;
    return a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  });

  return { emptyRange: false, categories: categoryList, rows };
}

registerCalc({
  name: 'REP-4',
  primitives: ['feed.dmKg', 'windows.groupPresence', 'time.calendar'],
  title: 'Location report',
  category: 'map',
  description: 'One row per location: pasture dry matter eaten, hay harvested, manure and product applications, and grazing nitrogen, phosphorus and potassium. Archived locations appear only when they have activity in the period. Unknown nutrients stay unknown.',
  formula: 'pasture = mapPastureForLocation; harvest DM = valueHarvestRow; deposition = computeLocationMetrics nKg, pKg, kKg when the location is pasture or mixed use (archived included). Amendment date = appliedAt sliced to 10 characters.',
  source: 'GTHO rule',
  ruling: 'Reports Hub Phase 2 (ask-qjjbys)',
  specRef: 'V2_CALCULATION_SPEC.md §4.13',
  screens: ['Reports'],
  connector: { folded: 'location report: pasture, harvest and grazing deposition reuse the map, hay and location metric calcs' },
  inputs: [
    { name: 'locations', type: 'object[]', unit: 'locations' },
    { name: 'today', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'windowStart', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'windowEnd', type: 'date', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', unit: 'rows' },
  example: {
    inputs: {
      locations: [{ id: 'north', name: 'North', type: 'land', landUse: 'pasture', areaHectares: 2, archived: false }],
      windowStart: '2026-01-01',
      windowEnd: '2026-06-01',
      today: '2026-06-01',
    },
    output: {
      emptyRange: false,
      rows: [{ locationId: 'north', name: 'North', archived: false }],
    },
  },
  fn: computeLocationReport,
});
