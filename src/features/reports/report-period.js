/**
 * @file Shared period bar for Reports (Period A).
 * Today is passed in from the farm clock.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getActiveFarmId, getOperation } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { farmZone, farmToday } from '../../calcs/primitives/time.js';
import { farmSeasonWindow } from '../../calcs/farm-season.js';
import { hayHarvestedSeason, stepHayHarvestedSeason } from '../../calcs/hay-harvested.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Long farm date from a YYYY-MM-DD string. No Date object, so the zone cannot shift the day. */
export function formatFarmDate(iso) {
  if (!ISO.test(iso || '')) return '—';
  const [year, month, day] = iso.split('-');
  const name = MONTHS[Number(month) - 1];
  if (!name) return '—';
  return `${name} ${Number(day)}, ${year}`;
}

/** Farm clock, season settings, name and unit system for a report page. */
export function readReportFarm() {
  const operation = getOperation();
  const tz = farmZone(operation).tz;
  const today = farmToday(tz);
  const farmSettings = (getAll('farmSettings') || [])[0] ?? null;
  const farms = getAll('farms') || [];
  const activeId = getActiveFarmId();
  const active = activeId ? farms.find((farm) => farm.id === activeId) : null;
  const farmName = (active || farms[0])?.name || '';
  const unitSystem = getUnitSystem();
  return { operation, tz, today, farmSettings, farmName, unitSystem };
}

function hashText(hash) {
  if (hash == null) return typeof window !== 'undefined' ? (window.location.hash || '') : '';
  return String(hash);
}

/** `?start=` and `?end=` from a hash. Invalid dates come back null. */
export function readPeriodFromHash(hash) {
  const raw = hashText(hash);
  const q = raw.indexOf('?');
  const params = new URLSearchParams(q < 0 ? '' : raw.slice(q + 1));
  const start = params.get('start');
  const end = params.get('end');
  return {
    start: ISO.test(start || '') ? start : null,
    end: ISO.test(end || '') ? end : null,
    hasStart: params.has('start'),
    hasEnd: params.has('end'),
  };
}

function earlier(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return a < b ? a : b;
}

/**
 * Resolve the period a report should compute.
 * Missing or malformed query falls back to the farm season, or to All when allowAll.
 * A complete range with end before start is invalid and computes nothing.
 * @returns {{ mode: 'all'|'season'|'custom', start: string|null, end: string|null, invalid: boolean, countedThrough: string|null, clipped: boolean, today: string }}
 */
export function resolveReportPeriod({ today, farmSettings = null, hash, allowAll = false } = {}) {
  const query = readPeriodFromHash(hash);
  if (query.start && query.end && query.end < query.start) {
    return {
      mode: 'custom',
      start: query.start,
      end: query.end,
      invalid: true,
      countedThrough: null,
      clipped: false,
      today,
    };
  }
  if (query.start && query.end) {
    const countedThrough = earlier(query.end, today);
    return {
      mode: 'custom',
      start: query.start,
      end: query.end,
      invalid: false,
      countedThrough,
      clipped: query.end > today,
      today,
    };
  }
  if (allowAll && !query.hasStart && !query.hasEnd) {
    return {
      mode: 'all',
      start: null,
      end: null,
      invalid: false,
      countedThrough: null,
      clipped: false,
      today,
    };
  }
  const season = farmSeasonWindow(today, farmSettings);
  const countedThrough = earlier(season.end, today);
  return {
    mode: 'season',
    start: season.start,
    end: season.end,
    invalid: false,
    countedThrough,
    clipped: season.end > today,
    today,
  };
}

function hashPath() {
  const raw = window.location.hash || '#/reports';
  const q = raw.indexOf('?');
  return q < 0 ? raw : raw.slice(0, q);
}

/** Replace the query without pushing a history entry, so Back still leaves the report. */
export function writePeriodHash({ start, end, clear = false } = {}) {
  const path = hashPath();
  const next = clear || !start || !end ? path : `${path}?start=${start}&end=${end}`;
  if ((window.location.hash || '') === next) return;
  const base = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(window.history.state, '', `${base}${next}`);
}

function periodFromFallback(fallbackPeriod, today) {
  if (!fallbackPeriod?.start || !fallbackPeriod?.end) return null;
  const invalid = fallbackPeriod.end < fallbackPeriod.start;
  return {
    mode: 'custom',
    start: fallbackPeriod.start,
    end: fallbackPeriod.end,
    invalid,
    countedThrough: invalid ? null : earlier(fallbackPeriod.end, today),
    clipped: fallbackPeriod.end > today,
    today,
  };
}

