/**
 * @file Confinement capture, stockpile and manure-spread classification (MAP-5).
 * Computed on read from the rows the caller passes. No store, no units, no clock
 * of its own (the caller passes `today` and the as-of date).
 */
import { registerCalc } from '../utils/calc-registry.js';
import { isConfinementLocation } from './location-type.js';
import { effectiveAreaHa, stripShareForLocation } from './primitives/area-share.js';
import {
  paddockWindowsWithHoursOnDate, deriveEventStartDate, eventOpenOn, resolveEventCloseTime, crossEventKeepFn,
} from './primitives/windows.js';
import { eventDaySlices } from './primitives/animal-days.js';
import { depositOfSlice } from './primitives/npk-deposition.js';
import { eachDate } from './primitives/time.js';

/** Prefix of a capture batch label. A later rename of the confinement does not orphan spreads. */
export const CAPTURE_BATCH_PREFIX = 'Captured manure: ';

const isIso = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

function locationsById(locations) {
  if (locations instanceof Map) return locations;
  const map = new Map();
  for (const loc of locations || []) if (loc?.id) map.set(loc.id, loc);
  return map;
}

function finiteKg(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function blankTrio() {
  return { n: 0, p: 0, k: 0 };
}

function batchById(manureBatches) {
  const map = new Map();
  for (const batch of manureBatches || []) if (batch?.id) map.set(batch.id, batch);
  return map;
}

/**
 * A capture batch: source location is a confinement and the label starts with
 * "Captured manure: ". Oldest by createdAt, then id, is the confinement's batch.
 */
export function isCaptureBatch(batch, locations) {
  if (!batch || typeof batch.label !== 'string' || !batch.label.startsWith(CAPTURE_BATCH_PREFIX)) return false;
  return isConfinementLocation(locationsById(locations).get(batch.sourceLocationId));
}

/** The confinement's capture batch, or null. Oldest createdAt, then id. */
export function findCaptureBatch(confinementId, manureBatches, locations) {
  const matches = (manureBatches || []).filter((batch) => batch?.sourceLocationId === confinementId && isCaptureBatch(batch, locations));
  matches.sort((a, b) => {
    const ca = a.createdAt || '';
    const cb = b.createdAt || '';
    if (ca !== cb) return ca < cb ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : 1;
  });
  return matches[0] || null;
}

/**
 * Manure amendment class. 'capture' | 'typed-confinement' | 'hauled-in', or null
 * when the amendment is not manure.
 */
export function classifyManureSpread(amendment, ctx = {}) {
  if (!amendment || amendment.sourceType !== 'manure') return null;
  const batch = batchById(ctx.manureBatches).get(amendment.manureBatchId);
  if (!batch) return 'hauled-in';
  const locs = ctx.locations;
  if (!isConfinementLocation(locationsById(locs).get(batch.sourceLocationId))) return 'hauled-in';
  if (isCaptureBatch(batch, locs)) return 'capture';
  return 'typed-confinement';
}

/**
 * M2. Share of one confinement on an event-day pool (windows with hours).
 * Land-only pools return 0. An area-less confinement beside a pasture is
 * 1 ÷ pool windows, never the area strip share (that share would be 0).
 */
export function confinementDayShare(pool, locationId, locations, day = null) {
  const windows = pool || [];
  const byId = locationsById(locations);
  const isConf = (pw) => isConfinementLocation(byId.get(pw.locationId));
  const confined = windows.filter(isConf);
  const land = windows.filter((pw) => !isConf(pw));
  if (!confined.length) return 0;
  const mine = confined.filter((pw) => pw.locationId === locationId);
  if (!mine.length) return 0;
  if (!land.length) return mine.length / confined.length;
  const allHaveArea = confined.every((pw) => effectiveAreaHa(pw, byId) > 0);
  if (allHaveArea) return stripShareForLocation(windows, locationId, byId, day);
  return mine.length / windows.length;
}

function capturePercentOf(location) {
  if (!location || location.capturePercent == null || location.capturePercent === '') return null;
  const pct = Number(location.capturePercent);
  if (!Number.isFinite(pct) || pct <= 0) return null;
  return pct;
}

/**
 * M3 + M4 for one confinement through `ctx.date` (inclusive), clipped at `ctx.today`.
 * Not estimated when Capture % is blank, 0 or negative. Stockpile is not clamped.
 */
export function manureCaptureAt(location, ctx = {}) {
  const empty = {
    locationId: location?.id ?? null,
    estimated: false,
    partial: false,
    capturePercent: null,
    animalDays: 0,
    deposited: blankTrio(),
    captured: null,
    notCaptured: null,
    spread: blankTrio(),
    stockpile: null,
    exceedsCapture: false,
  };
  if (!location?.id || !isConfinementLocation(location)) return empty;
  const asOf = typeof ctx.date === 'string' ? ctx.date.slice(0, 10) : '';
  if (!isIso(asOf)) return empty;
  const today = typeof ctx.today === 'string' ? ctx.today.slice(0, 10) : '';
  const through = isIso(today) && asOf > today ? today : asOf;
  const pct = capturePercentOf(location);
  const deposited = blankTrio();
  let animalDays = 0;
  let partial = false;

  const {
    events = [], paddockWindows = [], groupWindows = [], memberships = [], animals = [],
    animalClasses = [], animalWeightRecords = [], locations = [],
  } = ctx;
  const locMap = locationsById(locations.length ? locations : [location]);
  if (!locMap.has(location.id)) locMap.set(location.id, location);
  const eventsById = new Map((events || []).map((event) => [event.id, event]));
  const classMap = Array.isArray(animalClasses)
    ? Object.fromEntries((animalClasses || []).map((row) => [row.id, row]))
    : (animalClasses || {});
  const sliceCtx = { groupWindows, paddockWindows, memberships, animals, animalClasses, animalWeightRecords };
  const rateCtx = { memberships, animals, animalClasses: classMap, animalWeightRecords };
  const crossKeep = crossEventKeepFn({ events, paddockWindows, groupWindows, today: isIso(today) ? today : through });
  const touched = new Set();
  for (const pw of paddockWindows || []) {
    if (pw.locationId === location.id && pw.eventId) touched.add(pw.eventId);
  }

  for (const eventId of touched) {
    const event = eventsById.get(eventId);
    if (!event) continue;
    const eventStart = deriveEventStartDate(event.id, { paddockWindows, groupWindows, event }) || event.dateIn;
    if (!isIso(eventStart) || eventStart > through) continue;
    const decorated = { id: event.id, dateIn: eventStart, dateOut: event.dateOut ?? null };
    for (const date of eachDate(eventStart, through)) {
      const isCloseDate = !!(event.dateOut && date === event.dateOut);
      if (!eventOpenOn(decorated, date) && !isCloseDate) continue;
      const closeTime = isCloseDate
        ? resolveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows })
        : undefined;
      const pool = paddockWindowsWithHoursOnDate(paddockWindows, {
        eventId, date, dateOut: event.dateOut ?? null, closeTime: closeTime ?? null,
      });
      const day = { date, dateOut: event.dateOut ?? null, closeTime: closeTime ?? null };
      const share = confinementDayShare(pool, location.id, locMap, day);
      if (!(share > 0)) continue;
      const slices = eventDaySlices({ event, date, today: isIso(today) ? today : through, crossKeep, closeTime, ctx: sliceCtx });
      for (const slice of slices) {
        if (!slice.known) { partial = true; continue; }
        const depositedSlice = depositOfSlice(slice, { date, ctx: rateCtx });
        if (!depositedSlice.known) { partial = true; continue; }
        deposited.n += depositedSlice.nKg * share;
        deposited.p += depositedSlice.pKg * share;
        deposited.k += depositedSlice.kKg * share;
        animalDays += slice.headCount * slice.frac * share;
      }
    }
  }

  const spread = spreadOfConfinement(location.id, through, ctx);
  const estimated = pct != null;
  const scale = estimated ? pct / 100 : 0;
  const captured = estimated
    ? { n: deposited.n * scale, p: deposited.p * scale, k: deposited.k * scale }
    : null;
  const notCaptured = estimated
    ? { n: deposited.n * (1 - scale), p: deposited.p * (1 - scale), k: deposited.k * (1 - scale) }
    : null;
  const stockpile = estimated
    ? { n: captured.n - spread.n, p: captured.p - spread.p, k: captured.k - spread.k }
    : null;
  const exceedsCapture = !!(stockpile && (stockpile.n < 0 || stockpile.p < 0 || stockpile.k < 0));
  return {
    locationId: location.id,
    estimated,
    partial,
    capturePercent: pct,
    animalDays,
    deposited,
    captured,
    notCaptured,
    spread,
    stockpile,
    exceedsCapture,
  };
}

