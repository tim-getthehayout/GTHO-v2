/**
 * @file Connector named read: paddock_nutrient_deposition (OI-0296 / OI-0297 P2, PR-1).
 * Calls the exact Locations paddock-metric functions (computeLocationMetrics, aggregatePeriodTotals,
 * filterMetricLocations, residualNpkNote), MAP-3 computeBaleNpk, MAP-2 computeBaleGrazed,
 * NPK-6 fertilizerHover, and NPK-4 getCalcByName('NPK-4').fn (when include_amendments: true).
 * Store-free; runs every calc synchronously inside withZone(facts.tz, () => inMetricsPass(...)).
 */
import {
  computeLocationMetrics, aggregatePeriodTotals, filterMetricLocations,
  isManagementLocation, residualNpkNote,
} from '../../events/rotation-calendar/location-metrics.js';
import { computeBaleNpk } from '../../../calcs/bale-npk.js';
import { computeBaleGrazed } from '../../../calcs/bale-grazed.js';
import { fertilizerHover, NPK_ELEMENTAL_HEADING } from '../../../calcs/fertilizer-equivalents.js';
import { getCalcByName } from '../../../utils/calc-registry.js';
import { formatMeasure, formatPerArea } from '../../../utils/units-core.js';
import { withZone } from '../../../calcs/primitives/time.js';
import { inMetricsPass } from '../../../calcs/metrics-memo.js';
import { isLactationPeriodsReleased, LACTATION_PERIODS_SCHEMA_VERSION } from '../../../data/schema-release.js';
import { ToolError } from './tools-errors.js';
import { createRowLoader } from './read-rows.js';
import { resolveWindow } from './window-resolve.js';

const NPK_BASIS = 'Deposited by grazing animals, estimated from head, weight and days on each paddock using each class\'s excretion rates, plus any leftover hay at close; elemental N, P, K; split by paddock area when a move spans several. It is the same figure as the Locations screen.';
const AMENDMENTS_LABEL = 'Applied by the farmer (fertilizer or manure)';

function ymdOf(ts) {
  if (typeof ts !== 'string' || ts.length < 10) return null;
  return ts.slice(0, 10);
}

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

function computeAmendmentsApplied(locationId, { amendments, amendmentLocations, manureBatches, manureBatchTransactions }, windowStart, countedThrough, unitSystem) {
  const npk4 = getCalcByName('NPK-4').fn;
  const amendById = new Map(amendments.map((a) => [a.id, a]));
  const mbById = new Map(manureBatches.map((m) => [m.id, m]));
  let nKg = 0;
  let pKg = 0;
  let kKg = 0;
  let count = 0;

  for (const al of amendmentLocations) {
    if (al.locationId !== locationId) continue;
    const am = amendById.get(al.amendmentId);
    if (!am) continue;
    const d = ymdOf(am.appliedAt);
    if (!d || d < windowStart || d > countedThrough) continue;
    let aN = Number(al.nKg);
    let aP = Number(al.pKg);
    let aK = Number(al.kKg);
    const hasDirect = Number.isFinite(aN) && Number.isFinite(aP) && Number.isFinite(aK) && (aN > 0 || aP > 0 || aK > 0);
    if (!hasDirect && am.manureBatchId && mbById.has(am.manureBatchId)) {
      const mb = mbById.get(am.manureBatchId);
      const qtyKg = Number(al.qty);
      if (Number.isFinite(qtyKg) && qtyKg > 0 && mb.totalKg > 0) {
        const res = npk4({
          qtyKg,
          nPct: ((Number(mb.totalNKg) || 0) / Number(mb.totalKg)) * 100,
          pPct: ((Number(mb.totalPKg) || 0) / Number(mb.totalKg)) * 100,
          kPct: ((Number(mb.totalKKg) || 0) / Number(mb.totalKg)) * 100,
        });
        aN = res.nKg ?? 0;
        aP = res.pKg ?? 0;
        aK = res.kKg ?? 0;
      } else {
        aN = 0; aP = 0; aK = 0;
      }
    } else if (!hasDirect) {
      aN = Number.isFinite(aN) ? aN : 0;
      aP = Number.isFinite(aP) ? aP : 0;
      aK = Number.isFinite(aK) ? aK : 0;
    }
    nKg += aN;
    pKg += aP;
    kKg += aK;
    count++;
  }

  // Also check manure_batch_transactions linked via amendment_id if not already counted above
  const countedAmendIds = new Set(amendmentLocations.filter((al) => al.locationId === locationId).map((al) => al.amendmentId));
  for (const tx of manureBatchTransactions) {
    if (!tx.amendmentId || countedAmendIds.has(tx.amendmentId)) continue;
    const am = amendById.get(tx.amendmentId);
    if (!am) continue;
    const d = tx.transactionDate || ymdOf(am.appliedAt);
    if (!d || d < windowStart || d > countedThrough) continue;
    const linked = amendmentLocations.some((al) => al.amendmentId === tx.amendmentId && al.locationId === locationId);
    if (!linked) continue;
    const mb = mbById.get(tx.batchId);
    if (!mb || !(mb.totalKg > 0)) continue;
    const res = npk4({
      qtyKg: Number(tx.volumeKg) || 0,
      nPct: ((Number(mb.totalNKg) || 0) / Number(mb.totalKg)) * 100,
      pPct: ((Number(mb.totalPKg) || 0) / Number(mb.totalKg)) * 100,
      kPct: ((Number(mb.totalKKg) || 0) / Number(mb.totalKg)) * 100,
    });
    nKg += res.nKg ?? 0;
    pKg += res.pKg ?? 0;
    kKg += res.kKg ?? 0;
    count++;
  }

  return {
    label: AMENDMENTS_LABEL,
    note: 'Never added to grazing deposition (npk).',
    application_count: count,
    n_kg: nKg,
    p_kg: pKg,
    k_kg: kKg,
    display: {
      n: fmtNpk(nKg, unitSystem),
      p: fmtNpk(pKg, unitSystem),
      k: fmtNpk(kKg, unitSystem),
    },
  };
}

