/**
 * @file #533 Part C (UX §23.8): the map "Bale-grazed" layer, picker value `bale_fed`. MAP-2 for the map
 * window, the flat purple style, the legend model and the popup lines. Pure of Leaflet: `index.js` applies
 * the styles. A record of where bales were fed (100% stored feed windows); it never touches MAP-1, the
 * green heat or the tan top 10.
 */
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { formatPerArea, shortUnit } from '../../utils/units.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { inMetricsPass, memoByStoreVersion } from '../../calcs/metrics-memo.js';
import { homeDmiCtxFromStore } from '../dashboard/home-dmi.js';
import { computeBaleGrazedAll } from '../../calcs/bale-grazed.js';
import { computeBaleNpk } from '../../calcs/bale-npk.js';
import { baleFedNpkPopupLine } from '../events/rotation-calendar/bale-npk-display.js';
import { NO_DATA_STROKE } from '../../calcs/map-heat.js';

/** UX §23.8 colours: `--color-purple-base` fill, `--color-purple-dark` outline. */
export const BALE_FED_FILL = '#534AB7';
export const BALE_FED_STROKE = '#3C3489';
/** Same fill opacity as the other heat layers. */
const FILL_OPACITY = 0.75;
const OUTLINE_STYLE = { color: NO_DATA_STROKE, weight: 2, fill: false, fillOpacity: 0 };

const isIso = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

/**
 * MAP-2 for the map: store rows at this store version, cached per window + day (as MAP-1 is).
 * @param {object[]} locations the non-archived locations the map draws
 * @param {{ start: string, end: string }} range the shared map range
 * @returns {{ emptyRange: boolean, byLocation: Map<string, object> }}
 */
export function computeBaleFedForMap(locations, range, today = getLocalTodayStr()) {
  const empty = !isIso(range.start) || !isIso(range.end) || range.end < range.start;
  if (empty) return { emptyRange: true, byLocation: new Map() };
  return memoByStoreVersion(`map-bale-fed|${range.start}|${range.end}|${today}`, () => inMetricsPass(() => {
    const ctx = homeDmiCtxFromStore();
    const all = computeBaleGrazedAll(locations, {
      ...ctx, locations: getAll('locations'), windowStart: range.start, windowEnd: range.end, today,
    });
    return { emptyRange: false, byLocation: all.byLocation };
  }));
}

/**
 * Leaflet path options for one paddock: purple fill + dark outline where `baleDays > 0`, else outline only
 * (eligible with none, ineligible, or an empty range). No "no data" state.
 * @param {object|null} row MAP-2 row for the location
 * @param {{ emptyRange?: boolean }} [heat]
 */

/** MAP-3 for one paddock, computed when its popup opens, cached by store + range + day. */
export function computeBaleNpkForMapPopup(location, range, today = getLocalTodayStr()) {
  if (!location?.id || !isIso(range?.start) || !isIso(range?.end) || range.end < range.start) return null;
  return memoByStoreVersion(`map-bale-npk|${location.id}|${range.start}|${range.end}|${today}`, () => inMetricsPass(() => {
    const ctx = homeDmiCtxFromStore();
    return computeBaleNpk(location, {
      ...ctx, locations: ctx.locations || getAll('locations'), windowStart: range.start, windowEnd: range.end, today,
    });
  }));
}

export function baleFedStyle(row, heat = {}) {
  if (heat.emptyRange || !row?.eligible || !(row.baleDays > 0)) return { ...OUTLINE_STYLE };
  return { color: BALE_FED_STROKE, weight: 2, fillColor: BALE_FED_FILL, fillOpacity: FILL_OPACITY };
}

/** "Hay fed" value in the user's unit, "lb DM/ac" or "kg DM/ha"; "—" when `hayDmPerHa` is null. */
export function hayFedValueText(hayDmPerHa, unitSystem = getUnitSystem()) {
  if (hayDmPerHa == null || !Number.isFinite(Number(hayDmPerHa))) return '—';
  const number = formatPerArea(hayDmPerHa, 'weight', { unitSystem, decimals: 0, unitInHeader: true });
  const unit = shortUnit('weight', unitSystem, { perArea: true }).replace('/', ' DM/');
  return `${number} ${unit}`;
}

/**
 * The lines the Bale-grazed popup adds under name and acres (UX §23.8). Empty for an ineligible location,
 * which keeps the Normal popup. The hay line is omitted when `baleDays` is 0.
 * @param {object|null} row MAP-2 row
 */
export function baleFedPopupLines(row, unitSystem = getUnitSystem(), npkRow = null) {
  if (!row?.eligible) return [];
  // Repo i18n convention: `key` is the plural, `${key}One` the singular ("1 day" / "N days").
  const lines = [t(row.baleDays === 1 ? 'map.baleFed.popupDaysOne' : 'map.baleFed.popupDays', { n: row.baleDays })];
  if (!(row.baleDays > 0)) return lines;
  let hay = t('map.baleFed.popupHay', { value: hayFedValueText(row.hayDmPerHa, unitSystem) });
  if (row.hayLeftOutDays > 0 && row.hayDays > 0) {
    hay += ` ${t('map.baleFed.popupCounted', { h: row.hayDays, n: row.baleDays })}`;
  }
  lines.push(hay);
  const npkSource = npkRow || (row && Object.prototype.hasOwnProperty.call(row, 'nKg') ? row : null);
  const npkLine = npkSource ? baleFedNpkPopupLine(npkSource, unitSystem) : null;
  if (npkLine) lines.push(npkLine);
  if (row.feedCheckNeeded) lines.push(t('map.baleFed.feedCheckNeeded'));
  return lines;
}

/**
 * Legend model: a purple swatch, an outline swatch and a short caption.
 * @returns {{ items: Array<{ color?: string, outline?: boolean, label: string }>, caption: string }}
 */
export function baleFedLegendModel(heat) {
  if (!heat || heat.emptyRange) return { items: [], caption: '' };
  return {
    items: [
      { color: BALE_FED_FILL, label: t('map.baleFed.legendFed') },
      { outline: true, label: t('map.baleFed.legendNone') },
    ],
    caption: t('map.baleFed.caption'),
  };
}
