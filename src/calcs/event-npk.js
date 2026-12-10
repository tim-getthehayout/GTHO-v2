/** Event-level NPK to date (OI-0291 / #597).
 *
 * Reuses the dashboard location-card NPK-1 × presence-days loop, made safe
 * for closed events: every group window is included (no `!dateLeft` filter),
 * and head / weight / rates use `now = gw.dateLeft || event.dateOut || today`.
 * Do not use computeLocationMetrics or NPK-3 acre-share here (those are
 * paddock-column figures, not event totals).
 *
 * OI-0305 B: one window per group per event-time. When a group has 2+
 * overlapping windows (e.g. a duplicated migration row) the preferred
 * (latest-joined) window counts in full and the others only for the time
 * outside it (`groupWindowKeepFractions`, same rule as the Locations loop).
 */
import { getAll } from '../data/store.js';
import { getCalcByName } from '../utils/calc-registry.js';
import {
  getLiveWindowHeadCount, getLiveWindowAvgWeight, groupDayExcretionRates, groupWindowKeepFractions,
} from './window-helpers.js';
import { groupWindowPresenceDays, groupWindowPresenceSpan } from './partial-day-demand.js';
import { getEventStartDate } from '../features/events/event-start.js';
import { DEFAULT_EXCRETION_RATES } from './excretion-defaults.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { formatMeasure, shortUnit } from '../utils/units.js';
import { fertilizerHover } from './fertilizer-equivalents.js';
import { t } from '../i18n/i18n.js';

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
    const eventStartDate = getEventStartDate(event.id);
    const presenceOpts = {
      eventStartDate,
      eventDateOut: event.dateOut,
      eventTimeOut: event.timeOut,
      throughDate: todayStr,
    };
    const keep = groupWindowKeepFractions(gws, gw => groupWindowPresenceSpan(gw, presenceOpts));
    for (const gw of gws) {
      const now = gw.dateLeft || event.dateOut || todayStr;
      const liveHead = getLiveWindowHeadCount(gw, { memberships, animals, now });
      const liveAvg = getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now });
      const days = groupWindowPresenceDays(gw, presenceOpts) * (keep.get(gw) ?? 1);
      const rates = groupDayExcretionRates(gw, now, ctx, DEFAULT_EXCRETION_RATES);
      const result = npk1.fn({
        headCount: liveHead,
        avgWeightKg: liveAvg,
        days,
        excretionNRate: rates.n,
        excretionPRate: rates.p,
        excretionKRate: rates.k,
      });
      nKg += result.nKg ?? result.n ?? 0;
      pKg += result.pKg ?? result.p ?? 0;
      kKg += result.kKg ?? result.k ?? 0;
    }
  }

  const value = npkDollarValue({ nKg, pKg, kKg });

  return { nKg, pKg, kKg, value, hasGroups: true };
}

/**
 * Locked card-spacing display parts for the sheet and event-detail NPK line.
 * @param {{ nKg: number, pKg: number, kKg: number, value: number|null }} totals
 * @param {string} unitSys
 * @param {{ label?: string }} [opts] - OI-0305: override the row label (paddock / whole-event scope)
 * @returns {{ label: string, text: string, line: string, hover: string|null }}
 */
export function formatEventNpkValue(totals, unitSys, { label: labelOverride } = {}) {
  const nv = (kg) => formatMeasure(kg, 'npk', { unitSystem: unitSys, unitInHeader: true });
  const unit = shortUnit('npk', unitSys);
  const text = t('event.detailNpkValue', {
    n: nv(totals.nKg), p: nv(totals.pKg), k: nv(totals.kKg), unit,
  });
  const dollar = totals.value != null && Number.isFinite(totals.value)
    ? t('event.detailNpkDollar', { value: Number(totals.value).toFixed(2) })
    : '';
  const label = labelOverride ?? t('event.detailNpk');
  return {
    label,
    text: text + dollar,
    line: `${label}: ${text}${dollar}`,
    hover: fertilizerHover(totals.pKg, totals.kKg, { unitSystem: unitSys }),
  };
}
