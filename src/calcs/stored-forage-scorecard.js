/**
 * @file #377 slice 2b — stored-forage scorecard (prior year, months under
 * plan, $ saved, waste %), the "Stored feed by month" rows and Pf1 "Fill from
 * last season". Pure compute-on-read; no store, no DOM. Registered as FED-12
 * (last winter by month), FED-13 (scorecard) and FED-14 (Pf1 proposal).
 *
 * Last winter = the plan period shifted back one year, month for month
 * (calendar month M of the plan ↔ month M a year earlier). Month attribution
 * is by feeding date (C). Fed = 045 history feedings ($45/bale, FED-9) plus
 * any app feedings in that window (FED-10, also at the last-season $45). Eaten
 * = Σ Al1 measured days in that month; with none it is "no feed checks" (null),
 * never 0. Need (Pf1 only) = winter-history basis need (event windows win)
 * plus event-window need (DMI basis, D).
 */
import { registerCalc } from '../utils/calc-registry.js';
import { periodMonthRows } from './budget-period.js';
import { lastWinterFed, sumFed } from './stored-forage-cost.js';

const EPS = 1e-9;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD shifted by `years`; Feb 29 lands on Feb 28 in a non-leap year. */
export function shiftYears(ymd, years) {
  if (!DATE_RE.test(ymd ?? '')) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  const ny = y + years;
  const last = new Date(Date.UTC(ny, m, 0)).getUTCDate();
  const pad = v => String(v).padStart(2, '0');
  return `${ny}-${pad(m)}-${pad(Math.min(d, last))}`;
}

/** The prior-year window for a plan period: both ends shifted back a year. */
export function priorYearWindow(periodStart, periodEnd) {
  const start = shiftYears(periodStart, -1);
  const end = shiftYears(periodEnd, -1);
  return start && end ? { start, end } : null;
}

/** Combine two fed totals ({ fedKg|dmKg, fedCost|cost, unpricedDmKg, unknownRows }). */
function combineFed(a, b) {
  const kgA = a.fedKg !== undefined ? a.fedKg : a.dmKg;
  const kgB = b.fedKg !== undefined ? b.fedKg : b.dmKg;
  const unknownRows = (a.unknownRows || 0) + (b.unknownRows || 0);
  if (kgA == null || kgB == null || unknownRows) return { fedKg: null, fedCost: null, unpricedDmKg: 0, unknownRows };
  const fedKg = kgA + kgB;
  const unpricedDmKg = (a.unpricedDmKg || 0) + (b.unpricedDmKg || 0);
  const costA = a.fedCost !== undefined ? a.fedCost : a.cost;
  const costB = b.fedCost !== undefined ? b.fedCost : b.cost;
  const priced = fedKg - unpricedDmKg;
  const fedCost = priced > EPS ? (costA || 0) + (costB || 0) : (Math.abs(fedKg) > EPS ? null : 0);
  return { fedKg, fedCost, unpricedDmKg, unknownRows: 0 };
}

/** Σ need / eaten over [from, to] from a date map. */
function sumMap(map, from, to, pick) {
  let total = 0; let days = 0;
  for (const [date, v] of map || []) {
    if (date < from || date > to) continue;
    const x = pick(v);
    if (x == null) continue;
    total += x; days += 1;
  }
  return { total, days };
}

/**
 * Last winter by plan month (FED-12). `months` are the plan's periodMonthRows
 * (or any `{ month, start, end }` spans, e.g. one season-to-date span); each
 * gets the matching span one year earlier.
 * @param {object} input
 * @param {object[]} input.months  plan month rows `{ month, start, end }`
 * @param {object[]} input.feedingRows  045 historical_feedings
 * @param {Map} [input.appFedByDate]  FED-10 over the prior window (priced at $45)
 * @param {Map} [input.eatenByDate]  #436 farmStoredDmiByDate over the prior window
 * @param {Map} [input.needByDate]  date → kg DM need (history basis + event windows)
 */
