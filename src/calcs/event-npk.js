/** Event-level NPK to date (OI-0291 / #597).
 *
 * Reuses the dashboard location-card NPK-1 × presence-days loop, made safe
 * for closed events: every group window is included (no `!dateLeft` filter),
 * and head / weight / rates use `now = gw.dateLeft || event.dateOut || today`.
 * Do not use computeLocationMetrics or NPK-3 acre-share here (those are
 * paddock-column figures, not event totals).
 *
 * OI-0305 B: one window per group per event-day (the shared
 * `dedupeGroupWindowsForEventDay` rule, as in the Locations loop). Across
 * events the shared crossEventGroupDayKeep rule applies (latest-joined wins).
 *
 * Brief §3.6 E: presence is counted per local day on the Locations basis
 * (`groupPresenceFractionOnDate`): actual hours when times are recorded, each
 * day ÷ its own length, and an untimed event close uses DEFAULT_UNTIMED_TIME
 * (12:00 noon, Tim card t2166s8658). The old whole-span `groupWindowPresenceDays` basis (untimed
 * close to 23:59) is no longer used here.
 */
import { getAll, getById } from '../data/store.js';
import { getCalcByName } from '../utils/calc-registry.js';
import {
  getLiveWindowHeadCount, getLiveWindowAvgWeight, groupDayExcretionRates,
  eventOpenOn, applyGroupDayKeep,
} from './window-helpers.js';
import {
  deriveEventStartDate, eachDateInclusive, crossEventKeepFn, groupWindowsForEventDay,
} from '../features/events/rotation-calendar/location-metrics.js';
import { groupPresenceFractionOnDate } from './primitives/windows.js';
import { deriveEventCloseTime, eventWindowsOnDate } from './f1-close-allocation.js';
import { openPaddockWindowsOnDate } from './location-type.js';
import { DEFAULT_EXCRETION_RATES } from './excretion-defaults.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { formatMeasure, shortUnit } from '../utils/units.js';
import { fertilizerHover } from './fertilizer-equivalents.js';
import { t } from '../i18n/i18n.js';
import { perAreaParenthetical } from '../features/events/rotation-calendar/bale-npk-display.js';

/**
 * NPK-2 dollar value of N / P / K kg at the latest `npkPriceHistory` row.
 * Null when there is no price row (the sheet then shows no $ suffix).
 * Shared by the event-level row and the OI-0305 paddock-share row.
 * @param {{ nKg: number, pKg: number, kKg: number }} kg
 * @returns {number|null}
 */
export function npkDollarValue({ nKg, pKg, kKg }) {
  const npk2 = getCalcByName('NPK-2');
  if (!npk2) return null;
  const prices = getAll('npkPriceHistory')
    .sort((a, b) => (b.effectiveDate || '').localeCompare(a.effectiveDate || ''))[0];
  if (!prices) return null;
  return npk2.fn({
    nKg, pKg, kKg,
    nPricePerKg: prices.nPricePerKg ?? 0,
    pPricePerKg: prices.pPricePerKg ?? 0,
    kPricePerKg: prices.kPricePerKg ?? 0,
  });
}

/**
 * @param {object} event
 * @param {{ today?: string }} [opts]
 * @returns {{ nKg: number, pKg: number, kKg: number, value: number|null, hasGroups: boolean }}
 */
