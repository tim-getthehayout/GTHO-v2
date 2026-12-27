/**
 * @file Reports → DMI by group. Period A. Same intake as herd intake group scope.
 * Group-only history is not added to the figures. It is read only to say when
 * that history overlaps the period. Today comes from the farm clock.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { isCertificationRecordsReleased } from '../../data/schema-release.js';
import { computeDmiByAnimal } from '../../calcs/dmi-by-animal-report.js';
import { computeDmiByGroup } from '../../calcs/dmi-by-group-report.js';
import { withZone } from '../../calcs/primitives/time.js';
import { computePastureDayCounts, pastureDmiPct, pasturePctText } from './cert-phase1.js';
import { calloutStatusWord, groupShareCell, groupShareStatus, seasonMatchFor } from './cert-callouts.js';
import { unitLabel } from '../../utils/units-core.js';
import { csvFilename } from '../../utils/csv.js';
import {
  csvExportButton, metricNumber, metricText, renderSortableTable, sortRows, statusBadge, toggleSort,
} from './report-table.js';
import { mountReportPeriod, readReportFarm, resolveReportPeriod } from './report-period.js';

function certNote(testId, key) {
  return el('p', { className: 'reports-note', 'data-testid': testId }, [t(key)]);
}

function flagNodes(row) {
  const wrap = el('span', { className: 'reports-flag-row' });
  if (!row.known) wrap.appendChild(statusBadge('unknown'));
  else if (!row.partial && !row.hayUnknown && !row.feedCheckNeeded) wrap.appendChild(statusBadge('known'));
  if (row.partial) wrap.appendChild(statusBadge('partial'));
  if (row.hayUnknown) wrap.appendChild(statusBadge('hayUnknown'));
  if (row.feedCheckNeeded) wrap.appendChild(statusBadge('feedCheckNeeded'));
  return wrap;
}

function columnsFor(unitSystem, nopMatch = null) {
  const weight = unitLabel('weight', unitSystem);
  const cols = [
    {
      key: 'name',
      header: t('reports.colGroup'),
      sortValue: (row) => row.name || '',
      cell: (row) => row.name || '\u2014',
    },
    {
      key: 'head',
      header: t('reports.colHeadEnd'),
      sortValue: (row) => row.headCount,
      cell: (row) => String(row.headCount ?? 0),
    },
    {
      key: 'pastureDm',
      header: t('reports.colPastureDm', { unit: weight }),
      sortValue: (row) => row.pastureKg,
      cell: (row) => metricText(row.pastureKg, unitSystem),
    },
    {
      key: 'storedDm',
      header: t('reports.colStoredDm', { unit: weight }),
      sortValue: (row) => row.storedKg,
      cell: (row) => metricText(row.storedKg, unitSystem),
    },
    {
      key: 'totalDm',
      header: t('reports.colTotalDm', { unit: weight }),
      sortValue: (row) => row.totalKg,
      cell: (row) => metricText(row.totalKg, unitSystem),
    },
    {
      key: 'pastureDmiPct',
      header: t('reports.colPastureDmiPct'),
      sortValue: (row) => row.pastureDmiPct,
      cell: (row) => pasturePctText(row.pastureDmiPct),
    },
    {
      key: 'countedDays',
      header: t('reports.colDaysCounted'),
      sortValue: (row) => row.countedDays,
      cell: (row) => String(row.countedDays ?? 0),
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
    {
      key: 'flags',
      header: t('reports.colFlags'),
      sortValue: (row) => (row.known ? 0 : 1),
      cell: (row) => flagNodes(row),
    },
  ];
  if (nopMatch) {
    cols.push({
      key: 'nopPastureShare',
      header: t('cert.callouts.colNopPastureShare'),
      testId: 'reports-dmi-group-nop-callout',
      title: t('cert.callouts.groupNote'),
      sortValue: (row) => row.pastureKg,
      cell: (row) => groupShareCell(row),
    });
  }
  return cols;
}

/** CSV for the current rows. Yes/No text sits beside the icon on screen. */
export function dmiByGroupCsvModel(rows, unitSystem, nopPastureShare = false) {
  const weight = unitLabel('weight', unitSystem);
  const columns = [
      { key: 'name', header: 'Group', type: 'text' },
      { key: 'head', header: 'Head (end of period)', type: 'number' },
      { key: 'pastureDm', header: `Pasture DM (${weight})`, type: 'number' },
      { key: 'storedDm', header: `Stored feed DM (${weight})`, type: 'number' },
      { key: 'totalDm', header: `Total DM (${weight})`, type: 'number' },
      { key: 'pastureDmiPct', header: '% DMI from pasture', type: 'number' },
      { key: 'countedDays', header: 'Days counted', type: 'number' },
      { key: 'pastureDays', header: 'Pasture days', type: 'number' },
      { key: 'storedOnlyDays', header: 'Stored-only days', type: 'number' },
      { key: 'partial', header: 'Partial', type: 'text' },
      { key: 'hayUnknown', header: 'Hay unknown', type: 'text' },
      { key: 'feedCheckNeeded', header: 'Feed check needed', type: 'text' },
      { key: 'known', header: 'Known', type: 'text' },
    ];
  if (nopPastureShare) {
    columns.push({ key: 'nopPastureShareStatus', header: 'NOP pasture share status', type: 'text' });
  }
  return {
    columns,
    rows: (rows || []).map((row) => {
      const out = {
        name: row.name || '',
        head: row.headCount ?? 0,
        pastureDm: metricNumber(row.pastureKg, unitSystem),
        storedDm: metricNumber(row.storedKg, unitSystem),
        totalDm: metricNumber(row.totalKg, unitSystem),
        pastureDmiPct: row.pastureDmiPct == null ? null : row.pastureDmiPct,
        countedDays: row.countedDays ?? 0,
        pastureDays: row.pastureDays ?? 0,
        storedOnlyDays: row.storedOnlyDays ?? 0,
        partial: row.partial ? t('reports.flagYes') : t('reports.flagNo'),
        hayUnknown: row.hayUnknown ? t('reports.flagYes') : t('reports.flagNo'),
        feedCheckNeeded: row.feedCheckNeeded ? t('reports.flagYes') : t('reports.flagNo'),
        known: row.known ? t('reports.flagYes') : t('reports.flagNo'),
      };
      if (nopPastureShare) out.nopPastureShareStatus = calloutStatusWord(groupShareStatus(row));
      return out;
    }),
  };
}