export function lastWinterByMonth({ months = [], feedingRows = [], appFedByDate = new Map(), eatenByDate = new Map(), needByDate = null } = {}) {
  return months.map(m => {
    const start = shiftYears(m.start, -1);
    const end = shiftYears(m.end, -1);
    const hist = lastWinterFed({ feedingRows, from: start, to: end });
    const app = sumFed(appFedByDate, start, end);
    const fed = combineFed(hist, app);
    const eaten = sumMap(eatenByDate, start, end, v => (v?.counted ? v.eatenKg || 0 : null));
    const need = needByDate ? sumMap(needByDate, start, end, v => v) : null;
    return {
      month: m.month,
      priorMonth: start ? start.slice(0, 7) : null,
      start, end,
      fedKg: fed.fedKg,
      fedCost: fed.fedCost,
      fedUnpricedKg: fed.unpricedDmKg,
      fedUnknownRows: fed.unknownRows,
      eatenKg: eaten.days ? eaten.total : null,
      eatenStatus: eaten.days ? 'measured' : 'no_feed_checks',
      eatenDays: eaten.days,
      needKg: need ? need.total : null,
      needDays: need ? need.days : 0,
    };
  });
}

/**
 * Scorecard (FED-13).
 * - Months under plan: closed plan months (month end before today) with at
 *   least one measured day; under = eaten ≤ planned on those days (#436
 *   savings ≥ 0, the same eaten basis). Closed months with no measured day are
 *   counted separately as "no feed checks", never as under or over. The
 *   current (open) month is not judged.
 * - $ saved: FED-9 season-to-date savings $ (eaten basis); negative = over.
 * - Waste % = residual at close (OI-0224 / FED-6 residual, events closed in
 *   the period to date) ÷ fed DM over the same dates × 100; lower is better.
 *   Unknown when no event has closed, fed is unknown, or fed ≤ 0.
 * - Prior year: this season's fed (period start → today) vs last winter's fed
 *   over the same dates a year earlier; eaten vs last winter's eaten ("no feed
 *   checks" when it has no measured day).
 */
export function computeStoredForageScorecard({ summary, cost, today, waste = null, lastWinterSeason = null } = {}) {
  if (!summary?.period) return null;
  const closed = summary.months.filter(m => m.end < today);
  const judged = closed.filter(m => m.countedDays > 0);
  const under = judged.filter(m => m.savingsKg >= -EPS);
  const seasonFedKg = cost?.seasonToDate?.fedKg ?? null;
  let wastePct = null;
  if (waste && waste.eventsClosed > 0 && waste.dmKg != null && seasonFedKg != null && seasonFedKg > EPS) {
    wastePct = (waste.dmKg / seasonFedKg) * 100;
  }
  const savingsCost = cost?.seasonToDate?.savingsCost ?? null;
  const prior = lastWinterSeason ? {
    start: lastWinterSeason.start,
    end: lastWinterSeason.end,
    thisFedKg: seasonFedKg,
    thisFedCost: cost?.seasonToDate?.fedCost ?? null,
    thisEatenKg: summary.seasonToDate.countedDays ? summary.seasonToDate.eatenKg : null,
    lastFedKg: lastWinterSeason.fedKg,
    lastFedCost: lastWinterSeason.fedCost,
    lastEatenKg: lastWinterSeason.eatenKg,
    lastEatenStatus: lastWinterSeason.eatenStatus,
    fedDiffKg: seasonFedKg != null && lastWinterSeason.fedKg != null ? seasonFedKg - lastWinterSeason.fedKg : null,
  } : null;
  return {
    monthsUnderPlan: under.length,
    monthsJudged: judged.length,
    monthsNoChecks: closed.length - judged.length,
    underMonths: under.map(m => m.month),
    dollarsSaved: savingsCost,
    dollarsTone: savingsCost == null ? 'none' : (savingsCost >= 0 ? 'green' : 'amber'),
    wasteKg: waste?.eventsClosed > 0 ? waste.dmKg : null,
    wastePct,
    prior,
  };
}

/**
 * Pf1 (FED-14): one % line per plan month from last winter's fed ÷ need in
 * the matching month, rounded to a whole %, capped to 0–100. A month with no
 * last-winter need (no history or herd that month) or unknown fed gets no line.
 * Lines cover each month row clipped to the period (partial edge months keep
 * their clipped dates).
 */
