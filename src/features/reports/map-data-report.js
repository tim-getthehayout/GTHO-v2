/**
 * @file Reports → Map data. Period A. Does not read or write the map's saved range.
 * Today is the farm clock passed into the map calcs.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { isTramplePctReleased } from '../../data/schema-release.js';
import { getAll } from '../../data/store.js';
import { MAP_LAYERS } from '../map/heat-state.js';
import { computeMapDataReport } from '../../calcs/map-data-report.js';
import { withZone } from '../../calcs/primitives/time.js';
import { unitLabel } from '../../utils/units-core.js';
import { landUseLabel } from '../locations/land-use-label.js';
import { csvFilename } from '../../utils/csv.js';
import {
  csvExportButton, metricNumber, metricText, renderSortableTable, sortRows, statusBadge, toggleSort, yesNoBadge,
} from './report-table.js';
import { mountReportPeriod, readReportFarm, resolveReportPeriod } from './report-period.js';

const LAYER_LABEL = {
  normal: 'map.heat.normal',
  heat: 'map.heat.pasture',
  bale: 'map.heat.bale',
  bale_fed: 'map.heat.baleFed',
  imported: 'map.heat.imported',
};

function perAreaScreen(kind, unitSystem, per) {
  const imperial = unitSystem === 'imperial';
  const key = kind === 'hay'
    ? (imperial ? 'reports.colHayDmPerArea' : 'reports.colHayDmPerHa')
    : kind === 'net'
      ? (imperial ? 'reports.colNetPerArea' : 'reports.colNetPerHa')
      : (imperial ? 'reports.colPastureDmPerArea' : 'reports.colPastureDmPerHa');
  return t(key, { unit: per });
}

function perAreaCsv(label, unitSystem, per) {
  return `${label} ${unitSystem === 'imperial' ? 'per acre' : 'per ha'} (${per})`;
}

function locationTypeLabel(row) {
  if (row.type === 'land') return landUseLabel(row.landUse);
  if (row.type === 'confinement') return t('location.type.confinement');
  if (row.type === 'storage') return t('location.type.storage');
  return '\u2014';
}

function trioText(n, p, k, unitSystem) {
  return `${metricText(n, unitSystem)} \u00B7 ${metricText(p, unitSystem)} \u00B7 ${metricText(k, unitSystem)}`;
}

function mapContext() {
  return {
    events: getAll('events') || [],
    paddockWindows: getAll('eventPaddockWindows') || [],
    groupWindows: getAll('eventGroupWindows') || [],
    memberships: getAll('animalGroupMemberships') || [],
    animals: getAll('animals') || [],
    animalClasses: getAll('animalClasses') || [],
    animalWeightRecords: getAll('animalWeightRecords') || [],
    calvingRecords: getAll('animalCalvingRecords') || [],
    animalLactationPeriods: getAll('animalLactationPeriods') || [],
    locations: getAll('locations') || [],
    feedEntries: getAll('eventFeedEntries') || [],
    feedChecks: getAll('eventFeedChecks') || [],
    feedCheckItems: getAll('eventFeedCheckItems') || [],
    batches: getAll('batches') || [],
    feedTypes: getAll('feedTypes') || [],
    forageTypes: getAll('forageTypes') || [],
    observations: getAll('paddockObservations') || [],
    batchNutritionalProfiles: getAll('batchNutritionalProfiles') || [],
    amendments: getAll('amendments') || [],
    amendmentLocations: getAll('amendmentLocations') || [],
    harvestEvents: getAll('harvestEvents') || [],
    harvestEventFields: getAll('harvestEventFields') || [],
  };
}

function columnsFor(layer, unitSystem) {
  const weight = unitLabel('weight', unitSystem);
  const area = unitLabel('area', unitSystem);
  const per = `${weight}/${area}`;
  const nameCol = {
    key: 'name',
    header: t('reports.colLocation'),
    sortValue: (row) => row.name || '',
    cell: (row) => row.name || '\u2014',
  };
  if (layer === 'normal') {
    return [
      nameCol,
      {
        key: 'type',
        header: t('reports.colType'),
        sortValue: (row) => locationTypeLabel(row),
        cell: (row) => locationTypeLabel(row),
      },
      {
        key: 'area',
        header: t('reports.colArea', { unit: area }),
        sortValue: (row) => row.areaHectares,
        cell: (row) => metricText(row.areaHectares, unitSystem, 'area'),
      },
    ];
  }
  if (layer === 'heat') {
    return [
      nameCol,
      {
        key: 'pastureDm',
        header: t('reports.colPastureDm', { unit: weight }),
        sortValue: (row) => row.pastureDmKg,
        cell: (row) => metricText(row.pastureDmKg, unitSystem),
      },
      {
        key: 'pastureDmPerArea',
        header: perAreaScreen('pasture', unitSystem, per),
        sortValue: (row) => row.pastureDmPerHa,
        cell: (row) => metricText(row.pastureDmPerHa, unitSystem, 'perArea'),
      },
      {
        key: 'countedDays',
        header: t('reports.colCountedDays'),
        sortValue: (row) => row.countedDays,
        cell: (row) => String(row.countedDays ?? 0),
      },
      {
        key: 'bin',
        header: t('reports.colQuintile'),
        sortValue: (row) => (row.bin == null ? null : row.bin + 1),
        cell: (row) => (row.bin == null ? '\u2014' : String(row.bin + 1)),
      },
      {
        key: 'status',
        header: t('reports.colStatus'),
        sortValue: (row) => row.status || '',
        cell: (row) => statusBadge(row.status),
      },
      {
        key: 'partial',
        header: t('reports.flagPartial'),
        sortValue: (row) => (row.partial ? 1 : 0),
        cell: (row) => yesNoBadge(row.partial, 'partial'),
      },
      {
        key: 'feedCheckNeeded',
        header: t('reports.flagFeedCheck'),
        sortValue: (row) => (row.feedCheckNeeded ? 1 : 0),
        cell: (row) => yesNoBadge(row.feedCheckNeeded, 'feedCheckNeeded'),
      },
    ];
  }
  if (layer === 'bale') {
    return [
      {
        key: 'rank',
        header: t('reports.colRank'),
        sortValue: (row) => row.rank,
        cell: (row) => (row.rank == null ? '\u2014' : String(row.rank)),
      },
      nameCol,
      {
        key: 'pastureDmPerArea',
        header: perAreaScreen('pasture', unitSystem, per),
        sortValue: (row) => row.pastureDmPerHa,
        cell: (row) => metricText(row.pastureDmPerHa, unitSystem, 'perArea'),
      },
    ];
  }
  if (layer === 'bale_fed') {
    return [
      nameCol,
      {
        key: 'baleDays',
        header: t('reports.colBaleDays'),
        sortValue: (row) => row.baleDays,
        cell: (row) => String(row.baleDays ?? 0),
      },
      {
        key: 'hayDays',
        header: t('reports.colHayDays'),
        sortValue: (row) => row.hayDays,
        cell: (row) => String(row.hayDays ?? 0),
      },
      {
        key: 'hayLeftOutDays',
        header: t('reports.colHayLeftOutDays'),
        sortValue: (row) => row.hayLeftOutDays,
        cell: (row) => String(row.hayLeftOutDays ?? 0),
      },
      {
        key: 'hayDm',
        header: t('reports.colHayDm', { unit: weight }),
        sortValue: (row) => row.hayDmKg,
        cell: (row) => metricText(row.hayDmKg, unitSystem),
      },
      {
        key: 'hayDmPerArea',
        header: perAreaScreen('hay', unitSystem, per),
        sortValue: (row) => row.hayDmPerHa,
        cell: (row) => metricText(row.hayDmPerHa, unitSystem, 'perArea'),
      },
      {
        key: 'feedCheckNeeded',
        header: t('reports.flagFeedCheck'),
        sortValue: (row) => (row.feedCheckNeeded ? 1 : 0),
        cell: (row) => yesNoBadge(row.feedCheckNeeded, 'feedCheckNeeded'),
      },
    ];
  }
  const npk = (key, header, nKey, pKey, kKey) => ({
    key,
    header,
    sortValue: (row) => row[nKey],
    cell: (row) => trioText(row[nKey], row[pKey], row[kKey], unitSystem),
  });
  return [
    nameCol,
    npk('livestock', t('reports.colLivestock', { unit: weight }), 'livestockNKg', 'livestockPKg', 'livestockKKg'),
    npk('residual', t('reports.colResidual', { unit: weight }), 'residualNKg', 'residualPKg', 'residualKKg'),
    ...(isTramplePctReleased() ? [npk('trample', t('reports.colTrampled', { unit: weight }), 'trampleNKg', 'tramplePKg', 'trampleKKg')] : []),
    npk('fertilizer', t('reports.colFertilizer', { unit: weight }), 'fertilizerNKg', 'fertilizerPKg', 'fertilizerKKg'),
    npk('transferredIn', t('reports.colTransferredIn', { unit: weight }), 'transferredInNKg', 'transferredInPKg', 'transferredInKKg'),
    npk('transferredOut', t('reports.colTransferredOut', { unit: weight }), 'transferredOutNKg', 'transferredOutPKg', 'transferredOutKKg'),
    npk('harvestedOut', t('reports.colHarvestedOut', { unit: weight }), 'harvestedOutNKg', 'harvestedOutPKg', 'harvestedOutKKg'),
    npk('net', t('reports.colNet', { unit: weight }), 'netNKg', 'netPKg', 'netKKg'),
    {
      key: 'netPerArea',
      header: perAreaScreen('net', unitSystem, per),
      sortValue: (row) => row.netNpkPerHa,
      cell: (row) => metricText(row.netNpkPerHa, unitSystem, 'perArea'),
    },
    {
      key: 'status',
      header: t('reports.colStatus'),
      sortValue: (row) => row.status || '',
      cell: (row) => statusBadge(row.status),
    },
  ];
}

function numTrio(row, unitSystem, nKey, pKey, kKey) {
  return {
    n: metricNumber(row[nKey], unitSystem),
    p: metricNumber(row[pKey], unitSystem),
    k: metricNumber(row[kKey], unitSystem),
  };
}

/** CSV columns for the active layer. Numbers stay raw. NPK is split so negatives stay numbers. */
export function mapDataCsvModel(result, unitSystem) {
  const weight = unitLabel('weight', unitSystem);
  const area = unitLabel('area', unitSystem);
  const per = `${weight}/${area}`;
  const layer = result?.layer || 'normal';
  const rows = result?.rows || [];
  if (layer === 'normal') {
    return {
      columns: [
        { key: 'name', header: 'Location', type: 'text' },
        { key: 'type', header: 'Type', type: 'text' },
        { key: 'area', header: `Area (${area})`, type: 'number' },
      ],
      rows: rows.map((row) => ({
        name: row.name || '',
        type: locationTypeLabel(row),
        area: metricNumber(row.areaHectares, unitSystem, 'area'),
      })),
    };
  }
  if (layer === 'heat') {
    return {
      columns: [
        { key: 'name', header: 'Location', type: 'text' },
        { key: 'pastureDm', header: `Pasture DM (${weight})`, type: 'number' },
        { key: 'pastureDmPerArea', header: perAreaCsv('Pasture DM', unitSystem, per), type: 'number' },
        { key: 'countedDays', header: 'Counted days', type: 'number' },
        { key: 'bin', header: 'Quintile bin', type: 'number' },
        { key: 'status', header: 'Status', type: 'text' },
        { key: 'partial', header: 'Partial', type: 'text' },
        { key: 'feedCheckNeeded', header: 'Feed check needed', type: 'text' },
      ],
      rows: rows.map((row) => ({
        name: row.name || '',
        pastureDm: metricNumber(row.pastureDmKg, unitSystem),
        pastureDmPerArea: metricNumber(row.pastureDmPerHa, unitSystem, 'perArea'),
        countedDays: row.countedDays ?? 0,
        bin: row.bin == null ? null : row.bin + 1,
        status: t(`reports.status.${row.status}`),
        partial: row.partial ? t('reports.flagYes') : t('reports.flagNo'),
        feedCheckNeeded: row.feedCheckNeeded ? t('reports.flagYes') : t('reports.flagNo'),
      })),
    };
  }
  if (layer === 'bale') {
    return {
      columns: [
        { key: 'rank', header: 'Rank', type: 'number' },
        { key: 'name', header: 'Location', type: 'text' },
        { key: 'pastureDmPerArea', header: perAreaCsv('Pasture DM', unitSystem, per), type: 'number' },
      ],
      rows: rows.map((row) => ({
        rank: row.rank,
        name: row.name || '',
        pastureDmPerArea: metricNumber(row.pastureDmPerHa, unitSystem, 'perArea'),
      })),
    };
  }
  if (layer === 'bale_fed') {
    return {
      columns: [
        { key: 'name', header: 'Location', type: 'text' },
        { key: 'baleDays', header: 'Bale days', type: 'number' },
        { key: 'hayDays', header: 'Hay days', type: 'number' },
        { key: 'hayLeftOutDays', header: 'Hay left out days', type: 'number' },
        { key: 'hayDm', header: `Hay DM (${weight})`, type: 'number' },
        { key: 'hayDmPerArea', header: perAreaCsv('Hay DM', unitSystem, per), type: 'number' },
        { key: 'feedCheckNeeded', header: 'Feed check needed', type: 'text' },
      ],
      rows: rows.map((row) => ({
        name: row.name || '',
        baleDays: row.baleDays ?? 0,
        hayDays: row.hayDays ?? 0,
        hayLeftOutDays: row.hayLeftOutDays ?? 0,
        hayDm: metricNumber(row.hayDmKg, unitSystem),
        hayDmPerArea: metricNumber(row.hayDmPerHa, unitSystem, 'perArea'),
        feedCheckNeeded: row.feedCheckNeeded ? t('reports.flagYes') : t('reports.flagNo'),
      })),
    };
  }
  const split = (prefix, label) => ([
    { key: `${prefix}N`, header: `${label} N (${weight})`, type: 'number' },
    { key: `${prefix}P`, header: `${label} P (${weight})`, type: 'number' },
    { key: `${prefix}K`, header: `${label} K (${weight})`, type: 'number' },
  ]);
  return {
    columns: [
      { key: 'name', header: 'Location', type: 'text' },
      ...split('livestock', 'Livestock'),
      ...split('residual', 'Residual'),
      ...(isTramplePctReleased() ? split('trample', 'Trampled') : []),
      ...split('fertilizer', 'Fertilizer'),
      ...split('transferredIn', 'Transferred in'),
      ...split('transferredOut', 'Transferred out'),
      ...split('harvestedOut', 'Harvested out'),
      ...split('net', 'Net'),
      { key: 'netPerArea', header: perAreaCsv('Net', unitSystem, per), type: 'number' },
      { key: 'status', header: 'Status', type: 'text' },
    ],
    rows: rows.map((row) => {
      const pack = (prefix, nKey, pKey, kKey) => {
        const trio = numTrio(row, unitSystem, nKey, pKey, kKey);
        return { [`${prefix}N`]: trio.n, [`${prefix}P`]: trio.p, [`${prefix}K`]: trio.k };
      };
      return {
        name: row.name || '',
        ...pack('livestock', 'livestockNKg', 'livestockPKg', 'livestockKKg'),
        ...pack('residual', 'residualNKg', 'residualPKg', 'residualKKg'),
        ...(isTramplePctReleased() ? pack('trample', 'trampleNKg', 'tramplePKg', 'trampleKKg') : []),
        ...pack('fertilizer', 'fertilizerNKg', 'fertilizerPKg', 'fertilizerKKg'),
        ...pack('transferredIn', 'transferredInNKg', 'transferredInPKg', 'transferredInKKg'),
        ...pack('transferredOut', 'transferredOutNKg', 'transferredOutPKg', 'transferredOutKKg'),
        ...pack('harvestedOut', 'harvestedOutNKg', 'harvestedOutPKg', 'harvestedOutKKg'),
        ...pack('net', 'netNKg', 'netPKg', 'netKKg'),
        netPerArea: metricNumber(row.netNpkPerHa, unitSystem, 'perArea'),
        status: t(`reports.status.${row.status}`),
      };
    }),
  };
}

