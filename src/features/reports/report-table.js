/**
 * @file Shared report table, status flags and CSV button.
 * A flag always pairs an icon with text. Color is extra.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { toCsv, downloadCsv } from '../../utils/csv.js';
import { formatMeasure, formatPerArea } from '../../utils/units-core.js';
import { toDisplayValue } from '../settings/unit-convert.js';

const MARKS = {
  known: { icon: '\u2713', labelKey: 'reports.statusKnown' },
  noData: { icon: '\u2013', labelKey: 'reports.statusNoData' },
  noAcreage: { icon: '\u25A1', labelKey: 'reports.statusNoAcreage' },
  notEligible: { icon: '\u25B3', labelKey: 'reports.statusNotEligible' },
  archived: { icon: '\u25A0', labelKey: 'reports.statusArchived' },
  partial: { icon: '\u00BD', labelKey: 'reports.flagPartial' },
  hayUnknown: { icon: '?', labelKey: 'reports.flagHayUnknown' },
  feedCheckNeeded: { icon: '!', labelKey: 'reports.flagFeedCheck' },
  estimatedWeight: { icon: '\u2248', labelKey: 'reports.flagEstimatedWeight' },
  unknown: { icon: '\u2013', labelKey: 'reports.statusUnknown' },
};

/** Status or flag chip: icon plus text label. */
export function statusBadge(kind) {
  const mark = MARKS[kind] || MARKS.unknown;
  return el('span', { className: `reports-flag reports-flag-${kind || 'unknown'}` }, [
    el('span', { className: 'reports-flag-icon', 'aria-hidden': 'true' }, [mark.icon]),
    el('span', { className: 'reports-flag-label' }, [t(mark.labelKey)]),
  ]);
}

/** Yes shows the named flag. No shows an open circle and the word No. */
export function yesNoBadge(on, kind) {
  if (!on) {
    return el('span', { className: 'reports-flag reports-flag-no' }, [
      el('span', { className: 'reports-flag-icon', 'aria-hidden': 'true' }, ['\u25CB']),
      el('span', { className: 'reports-flag-label' }, [t('reports.flagNo')]),
    ]);
  }
  return statusBadge(kind);
}

export function csvExportButton({ filename, columns, rows }) {
  return el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    'data-testid': 'reports-csv-export',
    onClick: () => downloadCsv(filename, toCsv(columns, rows)),
  }, [t('reports.exportCsv')]);
}

function isEmptySortValue(value) {
  return value == null || value === '' || (typeof value === 'number' && Number.isNaN(value));
}

/** Nulls sort last. Numbers compare as numbers. */
export function sortRows(rows, columns, sort) {
  const col = (columns || []).find((item) => item.key === sort?.key);
  const list = (rows || []).slice();
  if (!col) return list;
  const dir = sort.dir === 'desc' ? -1 : 1;
  list.sort((a, b) => {
    const av = col.sortValue ? col.sortValue(a) : a?.[col.key];
    const bv = col.sortValue ? col.sortValue(b) : b?.[col.key];
    const aEmpty = isEmptySortValue(av);
    const bEmpty = isEmptySortValue(bv);
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
    return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * dir;
  });
  return list;
}

export function toggleSort(sort, key) {
  if (sort?.key === key) return { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: 'asc' };
}