function paint(bar, options) {
  const { today, farmSettings, allowAll, onChange, fallbackPeriod } = options;
  clear(bar);
  const query = readPeriodFromHash(window.location.hash);
  const hashPeriod = resolveReportPeriod({
    today, farmSettings, hash: window.location.hash, allowAll,
  });
  // A fallback is in memory only. It shows until the farmer writes a range.
  const period = (query.start && query.end)
    ? hashPeriod
    : (periodFromFallback(fallbackPeriod, today) || hashPeriod);

  const commit = (which, value) => {
    if (!ISO.test(value || '')) return;
    const season = farmSeasonWindow(today, farmSettings);
    const start = which === 'start' ? value : (period.start || season.start);
    const end = which === 'end' ? value : (period.end || season.end);
    writePeriodHash({ start, end });
    paint(bar, options);
    if (onChange) onChange(resolveReportPeriod({ today, farmSettings, hash: window.location.hash, allowAll }));
  };

  const step = (delta) => {
    const anchorOn = period.mode === 'all' || !period.start ? today : period.start;
    const season = hayHarvestedSeason(anchorOn, farmSettings);
    const next = stepHayHarvestedSeason(season, delta, farmSettings);
    writePeriodHash({ start: next.start, end: next.end });
    paint(bar, options);
    if (onChange) onChange(resolveReportPeriod({ today, farmSettings, hash: window.location.hash, allowAll }));
  };

  const startInput = el('input', {
    type: 'date',
    className: 'reports-period-input',
    'data-testid': 'reports-period-start',
    'aria-label': t('reports.periodStart'),
    onChange: (event) => commit('start', event.target.value),
  });
  startInput.value = period.start || '';
  const endInput = el('input', {
    type: 'date',
    className: 'reports-period-input',
    'data-testid': 'reports-period-end',
    'aria-label': t('reports.periodEnd'),
    onChange: (event) => commit('end', event.target.value),
  });
  endInput.value = period.end || '';
  bar.appendChild(el('label', { className: 'reports-period-label' }, [t('reports.periodStart'), startInput]));
  bar.appendChild(el('label', { className: 'reports-period-label' }, [t('reports.periodEnd'), endInput]));
  bar.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    'data-testid': 'reports-period-prev',
    onClick: () => step(-1),
  }, [t('reports.periodPrev')]));
  bar.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    'data-testid': 'reports-period-next',
    onClick: () => step(1),
  }, [t('reports.periodNext')]));
  bar.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    'data-testid': 'reports-period-this-season',
    onClick: () => {
      const season = farmSeasonWindow(today, farmSettings);
      writePeriodHash({ start: season.start, end: season.end });
      paint(bar, options);
      if (onChange) onChange(resolveReportPeriod({ today, farmSettings, hash: window.location.hash, allowAll }));
    },
  }, [t('reports.periodThisSeason')]));
  if (allowAll) {
    bar.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      'data-testid': 'reports-period-all',
      onClick: () => {
        writePeriodHash({ clear: true });
        paint(bar, options);
        if (onChange) onChange(resolveReportPeriod({ today, farmSettings, hash: window.location.hash, allowAll }));
      },
    }, [t('reports.periodAll')]));
  }
  if (period.invalid) {
    bar.appendChild(el('p', {
      className: 'reports-note',
      'data-testid': 'reports-period-empty',
    }, [t('reports.periodEmpty')]));
  } else if (period.clipped && period.countedThrough) {
    bar.appendChild(el('p', {
      className: 'reports-note',
      'data-testid': 'reports-period-clipped',
    }, [t('reports.periodClipped', { date: formatFarmDate(period.countedThrough) })]));
  }
  if (period.mode === 'all') {
    bar.appendChild(el('p', {
      className: 'reports-note',
      'data-testid': 'reports-period-all-note',
    }, [t('reports.periodAllNote')]));
  }
}

/**
 * Mount the period bar. Does not call onChange until the farmer changes a control.
 * @param {HTMLElement} parent
 * `fallbackPeriod` is shown when the URL has no complete range. It is not written
 * to the URL. Existing reports omit it and keep the farm-season default.
 * @param {{ today: string, farmSettings?: object|null, allowAll?: boolean, onChange?: Function, fallbackPeriod?: { start: string, end: string }|null }} options
 */
export function mountReportPeriod(parent, options) {
  const bar = el('div', { className: 'reports-period', 'data-testid': 'reports-period' });
  parent.appendChild(bar);
  paint(bar, options);
  return bar;
}
