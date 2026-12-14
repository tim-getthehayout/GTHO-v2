/**
 * @file #506 — "Fill from full feed" and the grazing gap (FF1 + GT1, LOCKED
 * t1767s6975). Pure compute-on-read; no store, no DOM. Builds on #436
 * (`plannedStoredDmKg`), FED-8 batch facts and FED-14's month rows.
 *
 *  FED-15  full-feed proposal: one herd-need amount line per plan month.
 *  FED-16  plan line preview: planned stored DM per day, need per day and
 *          the grazing gap (share, decimal days per day, grazing days,
 *          pasture DM).
 *  FED-17  main included batch and the units a DM amount equals.
 *  FED-18  (#516 Rc1) herd need for a line span, one amount per line, and
 *          Recast from current herd.
 *
 * Need is the #436 `needOnDate` herd need (DMI basis), today's herd held flat
 * for future days; the caller supplies it as `needForDate(date)`.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { normalizeFeedUnit } from '../utils/feed-units.js';
import { periodMonthRows } from './budget-period.js';
import { plannedStoredDmKg } from './stored-feed-plan.js';
import { stockedBatches, batchDmFacts } from './stored-forage-forecast.js';
import { eachDate } from './primitives/time.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EPS = 1e-9;
const MAX_LINE_DAYS = 400;
const finite = v => v != null && v !== '' && Number.isFinite(Number(v));
const round = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;

/**
 * FED-18 (need). The herd's DM need for a line over its own span: the mean of
 * `needForDate(d)` (#436 needOnDate: actual herd on past days, today's herd
 * and weights held flat for future days), the same basis as FED-16. Null when
 * the span is invalid or the need is 0/unknown (no weights), never 0.
 */
export function herdNeedForSpan({ startDate, endDate, needForDate } = {}) {
  if (!DATE_RE.test(startDate ?? '') || !DATE_RE.test(endDate ?? '') || endDate < startDate) return null;
  const dates = eachDate(startDate, endDate).slice(0, MAX_LINE_DAYS);
  if (!dates.length || typeof needForDate !== 'function') return null;
  let total = 0;
  for (const date of dates) total += Number(needForDate(date)) || 0;
  const perDay = total / dates.length;
  return perDay > EPS ? { days: dates.length, needKgPerDay: perDay, needKgTotal: total } : null;
}

/**
 * FED-15 (after #516 Rc1). One amount line per plan month: the herd's need over
 * that line's span, saved as amount_source = 'herd'. A mid-month edge keeps its
 * clipped dates. With unknown need the amount is null (blank), never 0. Invalid
 * periods give no lines.
 */
export function proposeFullFeedPlan({ periodStart, periodEnd, needForDate } = {}) {
  if (!DATE_RE.test(periodStart ?? '') || !DATE_RE.test(periodEnd ?? '') || periodEnd < periodStart) return { lines: [] };
  const months = periodMonthRows({ start: periodStart, end: periodEnd });
  return {
    lines: months.map(m => ({
      startDate: m.start,
      endDate: m.end,
      plannedKgDmPerDay: herdNeedForSpan({ startDate: m.start, endDate: m.end, needForDate })?.needKgPerDay ?? null,
      amountSource: 'herd',
    })),
  };
}

/**
 * FED-18 (effective amount). kg DM/day a line plans over its span: the typed
 * amount, or for a legacy planned_pct line pct × need averaged over the span
 * (what the read side already plans). Null when blank or unknown.
 */
export function lineAmountKgPerDay(line, needForDate) {
  if (!line) return null;
  if (finite(line.plannedKgDmPerDay) && !finite(line.plannedPct)) return Number(line.plannedKgDmPerDay);
  if (finite(line.plannedPct) && !finite(line.plannedKgDmPerDay)) {
    const p = previewPlanLine({ line: { startDate: line.startDate, endDate: line.endDate, kind: 'pct', plannedPct: line.plannedPct }, needForDate });
    return p ? p.plannedKgPerDay : null;
  }
  return null;
}

/**
 * FED-18 (Recast from current herd). Pure plan; nothing is written. Per line:
 *   locked  (slice 3 hook)        -> kept as is, outcome 'locked', never touched
 *   need unknown                  -> kept as is, outcome 'kept' + unknown (never overwritten)
 *   source 'edited', not replaceEdited -> kept
 *   otherwise                     -> replaced with the herd need (a legacy planned_pct
 *                                    line becomes pct × need, the amount it already read
 *                                    as); the source resets to 'herd'
 * Legacy planned_pct lines count as 'herd'. With `sourceKnown` false (the
 * amount_source column is not released) every line counts as 'herd'.
 * Returns [{ index, outcome, source, newSource, oldKg, newKg, unknown }].
 */
