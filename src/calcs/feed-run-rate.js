/** @file Feed run rate from feed checks: a pure, store-free window aggregate
 * over the FA-26 pool replay. Shared by the Feed screen card and the stored
 * forage scorecard; callers gather rows and decorate event start dates.
 * See session_briefs/FEED_RUN_RATE_PROPOSAL_2026-11-17.md §2.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { feedSnapshot, poolHistory, poolDailyObservation, replayFeedPools } from './feed-pools.js';
import { isResidualRow } from './feed-residual.js';
import { groupWindowsDailyDmiKg, groupWindowsDailyDemand } from './window-helpers.js';
import { eventOpenOn } from './primitives/windows.js';
import { isPureConfinementOnDate } from './location-type.js';
import { foldFeedUnit } from '../utils/feed-units.js';
import { rowInstant, addDaysStrict } from '../utils/date-utils.js';
import { dmKg } from './primitives/feed-dm.js';

export const RUN_RATE_WINDOWS = Object.freeze([7, 14, 30, 60]);
export const DEFAULT_RUN_RATE_DAYS = 30;
/** Fallback price for a round-bale batch with no recorded cost (stored forage budget D5). */
export const FALLBACK_COST_PER_BALE = 56;

const finite = value => typeof value === 'number' && Number.isFinite(value);
const mapOf = rows => Array.isArray(rows) ? Object.fromEntries(rows.map(row => [row.id, row])) : rows || {};
// #486: the one throwing calendar step, addDaysStrict (a bad date throws RangeError here, which stops the
// `date <= today` loop below; time.addDays returns 'NaN-NaN-NaN' and the loop could run forever).
export const shiftDate = addDaysStrict;
// Run-rate days follow group windows: the close day itself is not an open day.
const openOn = eventOpenOn;
/** Count figures are shown only for bale-like units; ton/kg/lb pools add to DM only (decision D). */
export const RUN_RATE_COUNT_UNITS = Object.freeze(new Set(['bale', 'sq bale', 'bag']));
const countUnit = unit => (unit && RUN_RATE_COUNT_UNITS.has(unit) ? unit : null);
const holdsFeed = pool => !!pool && (pool.m == null || pool.m !== 0 || (pool.q != null && pool.q !== 0));
const addUnits = (target, unit, value) => { target[unit] = (target[unit] ?? 0) + value; };

/** Delivery-weighted $ per kg DM of the batches delivered into each pool of one event.
 * Unpriced pools (only batchless entries, or batches with no cost and no fallback) are absent. */
export function poolDmPrices({ eventId, entries = [], batches = {} }) {
  batches = mapOf(batches);
  const totals = new Map();
  for (const row of entries) {
    if (row.eventId !== eventId || row.entryType === 'removal' || !row.batchId) continue;
    if (row.kind && row.kind !== 'inventory_feeding') continue;
    const batch = batches[row.batchId]; if (!batch) continue;
    const snap = feedSnapshot(row, batches); if (!snap.feedTypeId) continue;
    const quantity = Number(row.quantity);
    if (!finite(quantity) || quantity <= 0 || !finite(snap.weight) || snap.weight <= 0 || !finite(snap.dmPct) || snap.dmPct <= 0) continue;
    const perUnit = finite(batch.costPerUnit) ? batch.costPerUnit
      : foldFeedUnit(batch.unit) === 'bale' ? FALLBACK_COST_PER_BALE : null;
    if (perUnit == null) continue;
    const key = `${eventId}|${row.locationId}|${snap.feedTypeId}`;
    const sum = totals.get(key) ?? { cost: 0, dm: 0 };
    sum.cost += quantity * perUnit; sum.dm += dmKg(quantity, snap) ?? 0;
    totals.set(key, sum);
  }
  return new Map([...totals].filter(([, sum]) => sum.dm > 0).map(([key, sum]) => [key, sum.cost / sum.dm]));
}

