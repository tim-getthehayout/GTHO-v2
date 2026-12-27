/** @file Reports Hub certification columns. Neutral trace only. No threshold callouts. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getById } from '../../data/store.js';
import { isCertificationRecordsReleased } from '../../data/schema-release.js';
import { attachmentCountCsvColumn, attachmentCountScreenColumn, attachmentCountValue } from './cert-records.js';
import { downloadCsv, toCsv } from '../../utils/csv.js';
import { animalDisplayName } from '../animals/animal-label.js';
import {
  FORAGE_CROP_STAGES,
  ORIGIN_TYPES,
  EXIT_TYPES,
  TREATMENT_CLASSES,
  formatTriState,
  formatLabel,
  formatText,
  formatStandardsList,
  formatAffidavitScreen,
  formatExitScreen,
} from '../cert/certification-helpers.js';
import { renderSortableTable, sortRows, toggleSort } from './report-table.js';

const EM = '\u2014';

function batchOf(row) {
  const id = row?.batchId;
  if (!id) return null;
  return (getAll('batches') || []).find((batch) => batch.id === id) || null;
}

function animalOf(row) {
  const id = row?.animalId;
  if (!id) return null;
  return getById('animals', id) || (getAll('animals') || []).find((animal) => animal.id === id) || null;
}

export function appendBatchCertScreenColumns(cols) {
  cols.push(
    {
      key: 'cropStage',
      header: t('reports.colCropStage'),
      sortValue: (row) => batchOf(row)?.forageCropStage || '',
      cell: (row) => formatLabel(FORAGE_CROP_STAGES, batchOf(row)?.forageCropStage),
    },
    {
      key: 'grainFree',
      header: t('reports.colGrainFree'),
      sortValue: (row) => (batchOf(row)?.grainFreeAttested == null ? '' : String(batchOf(row).grainFreeAttested)),
      cell: (row) => formatTriState(batchOf(row)?.grainFreeAttested),
    },
    {
      key: 'organic',
      header: t('reports.colOrganic'),
      sortValue: (row) => (batchOf(row)?.organicCertified == null ? '' : String(batchOf(row).organicCertified)),
      cell: (row) => formatTriState(batchOf(row)?.organicCertified),
    },
    {
      key: 'organicCertRef',
      header: t('reports.colOrganicCertRef'),
      sortValue: (row) => batchOf(row)?.organicCertificateRef || '',
      cell: (row) => formatText(batchOf(row)?.organicCertificateRef),
    },
    {
      key: 'supplierRef',
      header: t('reports.colSupplierRef'),
      sortValue: (row) => batchOf(row)?.supplierAttestationRef || '',
      cell: (row) => formatText(batchOf(row)?.supplierAttestationRef),
    },
  );
  return cols;
}

export function batchCertCsvColumns() {
  return [
    { key: 'cropStage', header: 'Crop stage', type: 'text' },
    { key: 'grainFree', header: 'Grain-free', type: 'text' },
    { key: 'organic', header: 'Organic', type: 'text' },
    { key: 'organicCertRef', header: 'Organic cert ref', type: 'text' },
    { key: 'supplierRef', header: 'Supplier ref', type: 'text' },
  ];
}

export function batchCertCsvValues(batch) {
  return {
    cropStage: formatLabel(FORAGE_CROP_STAGES, batch?.forageCropStage, { csv: true }),
    grainFree: formatTriState(batch?.grainFreeAttested, { csv: true }),
    organic: formatTriState(batch?.organicCertified, { csv: true }),
    organicCertRef: formatText(batch?.organicCertificateRef, { csv: true }),
    supplierRef: formatText(batch?.supplierAttestationRef, { csv: true }),
  };
}

function disqualifiedCell(animal, testId) {
  const codes = animal?.disqualifiedStandards;
  if (!Array.isArray(codes) || !codes.length) return EM;
  return el('span', { 'data-testid': testId }, [
    el('span', { 'aria-hidden': 'true' }, ['\u2298']),
    ' ',
    el('span', {}, [formatStandardsList(codes)]),
  ]);
}

export function appendAnimalCertScreenColumns(cols) {
  cols.push(
    {
      key: 'origin',
      header: t('reports.colOrigin'),
      sortValue: (row) => animalOf(row)?.originType || '',
      cell: (row) => formatLabel(ORIGIN_TYPES, animalOf(row)?.originType),
    },
    {
      key: 'bornUsa',
      header: t('reports.colUsa'),
      sortValue: (row) => (animalOf(row)?.bornRaisedUsa == null ? '' : String(animalOf(row).bornRaisedUsa)),
      cell: (row) => formatTriState(animalOf(row)?.bornRaisedUsa),
    },
    {
      key: 'agaAffidavit',
      header: t('reports.colAgaAffidavit'),
      sortValue: (row) => animalOf(row)?.agaAffidavitRef || '',
      cell: (row) => formatAffidavitScreen(animalOf(row)?.agaAffidavitReceived, animalOf(row)?.agaAffidavitRef),
    },
    {
      key: 'exit',
      header: t('reports.colExit'),
      sortValue: (row) => animalOf(row)?.exitType || '',
      cell: (row) => formatExitScreen(animalOf(row)?.exitType, animalOf(row)?.exitDestination),
    },
    {
      key: 'disqualified',
      header: t('reports.colDisqualified'),
      sortValue: (row) => formatStandardsList(animalOf(row)?.disqualifiedStandards, { csv: true }),
      cell: (row) => disqualifiedCell(animalOf(row), `reports-dmi-disqualified-${row.animalId}`),
    },
  );
  return cols;
}

export function animalCertCsvColumns() {
  return [
    { key: 'origin', header: 'Origin', type: 'text' },
    { key: 'bornUsa', header: 'Born & raised USA', type: 'text' },
    { key: 'agaAffidavit', header: 'AGA affidavit', type: 'text' },
    { key: 'agaAffidavitRef', header: 'AGA affidavit ref', type: 'text' },
    { key: 'exitType', header: 'Exit type', type: 'text' },
    { key: 'exitDestination', header: 'Exit destination', type: 'text' },
    { key: 'disqualified', header: 'Disqualified standards', type: 'text' },
  ];
}

export function animalCertCsvValues(animal) {
  return {
    origin: formatLabel(ORIGIN_TYPES, animal?.originType, { csv: true }),
    bornUsa: formatTriState(animal?.bornRaisedUsa, { csv: true }),
    agaAffidavit: formatTriState(animal?.agaAffidavitReceived, { csv: true }),
    agaAffidavitRef: formatText(animal?.agaAffidavitRef, { csv: true }),
    exitType: formatLabel(EXIT_TYPES, animal?.exitType, { csv: true }),
    exitDestination: formatText(animal?.exitDestination, { csv: true }),
    disqualified: formatStandardsList(animal?.disqualifiedStandards, { csv: true }),
  };
}

function treatmentColumns(certRecordsReleased) {
  const columns = [
    {
      key: 'treatedAt',
      header: t('reports.colDate'),
      sortValue: (row) => row.treatedAt || '',
      cell: (row) => (row.treatedAt ? String(row.treatedAt).slice(0, 10) : EM),
    },
    {
      key: 'animal',
      header: t('reports.colAnimal'),
      sortValue: (row) => {
        const animal = getById('animals', row.animalId);
        return animal ? animalDisplayName(animal) : '';
      },
      cell: (row) => {
        const animal = getById('animals', row.animalId);
        return animal ? animalDisplayName(animal) : EM;
      },
    },
    {
      key: 'treatmentType',
      header: t('reports.colTreatmentType'),
      sortValue: (row) => getById('treatmentTypes', row.treatmentTypeId)?.name || '',
      cell: (row) => getById('treatmentTypes', row.treatmentTypeId)?.name || EM,
    },
    {
      key: 'product',
      header: t('reports.colProduct'),
      sortValue: (row) => row.product || '',
      cell: (row) => formatText(row.product),
    },
    {
      key: 'treatmentClass',
      header: t('reports.colTreatmentClass'),
      sortValue: (row) => row.treatmentClass || '',
      cell: (row) => formatLabel(TREATMENT_CLASSES, row.treatmentClass),
    },
    {
      key: 'receiptRef',
      header: t('reports.colReceiptRef'),
      sortValue: (row) => row.receiptRef || '',
      cell: (row) => formatText(row.receiptRef),
    },
    {
      key: 'archived',
      header: t('reports.colArchived'),
      sortValue: (row) => (row.archivedAt ? 1 : 0),
      cell: (row) => (row.archivedAt ? t('cert.archived') : ''),
    },
  ];
  if (certRecordsReleased) {
    columns.splice(columns.length - 1, 0, attachmentCountScreenColumn('treatment', (row) => row.id));
  }
  return columns;
}

function treatmentCsvRows(rows, certRecordsReleased) {
  return rows.map((row) => {
    const animal = getById('animals', row.animalId);
    const out = {
      treatedAt: row.treatedAt ? String(row.treatedAt).slice(0, 10) : '',
      animal: animal ? animalDisplayName(animal) : '',
      treatmentType: getById('treatmentTypes', row.treatmentTypeId)?.name || '',
      product: formatText(row.product, { csv: true }),
      treatmentClass: formatLabel(TREATMENT_CLASSES, row.treatmentClass, { csv: true }),
      receiptRef: formatText(row.receiptRef, { csv: true }),
      archived: row.archivedAt ? 'Archived' : '',
    };
    if (certRecordsReleased) out.attachments = attachmentCountValue('treatment', row.id);
    return out;
  });
}

/** Animals report treatments table. Archived treatments stay, with an Archived column. */
export function renderTreatmentsCertSection(parent, treatments, { certRecordsReleased = isCertificationRecordsReleased() } = {}) {
  if (!treatments?.length) return;
  const box = el('section', { 'data-testid': 'reports-animals-treatments-cert' });
  box.appendChild(el('h3', { className: 'reports-sub-title' }, [t('reports.treatmentsCertTitle')]));
  const host = el('div');
  let sort = { key: 'treatedAt', dir: 'desc' };
  const columns = treatmentColumns(certRecordsReleased);
  const csvColumns = [
    { key: 'treatedAt', header: 'Date', type: 'date' },
    { key: 'animal', header: 'Animal', type: 'text' },
    { key: 'treatmentType', header: 'Treatment type', type: 'text' },
    { key: 'product', header: 'Product', type: 'text' },
    { key: 'treatmentClass', header: 'Treatment class', type: 'text' },
    { key: 'receiptRef', header: 'Receipt ref', type: 'text' },
    { key: 'archived', header: 'Archived', type: 'text' },
  ];
  if (certRecordsReleased) csvColumns.splice(csvColumns.length - 1, 0, attachmentCountCsvColumn());
  const draw = () => {
    clear(host);
    const shown = sortRows(treatments, columns, sort);
    host.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      'data-testid': 'reports-animals-treatments-cert-csv',
      onClick: () => downloadCsv('treatments-certification.csv', toCsv(csvColumns, treatmentCsvRows(shown, certRecordsReleased))),
    }, [t('reports.treatmentsCertCsv')]));
    renderSortableTable(host, {
      columns,
      rows: treatments,
      sort,
      testId: 'reports-animals-treatments-cert-table',
      onSort: (key) => {
        sort = toggleSort(sort, key);
        draw();
      },
    });
  };
  draw();
  box.appendChild(host);
  parent.appendChild(box);
}
