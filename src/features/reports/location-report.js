/**
 * @file Reports → Location report. Period A, farm-season default.
 * Pasture numbers come from mapPastureForLocation. Grazing deposition comes
 * from computeLocationMetrics. Today is the farm clock.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { computeLocationReport, UNCATEGORIZED_KEY } from '../../calcs/location-report.js';
import { withZone } from '../../calcs/primitives/time.js';
import { feedQuantityLabel } from '../../utils/feed-units.js';
import { formatAsHarvestedList } from '../../utils/hay-harvested-format.js';
import { unitLabel } from '../../utils/units-core.js';
import { csvFilename } from '../../utils/csv.js';
import {
  csvExportButton, metricNumber, metricText, renderSortableTable, sortRows, statusBadge, toggleSort,
} from './report-table.js';
import { mountReportPeriod, readReportFarm, resolveReportPeriod } from './report-period.js';

function perAreaHeader(unitSystem, per) {
  const key = unitSystem === 'imperial' ? 'reports.colPastureDmPerArea' : 'reports.colPastureDmPerHa';
  return t(key, { unit: per });
}

function perAreaCsv(unitSystem, per) {
  const phrase = unitSystem === 'imperial' ? 'per acre' : 'per ha';
  return `Pasture DM ${phrase} (${per})`;
}

function quantityText(items) {
  if (!items?.length) return '';
  return items.map((item) => feedQuantityLabel(item.quantity, item.unit)).join(', ');
}

function applicationsText(count) {
  if (count === 1) return t('reports.applicationOne');
  return t('reports.applicationsMany', { count });
}

function dashWithStatus(kind) {
  const wrap = el('span', { className: 'reports-flag-row' });
  wrap.appendChild(document.createTextNode('\u2014 '));
  wrap.appendChild(statusBadge(kind));
  return wrap;
}

function npkText(n, p, k, unitSystem) {
  const part = (value) => (value == null ? '\u2014' : metricText(value, unitSystem));
  return t('reports.npkLine', { n: part(n), p: part(p), k: part(k) });
}

function npkNode(n, p, k, unitSystem, partial) {
  if (n == null && p == null && k == null) return dashWithStatus('unknown');
  if (!partial) return npkText(n, p, k, unitSystem);
  const wrap = el('span', { className: 'reports-flag-row' });
  wrap.appendChild(document.createTextNode(`${npkText(n, p, k, unitSystem)} `));
  wrap.appendChild(statusBadge('partial'));
  return wrap;
}

function pastureKind(row) {
  if (row.pastureStatus === 'notEligible') return 'notEligible';
  if (row.pastureStatus === 'noAcreage') return 'noAcreage';
  if (row.pastureStatus === 'known') return 'known';
  return 'noData';
}

function showPastureTotal(row) {
  if (row.pastureStatus === 'known') return true;
  return row.pastureStatus === 'noAcreage' && row.countedDays > 0 && row.pastureDmKg != null;
}

function pastureDmCell(row, unitSystem) {
  if (row.pastureStatus === 'known') return metricText(row.pastureDmKg, unitSystem);
  if (showPastureTotal(row)) {
    const wrap = el('span', { className: 'reports-flag-row' });
    wrap.appendChild(document.createTextNode(`${metricText(row.pastureDmKg, unitSystem)} `));
    wrap.appendChild(statusBadge('noAcreage'));
    return wrap;
  }
  return dashWithStatus(pastureKind(row));
}

function pasturePerCell(row, unitSystem) {
  if (row.pastureStatus === 'known') return metricText(row.pastureDmPerHa, unitSystem, 'perArea');
  return dashWithStatus(pastureKind(row));
}

function bucketCell(bucket, unitSystem) {
  if (!bucket?.applications) return dashWithStatus('noData');
  const wrap = el('div');
  wrap.appendChild(el('div', {}, [quantityText(bucket.quantities) || '\u2014']));
  wrap.appendChild(el('div', {}, [applicationsText(bucket.applications)]));
  const npk = npkNode(bucket.nKg, bucket.pKg, bucket.kKg, unitSystem, false);
  wrap.appendChild(npk instanceof Node ? npk : el('div', {}, [npk]));
  return wrap;
}

function categoryName(category) {
  if (category.key === UNCATEGORIZED_KEY) return t('reports.uncategorized');
  return category.name || t('reports.uncategorized');
}

function columnsFor(result, unitSystem) {
  const weight = unitLabel('weight', unitSystem);
  const area = unitLabel('area', unitSystem);
  const per = `${weight}/${area}`;
  const cols = [
    {
      key: 'name',
      header: t('reports.colLocation'),
      sortValue: (row) => row.name || '',
      cell: (row) => {
        const wrap = el('span', { className: 'reports-flag-row', 'data-testid': `reports-location-row-${row.locationId}` });
        wrap.appendChild(document.createTextNode(row.name || '\u2014'));
        if (row.archived) {
          const badge = statusBadge('archived');
          badge.setAttribute('data-testid', `reports-location-archived-${row.locationId}`);
          wrap.appendChild(document.createTextNode(' '));
          wrap.appendChild(badge);
        }
        return wrap;
      },
    },
    {
      key: 'pastureDm',
      header: t('reports.colPastureDm', { unit: weight }),
      sortValue: (row) => (showPastureTotal(row) ? row.pastureDmKg : null),
      cell: (row) => pastureDmCell(row, unitSystem),
    },
    {
      key: 'pastureDmPerArea',
      header: perAreaHeader(unitSystem, per),
      sortValue: (row) => (row.pastureStatus === 'known' ? row.pastureDmPerHa : null),
      cell: (row) => pasturePerCell(row, unitSystem),
    },
    {
      key: 'countedDays',
      header: t('reports.colCountedDays'),
      sortValue: (row) => (row.pastureEligible ? row.countedDays : null),
      cell: (row) => (row.pastureEligible ? String(row.countedDays ?? 0) : dashWithStatus('notEligible')),
    },
    {
      key: 'harvest',
      header: t('reports.colHarvest'),
      sortValue: (row) => row.harvest?.asHarvested?.[0]?.quantity ?? null,
      cell: (row) => (row.harvest?.lineCount ? formatAsHarvestedList(row.harvest.asHarvested) : '\u2014'),
    },
    {
      key: 'harvestDm',
      header: t('reports.colHarvestDm', { unit: weight }),
      sortValue: (row) => row.harvest?.dmKg,
      cell: (row) => {
        if (!row.harvest?.lineCount) return '\u2014';
        const text = metricText(row.harvest.dmKg, unitSystem);
        if (!row.harvest.dmPartial) return text;
        const wrap = el('span', { className: 'reports-flag-row' });
        wrap.appendChild(document.createTextNode(`${text} `));
        wrap.appendChild(statusBadge('partial'));
        return wrap;
      },
    },
    {
      key: 'manure',
      header: t('reports.colManure'),
      sortValue: (row) => row.manure?.applications || null,
      cell: (row) => bucketCell(row.manure, unitSystem),
    },
  ];
  for (const category of result?.categories || []) {
    const name = categoryName(category);
    cols.push({
      key: `product-${category.key}`,
      header: name,
      sortValue: (row) => row.products?.[category.key]?.applications || null,
      cell: (row) => bucketCell(row.products?.[category.key], unitSystem),
    });
  }
  cols.push({
    key: 'deposition',
    header: t('reports.colGrazingNpk', { unit: weight }),
    sortValue: (row) => (row.deposition?.eligible ? row.deposition.nKg : null),
    cell: (row) => {
      if (!row.deposition?.eligible) return dashWithStatus('notEligible');
      return npkNode(row.deposition.nKg, row.deposition.pKg, row.deposition.kKg, unitSystem, row.deposition.npkPartial);
    },
  });
  return cols;
}

function bucketCsv(prefix, bucket, unitSystem) {
  const apps = bucket?.applications || 0;
  return {
    [`${prefix}Qty`]: apps ? quantityText(bucket.quantities) : '',
    [`${prefix}Apps`]: apps || null,
    [`${prefix}N`]: apps ? metricNumber(bucket.nKg, unitSystem) : null,
    [`${prefix}P`]: apps ? metricNumber(bucket.pKg, unitSystem) : null,
    [`${prefix}K`]: apps ? metricNumber(bucket.kKg, unitSystem) : null,
  };
}

function bucketColumns(prefix, label, weight) {
  return [
    { key: `${prefix}Qty`, header: `${label} quantity`, type: 'text' },
    { key: `${prefix}Apps`, header: `${label} applications`, type: 'number' },
    { key: `${prefix}N`, header: `${label} N (${weight})`, type: 'number' },
    { key: `${prefix}P`, header: `${label} P (${weight})`, type: 'number' },
    { key: `${prefix}K`, header: `${label} K (${weight})`, type: 'number' },
  ];
}

/** CSV for the rows on screen, in the order given. */
export function locationReportCsvModel(result, unitSystem, rows = result?.rows || []) {
  const weight = unitLabel('weight', unitSystem);
  const area = unitLabel('area', unitSystem);
  const per = `${weight}/${area}`;
  const columns = [
    { key: 'name', header: 'Location', type: 'text' },
    { key: 'archived', header: 'Archived', type: 'text' },
    { key: 'pastureDm', header: `Pasture DM (${weight})`, type: 'number' },
    { key: 'pastureDmPerArea', header: perAreaCsv(unitSystem, per), type: 'number' },
    { key: 'pastureStatus', header: 'Pasture status', type: 'text' },
    { key: 'countedDays', header: 'Counted days', type: 'number' },
    { key: 'harvest', header: 'Harvest', type: 'text' },
    { key: 'harvestDm', header: `Harvest DM (${weight})`, type: 'number' },
    ...bucketColumns('manure', 'Manure spread', weight),
  ];
  for (const category of result?.categories || []) {
    columns.push(...bucketColumns(`product-${category.key}`, categoryName(category), weight));
  }
  columns.push(
    { key: 'grazingN', header: `Grazing deposition N (${weight})`, type: 'number' },
    { key: 'grazingP', header: `Grazing deposition P (${weight})`, type: 'number' },
    { key: 'grazingK', header: `Grazing deposition K (${weight})`, type: 'number' },
  );
  const outRows = (rows || []).map((row) => {
    const manure = bucketCsv('manure', row.manure, unitSystem);
    const products = {};
    for (const category of result?.categories || []) {
      Object.assign(products, bucketCsv(`product-${category.key}`, row.products?.[category.key], unitSystem));
    }
    const dep = row.deposition?.eligible ? row.deposition : null;
    return {
      name: row.name || '',
      archived: row.archived ? t('reports.statusArchived') : '',
      pastureDm: showPastureTotal(row) ? metricNumber(row.pastureDmKg, unitSystem) : null,
      pastureDmPerArea: row.pastureStatus === 'known' ? metricNumber(row.pastureDmPerHa, unitSystem, 'perArea') : null,
      pastureStatus: t(`reports.status.${pastureKind(row)}`),
      countedDays: row.pastureEligible ? (row.countedDays ?? 0) : null,
      harvest: row.harvest?.lineCount ? quantityText(row.harvest.asHarvested) : '',
      harvestDm: row.harvest?.lineCount ? metricNumber(row.harvest.dmKg, unitSystem) : null,
      ...manure,
      ...products,
      grazingN: dep ? metricNumber(dep.nKg, unitSystem) : null,
      grazingP: dep ? metricNumber(dep.pKg, unitSystem) : null,
      grazingK: dep ? metricNumber(dep.kKg, unitSystem) : null,
    };
  });
  return { columns, rows: outRows };
}

