/**
 * @file Reports → Certifier audit packet.
 * Reads the store, runs the existing DMI, day-count, trace and callout
 * functions, and renders screen and print from the pure packet builder.
 * Zero innerHTML.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, getById, getOperation } from '../../data/store.js';
import { isCertificationRecordsReleased } from '../../data/schema-release.js';
import { computeDmiByAnimal } from '../../calcs/dmi-by-animal-report.js';
import { computeDmiByGroup } from '../../calcs/dmi-by-group-report.js';
import { withZone } from '../../calcs/primitives/time.js';
import { farmSeasonWindow } from '../../calcs/farm-season.js';
import { computeStoredFeedTrace, traceLines } from '../../calcs/stored-feed-trace-report.js';
import { evaluateCertificationCallouts } from '../../calcs/certification-thresholds.js';
import {
  buildCertifierPacket,
  calloutSeasonYearsForRange,
  defaultPacketPeriod,
} from '../../calcs/certifier-audit-packet.js';
import { computePastureDayCounts, pastureDmiPct, pasturePctText, batchNumberById } from './cert-phase1.js';
import {
  certificationCalloutsCsvModel,
  renderCertificationCalloutBody,
  calloutStatusWord,
  groupShareCell,
  groupShareStatus,
  animalShareCell,
  animalShareStatus,
} from './cert-callouts.js';
import { attachmentCountValue } from './cert-records.js';
import {
  metricNumber, metricText, renderSortableTable, sortRows, statusBadge, toggleSort,
} from './report-table.js';
import {
  formatFarmDate, mountReportPeriod, readPeriodFromHash, readReportFarm, resolveReportPeriod, writePeriodHash,
} from './report-period.js';
import { csvFilename, downloadCsv, toCsv } from '../../utils/csv.js';
import { unitLabel } from '../../utils/units-core.js';
import { feedUnitLabel } from '../../utils/feed-units.js';
import { formatDate, formatDateTime } from '../../utils/date-utils.js';
import { buildStampLabel } from '../../ui/build-stamp.js';
import { supabase } from '../../data/supabase-client.js';
import { animalDisplayName } from '../animals/animal-label.js';
import { archivedBadge, alertBanner } from '../cert/certification-fields.js';
import {
  ATTACHMENT_KINDS,
  CERT_STANDARD_LABELS,
  CONFINEMENT_REASONS,
  EXIT_TYPES,
  FORAGE_CROP_STAGES,
  ORIGIN_TYPES,
  SOURCE_PROGRAM_STATUSES,
  SUPPLEMENT_KINDS,
  TREATMENT_CLASSES,
  formatLabel,
  formatStandardsList,
  formatText,
  formatTriState,
  inclusiveDays,
  noonUtcToDateInput,
  supplementPerHead,
} from '../cert/certification-helpers.js';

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

const SOURCE_KEYS = {
  purchase: 'reports.sourcePurchase',
  harvest: 'reports.sourceHarvest',
  opening: 'reports.sourceOpening',
  transfer: 'reports.sourceTransfer',
  'returned-feed': 'reports.sourceReturned',
};

const CATEGORY_KEYS = {
  hay: 'feed.categoryHay',
  silage: 'feed.categorySilage',
  grain: 'feed.categoryGrain',
  supplement: 'feed.categorySupplement',
  other: 'feed.categoryOther',
};

const RECORD_KEYS = {
  operation: 'cert.packet.recordOperation',
  batch: 'cert.packet.recordBatch',
  animal: 'cert.packet.recordAnimal',
  treatment: 'cert.packet.recordTreatment',
  supplement_log: 'cert.packet.recordSupplement',
  grazing_season: 'cert.packet.recordSeason',
};

let printBound = false;

function bindPrintCleanup() {
  if (printBound || typeof window === 'undefined') return;
  printBound = true;
  window.addEventListener('afterprint', removePacketPrint);
  window.addEventListener('hashchange', () => {
    const hash = window.location.hash || '';
    if (!hash.startsWith('#/reports/certifier-packet')) removePacketPrint();
  });
}

function removePacketPrint() {
  document.getElementById('certifier-packet-print')?.remove();
  document.body.classList.remove('printing-certifier-packet');
}

function csvButton(testId, filename, columns, rows) {
  return el('button', {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    'data-testid': testId,
    onClick: () => downloadCsv(filename, toCsv(columns, rows)),
  }, [t('reports.exportCsv')]);
}

function note(testId, message) {
  return el('p', { className: 'reports-note', ...(testId ? { 'data-testid': testId } : {}) }, [message]);
}

function blank(value) {
  return value == null || value === '' ? '' : String(value);
}

function csvSafe(value) {
  if (value == null) return '';
  const text = String(value);
  return text === EM ? '' : text;
}

function dateCsv(value) {
  return blank(value).slice(0, 10);
}

function screenDate(value) {
  const day = dateCsv(value);
  return day ? formatFarmDate(day) : '';
}

function archivedOn(row, batch = false) {
  if (!row) return false;
  return batch ? row.archived === true : row.archivedAt != null;
}

function archivedCell(on, testId) {
  return on ? archivedBadge(testId) : '';
}

function archivedWord(on) {
  return on ? 'Archived' : '';
}

function flagNodes(row, animal) {
  const wrap = el('span', { className: 'reports-flag-row' });
  const extra = animal && row.estimatedWeight;
  if (!row.known) wrap.appendChild(statusBadge('unknown'));
  else if (!extra && !row.partial && !row.hayUnknown && !row.feedCheckNeeded) wrap.appendChild(statusBadge('known'));
  if (extra) wrap.appendChild(statusBadge('estimatedWeight'));
  if (row.partial) wrap.appendChild(statusBadge('partial'));
  if (row.hayUnknown) wrap.appendChild(statusBadge('hayUnknown'));
  if (row.feedCheckNeeded) wrap.appendChild(statusBadge('feedCheckNeeded'));
  return wrap;
}

function flagWords(row) {
  const parts = [];
  if (row.estimatedWeight) parts.push(t('reports.flagEstimatedWeight'));
  if (row.partial) parts.push(t('reports.flagPartial'));
  if (row.hayUnknown) parts.push(t('reports.flagHayUnknown'));
  if (row.feedCheckNeeded) parts.push(t('reports.flagFeedCheck'));
  if (!row.known) parts.push(t('reports.statusUnknown'));
  else if (!parts.length) parts.push(t('reports.statusKnown'));
  return parts.join('; ');
}

function sexLabel(sex) {
  if (sex === 'male') return t('animal.sexMale');
  if (sex === 'female') return t('animal.sexFemale');
  return '';
}

function classLabel(animal) {
  if (!animal?.classId) return '';
  const cls = getById('animalClasses', animal.classId);
  if (!cls) return '';
  const speciesKey = cls.species ? `animal.species.${cls.species}` : '';
  const species = speciesKey ? t(speciesKey) : '';
  const speciesText = species && species !== speciesKey ? species : '';
  if (cls.name && speciesText) return `${cls.name} (${speciesText})`;
  return cls.name || speciesText || '';
}

function disqualifiedNode(animal) {
  const codes = animal?.disqualifiedStandards;
  if (!Array.isArray(codes) || !codes.length) return '';
  return el('span', {}, [
    el('span', { 'aria-hidden': 'true' }, ['\u2298']),
    ' ',
    el('span', {}, [formatStandardsList(codes)]),
  ]);
}

function kindText(code) {
  if (!code || !Object.hasOwn(SUPPLEMENT_KINDS, code)) return '';
  return t(KIND_KEYS[code]);
}

function sourceText(code) {
  const key = SOURCE_KEYS[code];
  return key ? t(key) : '';
}

function categoryText(code) {
  const key = CATEGORY_KEYS[code];
  return key ? t(key) : '';
}

function feedTypeOf(batch) {
  if (!batch?.feedTypeId) return null;
  return getById('feedTypes', batch.feedTypeId) || null;
}

function treatmentDay(row, tz) {
  if (!row?.treatedAt) return '';
  try {
    return formatDate(row.treatedAt, tz || 'UTC');
  } catch {
    return '';
  }
}

function fileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  const mb = n / 1048576;
  if (mb >= 0.1) return `${mb.toFixed(1)} MB`;
  const kb = n / 1024;
  if (kb >= 1) return `${Math.round(kb)} KB`;
  return `${Math.max(1, Math.round(n))} B`;
}

function offlineNow() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isNetworkFailure(error) {
  if (offlineNow()) return true;
  const name = String(error?.name || '');
  const message = String(error?.message || error || '').toLowerCase();
  return name === 'TypeError'
    || message.includes('network')
    || message.includes('failed to fetch')
    || message.includes('load failed');
}

function showAttachmentError(slot, row, message) {
  clear(slot);
  slot.appendChild(alertBanner(`certifier-packet-attachment-error-${row.id}`, message));
}

async function downloadAttachment(row, slot) {
  clear(slot);
  if (offlineNow()) {
    showAttachmentError(slot, row, t('cert.offline'));
    return;
  }
  try {
    const bucket = supabase?.storage?.from?.('certification-attachments');
    if (!bucket?.createSignedUrl) {
      showAttachmentError(slot, row, t('cert.fileNotAvailable'));
      return;
    }
    const result = await bucket.createSignedUrl(row.storagePath, 300, { download: row.fileName });
    const url = result?.data?.signedUrl;
    if (result?.error || !url) {
      showAttachmentError(slot, row, t('cert.fileNotAvailable'));
      return;
    }
    const link = el('a', { href: url, download: row.fileName || 'file', rel: 'noopener' });
    document.body.appendChild(link);
    try {
      link.click();
    } finally {
      link.remove();
    }
  } catch (error) {
    showAttachmentError(slot, row, isNetworkFailure(error) ? t('cert.offline') : t('cert.fileNotAvailable'));
  }
}

function filenameFor(farm, key, period) {
  return csvFilename({
    farmName: farm.farmName,
    reportKey: key,
    start: period.start,
    end: period.end,
  });
}

function mountTable(parent, { columns, rows, sort, onSort, testId, forPrint }) {
  const shown = sortRows(rows, columns, sort);
  if (forPrint) {
    const table = el('table', { className: 'reports-table', 'data-testid': testId });
    const head = el('tr');
    for (const col of columns) head.appendChild(el('th', { scope: 'col' }, [col.header]));
    table.appendChild(el('thead', {}, [head]));
    const body = el('tbody');
    for (const row of shown) {
      const tr = el('tr');
      for (const col of columns) {
        const td = el('td');
        const rendered = col.cell ? col.cell(row) : row?.[col.key];
        if (rendered instanceof Node) td.appendChild(rendered);
        else td.appendChild(document.createTextNode(rendered == null || rendered === '' ? EM : String(rendered)));
        tr.appendChild(td);
      }
      body.appendChild(tr);
    }
    table.appendChild(body);
    parent.appendChild(el('div', { className: 'reports-table-scroll' }, [table]));
    return shown;
  }
  renderSortableTable(parent, {
    columns,
    rows,
    sort,
    onSort,
    tableTestId: testId,
  });
  return shown;
}

function stripInteractive(node) {
  node.querySelectorAll('button').forEach((btn) => btn.remove());
  node.querySelectorAll('.reports-sort-ind').forEach((mark) => mark.remove());
  node.querySelectorAll('th').forEach((th) => {
    const label = [...th.childNodes]
      .filter((child) => !(child.classList && child.classList.contains('reports-sort-ind')))
      .map((child) => child.textContent || '')
      .join('')
      .trim();
    const plain = document.createElement('th');
    plain.scope = 'col';
    plain.textContent = label;
    th.replaceWith(plain);
  });
}

function sectionBox(testId, title) {
  return el('section', { className: 'certifier-packet-section', 'data-testid': testId }, [
    el('h3', { className: 'reports-sub-title' }, [title]),
  ]);
}

function subTitle(text) {
  return el('h4', { className: 'reports-sub-title' }, [text]);
}

function emptyLine(message) {
  return el('p', { className: 'reports-note' }, [message]);
}

function headerBlock(packet) {
  const header = packet.header;
  const standards = header.neutral
    ? t('cert.packet.neutralStandards')
    : (header.standards || []).map((code) => CERT_STANDARD_LABELS[code]).filter(Boolean).join(', ');
  const lines = [
    el('h2', { className: 'reports-title' }, [t('cert.packet.title')]),
    el('p', {}, [t('cert.packet.operationLine', { name: header.operationName || '' })]),
    el('p', {}, [t('cert.packet.standardsLine', { standards })]),
    el('p', {}, [t('cert.packet.periodLine', {
      start: formatFarmDate(header.start),
      end: formatFarmDate(header.end),
    })]),
  ];
  if (header.clipped && header.countedThrough) {
    lines.push(el('p', {}, [t('cert.packet.countedThrough', { date: formatFarmDate(header.countedThrough) })]));
  }
  lines.push(el('p', {}, [t('cert.packet.generatedLine', {
    when: formatDateTime(header.generatedAt || new Date(), header.tz || 'UTC'),
  })]));
  lines.push(el('p', {}, [t('cert.packet.buildLine', { stamp: header.buildStamp || '' })]));
  lines.push(note(null, t('cert.packet.advisory')));
  return el('header', { 'data-testid': 'certifier-packet-header' }, lines);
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

function historyList(parent, packet, unitSystem) {
  const historical = packet.historicalGroups || [];
  const unallocated = packet.unallocated || [];
  if (unallocated.length) {
    const box = el('section', { className: 'reports-sub-section', 'data-testid': 'certifier-packet-unallocated' });
    box.appendChild(subTitle(t('reports.dmiAnimalUnallocatedTitle')));
    box.appendChild(note(null, t('reports.dmiAnimalUnallocatedNote')));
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
    parent.appendChild(box);
  }
  if (historical.length) {
    const box = el('section', { className: 'reports-sub-section', 'data-testid': 'certifier-packet-history' });
    box.appendChild(subTitle(t('reports.dmiAnimalHistoryTitle')));
    box.appendChild(note(null, t('reports.dmiAnimalHistoryNote')));
    const list = el('ul', { className: 'reports-note-list' });
    for (const item of historical) {
      list.appendChild(el('li', {}, [
        t('reports.dmiAnimalHistoryLine', {
          label: item.label,
          pasture: metricText(item.pastureKg, unitSystem),
          stored: metricText(item.storedKg, unitSystem),
          total: metricText(item.totalKg, unitSystem),
          days: String(item.days),
        }),
      ]));
    }
    box.appendChild(list);
    parent.appendChild(box);
  }
}

function recordTypeLabel(row) {
  const key = RECORD_KEYS[row?.subjectType];
  return key ? t(key) : '';
}

function recordLabel(row, tz, operationName) {
  const id = row?.subjectId;
  if (row?.subjectType === 'operation') return operationName || '';
  if (row?.subjectType === 'batch') {
    const batch = getById('batches', id);
    if (!batch) return '';
    const number = batch.batchNumber ? `#${batch.batchNumber}` : '';
    return [batch.name, number].filter(Boolean).join(' ');
  }
  if (row?.subjectType === 'animal') {
    const animal = getById('animals', id);
    return animal ? animalDisplayName(animal) : '';
  }
  if (row?.subjectType === 'treatment') {
    const treatment = getById('animalTreatments', id);
    const animal = treatment ? getById('animals', treatment.animalId) : null;
    const when = treatment ? screenDate(treatmentDay(treatment, tz)) : '';
    const who = animal ? animalDisplayName(animal) : '';
    return [when, who].filter(Boolean).join(' ');
  }
  if (row?.subjectType === 'supplement_log') {
    const log = getById('supplementLogs', id);
    if (!log) return '';
    return [log.supplementName, screenDate(log.fedOn)].filter(Boolean).join(' ');
  }
  if (row?.subjectType === 'grazing_season') {
    const season = getById('grazingSeasons', id);
    if (!season) return '';
    return `${season.seasonYear}: ${formatFarmDate(season.startDate)} – ${formatFarmDate(season.endDate)}`;
  }
  return '';
}

function groupNameList(groups) {
  if (!Array.isArray(groups)) return '';
  return groups.map((item) => (typeof item === 'string' ? item : item?.name || '')).filter(Boolean).join(', ');
}

function world() {
  return {
    animals: getAll('animals') || [],
    classes: getAll('animalClasses') || [],
    groups: getAll('groups') || [],
    memberships: getAll('animalGroupMemberships') || [],
    events: getAll('events') || [],
    paddockWindows: getAll('eventPaddockWindows') || [],
    groupWindows: getAll('eventGroupWindows') || [],
    locations: getAll('locations') || [],
    feedEntries: getAll('eventFeedEntries') || [],
    feedChecks: getAll('eventFeedChecks') || [],
    feedCheckItems: getAll('eventFeedCheckItems') || [],
    batches: getAll('batches') || [],
    feedTypes: getAll('feedTypes') || [],
    forageTypes: getAll('forageTypes') || [],
    profiles: getAll('batchNutritionalProfiles') || [],
    weights: getAll('animalWeightRecords') || [],
    calving: getAll('animalCalvingRecords') || [],
    lactation: getAll('animalLactationPeriods') || [],
    historicalBasis: getAll('historicalAnimalBasis') || [],
    historicalFeedings: getAll('historicalFeedings') || [],
    supplements: getAll('supplementLogs') || [],
    treatments: getAll('animalTreatments') || [],
    seasons: getAll('grazingSeasons') || [],
    attachments: getAll('certificationAttachments') || [],
    balances: getAll('batchLocationBalances') || [],
    moves: getAll('batchMoves') || [],
    harvestEvents: getAll('harvestEvents') || [],
    harvestFields: getAll('harvestEventFields') || [],
  };
}

function metricContext(data, farm, period) {
  return {
    events: data.events,
    paddockWindows: data.paddockWindows,
    groupWindows: data.groupWindows,
    memberships: data.memberships,
    animals: data.animals,
    animalClasses: data.classes,
    animalWeightRecords: data.weights,
    calvingRecords: data.calving,
    animalLactationPeriods: data.lactation,
    locations: data.locations,
    feedEntries: data.feedEntries,
    feedChecks: data.feedChecks,
    feedCheckItems: data.feedCheckItems,
    batches: data.batches,
    feedTypes: data.feedTypes,
    forageTypes: data.forageTypes,
    batchNutritionalProfiles: data.profiles,
    farmSettings: farm.farmSettings,
    windowStart: period.start,
    windowEnd: period.end,
    today: farm.today,
  };
}

function intakeShared(data, metricCtx) {
  return {
    groups: data.groups,
    groupWindows: data.groupWindows,
    events: data.events,
    metricCtx,
    windowStart: metricCtx.windowStart,
    countedThrough: metricCtx.today,
    memberships: data.memberships,
    animals: data.animals,
    animalClasses: data.classes,
    animalWeightRecords: data.weights,
    calvingRecords: data.calving,
    animalLactationPeriods: data.lactation,
  };
}

function assemblePacket(farm, period) {
  const data = world();
  const operation = getOperation() || null;
  const operationId = operation?.id ?? null;
  const runnable = !!(period && !period.invalid && period.start && period.countedThrough
    && period.countedThrough >= period.start);
  const computed = !runnable
    ? { groupRows: [], animalRows: [], historicalGroups: [], unallocated: [], feedDeliveries: [] }
    : withZone(farm.tz, () => {
      const metricCtx = metricContext(data, farm, period);
      const shared = {
        groups: data.groups,
        groupWindows: data.groupWindows,
        events: data.events,
        memberships: data.memberships,
        animals: data.animals,
        animalClasses: data.classes,
        animalWeightRecords: data.weights,
        calvingRecords: data.calving,
        animalLactationPeriods: data.lactation,
      };
      const groupRows = computeDmiByGroup({
        ...shared,
        metricCtx,
        windowStart: period.start,
        countedThrough: period.countedThrough,
      });
      const animal = computeDmiByAnimal({
        ...shared,
        metricCtx: {
          ...metricCtx,
          historicalAnimalBasis: data.historicalBasis,
          historicalFeedings: data.historicalFeedings,
        },
        windowStart: period.start,
        countedThrough: period.countedThrough,
        historicalAnimalBasis: data.historicalBasis,
        historicalFeedings: data.historicalFeedings,
      });
      const counts = computePastureDayCounts({
        events: data.events,
        paddockWindows: data.paddockWindows,
        groupWindows: data.groupWindows,
        memberships: data.memberships,
        animals: data.animals,
        locations: data.locations,
        windowStart: period.start,
        countedThrough: period.countedThrough,
      });
      const trace = computeStoredFeedTrace({
        batches: data.batches,
        batchLocationBalances: data.balances,
        batchMoves: data.moves,
        locations: data.locations,
        feedTypes: data.feedTypes,
        harvestEvents: data.harvestEvents,
        harvestEventFields: data.harvestFields,
        feedEntries: data.feedEntries,
        events: data.events,
        groupWindows: data.groupWindows,
        groups: data.groups,
        paddockWindows: data.paddockWindows,
        windowStart: period.start,
        countedThrough: period.countedThrough,
        mode: 'range',
        includeArchived: true,
        supplierReleased: true,
        today: farm.today,
        tz: farm.tz,
      });
      return {
        groupRows: groupRows.map((row) => {
          const count = counts.byGroup.get(row.groupId) || { pastureDays: 0, storedOnlyDays: 0 };
          return {
            ...row,
            pastureDmiPct: pastureDmiPct(row.pastureKg, row.totalKg),
            pastureDays: count.pastureDays,
            storedOnlyDays: count.storedOnlyDays,
          };
        }),
        animalRows: (animal.rows || []).map((row) => {
          const count = counts.byAnimal.get(row.animalId) || { pastureDays: 0, storedOnlyDays: 0 };
          return {
            ...row,
            pastureDmiPct: pastureDmiPct(row.pastureKg, row.totalKg),
            pastureDays: count.pastureDays,
            storedOnlyDays: count.storedOnlyDays,
          };
        }),
        historicalGroups: animal.historicalGroups || [],
        unallocated: animal.unallocated || [],
        feedDeliveries: traceLines(trace),
      };
    });
  const years = period?.invalid ? { match: null, overlapping: [] } : calloutSeasonYearsForRange({
    grazingSeasons: data.seasons,
    operationId,
    start: period.start,
    end: period.end,
  });
  const shownYears = (operation?.certificationStandards || []).length
    ? (years.match != null ? [years.match] : years.overlapping)
    : [];
  const calloutViewsByYear = {};
  if (shownYears.length) {
    withZone(farm.tz, () => {
      const metricCtx = metricContext(data, farm, period);
      const animalCtx = {
        ...metricCtx,
        historicalAnimalBasis: data.historicalBasis,
        historicalFeedings: data.historicalFeedings,
      };
      const base = intakeShared(data, metricCtx);
      for (const year of shownYears) {
        calloutViewsByYear[year] = evaluateCertificationCallouts({
          seasonYear: year,
          today: farm.today,
          standards: operation?.certificationStandards || [],
          grazingSeasons: data.seasons,
          operationId,
          animals: data.animals,
          animalClasses: data.classes,
          speciesLabels: {
            beef_cattle: t('animal.species.beef_cattle'),
            dairy_cattle: t('animal.species.dairy_cattle'),
            sheep: t('animal.species.sheep'),
            goat: t('animal.species.goat'),
            other: t('animal.species.other'),
          },
          classNotRecordedLabel: t('cert.callouts.classNotRecorded'),
          dmiGroupArgs: { ...base, metricCtx },
          dmiAnimalArgs: {
            ...base,
            metricCtx: animalCtx,
            historicalAnimalBasis: data.historicalBasis,
            historicalFeedings: data.historicalFeedings,
          },
          tz: farm.tz,
          feedEntries: data.feedEntries,
          supplementLogs: data.supplements,
          batches: data.batches,
          feedTypes: data.feedTypes,
        });
      }
    });
  }
  return buildCertifierPacket({
    operation,
    operationId,
    period,
    tz: farm.tz,
    today: farm.today,
    generatedAt: new Date(),
    buildStamp: buildStampLabel(),
    grazingSeasons: data.seasons,
    animals: data.animals,
    memberships: data.memberships,
    treatments: data.treatments,
    supplementLogs: data.supplements,
    batches: data.batches,
    feedEntries: data.feedEntries,
    paddockWindows: data.paddockWindows,
    events: data.events,
    locations: data.locations,
    groupWindows: data.groupWindows,
    groups: data.groups,
    attachments: data.attachments,
    groupRows: computed.groupRows,
    animalRows: computed.animalRows,
    historicalGroups: computed.historicalGroups,
    unallocated: computed.unallocated,
    feedDeliveries: computed.feedDeliveries,
    calloutViewsByYear,
  });
}

function herdColumns() {
  return [
    ['tag', 'Tag', (row) => row.tagNum || '', (row) => blank(row.tagNum)],
    ['name', 'Name', (row) => row.name || '', (row) => blank(row.name)],
    ['eid', 'EID', (row) => row.eid || '', (row) => formatText(row.eid)],
    ['class', 'Class', (row) => classLabel(row), (row) => formatText(classLabel(row))],
    ['sex', 'Sex', (row) => sexLabel(row.sex), (row) => formatText(sexLabel(row.sex))],
    ['lot', 'Lot head count', (row) => (row.isBulk ? Number(row.bulkHeadCount) : null), (row) => (row.isBulk ? String(row.bulkHeadCount ?? '') : '')],
    ['birth', 'Birth date', (row) => row.birthDate || '', (row) => screenDate(row.birthDate)],
    ['origin', 'Origin', (row) => row.originType || '', (row) => formatLabel(ORIGIN_TYPES, row.originType)],
    ['usa', 'Born & raised USA', (row) => (row.bornRaisedUsa == null ? '' : String(row.bornRaisedUsa)), (row) => formatTriState(row.bornRaisedUsa)],
    ['sourceFarm', 'Source farm', (row) => row.sourceFarm || '', (row) => formatText(row.sourceFarm)],
    ['sourceStatus', 'Source program status', (row) => row.sourceProgramStatus || '', (row) => formatLabel(SOURCE_PROGRAM_STATUSES, row.sourceProgramStatus)],
    ['acquired', 'Acquired date', (row) => row.acquiredDate || '', (row) => screenDate(row.acquiredDate)],
    ['affidavit', 'AGA affidavit', (row) => (row.agaAffidavitReceived == null ? '' : String(row.agaAffidavitReceived)), (row) => formatTriState(row.agaAffidavitReceived)],
    ['affidavitRef', 'AGA affidavit ref', (row) => row.agaAffidavitRef || '', (row) => formatText(row.agaAffidavitRef)],
    ['cull', 'Cull date', (row) => row.cullDate || '', (row) => screenDate(row.cullDate)],
    ['cullReason', 'Cull reason', (row) => row.cullReason || '', (row) => formatText(row.cullReason)],
    ['exit', 'Exit type', (row) => row.exitType || '', (row) => formatLabel(EXIT_TYPES, row.exitType)],
    ['destination', 'Exit destination', (row) => row.exitDestination || '', (row) => formatText(row.exitDestination)],
    ['disqualified', 'Disqualified standards', (row) => formatStandardsList(row.disqualifiedStandards, { csv: true }), (row) => disqualifiedNode(row)],
    ['disqualifiedDate', 'Disqualified date', (row) => noonUtcToDateInput(row.disqualifiedAt), (row) => screenDate(noonUtcToDateInput(row.disqualifiedAt))],
    ['reason', 'Disqualification reason', (row) => row.disqualificationReason || '', (row) => formatText(row.disqualificationReason)],
    ['notified', 'Certifier notified date', (row) => noonUtcToDateInput(row.certifierNotifiedAt), (row) => screenDate(noonUtcToDateInput(row.certifierNotifiedAt))],
    ['attachments', 'Attachments', (row) => attachmentCountValue('animal', row.id), (row) => String(attachmentCountValue('animal', row.id))],
    ['archived', 'Archived', (row) => (archivedOn(row) ? 1 : 0), (row) => archivedCell(archivedOn(row), `certifier-packet-herd-archived-${row.id}`)],
  ].map(([key, header, sortValue, cell]) => ({ key, header, sortValue, cell }));
}

function herdCsv(rows) {
  const columns = [
    ['tag', 'Tag', 'text'],
    ['name', 'Name', 'text'],
    ['eid', 'EID', 'text'],
    ['class', 'Class', 'text'],
    ['sex', 'Sex', 'text'],
    ['lot', 'Lot head count', 'number'],
    ['birth', 'Birth date', 'date'],
    ['origin', 'Origin', 'text'],
    ['usa', 'Born & raised USA', 'text'],
    ['sourceFarm', 'Source farm', 'text'],
    ['sourceStatus', 'Source program status', 'text'],
    ['acquired', 'Acquired date', 'date'],
    ['affidavit', 'AGA affidavit', 'text'],
    ['affidavitRef', 'AGA affidavit ref', 'text'],
    ['cull', 'Cull date', 'date'],
    ['cullReason', 'Cull reason', 'text'],
    ['exit', 'Exit type', 'text'],
    ['destination', 'Exit destination', 'text'],
    ['disqualified', 'Disqualified standards', 'text'],
    ['disqualifiedDate', 'Disqualified date', 'date'],
    ['reason', 'Disqualification reason', 'text'],
    ['notified', 'Certifier notified date', 'date'],
    ['attachments', 'Attachments', 'number'],
    ['archived', 'Archived', 'text'],
  ].map(([key, header, type]) => ({ key, header, type }));
  return {
    columns,
    rows: rows.map((row) => ({
      tag: csvSafe(row.tagNum),
      name: csvSafe(row.name),
      eid: formatText(row.eid, { csv: true }),
      class: csvSafe(classLabel(row)),
      sex: csvSafe(sexLabel(row.sex)),
      lot: row.isBulk ? row.bulkHeadCount : null,
      birth: dateCsv(row.birthDate),
      origin: formatLabel(ORIGIN_TYPES, row.originType, { csv: true }),
      usa: formatTriState(row.bornRaisedUsa, { csv: true }),
      sourceFarm: formatText(row.sourceFarm, { csv: true }),
      sourceStatus: formatLabel(SOURCE_PROGRAM_STATUSES, row.sourceProgramStatus, { csv: true }),
      acquired: dateCsv(row.acquiredDate),
      affidavit: formatTriState(row.agaAffidavitReceived, { csv: true }),
      affidavitRef: formatText(row.agaAffidavitRef, { csv: true }),
      cull: dateCsv(row.cullDate),
      cullReason: formatText(row.cullReason, { csv: true }),
      exit: formatLabel(EXIT_TYPES, row.exitType, { csv: true }),
      destination: formatText(row.exitDestination, { csv: true }),
      disqualified: formatStandardsList(row.disqualifiedStandards, { csv: true }),
      disqualifiedDate: dateCsv(noonUtcToDateInput(row.disqualifiedAt)),
      reason: formatText(row.disqualificationReason, { csv: true }),
      notified: dateCsv(noonUtcToDateInput(row.certifierNotifiedAt)),
      attachments: attachmentCountValue('animal', row.id),
      archived: archivedWord(archivedOn(row)),
    })),
  };
}

function weightHeader(label, unitSystem) {
  return `${label} (${unitLabel('weight', unitSystem)})`;
}

function groupColumns(unitSystem, nopOn) {
  const cols = [
    { key: 'name', header: 'Group', sortValue: (row) => row.name || '', cell: (row) => row.name || '' },
    { key: 'head', header: 'Head (end of period)', sortValue: (row) => row.headCount, cell: (row) => String(row.headCount ?? 0) },
    { key: 'pastureDm', header: weightHeader('Pasture DM', unitSystem), sortValue: (row) => row.pastureKg, cell: (row) => metricText(row.pastureKg, unitSystem) },
    { key: 'storedDm', header: weightHeader('Stored feed DM', unitSystem), sortValue: (row) => row.storedKg, cell: (row) => metricText(row.storedKg, unitSystem) },
    { key: 'totalDm', header: weightHeader('Total DM', unitSystem), sortValue: (row) => row.totalKg, cell: (row) => metricText(row.totalKg, unitSystem) },
    { key: 'pastureDmiPct', header: '% DMI from pasture', sortValue: (row) => row.pastureDmiPct, cell: (row) => pasturePctText(row.pastureDmiPct) },
    { key: 'countedDays', header: 'Days counted', sortValue: (row) => row.countedDays, cell: (row) => String(row.countedDays ?? 0) },
    { key: 'pastureDays', header: 'Pasture days', sortValue: (row) => row.pastureDays, cell: (row) => String(row.pastureDays ?? 0) },
    { key: 'storedOnlyDays', header: 'Stored-only days', sortValue: (row) => row.storedOnlyDays, cell: (row) => String(row.storedOnlyDays ?? 0) },
    { key: 'flags', header: 'Flags', sortValue: (row) => (row.known ? 0 : 1), cell: (row) => flagNodes(row, false) },
  ];
  if (nopOn) {
    cols.push({
      key: 'nopPastureShare',
      header: t('cert.callouts.colNopPastureShare'),
      testId: 'certifier-packet-nop-share',
      sortValue: (row) => row.pastureKg,
      cell: (row) => groupShareCell(row),
    });
  }
  return cols;
}

function groupCsv(rows, unitSystem, nopOn) {
  const columns = [
    { key: 'name', header: 'Group', type: 'text' },
    { key: 'head', header: 'Head (end of period)', type: 'number' },
    { key: 'pastureDm', header: weightHeader('Pasture DM', unitSystem), type: 'number' },
    { key: 'storedDm', header: weightHeader('Stored feed DM', unitSystem), type: 'number' },
    { key: 'totalDm', header: weightHeader('Total DM', unitSystem), type: 'number' },
    { key: 'pastureDmiPct', header: '% DMI from pasture', type: 'number' },
    { key: 'countedDays', header: 'Days counted', type: 'number' },
    { key: 'pastureDays', header: 'Pasture days', type: 'number' },
    { key: 'storedOnlyDays', header: 'Stored-only days', type: 'number' },
    { key: 'flags', header: 'Flags', type: 'text' },
  ];
  if (nopOn) columns.push({ key: 'nop', header: 'NOP pasture share', type: 'text' });
  return {
    columns,
    rows: rows.map((row) => {
      const out = {
        name: csvSafe(row.name),
        head: row.headCount ?? 0,
        pastureDm: metricNumber(row.pastureKg, unitSystem),
        storedDm: metricNumber(row.storedKg, unitSystem),
        totalDm: metricNumber(row.totalKg, unitSystem),
        pastureDmiPct: row.pastureDmiPct == null ? null : row.pastureDmiPct,
        countedDays: row.countedDays ?? 0,
        pastureDays: row.pastureDays ?? 0,
        storedOnlyDays: row.storedOnlyDays ?? 0,
        flags: flagWords(row),
      };
      if (nopOn) out.nop = calloutStatusWord(groupShareStatus(row));
      return out;
    }),
  };
}

function animalColumns(unitSystem, optOn, seasonEnd) {
  const cols = [
    { key: 'name', header: 'Animal', sortValue: (row) => row.name || '', cell: (row) => row.name || '' },
    { key: 'groups', header: 'Group(s) in period', sortValue: (row) => row.groupsLabel || '', cell: (row) => row.groupsLabel || '' },
    { key: 'daysInGroup', header: 'Days in group', sortValue: (row) => row.daysInGroup, cell: (row) => String(row.daysInGroup ?? 0) },
    { key: 'pastureDm', header: weightHeader('Pasture DM', unitSystem), sortValue: (row) => row.pastureKg, cell: (row) => metricText(row.pastureKg, unitSystem) },
    { key: 'storedDm', header: weightHeader('Stored feed DM', unitSystem), sortValue: (row) => row.storedKg, cell: (row) => metricText(row.storedKg, unitSystem) },
    { key: 'totalDm', header: weightHeader('Total DM', unitSystem), sortValue: (row) => row.totalKg, cell: (row) => metricText(row.totalKg, unitSystem) },
    { key: 'pastureDmiPct', header: '% DMI from pasture', sortValue: (row) => row.pastureDmiPct, cell: (row) => pasturePctText(row.pastureDmiPct) },
    { key: 'pastureDays', header: 'Pasture days', sortValue: (row) => row.pastureDays, cell: (row) => String(row.pastureDays ?? 0) },
    { key: 'storedOnlyDays', header: 'Stored-only days', sortValue: (row) => row.storedOnlyDays, cell: (row) => String(row.storedOnlyDays ?? 0) },
    { key: 'flags', header: 'Flags', sortValue: (row) => (row.known ? 0 : 1), cell: (row) => flagNodes(row, true) },
    { key: 'attachments', header: 'Attachments', sortValue: (row) => attachmentCountValue('animal', row.animalId), cell: (row) => String(attachmentCountValue('animal', row.animalId)) },
    {
      key: 'archived',
      header: 'Archived',
      sortValue: (row) => (archivedOn(getById('animals', row.animalId)) ? 1 : 0),
      cell: (row) => archivedCell(archivedOn(getById('animals', row.animalId)), `certifier-packet-animal-archived-${row.animalId}`),
    },
  ];
  if (optOn) {
    cols.push({
      key: 'optPastureShare',
      header: t('cert.callouts.colOptPastureShare'),
      testId: 'certifier-packet-opt-share',
      sortValue: (row) => row.pastureKg,
      cell: (row) => animalShareCell(row, seasonEnd),
    });
  }
  return cols;
}

function animalCsv(rows, unitSystem, optOn, seasonEnd) {
  const columns = [
    { key: 'name', header: 'Animal', type: 'text' },
    { key: 'groups', header: 'Group(s) in period', type: 'text' },
    { key: 'daysInGroup', header: 'Days in group', type: 'number' },
    { key: 'pastureDm', header: weightHeader('Pasture DM', unitSystem), type: 'number' },
    { key: 'storedDm', header: weightHeader('Stored feed DM', unitSystem), type: 'number' },
    { key: 'totalDm', header: weightHeader('Total DM', unitSystem), type: 'number' },
    { key: 'pastureDmiPct', header: '% DMI from pasture', type: 'number' },
    { key: 'pastureDays', header: 'Pasture days', type: 'number' },
    { key: 'storedOnlyDays', header: 'Stored-only days', type: 'number' },
    { key: 'flags', header: 'Flags', type: 'text' },
    { key: 'attachments', header: 'Attachments', type: 'number' },
    { key: 'archived', header: 'Archived', type: 'text' },
  ];
  if (optOn) columns.push({ key: 'opt', header: 'OPT pasture share', type: 'text' });
  return {
    columns,
    rows: rows.map((row) => {
      const animal = getById('animals', row.animalId);
      const out = {
        name: csvSafe(row.name),
        groups: csvSafe(row.groupsLabel),
        daysInGroup: row.daysInGroup ?? 0,
        pastureDm: metricNumber(row.pastureKg, unitSystem),
        storedDm: metricNumber(row.storedKg, unitSystem),
        totalDm: metricNumber(row.totalKg, unitSystem),
        pastureDmiPct: row.pastureDmiPct == null ? null : row.pastureDmiPct,
        pastureDays: row.pastureDays ?? 0,
        storedOnlyDays: row.storedOnlyDays ?? 0,
        flags: flagWords(row),
        attachments: attachmentCountValue('animal', row.animalId),
        archived: archivedWord(archivedOn(animal)),
      };
      if (optOn) out.opt = calloutStatusWord(animalShareStatus(row, seasonEnd));
      return out;
    }),
  };
}

function paintPacket(parent, packet, ctx) {
  const { farm, period, forPrint, sorts, calloutSorts, redraw } = ctx;
  const unitSystem = farm.unitSystem;
  const nopOn = !packet.neutral && packet.standards.includes('nop') && packet.calloutYears?.match != null && !period.invalid;
  const optOn = !packet.neutral && packet.standards.includes('opt') && packet.calloutYears?.match != null && !period.invalid;
  const matched = (packet.presets || []).find((preset) => preset.seasonYear === packet.calloutYears?.match);
  const seasonEnd = matched?.end || null;
  const showCallouts = !packet.neutral && !period.invalid;

  parent.appendChild(headerBlock(packet));

  const summary = sectionBox('certifier-packet-summary', t('cert.packet.sectionSummary'));
  const appendCalloutsCsv = () => {
    if (forPrint) return;
    const model = certificationCalloutsCsvModel({ summaries: [] });
    const rows = (packet.callouts || []).flatMap((item) => certificationCalloutsCsvModel(item.view || { summaries: [] }).rows);
    summary.appendChild(csvButton(
      'certifier-packet-csv-callouts',
      filenameFor(farm, 'certifier-packet-callouts', period),
      model.columns,
      rows,
    ));
  };
  if (!showCallouts && packet.neutral) {
    summary.appendChild(note('certifier-packet-neutral', t('cert.packet.neutral')));
  } else if (showCallouts && !(packet.callouts || []).length) {
    summary.appendChild(note('certifier-packet-callouts-none', t('cert.packet.calloutsNone')));
    appendCalloutsCsv();
  } else if (showCallouts) {
    summary.appendChild(note('certifier-packet-callouts-advisory', t('cert.callouts.advisory')));
    if (packet.calloutYears?.match == null) {
      summary.appendChild(note('certifier-packet-callouts-custom', t('cert.packet.calloutsCustom', {
        start: formatFarmDate(period.start),
        end: formatFarmDate(period.end),
      })));
    }
    for (const item of packet.callouts || []) {
      if (packet.calloutYears?.match == null) {
        summary.appendChild(subTitle(t('cert.packet.seasonHeading', { year: item.seasonYear })));
      }
      if (item.split) summary.appendChild(note('certifier-packet-callouts-split', t('cert.packet.calloutsSplit')));
      if (item.view) {
        const sortState = calloutSorts[item.seasonYear] || (calloutSorts[item.seasonYear] = {});
        const body = renderCertificationCalloutBody(item.view, sortState, { includeCsv: false });
        if (forPrint) stripInteractive(body);
        summary.appendChild(body);
      }
    }
    appendCalloutsCsv();
  }
  summary.appendChild(subTitle(t('cert.packet.presetsLabel')));
  const seasonColumns = [
    { key: 'seasonYear', header: 'Year', sortValue: (row) => row.seasonYear, cell: (row) => String(row.seasonYear) },
    { key: 'startDate', header: 'Start', sortValue: (row) => row.startDate || '', cell: (row) => screenDate(row.startDate) },
    { key: 'endDate', header: 'End', sortValue: (row) => row.endDate || '', cell: (row) => screenDate(row.endDate) },
    { key: 'days', header: 'Days', sortValue: (row) => inclusiveDays(row.startDate, row.endDate), cell: (row) => { const days = inclusiveDays(row.startDate, row.endDate); return days == null ? '' : String(days); } },
    { key: 'notes', header: 'Notes', sortValue: (row) => row.notes || '', cell: (row) => formatText(row.notes) },
    { key: 'attachments', header: 'Attachments', sortValue: (row) => attachmentCountValue('grazing_season', row.id), cell: (row) => String(attachmentCountValue('grazing_season', row.id)) },
    { key: 'archived', header: 'Archived', sortValue: (row) => (archivedOn(row) ? 1 : 0), cell: (row) => archivedCell(archivedOn(row), `certifier-packet-season-archived-${row.id}`) },
  ];
  const seasonSort = sorts.seasons || { key: 'seasonYear', dir: 'desc' };
  const seasonRows = packet.sections.seasons || [];
  if (!forPrint) {
    const shown = sortRows(seasonRows, seasonColumns, seasonSort);
    summary.appendChild(csvButton(
      'certifier-packet-csv-seasons',
      filenameFor(farm, 'certifier-packet-seasons', period),
      [
        { key: 'seasonYear', header: 'Year', type: 'number' },
        { key: 'startDate', header: 'Start', type: 'date' },
        { key: 'endDate', header: 'End', type: 'date' },
        { key: 'days', header: 'Days', type: 'number' },
        { key: 'notes', header: 'Notes', type: 'text' },
        { key: 'attachments', header: 'Attachments', type: 'number' },
        { key: 'archived', header: 'Archived', type: 'text' },
      ],
      shown.map((row) => ({
        seasonYear: row.seasonYear,
        startDate: dateCsv(row.startDate),
        endDate: dateCsv(row.endDate),
        days: inclusiveDays(row.startDate, row.endDate),
        notes: formatText(row.notes, { csv: true }),
        attachments: attachmentCountValue('grazing_season', row.id),
        archived: archivedWord(archivedOn(row)),
      })),
    ));
  }
  if (!seasonRows.length) summary.appendChild(emptyLine(t('cert.packet.emptySeasons')));
  mountTable(summary, {
    columns: seasonColumns,
    rows: seasonRows,
    sort: seasonSort,
    testId: 'certifier-packet-seasons-table',
    forPrint,
    onSort: (key) => { sorts.seasons = toggleSort(seasonSort, key); redraw(); },
  });
  parent.appendChild(summary);

  const herd = sectionBox('certifier-packet-herd', t('cert.packet.sectionHerd'));
  const herdCols = herdColumns();
  const herdSort = sorts.herd || { key: 'tag', dir: 'asc' };
  const herdRows = packet.sections.herd || [];
  if (!forPrint) {
    const shown = sortRows(herdRows, herdCols, herdSort);
    const model = herdCsv(shown);
    herd.appendChild(csvButton('certifier-packet-csv-herd', filenameFor(farm, 'certifier-packet-herd', period), model.columns, model.rows));
  }
  if (!herdRows.length) herd.appendChild(emptyLine(t('cert.packet.emptyHerd')));
  mountTable(herd, {
    columns: herdCols, rows: herdRows, sort: herdSort, testId: 'certifier-packet-herd-table', forPrint,
    onSort: (key) => { sorts.herd = toggleSort(herdSort, key); redraw(); },
  });
  parent.appendChild(herd);

  const pasture = sectionBox('certifier-packet-pasture', t('cert.packet.sectionPasture'));
  pasture.appendChild(subTitle(t('cert.packet.byGroup')));
  const gCols = groupColumns(unitSystem, nopOn);
  const gSort = sorts.groups || { key: 'name', dir: 'asc' };
  const gRows = packet.sections.groups || [];
  if (!forPrint) {
    const shown = sortRows(gRows, gCols, gSort);
    const model = groupCsv(shown, unitSystem, nopOn);
    pasture.appendChild(csvButton('certifier-packet-csv-pasture-groups', filenameFor(farm, 'certifier-packet-pasture-groups', period), model.columns, model.rows));
  }
  if (nopOn) pasture.appendChild(note('certifier-packet-nop-note', t('cert.packet.groupNote')));
  if ((packet.notes || []).includes('groupHistory')) pasture.appendChild(note(null, t('reports.certGroupHistoryNote')));
  if (!gRows.length) pasture.appendChild(emptyLine(t('cert.packet.emptyGroups')));
  mountTable(pasture, {
    columns: gCols, rows: gRows, sort: gSort, testId: 'certifier-packet-pasture-groups-table', forPrint,
    onSort: (key) => { sorts.groups = toggleSort(gSort, key); redraw(); },
  });

  pasture.appendChild(subTitle(t('cert.packet.byAnimal')));
  const aCols = animalColumns(unitSystem, optOn, seasonEnd);
  const aSort = sorts.animals || { key: 'name', dir: 'asc' };
  const aRows = packet.sections.animals || [];
  if (!forPrint) {
    const shown = sortRows(aRows, aCols, aSort);
    const model = animalCsv(shown, unitSystem, optOn, seasonEnd);
    pasture.appendChild(csvButton('certifier-packet-csv-pasture-animals', filenameFor(farm, 'certifier-packet-pasture-animals', period), model.columns, model.rows));
  }
  if (!aRows.length) pasture.appendChild(emptyLine(t('cert.packet.emptyAnimals')));
  mountTable(pasture, {
    columns: aCols, rows: aRows, sort: aSort, testId: 'certifier-packet-pasture-animals-table', forPrint,
    onSort: (key) => { sorts.animals = toggleSort(aSort, key); redraw(); },
  });
  historyList(pasture, packet, unitSystem);

  pasture.appendChild(subTitle(t('cert.packet.offPastureTitle')));
  const offColumns = [
    { key: 'location', header: 'Paddock / location', sortValue: (row) => row.locationName || '', cell: (row) => formatText(row.locationName) },
    { key: 'type', header: 'Location type', sortValue: (row) => row.locationType || '', cell: (row) => (row.locationType === 'confinement' ? t('cert.packet.locationConfinement') : t('cert.packet.locationLandStored')) },
    { key: 'groups', header: 'Groups', sortValue: (row) => (row.groups || []).join(', '), cell: (row) => formatText((row.groups || []).join(', ')) },
    { key: 'start', header: 'Start', sortValue: (row) => row.start || '', cell: (row) => screenDate(row.start) },
    { key: 'end', header: 'End', sortValue: (row) => (row.open ? 'Open' : row.end || ''), cell: (row) => (row.open ? t('cert.packet.openWindow') : screenDate(row.end)) },
    { key: 'reason', header: 'Reason', sortValue: (row) => formatLabel(CONFINEMENT_REASONS, row.reason, { csv: true }), cell: (row) => formatLabel(CONFINEMENT_REASONS, row.reason) },
    { key: 'note', header: 'Note', sortValue: (row) => row.note || '', cell: (row) => formatText(row.note) },
  ];
  const offSort = sorts.off || { key: 'start', dir: 'asc' };
  const offRows = packet.sections.offPasture || [];
  if (!forPrint) {
    const shown = sortRows(offRows, offColumns, offSort);
    pasture.appendChild(csvButton(
      'certifier-packet-csv-off-pasture',
      filenameFor(farm, 'certifier-packet-off-pasture', period),
      [
        { key: 'location', header: 'Paddock / location', type: 'text' },
        { key: 'type', header: 'Location type', type: 'text' },
        { key: 'groups', header: 'Groups', type: 'text' },
        { key: 'start', header: 'Start', type: 'date' },
        { key: 'end', header: 'End', type: 'text' },
        { key: 'reason', header: 'Reason', type: 'text' },
        { key: 'note', header: 'Note', type: 'text' },
      ],
      shown.map((row) => ({
        location: csvSafe(row.locationName),
        type: row.locationType === 'confinement' ? t('cert.packet.locationConfinement') : t('cert.packet.locationLandStored'),
        groups: csvSafe((row.groups || []).join(', ')),
        start: dateCsv(row.start),
        end: row.open ? 'Open' : dateCsv(row.end),
        reason: formatLabel(CONFINEMENT_REASONS, row.reason, { csv: true }),
        note: formatText(row.note, { csv: true }),
      })),
    ));
  }
  if (!offRows.length) pasture.appendChild(emptyLine(t('cert.packet.emptyOffPasture')));
  mountTable(pasture, {
    columns: offColumns, rows: offRows, sort: offSort, testId: 'certifier-packet-off-pasture-table', forPrint,
    onSort: (key) => { sorts.off = toggleSort(offSort, key); redraw(); },
  });
  parent.appendChild(pasture);

  const numbers = batchNumberById(getAll('batches') || []);
  const feed = sectionBox('certifier-packet-feed', t('cert.packet.sectionFeed'));
  feed.appendChild(subTitle(t('cert.packet.batchesTitle')));
  const batchRows = (packet.sections.feedBatches || []).map((row) => ({ ...row, numbers }));
  const batchColumns = [
    { key: 'name', header: 'Batch', sortValue: (row) => row.batch?.name || '', cell: (row) => formatText(row.batch?.name) },
    { key: 'number', header: 'Batch #', sortValue: (row) => row.batch?.batchNumber || '', cell: (row) => formatText(row.batch?.batchNumber) },
    { key: 'type', header: 'Feed type', sortValue: (row) => feedTypeOf(row.batch)?.name || '', cell: (row) => formatText(feedTypeOf(row.batch)?.name) },
    { key: 'category', header: 'Feed category', sortValue: (row) => categoryText(feedTypeOf(row.batch)?.category), cell: (row) => formatText(categoryText(feedTypeOf(row.batch)?.category)) },
    { key: 'source', header: 'Source', sortValue: (row) => sourceText(row.batch?.source), cell: (row) => formatText(sourceText(row.batch?.source)) },
    { key: 'supplier', header: 'Supplier', sortValue: (row) => row.batch?.supplier || '', cell: (row) => formatText(row.batch?.supplier) },
    { key: 'supplierRef', header: 'Supplier ref', sortValue: (row) => row.batch?.supplierAttestationRef || '', cell: (row) => formatText(row.batch?.supplierAttestationRef) },
    { key: 'stage', header: 'Crop stage', sortValue: (row) => row.batch?.forageCropStage || '', cell: (row) => formatLabel(FORAGE_CROP_STAGES, row.batch?.forageCropStage) },
    { key: 'grain', header: 'Grain-free', sortValue: (row) => (row.batch?.grainFreeAttested == null ? '' : String(row.batch.grainFreeAttested)), cell: (row) => formatTriState(row.batch?.grainFreeAttested) },
    { key: 'organic', header: 'Organic', sortValue: (row) => (row.batch?.organicCertified == null ? '' : String(row.batch.organicCertified)), cell: (row) => formatTriState(row.batch?.organicCertified) },
    { key: 'organicRef', header: 'Organic cert ref', sortValue: (row) => row.batch?.organicCertificateRef || '', cell: (row) => formatText(row.batch?.organicCertificateRef) },
    { key: 'dm', header: weightHeader('DM fed in period', unitSystem), sortValue: (row) => row.dmKg, cell: (row) => metricText(row.dmKg, unitSystem) },
    { key: 'attachments', header: 'Attachments', sortValue: (row) => attachmentCountValue('batch', row.batch?.id), cell: (row) => String(attachmentCountValue('batch', row.batch?.id)) },
    { key: 'archived', header: 'Archived', sortValue: (row) => (archivedOn(row.batch, true) ? 1 : 0), cell: (row) => archivedCell(archivedOn(row.batch, true), `certifier-packet-batch-archived-${row.batch?.id}`) },
  ];
  const batchSort = sorts.batches || { key: 'name', dir: 'asc' };
  if (!forPrint) {
    const shown = sortRows(batchRows, batchColumns, batchSort);
    feed.appendChild(csvButton(
      'certifier-packet-csv-feed-batches',
      filenameFor(farm, 'certifier-packet-feed-batches', period),
      [
        { key: 'name', header: 'Batch', type: 'text' },
        { key: 'number', header: 'Batch #', type: 'text' },
        { key: 'type', header: 'Feed type', type: 'text' },
        { key: 'category', header: 'Feed category', type: 'text' },
        { key: 'source', header: 'Source', type: 'text' },
        { key: 'supplier', header: 'Supplier', type: 'text' },
        { key: 'supplierRef', header: 'Supplier ref', type: 'text' },
        { key: 'stage', header: 'Crop stage', type: 'text' },
        { key: 'grain', header: 'Grain-free', type: 'text' },
        { key: 'organic', header: 'Organic', type: 'text' },
        { key: 'organicRef', header: 'Organic cert ref', type: 'text' },
        { key: 'dm', header: weightHeader('DM fed in period', unitSystem), type: 'number' },
        { key: 'attachments', header: 'Attachments', type: 'number' },
        { key: 'archived', header: 'Archived', type: 'text' },
      ],
      shown.map((row) => {
        const type = feedTypeOf(row.batch);
        return {
          name: formatText(row.batch?.name, { csv: true }),
          number: formatText(row.batch?.batchNumber, { csv: true }),
          type: formatText(type?.name, { csv: true }),
          category: csvSafe(categoryText(type?.category)),
          source: csvSafe(sourceText(row.batch?.source)),
          supplier: formatText(row.batch?.supplier, { csv: true }),
          supplierRef: formatText(row.batch?.supplierAttestationRef, { csv: true }),
          stage: formatLabel(FORAGE_CROP_STAGES, row.batch?.forageCropStage, { csv: true }),
          grain: formatTriState(row.batch?.grainFreeAttested, { csv: true }),
          organic: formatTriState(row.batch?.organicCertified, { csv: true }),
          organicRef: formatText(row.batch?.organicCertificateRef, { csv: true }),
          dm: metricNumber(row.dmKg, unitSystem),
          attachments: attachmentCountValue('batch', row.batch?.id),
          archived: archivedWord(archivedOn(row.batch, true)),
        };
      }),
    ));
  }
  if (!batchRows.length) feed.appendChild(emptyLine(t('cert.packet.emptyBatches')));
  mountTable(feed, {
    columns: batchColumns, rows: batchRows, sort: batchSort, testId: 'certifier-packet-feed-batches-table', forPrint,
    onSort: (key) => { sorts.batches = toggleSort(batchSort, key); redraw(); },
  });

  feed.appendChild(subTitle(t('cert.packet.deliveriesTitle')));
  const deliveryColumns = [
    { key: 'name', header: 'Batch', sortValue: (row) => row.name || '', cell: (row) => formatText(row.name) },
    { key: 'number', header: 'Batch #', sortValue: (row) => numbers.get(row.batchId) || '', cell: (row) => formatText(numbers.get(row.batchId)) },
    { key: 'date', header: 'Delivery date', sortValue: (row) => row.deliveryDate || '', cell: (row) => screenDate(row.deliveryDate) },
    { key: 'location', header: 'Delivery location', sortValue: (row) => row.deliveryLocationName || '', cell: (row) => formatText(row.deliveryLocationName) },
    { key: 'from', header: 'Came from storage', sortValue: (row) => row.sourceLocationName || '', cell: (row) => formatText(row.sourceLocationName) },
    { key: 'amount', header: 'Amount', sortValue: (row) => row.quantity, cell: (row) => (row.quantity == null || row.quantity === '' ? '' : String(row.quantity)) },
    { key: 'unit', header: 'Amount unit', sortValue: (row) => row.unit || '', cell: (row) => formatText(row.quantity == null ? '' : feedUnitLabel(row.unit, row.quantity)) },
    { key: 'groups', header: 'Groups there', sortValue: (row) => groupNameList(row.groups), cell: (row) => formatText(groupNameList(row.groups)) },
  ];
  const deliverySort = sorts.deliveries || { key: 'date', dir: 'asc' };
  const deliveryRows = packet.sections.feedDeliveries || [];
  if (!forPrint) {
    const shown = sortRows(deliveryRows, deliveryColumns, deliverySort);
    feed.appendChild(csvButton(
      'certifier-packet-csv-feed-deliveries',
      filenameFor(farm, 'certifier-packet-feed-deliveries', period),
      deliveryColumns.map((col) => ({
        key: col.key,
        header: col.header,
        type: col.key === 'amount' ? 'number' : 'text',
      })),
      shown.map((row) => ({
        name: formatText(row.name, { csv: true }),
        number: formatText(numbers.get(row.batchId), { csv: true }),
        date: dateCsv(row.deliveryDate),
        location: formatText(row.deliveryLocationName, { csv: true }),
        from: formatText(row.sourceLocationName, { csv: true }),
        amount: row.quantity == null ? null : row.quantity,
        unit: row.quantity == null ? '' : feedUnitLabel(row.unit, row.quantity),
        groups: csvSafe(groupNameList(row.groups)),
      })),
    ));
  }
  if (!deliveryRows.length) feed.appendChild(emptyLine(t('cert.packet.emptyDeliveries')));
  mountTable(feed, {
    columns: deliveryColumns, rows: deliveryRows, sort: deliverySort, testId: 'certifier-packet-feed-deliveries-table', forPrint,
    onSort: (key) => { sorts.deliveries = toggleSort(deliverySort, key); redraw(); },
  });
  parent.appendChild(feed);

  const supplements = sectionBox('certifier-packet-supplements', t('cert.packet.sectionSupplements'));
  supplements.appendChild(note('certifier-packet-supplement-note', t('cert.packet.supplementNote')));
  const supplementColumns = [
    { key: 'fedOn', header: 'Date', sortValue: (row) => row.fedOn || '', cell: (row) => screenDate(row.fedOn) },
    { key: 'fedTime', header: 'Time', sortValue: (row) => row.fedTime || '', cell: (row) => formatText(row.fedTime) },
    { key: 'name', header: 'Supplement', sortValue: (row) => row.supplementName || '', cell: (row) => formatText(row.supplementName) },
    { key: 'kind', header: 'Kind', sortValue: (row) => kindText(row.supplementKind), cell: (row) => formatText(kindText(row.supplementKind)) },
    { key: 'amount', header: 'Amount', sortValue: (row) => Number(row.amount), cell: (row) => (row.amount == null ? '' : String(row.amount)) },
    { key: 'unit', header: 'Unit', sortValue: (row) => row.unit || '', cell: (row) => formatText(row.unit) },
    { key: 'animal', header: 'Animal / lot', sortValue: (row) => (row.animalId ? animalDisplayName(getById('animals', row.animalId)) : ''), cell: (row) => (row.animalId ? animalDisplayName(getById('animals', row.animalId)) : '') },
    { key: 'group', header: 'Group', sortValue: (row) => getById('groups', row.groupId)?.name || '', cell: (row) => formatText(getById('groups', row.groupId)?.name) },
    { key: 'headCount', header: 'Head count', sortValue: (row) => row.headCount, cell: (row) => (row.headCount == null ? '' : String(row.headCount)) },
    { key: 'perHead', header: 'Per head', sortValue: (row) => supplementPerHead(row, getById('animals', row.animalId)), cell: (row) => { const value = supplementPerHead(row, getById('animals', row.animalId)); return value == null ? '' : String(Math.round(value * 100) / 100); } },
    { key: 'batch', header: 'Batch', sortValue: (row) => getById('batches', row.batchId)?.name || '', cell: (row) => formatText(getById('batches', row.batchId)?.name) },
    { key: 'receipt', header: 'Receipt ref', sortValue: (row) => row.receiptRef || '', cell: (row) => formatText(row.receiptRef) },
    { key: 'attachments', header: 'Attachments', sortValue: (row) => attachmentCountValue('supplement_log', row.id), cell: (row) => String(attachmentCountValue('supplement_log', row.id)) },
    { key: 'archived', header: 'Archived', sortValue: (row) => (archivedOn(row) ? 1 : 0), cell: (row) => archivedCell(archivedOn(row), `certifier-packet-supplement-archived-${row.id}`) },
  ];
  const supplementSort = sorts.supplements || { key: 'fedOn', dir: 'desc' };
  const supplementRows = packet.sections.supplements || [];
  if (!forPrint) {
    const shown = sortRows(supplementRows, supplementColumns, supplementSort);
    supplements.appendChild(csvButton(
      'certifier-packet-csv-supplements',
      filenameFor(farm, 'certifier-packet-supplements', period),
      [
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
        { key: 'attachments', header: 'Attachments', type: 'number' },
        { key: 'archived', header: 'Archived', type: 'text' },
      ],
      shown.map((row) => {
        const perHead = supplementPerHead(row, getById('animals', row.animalId));
        return {
          fedOn: dateCsv(row.fedOn),
          fedTime: formatText(row.fedTime, { csv: true }),
          name: formatText(row.supplementName, { csv: true }),
          kind: csvSafe(kindText(row.supplementKind)),
          amount: row.amount == null ? null : Number(row.amount),
          unit: formatText(row.unit, { csv: true }),
          animal: row.animalId ? animalDisplayName(getById('animals', row.animalId)) : '',
          group: formatText(getById('groups', row.groupId)?.name, { csv: true }),
          headCount: row.headCount == null ? null : row.headCount,
          perHead: perHead == null ? null : Math.round(perHead * 100) / 100,
          batch: formatText(getById('batches', row.batchId)?.name, { csv: true }),
          receipt: formatText(row.receiptRef, { csv: true }),
          attachments: attachmentCountValue('supplement_log', row.id),
          archived: archivedWord(archivedOn(row)),
        };
      }),
    ));
  }
  if (!supplementRows.length) supplements.appendChild(emptyLine(t('cert.packet.emptySupplements')));
  mountTable(supplements, {
    columns: supplementColumns, rows: supplementRows, sort: supplementSort, testId: 'certifier-packet-supplements-table', forPrint,
    onSort: (key) => { sorts.supplements = toggleSort(supplementSort, key); redraw(); },
  });
  parent.appendChild(supplements);

  const treatments = sectionBox('certifier-packet-treatments', t('cert.packet.sectionTreatments'));
  const tz = packet.header.tz || farm.tz;
  const treatmentColumns = [
    { key: 'date', header: 'Date', sortValue: (row) => row.treatedAt || '', cell: (row) => screenDate(treatmentDay(row, tz)) },
    { key: 'animal', header: 'Animal', sortValue: (row) => animalDisplayName(getById('animals', row.animalId)), cell: (row) => animalDisplayName(getById('animals', row.animalId)) },
    { key: 'type', header: 'Treatment type', sortValue: (row) => getById('treatmentTypes', row.treatmentTypeId)?.name || '', cell: (row) => formatText(getById('treatmentTypes', row.treatmentTypeId)?.name) },
    { key: 'product', header: 'Product', sortValue: (row) => row.product || '', cell: (row) => formatText(row.product) },
    { key: 'class', header: 'Treatment class', sortValue: (row) => row.treatmentClass || '', cell: (row) => formatLabel(TREATMENT_CLASSES, row.treatmentClass) },
    { key: 'receipt', header: 'Receipt ref', sortValue: (row) => row.receiptRef || '', cell: (row) => formatText(row.receiptRef) },
    { key: 'attachments', header: 'Attachments', sortValue: (row) => attachmentCountValue('treatment', row.id), cell: (row) => String(attachmentCountValue('treatment', row.id)) },
    { key: 'archived', header: 'Archived', sortValue: (row) => (archivedOn(row) ? 1 : 0), cell: (row) => archivedCell(archivedOn(row), `certifier-packet-treatment-archived-${row.id}`) },
  ];
  const treatmentSort = sorts.treatments || { key: 'date', dir: 'desc' };
  const treatmentRows = packet.sections.treatments || [];
  if (!forPrint) {
    const shown = sortRows(treatmentRows, treatmentColumns, treatmentSort);
    treatments.appendChild(csvButton(
      'certifier-packet-csv-treatments',
      filenameFor(farm, 'certifier-packet-treatments', period),
      [
        { key: 'date', header: 'Date', type: 'date' },
        { key: 'animal', header: 'Animal', type: 'text' },
        { key: 'type', header: 'Treatment type', type: 'text' },
        { key: 'product', header: 'Product', type: 'text' },
        { key: 'class', header: 'Treatment class', type: 'text' },
        { key: 'receipt', header: 'Receipt ref', type: 'text' },
        { key: 'attachments', header: 'Attachments', type: 'number' },
        { key: 'archived', header: 'Archived', type: 'text' },
      ],
      shown.map((row) => ({
        date: dateCsv(treatmentDay(row, tz)),
        animal: csvSafe(animalDisplayName(getById('animals', row.animalId))),
        type: formatText(getById('treatmentTypes', row.treatmentTypeId)?.name, { csv: true }),
        product: formatText(row.product, { csv: true }),
        class: formatLabel(TREATMENT_CLASSES, row.treatmentClass, { csv: true }),
        receipt: formatText(row.receiptRef, { csv: true }),
        attachments: attachmentCountValue('treatment', row.id),
        archived: archivedWord(archivedOn(row)),
      })),
    ));
  }
  if (!treatmentRows.length) treatments.appendChild(emptyLine(t('cert.packet.emptyTreatments')));
  mountTable(treatments, {
    columns: treatmentColumns, rows: treatmentRows, sort: treatmentSort, testId: 'certifier-packet-treatments-table', forPrint,
    onSort: (key) => { sorts.treatments = toggleSort(treatmentSort, key); redraw(); },
  });

  treatments.appendChild(subTitle(t('cert.packet.programTitle')));
  treatments.appendChild(note('certifier-packet-program-note', t('cert.packet.programStatusNote')));
  const programColumns = [
    { key: 'animal', header: 'Animal', sortValue: (row) => animalDisplayName(row), cell: (row) => animalDisplayName(row) },
    { key: 'standards', header: 'Disqualified standards', sortValue: (row) => formatStandardsList(row.disqualifiedStandards, { csv: true }), cell: (row) => disqualifiedNode(row) },
    { key: 'date', header: 'Disqualified date', sortValue: (row) => noonUtcToDateInput(row.disqualifiedAt), cell: (row) => screenDate(noonUtcToDateInput(row.disqualifiedAt)) },
    { key: 'reason', header: 'Disqualification reason', sortValue: (row) => row.disqualificationReason || '', cell: (row) => formatText(row.disqualificationReason) },
    { key: 'notified', header: 'Certifier notified date', sortValue: (row) => noonUtcToDateInput(row.certifierNotifiedAt), cell: (row) => screenDate(noonUtcToDateInput(row.certifierNotifiedAt)) },
    { key: 'archived', header: 'Archived', sortValue: (row) => (archivedOn(row) ? 1 : 0), cell: (row) => archivedCell(archivedOn(row), `certifier-packet-program-archived-${row.id}`) },
  ];
  const programSort = sorts.program || { key: 'animal', dir: 'asc' };
  const programRows = packet.sections.programStatus || [];
  if (!forPrint) {
    const shown = sortRows(programRows, programColumns, programSort);
    treatments.appendChild(csvButton(
      'certifier-packet-csv-program-status',
      filenameFor(farm, 'certifier-packet-program-status', period),
      [
        { key: 'animal', header: 'Animal', type: 'text' },
        { key: 'standards', header: 'Disqualified standards', type: 'text' },
        { key: 'date', header: 'Disqualified date', type: 'date' },
        { key: 'reason', header: 'Disqualification reason', type: 'text' },
        { key: 'notified', header: 'Certifier notified date', type: 'date' },
        { key: 'archived', header: 'Archived', type: 'text' },
      ],
      shown.map((row) => ({
        animal: csvSafe(animalDisplayName(row)),
        standards: formatStandardsList(row.disqualifiedStandards, { csv: true }),
        date: dateCsv(noonUtcToDateInput(row.disqualifiedAt)),
        reason: formatText(row.disqualificationReason, { csv: true }),
        notified: dateCsv(noonUtcToDateInput(row.certifierNotifiedAt)),
        archived: archivedWord(archivedOn(row)),
      })),
    ));
  }
  if (!programRows.length) treatments.appendChild(emptyLine(t('cert.packet.emptyProgram')));
  mountTable(treatments, {
    columns: programColumns, rows: programRows, sort: programSort, testId: 'certifier-packet-program-status-table', forPrint,
    onSort: (key) => { sorts.program = toggleSort(programSort, key); redraw(); },
  });
  parent.appendChild(treatments);

  const operationName = packet.header.operationName || '';
  const attachmentRows = (packet.sections.attachments || []).map((row) => ({
    ...row,
    typeLabel: recordTypeLabel(row),
    recordText: recordLabel(row, tz, operationName),
  })).sort((a, b) => a.typeLabel.localeCompare(b.typeLabel, undefined, { numeric: true, sensitivity: 'base' })
    || a.recordText.localeCompare(b.recordText, undefined, { numeric: true, sensitivity: 'base' })
    || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const attachmentColumns = [
    { key: 'type', header: 'Record type', sortValue: (row) => row.typeLabel, cell: (row) => row.typeLabel || '' },
    { key: 'record', header: 'Record', sortValue: (row) => row.recordText, cell: (row) => formatText(row.recordText) },
    { key: 'kind', header: 'Document kind', sortValue: (row) => formatLabel(ATTACHMENT_KINDS, row.kind, { csv: true }), cell: (row) => formatLabel(ATTACHMENT_KINDS, row.kind) },
    { key: 'label', header: 'Label', sortValue: (row) => row.label || '', cell: (row) => formatText(row.label) },
    { key: 'file', header: 'File name', sortValue: (row) => row.fileName || '', cell: (row) => formatText(row.fileName) },
    { key: 'size', header: 'Size', sortValue: (row) => Number(row.byteSize) || 0, cell: (row) => formatText(fileSize(row.byteSize)) },
    { key: 'uploaded', header: 'Uploaded', sortValue: (row) => row.createdAt || '', cell: (row) => { try { return screenDate(formatDate(row.createdAt, tz)); } catch { return ''; } } },
    { key: 'archived', header: 'Archived', sortValue: (row) => (archivedOn(row) ? 1 : 0), cell: (row) => archivedCell(archivedOn(row), `certifier-packet-attachment-archived-${row.id}`) },
  ];
  if (!forPrint) {
    attachmentColumns.push({
      key: 'download',
      header: 'Download',
      sortValue: () => '',
      cell: (row) => {
        const slot = el('div');
        return el('div', {}, [
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            'data-testid': `certifier-packet-attachment-download-${row.id}`,
            onClick: () => { void downloadAttachment(row, slot); },
          }, [t('cert.download')]),
          slot,
        ]);
      },
    });
  }
  const docs = sectionBox('certifier-packet-attachments', t('cert.packet.sectionAttachments'));
  docs.appendChild(note('certifier-packet-attachments-note', t('cert.packet.attachmentsNote')));
  const attachmentSort = sorts.attachments || { key: 'type', dir: 'asc' };
  if (!forPrint) {
    const shown = sortRows(attachmentRows, attachmentColumns, attachmentSort);
    docs.appendChild(csvButton(
      'certifier-packet-csv-attachments',
      filenameFor(farm, 'certifier-packet-attachments', period),
      [
        { key: 'type', header: 'Record type', type: 'text' },
        { key: 'record', header: 'Record', type: 'text' },
        { key: 'kind', header: 'Document kind', type: 'text' },
        { key: 'label', header: 'Label', type: 'text' },
        { key: 'file', header: 'File name', type: 'text' },
        { key: 'size', header: 'Size', type: 'text' },
        { key: 'uploaded', header: 'Uploaded', type: 'date' },
        { key: 'archived', header: 'Archived', type: 'text' },
      ],
      shown.map((row) => ({
        type: csvSafe(row.typeLabel),
        record: csvSafe(row.recordText),
        kind: formatLabel(ATTACHMENT_KINDS, row.kind, { csv: true }),
        label: formatText(row.label, { csv: true }),
        file: formatText(row.fileName, { csv: true }),
        size: csvSafe(fileSize(row.byteSize)),
        uploaded: (() => { try { return dateCsv(formatDate(row.createdAt, tz)); } catch { return ''; } })(),
        archived: archivedWord(archivedOn(row)),
      })),
    ));
  }
  if (!attachmentRows.length) docs.appendChild(emptyLine(t('cert.packet.emptyAttachments')));
  mountTable(docs, {
    columns: attachmentColumns, rows: attachmentRows, sort: attachmentSort, testId: 'certifier-packet-attachments-table', forPrint,
    onSort: (key) => { sorts.attachments = toggleSort(attachmentSort, key); redraw(); },
  });
  parent.appendChild(docs);

  const method = sectionBox('certifier-packet-method', t('cert.packet.sectionMethod'));
  method.appendChild(note(null, t('cert.packet.methodDmi')));
  method.appendChild(note(null, t('reports.certImpliedNote')));
  method.appendChild(note(null, t('cert.packet.methodDays')));
  if (!packet.neutral) method.appendChild(note(null, t('cert.packet.methodCallouts')));
  method.appendChild(note(null, t('cert.packet.supplementNote')));
  method.appendChild(note(null, t('cert.packet.retentionNote')));
  if ((packet.notes || []).includes('history')) method.appendChild(note(null, t('reports.certAnimalHistoryNote')));
  if ((packet.notes || []).includes('groupHistory')) method.appendChild(note(null, t('reports.certGroupHistoryNote')));
  if ((packet.notes || []).includes('unallocated')) method.appendChild(note(null, t('reports.certAnimalUnallocatedNote')));
  if ((packet.notes || []).includes('lot')) method.appendChild(note(null, t('reports.certAnimalLotNote')));
  parent.appendChild(method);
  if (forPrint) stripInteractive(parent);
}

function seasonFallback(farm) {
  const operation = getOperation();
  const picked = defaultPacketPeriod({
    grazingSeasons: getAll('grazingSeasons') || [],
    operationId: operation?.id,
    today: farm.today,
    farmSeason: farmSeasonWindow(farm.today, farm.farmSettings),
  });
  if (!picked.start || !picked.end) return null;
  return { start: picked.start, end: picked.end };
}

function periodNow(farm) {
  const query = readPeriodFromHash(window.location.hash);
  const hashPeriod = resolveReportPeriod({
    today: farm.today,
    farmSettings: farm.farmSettings,
    hash: window.location.hash,
  });
  if (query.start && query.end) return hashPeriod;
  const fallback = seasonFallback(farm);
  if (!fallback) return hashPeriod;
  const invalid = fallback.end < fallback.start;
  return {
    mode: 'custom',
    start: fallback.start,
    end: fallback.end,
    invalid,
    countedThrough: invalid ? null : (fallback.end < farm.today ? fallback.end : farm.today),
    clipped: !invalid && fallback.end > farm.today,
    today: farm.today,
  };
}

function paintPresets(host, packet, period, onPick) {
  clear(host);
  const presets = packet.presets || [];
  if (!presets.length) return;
  const row = el('div', { className: 'certifier-packet-presets', 'data-testid': 'certifier-packet-presets' }, [
    el('span', { className: 'reports-period-label' }, [t('cert.packet.presetsLabel')]),
  ]);
  for (const preset of presets) {
    const label = `${preset.seasonYear}: ${formatFarmDate(preset.start)} \u2013 ${formatFarmDate(preset.end)}${preset.split ? ' (split)' : ''}`;
    const pressed = period.start === preset.start && period.end === preset.end;
    row.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      'data-testid': `certifier-packet-preset-${preset.seasonYear}`,
      'aria-pressed': pressed ? 'true' : 'false',
      onClick: () => onPick(preset),
    }, [label]));
  }
  host.appendChild(row);
}

/**
 * Certifier audit packet. Hidden while certification records are not released.
 * @param {{ certRecordsReleased?: boolean }} [options]
 */