function intakeContext(farm, period) {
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
      farmSettings: farm.farmSettings,
      windowStart: period.start,
      windowEnd: period.end,
      today: farm.today,
    },
  };
}

export function renderDmiByGroupReport({
  certRecordsReleased = isCertificationRecordsReleased(),
} = {}) {
  const root = el('div', { className: 'reports-dmi-by-group', 'data-testid': 'reports-dmi-by-group' });
  const periodHost = el('div');
  const content = el('div');
  root.appendChild(el('h3', { className: 'reports-title' }, [t('reports.tabDmiByGroup')]));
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
    const computed = period.invalid
      ? { rows: [], historyOverlaps: false }
      : withZone(farm.tz, () => {
        const ctx = intakeContext(farm, period);
        const rows = computeDmiByGroup({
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
        const historicalAnimalBasis = getAll('historicalAnimalBasis') || [];
        const historicalFeedings = getAll('historicalFeedings') || [];
        const animal = computeDmiByAnimal({
          groups: getAll('groups') || [],
          groupWindows: ctx.metricCtx.groupWindows,
          events: ctx.events,
          metricCtx: {
            ...ctx.metricCtx,
            historicalAnimalBasis,
            historicalFeedings,
          },
          windowStart: period.start,
          countedThrough: period.countedThrough,
          memberships: ctx.metricCtx.memberships,
          animals: ctx.metricCtx.animals,
          animalClasses: ctx.metricCtx.animalClasses,
          animalWeightRecords: ctx.metricCtx.animalWeightRecords,
          calvingRecords: ctx.metricCtx.calvingRecords,
          animalLactationPeriods: ctx.metricCtx.animalLactationPeriods,
          historicalAnimalBasis,
          historicalFeedings,
        });
        return {
          historyOverlaps: animal.historicalGroups.length > 0,
          rows: rows.map((row) => {
            const count = counts.byGroup.get(row.groupId) || { pastureDays: 0, storedOnlyDays: 0 };
            return {
              ...row,
              pastureDmiPct: pastureDmiPct(row.pastureKg, row.totalKg),
              pastureDays: count.pastureDays,
              storedOnlyDays: count.storedOnlyDays,
            };
          }),
        };
      });
    const rows = computed.rows;
    const nopMatch = seasonMatchFor('nop', period, certRecordsReleased);
    const columns = columnsFor(farm.unitSystem, nopMatch);
    const shown = period.invalid ? [] : sortRows(rows, columns, sort);
    const model = dmiByGroupCsvModel(shown, farm.unitSystem, !!nopMatch);
    content.appendChild(csvExportButton({
      filename: csvFilename({
        farmName: farm.farmName,
        reportKey: 'dmiByGroup',
        start: period.start,
        end: period.end,
      }),
      columns: model.columns,
      rows: model.rows,
    }));
    if (!period.invalid) {
      content.appendChild(certNote('reports-dmi-group-implied-note', 'reports.certImpliedNote'));
      if (computed.historyOverlaps) {
        content.appendChild(certNote('reports-dmi-group-history-note', 'reports.certGroupHistoryNote'));
      }
      if (nopMatch) {
        content.appendChild(el('p', {
          className: 'reports-note',
          'data-testid': 'reports-dmi-group-nop-callout-note',
        }, [t('cert.callouts.groupNote')]));
      }
    }
    if (period.invalid) {
      content.appendChild(el('p', { className: 'reports-note' }, [t('reports.periodEmpty')]));
    } else if (!rows.length) {
      content.appendChild(el('p', { className: 'reports-note', 'data-testid': 'reports-dmi-empty' }, [t('reports.dmiEmpty')]));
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
