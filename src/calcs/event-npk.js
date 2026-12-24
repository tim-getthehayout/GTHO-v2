/** Event-level NPK to date (OI-0291 / #597): the store wrapper.
 *
 * The pure core lives in src/calcs/event-npk-core.js (computeEventNpkToDateCore, NPK-5).
 * This module reads the store and delegates to the core so browser and connector compute the
 * exact same numbers (parity by construction).
 */
import { getAll } from '../data/store.js';
import { npkPriceRow, npkValue } from './primitives/prices.js';
import { eventPaddockAreaHa as paddockAreaHa } from './primitives/area-share.js';
import { getLocalTodayStr } from '../utils/date-utils.js';
import { formatMeasure, shortUnit } from '../utils/units.js';
import { fertilizerHover } from './fertilizer-equivalents.js';
import { t } from '../i18n/i18n.js';
import { perAreaParenthetical } from '../features/events/rotation-calendar/bale-npk-display.js';
import { computeEventNpkToDateCore } from './event-npk-core.js';

export { computeEventNpkToDateCore };

export function eventNpkValue(kg) {
  return npkValue(kg, npkPriceRow(getAll('npkPriceHistory')));
}

export function computeEventNpkToDate(event, { today, windowFilter = null } = {}) {
  const todayStr = today || getLocalTodayStr();
  if (!event) return { nKg: 0, pKg: 0, kKg: 0, value: null, hasGroups: false };
  return computeEventNpkToDateCore(event, {
    events: getAll('events'),
    groupWindows: getAll('eventGroupWindows'),
    paddockWindows: getAll('eventPaddockWindows'),
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'),
    npkPriceHistory: getAll('npkPriceHistory'),
  }, { today: todayStr, windowFilter });
}

export function eventPaddockAreaHa(eventId) {
  const windows = getAll('eventPaddockWindows').filter((pw) => pw.eventId === eventId);
  return paddockAreaHa(windows, new Map(getAll('locations').map((l) => [l.id, l])), { missing: 'null' });
}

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
