/**
 * @file Reports → DMI by animal (Phase 3, Report #1). Period A, Export B.
 * Splits event-day F1 intake by group demand then by member demand (weight × class/lactation DMI %).
 * Today comes from the farm clock.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { isCertificationCaptureReleased, isCertificationRecordsReleased } from '../../data/schema-release.js';
import { attachmentCountCsvColumn, attachmentCountScreenColumn, attachmentCountValue } from './cert-records.js';
import { appendAnimalCertScreenColumns, animalCertCsvColumns, animalCertCsvValues } from './cert-columns.js';
import { computeDmiByAnimal } from '../../calcs/dmi-by-animal-report.js';
import { withZone } from '../../calcs/primitives/time.js';
import { computePastureDayCounts, pastureDmiPct, pasturePctText } from './cert-phase1.js';
import { unitLabel } from '../../utils/units-core.js';
import { csvFilename } from '../../utils/csv.js';
import {
  csvExportButton, metricNumber, metricText, renderSortableTable, sortRows, statusBadge, toggleSort,
} from './report-table.js';
import { mountReportPeriod, readReportFarm, resolveReportPeriod } from './report-period.js';
import { animalShareCell, animalShareStatus, calloutStatusWord, seasonMatchFor } from './cert-callouts.js';

function flagNodes(row) {
  const wrap = el('span', { className: 'reports-flag-row' });
  if (!row.known) wrap.appendChild(statusBadge('unknown'));
  else if (!row.estimatedWeight && !row.partial && !row.hayUnknown && !row.feedCheckNeeded) {
    wrap.appendChild(statusBadge('known'));
  }
  if (row.estimatedWeight) wrap.appendChild(statusBadge('estimatedWeight'));
  if (row.partial) wrap.appendChild(statusBadge('partial'));
  if (row.hayUnknown) wrap.appendChild(statusBadge('hayUnknown'));
  if (row.feedCheckNeeded) wrap.appendChild(statusBadge('feedCheckNeeded'));
  return wrap;
}

function dmCell(totalKg, perHeadKg, isBulk, unitSystem) {
  const main = metricText(totalKg, unitSystem);
  if (!isBulk || perHeadKg == null) return main;
  return el('span', { className: 'reports-bulk-dm' }, [
    el('span', {}, [main]),
    el('span', { className: 'reports-note', style: 'display:block;font-size:0.85em;' }, [
      t('reports.dmiAnimalPerHead', { amount: metricText(perHeadKg, unitSystem) }),
    ]),
  ]);
}

function certNote(testId, key) {
  return el('p', { className: 'reports-note', 'data-testid': testId }, [t(key)]);
}

function animalCell(row) {
  if (!row.isBulk) return row.name || '—';
  return el('span', {}, [
    el('span', {}, [row.name || '—']),
    el('span', { className: 'reports-note', style: 'display:block;font-size:0.85em;' }, [
      t('reports.dmiAnimalBulkHeads', { count: String(row.bulkHeadCount) }),
    ]),
  ]);
}

function columnsFor(unitSystem, certReleased, certRecordsReleased = false, optMatch = null) {
  const weight = unitLabel('weight', unitSystem);
  const cols = [
    {
      key: 'name',
      header: t('reports.colAnimal'),
      sortValue: (row) => row.name || '',
      cell: (row) => animalCell(row),
    },
    {
      key: 'groups',
      header: t('reports.colGroupsInPeriod'),
      sortValue: (row) => row.groupsLabel || '',
      cell: (row) => row.groupsLabel || '—',
    },
    {
      key: 'daysInGroup',
      header: t('reports.colDaysInGroup'),
      sortValue: (row) => row.daysInGroup,
      cell: (row) => String(row.daysInGroup ?? 0),
    },
    {
      key: 'pastureDm',
      header: t('reports.colPastureDm', { unit: weight }),
      sortValue: (row) => row.pastureKg,
      cell: (row) => dmCell(row.pastureKg, row.perHeadPastureKg, row.isBulk, unitSystem),
    },
    {
      key: 'storedDm',
      header: t('reports.colStoredDm', { unit: weight }),
      sortValue: (row) => row.storedKg,
      cell: (row) => dmCell(row.storedKg, row.perHeadStoredKg, row.isBulk, unitSystem),
    },
    {
      key: 'totalDm',
      header: t('reports.colTotalDm', { unit: weight }),
      sortValue: (row) => row.totalKg,
      cell: (row) => dmCell(row.totalKg, row.perHeadTotalKg, row.isBulk, unitSystem),
    },
    {
      key: 'pastureDmiPct',
      header: t('reports.colPastureDmiPct'),
      sortValue: (row) => row.pastureDmiPct,
      cell: (row) => pasturePctText(row.pastureDmiPct),
    },
    {
      key: 'pastureDays',
      header: t('reports.colPastureDays'),
      sortValue: (row) => row.pastureDays,
      cell: (row) => String(row.pastureDays ?? 0),
    },
    {
      key: 'storedOnlyDays',
      header: t('reports.colStoredOnlyDays'),
      sortValue: (row) => row.storedOnlyDays,
      cell: (row) => String(row.storedOnlyDays ?? 0),
    },
  ];
  if (certReleased) appendAnimalCertScreenColumns(cols);
  cols.push({
    key: 'flags',
    header: t('reports.colFlags'),
    sortValue: (row) => (row.estimatedWeight ? 2 : row.known ? 0 : 1),
    cell: (row) => flagNodes(row),
  });
  if (certRecordsReleased) cols.push(attachmentCountScreenColumn('animal', (row) => row.animalId));
  if (optMatch) {
    cols.push({
      key: 'optPastureShare',
      header: t('cert.callouts.colOptPastureShare'),
      testId: 'reports-dmi-animal-opt-callout',
      sortValue: (row) => row.pastureKg,
      cell: (row) => animalShareCell(row, optMatch.seasonEnd),
    });
  }
  return cols;
}

function reasonText(entry) {
  if (entry.reason === 'no_live_member') {
    return entry.groupName
      ? t('reports.dmiAnimalReasonNoLiveMemberGroup', { group: entry.groupName })
      : t('reports.dmiAnimalReasonNoLiveMember');
  }
  if (entry.reason === 'unknown') {
    return entry.groupName
      ? t('reports.dmiAnimalReasonUnknownGroup', { group: entry.groupName })
      : t('reports.dmiAnimalReasonUnknown');
  }
  return t('reports.dmiAnimalReasonNoDemand');
}

function flagCsvLabel(row) {
  const parts = [];
  if (row.estimatedWeight) parts.push('Estimated weight');
  if (row.partial) parts.push('Partial');
  if (row.hayUnknown) parts.push('Hay unknown');
  if (row.feedCheckNeeded) parts.push('Feed check needed');
  if (!row.known) parts.push('Unknown');
  return parts.length ? parts.join('; ') : 'Known';
}

/** CSV model matching the on-screen row order, with lot total and per-head average columns. */
export function dmiByAnimalCsvModel(rows, unitSystem, certReleased = false, certRecordsReleased = false, optSeasonEnd = null) {
  const weight = unitLabel('weight', unitSystem);
  const columns = [
    { key: 'name', header: 'Animal', type: 'text' },
    { key: 'groups', header: 'Group(s) in period', type: 'text' },
    { key: 'daysInGroup', header: 'Days in group', type: 'number' },
    { key: 'pastureDm', header: `Pasture DM (${weight})`, type: 'number' },
    { key: 'storedDm', header: `Stored feed DM (${weight})`, type: 'number' },
    { key: 'totalDm', header: `Total DM (${weight})`, type: 'number' },
    { key: 'pastureDmiPct', header: '% DMI from pasture', type: 'number' },
    { key: 'pastureDays', header: 'Pasture days', type: 'number' },
    { key: 'storedOnlyDays', header: 'Stored-only days', type: 'number' },
  ];
  if (certReleased) columns.push(...animalCertCsvColumns());
  columns.push(
    { key: 'bulkHeadCount', header: 'Lot head count', type: 'number' },
    { key: 'perHeadTotalDm', header: `Per-head total DM (${weight})`, type: 'number' },
    { key: 'flags', header: 'Flags', type: 'text' },
  );
  if (certRecordsReleased) columns.push(attachmentCountCsvColumn());
  if (optSeasonEnd) columns.push({ key: 'optPastureShareStatus', header: 'OPT pasture share status', type: 'text' });
  return {
    columns,
    rows: (rows || []).map((row) => {
      const out = {
        name: row.name || '',
        groups: row.groupsLabel || '',
        daysInGroup: row.daysInGroup ?? 0,
        pastureDm: metricNumber(row.pastureKg, unitSystem),
        storedDm: metricNumber(row.storedKg, unitSystem),
        totalDm: metricNumber(row.totalKg, unitSystem),
        pastureDmiPct: row.pastureDmiPct == null ? null : row.pastureDmiPct,
        pastureDays: row.pastureDays ?? 0,
        storedOnlyDays: row.storedOnlyDays ?? 0,
        bulkHeadCount: row.isBulk ? row.bulkHeadCount : null,
        perHeadTotalDm: row.isBulk ? metricNumber(row.perHeadTotalKg, unitSystem) : null,
        flags: flagCsvLabel(row),
      };
      if (certReleased) Object.assign(out, animalCertCsvValues(getAll('animals').find((animal) => animal.id === row.animalId)));
      if (certRecordsReleased) out.attachments = attachmentCountValue('animal', row.animalId);
      if (optSeasonEnd) out.optPastureShareStatus = calloutStatusWord(animalShareStatus(row, optSeasonEnd));
      return out;
    }),
  };
}

