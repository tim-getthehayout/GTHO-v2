/**
 * @file Season certification threshold callouts (PR 2C).
 * Reads the store and the unregistered calc. Hidden unless certification
 * records are released and the operation has at least one standard.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getOperation } from '../../data/store.js';
import { isCertificationRecordsReleased } from '../../data/schema-release.js';
import { downloadCsv, toCsv } from '../../utils/csv.js';
import {
  CALLOUT_STATUS,
  CERT_THRESHOLDS,
  comparePastureShare,
  declaredSeasonRanges,
  declaredSeasonYears,
  evaluateCertificationCallouts,
  matchingDeclaredSeason,
  optPastureStatus,
  pastureSharePct,
} from '../../calcs/certification-thresholds.js';
import {
  CERT_STANDARD_LABELS,
  CERT_STANDARD_SHORT,
  getOperationStandards,
  hasAnyStandard,
  hasStandard,
} from '../cert/certification-helpers.js';
import { shapeBadge } from '../cert/certification-fields.js';
import { formatFarmDate, readReportFarm } from './report-period.js';
import { renderSortableTable, toggleSort } from './report-table.js';

const CHECK_KEYS = {
  'season-length': 'cert.callouts.checkSeasonLength',
  'pasture-class': 'cert.callouts.checkPastureClass',
  'pasture-animal': 'cert.callouts.checkPastureAnimal',
  'organic-feed': 'cert.callouts.checkOrganicFeed',
  'forage-grain': 'cert.callouts.checkForageGrain',
  disqualified: 'cert.callouts.checkDisqualified',
  prerequisite: 'cert.callouts.checkPrerequisite',
};

const STATUS_KEYS = {
  met: 'cert.callouts.statusMet',
  below: 'cert.callouts.statusBelow',
  attention: 'cert.callouts.statusAttention',
  not_configured: 'cert.callouts.statusNotConfigured',
  not_started: 'cert.callouts.statusNotStarted',
  in_progress: 'cert.callouts.statusInProgress',
  exempt: 'cert.callouts.statusExempt',
  not_applicable: 'cert.callouts.statusNotApplicable',
  no_threshold: 'cert.callouts.statusNoThreshold',
  none_found: 'cert.callouts.statusNoneFound',
};

const STAGE_KEYS = {
  vegetative: 'cert.stageVegetative',
  boot: 'cert.stageBoot',
  late_boot: 'cert.stageLateBoot',
  headed_pre_dough: 'cert.stageHeaded',
  dough_or_later: 'cert.stageDough',
  mature: 'cert.stageMature',
  not_applicable: 'cert.stageNotApplicable',
  unknown: 'cert.stageUnknown',
};

const CSV_COLUMNS = [
  { key: 'seasonYear', header: 'Season year', type: 'number' },
  { key: 'standard', header: 'Standard', type: 'text' },
  { key: 'check', header: 'Check', type: 'text' },
  { key: 'subject', header: 'Subject', type: 'text' },
  { key: 'value', header: 'Value', type: 'text' },
  { key: 'threshold', header: 'Threshold', type: 'text' },
  { key: 'status', header: 'Status', type: 'text' },
  { key: 'detail', header: 'Detail', type: 'text' },
];

let rememberedYear = null;

export function resetCertificationCalloutState() {
  rememberedYear = null;
}

export function calloutStatusWord(status) {
  const key = STATUS_KEYS[status];
  return key ? t(key) : t('cert.callouts.statusAttention');
}

export function calloutBadge(testId, status) {
  const mark = CALLOUT_STATUS[status] || CALLOUT_STATUS.attention;
  return shapeBadge(testId, mark.icon, calloutStatusWord(status));
}

function checkLabel(check) {
  return t(CHECK_KEYS[check] || check);
}

function standardLabel(code) {
  return CERT_STANDARD_LABELS[code] || '';
}

function standardShort(code) {
  return CERT_STANDARD_SHORT[code] || '';
}

function stageLabel(stage) {
  const key = STAGE_KEYS[stage];
  return key ? t(key) : '';
}

function batchLabel(item) {
  if (item.batchNumber) return `${item.name} (${item.batchNumber})`;
  return item.name || '';
}

function flagList(items) {
  return (items || []).map((item) => {
    const name = batchLabel(item);
    if (item.reason === 'grain') return t('cert.callouts.flagGrain', { name });
    if (item.reason === 'not_grain_free') return t('cert.callouts.flagNotGrainFree', { name });
    if (item.reason === 'crop') return t('cert.callouts.flagCrop', { name, stage: stageLabel(item.stage) });
    if (item.reason === 'not_organic') return t('cert.callouts.flagNotOrganic', { name });
    return name;
  }).join('; ');
}

export function calloutDetail(summary) {
  const standard = standardShort(summary.standard);
  if (summary.check === 'prerequisite') return t('cert.optWithoutNop');
  if (summary.check === 'season-length') {
    if (summary.status === 'not_configured') return t('cert.callouts.seasonNotConfigured', { year: summary.year });
    if (summary.status === 'not_started') return t('cert.callouts.seasonNotStarted');
    if (summary.status === 'no_threshold') return t('cert.callouts.agaNoThreshold', { days: summary.days ?? '' });
    const values = { days: summary.days, standard, min: summary.min };
    if (summary.status === 'met') return t('cert.callouts.seasonMet', values);
    if (summary.status === 'below') return t('cert.callouts.seasonBelow', values);
    if (summary.status === 'in_progress') return t('cert.callouts.seasonInProgress', values);
  }
  if (summary.check === 'pasture-class' || summary.check === 'pasture-animal') {
    if (summary.status === 'not_configured') return t('cert.callouts.pastureNotConfigured', { year: summary.year });
    if (summary.status === 'not_started') return t('cert.callouts.seasonNotStarted');
    if (summary.counts) {
      return t('cert.callouts.pastureSummary', {
        met: summary.counts.met,
        below: summary.counts.below,
        attention: summary.counts.attention,
        min: summary.min,
      });
    }
  }
  if (summary.check === 'organic-feed' || summary.check === 'forage-grain') {
    if (summary.status === 'none_found') return t('cert.callouts.noneFound');
    return t('cert.callouts.flagsFound', { list: flagList(summary.flagItems) });
  }
  if (summary.check === 'disqualified') {
    if (summary.status === 'none_found') return t('cert.callouts.noneFound');
    return t('cert.callouts.disqualifiedCount', { count: summary.count, standard });
  }
  return '';
}

function rangesText(ranges) {
  return (ranges || [])
    .map((range) => `${formatFarmDate(range.start)} to ${formatFarmDate(range.end)}`)
    .join('; ');
}

function shareText(row) {
  if (!row.display) return t('cert.callouts.notEnoughData');
  if (!row.partial) return row.display;
  return `${row.display} ${t('cert.callouts.partial')}`;
}

function classDetail(row) {
  const parts = [];
  if (row.status === 'exempt') parts.push(t('cert.callouts.exemptBull'));
  if (row.status === 'attention') parts.push(t('cert.callouts.notEnoughData'));
  if (row.partial) parts.push(t('cert.callouts.partial'));
  return parts.join(' ');
}

function animalDetail(row) {
  const parts = [];
  if (row.status === 'not_applicable') parts.push(t('cert.callouts.optYoung'));
  if (row.ageNotRecorded) parts.push(t('cert.callouts.ageNotRecorded'));
  if (row.status === 'attention') parts.push(t('cert.callouts.notEnoughData'));
  if (row.isBulk && row.lotHead != null) parts.push(t('cert.callouts.lot', { count: String(row.lotHead) }));
  if (row.partial) parts.push(t('cert.callouts.partial'));
  return parts.join(' ');
}

function csvRow(view, fields) {
  return {
    seasonYear: view.seasonYear,
    standard: '',
    check: '',
    subject: '',
    value: '',
    threshold: '',
    status: '',
    detail: '',
    ...fields,
  };
}

export function certificationCalloutsCsvModel(view) {
  const rows = [];
  for (const summary of view?.summaries || []) {
    rows.push(csvRow(view, {
      standard: standardLabel(summary.standard),
      check: checkLabel(summary.check),
      value: summary.value ?? '',
      threshold: summary.threshold ?? '',
      status: calloutStatusWord(summary.status),
      detail: calloutDetail(summary),
    }));
  }
  for (const row of view?.nopClasses || []) {
    rows.push(csvRow(view, {
      standard: standardLabel('nop'),
      check: checkLabel('pasture-class'),
      subject: row.label || '',
      value: row.display || '',
      threshold: row.status === 'exempt' ? '' : '30%',
      status: calloutStatusWord(row.status),
      detail: classDetail(row),
    }));
  }
  for (const row of view?.optAnimals || []) {
    rows.push(csvRow(view, {
      standard: standardLabel('opt'),
      check: checkLabel('pasture-animal'),
      subject: row.name || '',
      value: row.display || '',
      threshold: row.status === 'not_applicable' ? '' : '60%',
      status: calloutStatusWord(row.status),
      detail: animalDetail(row),
    }));
  }
  return { columns: CSV_COLUMNS, rows };
}

function checkRow(summary) {
  const id = `reports-cert-callout-${summary.standard}-${summary.check}`;
  return el('div', { className: 'cert-callout-row', 'data-testid': id }, [
    el('span', { className: 'cert-callout-check' }, [checkLabel(summary.check)]),
    calloutBadge(`${id}-badge`, summary.status),
    el('span', { className: 'cert-callout-detail' }, [calloutDetail(summary)]),
  ]);
}

function statusCell(testId, status, extra) {
  const wrap = el('span', { className: 'cert-callout-status' });
  wrap.appendChild(calloutBadge(testId, status));
  if (extra) wrap.appendChild(el('span', { className: 'cert-callout-detail' }, [` ${extra}`]));
  return wrap;
}

function nopTable(rows, sort, onSort) {
  const host = el('div');
  renderSortableTable(host, {
    tableTestId: 'reports-cert-nop-classes-table',
    columns: [
      {
        key: 'label',
        header: t('cert.callouts.colTypeAndClass'),
        sortValue: (row) => row.label || '',
        cell: (row) => row.label || '',
      },
      {
        key: 'share',
        header: t('cert.callouts.colPastureShare'),
        sortValue: (row) => row.share,
        cell: (row) => shareText(row),
      },
      {
        key: 'status',
        header: t('cert.callouts.colStatus'),
        sortValue: (row) => row.status || '',
        cell: (row) => statusCell(
          `reports-cert-nop-class-${row.classId || 'none'}-badge`,
          row.status,
          row.status === 'exempt' ? t('cert.callouts.exemptBull') : '',
        ),
      },
    ],
    rows,
    sort,
    onSort,
  });
  return host;
}

function optTable(rows, sort, onSort) {
  const host = el('div');
  renderSortableTable(host, {
    tableTestId: 'reports-cert-opt-animals-table',
    columns: [
      {
        key: 'name',
        header: t('cert.callouts.colAnimal'),
        sortValue: (row) => row.name || '',
        cell: (row) => row.name || '',
      },
      {
        key: 'share',
        header: t('cert.callouts.colPastureShare'),
        sortValue: (row) => row.share,
        cell: (row) => shareText(row),
      },
      {
        key: 'status',
        header: t('cert.callouts.colStatus'),
        sortValue: (row) => row.status || '',
        cell: (row) => statusCell(`reports-cert-opt-animal-${row.animalId}-badge`, row.status, ''),
      },
      {
        key: 'note',
        header: t('cert.callouts.colNote'),
        sortValue: (row) => animalDetail(row),
        cell: (row) => animalDetail(row),
      },
    ],
    rows,
    sort,
    onSort,
  });
  return host;
}

export function renderCertificationCalloutBody(view, sortState = {}, options = {}) {
  const body = el('div', { 'data-testid': 'reports-cert-callouts-body' });
  fillCertificationCallouts(body, view, sortState, options);
  return body;
}

function fillCertificationCallouts(body, view, sortState, options = {}) {
  const includeCsv = options.includeCsv !== false;
  clear(body);
  const nopSort = sortState.nop || { key: 'label', dir: 'asc' };
  const optSort = sortState.opt || { key: 'name', dir: 'asc' };
  if (!view || !view.ranges || !view.ranges.length) {
    body.appendChild(el('p', {
      className: 'reports-note',
      'data-testid': 'reports-cert-callouts-season-line',
    }, [t('cert.callouts.noSeason', { year: view?.seasonYear ?? '' })]));
  } else {
    body.appendChild(el('p', {
      className: 'reports-note',
      'data-testid': 'reports-cert-callouts-season-line',
    }, [t('cert.callouts.seasonLine', {
      year: view.seasonYear,
      days: view.declaredDays ?? 0,
      ranges: rangesText(view.ranges),
    })]));
  }
  if (view?.seasonState === 'in_progress') {
    body.appendChild(el('p', {
      className: 'reports-note',
      'data-testid': 'reports-cert-callouts-in-progress',
    }, [t('cert.callouts.inProgress', { date: formatFarmDate(view.countedThrough) })]));
  }
  for (const code of view?.standards || []) {
    const block = el('section', { 'data-testid': `reports-cert-callouts-${code}` });
    block.appendChild(el('h4', { className: 'reports-sub-title' }, [standardLabel(code)]));
    for (const summary of (view.summaries || []).filter((row) => row.standard === code)) {
      block.appendChild(checkRow(summary));
    }
    if (code === 'nop' && view.nopClasses?.length) {
      block.appendChild(nopTable(view.nopClasses, nopSort, (key) => {
        sortState.nop = toggleSort(nopSort, key);
        fillCertificationCallouts(body, view, sortState, options);
      }));
    }
    if (code === 'opt' && view.optAnimals?.length) {
      block.appendChild(optTable(view.optAnimals, optSort, (key) => {
        sortState.opt = toggleSort(optSort, key);
        fillCertificationCallouts(body, view, sortState, options);
      }));
    }
    body.appendChild(block);
  }
  body.appendChild(el('p', {
    className: 'reports-note',
    'data-testid': 'reports-cert-callouts-implied-note',
  }, [t('reports.certImpliedNote')]));
  if ((view?.notes || []).includes('history')) {
    body.appendChild(el('p', {
      className: 'reports-note',
      'data-testid': 'reports-cert-callouts-history-note',
    }, [t('cert.callouts.historyNote')]));
  }
  if ((view?.notes || []).includes('unallocated')) {
    body.appendChild(el('p', {
      className: 'reports-note',
      'data-testid': 'reports-cert-callouts-unallocated-note',
    }, [t('cert.callouts.unallocatedNote')]));
  }
  if (includeCsv) {
    const model = certificationCalloutsCsvModel(view || { summaries: [] });
    body.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      style: { minHeight: '44px' },
      'data-testid': 'reports-cert-callouts-csv',
      onClick: () => downloadCsv('certification-threshold-callouts.csv', toCsv(model.columns, model.rows)),
    }, [t('reports.exportCsv')]));
  }
}

function speciesLabels() {
  return {
    beef_cattle: t('animal.species.beef_cattle'),
    dairy_cattle: t('animal.species.dairy_cattle'),
    sheep: t('animal.species.sheep'),
    goat: t('animal.species.goat'),
    other: t('animal.species.other'),
  };
}

function intakeArgs(farm) {
  const events = getAll('events') || [];
  const animalClasses = getAll('animalClasses') || [];
  const historicalAnimalBasis = getAll('historicalAnimalBasis') || [];
  const historicalFeedings = getAll('historicalFeedings') || [];
  const metricCtx = {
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
    windowStart: farm.today,
    windowEnd: farm.today,
    today: farm.today,
  };
  const shared = {
    groups: getAll('groups') || [],
    groupWindows: metricCtx.groupWindows,
    events,
    memberships: metricCtx.memberships,
    animals: metricCtx.animals,
    animalClasses,
    animalWeightRecords: metricCtx.animalWeightRecords,
    calvingRecords: metricCtx.calvingRecords,
    animalLactationPeriods: metricCtx.animalLactationPeriods,
  };
  return {
    dmiGroupArgs: { ...shared, metricCtx },
    dmiAnimalArgs: {
      ...shared,
      metricCtx: { ...metricCtx, historicalAnimalBasis, historicalFeedings },
      historicalAnimalBasis,
      historicalFeedings,
    },
  };
}

function yearChoices(seasons, operationId, today) {
  const declared = declaredSeasonYears(seasons, operationId);
  if (declared.length) return declared;
  const current = Number(String(today || '').slice(0, 4));
  if (!Number.isInteger(current)) return [];
  return [current, current - 1];
}

function defaultYear(seasons, operationId, today, options) {
  const declared = declaredSeasonYears(seasons, operationId);
  if (!declared.length) return options[0];
  const todayYmd = String(today || '').slice(0, 10);
  for (const year of declared) {
    const ranges = declaredSeasonRanges(seasons, operationId, year);
    if (ranges.length && ranges[0].start <= todayYmd) return year;
  }
  return declared[0];
}

function buildView(operation, year, farm) {
  const seasons = getAll('grazingSeasons') || [];
  const intake = intakeArgs(farm);
  return evaluateCertificationCallouts({
    seasonYear: year,
    today: farm.today,
    standards: getOperationStandards(operation),
    grazingSeasons: seasons,
    operationId: operation.id,
    animals: getAll('animals') || [],
    animalClasses: getAll('animalClasses') || [],
    speciesLabels: speciesLabels(),
    classNotRecordedLabel: t('cert.callouts.classNotRecorded'),
    dmiAnimalArgs: intake.dmiAnimalArgs,
    dmiGroupArgs: intake.dmiGroupArgs,
    tz: farm.tz,
    feedEntries: getAll('eventFeedEntries') || [],
    supplementLogs: getAll('supplementLogs') || [],
    batches: getAll('batches') || [],
    feedTypes: getAll('feedTypes') || [],
  });
}

export function renderCertificationCalloutsSection({
  certRecordsReleased = isCertificationRecordsReleased(),
} = {}) {
  if (!certRecordsReleased) return null;
  const operation = getOperation();
  if (!operation || !hasAnyStandard(getOperationStandards(operation))) return null;
  const farm = readReportFarm();
  const seasons = getAll('grazingSeasons') || [];
  const options = yearChoices(seasons, operation.id, farm.today);
  if (!options.length) return null;
  if (rememberedYear == null || !options.includes(Number(rememberedYear))) {
    rememberedYear = defaultYear(seasons, operation.id, farm.today, options);
  }

  const section = el('section', {
    className: 'cert-callouts',
    'data-testid': 'reports-season-cert-callouts',
  });
  section.appendChild(el('h3', { className: 'reports-sub-title' }, [t('cert.callouts.title')]));
  section.appendChild(el('p', {
    className: 'reports-note',
    'data-testid': 'reports-cert-callouts-advisory',
  }, [t('cert.callouts.advisory')]));

  const select = el('select', {
    id: 'reports-cert-callouts-year',
    className: 'cert-callouts-year',
    'data-testid': 'reports-cert-callouts-year',
    onChange: (event) => {
      rememberedYear = Number(event.target.value);
      draw();
    },
  });
  for (const year of options) {
    select.appendChild(el('option', { value: String(year) }, [String(year)]));
  }
  select.value = String(rememberedYear);
  section.appendChild(el('div', { className: 'field' }, [
    el('label', { className: 'form-label', for: 'reports-cert-callouts-year' }, [t('cert.callouts.seasonYear')]),
    select,
  ]));
  const body = el('div');
  section.appendChild(body);
  const sortState = {};
  function draw() {
    fillCertificationCallouts(body, buildView(operation, rememberedYear, farm), sortState);
  }
  draw();
  return section;
}

/** A declared season whose one merged span equals the report period. */
export function seasonMatchFor(standard, period, certRecordsReleased) {
  if (!certRecordsReleased || !period || period.invalid || !period.start || !period.end) return null;
  const operation = getOperation();
  if (!operation || !hasStandard(getOperationStandards(operation), standard)) return null;
  return matchingDeclaredSeason(getAll('grazingSeasons') || [], operation.id, period.start, period.end);
}