function amountTotals() { return { dmKg: 0, units: {}, cost: 0, unpricedDmKg: 0 }; }
function addAmount(target, dm, units, unit, price) {
  target.dmKg += dm;
  if (units != null && countUnit(unit)) addUnits(target.units, unit, units);
  if (price == null) target.unpricedDmKg += dm; else target.cost += dm * price;
}
function finishCost(total) {
  const priced = total.dmKg - total.unpricedDmKg;
  return { ...total, cost: priced > 1e-9 || (total.dmKg === 0 && total.unpricedDmKg === 0) ? total.cost : null };
}

/**
 * Run rate for the trailing `days` ending `today` (inclusive), farm-wide.
 * `periodStart` (optional, YYYY-MM-DD) clips the window start, e.g. to a season.
 * Measured pool-day d: the pool's checks bracket d with earlier check ≤ d < later
 * check (poolDailyObservation on d, the poolDailyActual / DMI-8 convention). The
 * day's value spreads each check-to-check interval's intake over local days by
 * elapsed time (DMI-5, `elapsedDayShares`), not by calendar-day count.
 * Open event days run dateIn ≤ d < dateOut. A pool is active on d when it is
 * measured or still holds feed after replaying through the end of d.
 * Farm-measured day: at least one active pool and every active pool measured.
 */
