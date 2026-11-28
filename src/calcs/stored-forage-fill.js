/**
 * @file #506 — "Fill from full feed" and the grazing gap (FF1 + GT1, LOCKED
 * t1767s6975). Pure compute-on-read; no store, no DOM. Builds on #436
 * (`plannedStoredDmKg`), FED-8 batch facts and FED-14's month rows.
 *
 *  FED-15  full-feed proposal: one 100%-of-herd-need % line per plan month.
 *  FED-16  plan line preview: planned stored DM per day, need per day and
 *          the grazing gap (share, decimal days per day, grazing days,
 *          pasture DM).
 *  FED-17  main included batch and the units a DM amount equals.
 *
 * Need is the #436 `needOnDate` herd need (DMI basis), today's herd held flat
 * for future days; the caller supplies it as `needForDate(date)`.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { normalizeFeedUnit } from '../utils/feed-units.js';
import { periodMonthRows } from './budget-period.js';
import { eachDateInclusive, plannedStoredDmKg } from './stored-feed-plan.js';
import { stockedBatches, batchDmFacts } from './stored-forage-forecast.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EPS = 1e-9;
const MAX_LINE_DAYS = 400;
const finite = v => v != null && v !== '' && Number.isFinite(Number(v));
const round = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;

/**
 * FED-15. One line per plan month at 100% of herd need (stored as
 * `plannedPct`). A mid-month edge keeps its clipped dates. Invalid periods
 * give no lines.
 */
export function proposeFullFeedPlan({ periodStart, periodEnd } = {}) {
  if (!DATE_RE.test(periodStart ?? '') || !DATE_RE.test(periodEnd ?? '') || periodEnd < periodStart) return { lines: [] };
  const months = periodMonthRows({ start: periodStart, end: periodEnd });
  return { lines: months.map(m => ({ startDate: m.start, endDate: m.end, plannedPct: 100 })) };
}

/**
 * FED-16. Preview of one plan line over its own date span.
 *
 * planned/day and need/day are the span's averages (a % line follows the
 * herd, an amount line is flat). Grazing gap (GT1), only when planned stored
 * DM is below need and need is known (> 0):
 *   share            = clamp(1 − Σ planned ÷ Σ need, 0, 1)
 *   dayPerDay        = round(share × 24 h ÷ 24, 2)       (decimal days)
 *   grazingDays      = round(share × days in the span, 1)
 *   pastureKgPerDay  = need/day − planned/day
 * At or above need (share 0), with need 0, with an unknown amount, or when the
 * rounded share is under 1%, there is no gap.
 */
export function previewPlanLine({ line, needForDate } = {}) {
  if (!line || !DATE_RE.test(line.startDate ?? '') || !DATE_RE.test(line.endDate ?? '') || line.endDate < line.startDate) return null;
  const dates = eachDateInclusive(line.startDate, line.endDate).slice(0, MAX_LINE_DAYS);
  if (!dates.length) return null;
  const kind = line.kind === 'amount' ? 'amount' : 'pct';
  const value = kind === 'amount' ? line.plannedKgDmPerDay : line.plannedPct;
  if (!finite(value) || Number(value) < 0) return null;
  const row = {
    startDate: line.startDate, endDate: line.endDate,
    plannedPct: kind === 'pct' ? Number(value) : null,
    plannedKgDmPerDay: kind === 'amount' ? Number(value) : null,
  };
  let plannedKg = 0;
  let needKg = 0;
  for (const date of dates) {
    const need = Number(needForDate?.(date)) || 0;
    needKg += need;
    plannedKg += plannedStoredDmKg(date, [row], need);
  }
  const days = dates.length;
  const plannedKgPerDay = plannedKg / days;
  const needKgPerDay = needKg / days;
  let gap = null;
  if (needKgPerDay > EPS) {
    const share = Math.min(1, Math.max(0, 1 - plannedKg / needKg));
    const sharePct = Math.round(share * 100);
    // A share that rounds to 0% would read "Grazing 0% · 0.00 day/day": shown as no gap.
    if (share > EPS && sharePct >= 1) {
      const hoursPerDay = share * 24;
      gap = {
        share,
        sharePct,
        dayPerDay: round(hoursPerDay / 24, 2),
        grazingDays: round(share * days, 1),
        pastureKgPerDay: needKgPerDay - plannedKgPerDay,
      };
    }
  }
  return { days, plannedKgPerDay, plannedKgTotal: plannedKg, needKgPerDay, gap };
}

/**
 * FED-17 (batch). The main included batch: among stocked (remaining > 0) live
 * batches included in budgeting, the one with the most known DM on hand.
 * Slice 3 adds the batch "included in budgeting" flag; until 055 is released
 * every live batch is included. A batch with an unknown weight or DM% has no
 * known DM and is never main. Null when there is none.
 */