export function proposePlanFromLastSeason({ periodStart, periodEnd, lastWinter = [] } = {}) {
  const months = periodMonthRows({ start: periodStart, end: periodEnd });
  const byMonth = new Map(lastWinter.map(r => [r.month, r]));
  const lines = [];
  const skipped = [];
  const capped = [];
  for (const m of months) {
    const lw = byMonth.get(m.month);
    if (!lw || !(lw.needKg > EPS)) { skipped.push({ month: m.month, reason: 'no_need' }); continue; }
    if (lw.fedKg == null) { skipped.push({ month: m.month, reason: 'unknown_fed' }); continue; }
    const raw = (Math.max(0, lw.fedKg) / lw.needKg) * 100;
    if (raw > 100 + EPS) capped.push(m.month);
    lines.push({ startDate: m.start, endDate: m.end, plannedPct: Math.min(100, Math.max(0, Math.round(raw))) });
  }
  return { lines, skipped, capped };
}

registerCalc({
  name: 'FED-12',
  title: 'Stored Forage Last Winter by Month',
  category: 'feed',
  description: 'Last winter by plan month: fed (045 history + app feedings, by feeding date) with $ at $45/bale, eaten from feed checks or "no feed checks", and need (Pf1)',
  formula: 'prior month = plan month shifted −1 year; fed = Σ history qty × kg/unit snapshot × DM% snapshot + FED-10 app fed in that month; $ = FED-9 at $45/bale (round bales; recorded batch cost first for app rows); eaten = Σ Al1 storedDmiKg on measured days, else null ("no feed checks"); need = Σ winter-history basis need (event windows win) + Σ event-window need (DMI)',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_REST_377_2026-11-28.md (Bu3 last winter, C, D, D5; LOCK t1752s6901)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Pure. Unknown weight/DM on any row in a month makes that month\'s fed unknown. Eaten is never 0 when there were no feed checks.',
  inputs: [
    { name: 'months', type: 'array', unit: 'plan periodMonthRows' },
    { name: 'feedingRows', type: 'array', unit: '045 historical_feedings' },
    { name: 'appFedByDate / eatenByDate / needByDate', type: 'Map', unit: 'prior-window FED-10, Al1, need' },
  ],
  output: { type: 'array', shape: '[{ month, priorMonth, fedKg, fedCost, eatenKg, eatenStatus, needKg }]', unit: 'kg DM / $' },
  example: {
    inputs: {
      months: [{ month: '2027-01', start: '2027-01-01', end: '2027-01-31' }],
      feedingRows: [
        {
          date: '2025-12-20',
          quantity: 2,
          weightPerUnitKgSnapshot: 400,
          dmPctSnapshot: 85,
          unitSnapshot: 'bale',
        },
        {
          date: '2026-01-10',
          quantity: 3,
          weightPerUnitKgSnapshot: 400,
          dmPctSnapshot: 85,
          unitSnapshot: 'bale',
        },
      ],
      appFedByDate: {},
      eatenByDate: { '2026-01-05': { counted: true, eatenKg: 500 } },
      needByDate: { '2026-01-05': 1000, '2026-01-06': 1000 },
    },
    output: [
      {
        month: '2027-01',
        priorMonth: '2026-01',
        start: '2026-01-01',
        end: '2026-01-31',
        fedKg: 1020,
        fedCost: 135,
        fedUnpricedKg: 0,
        fedUnknownRows: 0,
        eatenKg: 500,
        eatenStatus: 'measured',
        eatenDays: 1,
        needKg: 2000,
        needDays: 2,
      },
    ],
  },
  fn: lastWinterByMonth,
});