export function computeFeedRunRate({ today, days = DEFAULT_RUN_RATE_DAYS, periodStart = null, events = [], entries = [], checks = [], items = [],
  batches = {}, feedTypes = {}, groupWindows = [], memberships = null, animals = [], animalWeightRecords = [], animalClasses = {}, calvingRecords = [], animalLactationPeriods = [], groups = [],
  paddockWindows = [], locations = {} }) {
  let start = shiftDate(today, -(days - 1));
  if (periodStart && periodStart > start) start = periodStart > today ? today : periodStart;
  const dates = [];
  for (let date = start; date <= today; date = shiftDate(date, 1)) dates.push(date);
  const relevant = events.filter(event => event.dateIn && event.dateIn <= today && (!event.dateOut || event.dateOut >= start));
  const perDate = new Map(dates.map(date => [date, { active: 0, measured: 0, dmKg: 0, units: {}, unknown: false, rows: [], byEvent: new Map() }]));
  const consumed = amountTotals();
  const residual = { ...amountTotals(), eventsClosed: 0, closesWithoutReading: 0, knownPools: 0 };
  const byEvent = [];

  // Per-event row subsets and id maps, built once (the day loop replays many times).
  const batchMap = mapOf(batches), typeMap = mapOf(feedTypes);
  const itemsByCheck = new Map();
  for (const row of items) { if (!itemsByCheck.has(row.feedCheckId)) itemsByCheck.set(row.feedCheckId, []); itemsByCheck.get(row.feedCheckId).push(row); }
  for (const event of relevant) {
    const eventChecks = checks.filter(row => row.eventId === event.id);
    const input = { eventId: event.id, entries: entries.filter(row => row.eventId === event.id), checks: eventChecks,
      items: eventChecks.flatMap(row => itemsByCheck.get(row.id) ?? []), batches: batchMap, feedTypes: typeMap };
    const history = poolHistory(input);
    const closed = !!event.dateOut && event.dateOut >= start && event.dateOut <= today;
    const eventConsumed = amountTotals();
    const row = { eventId: event.id, closed, consumed: eventConsumed, residual: null, closeWithoutReading: false };
    byEvent.push(row);
    if (closed) residual.eventsClosed += 1;
    if (!history.identities.size) { row.consumed = finishCost(eventConsumed); continue; }
    const prices = poolDmPrices(input);
    for (const date of dates) {
      if (!openOn(event, date)) continue;
      const observed = poolDailyObservation(input, date);
      const after = replayFeedPools(input, { through: rowInstant(date, '23:59:59.999') });
      const day = perDate.get(date);
      for (const key of history.identities.keys()) {
        const obs = observed.get(key);
        if (!obs && !holdsFeed(after.get(key))) continue;
        day.active += 1;
        if (!obs || obs.dm == null) { if (obs) day.unknown = true; continue; }
        day.measured += 1;
        day.dmKg += obs.dm;
        day.byEvent.set(event.id, (day.byEvent.get(event.id) ?? 0) + obs.dm);
        if (obs.units != null && countUnit(obs.unit)) addUnits(day.units, obs.unit, obs.units);
        const price = prices.get(key);
        addAmount(consumed, obs.dm, obs.units, obs.unit, price);
        addAmount(eventConsumed, obs.dm, obs.units, obs.unit, price);
      }
    }
    row.consumed = finishCost(eventConsumed);
    // Residual (left at close): events closed in the window, per pool after full replay.
    if (closed) {
      const eventResidual = { ...amountTotals(), knownPools: 0 };
      const final = replayFeedPools(input);
      const closeKeys = new Set(history.records.filter(rec => rec.order === 1 && rec.check.isCloseReading === true).map(rec => rec.key));
      for (const [key, pool] of final) {
        if (!closeKeys.has(key) || pool.d == null) { if (holdsFeed(pool) || closeKeys.has(key)) row.closeWithoutReading = true; continue; }
        const units = pool.massBased || !pool.unit ? null : pool.q;
        for (const target of [residual, eventResidual]) { addAmount(target, pool.d, units, pool.unit, prices.get(key)); target.knownPools += 1; }
      }
      for (const entry of input.entries) {
        if (!isResidualRow(entry, { checks: input.checks, entries: input.entries })) continue;
        const snap = feedSnapshot(entry, batchMap);
        const qty = Number(entry.quantity);
        const dm = dmKg(qty, snap);
        if (dm == null) continue;
        const units = countUnit(snap.unit) ? qty : null;
        const price = prices.get(`${event.id}|${entry.locationId}|${snap.feedTypeId}`);
        for (const target of [residual, eventResidual]) { addAmount(target, dm, units, snap.unit, price); target.knownPools += 1; }
      }
      if (row.closeWithoutReading) residual.closesWithoutReading += 1;
      row.residual = finishResidual(eventResidual, row.closeWithoutReading);
    }
  }

  const measuredDates = dates.filter(date => { const day = perDate.get(date); return day.active > 0 && day.measured === day.active && !day.unknown; });
  const measuredDays = measuredDates.length;
  const rate = { dmKgPerDay: null, unitsPerDay: {}, forecastDmKgPerDay: null, pctOfForecast: null };
  let measuredDm = 0;
  if (measuredDays) {
    let forecast = 0; const units = {};
    for (const date of measuredDates) {
      const day = perDate.get(date);
      measuredDm += day.dmKg;
      for (const [unit, value] of Object.entries(day.units)) addUnits(units, unit, value);
      // Farm demand: only windows on events open that day, once per group (orphans excluded).
      forecast += groupWindowsDailyDmiKg(date, { groupWindows, memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods, events, groups });
    }
    rate.dmKgPerDay = measuredDm / measuredDays;
    rate.unitsPerDay = Object.fromEntries(Object.entries(units).map(([unit, value]) => [unit, value / measuredDays]));
    rate.forecastDmKgPerDay = forecast / measuredDays;
    rate.pctOfForecast = rate.forecastDmKgPerDay > 0 ? rate.dmKgPerDay / rate.forecastDmKgPerDay * 100 : null;
  }
  const demandOpts = { groupWindows, memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods, events, groups };
  const impliedPasture = impliedPastureWindow({ dates, perDate, events: relevant, demandOpts, paddockWindows, locations });
  return {
    days, windowDays: dates.length, start, end: today, measuredDays, lastMeasuredDate: measuredDates.at(-1) ?? null,
    hasChecks: checks.some(check => check.date >= start && check.date <= today && relevant.some(event => event.id === check.eventId)),
    rate,
    // includesPartialDays: consumed counts measured pool-days on days another pool was unmeasured.
    consumed: { ...finishCost(consumed), includesPartialDays: consumed.dmKg - measuredDm > 1e-6 },
    residual: finishResidual(residual, residual.closesWithoutReading > 0),
    byEvent,
    impliedPasture,
  };
}