export function mainIncludedBatch({ batches = [], feedTypes = [], isIncluded = () => true } = {}) {
  const facts = stockedBatches(batches)
    .filter(b => isIncluded(b))
    .map(b => ({ batch: b, facts: batchDmFacts(b, feedTypes) }))
    .filter(x => x.facts.dmKg != null && x.facts.dmKgPerUnit > 0)
    .sort((a, b) => b.facts.dmKg - a.facts.dmKg);
  const main = facts[0];
  if (!main) return null;
  const unit = normalizeFeedUnit(main.batch.unit);
  return {
    batchId: main.batch.id,
    name: main.batch.name || '',
    unit: unit ?? main.batch.unit ?? '',
    massUnit: unit === 'kg' || unit === 'lb' ? unit : null,
    dmKgPerUnit: main.facts.dmKgPerUnit,
    dmPct: main.facts.dmPct,
  };
}

/**
 * FED-17 (amount). What `dmKg` of dry matter is in the main batch's own unit.
 * Counted units (bale, sq bale, ton, bag): dmKg ÷ DM kg per unit. Weighed
 * feed (kg, lb): as-fed mass = dmKg ÷ DM%, returned in kg with the batch's
 * mass unit so the caller formats it in that unit.
 */
export function unitsForDm(main, dmKg) {
  if (!main || !finite(dmKg) || dmKg < 0) return null;
  if (main.massUnit) {
    if (!(main.dmPct > 0)) return null;
    return { kind: 'mass', asFedKg: dmKg / (main.dmPct / 100), massUnit: main.massUnit };
  }
  if (!(main.dmKgPerUnit > 0)) return null;
  return { kind: 'count', units: dmKg / main.dmKgPerUnit, unit: main.unit };
}

registerCalc({
  name: 'FED-15',
  category: 'feed',
  description: '"Fill from full feed": one 100%-of-herd-need % line per plan month (FF1)',
  formula: 'for each plan month row (clipped to the period): line { start, end, planned_pct = 100 }',
  source: 'session_briefs/FULL_FEED_FILL_GRAZING_GAP_506_2026-11-28.md (FF1; LOCK t1767s6975)',
  notes: 'Pure proposal that replaces the draft lines; nothing saves until Save. The line is a % of need, so it follows the herd (#436 needOnDate, today\'s herd flat for future days). Invalid period gives no lines.',
  inputs: [{ name: 'periodStart / periodEnd', type: 'string', unit: 'YYYY-MM-DD (the draft period)' }],
  output: { type: 'object', shape: '{ lines: [{ startDate, endDate, plannedPct }] }', unit: '%' },
  fn: proposeFullFeedPlan,
});

registerCalc({
  name: 'FED-16',
  category: 'feed',
  description: 'Plan line preview and grazing gap (GT1): planned stored DM per day, need per day, grazing share, decimal days per day, grazing days and pasture DM',
  formula: 'planned/day = Σ plannedStoredDmKg(d) ÷ days; need/day = Σ needOnDate(d) ÷ days over the line span; share = clamp(1 − Σ planned ÷ Σ need, 0, 1); day/day = round(share × 24 ÷ 24, 2); grazing days = round(share × days in span, 1); pasture DM/day = need/day − planned/day',
  source: 'session_briefs/FULL_FEED_FILL_GRAZING_GAP_506_2026-11-28.md (GT1; LOCK t1767s6975)',
  notes: 'Pure. No gap (null) when planned ≥ need, need is 0 or unknown, the line amount is blank/invalid, or round(share × 100) < 1. Need uses #436 needOnDate: actual herd on past days, today\'s herd held flat for future days. A line spanning several months uses its own span as "days".',
  inputs: [
    { name: 'line', type: 'object', unit: '{ startDate, endDate, kind: pct | amount, plannedPct | plannedKgDmPerDay (kg) }' },
    { name: 'needForDate', type: 'function', unit: 'date → herd need kg DM/day (#436 needOnDate)' },
  ],
  output: { type: 'object', shape: '{ days, plannedKgPerDay, plannedKgTotal, needKgPerDay, gap: { share, sharePct, dayPerDay, grazingDays, pastureKgPerDay } | null }', unit: 'kg DM / days' },
  fn: previewPlanLine,
});

registerCalc({
  name: 'FED-17',
  category: 'feed',
  description: 'Units of the main included batch: what a planned stored-DM amount equals in the batch\'s own unit',
  formula: 'main = stocked live batch (remaining > 0, included in budgeting) with the most known DM on hand; counted unit: units = DM kg ÷ (kg per unit × DM%); weighed feed (kg, lb): as-fed = DM kg ÷ DM%; month total = per day × days',
  source: 'session_briefs/FULL_FEED_FILL_GRAZING_GAP_506_2026-11-28.md (FF1; Bf1 batch flag in slice 3)',
  notes: 'Pure. Unknown weight or DM% means no known DM, so that batch is never main; no main batch means the units line is omitted. Until the slice 3 batch flag (055) is released, "included" means every live batch.',
  inputs: [
    { name: 'batches / feedTypes', type: 'array', unit: 'live batches and feed-type defaults' },
    { name: 'dmKg', type: 'number', unit: 'kg DM' },
  ],
  output: { type: 'object', shape: '{ kind: count | mass, units | asFedKg, unit | massUnit }', unit: 'batch unit' },
  fn: unitsForDm,
});
