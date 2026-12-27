/**
 * @file Reports → Stored feed inventory. Default period is All.
 * Supplier is included only when supplierReleased is true.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { computeStoredFeedInventory } from '../../calcs/stored-feed-inventory-report.js';
import { feedQuantityLabel, feedUnitLabel } from '../../utils/feed-units.js';
import { unitLabel } from '../../utils/units-core.js';
import { csvFilename } from '../../utils/csv.js';
import { csvExportButton, metricNumber, metricText, renderSortableTable, sortRows, toggleSort } from './report-table.js';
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

const GROUP_KEY = {
  harvested: 'reports.groupHarvested',
  purchased: 'reports.groupPurchased',
  other: 'reports.groupOther',
};

function sourceLabel(source) {
  const key = SOURCE_KEY[source];
  return key ? t(key) : t('reports.groupOther');
}

function placeLabel(name) {
  return name || t('reports.storedInvUnassigned');
}

function movesBlock(row) {
  if (!row.moves?.length) return null;
  const details = el('details', { 'data-testid': `reports-stored-inv-moves-${row.batchId}` });
  details.appendChild(el('summary', {}, [t('reports.storedInvMoves')]));
  for (const move of row.moves) {
    const qty = move.quantity == null ? '\u2014' : feedQuantityLabel(move.quantity, row.unit);
    details.appendChild(el('div', { className: 'reports-move-line' }, [
      `${formatFarmDate(move.movedAt)} \u00B7 ${placeLabel(move.fromName)} \u2192 ${placeLabel(move.toName)} \u00B7 ${qty}`,
    ]));
  }
  return details;
}

function batchNumbers() {
  return batchNumberById(getAll('batches') || []);
}

function columnsFor(unitSystem, supplierReleased, certReleased, certRecordsReleased = false) {
  const weight = unitLabel('weight', unitSystem);
  const numbers = batchNumbers();
  const cols = [
    {
      key: 'name',
      header: t('reports.colBatch'),
      sortValue: (row) => row.name || '',
      cell: (row) => {
        const wrap = el('div');
        wrap.appendChild(el('div', {}, [row.name || '\u2014']));
        const moves = movesBlock(row);
        if (moves) wrap.appendChild(moves);
        return wrap;
      },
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
      key: 'location',
      header: t('reports.colStorage'),
      sortValue: (row) => row.locationName || '',
      cell: (row) => placeLabel(row.locationName),
    },
    {
      key: 'date',
      header: t('reports.colDate'),
      sortValue: (row) => row.date || '',
      cell: (row) => formatFarmDate(row.date),
    },
  );
  if (certReleased) appendBatchCertScreenColumns(cols);
  if (certRecordsReleased) cols.push(attachmentCountScreenColumn('batch', (row) => row.batchId));
  return cols;
}

/** CSV columns. Supplier is present only when the result released it. */
export function storedFeedInventoryCsvModel(result, unitSystem) {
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
    { key: 'unit', header: 'Unit', type: 'text' },
    { key: 'onHandQty', header: 'On hand at location', type: 'number' },
    { key: 'onHandUnit', header: 'On hand unit', type: 'text' },
    { key: 'onHandDm', header: `On hand DM (${weight})`, type: 'number' },
    { key: 'location', header: 'Storage location', type: 'text' },
    { key: 'date', header: 'Date', type: 'date' },
  );
  if (certReleased) columns.push(...batchCertCsvColumns());
  if (certRecordsReleased) columns.push(attachmentCountCsvColumn());
  const rows = [];
  for (const group of result?.groups || []) {
    for (const row of group.rows || []) {
      const out = {
        name: row.name || '',
        batchNumber: numbers.get(row.batchId) || '',
        feedType: row.feedTypeName || '',
        source: sourceLabel(row.source),
        sourceField: row.source === 'harvest' ? (row.sourceFieldName || '') : '',
        originalQty: row.originalQty,
        unit: feedUnitLabel(row.unit, row.originalQty),
        onHandQty: row.onHandQty,
        onHandUnit: feedUnitLabel(row.unit, row.onHandQty),
        onHandDm: metricNumber(row.onHandDmKg, unitSystem),
        location: row.locationName || '',
        date: row.date || '',
      };
      if (released) out.supplier = row.supplier || '';
      if (certReleased) Object.assign(out, batchCertCsvValues((getAll('batches') || []).find((batch) => batch.id === row.batchId)));
      if (certRecordsReleased) out.attachments = attachmentCountValue('batch', row.batchId);
      rows.push(out);
    }
  }
  return { columns, rows };
}