/** Display species group for DMI-9 rows: Cattle, Sheep, Goats, Other (null = no class species). */
export function pastureSpeciesGroup(species) {
  if (species === 'beef_cattle' || species === 'dairy_cattle') return 'cattle';
  if (species === 'sheep') return 'sheep';
  if (species === 'goat') return 'goat';
  if (species === 'other') return 'other';
  return null;
}

/**
 * A demand row split by species: the window class species, else the members
 * live that day. DM splits by live-weight share (demand is head × weight ×
 * DMI%); heads split by head count. With no member weights, DM follows heads.
 */
function speciesParts(row) {
  if (row.species) return [{ key: pastureSpeciesGroup(row.species), dmShare: 1, headShare: 1 }];
  const mix = row.speciesMix;
  const sum = map => (map ? [...map.values()].reduce((a, b) => a + b, 0) : 0);
  const totalHeads = sum(mix?.heads), totalWeight = sum(mix?.weights);
  if (!(totalHeads > 0)) return [{ key: null, dmShare: 1, headShare: 1 }];
  const parts = new Map();
  for (const [species, heads] of mix.heads) {
    const key = pastureSpeciesGroup(species);
    const part = parts.get(key) ?? { key, dmShare: 0, headShare: 0 };
    part.headShare += heads / totalHeads;
    part.dmShare += totalWeight > 0 ? (mix.weights.get(species) ?? 0) / totalWeight : heads / totalHeads;
    parts.set(key, part);
  }
  return [...parts.values()];
}

function pastureFigures({ demandDmKg, storedDmKg, headDays }, countedDays) {
  const signed = demandDmKg - storedDmKg;
  const shown = Math.max(0, signed);
  const out = {
    demandDmKg, storedDmKg, signedDmKg: signed,
    demandDmKgPerDay: demandDmKg / countedDays, storedDmKgPerDay: storedDmKg / countedDays,
    signedDmKgPerDay: signed / countedDays, signedPct: demandDmKg > 0 ? signed / demandDmKg * 100 : null,
    pastureDmKgPerDay: shown / countedDays, pasturePct: demandDmKg > 0 ? shown / demandDmKg * 100 : null,
    overDemandDmKgPerDay: signed < 0 ? -signed / countedDays : 0, overDemandPct: signed < 0 && demandDmKg > 0 ? -signed / demandDmKg * 100 : 0,
  };
  if (headDays != null) {
    out.avgHead = headDays / countedDays;
    out.pasturePerHeadKg = out.avgHead > 0 ? out.pastureDmKgPerDay / out.avgHead : null;
    // #515 Sp1 display split (derived; the DMI-9 math above is unchanged): hay = stored DM/day ÷ avgHead,
    // total = hay + pasture. At or under demand total = demand per head; over demand pasture is 0 and
    // total = hay (hay over need is reported, not netted).
    out.hayPerHeadKg = out.avgHead > 0 ? out.storedDmKgPerDay / out.avgHead : null;
    out.totalPerHeadKg = out.hayPerHeadKg == null || out.pasturePerHeadKg == null ? null : out.hayPerHeadKg + out.pasturePerHeadKg;
    out.hayOverNeed = signed < 0;
  }
  return out;
}

/**
 * DMI-9 window lane: implied pasture = predicted herd DMI − stored feed eaten
 * (FED-6 consumed) over the counted days: farm-measured days plus no-hay days
 * (no pool active on any open event). Netted over the window, then floored at 0;
 * the signed value is kept. Unknown, never 0. History basis rows (045) are not
 * part of the window lane on the client.
 *
 * #518 Zd1: a day with no demand and no hay is not counted. Herd level: total
 * demand 0 and no hay (no active pool) drops the day from the counted, no-hay
 * and measured counts the caption shows. Species level: a species whose demand
 * that day is 0 and that ate no stored feed that day is left out of THAT species'
 * counted days (its avgHead, H, P, T and % average over its own days). A day with
 * hay but no demand still counts (hay over need) at the herd level.
 */
