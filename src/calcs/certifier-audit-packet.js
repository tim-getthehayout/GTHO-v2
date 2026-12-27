/**
 * @file Certifier audit packet (Phase 3).
 * Pure and store-free. Callers pass rows, the period and today.
 * Not registered: the assistant catalog stays unchanged (D4).
 * Precedent: certification-thresholds.js.
 */
import { isConfinementLocation } from './location-type.js';
import { isMembershipLive } from './primitives/animal-days.js';
import { rowDmKg } from './primitives/feed-dm.js';
import {
  declaredSeasonRanges,
  declaredSeasonYears,
  orderedStandards,
} from './certification-thresholds.js';
import { formatDate } from '../utils/date-utils.js';
import { noonUtcToDateInput } from '../features/cert/certification-helpers.js';

const POOL_KINDS = new Set(['pool_carry', 'pool_removal']);
const YMD = /^(\d{4}-\d{2}-\d{2})/;

function ymd(value) {
  if (typeof value !== 'string') return '';
  const match = YMD.exec(value);
  return match ? match[1] : '';
}

function inRange(value, start, end) {
  const day = ymd(value);
  if (!day || !start || !end) return false;
  return day >= start && day <= end;
}

function sameOperation(row, operationId) {
  if (!row) return false;
  if (operationId == null || operationId === '' || row.operationId == null) return true;
  return row.operationId === operationId;
}

/** One preset per non-archived season year. Newest year first. Span is earliest start to latest end. */
export function declaredSeasonPresets(grazingSeasons, operationId) {
  const presets = [];
  for (const seasonYear of declaredSeasonYears(grazingSeasons, operationId)) {
    const ranges = declaredSeasonRanges(grazingSeasons, operationId, seasonYear);
    if (!ranges.length) continue;
    presets.push({
      seasonYear,
      start: ranges[0].start,
      end: ranges[ranges.length - 1].end,
      split: ranges.length > 1,
    });
  }
  return presets;
}

/**
 * Current declared season span, else the latest declared year, else the farm season.
 * @returns {{ start: string, end: string, source: 'declared'|'farm' }}
 */
export function defaultPacketPeriod({ grazingSeasons, operationId, today, farmSeason } = {}) {
  const presets = declaredSeasonPresets(grazingSeasons, operationId);
  const todayYmd = ymd(today) || String(today || '').slice(0, 10);
  if (presets.length) {
    for (const preset of presets) {
      if (preset.start <= todayYmd) {
        return { start: preset.start, end: preset.end, source: 'declared' };
      }
    }
    return { start: presets[0].start, end: presets[0].end, source: 'declared' };
  }
  return {
    start: farmSeason?.start || '',
    end: farmSeason?.end || '',
    source: 'farm',
  };
}

/**
 * Callouts stay on declared season years. A match is the full year span, including a split year.
 * @returns {{ match: number|null, overlapping: number[] }}
 */
export function calloutSeasonYearsForRange({ grazingSeasons, operationId, start, end } = {}) {
  const presets = declaredSeasonPresets(grazingSeasons, operationId);
  let match = null;
  const overlapping = [];
  if (!ymd(start) || !ymd(end)) return { match, overlapping };
  for (const preset of presets) {
    const overlaps = preset.start <= end && preset.end >= start;
    if (overlaps) overlapping.push(preset.seasonYear);
    if (match == null && preset.start === start && preset.end === end) match = preset.seasonYear;
  }
  return { match, overlapping };
}

function membershipOverlaps(membership, start, end) {
  if (!membership?.animalId || !membership.groupId) return false;
  const joined = ymd(membership.dateJoined) || '0000-01-01';
  if (joined > end) return false;
  const from = joined > start ? joined : start;
  if (from > end) return false;
  return isMembershipLive(membership, membership.groupId, from);
}

function treatmentDay(treatment, tz) {
  if (!treatment?.treatedAt) return '';
  const date = treatment.treatedAt instanceof Date ? treatment.treatedAt : new Date(treatment.treatedAt);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return formatDate(date, tz || 'UTC');
  } catch {
    return '';
  }
}

