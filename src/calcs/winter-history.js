/**
 * @file #451 — winter hay history (045 `historical_feedings` +
 * `historical_animal_basis`) as date-range need, stored feed eaten and pasture.
 *
 * - Need: each basis row adds head_count × avg_weight_kg × dmi_pct_snapshot/100
 *   per day over period_start..period_end INCLUSIVE.
 * - Hay eaten: quantity × weight_per_unit_kg_snapshot × dm_pct_snapshot/100
 *   (snapshots only). History rows have no batch, cost or location and never
 *   touch inventory or batch balances; this module only reads them.
 * - Event windows win: a basis day counts only when there is no event-window
 *   need for it that day (the caller's `isClipped(row, date)`).
 * - Pasture: the 11-18 rule per species and day: max(0, need − hay); hay over
 *   need is reported separately (not netted).
 * - Spread by each day's need (Tim t1637s6455, replaces even N1): each
 *   species' history hay total over its counted basis days (after the clip),
 *   in proportion to each day's counted need: `spreadWinterHistoryHay`.
 * Pure: no store access.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { dmKg } from './primitives/feed-dm.js';
import { addDays, eachDate } from './primitives/time.js';
// Same buckets as FED-6's pastureSpeciesGroup (feed-run-rate.js), kept local so
// this pure module has no calc-registry side effects.
function pastureSpeciesGroup(species) {
  if (species === 'beef_cattle' || species === 'dairy_cattle') return 'cattle';
  if (species === 'sheep' || species === 'goat' || species === 'other') return species;
  return null;
}

const pos = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

/** Species bucket used for spreading and the event-window rule (cattle / sheep / goat / other). */
export function historySpeciesKey(species) {
  return pastureSpeciesGroup(species) ?? (species || null);
}

/** Daily need (kg DM) of one basis row. */
export function basisNeedKgPerDay(row) {
  return pos(row?.headCount) * pos(row?.avgWeightKg) * pos(row?.dmiPctSnapshot) / 100;
}

/** Hay eaten (kg DM) of one history feeding, from its snapshots only. */
export function historyFeedingDmKg(row) {
  return dmKg(pos(row?.quantity), { weight: pos(row?.weightPerUnitKgSnapshot), dmPct: pos(row?.dmPctSnapshot) }) ?? 0;
}

/** YYYY-MM-DD dates from start to end inclusive (UTC calendar days). */
export function historyDatesInclusive(start, end) {
  return eachDate(start, end);
}

/** Hay on its delivery dates (only when a species has no counted basis day). */
function hayOnDeliveryDates(feedings) {
  const out = new Map();
  for (const f of feedings || []) {
    const kg = historyFeedingDmKg(f);
    if (!(kg > 0) || !f.date) continue;
    out.set(f.date, (out.get(f.date) || 0) + kg);
  }
  return out;
}

function historyHayTotalKg(feedings) {
  let total = 0;
  for (const f of feedings || []) total += historyFeedingDmKg(f);
  return total;
}

/**
 * Spread by each day's need (Tim t1637s6455): a species' history hay over its
 * counted basis days in proportion to that day's counted need
 * (hay_d = total × need_d ÷ Σ need), then the daily 11-18 rule. With no
 * counted basis days, hay stays on its delivery dates (all "hay over need").
 */
export function spreadWinterHistoryHay(feedings, needByDate) {
  const days = [...(needByDate?.keys() || [])];
  if (!days.length) return hayOnDeliveryDates(feedings);
  const total = historyHayTotalKg(feedings);
  let needSum = 0;
  for (const d of days) needSum += needByDate.get(d) || 0;
  const out = new Map();
  if (!(total > 0) || !(needSum > 0)) return out;
  for (const d of days) out.set(d, total * (needByDate.get(d) || 0) / needSum);
  return out;
}

/**
 * Window-independent history: per species, counted need by date and hay by date.
 * `rows` keeps each basis row with its counted dates (for the Calendar blocks).
 * @param {{ basisRows?: object[], feedingRows?: object[], isClipped?: (row: object, date: string) => boolean }} input
 * @returns {Map<string, { needByDate: Map<string, number>, hayByDate: Map<string, number>, clippedDays: number, rows: Array<{ row: object, needKgPerDay: number, countedDates: string[] }> }>}
 */
export function computeWinterHistory({ basisRows = [], feedingRows = [], isClipped = () => false } = {}) {
  const bySpecies = new Map();
  const bucket = key => {
    if (!bySpecies.has(key)) bySpecies.set(key, { needByDate: new Map(), hayByDate: new Map(), clippedDays: 0, rows: [], feedings: [] });
    return bySpecies.get(key);
  };
  for (const row of basisRows || []) {
    const kg = basisNeedKgPerDay(row);
    if (!(kg > 0)) continue;
    const b = bucket(historySpeciesKey(row.species));
    const countedDates = [];
    for (const date of historyDatesInclusive(row.periodStart, row.periodEnd)) {
      if (isClipped(row, date)) { b.clippedDays += 1; continue; }
      b.needByDate.set(date, (b.needByDate.get(date) || 0) + kg);
      countedDates.push(date);
    }
    b.rows.push({ row, needKgPerDay: kg, countedDates });
  }
  for (const f of feedingRows || []) bucket(historySpeciesKey(f.species)).feedings.push(f);
  for (const b of bySpecies.values()) {
    b.hayByDate = spreadWinterHistoryHay(b.feedings, b.needByDate);
    delete b.feedings;
  }
  return bySpecies;
}

const emptyFigures = () => ({ needKg: 0, hayKg: 0, pastureKg: 0, hayOverNeedKg: 0, days: 0, firstDate: null, lastDate: null });