function impliedPastureWindow({ dates, perDate, events, demandOpts, paddockWindows, locations }) {
  const dropped = { noWeight: 0, confinement: 0, storedWithoutDemand: 0 };
  const total = { demandDmKg: 0, storedDmKg: 0 };
  const species = new Map();
  let countedDays = 0, noHayDays = 0, measuredCounted = 0, anyCandidate = false, zeroDemandDays = 0;
  for (const date of dates) {
    const day = perDate.get(date);
    const measured = day.active > 0 && day.measured === day.active && !day.unknown;
    const noHay = day.active === 0;
    if (!measured && !noHay) continue;
    anyCandidate = true;
    if (noHay && events.some(event => openOn(event, date) && isPureConfinementOnDate({ paddockWindows, locations, eventId: event.id, date }))) { dropped.confinement += 1; continue; }
    const rows = groupWindowsDailyDemand(date, demandOpts);
    // Zd1: no demand and no hay (no active pool = noHay) leaves the day out entirely.
    if (noHay && !rows.some(row => row.need > 0)) { zeroDemandDays += 1; continue; }
    if (rows.some(row => row.head > 0 && !(finite(row.avgWeightKg) && row.avgWeightKg > 0))) { dropped.noWeight += 1; continue; }
    // Stored by species: each event's eaten DM split by its windows' demand share on d.
    const stored = new Map();
    let orphan = false;
    for (const [eventId, dm] of day.byEvent) {
      const own = rows.filter(row => row.eventId === eventId && row.need > 0);
      const ownKg = own.reduce((sum, row) => sum + row.need, 0);
      if (!(ownKg > 0)) { if (dm > 1e-9) orphan = true; continue; }
      for (const row of own) for (const { key, dmShare } of speciesParts(row)) stored.set(key, (stored.get(key) ?? 0) + dm * row.need * dmShare / ownKg);
    }
    // Hay with no demand at all that day still counts (hay over need); hay on an event without demand
    // while other events have demand cannot be placed on a species and keeps being dropped.
    if (orphan && rows.some(row => row.need > 0)) { dropped.storedWithoutDemand += 1; continue; }
    countedDays += 1;
    if (noHay) noHayDays += 1; else measuredCounted += 1;
    const demandToday = new Map();
    for (const row of rows) {
      for (const { key, dmShare, headShare } of speciesParts(row)) {
        const sp = species.get(key) ?? { demandDmKg: 0, storedDmKg: 0, headDays: 0, days: 0 };
        sp.demandDmKg += row.need * dmShare; sp.headDays += row.head * row.fraction * headShare; species.set(key, sp);
        demandToday.set(key, (demandToday.get(key) ?? 0) + row.need * dmShare);
      }
      total.demandDmKg += row.need; // day amount (part B)
    }
    for (const [key, dm] of stored) {
      const sp = species.get(key) ?? { demandDmKg: 0, storedDmKg: 0, headDays: 0, days: 0 };
      sp.storedDmKg += dm; species.set(key, sp);
      total.storedDmKg += dm;
    }
    // Hay with no demand at all (orphan on a zero-demand day) is part of the herd total only.
    if (orphan) for (const [, dm] of day.byEvent) total.storedDmKg += dm;
    // Zd1: a species counts this day only when it had demand or ate stored feed.
    for (const [key, sp] of species) if ((demandToday.get(key) ?? 0) > 0 || (stored.get(key) ?? 0) > 1e-9) sp.days += 1;
  }
  const base = { windowDays: dates.length, countedDays, measuredDays: measuredCounted, noHayDays, dropped };
  if (!countedDays && zeroDemandDays > 0 && !dropped.noWeight && !dropped.confinement && !dropped.storedWithoutDemand) {
    return { ...base, status: 'no_animals', reason: null, bySpecies: {} };
  }
  if (!countedDays) return { ...base, status: 'unknown', reason: anyCandidate ? 'no_usable_days' : 'no_counted_days', bySpecies: {} };
  if (!(total.demandDmKg > 0)) return { ...base, status: 'no_animals', reason: null, bySpecies: {} };
  const bySpecies = {};
  for (const [key, sp] of species) {
    if (key == null || !(sp.demandDmKg > 0) || !(sp.days > 0)) continue;
    bySpecies[key] = pastureFigures(sp, sp.days);
  }
  return { ...base, status: 'ok', reason: null, ...pastureFigures(total, countedDays), bySpecies };
}