registerCalc({
  name: 'FED-13',
  title: 'Stored Forage Scorecard',
  category: 'feed',
  description: 'Stored-forage scorecard: months under plan (closed months, eaten basis), $ saved, waste % (lower is better) and the prior-year comparison',
  formula: 'under = count(closed months with measured days and eaten ≤ planned); $ saved = FED-9 season savings $; waste % = FED-6 residual at close (period to date) ÷ FED-10 fed (period to date) × 100; prior = this season fed vs last winter fed over the same dates −1 year',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_REST_377_2026-11-28.md (D8, N–S, C, D; LOCK t1752s6901)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Pure. Open (current) month is not judged; closed months with no measured day are reported as no feed checks. Waste % unknown with no closes or unknown/zero fed. No streaks.',
  inputs: [
    { name: 'summary', type: 'object', unit: '#436 summary' },
    { name: 'cost', type: 'object', unit: 'FED-9 result' },
    { name: 'waste', type: 'object', unit: '{ dmKg, eventsClosed } from FED-6 residual' },
    { name: 'lastWinterSeason', type: 'object', unit: 'FED-12 row for the season-to-date span' },
    { name: 'today', type: 'string', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', shape: '{ monthsUnderPlan, monthsJudged, monthsNoChecks, dollarsSaved, wastePct, prior }', unit: 'count / $ / %' },
  example: {
    inputs: {
      summary: {
        period: { start: '2027-01-01', end: '2027-01-31' },
        seasonToDate: { plannedKg: 300, eatenKg: 300, savingsKg: 0, countedDays: 3, tone: 'green' },
        thisMonth: { plannedKg: 300, eatenKg: 300, savingsKg: 0, countedDays: 3, tone: 'green' },
        months: [
          {
            month: '2027-01',
            start: '2027-01-01',
            end: '2027-01-31',
            days: 31,
            partial: false,
            plannedKg: 300,
            eatenKg: 300,
            savingsKg: 0,
            countedDays: 3,
            tone: 'green',
          },
        ],
        wasteKg: null,
      },
      cost: {
        perKgDm: 0.1765,
        priceSource: 'fed',
        usesFallback: false,
        seasonToDate: {
          fedKg: 680,
          fedCost: 120,
          fedUnpricedKg: 0,
          fedUnknownRows: 0,
          fedUsesFallback: false,
          eatenCost: 52.9412,
          savingsCost: 0,
        },
        thisMonth: {
          fedKg: 680,
          fedCost: 120,
          fedUnpricedKg: 0,
          fedUnknownRows: 0,
          fedUsesFallback: false,
          eatenCost: 52.9412,
          savingsCost: 0,
        },
        months: [
          {
            fedKg: 680,
            fedCost: 120,
            fedUnpricedKg: 0,
            fedUnknownRows: 0,
            fedUsesFallback: false,
            eatenCost: 52.9412,
            savingsCost: 0,
          },
        ],
        forecastCost: 936,
        forecastUsesFallback: false,
      },
      today: '2027-02-05',
      waste: null,
      lastWinterSeason: {
        start: '2026-01-01',
        end: '2026-01-15',
        fedKg: 1000,
        fedCost: 200,
        eatenKg: null,
        eatenStatus: 'no_feed_checks',
      },
    },
    output: { monthsUnderPlan: 1, monthsJudged: 1, underMonths: ['2027-01'], dollarsSaved: 0, dollarsTone: 'green' },
  },
  fn: computeStoredForageScorecard,
});

registerCalc({
  name: 'FED-14',
  title: 'Fill From Last Season (Pf1)',
  category: 'feed',
  description: 'Pf1 "Fill from last season": one % line per plan month from last winter fed ÷ need',
  formula: 'pct(month) = clamp(round(max(0, last-winter fed) ÷ last-winter need × 100), 0, 100); no line when need ≤ 0 or fed unknown',
  source: 'GTHO rule',
  ruling: 'session_briefs/STORED_FORAGE_REST_377_2026-11-28.md (Pf1; LOCK t1752s6901)',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['stored_feed_budget'] },
  notes: 'Pure proposal; nothing is saved until Save. Months over 100% are capped and listed.',
  inputs: [
    { name: 'periodStart / periodEnd', type: 'string', unit: 'YYYY-MM-DD (the draft period)' },
    { name: 'lastWinter', type: 'array', unit: 'FED-12 rows with needKg' },
  ],
  output: { type: 'object', shape: '{ lines: [{ startDate, endDate, plannedPct }], skipped, capped }', unit: '%' },
  example: {
    inputs: {
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      lastWinter: [{ month: '2027-01', fedKg: 1020, needKg: 2000 }],
    },
    output: { lines: [{ startDate: '2027-01-01', endDate: '2027-01-31', plannedPct: 51 }], skipped: [], capped: [] },
  },
  fn: proposePlanFromLastSeason,
});
