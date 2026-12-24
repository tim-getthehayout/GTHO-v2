/**
 * @file MAP-1 (#526) — pasture DM per acre by paddock, for the map heat layers.
 * Wraps `computeLocationMetrics` (the same implied-pasture-per-area number as the Locations
 * DMI/ac column) for a map window; there is no second formula. Adds: the 12-month default window,
 * X1 eligibility, the Unknown-never-0 status, five quintile bins and the bale-grazing top 10.
 * Compute-on-read; pure (the caller passes the store rows in `ctx`).
 */
import { registerCalc } from '../utils/calc-registry.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import {
  computeLocationMetrics, isManagementLocation,
} from '../features/events/rotation-calendar/location-metrics.js';

/** Quintile greens, least → most pasture DM/acre (MAP-1; `--color-green-light` … `-dark`). */
export const HEAT_BIN_COLORS = ['#EAF3DE', '#C1DC9C', '#97C459', '#639922', '#3B6D11'];
/** Bale-grazing tan ramp, #1 (darkest) → #10 (lightest). */
export const TOP10_COLORS = [
  '#8C7444', '#9B8150', '#AB8E5D', '#BA9B69', '#C9A875', '#D1B588', '#D9C29A', '#E2CEAD', '#EADBBF', '#F2E8D2',
];
export const NO_DATA_FILL = '#EEEDE9';
export const NO_DATA_STROKE = '#9C9A94';
export const TOP_N = 10;

const isIso = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

/**
 * Default map window: today and the same calendar date 12 months earlier (both inclusive).
 * 2026-12-01 → 2025-12-01 … 2026-12-01. Feb 29 clamps to Feb 28 in a non-leap year.
 * @param {string} [today] farm-local YYYY-MM-DD
 * @returns {{ start: string, end: string }}
 */
