/**
 * @file Connector named read: stored_feed_budget (OI-0297 P3, PR-1).
 * Sections: 'summary' (default) | 'plan' | 'lock' | 'scorecard' | 'last_winter' | 'on_hand'.
 * Calls the shared pure composer computeFarmPlanSummaryCore (src/calcs/stored-feed-summary.js)
 * and the pure stored-forage / winter-history / feed-residual / manure calcs unchanged.
 */
import { computeFarmPlanSummaryCore } from '../../../calcs/stored-feed-summary.js';
import { computeOnHandDm, liveBatches, batchDmFacts, batchRemaining } from '../../../calcs/stored-forage-forecast.js';
import { lastWinterByMonth, computeStoredForageScorecard, proposePlanFromLastSeason, priorYearWindow } from '../../../calcs/stored-forage-scorecard.js';
import { computeWinterHistory } from '../../../calcs/winter-history.js';
import { excludedBatchIds } from '../../../calcs/budget-batch-flag.js';
import { mainIncludedBatch, proposeFullFeedPlan, previewPlanLine } from '../../../calcs/stored-forage-fill.js';
import { getCalcByName } from '../../../utils/calc-registry.js';
import { formatMeasure } from '../../../utils/units-core.js';
import { withZone } from '../../../calcs/primitives/time.js';
import { inMetricsPass } from '../../../calcs/metrics-memo.js';
import {
  isLactationPeriodsReleased, LACTATION_PERIODS_SCHEMA_VERSION,
  isStoredFeedPlanReleased, isPlanLockReleased,
} from '../../../data/schema-release.js';
import { ToolError } from './tools-errors.js';
import { createRowLoader } from './read-rows.js';

const SECTIONS = ['summary', 'plan', 'lock', 'scorecard', 'last_winter', 'on_hand'];
const HISTORY_SCHEMA_VERSION = 45;
const PLANS_SCHEMA_VERSION = 52;
const LOCKS_SCHEMA_VERSION = 55;

function fmtKg(kg, unitSystem) {
  return kg == null || !Number.isFinite(kg) ? null : formatMeasure(kg, 'weight', { unitSystem });
}