/** Show a text hint while the report table is wider than its scroller, and drop listeners when it leaves the page. */
function watchTableScroll(wrap) {
  let hint = null;
  let ro = null;
  let mo = null;
  let wasConnected = wrap.isConnected;
  const overflows = () => wrap.scrollWidth > wrap.clientWidth + 1;
  const place = () => {
    if (wrap.isConnected) wasConnected = true;
    const show = wrap.isConnected && overflows();
    if (show && !hint) {
      hint = el('p', {
        className: 'reports-note reports-table-scroll-hint',
        'data-testid': 'reports-table-scroll-hint',
      }, [t('reports.tableScrollHint')]);
      wrap.parentNode.insertBefore(hint, wrap);
    } else if (!show && hint) {
      hint.remove();
      hint = null;
    }
  };
  const detach = () => {
    window.removeEventListener('resize', onResize);
    if (ro) ro.disconnect();
    if (mo) mo.disconnect();
    ro = null;
    mo = null;
  };
  function onResize() {
    if (wrap.isConnected) {
      wasConnected = true;
      place();
      return;
    }
    if (wasConnected) detach();
  }
  window.addEventListener('resize', onResize);
  const RO = globalThis.ResizeObserver;
  if (typeof RO === 'function') {
    ro = new RO(() => onResize());
    ro.observe(wrap);
  }
  const MO = globalThis.MutationObserver;
  if (typeof MO === 'function' && wrap.parentNode) {
    mo = new MO(() => {
      if (wrap.isConnected) wasConnected = true;
      else if (wasConnected) detach();
    });
    mo.observe(wrap.parentNode, { childList: true });
  }
  const fontsReady = document.fonts && document.fonts.ready;
  if (fontsReady && typeof fontsReady.then === 'function') {
    fontsReady.then(() => {
      if (wrap.isConnected) place();
    });
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (wrap.isConnected) place();
    });
  }
  place();
}

/**
 * @param {HTMLElement} parent
 * @param {{ columns: object[], rows: object[], sort: {key: string, dir: string}, onSort: Function }} spec
 */
export function renderSortableTable(parent, { columns, rows, sort, onSort, testId, tableTestId }) {
  const sorted = sortRows(rows, columns, sort);
  const wrap = el('div', {
    className: 'reports-table-scroll',
    tabindex: '0',
    'aria-label': t('reports.tableScrollLabel'),
    ...(testId ? { 'data-testid': testId } : {}),
  });
  const table = el('table', {
    className: 'reports-table',
    ...(tableTestId ? { 'data-testid': tableTestId } : {}),
  });
  const headRow = el('tr');
  for (const col of columns) {
    const active = sort?.key === col.key;
    const aria = !active ? 'none' : (sort.dir === 'asc' ? 'ascending' : 'descending');
    const mark = !active ? '' : (sort.dir === 'asc' ? ' \u25B2' : ' \u25BC');
    headRow.appendChild(el('th', {
      scope: 'col',
      tabindex: '0',
      'data-testid': col.testId || `reports-sort-${col.key}`,
      'aria-sort': aria,
      ...(col.title ? { title: col.title } : {}),
      onClick: () => onSort(col.key),
      onKeydown: (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onSort(col.key);
      },
    }, [
      col.header,
      el('span', { className: 'reports-sort-ind', 'aria-hidden': 'true' }, [mark]),
    ]));
  }
  table.appendChild(el('thead', {}, [headRow]));
  const body = el('tbody');
  for (const row of sorted) {
    const tr = el('tr', row.batchId ? { 'data-testid': `reports-stored-inv-row-${row.batchId}` } : {});
    for (const col of columns) {
      const td = el('td');
      const rendered = col.cell ? col.cell(row) : row?.[col.key];
      if (rendered instanceof Node) td.appendChild(rendered);
      else td.appendChild(document.createTextNode(rendered == null || rendered === '' ? '\u2014' : String(rendered)));
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  table.appendChild(body);
  wrap.appendChild(table);
  parent.appendChild(wrap);
  watchTableScroll(wrap);
  return sorted;
}

/** Canonical metric value as a display number, or null when unknown. No thousands separators. */
export function metricNumber(value, unitSystem, family = 'weight') {
  if (value == null || !Number.isFinite(Number(value))) return null;
  const n = Number(value);
  if (unitSystem !== 'imperial') return n;
  if (family === 'area') return toDisplayValue(n, { measureType: 'area' }, unitSystem);
  if (family === 'perArea') {
    return toDisplayValue(n, { measureType: 'weight' }, unitSystem) / toDisplayValue(1, { measureType: 'area' }, unitSystem);
  }
  return toDisplayValue(n, { measureType: 'weight' }, unitSystem);
}

/** Screen number. The column header carries the unit. Unknown is an em dash. */
export function metricText(value, unitSystem, family = 'weight') {
  if (family === 'perArea') return formatPerArea(value, 'weight', { unitSystem, unitInHeader: true });
  if (family === 'area') return formatMeasure(value, 'area', { unitSystem, unitInHeader: true });
  return formatMeasure(value, 'weight', { unitSystem, unitInHeader: true });
}
