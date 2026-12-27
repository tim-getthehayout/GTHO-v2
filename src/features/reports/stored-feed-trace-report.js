/**
 * @file Reports → Stored feed trace. Default period is All.
 * One screen row per delivery, with the batch columns repeated.
 * A batch with no delivery in view stays, marked No deliveries.
 * Supplier is included only when supplierReleased is true.
 * Pool carry and pool removal are not given to a batch.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import {
  computeStoredFeedTrace, FEED_TRACE_POOL_NOTE, traceLines,
} from '../../calcs/stored-feed-trace-report.js';
import { withZone } from '../../calcs/primitives/time.js';
import { feedQuantityLabel, feedUnitLabel } from '../../utils/feed-units.js';
import { unitLabel } from '../../utils/units-core.js';
import { csvFilename } from '../../utils/csv.js';
import { eventDisplayNameFrom } from '../events/event-display-name.js';
import {
  csvExportButton, metricNumber, metricText, renderSortableTable, sortRows, toggleSort,
} from './report-table.js';
import { formatFarmDate, mountReportPeriod, readReportFarm, resolveReportPeriod } from './report-period.js';
import { isBatchSupplierReleased, isCertificationCaptureReleased, isCertificationRecordsReleased } from '../../data/schema-release.js';
import { attachmentCountCsvColumn, attachmentCountScreenColumn, attachmentCountValue } from './cert-records.js';
import { batchNumberById } from './cert-phase1.js';
import { appendBatchCertScreenColumns, batchCertCsvColumns, batchCertCsvValues } from './cert-columns.js';

const SOURCE_KEY = {
  purchase: 'reports.sourcePurchase',
  harvest: 'reports.sourceHarvest',
  opening: 'reports.sourceOpening',
  transfer: 'reports.sourceTransfer',
  'returned-feed': 'reports.sourceReturned',
};

function sourceLabel(source) {
  const key = SOURCE_KEY[source];
  return key ? t(key) : t('reports.groupOther');
}

function placeLabel(name) {
  return name || t('reports.storedInvUnassigned');
}

function noGroupBadge() {
  return el('span', { className: 'reports-flag reports-flag-no' }, [
    el('span', { className: 'reports-flag-icon', 'aria-hidden': 'true' }, ['\u25CB']),
    el('span', { className: 'reports-flag-label' }, [t('reports.noGroup')]),
  ]);
}

function groupsText(row) {
  if (row.noDeliveries) return '';
  const names = (row.groups || []).map((group) => group.name).filter(Boolean);
  if (!names.length) return t('reports.noGroup');
  return names.join(', ');
}

function groupsCell(row) {
  if (row.noDeliveries) return '\u2014';
  const names = (row.groups || []).map((group) => group.name).filter(Boolean);
  if (!names.length) return noGroupBadge();
  return names.join(', ');
}

function presentLines(lines) {
  const windows = getAll('eventPaddockWindows') || [];
  const locations = getAll('locations') || [];
  const nameOf = (id) => locations.find((loc) => loc && loc.id === id)?.name;
  return (lines || []).map((line) => ({
    ...line,
    eventLabel: line.noDeliveries
      ? ''
      : (line.eventName || (line.eventId ? eventDisplayNameFrom(line.eventId, windows, nameOf) : '')),
  }));
}

function batchNumbers() {
  return batchNumberById(getAll('batches') || []);
}

function columnsFor(unitSystem, supplierReleased, certReleased, certRecordsReleased = false) {
  const weight = unitLabel('weight', unitSystem);
  const numbers = batchNumbers();
  const cols = [
    {
      key: 'batch',
      header: t('reports.colBatch'),
      sortValue: (row) => `${row.name || ''}\u0000${row.batchId || ''}\u0000${row.deliveryDate || ''}\u0000${row.deliveryTime || ''}`,
      cell: (row) => el('span', {
        'data-testid': `reports-feed-trace-row-${row.deliveryId || row.batchId}`,
      }, [row.name || '\u2014']),
    },
    {
      key: 'batchNumber',
      header: t('reports.colBatchNumber'),
      sortValue: (row) => numbers.get(row.batchId) || '',
      cell: (row) => numbers.get(row.batchId) || '\u2014',
    },
    {
      key: 'feedType',
      header: t('reports.colFeedType'),
      sortValue: (row) => row.feedTypeName || '',
      cell: (row) => row.feedTypeName || '\u2014',
    },
    {
      key: 'source',
      header: t('reports.colSource'),
      sortValue: (row) => sourceLabel(row.source),
      cell: (row) => sourceLabel(row.source),
    },
  ];
  if (supplierReleased) {
    cols.push({
      key: 'supplier',
      header: t('reports.colSupplier'),
      sortValue: (row) => row.supplier || '',
      cell: (row) => row.supplier || '\u2014',
    });
  }
  cols.push(
    {
      key: 'sourceField',
      header: t('reports.colSourceField'),
      sortValue: (row) => row.sourceFieldName || '',
      cell: (row) => (row.source === 'harvest' ? (row.sourceFieldName || '\u2014') : '\u2014'),
    },
    {
      key: 'original',
      header: t('reports.colOriginal'),
      sortValue: (row) => row.originalQty,
      cell: (row) => (row.originalQty == null ? '\u2014' : feedQuantityLabel(row.originalQty, row.unit)),
    },
    {
      key: 'onHand',
      header: t('reports.colOnHand'),
      sortValue: (row) => row.onHandQty,
      cell: (row) => (row.onHandQty == null ? '\u2014' : feedQuantityLabel(row.onHandQty, row.unit)),
    },
    {
      key: 'onHandDm',
      header: t('reports.colOnHandDm', { unit: weight }),
      sortValue: (row) => row.onHandDmKg,
      cell: (row) => metricText(row.onHandDmKg, unitSystem),
    },
    {
      key: 'storage',
      header: t('reports.colStorage'),
      sortValue: (row) => row.locationName || '',
      cell: (row) => placeLabel(row.locationName),
    },
    {
      key: 'batchDate',
      header: t('reports.colDate'),
      sortValue: (row) => row.date || '',
      cell: (row) => formatFarmDate(row.date),
    },
    {
      key: 'deliveryDate',
      header: t('reports.colDeliveryDate'),
      sortValue: (row) => row.deliveryDate || '',
      cell: (row) => (row.noDeliveries ? t('reports.feedTraceNoDeliveries') : formatFarmDate(row.deliveryDate)),
    },
    {
      key: 'time',
      header: t('reports.colTime'),
      sortValue: (row) => row.deliveryTime || '',
      cell: (row) => row.deliveryTime || '\u2014',
    },
    {
      key: 'event',
      header: t('reports.colEvent'),
      sortValue: (row) => row.eventLabel || '',
      cell: (row) => row.eventLabel || '\u2014',
    },
    {
      key: 'deliveryLocation',
      header: t('reports.colDeliveryLocation'),
      sortValue: (row) => row.deliveryLocationName || '',
      cell: (row) => row.deliveryLocationName || '\u2014',
    },
    {
      key: 'cameFrom',
      header: t('reports.colCameFrom'),
      sortValue: (row) => row.sourceLocationName || '',
      cell: (row) => (row.sourceLocationId ? (row.sourceLocationName || '\u2014') : '\u2014'),
    },
    {
      key: 'amount',
      header: t('reports.colAmount'),
      sortValue: (row) => row.quantity,
      cell: (row) => (row.quantity == null ? '\u2014' : feedQuantityLabel(row.quantity, row.unit)),
    },
    {
      key: 'groups',
      header: t('reports.colGroupsThere'),
      sortValue: (row) => groupsText(row),
      cell: (row) => groupsCell(row),
    },
  );
  if (certReleased) appendBatchCertScreenColumns(cols);
  if (certRecordsReleased) cols.push(attachmentCountScreenColumn('batch', (row) => row.batchId));
  return cols;
}

/** One CSV row per delivery, batch columns repeated. A batch with none keeps one row. */
export function storedFeedTraceCsvModel(result, unitSystem, lines) {
  const weight = unitLabel('weight', unitSystem);
  const released = result?.supplierReleased === true;
  const certReleased = result?.certReleased === true;
  const certRecordsReleased = result?.certRecordsReleased === true;
  const numbers = batchNumbers();
  const columns = [
    { key: 'name', header: 'Batch', type: 'text' },
    { key: 'batchNumber', header: 'Batch #', type: 'text' },
    { key: 'feedType', header: 'Feed type', type: 'text' },
    { key: 'source', header: 'Source', type: 'text' },
  ];
  if (released) columns.push({ key: 'supplier', header: 'Supplier', type: 'text' });
  columns.push(
    { key: 'sourceField', header: 'Source field', type: 'text' },
    { key: 'originalQty', header: 'Original amount', type: 'number' },
    { key: 'originalUnit', header: 'Original unit', type: 'text' },
    { key: 'onHandQty', header: 'On hand', type: 'number' },
    { key: 'onHandUnit', header: 'On hand unit', type: 'text' },
    { key: 'onHandDm', header: `On hand DM (${weight})`, type: 'number' },
    { key: 'storage', header: 'Storage location', type: 'text' },
    { key: 'batchDate', header: 'Date', type: 'date' },
    { key: 'deliveryDate', header: 'Delivery date', type: 'date' },
    { key: 'time', header: 'Time', type: 'text' },
    { key: 'event', header: 'Event', type: 'text' },
    { key: 'deliveryLocation', header: 'Delivery location', type: 'text' },
    { key: 'cameFrom', header: 'Came from storage', type: 'text' },
    { key: 'amount', header: 'Amount', type: 'number' },
    { key: 'amountUnit', header: 'Amount unit', type: 'text' },
    { key: 'groups', header: 'Groups there', type: 'text' },
    { key: 'note', header: 'Note', type: 'text' },
  );
  if (certReleased) columns.push(...batchCertCsvColumns());
  if (certRecordsReleased) columns.push(attachmentCountCsvColumn());
  const source = lines || presentLines(traceLines(result));
  const rows = source.map((row) => {
    const out = {
      name: row.name || '',
      batchNumber: numbers.get(row.batchId) || '',
      feedType: row.feedTypeName || '',
      source: sourceLabel(row.source),
      sourceField: row.source === 'harvest' ? (row.sourceFieldName || '') : '',
      originalQty: row.originalQty,
      originalUnit: feedUnitLabel(row.unit, row.originalQty),
      onHandQty: row.onHandQty,
      onHandUnit: feedUnitLabel(row.unit, row.onHandQty),
      onHandDm: metricNumber(row.onHandDmKg, unitSystem),
      storage: row.locationName || '',
      batchDate: row.date || '',
      deliveryDate: row.noDeliveries ? '' : (row.deliveryDate || ''),
      time: row.deliveryTime || '',
      event: row.eventLabel || row.eventName || '',
      deliveryLocation: row.deliveryLocationName || '',
      cameFrom: row.sourceLocationId ? (row.sourceLocationName || '') : '',
      amount: row.noDeliveries ? null : row.quantity,
      amountUnit: row.quantity == null ? '' : feedUnitLabel(row.unit, row.quantity),
      groups: groupsText(row),
      note: row.noDeliveries ? t('reports.feedTraceNoDeliveries') : '',
    };
    if (released) out.supplier = row.supplier || '';
    if (certReleased) Object.assign(out, batchCertCsvValues((getAll('batches') || []).find((batch) => batch.id === row.batchId)));
    if (certRecordsReleased) out.attachments = attachmentCountValue('batch', row.batchId);
    return out;
  });
  return { columns, rows };
}