export function renderStoredFeedInventoryReport({
  supplierReleased = isBatchSupplierReleased(),
  certReleased = isCertificationCaptureReleased(),
  certRecordsReleased = isCertificationRecordsReleased(),
} = {}) {
  const root = el('div', {
    className: 'reports-stored-inventory',
    'data-testid': 'reports-stored-inventory',
  });
  const periodHost = el('div');
  const content = el('div');
  root.appendChild(el('h3', { className: 'reports-title' }, [t('reports.tabStoredFeedInventory')]));
  root.appendChild(periodHost);
  root.appendChild(content);

  let includeArchived = false;
  let sort = { key: 'name', dir: 'asc' };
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
        'data-testid': 'reports-stored-inv-show-archived',
        checked: includeArchived,
        onChange: (event) => {
          includeArchived = !!event.target.checked;
          draw();
        },
      }),
      t('reports.storedInvShowArchived'),
    ]));

    const result = period.invalid
      ? { supplierReleased: supplierReleased === true, emptyRange: true, mode: 'custom', groups: [
        { key: 'harvested', rows: [] },
        { key: 'purchased', rows: [] },
        { key: 'other', rows: [] },
      ] }
      : computeStoredFeedInventory({
        batches: getAll('batches') || [],
        batchLocationBalances: getAll('batchLocationBalances') || [],
        batchMoves: getAll('batchMoves') || [],
        locations: getAll('locations') || [],
        feedTypes: getAll('feedTypes') || [],
        harvestEvents: getAll('harvestEvents') || [],
        harvestEventFields: getAll('harvestEventFields') || [],
        windowStart: period.start,
        countedThrough: period.countedThrough,
        mode: period.mode === 'all' ? 'all' : 'custom',
        includeArchived,
        supplierReleased,
      });

    const columns = columnsFor(farm.unitSystem, result.supplierReleased, certReleased, certRecordsReleased);
    const shownGroups = (result.groups || []).map((group) => ({
      ...group,
      rows: sortRows(group.rows || [], columns, sort),
    }));
    const model = storedFeedInventoryCsvModel({ ...result, groups: shownGroups, certReleased, certRecordsReleased }, farm.unitSystem);
    const filename = period.mode === 'all'
      ? csvFilename({ farmName: farm.farmName, reportKey: 'storedFeedInventory', today: farm.today })
      : csvFilename({
        farmName: farm.farmName,
        reportKey: 'storedFeedInventory',
        start: period.start,
        end: period.end,
      });
    content.appendChild(csvExportButton({ filename, columns: model.columns, rows: model.rows }));
    if (period.invalid) {
      content.appendChild(el('p', { className: 'reports-note' }, [t('reports.periodEmpty')]));
    }

    for (const group of shownGroups) {
      content.appendChild(el('h3', {
        className: 'reports-group-heading',
        'data-testid': `reports-stored-inv-group-${group.key}`,
      }, [t(GROUP_KEY[group.key])]));
      if (!group.rows.length) {
        content.appendChild(el('p', { className: 'reports-note' }, [t('reports.storedInvGroupEmpty')]));
        continue;
      }
      renderSortableTable(content, {
        columns,
        rows: group.rows,
        sort,
        onSort: (key) => {
          sort = toggleSort(sort, key);
          draw();
        },
      });
    }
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
