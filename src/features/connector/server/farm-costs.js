/**
 * @file Connector named read: farm_costs (OI-0297 P4, PR-2).
 * Brief: session_briefs/OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md §3.7 & lock note §1.3, §3.
 * Pure, store-free: delegates to CST-1, CST-2, CST-3, NPK-2, npkPriceRow,
 * computeEventNpkToDateCore, buildLocationMetricRows, and aggregatePeriodTotals.
 * Missing NPK prices yield unknown: ['npk-price-missing'] and null values (never 0).
 */
import { getCalcByName } from '../../../utils/calc-registry.js';
import { formatMeasure } from '../../../utils/units-core.js';
import { isLactationPeriodsReleased, LACTATION_PERIODS_SCHEMA_VERSION } from '../../../data/schema-release.js';
import { withZone } from '../../../calcs/primitives/time.js';
import { inMetricsPass } from '../../../calcs/metrics-memo.js';
import { npkPriceRow, npkValue } from '../../../calcs/primitives/prices.js';
import { computeEventNpkToDateCore } from '../../../calcs/event-npk-core.js';
import {
  buildLocationMetricRows, aggregatePeriodTotals, deriveEventStartDate,
} from '../../events/rotation-calendar/location-metrics.js';
import { resolveWindow } from './window-resolve.js';
import { createRowLoader } from './read-rows.js';
import { ToolError } from './tools-errors.js';

const SECTIONS = Object.freeze(['feed', 'npk_value', 'batches']);

const fmtUsd = (val) => (val == null || !Number.isFinite(val) ? null : `$${val.toFixed(2)}`);
const fmtNpk = (kg, unitSystem) => (kg == null ? null : formatMeasure(kg, 'npk', { unitSystem, decimals: 1 }));

/**
 * Handler for connector named read `farm_costs`.
 */