function animalIntakeContext(farm, period) {
  const events = getAll('events') || [];
  const animalClasses = getAll('animalClasses') || [];
  return {
    events,
    metricCtx: {
      events,
      paddockWindows: getAll('eventPaddockWindows') || [],
      groupWindows: getAll('eventGroupWindows') || [],
      memberships: getAll('animalGroupMemberships') || [],
      animals: getAll('animals') || [],
      animalClasses,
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
      batchNutritionalProfiles: getAll('batchNutritionalProfiles') || [],
      historicalAnimalBasis: getAll('historicalAnimalBasis') || [],
      historicalFeedings: getAll('historicalFeedings') || [],
      farmSettings: farm.farmSettings,
      windowStart: period.start,
      windowEnd: period.end,
      today: farm.today,
    },
  };
}

function renderUnallocatedSection(container, unallocated, unitSystem) {
  if (!unallocated.length) return;
  const box = el('section', {
    className: 'reports-sub-section',
    'data-testid': 'reports-dmi-animal-unallocated',
  });
  box.appendChild(el('h3', { className: 'reports-sub-title' }, [t('reports.dmiAnimalUnallocatedTitle')]));
  box.appendChild(el('p', { className: 'reports-note' }, [t('reports.dmiAnimalUnallocatedNote')]));
  const list = el('ul', { className: 'reports-note-list' });
  for (const entry of unallocated) {
    const label = reasonText(entry);
    const details = entry.reason === 'unknown'
      ? t('reports.dmiAnimalUnallocatedUnknownLine', { reason: label, days: String(entry.days) })
      : t('reports.dmiAnimalUnallocatedLine', {
          reason: label,
          pasture: metricText(entry.pastureKg, unitSystem),
          stored: metricText(entry.storedKg, unitSystem),
          total: metricText(entry.totalKg, unitSystem),
          days: String(entry.days),
        });
    list.appendChild(el('li', {}, [details]));
  }
  box.appendChild(list);
  container.appendChild(box);
}