export async function handlePaddockNutrientDeposition(args, ctx, helpers) {
  const { onlyArgs, uuidArg, farmFacts, finish, calcIds } = helpers;
  onlyArgs(args, ['location_id', 'window_start', 'window_end', 'as_of', 'include_amendments']);
  const wanted = uuidArg(args, 'location_id', { optional: true });
  if (args?.include_amendments !== undefined && typeof args.include_amendments !== 'boolean') {
    throw new ToolError('validation', 'include_amendments must be a boolean.');
  }
  const includeAmendments = args?.include_amendments === true;

  const rows = createRowLoader({ ...ctx, tool: 'paddock_nutrient_deposition' });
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
    forageTypes, batchNutritionalProfiles, observations, settings,
    amendments, amendmentLocations, manureBatches, manureBatchTransactions,
  ] = await Promise.all([
    rows('locations'), rows('events'), rows('eventPaddockWindows'), rows('eventGroupWindows'),
    rows('animalGroupMemberships'), rows('animals'), rows('animalClasses'), rows('animalWeightRecords'),
    rows('animalCalvingRecords'), loadLactation(),
    rows('eventFeedEntries'), rows('eventFeedChecks'), rows('eventFeedCheckItems'),
    rows('batches'), rows('feedTypes'), rows('forageTypes'), rows('batchNutritionalProfiles'),
    rows('paddockObservations'),
    rows('farmSettings'),
    includeAmendments ? rows('amendments') : Promise.resolve([]),
    includeAmendments ? rows('amendmentLocations') : Promise.resolve([]),
    includeAmendments ? rows('manureBatches') : Promise.resolve([]),
    includeAmendments ? rows('manureBatchTransactions') : Promise.resolve([]),
  ]);

  const requested = wanted ? locations.find((l) => l.id === wanted) : null;
  if (wanted && !requested) throw new ToolError('not_found', 'No such location on this farm.');

  const farmSettings = settings[0] ?? null;
  const win = resolveWindow(args, farmSettings, facts.asOf);
  const unitSystem = facts.unitSystem;

  const metricCtx = {
    events,
    paddockWindows,
    groupWindows,
    memberships,
    animals,
    animalClasses,
    animalWeightRecords,
    calvingRecords,
    animalLactationPeriods: lactation.rows,
    locations,
    feedEntries,
    feedChecks,
    feedCheckItems,
    batches,
    feedTypes,
    forageTypes,
    batchNutritionalProfiles,
    observations,
    farmSettings,
    windowStart: win.start,
    windowEnd: win.end,
    today: facts.asOf,
  };

  const { paddocks, farmTotals, unknown } = withZone(facts.tz, () => inMetricsPass(() => {
    const unknownSet = [];
    if (lactation.unknown) unknownSet.push('lactation-periods-not-included');

    const metricLocs = wanted
      ? [requested]
      : filterMetricLocations(locations, farmSettings);

    const eligibleMetricRows = [];
    const paddockResults = metricLocs.map((loc) => {
      const eligible = isManagementLocation(loc, { includeArchived: true });
      const ha = Number(loc.areaHectares);
      const hasArea = Number.isFinite(ha) && ha > 0;
      const areaHa = hasArea ? ha : null;

      if (!eligible) {
        const reasons = ['not-a-pasture-paddock'];
        unknownSet.push(...reasons);
        return {
          location_id: loc.id,
          name: loc.name ?? null,
          archived: Boolean(loc.archived),
          eligible: false,
          area: { hectares: areaHa, display: fmtArea(areaHa, unitSystem) },
          npk: null,
          pasture_dm_eaten: null,
          bale_grazed: null,
          ...(includeAmendments ? {
            amendments_applied: computeAmendmentsApplied(loc.id, { amendments, amendmentLocations, manureBatches, manureBatchTransactions }, win.start, win.countedThrough, unitSystem),
          } : {}),
          unknown_reasons: reasons,
        };
      }

      const m = computeLocationMetrics(loc, metricCtx);
      eligibleMetricRows.push(m);
      const baleNpk = computeBaleNpk(loc, metricCtx);
      const baleGrazed = computeBaleGrazed(loc, metricCtx, { includeArchived: true });

      const reasons = [];
      if (!m.npkKnown) reasons.push('npk-weights-missing');
      if (m.npkPartial) reasons.push('npk-partial-missing-weights');
      if (m.residualNpkSkippedNoPct > 0) reasons.push('leftover-hay-no-npk-percent');
      if (m.residualNpkSkippedNoWeightDm > 0) reasons.push('leftover-hay-no-weight-or-dm');
      if (m.trampleNpkSkippedNoPreGraze > 0) reasons.push('trampled-forage-no-pre-graze');
      if (m.trampleNpkSkippedNoForageDensity > 0) reasons.push('trampled-forage-no-forage-density');
      if (m.trampleNpkSkippedNoArea > 0) reasons.push('trampled-forage-no-area');
      if (!hasArea) reasons.push('no-acreage');
      if (!m.dmiKnown) reasons.push('pasture-dm-unknown');
      else if (m.dmiPartial) reasons.push('pasture-dm-partial');
      if (m.dmiHayUnknown) reasons.push('hay-readings-missing');
      if (m.dmiFeedCheckNeeded) reasons.push('feed-check-needed');
      unknownSet.push(...reasons);

      const note = residualNpkNote(m);
      const asFert = m.npkKnown ? fertilizerHover(m.pKg, m.kKg, { unitSystem }) : null;
      const asFertPerArea = (m.npkKnown && hasArea)
        ? fertilizerHover(m.pPerHa, m.kPerHa, { unitSystem, perArea: true })
        : null;

      return {
        location_id: loc.id,
        name: loc.name ?? null,
        archived: Boolean(loc.archived),
        eligible: true,
        area: { hectares: areaHa, display: fmtArea(areaHa, unitSystem) },
        npk: {
          known: m.npkKnown,
          partial: m.npkPartial,
          n_kg: m.nKg,
          p_kg: m.pKg,
          k_kg: m.kKg,
          n_kg_per_ha: m.nPerHa,
          p_kg_per_ha: m.pPerHa,
          k_kg_per_ha: m.kPerHa,
          leftover_hay: {
            skipped_no_npk_percent: m.residualNpkSkippedNoPct,
            skipped_no_weight_or_dm: m.residualNpkSkippedNoWeightDm,
            default_kinds: m.residualNpkDefaultKinds || [],
          },
          trampled_forage: {
            n_kg: m.trampleNKg ?? 0,
            p_kg: m.tramplePKg ?? 0,
            k_kg: m.trampleKKg ?? 0,
            skipped_no_pre_graze: m.trampleNpkSkippedNoPreGraze || 0,
            skipped_no_forage_density: m.trampleNpkSkippedNoForageDensity || 0,
            skipped_no_area: m.trampleNpkSkippedNoArea || 0,
            default_kinds: m.trampleNpkDefaultKinds || [],
          },
          display: {
            heading: NPK_ELEMENTAL_HEADING,
            n: fmtNpk(m.nKg, unitSystem),
            p: fmtNpk(m.pKg, unitSystem),
            k: fmtNpk(m.kKg, unitSystem),
            n_per_area: fmtNpkPerArea(m.nPerHa, unitSystem),
            p_per_area: fmtNpkPerArea(m.pPerHa, unitSystem),
            k_per_area: fmtNpkPerArea(m.kPerHa, unitSystem),
            as_fertilizer: asFert,
            as_fertilizer_per_area: asFertPerArea,
            note,
          },
        },
        pasture_dm_eaten: {
          label: 'Pasture DM eaten (implied grazing intake; not growth or yield)',
          known: m.dmiKnown,
          partial: m.dmiPartial,
          kg: m.dmiKg,
          kg_per_ha: m.dmiPerHa,
          counted_days: m.countedDays,
          feed_check_needed: m.dmiFeedCheckNeeded,
          display: {
            dm: fmtWeight(m.dmiKg, unitSystem),
            dm_per_area: fmtWeightPerArea(m.dmiPerHa, unitSystem),
          },
        },
        bale_grazed: {
          note: 'Subset of npk (bale-grazed days and their leftover hay); never add to npk.',
          bale_days: baleGrazed?.baleDays ?? m.baleDays ?? 0,
          hay_kg_per_ha: baleGrazed?.hayPerHa ?? null,
          n_kg: baleNpk.nKg,
          p_kg: baleNpk.pKg,
          k_kg: baleNpk.kKg,
          n_kg_per_ha: baleNpk.nPerHa,
          p_kg_per_ha: baleNpk.pPerHa,
          k_kg_per_ha: baleNpk.kPerHa,
          partial: baleNpk.npkPartial,
          display: {
            n: fmtNpk(baleNpk.nKg, unitSystem),
            p: fmtNpk(baleNpk.pKg, unitSystem),
            k: fmtNpk(baleNpk.kKg, unitSystem),
            n_per_area: fmtNpkPerArea(baleNpk.nPerHa, unitSystem),
            p_per_area: fmtNpkPerArea(baleNpk.pPerHa, unitSystem),
            k_per_area: fmtNpkPerArea(baleNpk.kPerHa, unitSystem),
          },
        },
        ...(includeAmendments ? {
          amendments_applied: computeAmendmentsApplied(loc.id, { amendments, amendmentLocations, manureBatches, manureBatchTransactions }, win.start, win.countedThrough, unitSystem),
        } : {}),
        unknown_reasons: reasons,
      };
    });

    const totals = aggregatePeriodTotals(eligibleMetricRows);
    const farmTotalsOut = {
      n_kg: totals.nKg,
      p_kg: totals.pKg,
      k_kg: totals.kKg,
      known: totals.npkKnown,
      partial: totals.npkPartial,
      display: {
        n: fmtNpk(totals.nKg, unitSystem),
        p: fmtNpk(totals.pKg, unitSystem),
        k: fmtNpk(totals.kKg, unitSystem),
      },
    };
    return { paddocks: paddockResults, farmTotals: farmTotalsOut, unknown: unknownSet };
  }));

  return finish(facts, {
    calcIds,
    unknown,
    rows: paddocks.length,
    table: 'locations',
    window: {
      start: win.start,
      end: win.end,
      counted_through: win.countedThrough,
      source: win.source,
      farm_season: win.farmSeason,
    },
    paddocks,
    farm_totals: farmTotals,
    display: {
      heading: NPK_ELEMENTAL_HEADING,
      basis: NPK_BASIS,
    },
  });
}