/** Animals and lots that belong in the herd list for the period. Sorted by tag, then name. */
export function herdRowsForPeriod({
  animals = [],
  memberships = [],
  treatments = [],
  dmiAnimalIds = [],
  start,
  end,
  tz = 'UTC',
  operationId = null,
} = {}) {
  if (!start || !end || end < start) return [];
  const byId = new Map();
  for (const animal of animals || []) {
    if (animal?.id && sameOperation(animal, operationId)) byId.set(animal.id, animal);
  }
  const ids = new Set();
  const include = (id) => {
    if (id && byId.has(id)) ids.add(id);
  };
  for (const membership of memberships || []) {
    if (membershipOverlaps(membership, start, end)) include(membership.animalId);
  }
  for (const animal of byId.values()) {
    if (inRange(animal.birthDate, start, end)) include(animal.id);
    if (inRange(animal.acquiredDate, start, end)) include(animal.id);
    if (inRange(animal.cullDate, start, end)) include(animal.id);
    if (inRange(noonUtcToDateInput(animal.disqualifiedAt), start, end)) include(animal.id);
  }
  for (const treatment of treatments || []) {
    if (!sameOperation(treatment, operationId)) continue;
    if (inRange(treatmentDay(treatment, tz), start, end)) include(treatment.animalId);
  }
  for (const id of dmiAnimalIds || []) include(id);
  return [...ids].map((id) => byId.get(id)).sort((a, b) => {
    const tag = String(a.tagNum || '').localeCompare(String(b.tagNum || ''), undefined, { numeric: true, sensitivity: 'base' });
    if (tag) return tag;
    return String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' });
  });
}

function paddockEnd(pw, event, today) {
  const closed = ymd(pw?.dateClosed);
  if (closed) return closed;
  const dateOut = ymd(event?.dateOut);
  if (dateOut) return dateOut;
  return ymd(today) || '';
}

function isOffPasture(pw, location) {
  if (pw?.noPasture === true) return true;
  if (isConfinementLocation(location)) return true;
  if (pw?.confinementReason) return true;
  if (typeof pw?.confinementNote === 'string' && pw.confinementNote.trim() !== '') return true;
  return false;
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  return aStart <= bEnd && bStart <= aEnd;
}

/** Off-pasture and confinement windows that overlap the period. */
export function offPastureWindows({
  paddockWindows = [],
  events = [],
  locations = [],
  groupWindows = [],
  groups = [],
  start,
  end,
  today,
  operationId = null,
} = {}) {
  if (!start || !end || end < start) return [];
  const eventsById = new Map((events || []).filter((row) => row?.id).map((row) => [row.id, row]));
  const locationsById = new Map((locations || []).filter((row) => row?.id).map((row) => [row.id, row]));
  const groupsById = new Map((groups || []).filter((row) => row?.id).map((row) => [row.id, row]));
  const rows = [];
  for (const pw of paddockWindows || []) {
    if (!pw || !sameOperation(pw, operationId)) continue;
    const opened = ymd(pw.dateOpened);
    if (!opened) continue;
    const event = eventsById.get(pw.eventId) || null;
    const ended = paddockEnd(pw, event, today);
    if (!ended || !rangesOverlap(opened, ended, start, end)) continue;
    const location = locationsById.get(pw.locationId) || null;
    if (!isOffPasture(pw, location)) continue;
    const names = [];
    const seen = new Set();
    for (const gw of groupWindows || []) {
      if (!gw || gw.eventId !== pw.eventId || !gw.groupId || seen.has(gw.groupId)) continue;
      const joined = ymd(gw.dateJoined) || opened;
      const left = ymd(gw.dateLeft) || ended;
      if (!rangesOverlap(joined, left, opened, ended)) continue;
      seen.add(gw.groupId);
      const name = groupsById.get(gw.groupId)?.name || '';
      if (name) names.push(name);
    }
    names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    rows.push({
      id: pw.id || `${pw.eventId || ''}:${opened}`,
      paddockWindow: pw,
      location,
      locationName: location?.name || '',
      locationType: isConfinementLocation(location) ? 'confinement' : 'land_stored',
      groups: names,
      start: opened,
      end: ymd(pw.dateClosed),
      open: !ymd(pw.dateClosed),
      reason: pw.confinementReason || '',
      note: typeof pw.confinementNote === 'string' ? pw.confinementNote.trim() : '',
    });
  }
  rows.sort((a, b) => a.start.localeCompare(b.start) || a.locationName.localeCompare(b.locationName));
  return rows;
}

function sumDmKg(batchId, feedEntries, batches, start, end) {
  let sum = 0;
  let any = false;
  for (const entry of feedEntries || []) {
    if (!entry || entry.batchId !== batchId) continue;
    if (POOL_KINDS.has(entry.kind)) continue;
    if (!inRange(ymd(entry.date), start, end)) continue;
    const dm = rowDmKg(entry, batches);
    if (dm == null || !Number.isFinite(Number(dm))) continue;
    sum += Number(dm);
    any = true;
  }
  return any ? sum : null;
}