export function recastPlanLines({ lines = [], needForDate, replaceEdited = false, isLocked = () => false, sourceKnown = true } = {}) {
  return lines.map((line, index) => {
    const isAmount = finite(line.plannedKgDmPerDay) && !finite(line.plannedPct);
    const source = sourceKnown && isAmount && line.amountSource === 'edited' ? 'edited' : 'herd';
    const oldKg = lineAmountKgPerDay(line, needForDate);
    const base = { index, source, newSource: source, oldKg, newKg: oldKg, unknown: false };
    if (isLocked(line)) return { ...base, outcome: 'locked' };
    const need = herdNeedForSpan({ startDate: line.startDate, endDate: line.endDate, needForDate });
    if (!need) return { ...base, outcome: 'kept', unknown: true };
    if (source === 'edited' && !replaceEdited) return { ...base, outcome: 'kept' };
    const legacyPct = finite(line.plannedPct) && !finite(line.plannedKgDmPerDay);
    const newKg = legacyPct ? (Number(line.plannedPct) / 100) * need.needKgPerDay : need.needKgPerDay;
    return { ...base, outcome: 'replaced', newSource: 'herd', newKg };
  });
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
  const dates = eachDate(line.startDate, line.endDate).slice(0, MAX_LINE_DAYS);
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
  title: 'Fill From Full Feed (FF1)',
  category: 'feed',
  description: '"Fill from full feed": one amount line per plan month at the herd\'s need over that line (FF1, amount lines after #516 Rc1)',
  formula: 'for each plan month row (clipped to the period): line { start, end, planned_kg_dm_per_day = FED-18 herd need over the span, amount_source = herd }',
  source: 'GTHO rule',
  ruling: 'session_briefs/FULL_FEED_FILL_GRAZING_GAP_506_2026-11-28.md (FF1; LOCK t1767s6975); #516 Rc1 (t1786s7064)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { planned: 'OI-0297 P3' },
  notes: 'Pure proposal that replaces the draft lines; nothing saves until Save. The amount follows the herd only through Recast (FED-18), not live. Unknown need leaves the amount null (blank). Invalid period gives no lines.',
  inputs: [
    { name: 'periodStart / periodEnd', type: 'string', unit: 'YYYY-MM-DD (the draft period)' },
    { name: 'needForDate', type: 'function', unit: 'date → herd need kg DM/day (#436 needOnDate)' },
  ],
  output: { type: 'object', shape: '{ lines: [{ startDate, endDate, plannedKgDmPerDay | null, amountSource }] }', unit: 'kg DM/day' },
  example: {
    inputs: { periodStart: '2027-01-01', periodEnd: '2027-02-28', needKgPerDay: 250 },
    output: {
      lines: [
        { startDate: '2027-01-01', endDate: '2027-01-31', plannedKgDmPerDay: 250, amountSource: 'herd' },
        { startDate: '2027-02-01', endDate: '2027-02-28', plannedKgDmPerDay: 250, amountSource: 'herd' },
      ],
    },
  },
  fn: proposeFullFeedPlan,
});

registerCalc({
  name: 'FED-16',
  primitives: ['time.calendar'],
  title: 'Plan Line Preview and Grazing Gap (GT1)',
  category: 'feed',
  description: 'Plan line preview and grazing gap (GT1): planned stored DM per day, need per day, grazing share, decimal days per day, grazing days and pasture DM',
  formula: 'planned/day = Σ plannedStoredDmKg(d) ÷ days; need/day = Σ needOnDate(d) ÷ days over the line span; share = clamp(1 − Σ planned ÷ Σ need, 0, 1); day/day = round(share × 24 ÷ 24, 2); grazing days = round(share × days in span, 1); pasture DM/day = need/day − planned/day',
  source: 'GTHO rule',
  ruling: 'session_briefs/FULL_FEED_FILL_GRAZING_GAP_506_2026-11-28.md (GT1; LOCK t1767s6975)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { planned: 'OI-0297 P3' },
  notes: 'Pure. No gap (null) when planned ≥ need, need is 0 or unknown, the line amount is blank/invalid, or round(share × 100) < 1. Need uses #436 needOnDate: actual herd on past days, today\'s herd held flat for future days. A line spanning several months uses its own span as "days".',
  inputs: [
    { name: 'line', type: 'object', unit: '{ startDate, endDate, kind: pct | amount, plannedPct | plannedKgDmPerDay (kg) }' },
    { name: 'needForDate', type: 'function', unit: 'date → herd need kg DM/day (#436 needOnDate)' },
  ],
  output: { type: 'object', shape: '{ days, plannedKgPerDay, plannedKgTotal, needKgPerDay, gap: { share, sharePct, dayPerDay, grazingDays, pastureKgPerDay } | null }', unit: 'kg DM / days' },
  example: {
    inputs: {
      line: { startDate: '2027-01-01', endDate: '2027-01-10', kind: 'amount', plannedKgDmPerDay: 150 },
      needKgPerDay: 250,
    },
    output: {
      days: 10,
      plannedKgPerDay: 150,
      plannedKgTotal: 1500,
      needKgPerDay: 250,
      gap: { share: 0.4, sharePct: 40, dayPerDay: 0.4, grazingDays: 4, pastureKgPerDay: 100 },
    },
  },
  fn: previewPlanLine,
});