function renderHistoricalSection(container, historicalGroups, unitSystem) {
  if (!historicalGroups.length) return;
  const box = el('section', {
    className: 'reports-sub-section',
    'data-testid': 'reports-dmi-animal-history',
  });
  box.appendChild(el('h3', { className: 'reports-sub-title' }, [t('reports.dmiAnimalHistoryTitle')]));
  box.appendChild(el('p', { className: 'reports-note' }, [t('reports.dmiAnimalHistoryNote')]));
  const list = el('ul', { className: 'reports-note-list' });
  for (const h of historicalGroups) {
    list.appendChild(el('li', {}, [
      t('reports.dmiAnimalHistoryLine', {
        label: h.label,
        pasture: metricText(h.pastureKg, unitSystem),
        stored: metricText(h.storedKg, unitSystem),
        total: metricText(h.totalKg, unitSystem),
        days: String(h.days),
      }),
    ]));
  }
  box.appendChild(list);
  container.appendChild(box);
}

export function renderDmiByAnimalReport({
  certReleased = isCertificationCaptureReleased(),
  certRecordsReleased = isCertificationRecordsReleased(),
} = {}) {
  const root = el('div', { className: 'reports-dmi-by-animal', 'data-testid': 'reports-dmi-by-animal' });
  const periodHost = el('div');
  const content = el('div');
  root.appendChild(periodHost);
  root.appendChild(content);

  const farm = readReportFarm();
  let sort = { key: 'name', dir: 'asc' };

  const draw = () => {
    clear(content);
    const period = resolveReportPeriod({
      today: farm.today,
      farmSettings: farm.farmSettings,
      hash: window.location.hash,
    });
    const result = period.invalid
      ? { rows: [], unallocated: [], historicalGroups: [] }
      : withZone(farm.tz, () => {
          const ctx = animalIntakeContext(farm, period);
          const computed = computeDmiByAnimal({
            groups: getAll('groups') || [],
            groupWindows: ctx.metricCtx.groupWindows,
            events: ctx.events,
            metricCtx: ctx.metricCtx,
            windowStart: period.start,
            countedThrough: period.countedThrough,
            memberships: ctx.metricCtx.memberships,
            animals: ctx.metricCtx.animals,
            animalClasses: ctx.metricCtx.animalClasses,
            animalWeightRecords: ctx.metricCtx.animalWeightRecords,
            calvingRecords: ctx.metricCtx.calvingRecords,
            animalLactationPeriods: ctx.metricCtx.animalLactationPeriods,
            historicalAnimalBasis: ctx.metricCtx.historicalAnimalBasis,
            historicalFeedings: ctx.metricCtx.historicalFeedings,
          });
          const counts = computePastureDayCounts({
            events: ctx.events,
            paddockWindows: ctx.metricCtx.paddockWindows,
            groupWindows: ctx.metricCtx.groupWindows,
            memberships: ctx.metricCtx.memberships,
            animals: ctx.metricCtx.animals,
            locations: ctx.metricCtx.locations,
            windowStart: period.start,
            countedThrough: period.countedThrough,
          });
          return {
            ...computed,
            rows: computed.rows.map((row) => {
              const count = counts.byAnimal.get(row.animalId) || { pastureDays: 0, storedOnlyDays: 0 };
              return {
                ...row,
                pastureDmiPct: pastureDmiPct(row.pastureKg, row.totalKg),
                pastureDays: count.pastureDays,
                storedOnlyDays: count.storedOnlyDays,
              };
            }),
          };
        });

    const optMatch = seasonMatchFor('opt', period, certRecordsReleased);
    const columns = columnsFor(farm.unitSystem, certReleased, certRecordsReleased, optMatch);
    const shown = period.invalid ? [] : sortRows(result.rows, columns, sort);
    const model = dmiByAnimalCsvModel(shown, farm.unitSystem, certReleased, certRecordsReleased, optMatch ? optMatch.seasonEnd : null);
    content.appendChild(csvExportButton({
      filename: csvFilename({
        farmName: farm.farmName,
        reportKey: 'dmiByAnimal',
        start: period.start,
        end: period.end,
      }),
      columns: model.columns,
      rows: model.rows,
    }));

    if (!period.invalid) {
      content.appendChild(certNote('reports-dmi-animal-implied-note', 'reports.certImpliedNote'));
      if (result.historicalGroups.length > 0) {
        content.appendChild(certNote('reports-dmi-animal-history-coverage-note', 'reports.certAnimalHistoryNote'));
      }
      if (result.unallocated.length > 0) {
        content.appendChild(certNote('reports-dmi-animal-unallocated-coverage-note', 'reports.certAnimalUnallocatedNote'));
      }
      if (shown.some((row) => row.isBulk === true)) {
        content.appendChild(certNote('reports-dmi-animal-lot-note', 'reports.certAnimalLotNote'));
      }
    }

    if (period.invalid) {
      content.appendChild(el('p', { className: 'reports-note' }, [t('reports.periodEmpty')]));
    } else if (!result.rows.length) {
      content.appendChild(el('p', { className: 'reports-note', 'data-testid': 'reports-dmi-animal-empty' }, [
        t('reports.dmiAnimalEmpty'),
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

    if (!period.invalid) {
      renderUnallocatedSection(content, result.unallocated, farm.unitSystem);
      renderHistoricalSection(content, result.historicalGroups, farm.unitSystem);
    }
  };

  mountReportPeriod(periodHost, {
    today: farm.today,
    farmSettings: farm.farmSettings,
    onChange: () => draw(),
  });
  draw();
  return root;
}