export function computeEventNpkToDate(event, { today } = {}) {
  const todayStr = today || getLocalTodayStr();
  if (!event) return { nKg: 0, pKg: 0, kKg: 0, value: null, hasGroups: false };

  const gws = getAll('eventGroupWindows').filter(gw => gw.eventId === event.id);
  if (!gws.length) return { nKg: 0, pKg: 0, kKg: 0, value: null, hasGroups: false };

  const memberships = getAll('animalGroupMemberships');
  const animals = getAll('animals');
  const animalClasses = getAll('animalClasses');
  const animalWeightRecords = getAll('animalWeightRecords');
  const ctx = { memberships, animals, animalClasses, animalWeightRecords };

  const npk1 = getCalcByName('NPK-1');
  let nKg = 0, pKg = 0, kKg = 0;
  if (npk1) {
    // Brief §3.6 E: the Locations day basis is the single NPK presence rule.
    // Same per-day loop as the Locations NPK loop (location-metrics.js), summed
    // over the event's whole paddock pool (share 1), so the event figure equals
    // the sum of its paddock rows: per-local-day fraction from the shared
    // `groupPresenceFractionOnDate` (actual hours when times exist, each day ÷
    // its own length across DST), the event close day uses the derived close
    // time or DEFAULT_UNTIMED_TIME, and the §3.4 dedupe runs per day.
    const paddockWindows = getAll('eventPaddockWindows');
    const eventStart = deriveEventStartDate(event.id, { paddockWindows, groupWindows: gws, event }) || event.dateIn;
    // Group overlap prevention (b): the same group in another overlapping event
    // counts once per instant (latest-joined wins), as in the Locations loop.
    const crossKeep = crossEventKeepFn({
      events: getAll('events'), paddockWindows, groupWindows: getAll('eventGroupWindows'), today: todayStr,
    });
    if (eventStart) {
      const decorated = { id: event.id, dateIn: eventStart, dateOut: event.dateOut ?? null };
      const lastDate = event.dateOut && event.dateOut < todayStr ? event.dateOut : todayStr;
      for (const date of eachDateInclusive(eventStart, lastDate)) {
        const isCloseDate = !!(event.dateOut && date === event.dateOut);
        if (!eventOpenOn(decorated, date) && !isCloseDate) continue;
        const closeTime = isCloseDate
          ? deriveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows: gws })
          : undefined;
        const eventOpen = isCloseDate
          ? eventWindowsOnDate(paddockWindows, { eventId: event.id, date, dateOut: event.dateOut, closeTime })
          : openPaddockWindowsOnDate(paddockWindows, { eventId: event.id, date });
        // No open paddock window of the event that day → no paddock row, nothing to sum.
        if (!eventOpen.length) continue;

        const dayGws = groupWindowsForEventDay(gws, event.id, date, isCloseDate, {
          eventDateOut: event.dateOut ?? null, eventTimeOut: event.timeOut ?? null, throughDate: todayStr,
        });
        for (const gw of dayGws) {
          const now = gw.dateLeft || event.dateOut || todayStr;
          const liveHead = getLiveWindowHeadCount(gw, { memberships, animals, now });
          if (!(liveHead > 0)) continue;
          const frac = applyGroupDayKeep(groupPresenceFractionOnDate(gw, date, {
            eventDateOut: event.dateOut,
            eventTimeOut: event.timeOut,
            throughDate: todayStr,
            ...(isCloseDate ? { closeTime } : {}),
          }), crossKeep(gw, date));
          if (!(frac > 0)) continue;
          const liveAvg = getLiveWindowAvgWeight(gw, {
            memberships, animals, animalClasses, animalWeightRecords, now,
          });
          if (!(liveAvg > 0)) continue;
          const rates = groupDayExcretionRates(gw, date, ctx, DEFAULT_EXCRETION_RATES);
          const result = npk1.fn({
            headCount: liveHead,
            avgWeightKg: liveAvg,
            days: frac,
            excretionNRate: rates.n,
            excretionPRate: rates.p,
            excretionKRate: rates.k,
          });
          nKg += result.nKg ?? result.n ?? 0;
          pKg += result.pKg ?? result.p ?? 0;
          kKg += result.kKg ?? result.k ?? 0;
        }
      }
    }
  }

  const value = npkDollarValue({ nKg, pKg, kKg });

  return { nKg, pKg, kKg, value, hasGroups: true };
}

/**
 * OI-0314: the area (ha) an event's per-acre footer figure divides by: the sum
 * of its paddocks' areas, each paddock counted once (Tim card t2234s8900).
 * Always the full paddock area (Design ruling, Dec 12): a strip window never
 * shrinks it, so a single-paddock event matches that paddock's Locations list
 * cell, which divides by the full paddock. Null
 * (totals only, no parenthetical) when the event has no paddock window or any
 * of its paddocks has no area.
 * @param {string} eventId
 * @returns {number|null}
 */
export function eventPaddockAreaHa(eventId) {
  const windows = getAll('eventPaddockWindows').filter(pw => pw.eventId === eventId);
  if (!windows.length) return null;
  const byLocation = new Map();
  for (const pw of windows) {
    const ha = Number(getById('locations', pw.locationId)?.areaHectares);
    if (!Number.isFinite(ha) || ha <= 0) return null;
    byLocation.set(pw.locationId, ha);
  }
  let total = 0;
  for (const ha of byLocation.values()) total += ha;
  return total > 0 ? total : null;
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