export function defaultMapWindow(today = getLocalTodayStr()) {
  const [y, m, d] = today.split('-').map(Number);
  const py = y - 1;
  const last = new Date(Date.UTC(py, m, 0)).getUTCDate();
  const start = `${String(py).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
  return { start, end: today };
}

/** Linear-RGB ramp over the ten tan stops: rank 1 → darkest, rank n → lightest (n < 10 spreads the ramp). */
export function topRankColor(rank, count) {
  if (!(rank >= 1) || !(count >= 1)) return null;
  const pos = count === 1 ? 0 : ((rank - 1) / (count - 1)) * (TOP10_COLORS.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(TOP10_COLORS.length - 1, lo + 1);
  const f = pos - lo;
  if (f === 0) return TOP10_COLORS[lo];
  const a = TOP10_COLORS[lo].slice(1).match(/../g).map(h => parseInt(h, 16));
  const b = TOP10_COLORS[hi].slice(1).match(/../g).map(h => parseInt(h, 16));
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * f).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });

/** Value order for bins: ascending MAP-1, then name, then id (stable). */
function byValueThenName(a, b) {
  return (a.pastureDmPerHa - b.pastureDmPerHa) || byName(a, b) || String(a.locationId).localeCompare(String(b.locationId));
}

/** Rank order: ascending MAP-1; ties larger acres first, then name, then id. */
function byRank(a, b) {
  return (a.pastureDmPerHa - b.pastureDmPerHa)
    || ((b.areaHectares ?? 0) - (a.areaHectares ?? 0))
    || byName(a, b)
    || String(a.locationId).localeCompare(String(b.locationId));
}

const valueOf = (v) => (typeof v === 'number' ? v : v.pastureDmPerHa);

/**
 * Quintile cut values from the sorted known list: the last value of each of the first four
 * equal-count groups (remainder on the high end). `cuts[k]` is the highest value in bin k.
 * Needs five or more values; fewer than five use one bin per paddock instead.
 * @param {Array<number|{ pastureDmPerHa: number }>} sorted ascending
 * @returns {number[]} four cut values
 */
export function quintileCuts(sorted) {
  const n = sorted.length;
  const base = Math.floor(n / 5);
  const rem = n % 5;
  const cuts = [];
  let end = 0;
  for (let bin = 0; bin < 4; bin += 1) {
    end += base + (bin >= 5 - rem ? 1 : 0);
    cuts.push(valueOf(sorted[end - 1]));
  }
  return cuts;
}

/**
 * Five green bins over known values, assigned by VALUE against the quintile cuts, so equal
 * values always share a shade (a tie across a boundary lands in the lower bin; bins may end up
 * uneven or empty, e.g. many known zeros). Fewer than five known: the i-th lightest colour for the
 * i-th paddock, equal values sharing the lower one.
 * @param {Array<number|{ pastureDmPerHa: number }>} sorted ascending
 * @returns {number[]} bin index (0–4) per input, in input order
 */
export function quintileBins(sorted) {
  const n = sorted.length;
  if (n === 0) return [];
  const values = sorted.map(valueOf);
  if (n < 5) return values.map(v => values.indexOf(v));
  const cuts = quintileCuts(values);
  return values.map(v => {
    const k = cuts.findIndex(cut => v <= cut);
    return k === -1 ? 4 : k;
  });
}

/**
 * One location's MAP-1 value over a window (a wrapper over `computeLocationMetrics`).
 * @returns {object} `{ locationId, name, eligible, status, reason, pastureDmKg, pastureDmPerHa,
 *   areaHectares, countedDays, hayOverNeedKg, feedCheckNeeded, partial, rank: null, bin: null }`
 */
export function mapPastureForLocation(location, ctx, { windowStart, windowEnd, today }) {
  const base = {
    locationId: location.id,
    name: location.name || '',
    eligible: isManagementLocation(location),
    status: 'unknown',
    reason: null,
    pastureDmKg: null,
    pastureDmPerHa: null,
    areaHectares: location.areaHectares ?? null,
    countedDays: 0,
    hayOverNeedKg: 0,
    feedCheckNeeded: false,
    partial: false,
    rank: null,
    bin: null,
  };
  if (!base.eligible) return base;
  const m = computeLocationMetrics(location, { ...ctx, windowStart, windowEnd, today });
  base.countedDays = m.countedDays || 0;
  base.hayOverNeedKg = m.eventHayOverNeedKg || 0;
  base.feedCheckNeeded = !!m.dmiFeedCheckNeeded;
  base.partial = !!m.dmiPartial;
  base.pastureDmKg = m.dmiKg ?? null;
  if (!m.hasArea) { base.reason = 'noAcreage'; return base; }
  if (m.dmiKg == null || m.dmiPerHa == null || !(base.countedDays > 0)) { base.reason = 'noData'; return base; }
  base.status = 'known';
  base.pastureDmPerHa = m.dmiPerHa;
  return base;
}

/**
 * MAP-1 for a set of locations: values, quintile bins and the bale-grazing top 10.
 * @param {object[]} locations the non-archived locations the map draws (ineligible ones come back as such)
 * @param {object} ctx store rows as `computeLocationMetrics` takes them (`locations` = all locations)
 * @param {{ windowStart: string, windowEnd: string, today?: string }} win
 * @returns {{ windowStart: string, windowEnd: string, today: string, emptyRange: boolean,
 *   byLocation: Map<string, object>, bins: Array<{ index: number, color: string, min: number, max: number, count: number }>,
 *   ranked: object[], knownCount: number }}
 */
export function computeMapHeat(locations, ctx, win) {
  const today = win.today || getLocalTodayStr();
  const { windowStart, windowEnd } = win;
  const empty = !isIso(windowStart) || !isIso(windowEnd) || windowEnd < windowStart;
  const byLocation = new Map();
  const rows = [];
  for (const loc of locations || []) {
    const row = empty
      ? mapPastureForLocation(loc, ctx, { windowStart: null, windowEnd: null, today }) // empty window: nothing is counted
      : mapPastureForLocation(loc, { ...ctx, locations: ctx?.locations || locations }, { windowStart, windowEnd, today });
    byLocation.set(loc.id, row);
    rows.push(row);
  }
  const known = rows.filter(r => r.eligible && r.status === 'known');
  const sorted = [...known].sort(byValueThenName);
  const binOf = quintileBins(sorted);
  const bins = [];
  sorted.forEach((r, i) => {
    r.bin = binOf[i];
    let b = bins[r.bin];
    if (!b) { b = { index: r.bin, color: HEAT_BIN_COLORS[r.bin], min: r.pastureDmPerHa, max: r.pastureDmPerHa, count: 0 }; bins[r.bin] = b; }
    b.min = Math.min(b.min, r.pastureDmPerHa);
    b.max = Math.max(b.max, r.pastureDmPerHa);
    b.count += 1;
  });
  const ranked = [...known].sort(byRank).slice(0, TOP_N);
  ranked.forEach((r, i) => { r.rank = i + 1; r.rankColor = topRankColor(i + 1, ranked.length); });
  return {
    windowStart, windowEnd, today, emptyRange: empty, byLocation, bins: bins.filter(Boolean), ranked, knownCount: known.length,
  };
}

registerCalc({
  name: 'MAP-1',
  title: 'Pasture DM per Acre by Paddock',
  category: 'map',
  description: 'Pasture DM per acre by paddock for a map window: the Locations DMI/ac number (implied pasture per area) over the map\'s own window, with five quintile bins and a bale-grazing top 10',
  formula: 'pastureDmKg = Σ over counted days of the paddock\'s implied-pasture share (per group: max(0, need − hay eaten), split by effective-area share); pastureDmPerHa = pastureDmKg ÷ area_hectares; bins = 5 equal-count groups of eligible known paddocks (remainder high); top 10 = lowest pastureDmPerHa first (ties: larger acres, then name)',
  source: 'GTHO rule',
  ruling: 'session_briefs/MAP_HEAT_526_2026-12-01.md (Tim t1806s7168: W1 + pick, N1, X1, L1, P1)',
  specRef: 'V2_CALCULATION_SPEC.md §4.13',
  screens: ['map', 'locations'],
  connector: { tools: ['paddock_nutrient_deposition', 'paddock_fertility_response'] },
  notes: 'Wraps computeLocationMetrics (F1 / OI-0258 / OI-0285 hay rules, Unknown never 0); no second formula. Default window: today and 12 calendar months earlier, inclusive. Unknown (grey) = eligible with no counted days or no acreage; a known 0 is a real value. Eligible = isManagementLocation (pasture or mixed_use land).',
  inputs: [
    { name: 'locations', type: 'object[]', unit: 'non-archived locations' },
    { name: 'ctx', type: 'object', unit: 'store rows (events, windows, animals, weights, feed, batches)' },
    { name: 'windowStart / windowEnd / today', type: 'string', unit: 'YYYY-MM-DD, farm-local' },
  ],
  output: { type: 'object', shape: '{ byLocation: Map<id, { status, pastureDmKg, pastureDmPerHa, areaHectares, countedDays, hayOverNeedKg, feedCheckNeeded, rank }>, bins, ranked }', unit: 'kg DM/ha (canonical)' },
  example: {
    inputs: {
      locations: [{ id: 'north', name: 'North', type: 'land', landUse: 'pasture', areaHectares: 4 }],
      ctx: {
        events: [{ id: 'ev1', dateOut: '2026-06-10' }],
        paddockWindows: [
          {
            id: 'pw1',
            eventId: 'ev1',
            locationId: 'north',
            dateOpened: '2026-06-01',
            dateClosed: '2026-06-10',
            areaPct: 100,
          },
        ],
        groupWindows: [
          {
            id: 'gw1',
            eventId: 'ev1',
            groupId: 'g1',
            animalClassId: 'ac1',
            dateJoined: '2026-06-01',
            dateLeft: '2026-06-10',
            headCount: 10,
            avgWeightKg: 453.6,
          },
        ],
        memberships: [
          { id: 'm-g1-0', animalId: 'g1-0', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
          { id: 'm-g1-1', animalId: 'g1-1', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
          { id: 'm-g1-2', animalId: 'g1-2', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
          { id: 'm-g1-3', animalId: 'g1-3', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
          { id: 'm-g1-4', animalId: 'g1-4', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
          { id: 'm-g1-5', animalId: 'g1-5', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
          { id: 'm-g1-6', animalId: 'g1-6', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
          { id: 'm-g1-7', animalId: 'g1-7', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
          { id: 'm-g1-8', animalId: 'g1-8', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
          { id: 'm-g1-9', animalId: 'g1-9', groupId: 'g1', dateJoined: '2020-01-01', dateLeft: null },
        ],
        animals: [
          { id: 'g1-0', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-1', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-2', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-3', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-4', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-5', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-6', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-7', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-8', classId: 'ac1', archived: false, status: 'active' },
          { id: 'g1-9', classId: 'ac1', archived: false, status: 'active' },
        ],
        animalClasses: [
          {
            id: 'ac1',
            species: 'beef_cattle',
            dmiPct: 2.5,
            excretionNRate: 0.15,
            excretionPRate: 0.04,
            excretionKRate: 0.14,
          },
        ],
        animalWeightRecords: [],
        locations: [{ id: 'north', name: 'North', type: 'land', landUse: 'pasture', areaHectares: 4 }],
        observations: [],
        feedEntries: [],
        feedChecks: [],
        feedCheckItems: [],
        batches: [],
        feedTypes: [],
        batchNutritionalProfiles: [],
      },
      window: { windowStart: '2025-12-01', windowEnd: '2026-12-01', today: '2026-12-01' },
    },
    output: {
      windowStart: '2025-12-01',
      windowEnd: '2026-12-01',
      emptyRange: false,
      knownCount: 1,
      byLocation: {
        north: {
          eligible: true,
          status: 'known',
          pastureDmKg: 1020.6,
          pastureDmPerHa: 255.15,
          areaHectares: 4,
          countedDays: 10, // days touched (Jun 1 to Jun 10); pastureDmKg stays 1020.6 = 9 day-equivalents (noon open and close)
          rank: 1,
        },
      },
    },
  },
  fn: computeMapHeat,
});