/** Batches fed, linked from a supplement, or purchased in the period. Archived batches stay. */
export function feedBatchesForPeriod({
  batches = [],
  feedEntries = [],
  supplementLogs = [],
  start,
  end,
  operationId = null,
} = {}) {
  if (!start || !end || end < start) return [];
  const wanted = new Set();
  for (const entry of feedEntries || []) {
    if (!entry?.batchId || POOL_KINDS.has(entry.kind)) continue;
    if (inRange(ymd(entry.date), start, end)) wanted.add(entry.batchId);
  }
  for (const log of supplementLogs || []) {
    if (!log?.batchId || !sameOperation(log, operationId)) continue;
    if (inRange(ymd(log.fedOn), start, end)) wanted.add(log.batchId);
  }
  const rows = [];
  for (const batch of batches || []) {
    if (!batch?.id || !sameOperation(batch, operationId)) continue;
    const purchased = inRange(ymd(batch.purchaseDate), start, end);
    if (!wanted.has(batch.id) && !purchased) continue;
    rows.push({
      batch,
      dmKg: sumDmKg(batch.id, feedEntries, batches, start, end),
    });
  }
  rows.sort((a, b) => String(a.batch.name || '').localeCompare(String(b.batch.name || ''), undefined, { numeric: true, sensitivity: 'base' })
    || String(a.batch.batchNumber || '').localeCompare(String(b.batch.batchNumber || ''), undefined, { numeric: true }));
  return rows;
}

function seasonOverlaps(season, start, end) {
  const seasonStart = ymd(season?.startDate);
  const seasonEnd = ymd(season?.endDate);
  if (!seasonStart || !seasonEnd || !start || !end) return false;
  return seasonStart <= end && seasonEnd >= start;
}

/**
 * Attachment rows for the packet index.
 * `packetSubjects` is `{ animals, batches, treatments, supplements, seasons }` as id sets.
 */
export function attachmentIndexRows({
  attachments = [],
  operationId = null,
  grazingSeasons = [],
  start,
  end,
} = {}, packetSubjects = {}) {
  const animals = packetSubjects.animals || new Set();
  const batches = packetSubjects.batches || new Set();
  const treatments = packetSubjects.treatments || new Set();
  const supplements = packetSubjects.supplements || new Set();
  const seasons = packetSubjects.seasons || new Set();
  const seasonById = new Map((grazingSeasons || []).filter((row) => row?.id).map((row) => [row.id, row]));
  const rows = [];
  for (const row of attachments || []) {
    if (!row?.id || !sameOperation(row, operationId)) continue;
    const type = row.subjectType;
    const id = row.subjectId;
    let keep = false;
    if (type === 'operation') keep = true;
    else if (type === 'animal') keep = animals.has(id);
    else if (type === 'batch') keep = batches.has(id);
    else if (type === 'treatment') keep = treatments.has(id);
    else if (type === 'supplement_log') keep = supplements.has(id);
    else if (type === 'grazing_season') {
      keep = seasons.has(id) || seasonOverlaps(seasonById.get(id), start, end);
    }
    if (keep) rows.push(row);
  }
  return rows;
}

function operationSeasons(grazingSeasons, operationId) {
  return (grazingSeasons || [])
    .filter((row) => row && sameOperation(row, operationId))
    .slice()
    .sort((a, b) => (Number(b.seasonYear) - Number(a.seasonYear))
      || String(a.startDate || '').localeCompare(String(b.startDate || '')));
}

function rowsInPeriod(rows, dateOf, start, end, operationId) {
  if (!start || !end || end < start) return [];
  return (rows || []).filter((row) => row && sameOperation(row, operationId) && inRange(dateOf(row), start, end));
}

function currentlyDisqualified(animal) {
  if (!animal) return false;
  if (animal.disqualifiedAt) return true;
  return Array.isArray(animal.disqualifiedStandards) && animal.disqualifiedStandards.length > 0;
}

function programStatusAnimals(animals, herd, start, end, operationId) {
  const herdIds = new Set((herd || []).map((row) => row.id));
  const rows = [];
  for (const animal of animals || []) {
    if (!animal?.id || !sameOperation(animal, operationId)) continue;
    const disqualifiedIn = inRange(noonUtcToDateInput(animal.disqualifiedAt), start, end);
    const notifiedIn = inRange(noonUtcToDateInput(animal.certifierNotifiedAt), start, end);
    const inHerd = herdIds.has(animal.id) && currentlyDisqualified(animal);
    if (disqualifiedIn || notifiedIn || inHerd) rows.push(animal);
  }
  return rows;
}

function standardsOf(inputs) {
  if (Array.isArray(inputs.standards)) return orderedStandards(inputs.standards);
  return orderedStandards(inputs.operation?.certificationStandards);
}

/**
 * Assemble the packet model. DMI, day counts, trace and callout views are passed in
 * from the same functions the existing reports use.
 */
