/**
 * @file Connector named read: milk_summary (OI-0297 P4, PR-2).
 * Brief: session_briefs/OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md §3.8 & lock note §1.3, §3.
 * Pure, store-free: delegates to isDairyVisible, perPickupTotals, spreadDailyTotals,
 * milkingGrazingOn, summarizeGrazingBlocks (MLK-1).
 * Dairy gate: isDairyVisible false -> unknown: ['dairy_off'], empty items.
 */
import { getCalcByName } from '../../../utils/calc-registry.js';
import { formatMeasure } from '../../../utils/units-core.js';
import { withZone } from '../../../calcs/primitives/time.js';
import { inMetricsPass } from '../../../calcs/metrics-memo.js';
import { isDairyVisible, localDateOf } from '../../milk/milk-calcs.js';
import { resolveDairySettings } from '../../../entities/farm-setting.js';
import { resolveWindow } from './window-resolve.js';
import { createRowLoader } from './read-rows.js';
import { ToolError } from './tools-errors.js';

const SECTIONS = Object.freeze(['pickups', 'daily', 'grazing']);

const fmtMilk = (kg, unitSystem) => (kg == null ? null : formatMeasure(kg, 'weight', { unitSystem, decimals: 1 }));

/**
 * Handler for connector named read `milk_summary`.
 */
export async function handleMilkSummary(args, ctx, { onlyArgs, farmFacts, finish, calcIds }) {
  onlyArgs(args, ['intent', 'section', 'window_start', 'window_end', 'as_of']);
  const section = args.section ?? 'pickups';
  if (!SECTIONS.includes(section)) {
    throw new ToolError('validation', `section must be one of: ${SECTIONS.join(', ')}.`);
  }

  const rows = createRowLoader({ ...ctx, tool: 'milk_summary' });
  const facts = await farmFacts({ rows, now: ctx.now, args });

  const [
    farms, settings, animals, animalClasses,
    milkPickups, calfMilkFeedings,
    groups, groupWindows, paddockWindows, locations,
  ] = await Promise.all([
    rows('farms'), rows('farmSettings'), rows('animals'), rows('animalClasses'),
    rows('milkPickups'), rows('calfMilkFeedings'),
    rows('groups'), rows('eventGroupWindows'), rows('eventPaddockWindows'), rows('locations'),
  ]);

  const farmSettings = settings[0] ?? null;
  const win = resolveWindow(args, farmSettings, facts.asOf);
  const unitSystem = facts.unitSystem;

  const dairyVisible = isDairyVisible({
    farms,
    farmSettings: settings,
    animals,
    animalClasses,
    ceiling: ctx.begin.schema_version,
  });

  if (!dairyVisible) {
    return finish(facts, {
      calcIds,
      unknown: ['dairy_off'],
      rows: 0,
      table: 'milk_pickups',
      section,
      dairy_visible: false,
      window: {
        start: win.start,
        end: win.end,
        counted_through: win.countedThrough,
        source: win.source,
      },
      items: [],
    });
  }

  const mlk1Fn = getCalcByName('MLK-1').fn;
  const dairySettings = resolveDairySettings(farmSettings);

  const computed = withZone(facts.tz, () => inMetricsPass(() => {
    const base = mlk1Fn({ pickups: milkPickups, feedings: calfMilkFeedings });

    if (section === 'daily') {
      const days = base.daily.filter((d) => d.date >= win.start && d.date <= win.end);
      const items = days.map((d) => ({
        date: d.date,
        pickup_kg: d.pickupKg,
        calf_kg: d.calfKg,
        total_kg: d.totalKg,
        estimated: d.estimated,
        display: {
          pickup: fmtMilk(d.pickupKg, unitSystem),
          calf: fmtMilk(d.calfKg, unitSystem),
          total: fmtMilk(d.totalKg, unitSystem),
        },
      }));
      const totalKg = items.reduce((s, i) => s + i.total_kg, 0);
      return {
        items,
        summary: {
          days: items.length,
          total_kg: totalKg,
          display: { total: fmtMilk(totalKg, unitSystem) },
        },
      };
    }

    if (section === 'grazing') {
      const milkDays = base.daily
        .filter((d) => d.date >= win.start && d.date <= win.end)
        .map((d) => d.date);
      const targetDates = milkDays.length > 0 ? milkDays : [win.countedThrough];
      const offsetDays = dairySettings.milkGrazingOffsetDays;

      const items = targetDates.map((milkDate) => {
        const res = mlk1Fn({
          pickups: [],
          feedings: [],
          grazing: {
            milkDate,
            offsetDays,
            groups,
            groupWindows,
            paddockWindows,
            locations,
            today: facts.asOf,
          },
        }).grazing;
        return {
          milk_date: milkDate,
          grazing_date: res.grazingDate,
          offset_days: offsetDays,
          blocks: res.blocks.map((b) => ({
            group_id: b.groupId,
            group_name: b.groupName,
            location_id: b.locationId,
            location_name: b.locationName,
          })),
          summary: res.summary.map((s) => ({
            group_ids: s.groupIds,
            group_names: s.groupNames,
            paddocks: s.paddocks.map((p) => ({ location_id: p.locationId, location_name: p.locationName })),
          })),
        };
      });

      return {
        items,
        offset_days: offsetDays,
      };
    }

    // Default section: 'pickups'
    const pickupRows = base.pickups.rows.filter((r) => {
      const d = localDateOf(r.pickup.pickedUpAt);
      return d != null && d >= win.start && d <= win.end;
    });
    const items = pickupRows.map((r) => ({
      pickup_id: r.pickup.id,
      farm_id: r.farmId ?? null,
      picked_up_at: r.pickup.pickedUpAt,
      date: localDateOf(r.pickup.pickedUpAt),
      prev_picked_up_at: r.prevPickedUpAt,
      span_days: r.spanDays,
      pickup_kg: r.pickupKg,
      calf_kg: r.calfKg,
      total_kg: r.totalKg,
      kg_per_day: r.kgPerDay,
      feeding_count: r.feedings.length,
      display: {
        pickup: fmtMilk(r.pickupKg, unitSystem),
        calf: fmtMilk(r.calfKg, unitSystem),
        total: fmtMilk(r.totalKg, unitSystem),
        per_day: fmtMilk(r.kgPerDay, unitSystem),
      },
    }));

    const sinceLast = base.pickups.sinceLast.map((s) => ({
      farm_id: s.farmId ?? null,
      feeding_count: s.feedings.length,
      calf_kg: s.calfKg,
      display: { calf: fmtMilk(s.calfKg, unitSystem) },
    }));

    const totalKg = items.reduce((s, i) => s + i.total_kg, 0);
    return {
      items,
      since_last: sinceLast,
      summary: {
        pickup_count: items.length,
        total_kg: totalKg,
        display: { total: fmtMilk(totalKg, unitSystem) },
      },
    };
  }));

  return finish(facts, {
    calcIds,
    unknown: [],
    rows: computed.items.length,
    table: 'milk_pickups',
    section,
    dairy_visible: true,
    window: {
      start: win.start,
      end: win.end,
      counted_through: win.countedThrough,
      source: win.source,
    },
    ...(computed.offset_days !== undefined ? { offset_days: computed.offset_days } : {}),
    ...(computed.since_last !== undefined ? { since_last: computed.since_last } : {}),
    ...(computed.summary !== undefined ? { summary: computed.summary } : {}),
    items: computed.items,
  });
}