export function groupShareStatus(row) {
  return comparePastureShare(
    pastureSharePct(row?.pastureKg, row?.totalKg),
    CERT_THRESHOLDS.nop.pasturePct,
  );
}

export function groupShareCell(row) {
  return calloutBadge(`reports-dmi-group-nop-callout-${row?.groupId || 'row'}`, groupShareStatus(row));
}

export function animalShareStatus(row, seasonEnd) {
  const animal = (getAll('animals') || []).find((item) => item.id === row?.animalId);
  return optPastureStatus({
    birthDate: animal?.birthDate || null,
    share: pastureSharePct(row?.pastureKg, row?.totalKg),
    seasonEnd,
  }).status;
}

export function animalShareCell(row, seasonEnd) {
  const animal = (getAll('animals') || []).find((item) => item.id === row?.animalId);
  const age = optPastureStatus({
    birthDate: animal?.birthDate || null,
    share: pastureSharePct(row?.pastureKg, row?.totalKg),
    seasonEnd,
  });
  const wrap = el('span', { className: 'cert-callout-status' });
  wrap.appendChild(calloutBadge(`reports-dmi-animal-opt-callout-${row?.animalId || 'row'}`, age.status));
  if (age.ageNotRecorded) {
    wrap.appendChild(document.createTextNode(' '));
    wrap.appendChild(el('span', {}, [t('cert.callouts.ageNotRecorded')]));
  }
  return wrap;
}
