/** Event-level NPK to date (OI-0291 / #597).
 *
 * Reuses the dashboard location-card NPK-1 × presence-days loop, made safe
 * for closed events: every group window is included (no `!dateLeft` filter),
 * and head / weight / rates use `now = gw.dateLeft || event.dateOut || today`.
 * Do not use computeLocationMetrics or NPK-3 acre-share here (those are
 * paddock-column figures, not event totals).
 */
import { getAll } from '../data/store.js';
import { getCalcByName } from '../utils/calc-registry.js';
import { getLiveWindowHeadCount, getLiveWindowAvgWeight, groupDayExcretionRates } from './window-helpers.js';
import { groupWindowPresenceDays } from './partial-day-demand.js';
import { getEventStartDate } from '../features/events/event-start.js';
import { DEFAULT_EXCRETION_RATES } from './excretion-defaults.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { formatMeasure, shortUnit } from '../utils/units.js';
import { fertilizerHover } from './fertilizer-equivalents.js';
import { t } from '../i18n/i18n.js';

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
    for (const gw of gws) {
      const now = gw.dateLeft || event.dateOut || todayStr;
      const liveHead = getLiveWindowHeadCount(gw, { memberships, animals, now });
      const liveAvg = getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now });
      const days = groupWindowPresenceDays(gw, {
        eventStartDate,
        eventDateOut: event.dateOut,
        eventTimeOut: event.timeOut,
        throughDate: todayStr,
      });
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

  let value = null;
  const npk2 = getCalcByName('NPK-2');
  if (npk2) {
    const prices = getAll('npkPriceHistory')
      .sort((a, b) => (b.effectiveDate || '').localeCompare(a.effectiveDate || ''))[0];
    if (prices) {
      value = npk2.fn({
        nKg, pKg, kKg,
        nPricePerKg: prices.nPricePerKg ?? 0,
        pPricePerKg: prices.pPricePerKg ?? 0,
        kPricePerKg: prices.kPricePerKg ?? 0,
      });
    }
  }

  return { nKg, pKg, kKg, value, hasGroups: true };
}

/**
 * Locked card-spacing display parts for the sheet and event-detail NPK line.
 * @param {{ nKg: number, pKg: number, kKg: number, value: number|null }} totals
 * @param {string} unitSys
 * @returns {{ label: string, text: string, line: string, hover: string|null }}
 */
export function formatEventNpkValue(totals, unitSys) {
  const nv = (kg) => formatMeasure(kg, 'npk', { unitSystem: unitSys, unitInHeader: true });
  const unit = shortUnit('npk', unitSys);
  const text = t('event.detailNpkValue', {
    n: nv(totals.nKg), p: nv(totals.pKg), k: nv(totals.kKg), unit,
  });
  const dollar = totals.value != null && Number.isFinite(totals.value)
    ? t('event.detailNpkDollar', { value: Number(totals.value).toFixed(2) })
    : '';
  const label = t('event.detailNpk');
  return {
    label,
    text: text + dollar,
    line: `${label}: ${text}${dollar}`,
    hover: fertilizerHover(totals.pKg, totals.kKg, { unitSystem: unitSys }),
  };
}
