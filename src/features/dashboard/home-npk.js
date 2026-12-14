/**
 * @file Home dashboard NPK (tiles, group card, event card). One deposition
 * path for every Home NPK figure: primitives/npk-deposition.js (the NPK-5
 * core, eventNpkToDate, and depositOverDates for the group card), the
 * paddock area each event divides by (area.eventPaddockAreaHa, each paddock
 * once at full area, a paddock without area adds 0) and the newest price row
 * (prices.npk, Tim Q1 A). The pure functions take a ctx; homeNpkCtx() reads
 * the store once per render.
 */
import { getAll } from '../../data/store.js';
import { passMemo, ref, metricsPassActive } from '../../calcs/metrics-memo.js';
import { crossEventKeepFn } from '../../calcs/primitives/windows.js';
import { eventNpkToDate, depositOverDates, eventNpkDates, eventPaddockHoursShare } from '../../calcs/primitives/npk-deposition.js';
import { eventPaddockAreaHa } from '../../calcs/primitives/area-share.js';
import { npkPriceRow, npkValue } from '../../calcs/primitives/prices.js';

/**
 * Tim Q2 A (Dec 2026): the event card counts every group window of the event,
 * including groups that already left (as event detail, OI-0291). Q2 B is this
 * one switch: gw => !gw.dateLeft.
 */
export const EVENT_CARD_WINDOW_FILTER = null;

/**
 * Store rows the Home NPK figures read, plus the cross-event keep. Built once per render pass
 * and today (the tile, the group cards and the event cards share it, so homeEventNpk's pass
 * memo hits across them); outside a pass every call builds a fresh ctx.
 */
export function homeNpkCtx({ today }) {
  return passMemo('homeNpkCtx', metricsPassActive() ? String(today) : null, () => buildHomeNpkCtx(today));
}

function buildHomeNpkCtx(today) {
  const groupWindows = getAll('eventGroupWindows');
  const paddockWindows = getAll('eventPaddockWindows');
  const events = getAll('events');
  return {
    today,
    events,
    groupWindows,
    paddockWindows,
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'),
    locationsById: new Map(getAll('locations').map(l => [l.id, l])),
    priceRows: getAll('npkPriceHistory'),
    crossKeep: crossEventKeepFn({ events, paddockWindows, groupWindows, today }),
  };
}

/** The NPK-5 figure of one event (memoised per render pass by event and today). */
export function homeEventNpk(event, ctx, { windowFilter = null } = {}) {
  const key = metricsPassActive() && !windowFilter
    ? ref(event) + '|' + ctx.today + '|' + ref(ctx.groupWindows) + '|' + ref(ctx.paddockWindows) + '|' + ref(ctx.memberships) + '|' + ref(ctx.animals) + '|' + ref(ctx.animalClasses) + '|' + ref(ctx.animalWeightRecords) + '|' + ref(ctx.events)
    : null;
  return passMemo('homeEventNpk', key, () => eventNpkToDate(event, ctx, { today: ctx.today, crossKeep: ctx.crossKeep, windowFilter }));
}

/**
 * Tile totals over events: Σ N/P/K (NPK-5 per event), Σ paddock area (each
 * event's paddocks once at full area; a paddock with no area adds 0) and the
 * value at the newest price row (0 when there is no price row or no area).
 */
export function homeNpkTotals(events, ctx) {
  let n = 0, p = 0, k = 0, totalHa = 0;
  for (const event of events || []) {
    const r = homeEventNpk(event, ctx);
    n += r.nKg; p += r.pKg; k += r.kKg;
    const pws = ctx.paddockWindows.filter(pw => pw.eventId === event.id);
    totalHa += eventPaddockAreaHa(pws, ctx.locationsById, { missing: 'skip' }) || 0;
  }
  const row = npkPriceRow(ctx.priceRows);
  const value = totalHa > 0 && row ? npkValue({ nKg: n, pKg: p, kKg: k }, row) : 0;
  return { n, p, k, totalHa, value };
}

/**
 * Group card: the active window's own deposit over its event's days, the same
 * day set and paddock-hours gate as the event figure, filtered to that window.
 * The three group-card displays read this one result.
 */
export function homeGroupNpk(event, activeGw, ctx) {
  if (!event || !activeGw) return { nKg: 0, pKg: 0, kKg: 0 };
  const res = depositOverDates({
    event, dates: eventNpkDates(event, ctx, { today: ctx.today }), today: ctx.today, ctx, crossKeep: ctx.crossKeep,
    windowFilter: gw => gw.id === activeGw.id,
    shareFor: eventPaddockHoursShare(event, ctx.paddockWindows),
  });
  return { nKg: res.nKg, pKg: res.pKg, kKg: res.kKg };
}

/** Dollar value at the newest price row; null when there is no price row. */
export function homeNpkValue(kg, ctx) {
  return npkValue(kg, npkPriceRow(ctx.priceRows));
}