export function renderStoredFeedTraceReport({
  supplierReleased = isBatchSupplierReleased(),
  certReleased = isCertificationCaptureReleased(),
  certRecordsReleased = isCertificationRecordsReleased(),
} = {}) {
  const root = el('div', { className: 'reports-feed-trace', 'data-testid': 'reports-feed-trace' });
  const periodHost = el('div');
  const content = el('div');
  root.appendChild(el('h3', { className: 'reports-title' }, [t('reports.tabStoredFeedTrace')]));
  root.appendChild(periodHost);
  root.appendChild(content);

  let includeArchived = false;
  let sort = { key: 'batch', dir: 'asc' };
  const farm = readReportFarm();

  const draw = () => {
    clear(content);
    const period = resolveReportPeriod({
      today: farm.today,
      farmSettings: farm.farmSettings,
      hash: window.location.hash,
      allowAll: true,
    });
    content.appendChild(el('label', { className: 'reports-check' }, [
      el('input', {
        type: 'checkbox',
        'data-testid': 'reports-feed-trace-show-archived',
        checked: includeArchived,
        onChange: (event) => {
          includeArchived = !!event.target.checked;
          draw();
        },
      }),
      t('reports.storedInvShowArchived'),
    ]));

    const blocked = period.invalid || (period.mode !== 'all' && period.countedThrough && period.start && period.countedThrough < period.start);
    const result = blocked
      ? {
        supplierReleased: supplierReleased === true,
        emptyRange: true,
        mode: 'custom',
        poolNote: FEED_TRACE_POOL_NOTE,
        batches: [],
      }
      : withZone(farm.tz, () => computeStoredFeedTrace({
        batches: getAll('batches') || [],
        batchLocationBalances: getAll('batchLocationBalances') || [],
        batchMoves: getAll('batchMoves') || [],
        locations: getAll('locations') || [],
        feedTypes: getAll('feedTypes') || [],
        harvestEvents: getAll('harvestEvents') || [],
        harvestEventFields: getAll('harvestEventFields') || [],
        feedEntries: getAll('eventFeedEntries') || [],
        events: getAll('events') || [],
        groupWindows: getAll('eventGroupWindows') || [],
        groups: getAll('groups') || [],
        paddockWindows: getAll('eventPaddockWindows') || [],
        windowStart: period.start,
        countedThrough: period.countedThrough,
        mode: period.mode === 'all' ? 'all' : 'custom',
        includeArchived,
        supplierReleased,
        today: farm.today,
        tz: farm.tz,
      }));

    const columns = columnsFor(farm.unitSystem, result.supplierReleased, certReleased, certRecordsReleased);
    const shown = sortRows(presentLines(traceLines(result)), columns, sort);
    const model = storedFeedTraceCsvModel({ ...result, certReleased, certRecordsReleased }, farm.unitSystem, shown);
    const filename = period.mode === 'all'
      ? csvFilename({ farmName: farm.farmName, reportKey: 'storedFeedTrace', today: farm.today })
      : csvFilename({
        farmName: farm.farmName,
        reportKey: 'storedFeedTrace',
        start: period.start,
        end: period.end,
      });
    content.appendChild(csvExportButton({ filename, columns: model.columns, rows: model.rows }));
    if (blocked || result.emptyRange) {
      content.appendChild(el('p', { className: 'reports-note' }, [t('reports.periodEmpty')]));
    }
    renderSortableTable(content, {
      columns,
      rows: shown,
      sort,
      onSort: (key) => {
        sort = toggleSort(sort, key);
        draw();
      },
    });
    content.appendChild(el('p', {
      className: 'reports-note',
      'data-testid': 'reports-feed-trace-pool-note',
    }, [t('reports.feedTracePoolNote')]));
  };

  mountReportPeriod(periodHost, {
    today: farm.today,
    farmSettings: farm.farmSettings,
    allowAll: true,
    onChange: () => draw(),
  });
  draw();
  return root;
}