/**
 * Sum the history over [start, through] inclusive. Per species and day:
 * pasture = max(0, need − hay), hay over need = max(0, hay − need).
 * `firstDate` / `lastDate`: the history dates inside the range (null = no overlap).
 * @returns {{ needKg: number, hayKg: number, pastureKg: number, hayOverNeedKg: number, days: number, firstDate: string|null, lastDate: string|null, bySpecies: Object<string, object> }}
 */
export function sliceWinterHistory(history, start, through) {
  const total = { ...emptyFigures(), bySpecies: {} };
  if (!history || !start || !through || through < start) return total;
  for (const [key, b] of history) {
    const fig = emptyFigures();
    const dates = new Set();
    for (const d of b.needByDate.keys()) if (d >= start && d <= through) dates.add(d);
    for (const d of b.hayByDate.keys()) if (d >= start && d <= through) dates.add(d);
    for (const d of dates) {
      const need = b.needByDate.get(d) || 0;
      const hay = b.hayByDate.get(d) || 0;
      fig.needKg += need;
      fig.hayKg += hay;
      fig.pastureKg += Math.max(0, need - hay);
      fig.hayOverNeedKg += Math.max(0, hay - need);
      if (need > 0) fig.days += 1;
      if (!fig.firstDate || d < fig.firstDate) fig.firstDate = d;
      if (!fig.lastDate || d > fig.lastDate) fig.lastDate = d;
    }
    if (!dates.size) continue;
    total.bySpecies[key] = fig;
    total.needKg += fig.needKg;
    total.hayKg += fig.hayKg;
    total.pastureKg += fig.pastureKg;
    total.hayOverNeedKg += fig.hayOverNeedKg;
    total.days = Math.max(total.days, fig.days);
    if (!total.firstDate || fig.firstDate < total.firstDate) total.firstDate = fig.firstDate;
    if (!total.lastDate || fig.lastDate > total.lastDate) total.lastDate = fig.lastDate;
  }
  return total;
}

/** Contiguous runs of YYYY-MM-DD dates (sorted) → [{ start, end, days }]. */
export function dateRuns(dates = []) {
  const sorted = [...dates].sort();
  const runs = [];
  for (const d of sorted) {
    const last = runs.at(-1);
    if (last && addDays(last.end, 1) === d) { last.end = d; last.days += 1; } else runs.push({ start: d, end: d, days: 1 });
  }
  return runs;
}

/**
 * Calendar blocks: one per basis row and run of counted dates (normally one),
 * with the species' spread hay and pasture over the block's dates.
 */
export function winterHistoryBlocks(history) {
  const blocks = [];
  for (const [key, b] of history || []) {
    for (const { row, needKgPerDay, countedDates } of b.rows || []) {
      for (const run of dateRuns(countedDates)) {
        let speciesHayKg = 0;
        let speciesPastureKg = 0;
        for (const d of historyDatesInclusive(run.start, run.end)) {
          const need = b.needByDate.get(d) || 0;
          const hay = b.hayByDate.get(d) || 0;
          speciesHayKg += hay;
          speciesPastureKg += Math.max(0, need - hay);
        }
        blocks.push({
          id: `${row.id}|${run.start}`,
          basisId: row.id,
          species: key,
          label: row.groupLabel || row.classLabel || key,
          headCount: row.headCount,
          avgWeightKg: row.avgWeightKg,
          dmiPct: row.dmiPctSnapshot,
          needKgPerDay,
          start: run.start,
          end: run.end,
          days: run.days,
          speciesHayKg,
          speciesPastureKg,
        });
      }
    }
  }
  return blocks.sort((a, c) => (a.start < c.start ? -1 : a.start > c.start ? 1 : String(a.label).localeCompare(String(c.label))));
}

registerCalc({
  name: 'WHT-1',
  title: 'Winter Hay History',
  category: 'feed',
  formula: 'daily_history_dm_kg = sum of historical_feedings DM spread proportionally by historical_animal_basis daily need across covered dates',
  description: 'Computes winter hay history daily DM totals from historical animal basis and historical feeding rows.',
  inputs: [
    { name: 'basisRows', type: 'array', unit: 'historical_animal_basis' },
    { name: 'feedingRows', type: 'array', unit: 'historical_feedings' },
  ],
  output: { type: 'object', unit: 'kg DM by date' },
  source: 'GTHO rule',
  ruling: '#451 — winter hay history from historical_animal_basis and historical_feedings (DM side only; never NPK).',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['Feed Budget', 'Locations'],
  primitives: ['time.calendar', 'feed.dmKg'],
  example: { inputs: {"basisRows": [{"id": "b-2026-01-01-beef_cattle", "headCount": 10, "avgWeightKg": 500, "dmiPctSnapshot": 2.5, "species": "beef_cattle", "periodStart": "2026-01-01", "periodEnd": "2026-01-10"}], "feedingRows": [{"id": "f1", "quantity": 2, "unitSnapshot": "bale", "weightPerUnitKgSnapshot": 400, "dmPctSnapshot": 85, "species": "beef_cattle", "date": "2026-01-03"}, {"id": "f2", "quantity": 1, "unitSnapshot": "bale", "weightPerUnitKgSnapshot": 400, "dmPctSnapshot": 85, "species": "beef_cattle", "date": "2026-01-08"}]}, output: { cattle: { needByDate: { '2026-01-01': 125, '2026-01-10': 125 }, hayByDate: { '2026-01-01': 102, '2026-01-10': 102 }, clippedDays: 0 } } },
  connector: { tools: ['stored_feed_budget'] },
  fn: ({ basisRows = [], feedingRows = [], isClipped }) => computeWinterHistory({ basisRows, feedingRows, isClipped }),
});