/** Stamped N/P/K of capture and typed-from-confinement spreads of X with appliedAt date ≤ through. Null nutrients are not added. */
export function spreadOfConfinement(locationId, through, ctx = {}) {
  const sum = blankTrio();
  if (!locationId || !isIso(through)) return sum;
  const batches = batchById(ctx.manureBatches);
  const byAmendment = new Map();
  for (const row of ctx.amendmentLocations || []) {
    if (!row?.amendmentId) continue;
    let list = byAmendment.get(row.amendmentId);
    if (!list) { list = []; byAmendment.set(row.amendmentId, list); }
    list.push(row);
  }
  for (const amendment of ctx.amendments || []) {
    const kind = classifyManureSpread(amendment, ctx);
    if (kind !== 'capture' && kind !== 'typed-confinement') continue;
    const batch = batches.get(amendment.manureBatchId);
    if (!batch || batch.sourceLocationId !== locationId) continue;
    const date = typeof amendment.appliedAt === 'string' ? amendment.appliedAt.slice(0, 10) : '';
    if (!isIso(date) || date > through) continue;
    for (const row of byAmendment.get(amendment.id) || []) {
      const n = finiteKg(row.nKg);
      const p = finiteKg(row.pKg);
      const k = finiteKg(row.kKg);
      if (n != null) sum.n += n;
      if (p != null) sum.p += p;
      if (k != null) sum.k += k;
    }
  }
  return sum;
}

