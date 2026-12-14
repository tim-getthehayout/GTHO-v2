/** Event-level NPK to date (OI-0291 / #597): the store wrapper.
 *
 * The figure is the pure NPK-5 core, primitives/npk-deposition.js
 * eventNpkToDate (every group window of the event, one window per group per
 * event-day, the cross-event keep, per-day class rates, the Locations
 * per-local-day presence basis; a day counts only when a paddock window of the
 * event has hours on it). This module reads the store, builds the ctx and the
 * cross-event keep, and adds the dollar value (primitives/prices.js, newest
 * price row, Tim Q1 A). Do not use computeLocationMetrics or NPK-3 here (those
 * are paddock-column figures, not event totals).
 */
import { getAll } from '../data/store.js';
import { crossEventKeepFn } from './primitives/windows.js';
import { eventNpkToDate } from './primitives/npk-deposition.js';
import { npkPriceRow, npkValue } from './primitives/prices.js';
import { eventPaddockAreaHa as paddockAreaHa } from './primitives/area-share.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { formatMeasure, shortUnit } from '../utils/units.js';
import { fertilizerHover } from './fertilizer-equivalents.js';
import { t } from '../i18n/i18n.js';
import { perAreaParenthetical } from '../features/events/rotation-calendar/bale-npk-display.js';

/**
 * Dollar value of N / P / K kg at the newest npkPriceHistory row (prices.npk).
 * Null when there is no price row (the sheet then shows no $ suffix).
 * Shared by the event-level row and the OI-0305 paddock-share row.
 * @param {{ nKg: number, pKg: number, kKg: number }} kg
 * @returns {number|null}
 */
export function eventNpkValue(kg) {
  return npkValue(kg, npkPriceRow(getAll('npkPriceHistory')));
}

/**
 * @param {object} event
 * @param {{ today?: string }} [opts]
 * @returns {{ nKg: number, pKg: number, kKg: number, value: number|null, hasGroups: boolean }}
 */
export function computeEventNpkToDate(event, { today, windowFilter = null } = {}) {
  const todayStr = today || getLocalTodayStr();
  if (!event) return { nKg: 0, pKg: 0, kKg: 0, value: null, hasGroups: false };
  const groupWindows = getAll('eventGroupWindows');
  if (!groupWindows.some(gw => gw.eventId === event.id)) return { nKg: 0, pKg: 0, kKg: 0, value: null, hasGroups: false };
  const paddockWindows = getAll('eventPaddockWindows');
  const ctx = {
    groupWindows,
    paddockWindows,
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'),
  };
  // Group overlap prevention (b): the same group in another overlapping event
  // counts once per instant (latest-joined wins), as in the Locations loop.
  const crossKeep = crossEventKeepFn({ events: getAll('events'), paddockWindows, groupWindows, today: todayStr });
  const { nKg, pKg, kKg } = eventNpkToDate(event, ctx, { today: todayStr, crossKeep, windowFilter });
  return { nKg, pKg, kKg, value: eventNpkValue({ nKg, pKg, kKg }), hasGroups: true };
}

/**
 * OI-0314: the area (ha) an event's per-acre footer figure divides by: each
 * paddock once at its FULL area (Tim card t2234s8900; area.eventPaddockAreaHa
 * with missing 'null'). Null (totals only) when the event has no paddock
 * window or any of its paddocks has no area.
 * @param {string} eventId
 * @returns {number|null}
 */
export function eventPaddockAreaHa(eventId) {
  const windows = getAll('eventPaddockWindows').filter(pw => pw.eventId === eventId);
  return paddockAreaHa(windows, new Map(getAll('locations').map(l => [l.id, l])), { missing: 'null' });
}

/**
 * Locked card-spacing display parts for the sheet and event-detail NPK line.
 * @param {{ nKg: number, pKg: number, kKg: number, value: number|null }} totals
 * @param {string} unitSys
 * @param {{ label?: string, areaHa?: number|null, perAcre?: boolean }} [opts] - OI-0305: override the row label (paddock / whole-event scope).
 *   OI-0314: `areaHa` adds the Locations-list per-acre parenthetical to each of N / P / K
 *   (total / areaHa); absent or not positive → totals only.
 *   `perAcre: true` (event detail footer, Design ruling Dec 12) is the Locations-header
 *   pattern: the totals' unit moves into the label ("NPK (elemental, lb):") and the values
 *   carry no trailing unit, so the unit stays visible on phone and with no area.
 *   Neither option → output unchanged (past-event sheet, dashboard).
 * @returns {{ label: string, text: string, line: string, hover: string|null }}
 */
export function formatEventNpkValue(totals, unitSys, { label: labelOverride, areaHa = null, perAcre = false } = {}) {
  const withArea = Number(areaHa) > 0;
  const nv = (kg) => formatMeasure(kg, 'npk', { unitSystem: unitSys, unitInHeader: true })
    + (withArea ? perAreaParenthetical(kg / Number(areaHa), unitSys) : '');
  const unit = shortUnit('npk', unitSys);
  const parts = { n: nv(totals.nKg), p: nv(totals.pKg), k: nv(totals.kKg), unit };
  const text = perAcre
    ? t('event.detailNpkPerAcreValue', parts)
    : t('event.detailNpkValue', parts);
  const dollar = totals.value != null && Number.isFinite(totals.value)
    ? t('event.detailNpkDollar', { value: Number(totals.value).toFixed(2) })
    : '';
  const label = labelOverride ?? (perAcre ? t('event.detailNpkUnit', { unit }) : t('event.detailNpk'));
  return {
    label,
    text: text + dollar,
    line: `${label}: ${text}${dollar}`,
    hover: fertilizerHover(totals.pKg, totals.kKg, { unitSystem: unitSys }),
  };
}
