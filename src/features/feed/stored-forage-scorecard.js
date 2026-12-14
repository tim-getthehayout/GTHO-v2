/**
 * @file #377 slice 2b — the stored-forage scorecard on the Feed screen's plan
 * card (D8, N–S): pace badge, months under plan, $ saved, waste % (lower is
 * better), the prior-year comparison against last winter, and the shared
 * run-rate panel inside it (one panel per screen: the Feed Day Goal banner
 * drops its copy while a plan is showing). Plus the store glue for last winter
 * (FED-12), shared with Pf1 and the "Stored feed by month" report.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { formatMeasure } from '../../utils/units.js';
import { periodMonthRows } from '../../calcs/budget-period.js';
import { farmStoredDmiByDate, needOnDate, planDates } from '../../calcs/stored-feed-plan.js';
import { storedFedByDate, FALLBACK_COST_PER_BALE_LAST_SEASON } from '../../calcs/stored-forage-cost.js';
import {
  priorYearWindow, lastWinterByMonth, computeStoredForageScorecard,
} from '../../calcs/stored-forage-scorecard.js';
import { winterHistoryFor } from '../events/rotation-calendar/winter-history-metrics.js';
import { renderRunRatePanel } from './run-rate-panel.js';
import { eventsWithStart } from './stored-feed-fill-preview.js';
import { renderPaceBlock, formatDollars, dollarsSuffix } from './stored-forage-cost-block.js';

/** 045 history rows for this farm (rows with no farm belong to every farm). */
export function farmHistoryRows(farmId) {
  const mine = r => !r.farmId || r.farmId === farmId;
  return {
    feedings: getAll('historicalFeedings').filter(mine),
    basis: getAll('historicalAnimalBasis').filter(mine),
  };
}

function demandOptsOf(ctx) {
  return {
    groupWindows: ctx.groupWindows, memberships: ctx.memberships, animals: ctx.animals,
    animalClasses: ctx.animalClasses, animalWeightRecords: ctx.animalWeightRecords,
    calvingRecords: ctx.calvingRecords,
    animalLactationPeriods: ctx.animalLactationPeriods,
    events: eventsWithStart(ctx), groups: ctx.groups,
  };
}

/**
 * Last-winter need by date (Pf1): winter-history basis need (event windows
 * win, #451) plus event-window need on the same days (DMI basis, D).
 */
export function lastWinterNeedByDate(ctx, hist, window, today) {
  const need = new Map();
  const add = (d, kg) => { if (kg > 0) need.set(d, (need.get(d) || 0) + kg); };
  const history = winterHistoryFor({ ...ctx, historicalAnimalBasis: hist.basis, historicalFeedings: hist.feedings });
  for (const b of history.values()) {
    for (const [d, kg] of b.needByDate) if (d >= window.start && d <= window.end) add(d, kg);
  }
  const end = today && today < window.end ? today : window.end;
  const demandOpts = demandOptsOf(ctx);
  for (const d of planDates(window.start, end)) add(d, needOnDate(d, { today, demandOpts }));
  return need;
}

/**
 * Last winter for a period (FED-12): `months` aligned with the period's month
 * rows, and `season` for period start → min(today, period end) a year earlier.
 */
export function computeLastWinter({ ctx, periodStart, periodEnd, today, months = null, withNeed = false }) {
  const window = priorYearWindow(periodStart, periodEnd);
  if (!window || !ctx) return null;
  const hist = farmHistoryRows(ctx.farmId);
  const appFedByDate = storedFedByDate({
    entries: ctx.feedEntries, batches: ctx.batches, from: window.start, to: window.end, today,
    fallbackPerBale: FALLBACK_COST_PER_BALE_LAST_SEASON,
  });
  const eatenByDate = farmStoredDmiByDate({ ...ctx, from: window.start, to: window.end, today });
  const needByDate = withNeed ? lastWinterNeedByDate(ctx, hist, window, today) : null;
  const common = { feedingRows: hist.feedings, appFedByDate, eatenByDate, needByDate };
  const rows = months || periodMonthRows({ start: periodStart, end: periodEnd });
  const to = today && today < periodEnd ? today : periodEnd;
  return {
    window,
    months: lastWinterByMonth({ months: rows, ...common }),
    season: to >= periodStart ? lastWinterByMonth({ months: [{ month: 'season', start: periodStart, end: to }], ...common })[0] : null,
  };
}

function kgText(kg, unitSys) {
  return formatMeasure(kg, 'weight', { unitSystem: unitSys });
}