/** Spread N/P/K for default A: stockpile × fraction, a nutrient ≤ 0 spreads 0 of that nutrient. */
export function spreadFromStockpile(stockpile, fraction) {
  const clamp = (value) => (Number.isFinite(value) && value > 0 ? value * fraction : 0);
  if (!stockpile) return { n: 0, p: 0, k: 0 };
  return { n: clamp(stockpile.n), p: clamp(stockpile.p), k: clamp(stockpile.k) };
}

registerCalc({
  name: 'MAP-5',
  primitives: ['npk.deposition', 'windows.span', 'animal.bwDays', 'area.share', 'time.calendar'],
  title: 'Confinement Capture and Stockpile',
  category: 'map',
  description: 'Manure captured on a confinement through a date, and the unspread stockpile after stamped spreads',
  formula: 'deposited(X, d) = Σ depositOfSlice × confinement share of the event-day (equal split when only confinements are open; strip share when every confinement window has area beside land; otherwise each confinement window gets 1 ÷ pool windows); captured = Σ deposited through the date × Capture % ÷ 100; Capture % blank, 0 or negative is not estimated; stockpile = captured − stamped capture and typed-from-confinement spreads dated on or before the date, not clamped',
  source: 'GTHO rule',
  ruling: 'design-scratch/OI-0344_NET_NUTRIENT_FLOW_2026-12-14.md §15.3 M1–M4; V2_CALCULATION_SPEC.md §4.13 MAP-5',
  specRef: 'V2_CALCULATION_SPEC.md §4.13',
  screens: ['amendments', 'reports'],
  connector: { folded: 'paddock_imported_fertility' },
  notes: 'Caller passes today. History is every day up to the date, not only the map window. A negative stockpile is exceedsCapture.',
  inputs: [
    { name: 'location', type: 'object', unit: 'confinement location' },
    { name: 'ctx', type: 'object', unit: 'store rows + date and today (YYYY-MM-DD)' },
  ],
  output: { type: 'object', shape: '{ estimated, partial, capturePercent, animalDays, deposited, captured, notCaptured, spread, stockpile, exceedsCapture }', unit: 'kg elemental; animal-days' },
  example: {
    inputs: {
      location: { id: 'C1', name: 'Corral', type: 'confinement', capturePercent: 80 },
      ctx: {
        date: '2026-06-01',
        today: '2026-06-01',
        events: [{ id: 'ev1' }],
        paddockWindows: [{ id: 'pw1', eventId: 'ev1', locationId: 'C1', dateOpened: '2026-06-01', timeOpened: '00:00', areaPct: 100 }], // calc-gate: example-data
        groupWindows: [{ id: 'gw1', eventId: 'ev1', groupId: 'g1', dateJoined: '2026-06-01', timeJoined: '00:00', headCount: 1 }], // calc-gate: example-data
        memberships: [{ id: 'm1', animalId: 'a1', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null }],
        animals: [{ id: 'a1', classId: 'ac1', archived: false, status: 'active' }],
        animalClasses: [{ id: 'ac1', species: 'beef_cattle', excretionNRate: 0.1, excretionPRate: 0.02, excretionKRate: 0.05 }],
        animalWeightRecords: [{ animalId: 'a1', weightKg: 1000, recordedAt: '2026-05-01' }],
        locations: [{ id: 'C1', name: 'Corral', type: 'confinement', capturePercent: 80 }],
        amendments: [],
        amendmentLocations: [],
        manureBatches: [],
      },
    },
    output: { estimated: true, partial: false, animalDays: 1, captured: { n: 0.08, p: 0.016, k: 0.04 }, exceedsCapture: false },
  },
  fn: (inputs = {}) => manureCaptureAt(inputs.location, inputs.ctx || {}),
});