function locationContext(farm, period) {
  return {
    locations: getAll('locations') || [],
    events: getAll('events') || [],
    paddockWindows: getAll('eventPaddockWindows') || [],
    groupWindows: getAll('eventGroupWindows') || [],
    memberships: getAll('animalGroupMemberships') || [],
    animals: getAll('animals') || [],
    animalClasses: getAll('animalClasses') || [],
    animalWeightRecords: getAll('animalWeightRecords') || [],
    calvingRecords: getAll('animalCalvingRecords') || [],
    animalLactationPeriods: getAll('animalLactationPeriods') || [],
    observations: getAll('paddockObservations') || [],
    feedEntries: getAll('eventFeedEntries') || [],
    feedChecks: getAll('eventFeedChecks') || [],
    feedCheckItems: getAll('eventFeedCheckItems') || [],
    batches: getAll('batches') || [],
    feedTypes: getAll('feedTypes') || [],
    forageTypes: getAll('forageTypes') || [],
    batchNutritionalProfiles: getAll('batchNutritionalProfiles') || [],
    harvestEvents: getAll('harvestEvents') || [],
    harvestEventFields: getAll('harvestEventFields') || [],
    amendments: getAll('amendments') || [],
    amendmentLocations: getAll('amendmentLocations') || [],
    inputProducts: getAll('inputProducts') || [],
    inputProductCategories: getAll('inputProductCategories') || [],
    inputProductUnits: getAll('inputProductUnits') || [],
    windowStart: period.start,
    windowEnd: period.countedThrough,
    today: farm.today,
    tz: farm.tz,
  };
}