/** Residual with no known pool is unknown (null DM and $), never 0. A real 0-left reading stays 0. */
function finishResidual(total, anyUnknown) {
  const done = finishCost(total);
  if (total.knownPools === 0 && anyUnknown) return { ...done, dmKg: null, cost: null, unknown: true };
  return { ...done, unknown: false };
}

registerCalc({
  name: 'DMI-9',
  primitives: ['windows.activeOnDay', 'feed.dmKg', 'time.calendar'],
  title: 'Implied Pasture DMI over a Window or Period',
  category: 'dmi',
  description: 'Implied pasture DMI over a run-rate window: predicted herd DMI minus stored feed eaten (FED-6 consumed), herd lb DM/day, per-head per species, % of demand. A day with no demand and no hay is not counted (herd level), and a species is left out of its own counted days on a day it had no demand and ate no stored feed (Zd1, #518)',
  formula: 'signed = Σ demand − Σ stored over counted days D (farm-measured + no-hay days, minus days with total demand 0 and no hay); pasture/day = max(0, signed) ÷ |D|; % = max(0, signed) ÷ Σ demand × 100; over-demand when signed < 0; per species the same over D_s = days that species had demand or stored feed (avgHead = head-days ÷ |D_s|)',
  source: 'GTHO rule',
  ruling: 'session_briefs/IMPLIED_PASTURE_DMI_2026-11-17.md §1',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  screens: ['feed'],
  connector: { tools: ['herd_intake'] },
  notes: 'Window lane; computed in the same day loop as FED-6 (field impliedPasture). Unknown, never 0. The period lane (fed basis, 045 history) waits for the budget view. #518 Zd1: a zero-demand day with hay still counts (hay over need); countedDays, measuredDays and noHayDays are the herd-level set the Dd1 caption shows, so noHayDays counts only no-hay days that had demand. All counted days dropped for zero demand gives status no_animals.',
  inputs: [{ name: 'FED-6 inputs', type: 'object', unit: 'plus paddockWindows / locations for the confinement rule' }],
  output: { type: 'object', shape: '{ status, reason, countedDays, windowDays, measuredDays, noHayDays, dropped, demandDmKg, storedDmKg, signedDmKgPerDay, signedPct, pastureDmKgPerDay, pasturePct, overDemandDmKgPerDay, overDemandPct, bySpecies (each species adds avgHead, pasturePerHeadKg, hayPerHeadKg, totalPerHeadKg, hayOverNeed) }', unit: 'kg DM' },
  example: {
    inputs: {
      today: '2026-11-30',
      days: 30,
      feedTypes: [{ id: 'hay', unit: 'bale' }],
      animalClasses: { cow: { id: 'cow', species: 'beef_cattle', role: 'cow', dmiPct: 2.5, defaultWeightKg: 500 } },
      events: [{ id: 'e', dateIn: '2026-11-01', dateOut: null }],
      entries: [
        {
          id: 'f1',
          eventId: 'e',
          locationId: 'p',
          feedTypeId: 'hay',
          kind: 'inventory_feeding',
          entryType: 'delivery',
          batchId: 'b1',
          date: '2026-11-01',
          time: '09:00',
          quantity: 10,
          unitSnapshot: 'bale',
          weightPerUnitKgSnapshot: 500,
          dmPctSnapshot: 80,
        },
        {
          id: 'f2',
          eventId: 'e',
          locationId: 'p',
          feedTypeId: 'hay',
          kind: 'inventory_feeding',
          entryType: 'delivery',
          batchId: 'b1',
          date: '2026-11-10',
          time: '09:00',
          quantity: 5,
          unitSnapshot: 'bale',
          weightPerUnitKgSnapshot: 500,
          dmPctSnapshot: 80,
        },
      ],
      checks: [
        { id: 'c1', eventId: 'e', date: '2026-11-05', time: '12:00', isCloseReading: false }, // calc-gate: example-data
        { id: 'c2', eventId: 'e', date: '2026-11-15', time: '12:00', isCloseReading: false }, // calc-gate: example-data
      ],
      items: [
        {
          id: 'i-c1',
          feedCheckId: 'c1',
          locationId: 'p',
          feedTypeId: 'hay',
          batchId: null,
          remainingQuantity: 6,
          unitSnapshot: 'bale',
          weightPerUnitKgSnapshot: 500,
          dmPctSnapshot: 80,
        },
        {
          id: 'i-c2',
          feedCheckId: 'c2',
          locationId: 'p',
          feedTypeId: 'hay',
          batchId: null,
          remainingQuantity: 1,
          unitSnapshot: 'bale',
          weightPerUnitKgSnapshot: 500,
          dmPctSnapshot: 80,
        },
      ],
      batches: [{ id: 'b1', feedTypeId: 'hay', unit: 'bale', costPerUnit: 60, weightPerUnitKg: 500, dmPct: 80 }],
      groupWindows: [
        {
          id: 'g',
          eventId: 'e',
          groupId: 'grp',
          dateJoined: '2026-11-01',
          dateLeft: null,
          headCount: 100,
          avgWeightKg: 500,
        },
      ],
      animals: [{ id: 'lot', classId: 'cow', isBulk: true, bulkHeadCount: 100 }],
      memberships: [{ id: 'm-lot', animalId: 'lot', groupId: 'grp', dateJoined: '2026-01-01' }],
      animalWeightRecords: [],
    },
    output: {
      status: 'ok',
      countedDays: 10,
      demandDmKg: 12500,
      storedDmKg: 4000,
      signedDmKg: 8500,
      pastureDmKgPerDay: 850,
      pasturePct: 68,
    },
  },
  fn: input => computeFeedRunRate(input).impliedPasture,
});