export function renderMapDataReport() {
  const root = el('div', { className: 'reports-map-data', 'data-testid': 'reports-map-data' });
  const periodHost = el('div');
  const content = el('div');
  root.appendChild(el('h3', { className: 'reports-title' }, [t('reports.tabMapData')]));
  root.appendChild(periodHost);
  root.appendChild(content);

  let layer = 'normal';
  let sort = { key: 'name', dir: 'asc' };
  const farm = readReportFarm();

  const draw = () => {
    clear(content);
    const period = resolveReportPeriod({
      today: farm.today,
      farmSettings: farm.farmSettings,
      hash: window.location.hash,
    });
    const select = el('select', {
      className: 'reports-map-layer',
      'data-testid': 'reports-map-layer',
      'aria-label': t('map.heat.layerLabel'),
      onChange: (event) => {
        layer = event.target.value;
        sort = layer === 'bale' ? { key: 'rank', dir: 'asc' } : { key: 'name', dir: 'asc' };
        draw();
      },
    });
    for (const id of MAP_LAYERS) {
      select.appendChild(el('option', { value: id, selected: id === layer }, [t(LAYER_LABEL[id] || LAYER_LABEL.normal)]));
    }
    content.appendChild(select);

    const result = period.invalid ? { layer, emptyRange: true, rows: [] } : withZone(farm.tz, () => computeMapDataReport({
      layer,
      locations: getAll('locations') || [],
      ctx: mapContext(),
      windowStart: period.start,
      windowEnd: period.countedThrough,
      today: farm.today,
      tz: farm.tz,
    }));
    const columns = columnsFor(layer, farm.unitSystem);
    const shown = period.invalid ? [] : sortRows(result.rows, columns, sort);
    const model = mapDataCsvModel({ ...result, rows: shown }, farm.unitSystem);
    content.appendChild(csvExportButton({
      filename: csvFilename({
        farmName: farm.farmName,
        reportKey: 'mapData',
        start: period.start,
        end: period.end,
      }),
      columns: model.columns,
      rows: model.rows,
    }));
    if (period.invalid || result.emptyRange) {
      content.appendChild(el('p', { className: 'reports-note', 'data-testid': 'reports-map-empty' }, [
        period.invalid ? t('reports.periodEmpty') : t('reports.mapEmpty'),
      ]));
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