export function buildCertifierPacket(inputs = {}) {
  const operationId = inputs.operationId ?? inputs.operation?.id ?? null;
  const period = inputs.period || {};
  const start = period.start || '';
  const end = period.countedThrough || period.end || '';
  const selectedEnd = period.end || '';
  const tz = inputs.tz || inputs.operation?.timezone || 'UTC';
  const standards = standardsOf(inputs);
  const neutral = standards.length === 0;
  const presets = declaredSeasonPresets(inputs.grazingSeasons, operationId);
  const calloutYears = calloutSeasonYearsForRange({
    grazingSeasons: inputs.grazingSeasons,
    operationId,
    start: period.start,
    end: selectedEnd,
  });
  const presetByYear = new Map(presets.map((preset) => [preset.seasonYear, preset]));
  const views = inputs.calloutViewsByYear || {};
  const years = neutral
    ? []
    : (calloutYears.match != null ? [calloutYears.match] : calloutYears.overlapping);
  const callouts = years.map((seasonYear) => ({
    seasonYear,
    matched: calloutYears.match === seasonYear,
    split: !!(presetByYear.get(seasonYear)?.split && calloutYears.match === seasonYear),
    view: views[seasonYear] || null,
  }));
  const dmiIds = (inputs.animalRows || []).map((row) => row.animalId);
  const herd = herdRowsForPeriod({
    animals: inputs.animals,
    memberships: inputs.memberships,
    treatments: inputs.treatments,
    dmiAnimalIds: dmiIds,
    start,
    end,
    tz,
    operationId,
  });
  const seasons = operationSeasons(inputs.grazingSeasons, operationId);
  const supplements = rowsInPeriod(inputs.supplementLogs, (row) => row.fedOn, start, end, operationId)
    .slice()
    .sort((a, b) => String(b.fedOn || '').localeCompare(String(a.fedOn || ''))
      || String(b.fedTime || '').localeCompare(String(a.fedTime || '')));
  const treatments = rowsInPeriod(
    inputs.treatments,
    (row) => treatmentDay(row, tz),
    start,
    end,
    operationId,
  ).slice().sort((a, b) => String(b.treatedAt || '').localeCompare(String(a.treatedAt || '')));
  const feedBatches = feedBatchesForPeriod({
    batches: inputs.batches,
    feedEntries: inputs.feedEntries,
    supplementLogs: inputs.supplementLogs,
    start,
    end,
    operationId,
  });
  const batchIds = new Set(feedBatches.map((row) => row.batch.id));
  const feedDeliveries = (inputs.feedDeliveries || []).filter((line) => line
    && !line.noDeliveries
    && batchIds.has(line.batchId)
    && inRange(line.deliveryDate, start, end));
  const offPasture = offPastureWindows({
    paddockWindows: inputs.paddockWindows,
    events: inputs.events,
    locations: inputs.locations,
    groupWindows: inputs.groupWindows,
    groups: inputs.groups,
    start,
    end,
    today: inputs.today,
    operationId,
  });
  const programStatus = programStatusAnimals(inputs.animals, herd, start, end, operationId);
  const subjects = {
    animals: new Set(herd.map((row) => row.id)),
    batches: batchIds,
    treatments: new Set(treatments.map((row) => row.id)),
    supplements: new Set(supplements.map((row) => row.id)),
    seasons: new Set(seasons.map((row) => row.id)),
  };
  const attachments = attachmentIndexRows({
    attachments: inputs.attachments,
    operationId,
    grazingSeasons: inputs.grazingSeasons,
    start,
    end,
  }, subjects);
  const animalRows = inputs.animalRows || [];
  const notes = [];
  if ((inputs.historicalGroups || []).length) {
    notes.push('history');
    notes.push('groupHistory');
  }
  if ((inputs.unallocated || []).length) notes.push('unallocated');
  if (animalRows.some((row) => row.isBulk)) notes.push('lot');
  return {
    header: {
      operationName: inputs.operation?.name || '',
      standards,
      neutral,
      start: period.start || '',
      end: selectedEnd,
      countedThrough: period.countedThrough || '',
      clipped: !!period.clipped,
      generatedAt: inputs.generatedAt || null,
      buildStamp: inputs.buildStamp || '',
      tz,
    },
    period,
    standards,
    neutral,
    presets,
    callouts,
    calloutYears,
    sections: {
      seasons,
      herd,
      groups: inputs.groupRows || [],
      animals: animalRows,
      offPasture,
      feedBatches,
      feedDeliveries,
      supplements,
      treatments,
      programStatus,
      attachments,
    },
    notes,
    historicalGroups: inputs.historicalGroups || [],
    unallocated: inputs.unallocated || [],
    subjects,
  };
}