export async function handleFarmCosts(args, ctx, { onlyArgs, uuidArg, farmFacts, finish, calcIds }) {
  onlyArgs(args, ['intent', 'section', 'event_id', 'window_start', 'window_end', 'as_of']);
  const section = args.section ?? 'feed';
  if (!SECTIONS.includes(section)) {
    throw new ToolError('validation', `section must be one of: ${SECTIONS.join(', ')}.`);
  }
  const eventId = uuidArg(args, 'event_id', { optional: true });

  const rows = createRowLoader({ ...ctx, tool: 'farm_costs' });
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
    events, paddockWindows, groupWindows, feedEntries, feedChecks, feedCheckItems,
    batches, feedTypes, forageTypes, batchNutritionalProfiles,
    locations, animals, animalClasses, animalWeightRecords, memberships, calvingRecords,
    lactation, npkPriceHistory, settings,
  ] = await Promise.all([
    rows('events'), rows('eventPaddockWindows'), rows('eventGroupWindows'),
    rows('eventFeedEntries'), rows('eventFeedChecks'), rows('eventFeedCheckItems'),
    rows('batches'), rows('feedTypes'), rows('forageTypes'), rows('batchNutritionalProfiles'),
    rows('locations'), rows('animals'), rows('animalClasses'), rows('animalWeightRecords'),
    rows('animalGroupMemberships'), rows('animalCalvingRecords'),
    loadLactation(), rows('npkPriceHistory'), rows('farmSettings'),
  ]);

  if (eventId && !events.some((e) => e.id === eventId)) {
    throw new ToolError('not_found', 'No such event on this farm.');
  }

  const farmSettings = settings[0] ?? null;
  const win = resolveWindow(args, farmSettings, facts.asOf);
  const unitSystem = facts.unitSystem;

  const cst1Fn = getCalcByName('CST-1').fn;
  const cst2Fn = getCalcByName('CST-2').fn;
  const cst3Fn = getCalcByName('CST-3').fn;

  const batchesById = new Map(batches.map((b) => [b.id, b]));
  const feedTypesById = new Map(feedTypes.map((ft) => [ft.id, ft]));

  const candidateEvents = eventId
    ? events.filter((e) => e.id === eventId)
    : events.filter((e) => {
        const evPws = paddockWindows.filter((pw) => pw.eventId === e.id);
        const evGws = groupWindows.filter((gw) => gw.eventId === e.id);
        const start = deriveEventStartDate(e.id, { paddockWindows: evPws, groupWindows: evGws, event: e }) || e.dateIn;
        const end = e.dateOut || facts.asOf;
        if (!start) return !e.dateOut;
        return start <= win.end && end >= win.start;
      });

  const computed = withZone(facts.tz, () => inMetricsPass(() => {
    const unknown = [];
    if (lactation.unknown) unknown.push('lactation-periods-not-included');

    if (section === 'batches') {
      const items = batches.map((b) => {
        const qty = Number(b.quantity);
        const rawUnitCost = b.costPerUnit != null && Number.isFinite(Number(b.costPerUnit)) ? Number(b.costPerUnit) : null;
        const rawTotal = b.costTotal != null && Number.isFinite(Number(b.costTotal)) ? Number(b.costTotal) : null;
        const unitCost = rawUnitCost != null
          ? rawUnitCost
          : (rawTotal != null && qty > 0 ? cst2Fn({ costTotal: rawTotal, quantityOriginal: qty }) : null);
        const totalCost = rawTotal != null
          ? rawTotal
          : (unitCost != null && Number.isFinite(qty) ? qty * unitCost : null);
        if (unitCost == null) unknown.push('batch-cost-missing');
        const ft = feedTypesById.get(b.feedTypeId) ?? null;
        return {
          batch_id: b.id,
          name: b.name ?? null,
          feed_type_name: ft?.name ?? null,
          archived: Boolean(b.archived),
          quantity: Number.isFinite(qty) ? qty : null,
          unit: b.unit ?? null,
          cost_per_unit_usd: unitCost,
          total_cost_usd: totalCost,
          display: {
            cost_per_unit: fmtUsd(unitCost),
            total_cost: fmtUsd(totalCost),
          },
        };
      });

      const knownTotals = items.filter((i) => !i.archived && i.total_cost_usd != null);
      const totalValueUsd = knownTotals.length > 0
        ? knownTotals.reduce((s, i) => s + i.total_cost_usd, 0)
        : (items.some((i) => !i.archived) ? null : 0);

      return {
        table: 'batches',
        items,
        summary: {
          batch_count: items.length,
          active_total_cost_usd: totalValueUsd,
          display: { active_total_cost: fmtUsd(totalValueUsd) },
        },
        unknown,
      };
    }

    if (section === 'npk_value') {
      const priceRow = npkPriceRow(npkPriceHistory);
      if (!priceRow) unknown.push('npk-price-missing');

      const priceInputs = priceRow ? {
        nPricePerKg: Number(priceRow.nPricePerKg ?? 0) || 0,
        pPricePerKg: Number(priceRow.pPricePerKg ?? 0) || 0,
        kPricePerKg: Number(priceRow.kPricePerKg ?? 0) || 0,
      } : null;

      const metricCtx = {
        events, paddockWindows, groupWindows, memberships, animals,
        animalClasses, animalWeightRecords, calvingRecords,
        animalLactationPeriods: lactation.rows,
        locations, feedEntries, feedChecks, feedCheckItems,
        batches, feedTypes, forageTypes, batchNutritionalProfiles,
        farmSettings, windowStart: win.start, windowEnd: win.end, today: facts.asOf,
      };
      const locRows = buildLocationMetricRows(locations, metricCtx);
      const periodTotals = aggregatePeriodTotals(locRows);

      const periodValueUsd = priceRow && periodTotals.npkKnown && periodTotals.nKg != null
        ? npkValue({ nKg: periodTotals.nKg, pKg: periodTotals.pKg, kKg: periodTotals.kKg }, priceRow)
        : null;

      const npkRows = {
        events, groupWindows, paddockWindows, memberships, animals,
        animalClasses, animalWeightRecords, npkPriceHistory,
      };
      const eventItems = candidateEvents.map((ev) => {
        const evNpk = computeEventNpkToDateCore(ev, npkRows, { today: facts.asOf });
        const evValueUsd = priceInputs && evNpk.hasGroups
          ? cst3Fn({ nKg: evNpk.nKg, pKg: evNpk.pKg, kKg: evNpk.kKg, ...priceInputs })
          : null;
        return {
          event_id: ev.id,
          date_in: deriveEventStartDate(ev.id, {
            paddockWindows: paddockWindows.filter((pw) => pw.eventId === ev.id),
            groupWindows: groupWindows.filter((gw) => gw.eventId === ev.id),
            event: ev,
          }) || ev.dateIn || null,
          date_out: ev.dateOut ?? null,
          has_groups: evNpk.hasGroups,
          n_kg: evNpk.nKg,
          p_kg: evNpk.pKg,
          k_kg: evNpk.kKg,
          value_usd: evValueUsd,
          display: {
            n: fmtNpk(evNpk.nKg, unitSystem),
            p: fmtNpk(evNpk.pKg, unitSystem),
            k: fmtNpk(evNpk.kKg, unitSystem),
            value: fmtUsd(evValueUsd),
          },
        };
      });

      return {
        table: 'npk_price_history',
        price_snapshot: priceRow ? {
          id: priceRow.id ?? null,
          effective_date: priceRow.effectiveDate ?? null,
          n_price_per_kg: priceInputs.nPricePerKg,
          p_price_per_kg: priceInputs.pPricePerKg,
          k_price_per_kg: priceInputs.kPricePerKg,
        } : null,
        farm_period: {
          npk_known: periodTotals.npkKnown,
          npk_partial: periodTotals.npkPartial,
          n_kg: periodTotals.nKg,
          p_kg: periodTotals.pKg,
          k_kg: periodTotals.kKg,
          value_usd: periodValueUsd,
          display: {
            n: fmtNpk(periodTotals.nKg, unitSystem),
            p: fmtNpk(periodTotals.pKg, unitSystem),
            k: fmtNpk(periodTotals.kKg, unitSystem),
            value: fmtUsd(periodValueUsd),
          },
        },
        items: eventItems,
        unknown,
      };
    }

    // Default section: 'feed' (CST-1)
    let grandTotal = 0;
    let grandKnown = 0;
    let grandMissing = 0;

    const items = candidateEvents.map((ev) => {
      const evEntries = feedEntries.filter((fe) => fe.eventId === ev.id && (Number(fe.quantity) || 0) > 0);
      const knownEntries = [];
      let missingCostCount = 0;

      for (const fe of evEntries) {
        // B6: pool carries / removals have no batch by constraint; Reports costs them at 0.
        if (fe.kind === 'pool_carry' || fe.kind === 'pool_removal') continue;
        const b = batchesById.get(fe.batchId);
        const unitCost = b?.costPerUnit != null && Number.isFinite(Number(b.costPerUnit)) ? Number(b.costPerUnit) : null;
        if (unitCost != null) {
          // Legacy entry_type 'removal' rows subtract, as the event card does (dashboard/index.js).
          const qty = Number(fe.quantity) || 0;
          knownEntries.push({ qtyUnits: fe.entryType === 'removal' ? -qty : qty, costPerUnit: unitCost });
        } else {
          missingCostCount += 1;
        }
      }

      if (missingCostCount > 0) unknown.push('feed-batch-cost-missing');
      const costUsd = knownEntries.length > 0
        ? cst1Fn({ entries: knownEntries })
        : (missingCostCount > 0 ? null : 0);
      const partial = knownEntries.length > 0 && missingCostCount > 0;

      if (costUsd != null) {
        grandTotal += costUsd;
        grandKnown += knownEntries.length;
      }
      grandMissing += missingCostCount;

      return {
        event_id: ev.id,
        date_in: deriveEventStartDate(ev.id, {
          paddockWindows: paddockWindows.filter((pw) => pw.eventId === ev.id),
          groupWindows: groupWindows.filter((gw) => gw.eventId === ev.id),
          event: ev,
        }) || ev.dateIn || null,
        date_out: ev.dateOut ?? null,
        entry_count: evEntries.length,
        known_cost_entries: knownEntries.length,
        missing_cost_entries: missingCostCount,
        partial,
        cost_usd: costUsd,
        display: { cost: fmtUsd(costUsd) },
      };
    });

    const totalCostUsd = grandKnown > 0 ? grandTotal : (grandMissing > 0 ? null : 0);
    return {
      table: 'event_feed_entries',
      items,
      summary: {
        event_count: items.length,
        total_cost_usd: totalCostUsd,
        partial: grandKnown > 0 && grandMissing > 0,
        display: { total_cost: fmtUsd(totalCostUsd) },
      },
      unknown,
    };
  }));

  return finish(facts, {
    calcIds,
    unknown: [...new Set(computed.unknown)],
    rows: computed.items.length,
    table: computed.table,
    section,
    window: {
      start: win.start,
      end: win.end,
      counted_through: win.countedThrough,
      source: win.source,
    },
    ...(computed.price_snapshot !== undefined ? { price_snapshot: computed.price_snapshot } : {}),
    ...(computed.farm_period !== undefined ? { farm_period: computed.farm_period } : {}),
    ...(computed.summary !== undefined ? { summary: computed.summary } : {}),
    items: computed.items,
  });
}