export function renderCertifierPacketReport({
  certRecordsReleased = isCertificationRecordsReleased(),
} = {}) {
  if (!certRecordsReleased) return null;
  bindPrintCleanup();
  removePacketPrint();
  const root = el('div', { className: 'certifier-packet', 'data-testid': 'certifier-packet' });
  const periodHost = el('div');
  const presetHost = el('div');
  const actions = el('div', { className: 'certifier-packet-actions', 'data-testid': 'certifier-packet-actions' });
  const content = el('div');
  root.appendChild(periodHost);
  root.appendChild(presetHost);
  root.appendChild(actions);
  root.appendChild(content);

  const farm = readReportFarm();
  const sorts = {};
  const calloutSorts = {};
  let packet = null;
  let period = null;

  const draw = () => {
    period = periodNow(farm);
    packet = assemblePacket(farm, period);
    paintPresets(presetHost, packet, period, (preset) => {
      writePeriodHash({ start: preset.start, end: preset.end });
      remountPeriod();
      draw();
    });
    clear(actions);
    const printAttrs = {
      type: 'button',
      className: 'btn btn-teal',
      'data-testid': 'certifier-packet-print',
      onClick: () => printCurrent(),
    };
    if (period.invalid) printAttrs.disabled = true;
    actions.appendChild(el('button', printAttrs, [t('cert.packet.print')]));
    clear(content);
    paintPacket(content, packet, {
      farm,
      period,
      forPrint: false,
      sorts,
      calloutSorts,
      redraw: draw,
    });
  };

  const printCurrent = () => {
    if (!packet || !period || period.invalid) return;
    removePacketPrint();
    const printRoot = el('div', { id: 'certifier-packet-print', 'data-testid': 'certifier-packet-print' });
    paintPacket(printRoot, packet, {
      farm,
      period,
      forPrint: true,
      sorts,
      calloutSorts,
      redraw: () => {},
    });
    document.body.appendChild(printRoot);
    document.body.classList.add('printing-certifier-packet');
    if (typeof window.print === 'function') window.print();
  };

  function remountPeriod() {
    clear(periodHost);
    mountReportPeriod(periodHost, {
      today: farm.today,
      farmSettings: farm.farmSettings,
      fallbackPeriod: seasonFallback(farm),
      onChange: () => draw(),
    });
  }

  remountPeriod();
  draw();
  return root;
}