registerCalc({
  name: 'FED-17',
  title: 'Main Included Batch and Units',
  category: 'feed',
  description: 'Units of the main included batch: what a planned stored-DM amount equals in the batch\'s own unit',
  formula: 'main = stocked live batch (remaining > 0, included in budgeting) with the most known DM on hand; counted unit: units = DM kg ÷ (kg per unit × DM%); weighed feed (kg, lb): as-fed = DM kg ÷ DM%; month total = per day × days',
  source: 'GTHO rule',
  ruling: 'session_briefs/FULL_FEED_FILL_GRAZING_GAP_506_2026-11-28.md (FF1; Bf1 batch flag in slice 3)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { planned: 'OI-0297 P3' },
  notes: 'Pure. Unknown weight or DM% means no known DM, so that batch is never main; no main batch means the units line is omitted. Until the slice 3 batch flag (055) is released, "included" means every live batch.',
  inputs: [
    { name: 'batches / feedTypes', type: 'array', unit: 'live batches and feed-type defaults' },
    { name: 'dmKg', type: 'number', unit: 'kg DM' },
  ],
  output: { type: 'object', shape: '{ kind: count | mass, units | asFedKg, unit | massUnit }', unit: 'batch unit' },
  example: {
    inputs: {
      main: { batchId: 'b-1', name: 'Round bales', unit: 'bale', massUnit: null, dmKgPerUnit: 340, dmPct: 85 },
      dmKg: 680,
    },
    output: { kind: 'count', units: 2, unit: 'bale' },
  },
  fn: unitsForDm,
});

registerCalc({
  name: 'FED-18',
  title: 'Plan Line Herd Need and Recast (Rc1)',
  category: 'feed',
  description: 'Plan line herd need and Recast from current herd (Rc1): one DM amount per line, prefilled from the herd need over the line span; Recast replaces herd lines (edited lines only when asked), never locked lines',
  formula: 'herd need = Σ needOnDate(d) ÷ days over the line span (#436 need, today\'s herd and weights flat for future days, as FED-16); Recast: unlocked lines take the herd need (legacy pct line = pct × need), edited lines only with "Replace my edits too"; unknown need or a locked month leaves the line as is',
  source: 'GTHO rule',
  ruling: '#516 Rc1 (Tim t1786s7064; ruling issue #516 comment 2082)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { planned: 'OI-0297 P3' },
  notes: 'Pure; nothing writes until the sheet saves. Lines count as herd when amount_source is herd or the line is a legacy planned_pct line; until 055 is released every line counts as herd. The locked-month rule is a hook (slice 3 Le1 + Os1); nothing is locked yet.',
  inputs: [
    { name: 'lines', type: 'array', unit: '{ startDate, endDate, plannedPct | plannedKgDmPerDay (kg), amountSource }' },
    { name: 'needForDate', type: 'function', unit: 'date → herd need kg DM/day' },
    { name: 'replaceEdited / isLocked / sourceKnown', type: 'options', unit: 'boolean / line → boolean / boolean' },
  ],
  output: { type: 'array', shape: '[{ index, outcome: replaced | kept | locked, source, newSource, oldKg, newKg, unknown }]', unit: 'kg DM/day' },
  example: {
    inputs: {
      lines: [
        {
          id: 'r1',
          startDate: '2027-01-01',
          endDate: '2027-01-31',
          plannedKgDmPerDay: 100,
          amountSource: 'herd',
        },
      ],
      needKgPerDay: 250,
      replaceEdited: false,
    },
    output: [
      {
        index: 0,
        source: 'herd',
        newSource: 'herd',
        oldKg: 100,
        newKg: 250,
        unknown: false,
        outcome: 'replaced',
      },
    ],
  },
  fn: recastPlanLines,
});