export async function handleStoredFeedBudget(args, ctx, helpers) {
  const { onlyArgs, uuidArg, farmFacts, finish, calcIds } = helpers;
  onlyArgs(args, ['section', 'farm_id', 'as_of']);

  const section = args?.section ?? 'summary';
  if (typeof section !== 'string' || !SECTIONS.includes(section)) {
    throw new ToolError('validation', 'section must be one of: summary, plan, lock, scorecard, last_winter, on_hand.');
  }
  const requestedFarmId = uuidArg(args, 'farm_id', { optional: true });

  const rows = createRowLoader({ ...ctx, tool: 'stored_feed_budget' });
  const facts = await farmFacts({ rows, now: ctx.now, args });
  const stamp = ctx.begin.schema_version;

  const plansReleased = isStoredFeedPlanReleased(stamp) && stamp >= PLANS_SCHEMA_VERSION;
  const locksReleased = isPlanLockReleased(stamp) && stamp >= LOCKS_SCHEMA_VERSION;
  const historyReleased = stamp >= HISTORY_SCHEMA_VERSION;
  const lactationReleased = isLactationPeriodsReleased(stamp) && stamp >= LACTATION_PERIODS_SCHEMA_VERSION;

  const [
    farms, events, eventGroupWindows, eventPaddockWindows, animalGroupMemberships,
    animals, animalClasses, animalWeightRecords, animalCalvingRecords, animalLactationPeriods,
    locations, groups, eventFeedEntries, eventFeedChecks, eventFeedCheckItems,
    batches, feedTypes, batchAdjustments, batchLocationBalances,
    storedFeedPlans, storedFeedPlanRows, storedFeedPlanLocks,
    historicalFeedings, historicalAnimalBasis,
    manureBatches, manureBatchTransactions,
  ] = await Promise.all([
    rows('farms'), rows('events'), rows('eventGroupWindows'), rows('eventPaddockWindows'),
    rows('animalGroupMemberships'), rows('animals'), rows('animalClasses'), rows('animalWeightRecords'),
    rows('animalCalvingRecords'), lactationReleased ? rows('animalLactationPeriods').catch(() => []) : Promise.resolve([]),
    rows('locations'), rows('groups'), rows('eventFeedEntries'), rows('eventFeedChecks'), rows('eventFeedCheckItems'),
    rows('batches'), rows('feedTypes'), rows('batchAdjustments'), rows('batchLocationBalances'),
    plansReleased ? rows('storedFeedPlans') : Promise.resolve([]),
    plansReleased ? rows('storedFeedPlanRows') : Promise.resolve([]),
    locksReleased ? rows('storedFeedPlanLocks') : Promise.resolve([]),
    historyReleased ? rows('historicalFeedings') : Promise.resolve([]),
    historyReleased ? rows('historicalAnimalBasis') : Promise.resolve([]),
    rows('manureBatches'), rows('manureBatchTransactions'),
  ]);

  const activeFarms = farms.filter((f) => !f.archived);
  let farm = null;
  if (requestedFarmId) {
    farm = farms.find((f) => f.id === requestedFarmId) ?? null;
    if (!farm) throw new ToolError('not_found', 'No such farm on this operation.');
  } else if (activeFarms.length === 1) {
    farm = activeFarms[0];
  } else if (farms.length === 1) {
    farm = farms[0];
  } else if (activeFarms.length > 1) {
    throw new ToolError('validation', 'This operation has multiple farms; pass farm_id to pick one.');
  }

  const unitSystem = facts.unitSystem;
  const allRows = {
    events, eventGroupWindows, eventPaddockWindows, animalGroupMemberships,
    animals, animalClasses, animalWeightRecords, animalCalvingRecords, animalLactationPeriods,
    locations, groups, eventFeedEntries, eventFeedChecks, eventFeedCheckItems,
    batches, feedTypes, batchAdjustments, batchLocationBalances,
    storedFeedPlans, storedFeedPlanRows, storedFeedPlanLocks,
  };

  const computed = withZone(facts.tz, () => inMetricsPass(() => {
    const unknown = [];
    if (!lactationReleased) unknown.push('lactation-periods-not-included');
    if (!plansReleased) unknown.push('stored-feed-plans-not-included');
    if (!locksReleased) unknown.push('stored-feed-plan-locks-not-included');
    if (!historyReleased) unknown.push('winter-history-not-included');
    if (!farm) unknown.push('no-farm');

    const result = farm
      ? computeFarmPlanSummaryCore({ farmId: farm.id, rows: allRows, today: facts.asOf, planLockReleased: locksReleased })
      : null;

    const onHand = computeOnHandDm({ batches, feedTypes });
    const excluded = [...excludedBatchIds(batches)];

    // Manure remaining + NPK (FED-4, FED-5)
    const fed4Fn = getCalcByName('FED-4').fn;
    const fed5Fn = getCalcByName('FED-5').fn;
    const manureSummary = manureBatches.map((mb) => {
      const txs = manureBatchTransactions.filter((t) => t.batchId === mb.id);
      const remainingKg = fed4Fn({ totalKg: Number(mb.totalKg) || 0, transactions: txs });
      const remainingNpk = fed5Fn({
        totalNKg: Number(mb.totalNKg) || 0,
        totalPKg: Number(mb.totalPKg) || 0,
        totalKKg: Number(mb.totalKKg) || 0,
        remainingKg,
        totalKg: Number(mb.totalKg) || 0,
      });
      return {
        batch_id: mb.id,
        name: mb.name ?? null,
        total_kg: Number(mb.totalKg) || 0,
        remaining_kg: remainingKg,
        remaining_npk: { n_kg: remainingNpk.nKg, p_kg: remainingNpk.pKg, k_kg: remainingNpk.kKg },
        display: { remaining: fmtKg(remainingKg, unitSystem) },
      };
    });

    // Feed residuals (FED-1, FED-2, FED-3) across farm events
    const fed1Fn = getCalcByName('FED-1').fn;
    const fed2Fn = getCalcByName('FED-2').fn;
    const fed3Fn = getCalcByName('FED-3').fn;
    const farmEventIds = new Set(farm ? events.filter((e) => e.farmId === farm.id).map((e) => e.id) : []);
    const farmEntries = eventFeedEntries.filter((e) => farmEventIds.has(e.eventId));
    const deliveredToDateKg = fed2Fn({
      entries: farmEntries.map((e) => {
        const b = batches.find((x) => x.id === e.batchId);
        const ft = b ? feedTypes.find((x) => x.id === b.feedTypeId) : null;
        return {
          fedAt: e.fedAt,
          quantity: Number(e.quantity) || 0,
          unitWeightKg: Number(e.unitWeightKg ?? b?.unitWeightKg) || 0,
          dmPct: Number(e.dmPercent ?? b?.dmPercent ?? ft?.dmPercent) || 0,
        };
      }),
      cutoffDate: facts.asOf,
    });
    const wasteKg = result?.waste?.dmKg ?? null;
    const residualPct = (wasteKg != null && deliveredToDateKg > 0)
      ? fed1Fn({ remainingQuantity: wasteKg, totalDelivered: deliveredToDateKg })
      : null;
    const organicMatterResidualKg = wasteKg != null ? fed3Fn({ remainingDmKg: wasteKg }) : null;

    const winterHist = historyReleased
      ? computeWinterHistory({ basisRows: historicalAnimalBasis, feedingRows: historicalFeedings })
      : { dmByDate: {}, totalDmKg: 0 };

    const plan = result?.plan ?? null;
    if (section === 'on_hand') {
      const live = liveBatches(batches);
      const batchRows = live.map((b) => {
        const rem = batchRemaining(b);
        const f = batchDmFacts(b, feedTypes);
        return {
          batch_id: b.id,
          name: b.name ?? null,
          remaining_units: rem,
          dm_kg: f.dmKg,
          excluded_from_budget: excluded.includes(b.id),
          display: { dm: fmtKg(f.dmKg, unitSystem) },
        };
      });
      return {
        unknown,
        payload: {
          on_hand_dm_kg: onHand.dmKg,
          known: onHand.known,
          excluded_batch_ids: excluded,
          batches: batchRows,
          manure_batches: manureSummary,
          display: { on_hand_dm: fmtKg(onHand.dmKg, unitSystem) },
        },
      };
    }

    if (section === 'last_winter') {
      const months = [];
      let lw = [];
      let proposed = null;
      if (plan) {
        const prev = priorYearWindow(plan.periodStart, plan.periodEnd);
        let cur = prev.start.slice(0, 7);
        const endYm = prev.end.slice(0, 7);
        while (cur <= endYm && months.length < 24) {
          months.push(cur);
          const [y, m] = cur.split('-').map(Number);
          cur = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
        }
        lw = lastWinterByMonth({
          months,
          feedingRows: historicalFeedings,
          appFedByDate: result?.pace?.fedByDate ?? new Map(),
          eatenByDate: result?.pace?.eatenByDate ?? new Map(),
        });
        proposed = proposePlanFromLastSeason({ periodStart: plan.periodStart, periodEnd: plan.periodEnd, lastWinter: lw });
      }
      return {
        unknown,
        payload: {
          plan_id: plan?.id ?? null,
          winter_history_total_dm_kg: winterHist.totalDmKg ?? 0,
          months: lw,
          proposed_from_last_season: proposed,
          display: { winter_history_total_dm: fmtKg(winterHist.totalDmKg ?? 0, unitSystem) },
        },
      };
    }

    if (section === 'lock') {
      return {
        unknown,
        payload: {
          plan_id: plan?.id ?? null,
          current_lock: result?.lock ?? null,
          lock_history: result?.locks ?? [],
          variance: result?.variance ?? null,
          excluded_batch_ids: excluded,
        },
      };
    }

    if (section === 'scorecard') {
      const scorecard = plan
        ? computeStoredForageScorecard({
            summary: result.summary,
            cost: result.cost,
            today: facts.asOf,
            waste: result.waste,
            lastWinterSeason: null,
          })
        : null;
      return {
        unknown,
        payload: {
          plan_id: plan?.id ?? null,
          scorecard,
          cost: result?.cost ?? null,
          waste: result?.waste ?? null,
        },
      };
    }

    if (section === 'plan') {
      const mainBatch = mainIncludedBatch({ batches, feedTypes });
      const linePreviews = plan ? (result.rows || []).map((row) => ({
        row_id: row.id ?? null,
        ...previewPlanLine({ row, plan, mainBatch, today: facts.asOf }),
      })) : [];
      const fullFeedProposal = plan && result?.ctx
        ? proposeFullFeedPlan({ plan, today: facts.asOf, demandOpts: {
            groupWindows: result.ctx.groupWindows, memberships: result.ctx.memberships,
            animals: result.ctx.animals, animalClasses: result.ctx.animalClasses,
            animalWeightRecords: result.ctx.animalWeightRecords, calvingRecords: result.ctx.calvingRecords,
            animalLactationPeriods: result.ctx.animalLactationPeriods, events: result.ctx.events,
            groups: result.ctx.groups,
          } })
        : null;
      return {
        unknown,
        payload: {
          plan: plan ? {
            id: plan.id, farm_id: plan.farmId,
            period_start: plan.periodStart, period_end: plan.periodEnd,
          } : null,
          lines: result?.rows ?? [],
          line_previews: linePreviews,
          main_included_batch_id: mainBatch?.id ?? null,
          full_feed_proposal: fullFeedProposal,
          summary: result?.summary ?? null,
        },
      };
    }

    // Default section: 'summary'
    return {
      unknown,
      payload: {
        farm_id: farm?.id ?? null,
        farm_name: farm?.name ?? null,
        plan: plan ? {
          id: plan.id, farm_id: plan.farmId,
          period_start: plan.periodStart, period_end: plan.periodEnd,
        } : null,
        summary: result?.summary ?? { hasPlan: false },
        forecast: result?.forecast ?? null,
        cost: result?.cost ?? null,
        lock: result?.lock ?? null,
        variance: result?.variance ?? null,
        eaten_mixed: result?.eatenMixed ?? false,
        excluded_batch_ids: excluded,
        residuals: {
          delivered_to_date_dm_kg: deliveredToDateKg,
          waste_dm_kg: wasteKg,
          residual_pct: residualPct,
          organic_matter_residual_kg: organicMatterResidualKg,
          display: {
            delivered_to_date: fmtKg(deliveredToDateKg, unitSystem),
            waste: fmtKg(wasteKg, unitSystem),
          },
        },
        manure_batches: manureSummary,
        on_hand_dm_kg: onHand.dmKg,
        winter_history_total_dm_kg: winterHist.totalDmKg ?? 0,
        display: {
          on_hand_dm: fmtKg(onHand.dmKg, unitSystem),
          planned_season_dm: fmtKg(result?.summary?.seasonToDate?.plannedKg ?? null, unitSystem),
          eaten_season_dm: fmtKg(result?.summary?.seasonToDate?.eatenKg ?? null, unitSystem),
        },
      },
    };
  }));

  return finish(facts, {
    calcIds,
    unknown: computed.unknown,
    rows: 1,
    table: 'stored_feed_plans',
    section,
    ...computed.payload,
  });
}
