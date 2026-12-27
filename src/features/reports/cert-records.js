/** @file Reports Hub sections for declared grazing seasons and the supplement log. Hidden while schema 77 is held. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getById } from '../../data/store.js';
import { downloadCsv, toCsv } from '../../utils/csv.js';
import { isCertificationRecordsReleased } from '../../data/schema-release.js';
import { animalDisplayName } from '../animals/animal-label.js';
import {
  SUPPLEMENT_KINDS,
  countActiveAttachments,
  inclusiveDays,
  supplementPerHead,
} from '../cert/certification-helpers.js';
import { formatFarmDate, readReportFarm, resolveReportPeriod } from './report-period.js';
import { renderSortableTable, sortRows, toggleSort } from './report-table.js';

const EM = '\u2014';

const KIND_KEYS = {
  energy_supplement: 'cert.kindEnergy',
  alfalfa_meal_pellets: 'cert.kindAlfalfa',
  sprouted_fodder: 'cert.kindSprouted',
  manufactured_feed_cubes_pellets: 'cert.kindManufactured',
  molasses: 'cert.kindMolasses',
  mineral_vitamin: 'cert.kindMineral',
  other: 'cert.kindOther',
};

function dash(value) {
  return value == null || value === '' ? EM : String(value);
}

function csvText(value) {
  return value == null || value === '' ? '' : String(value);
}

export function attachmentCountValue(subjectType, subjectId) {
  if (!subjectId) return 0;
  return countActiveAttachments(getAll('certificationAttachments'), subjectType, subjectId);
}

export function attachmentCountScreenColumn(subjectType, idOf) {
  return {
    key: 'attachments',
    header: t('reports.colAttachments'),
    sortValue: (row) => attachmentCountValue(subjectType, idOf(row)),
    cell: (row) => String(attachmentCountValue(subjectType, idOf(row))),
  };
}

export function attachmentCountCsvColumn() {
  return { key: 'attachments', header: 'Attachments', type: 'number' };
}

function archivedScreen(row) {
  return row?.archivedAt ? t('cert.archived') : '';
}

function archivedCsv(row) {
  return row?.archivedAt ? 'Archived' : '';
}

function kindText(code) {
  if (!code || !Object.hasOwn(SUPPLEMENT_KINDS, code)) return '';
  return t(KIND_KEYS[code]);
}

function batchFarmLabel(batch) {
  if (!batch) return '';
  return batch.name || batch.batchNumber || '';
}

function exportButton(testId, filename, columns, rows) {
  return el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    style: { minHeight: '44px' },
    'data-testid': testId,
    onClick: () => downloadCsv(filename, toCsv(columns, rows)),
  }, [t('reports.exportCsv')]);
}

export function renderDeclaredGrazingSeasonsSection({ certRecordsReleased = isCertificationRecordsReleased() } = {}) {
  if (!certRecordsReleased) return null;
  const box = el('section', { 'data-testid': 'reports-season-grazing-seasons' });
  box.appendChild(el('h3', { className: 'reports-sub-title' }, [t('reports.declaredGrazingSeasons')]));
  const host = el('div');
  let sort = { key: 'seasonYear', dir: 'desc' };
  const columns = [
    {
      key: 'seasonYear',
      header: 'Year',
      sortValue: (row) => row.seasonYear,
      cell: (row) => String(row.seasonYear),
    },
    {
      key: 'startDate',
      header: 'Start',
      sortValue: (row) => row.startDate || '',
      cell: (row) => formatFarmDate(row.startDate),
    },
    {
      key: 'endDate',
      header: 'End',
      sortValue: (row) => row.endDate || '',
      cell: (row) => formatFarmDate(row.endDate),
    },
    {
      key: 'days',
      header: 'Days',
      sortValue: (row) => inclusiveDays(row.startDate, row.endDate),
      cell: (row) => {
        const days = inclusiveDays(row.startDate, row.endDate);
        return days == null ? EM : String(days);
      },
    },
    {
      key: 'notes',
      header: 'Notes',
      sortValue: (row) => row.notes || '',
      cell: (row) => dash(row.notes),
    },
    attachmentCountScreenColumn('grazing_season', (row) => row.id),
    {
      key: 'archived',
      header: 'Archived',
      sortValue: (row) => (row.archivedAt ? 1 : 0),
      cell: (row) => archivedScreen(row),
    },
  ];
  const csvColumns = [
    { key: 'seasonYear', header: 'Year', type: 'number' },
    { key: 'startDate', header: 'Start', type: 'date' },
    { key: 'endDate', header: 'End', type: 'date' },
    { key: 'days', header: 'Days', type: 'number' },
    { key: 'notes', header: 'Notes', type: 'text' },
    attachmentCountCsvColumn(),
    { key: 'archived', header: 'Archived', type: 'text' },
  ];
  const draw = () => {
    clear(host);
    const rows = getAll('grazingSeasons').slice().sort((a, b) => (
      (b.seasonYear - a.seasonYear) || String(a.startDate).localeCompare(String(b.startDate))
    ));
    const shown = sortRows(rows, columns, sort);
    host.appendChild(exportButton('reports-season-grazing-seasons-csv', 'declared-grazing-seasons.csv', csvColumns, shown.map((row) => ({
      seasonYear: row.seasonYear,
      startDate: row.startDate || '',
      endDate: row.endDate || '',
      days: inclusiveDays(row.startDate, row.endDate),
      notes: csvText(row.notes),
      attachments: attachmentCountValue('grazing_season', row.id),
      archived: archivedCsv(row),
    }))));
    if (!rows.length) {
      host.appendChild(el('p', { className: 'form-hint' }, [t('reports.declaredGrazingSeasonsEmpty')]));
    }
    renderSortableTable(host, {
      columns,
      rows,
      sort,
      testId: 'reports-season-grazing-seasons-table',
      onSort: (key) => {
        sort = toggleSort(sort, key);
        draw();
      },
    });
  };
  draw();
  box.appendChild(host);
  return box;
}

export function renderSupplementLogReportSection({
  certRecordsReleased = isCertificationRecordsReleased(),
  period = null,
} = {}) {
  if (!certRecordsReleased) return null;
  const box = el('section', { 'data-testid': 'reports-feed-supplement-log' });
  box.appendChild(el('h3', { className: 'reports-sub-title' }, [t('reports.supplementMineralLog')]));
  const host = el('div');
  let sort = { key: 'fedOn', dir: 'desc' };
  const columns = [
    { key: 'fedOn', header: 'Date', sortValue: (row) => row.fedOn || '', cell: (row) => formatFarmDate(row.fedOn) },
    { key: 'fedTime', header: 'Time', sortValue: (row) => row.fedTime || '', cell: (row) => dash(row.fedTime) },
    { key: 'name', header: 'Supplement', sortValue: (row) => row.supplementName || '', cell: (row) => dash(row.supplementName) },
    { key: 'kind', header: 'Kind', sortValue: (row) => kindText(row.supplementKind), cell: (row) => dash(kindText(row.supplementKind)) },
    { key: 'amount', header: 'Amount', sortValue: (row) => Number(row.amount), cell: (row) => dash(row.amount) },
    { key: 'unit', header: 'Unit', sortValue: (row) => row.unit || '', cell: (row) => dash(row.unit) },
    {
      key: 'animal',
      header: 'Animal / lot',
      sortValue: (row) => (row.animalId ? animalDisplayName(getById('animals', row.animalId)) : ''),
      cell: (row) => (row.animalId ? animalDisplayName(getById('animals', row.animalId)) : EM),
    },
    {
      key: 'group',
      header: 'Group',
      sortValue: (row) => getById('groups', row.groupId)?.name || '',
      cell: (row) => dash(getById('groups', row.groupId)?.name),
    },
    { key: 'headCount', header: 'Head count', sortValue: (row) => row.headCount, cell: (row) => (row.headCount == null ? EM : String(row.headCount)) },
    {
      key: 'perHead',
      header: 'Per head',
      sortValue: (row) => supplementPerHead(row, getById('animals', row.animalId)),
      cell: (row) => {
        const value = supplementPerHead(row, getById('animals', row.animalId));
        return value == null ? EM : String(Math.round(value * 100) / 100);
      },
    },
    {
      key: 'batch',
      header: 'Batch',
      sortValue: (row) => batchFarmLabel(getById('batches', row.batchId)),
      cell: (row) => dash(batchFarmLabel(getById('batches', row.batchId))),
    },
    { key: 'receipt', header: 'Receipt ref', sortValue: (row) => row.receiptRef || '', cell: (row) => dash(row.receiptRef) },
    attachmentCountScreenColumn('supplement_log', (row) => row.id),
    { key: 'archived', header: 'Archived', sortValue: (row) => (row.archivedAt ? 1 : 0), cell: (row) => archivedScreen(row) },
  ];
  const csvColumns = [
    { key: 'fedOn', header: 'Date', type: 'date' },
    { key: 'fedTime', header: 'Time', type: 'text' },
    { key: 'name', header: 'Supplement', type: 'text' },
    { key: 'kind', header: 'Kind', type: 'text' },
    { key: 'amount', header: 'Amount', type: 'number' },
    { key: 'unit', header: 'Unit', type: 'text' },
    { key: 'animal', header: 'Animal / lot', type: 'text' },
    { key: 'group', header: 'Group', type: 'text' },
    { key: 'headCount', header: 'Head count', type: 'number' },
    { key: 'perHead', header: 'Per head', type: 'number' },
    { key: 'batch', header: 'Batch', type: 'text' },
    { key: 'receipt', header: 'Receipt ref', type: 'text' },
    attachmentCountCsvColumn(),
    { key: 'archived', header: 'Archived', type: 'text' },
  ];
  const draw = () => {
    clear(host);
    const farm = readReportFarm();
    const resolved = period || resolveReportPeriod({
      today: farm.today,
      farmSettings: farm.farmSettings,
      hash: typeof window !== 'undefined' ? window.location.hash : '',
    });
    const rows = getAll('supplementLogs').filter((row) => {
      if (!resolved || resolved.invalid) return false;
      if (!resolved.start || !resolved.end) return true;
      return row.fedOn >= resolved.start && row.fedOn <= resolved.end;
    }).sort((a, b) => String(b.fedOn || '').localeCompare(String(a.fedOn || ''))
      || String(b.fedTime || '').localeCompare(String(a.fedTime || '')));
    const shown = sortRows(rows, columns, sort);
    host.appendChild(exportButton('reports-feed-supplement-log-csv', 'supplement-mineral-log.csv', csvColumns, shown.map((row) => {
      const animal = row.animalId ? getById('animals', row.animalId) : null;
      const perHead = supplementPerHead(row, animal);
      return {
        fedOn: row.fedOn || '',
        fedTime: csvText(row.fedTime),
        name: csvText(row.supplementName),
        kind: kindText(row.supplementKind),
        amount: row.amount,
        unit: csvText(row.unit),
        animal: animal ? animalDisplayName(animal) : '',
        group: csvText(getById('groups', row.groupId)?.name),
        headCount: row.headCount == null ? '' : row.headCount,
        perHead: perHead == null ? '' : Math.round(perHead * 100) / 100,
        batch: csvText(batchFarmLabel(getById('batches', row.batchId))),
        receipt: csvText(row.receiptRef),
        attachments: attachmentCountValue('supplement_log', row.id),
        archived: archivedCsv(row),
      };
    })));
    if (!rows.length) {
      host.appendChild(el('p', { className: 'form-hint' }, [t('reports.supplementMineralLogEmpty')]));
    }
    renderSortableTable(host, {
      columns,
      rows,
      sort,
      testId: 'reports-feed-supplement-log-table',
      onSort: (key) => {
        sort = toggleSort(sort, key);
        draw();
      },
    });
  };
  draw();
  box.appendChild(host);
  return box;
}
