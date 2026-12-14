/**
 * @file NPK deposition (primitive id npk.deposition): the single loop.
 * Slices (animal-days), per-day group rates (rates), NPK-1 (excretion) and
 * the sum. Callers keep their own day set and share: Locations (one slice
 * list for AUD and NPK), MAP-3 (its npkDays and flagged share), event NPK
 * (eventNpkToDate), the dashboard and the dev audit. Pure and store-free.
 */
import { eventDaySlices } from './animal-days.js';
import { groupDayExcretionRates } from './rates.js';
import {
  deriveEventStartDate, eventOpenOn, resolveEventCloseTime, paddockWindowsWithHoursOnDate,
} from './windows.js';
import { eachDate } from './time.js';

/**
 * NPK-1: headCount × (avgWeightKg ÷ 1000) × days × rate, for N, P and K.
 * NPK-1's registered fn delegates here (same inputs, same output keys).
 */
export function excretion({ headCount, avgWeightKg, days, rates }) {
  const bwFactor = headCount * (avgWeightKg / 1000) * days;
  return {
    nKg: bwFactor * rates.n,
    pKg: bwFactor * rates.p,
    kKg: bwFactor * rates.k,
  };
}

/**
 * The N/P/K of one slice: rates are the group's member mix on date (OI-0279).
 * An unknown-weight slice deposits 0 and says known: false.
 */
export function depositOfSlice(slice, { date, ctx = {} } = {}) {
  const day = date || slice.date;
  const rates = groupDayExcretionRates(slice.gw, day, ctx);
  if (!slice.known) return { nKg: 0, pKg: 0, kKg: 0, known: false, rates };
  const kg = excretion({ headCount: slice.headCount, avgWeightKg: slice.avgWeightKg, days: slice.frac, rates });
  return { ...kg, known: true, rates };
}

/**
 * Σ deposit over the given dates of one event. Per date: the event's slices,
 * the caller's share (shareFor({ date, eventId, isCloseDate, closeTime });
 * ≤ 0 or non-finite skips the day), Σ depositOfSlice × share.
 * windowFilter(gw) → boolean keeps only matching group windows (default: every
 * window of the event counts).
 */
export function depositOverDates({ event, dates, today, ctx = {}, crossKeep = null, shareFor, windowFilter = null } = {}) {
  let nKg = 0, pKg = 0, kKg = 0;
  let knownSlices = 0, unknownSlices = 0;
  let anyDay = false;
  const byDate = new Map();
  if (!event) return { nKg, pKg, kKg, knownSlices, unknownSlices, byDate, anyDay };
  const paddockWindows = ctx.paddockWindows || [];
  const groupWindows = ctx.groupWindows || [];
  for (const date of dates || []) {
    const isCloseDate = !!(event.dateOut && date === event.dateOut);
    const closeTime = isCloseDate
      ? resolveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows })
      : undefined;
    const share = shareFor ? shareFor({ date, eventId: event.id, isCloseDate, closeTime }) : 1;
    if (!Number.isFinite(share) || share <= 0) continue;
    anyDay = true;
    let dn = 0, dp = 0, dk = 0;
    const slices = eventDaySlices({ event, date, today, ctx, crossKeep, closeTime });
    for (const slice of slices) {
      if (windowFilter && !windowFilter(slice.gw)) continue;
      if (!slice.known) { unknownSlices += 1; continue; }
      const d = depositOfSlice(slice, { date, ctx });
      knownSlices += 1;
      // Totals add slice by slice (the order the event figure always used).
      nKg += d.nKg * share;
      pKg += d.pKg * share;
      kKg += d.kKg * share;
      dn += d.nKg * share;
      dp += d.pKg * share;
      dk += d.kKg * share;
    }
    byDate.set(date, { nKg: dn, pKg: dp, kKg: dk });
  }
  return { nKg, pKg, kKg, knownSlices, unknownSlices, byDate, anyDay };
}

/**
 * The NPK-5 day set of an event: derived start to min(dateOut, today), each
 * date the event is open on or its close date. [] without a start or today.
 */
export function eventNpkDates(event, ctx = {}, { today } = {}) {
  if (!event || !today) return [];
  const paddockWindows = ctx.paddockWindows || [];
  const gws = (ctx.groupWindows || []).filter(gw => gw.eventId === event.id);
  const eventStart = deriveEventStartDate(event.id, { paddockWindows, groupWindows: gws, event }) || event.dateIn;
  if (!eventStart) return [];
  const decorated = { id: event.id, dateIn: eventStart, dateOut: event.dateOut ?? null };
  const lastDate = event.dateOut && event.dateOut < today ? event.dateOut : today;
  return eachDate(eventStart, lastDate)
    .filter(date => eventOpenOn(decorated, date) || !!(event.dateOut && date === event.dateOut));
}

/** The NPK-5 day share: 1 when a paddock window of the event has hours on the date, else 0 (day skipped). */
export function eventPaddockHoursShare(event, paddockWindows = []) {
  return ({ date, closeTime }) => (paddockWindowsWithHoursOnDate(paddockWindows, {
    eventId: event.id, date, dateOut: event.dateOut ?? null, closeTime: closeTime ?? null,
  }).length ? 1 : 0);
}

/**
 * NPK-5 core (pure): an event's N/P/K to date, the body of the event-detail
 * figure without the store reads and the dollar value (eventNpkDates ×
 * eventPaddockHoursShare). Unknown-weight groups add nothing. windowFilter as
 * in depositOverDates (Q2: default none).
 * ctx = { groupWindows, paddockWindows, memberships, animals, animalClasses, animalWeightRecords }.
 */
export function eventNpkToDate(event, ctx = {}, { today, crossKeep = null, windowFilter = null } = {}) {
  if (!event) return { nKg: 0, pKg: 0, kKg: 0, hasGroups: false };
  if (!(ctx.groupWindows || []).some(gw => gw.eventId === event.id)) return { nKg: 0, pKg: 0, kKg: 0, hasGroups: false };
  const res = depositOverDates({
    event, dates: eventNpkDates(event, ctx, { today }), today, ctx, crossKeep, windowFilter,
    shareFor: eventPaddockHoursShare(event, ctx.paddockWindows || []),
  });
  return { nKg: res.nKg, pKg: res.pKg, kKg: res.kKg, hasGroups: true };
}