export function renderLocationReport() {
  const root = el('div', { className: 'reports-location-report', 'data-testid': 'reports-location-report' });
  const periodHost = el('div');
  const content = el('div');
  root.appendChild(el('h3', { className: 'reports-title' }, [t('reports.tabLocationReport')]));
  root.appendChild(periodHost);
  root.appendChild(content);

  let sort = { key: 'name', dir: 'asc' };
  const farm = readReportFarm();

  const draw = () => {
    clear(content);
    const period = resolveReportPeriod({
      today: farm.today,
      farmSettings: farm.farmSettings,
      hash: window.location.hash,
    });
    const blocked = period.invalid || !period.start || !period.countedThrough || period.countedThrough < period.start;
    const result = blocked
      ? { emptyRange: true, categories: [], rows: [] }
      : withZone(farm.tz, () => computeLocationReport(locationContext(farm, period)));
    const columns = columnsFor(result, farm.unitSystem);
    const shown = sortRows(result.rows, columns, sort);
    const model = locationReportCsvModel(result, farm.unitSystem, shown);
    content.appendChild(csvExportButton({
      filename: csvFilename({
        farmName: farm.farmName,
        reportKey: 'locationReport',
        start: period.start,
        end: period.end,
      }),
      columns: model.columns,
      rows: model.rows,
    }));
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
  };

  mountReportPeriod(periodHost, {
    today: farm.today,
    farmSettings: farm.farmSettings,
    onChange: () => draw(),
  });
  draw();
  return root;
}