function dateText(ymd) {
  // Calendar date as written: UTC midnight formatted in UTC (no device-zone Date from parts).
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function fedPart(kg, dollars, unitSys) {
  return kg == null ? t('feed.planFedUnknownShort') : `${kgText(kg, unitSys)}${dollarsSuffix(dollars)}`;
}

function line(testid, text, style = null) {
  return el('div', { className: 'feed-scorecard-line', 'data-testid': testid, ...(style ? { style } : {}) }, [text]);
}

/** The scorecard block for one plan summary. `data` is computeFarmPlanSummary(); `lastWinter` computeLastWinter(). */
export function renderScorecard(data, lastWinter, unitSys) {
  const today = data.pace?.today;
  const sc = computeStoredForageScorecard({
    summary: data.summary, cost: data.cost, today, waste: data.waste ?? null, lastWinterSeason: lastWinter?.season ?? null,
  });
  if (!sc) return null;
  const box = el('div', { className: 'feed-scorecard', 'data-testid': 'feed-scorecard' }, [
    el('div', { className: 'feed-plan-stat-label' }, [t('feed.scorecardTitle')]),
  ]);
  let pace = renderPaceBlock(data.pace, unitSys, { pills: false });
  if (pace) box.appendChild(pace);

  // Months under plan (closed months with feed checks, eaten basis).
  const months = sc.monthsJudged
    ? t('feed.scorecardMonthsUnder', { under: sc.monthsUnderPlan, judged: sc.monthsJudged })
    : t('feed.scorecardMonthsNone');
  const noChecks = sc.monthsNoChecks ? ` · ${t('feed.scorecardMonthsNoChecks', { count: sc.monthsNoChecks })}` : '';
  box.appendChild(line('feed-scorecard-months', `${months}${noChecks}`));

  // $ saved (eaten basis, FED-9).
  const dollars = formatDollars(sc.dollarsSaved == null ? null : Math.abs(sc.dollarsSaved));
  let savedText = t('feed.scorecardSavedUnknown');
  if (dollars) savedText = t(sc.dollarsSaved >= 0 ? 'feed.scorecardSaved' : 'feed.scorecardOver', { amount: dollars });
  box.appendChild(line('feed-scorecard-saved', savedText, {
    color: sc.dollarsTone === 'green' ? 'var(--green)' : (sc.dollarsTone === 'amber' ? 'var(--amber)' : 'var(--text2)'),
  }));

  // Waste % (lower is better; no colour band).
  box.appendChild(line('feed-scorecard-waste', sc.wastePct == null
    ? t('feed.scorecardWasteUnknown')
    : t('feed.scorecardWaste', { pct: (Math.round(sc.wastePct * 10) / 10).toLocaleString('en-US') })));

  // Prior year: same dates last winter (fed only from history; eaten "no feed checks").
  if (sc.prior) {
    const p = sc.prior;
    const prior = el('div', { className: 'feed-scorecard-prior', 'data-testid': 'feed-scorecard-prior' }, [
      el('div', { className: 'feed-plan-stat-label' }, [
        t('feed.scorecardPriorTitle', { start: dateText(p.start), end: dateText(p.end) }),
      ]),
      line('feed-scorecard-prior-this', t('feed.scorecardPriorThis', {
        eaten: p.thisEatenKg == null ? t('feed.planNoCountedDays') : kgText(p.thisEatenKg, unitSys),
        fed: fedPart(p.thisFedKg, p.thisFedCost, unitSys),
      })),
      line('feed-scorecard-prior-last', t('feed.scorecardPriorLast', {
        eaten: p.lastEatenKg == null ? t('feed.lastWinterNoFeedChecks') : kgText(p.lastEatenKg, unitSys),
        fed: fedPart(p.lastFedKg, p.lastFedCost, unitSys),
      })),
    ]);
    if (p.fedDiffKg != null && Math.abs(p.fedDiffKg) > 1e-6) {
      prior.appendChild(line('feed-scorecard-prior-diff', t(p.fedDiffKg < 0 ? 'feed.scorecardPriorLess' : 'feed.scorecardPriorMore', {
        amount: kgText(Math.abs(p.fedDiffKg), unitSys),
      })));
    }
    box.appendChild(prior);
  }

  // The shared run-rate panel (D8); its pills drive the pace window too.
  box.appendChild(renderRunRatePanel({
    unitSys,
    today,
    onDaysChange: () => {
      const next = renderPaceBlock(data.pace, unitSys, { pills: false });
      if (pace && next) { pace.replaceWith(next); pace = next; }
    },
  }));
  return box;
}