registerCalc({
  name: 'FED-6',
  primitives: ['windows.activeOnDay', 'feed.dmKg', 'time.calendar'],
  title: 'Feed Run Rate from Feed Checks',
  category: 'feed',
  description: 'Feed run rate over a trailing window from feed checks: consumed and residual (left at close) in units, DM and $, plus stored DMI actual vs forecast',
  formula: 'rate = Σ pool daily actual (DMI-5 pool model: each interval\'s intake spread over local days by elapsed hours) on farm-measured days ÷ measured days; residual = pool amount after full replay for events closed in the window, where a close reading covers the pool; $ = DM × delivery-weighted batch $/kg DM ($56/bale fallback)',
  source: 'GTHO rule',
  ruling: 'session_briefs/FEED_RUN_RATE_PROPOSAL_2026-11-17.md §2',
  specRef: 'V2_CALCULATION_SPEC.md §4.6',
  screens: ['feed'],
  connector: { tools: ['event_feed_outlook'] },
  notes: 'Pure; no estimates fill unmeasured days. Forecast = group-window predicted DMI (shared with DMI-8) on the same measured days.',
  inputs: [
    { name: 'today', type: 'string', unit: 'YYYY-MM-DD' },
    { name: 'days', type: 'number', unit: 'days (7, 14, 30 or 60)' },
    { name: 'periodStart', type: 'string', unit: 'YYYY-MM-DD (optional; clips the window start)' },
    { name: 'events', type: 'array', unit: '{ id, dateIn (derived start), dateOut }' },
    { name: 'entries / checks / items / batches / feedTypes', type: 'array', unit: 'feed pool replay rows' },
    { name: 'groupWindows / memberships / animals / animalWeightRecords / animalClasses', type: 'array', unit: 'DMI forecast rows' },
    { name: 'groups', type: 'array', unit: '{ id, name } (optional; names for the duplicate-window warning)' },
  ],
  output: { type: 'object', shape: '{ windowDays, measuredDays, lastMeasuredDate, hasChecks, rate, consumed, residual, byEvent }', unit: 'kg DM / units / $' },
  example: {
    inputs: {
      today: '2026-11-30',
      days: 30,
      feedTypes: [{ id: 'hay', unit: 'bale' }],
      animalClasses: { cow: { id: 'cow', species: 'beef_cattle', role: 'cow', dmiPct: 2.5, defaultWeightKg: 500 } },
      events: [{ id: 'e', dateIn: '2026-11-01', dateOut: null }],
      entries: [
        {
          id: 'f1',
          eventId: 'e',
          locationId: 'p',
          feedTypeId: 'hay',
          kind: 'inventory_feeding',
          entryType: 'delivery',
          batchId: 'b1',
          date: '2026-11-01',
          time: '09:00',
          quantity: 10,
          unitSnapshot: 'bale',
          weightPerUnitKgSnapshot: 500,
          dmPctSnapshot: 80,
        },
        {
          id: 'f2',
          eventId: 'e',
          locationId: 'p',
          feedTypeId: 'hay',
          kind: 'inventory_feeding',
          entryType: 'delivery',
          batchId: 'b1',
          date: '2026-11-10',
          time: '09:00',
          quantity: 5,
          unitSnapshot: 'bale',
          weightPerUnitKgSnapshot: 500,
          dmPctSnapshot: 80,
        },
      ],
      checks: [
        { id: 'c1', eventId: 'e', date: '2026-11-05', time: '12:00', isCloseReading: false }, // calc-gate: example-data
        { id: 'c2', eventId: 'e', date: '2026-11-15', time: '12:00', isCloseReading: false }, // calc-gate: example-data
      ],
      items: [
        {
          id: 'i-c1',
          feedCheckId: 'c1',
          locationId: 'p',
          feedTypeId: 'hay',
          batchId: null,
          remainingQuantity: 6,
          unitSnapshot: 'bale',
          weightPerUnitKgSnapshot: 500,
          dmPctSnapshot: 80,
        },
        {
          id: 'i-c2',
          feedCheckId: 'c2',
          locationId: 'p',
          feedTypeId: 'hay',
          batchId: null,
          remainingQuantity: 1,
          unitSnapshot: 'bale',
          weightPerUnitKgSnapshot: 500,
          dmPctSnapshot: 80,
        },
      ],
      batches: [{ id: 'b1', feedTypeId: 'hay', unit: 'bale', costPerUnit: 60, weightPerUnitKg: 500, dmPct: 80 }],
      groupWindows: [
        {
          id: 'g',
          eventId: 'e',
          groupId: 'grp',
          dateJoined: '2026-11-01',
          dateLeft: null,
          headCount: 100,
          avgWeightKg: 500,
        },
      ],
      animals: [{ id: 'lot', classId: 'cow', isBulk: true, bulkHeadCount: 100 }],
      memberships: [{ id: 'm-lot', animalId: 'lot', groupId: 'grp', dateJoined: '2026-01-01' }],
      animalWeightRecords: [],
    },
    output: {
      windowDays: 30,
      measuredDays: 10,
      hasChecks: true,
      rate: { dmKgPerDay: 400, unitsPerDay: { bale: 1 }, forecastDmKgPerDay: 1250, pctOfForecast: 32 },
      consumed: { dmKg: 4000, units: { bale: 10 }, cost: 600 },
      impliedPasture: { status: 'ok', pastureDmKgPerDay: 850, pasturePct: 68 },
    },
  },
  fn: computeFeedRunRate,
});
