/**
 * @file Certification threshold callouts (PR 2C).
 * Pure and store-free. Callers pass rows and a farm-zone YYYY-MM-DD today.
 * Not registered: the assistant catalog stays unchanged (D4). Precedent: past-event-weight-refresh.js.
 */
import { computeDmiByAnimal } from './dmi-by-animal-report.js';
import { computeDmiByGroup } from './dmi-by-group-report.js';
import { addDays, withZone } from './primitives/time.js';
import { daysBetweenInclusive } from '../utils/date-utils.js';

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const ORDER = ['nop', 'opt', 'aga'];
const CATTLE = new Set(['beef_cattle', 'dairy_cattle']);
const OPT_CROP = new Set(['headed_pre_dough', 'dough_or_later', 'mature']);
const AGA_CROP = new Set(['dough_or_later', 'mature']);
const POOL_KINDS = new Set(['pool_carry', 'pool_removal']);
const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const SPECIES_LABELS = {
  beef_cattle: 'Beef Cattle',
  dairy_cattle: 'Dairy Cattle',
  sheep: 'Sheep',
  goat: 'Goat',
  other: 'Other',
};

export const CERT_THRESHOLDS = {
  nop: { seasonDays: 120, pasturePct: 30 },
  opt: { seasonDays: 150, pasturePct: 60, minAgeMonths: 6 },
  aga: {},
};

export const CALLOUT_STATUS = {
  met: { icon: '\u2713', word: 'Met' },
  below: { icon: '\u2715', word: 'Below threshold' },
  attention: { icon: '\u26A0', word: 'Attention' },
  not_configured: { icon: '\u2139', word: 'Not configured' },
  not_started: { icon: '\u2139', word: 'Not started' },
  in_progress: { icon: '\u2139', word: 'In progress' },
  exempt: { icon: '\u2139', word: 'Exempt' },
  not_applicable: { icon: '\u2139', word: 'Not applicable' },
  no_threshold: { icon: '\u2139', word: 'No threshold' },
  none_found: { icon: '\u2713', word: 'None found' },
};

function ymd(value) {
  if (typeof value !== 'string') return '';
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return match ? match[1] : '';
}

function isLeap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
}

function daysInMonth(year, monthIndex) {
  if (monthIndex === 1) return isLeap(year) ? 29 : 28;
  return MONTH_LENGTHS[monthIndex];
}

/** Calendar months added to a YYYY-MM-DD, clamping the day to the target month (Aug 31 + 6 = Feb 28/29). */
export function addCalendarMonths(value, months) {
  const match = YMD.exec(value || '');
  if (!match || !Number.isInteger(months)) return null;
  const day = Number(match[3]);
  let monthIndex = Number(match[2]) - 1 + months;
  let year = Number(match[1]) + Math.floor(monthIndex / 12);
  monthIndex = ((monthIndex % 12) + 12) % 12;
  const clamped = Math.min(day, daysInMonth(year, monthIndex));
  const pad = (n) => String(n).padStart(2, '0');
  return `${year}-${pad(monthIndex + 1)}-${pad(clamped)}`;
}

/** True when birthDate + months is strictly before asOf. Null when either date is missing. */
export function isOlderThanMonths(birthDate, asOf, months) {
  const cutoff = addCalendarMonths(birthDate, months);
  if (!cutoff || !YMD.test(asOf || '')) return null;
  return cutoff < asOf;
}

export function orderedStandards(standards) {
  const list = Array.isArray(standards) ? standards : [];
  return ORDER.filter((code) => list.includes(code));
}

export function declaredSeasonYears(grazingSeasons, operationId) {
  const years = new Set();
  for (const row of grazingSeasons || []) {
    if (!row || row.archivedAt != null) continue;
    if (operationId != null && row.operationId !== operationId) continue;
    const year = Number(row.seasonYear);
    if (Number.isInteger(year)) years.add(year);
  }
  return [...years].sort((a, b) => b - a);
}

export function declaredSeasonRanges(grazingSeasons, operationId, seasonYear) {
  const year = Number(seasonYear);
  const raw = [];
  for (const row of grazingSeasons || []) {
    if (!row || row.archivedAt != null) continue;
    if (operationId != null && row.operationId !== operationId) continue;
    if (Number(row.seasonYear) !== year) continue;
    const start = ymd(row.startDate);
    const end = ymd(row.endDate);
    if (!start || !end || end < start) continue;
    raw.push({ start, end });
  }
  raw.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : (a.end < b.end ? -1 : 1)));
  const merged = [];
  for (const range of raw) {
    const last = merged[merged.length - 1];
    if (!last || range.start > addDays(last.end, 1)) merged.push({ start: range.start, end: range.end });
    else if (range.end > last.end) last.end = range.end;
  }
  return merged;
}

export function declaredSeasonDays(ranges) {
  if (!ranges || !ranges.length) return 0;
  let total = 0;
  for (const range of ranges) {
    const days = daysBetweenInclusive(range.start, range.end);
    if (!Number.isFinite(days)) return null;
    total += days;
  }
  return total;
}

export function seasonEndOf(ranges) {
  if (!ranges || !ranges.length) return null;
  return ranges[ranges.length - 1].end;
}

export function seasonEvaluationWindow(ranges, today) {
  const todayYmd = ymd(today);
  if (!ranges || !ranges.length || !todayYmd) {
    return { state: 'not_started', ranges: [], countedThrough: null };
  }
  const clipped = [];
  let future = false;
  for (const range of ranges) {
    if (range.end > todayYmd) future = true;
    if (range.start > todayYmd) continue;
    const end = range.end > todayYmd ? todayYmd : range.end;
    if (end >= range.start) clipped.push({ start: range.start, end });
  }
  if (!clipped.length) return { state: 'not_started', ranges: [], countedThrough: null };
  return {
    state: future ? 'in_progress' : 'ended',
    ranges: clipped,
    countedThrough: clipped[clipped.length - 1].end,
  };
}

/** Unrounded pasture share, clamped to 0–100. Null when either side is missing or total is not positive. */
export function pastureSharePct(pastureKg, totalKg) {
  if (pastureKg == null || totalKg == null) return null;
  const pasture = Number(pastureKg);
  const total = Number(totalKg);
  if (!Number.isFinite(pasture) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(100, (pasture / total) * 100));
}

export function comparePastureShare(pct, threshold) {
  if (pct == null) return 'attention';
  return pct >= threshold ? 'met' : 'below';
}

/**
 * One decimal, or two when one decimal would show the threshold while the unrounded share is below it.
 * @returns {string|null}
 */
export function formatPastureShare(pct, threshold) {
  if (pct == null || !Number.isFinite(Number(pct))) return null;
  const value = Number(pct);
  const one = Number(value.toFixed(1));
  if (threshold != null && value < threshold && one >= threshold) return `${value.toFixed(2)}%`;
  return `${value.toFixed(1)}%`;
}

export function seasonLengthStatus(standard, declaredDays, state) {
  if (state === 'not_configured' || declaredDays == null) return 'not_configured';
  if (standard === 'aga') return 'no_threshold';
  const min = CERT_THRESHOLDS[standard]?.seasonDays;
  if (min == null) return 'no_threshold';
  if (declaredDays >= min) return 'met';
  if (state === 'ended') return 'below';
  if (state === 'in_progress') return 'in_progress';
  return 'not_started';
}

/**
 * A season year whose merged ranges are one continuous span equal to [periodStart, periodEnd].
 * A gap leaves more than one range, so the period does not match.
 */
export function matchingDeclaredSeason(grazingSeasons, operationId, periodStart, periodEnd) {
  if (!ymd(periodStart) || !ymd(periodEnd)) return null;
  for (const year of declaredSeasonYears(grazingSeasons, operationId)) {
    const ranges = declaredSeasonRanges(grazingSeasons, operationId, year);
    if (ranges.length !== 1) continue;
    if (ranges[0].start === periodStart && ranges[0].end === periodEnd) {
      return { seasonYear: year, seasonEnd: ranges[0].end, ranges };
    }
  }
  return null;
}

function blankIntake(id) {
  return {
    id,
    pastureKg: null,
    totalKg: null,
    known: true,
    partial: false,
    hayUnknown: false,
  };
}

function addIntake(map, id, row) {
  let acc = map.get(id);
  if (!acc) {
    acc = blankIntake(id);
    map.set(id, acc);
  }
  if (row.partial || row.hayUnknown) acc.partial = true;
  if (row.hayUnknown) acc.hayUnknown = true;
  if (row.known === false) acc.known = false;
  if (row.pastureKg == null || row.totalKg == null) return acc;
  const pasture = Number(row.pastureKg);
  const total = Number(row.totalKg);
  if (!Number.isFinite(pasture) || !Number.isFinite(total)) return acc;
  acc.pastureKg = (acc.pastureKg == null ? 0 : acc.pastureKg) + pasture;
  acc.totalKg = (acc.totalKg == null ? 0 : acc.totalKg) + total;
  return acc;
}

/** Sum per-id intake across already-computed ranges. A null range is skipped. Partial if any range is partial or hay-unknown. */
export function combineIntakeRanges(rangeResults) {
  const animals = new Map();
  const groups = new Map();
  let historyOverlaps = false;
  let unallocatedPresent = false;
  for (const result of rangeResults || []) {
    if (!result) continue;
    if (Array.isArray(result.historicalGroups) && result.historicalGroups.length) historyOverlaps = true;
    if (Array.isArray(result.unallocated) && result.unallocated.length) unallocatedPresent = true;
    for (const row of result.animals || []) addIntake(animals, row.animalId, row);
    for (const row of result.groups || []) addIntake(groups, row.groupId, row);
  }
  const animalRows = [...animals.values()].map((row) => ({
    animalId: row.id,
    pastureKg: row.pastureKg,
    totalKg: row.totalKg,
    known: row.known,
    partial: row.partial,
    hayUnknown: row.hayUnknown,
  }));
  const groupRows = [...groups.values()].map((row) => ({
    groupId: row.id,
    pastureKg: row.pastureKg,
    totalKg: row.totalKg,
    known: row.known,
    partial: row.partial,
    hayUnknown: row.hayUnknown,
  }));
  return { animals: animalRows, groups: groupRows, historyOverlaps, unallocatedPresent };
}

function runOneRange(range, today, dmiAnimalArgs, dmiGroupArgs) {
  const animalArgs = {
    ...(dmiAnimalArgs || {}),
    windowStart: range.start,
    countedThrough: range.end,
    metricCtx: {
      ...((dmiAnimalArgs && dmiAnimalArgs.metricCtx) || {}),
      windowStart: range.start,
      windowEnd: range.end,
      today,
    },
  };
  const groupArgs = {
    ...(dmiGroupArgs || {}),
    windowStart: range.start,
    countedThrough: range.end,
    metricCtx: {
      ...((dmiGroupArgs && dmiGroupArgs.metricCtx) || {}),
      windowStart: range.start,
      windowEnd: range.end,
      today,
    },
  };
  const animal = computeDmiByAnimal(animalArgs);
  const group = computeDmiByGroup(groupArgs);
  return {
    animals: animal.rows || [],
    groups: group || [],
    historicalGroups: animal.historicalGroups || [],
    unallocated: animal.unallocated || [],
  };
}

export function seasonIntakeTotals({ ranges, today, dmiAnimalArgs = null, dmiGroupArgs = null, tz = null } = {}) {
  const window = seasonEvaluationWindow(ranges, today);
  const run = () => {
    const parts = window.ranges.map((range) => runOneRange(range, ymd(today), dmiAnimalArgs, dmiGroupArgs));
    return { ...combineIntakeRanges(parts), window };
  };
  return tz ? withZone(tz, run) : run();
}

function hasSeasonIntake(total) {
  return Number(total?.pastureKg) > 0 || Number(total?.totalKg) > 0;
}

function isCulledOrArchived(animal) {
  if (!animal) return false;
  if (animal.archivedAt != null) return true;
  if (animal.active === false) return true;
  return animal.cullDate != null && animal.cullDate !== '';
}

function includeAnimal(animal, total) {
  if (!animal) return false;
  if (!isCulledOrArchived(animal)) return true;
  return hasSeasonIntake(total);
}

function speciesLabel(species, speciesLabels) {
  if (speciesLabels && speciesLabels[species]) return speciesLabels[species];
  return SPECIES_LABELS[species] || species || '';
}

function classLabel(cls, speciesLabels, missingLabel) {
  if (!cls) return missingLabel || 'Class not recorded';
  const species = speciesLabel(cls.species, speciesLabels);
  const name = cls.name || '';
  return species ? `${species} \u2014 ${name}` : name;
}

export function nopClassRows({
  animalTotals = [],
  animals = [],
  animalClasses = [],
  standards = [],
  speciesLabels = null,
  classNotRecordedLabel = 'Class not recorded',
} = {}) {
  if (!orderedStandards(standards).includes('nop')) return [];
  const animalsById = new Map((animals || []).filter((row) => row && row.id).map((row) => [row.id, row]));
  const classesById = new Map((animalClasses || []).filter((row) => row && row.id).map((row) => [row.id, row]));
  const groups = new Map();
  for (const total of animalTotals || []) {
    const animal = animalsById.get(total.animalId);
    if (!includeAnimal(animal, total)) continue;
    const cls = animal.classId ? classesById.get(animal.classId) : null;
    const key = cls ? cls.id : '';
    let acc = groups.get(key);
    if (!acc) {
      acc = {
        classId: cls ? cls.id : null,
        species: cls ? cls.species : null,
        className: cls ? cls.name : null,
        role: cls ? cls.role : null,
        label: classLabel(cls, speciesLabels, classNotRecordedLabel),
        pastureKg: null,
        totalKg: null,
        partial: false,
      };
      groups.set(key, acc);
    }
    if (total.partial || total.hayUnknown || total.pastureKg == null || total.totalKg == null) acc.partial = true;
    if (total.pastureKg == null || total.totalKg == null) continue;
    const pasture = Number(total.pastureKg);
    const totalKg = Number(total.totalKg);
    if (!Number.isFinite(pasture) || !Number.isFinite(totalKg)) continue;
    acc.pastureKg = (acc.pastureKg == null ? 0 : acc.pastureKg) + pasture;
    acc.totalKg = (acc.totalKg == null ? 0 : acc.totalKg) + totalKg;
  }
  const threshold = CERT_THRESHOLDS.nop.pasturePct;
  const rows = [...groups.values()].map((row) => {
    const share = pastureSharePct(row.pastureKg, row.totalKg);
    const exempt = row.role === 'bull' && CATTLE.has(row.species);
    return {
      classId: row.classId,
      species: row.species,
      className: row.className,
      label: row.label,
      pastureKg: row.pastureKg,
      totalKg: row.totalKg,
      share,
      display: formatPastureShare(share, threshold),
      partial: row.partial,
      status: exempt ? 'exempt' : comparePastureShare(share, threshold),
    };
  });
  rows.sort((a, b) => a.label.localeCompare(b.label));
  return rows;
}

export function optPastureStatus({ birthDate, share, seasonEnd }) {
  if (!seasonEnd) return { status: 'not_configured', ageNotRecorded: false };
  if (!birthDate) return { status: comparePastureShare(share, CERT_THRESHOLDS.opt.pasturePct), ageNotRecorded: true };
  const older = isOlderThanMonths(birthDate, seasonEnd, CERT_THRESHOLDS.opt.minAgeMonths);
  if (older !== true) return { status: 'not_applicable', ageNotRecorded: false };
  return { status: comparePastureShare(share, CERT_THRESHOLDS.opt.pasturePct), ageNotRecorded: false };
}

export function optAnimalRows({
  animalTotals = [],
  animals = [],
  seasonEnd = null,
  standards = [],
} = {}) {
  if (!orderedStandards(standards).includes('opt')) return [];
  const animalsById = new Map((animals || []).filter((row) => row && row.id).map((row) => [row.id, row]));
  const threshold = CERT_THRESHOLDS.opt.pasturePct;
  const rows = [];
  for (const total of animalTotals || []) {
    const animal = animalsById.get(total.animalId);
    if (!includeAnimal(animal, total)) continue;
    const share = pastureSharePct(total.pastureKg, total.totalKg);
    const age = optPastureStatus({ birthDate: animal.birthDate || null, share, seasonEnd });
    const lotHead = animal.isBulk ? Number(animal.bulkHeadCount) : null;
    rows.push({
      animalId: animal.id,
      name: animal.name || '',
      birthDate: animal.birthDate || null,
      pastureKg: total.pastureKg,
      totalKg: total.totalKg,
      share,
      display: formatPastureShare(share, threshold),
      partial: !!(total.partial || total.hayUnknown),
      status: age.status,
      ageNotRecorded: age.ageNotRecorded,
      isBulk: animal.isBulk === true,
      lotHead: Number.isFinite(lotHead) ? lotHead : null,
    });
  }
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.animalId).localeCompare(String(b.animalId)));
  return rows;
}

function calendarYearRanges(seasonYear, today) {
  const year = Number(seasonYear);
  if (!Number.isInteger(year)) return [];
  const todayYmd = ymd(today);
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  if (!todayYmd || todayYmd < start) return [];
  return [{ start, end: todayYmd < end ? todayYmd : end }];
}

function dateInRanges(value, ranges) {
  const day = ymd(value);
  if (!day) return false;
  return (ranges || []).some((range) => day >= range.start && day <= range.end);
}

export function grainAndFeedFlags({
  ranges = null,
  seasonYear = null,
  today = null,
  feedEntries = [],
  supplementLogs = [],
  batches = [],
  feedTypes = [],
} = {}) {
  const windowRanges = ranges && ranges.length
    ? seasonEvaluationWindow(ranges, today).ranges
    : calendarYearRanges(seasonYear, today);
  const fed = new Set();
  for (const entry of feedEntries || []) {
    if (!entry || !entry.batchId || POOL_KINDS.has(entry.kind)) continue;
    if (!dateInRanges(entry.date, windowRanges)) continue;
    fed.add(entry.batchId);
  }
  for (const log of supplementLogs || []) {
    if (!log || log.archivedAt != null || !log.batchId) continue;
    if (!dateInRanges(log.fedOn, windowRanges)) continue;
    fed.add(log.batchId);
  }
  const batchesById = new Map((batches || []).filter((row) => row && row.id).map((row) => [row.id, row]));
  const typesById = new Map((feedTypes || []).filter((row) => row && row.id).map((row) => [row.id, row]));
  const flags = [];
  for (const batchId of fed) {
    const batch = batchesById.get(batchId);
    if (!batch) continue;
    const type = typesById.get(batch.feedTypeId);
    const reasons = [];
    if (type && type.category === 'grain') reasons.push({ reason: 'grain' });
    if (batch.grainFreeAttested === false) reasons.push({ reason: 'not_grain_free' });
    if (OPT_CROP.has(batch.forageCropStage)) reasons.push({ reason: 'crop_opt', stage: batch.forageCropStage });
    if (AGA_CROP.has(batch.forageCropStage)) reasons.push({ reason: 'crop_aga', stage: batch.forageCropStage });
    if (batch.organicCertified === false) reasons.push({ reason: 'not_organic' });
    if (!reasons.length) continue;
    flags.push({
      batchId,
      name: batch.name || '',
      batchNumber: batch.batchNumber == null || String(batch.batchNumber).trim() === '' ? null : String(batch.batchNumber).trim(),
      reasons,
    });
  }
  flags.sort((a, b) => a.name.localeCompare(b.name) || String(a.batchId).localeCompare(String(b.batchId)));
  return { ranges: windowRanges, flags };
}

export function disqualifiedCounts({ animals = [], standards = [] } = {}) {
  const enabled = orderedStandards(standards);
  const counts = {};
  for (const code of enabled) counts[code] = 0;
  for (const animal of animals || []) {
    const list = Array.isArray(animal?.disqualifiedStandards) ? animal.disqualifiedStandards : [];
    for (const code of enabled) {
      if (list.includes(code)) counts[code] += 1;
    }
  }
  return counts;
}

function pastureRollup(rows, { coverage, emptyStatus }) {
  if (!rows.length) return { status: emptyStatus, met: 0, below: 0, attention: 0 };
  let met = 0;
  let below = 0;
  let attention = 0;
  for (const row of rows) {
    if (row.status === 'exempt' || row.status === 'not_applicable') continue;
    if (row.status === 'below') below += 1;
    else if (row.status === 'attention' || row.partial || row.ageNotRecorded) attention += 1;
    else if (row.status === 'met') met += 1;
  }
  let status = 'met';
  if (below > 0) status = 'below';
  else if (attention > 0 || coverage) status = 'attention';
  return { status, met, below, attention };
}

function flagItemsFor(flags, codes) {
  const items = [];
  for (const flag of flags || []) {
    for (const reason of flag.reasons || []) {
      if (!codes.includes(reason.reason)) continue;
      items.push({
        name: flag.name,
        batchNumber: flag.batchNumber,
        reason: reason.reason === 'crop_opt' || reason.reason === 'crop_aga' ? 'crop' : reason.reason,
        stage: reason.stage || null,
      });
    }
  }
  return items;
}

function summaryBase(standard, check, status, extra = {}) {
  return {
    standard,
    check,
    status,
    subject: '',
    value: '',
    threshold: '',
    days: null,
    min: null,
    year: null,
    counts: null,
    flagItems: null,
    count: null,
    ...extra,
  };
}

/**
 * Full callout view for one operation and one season year.
 * Standards are the enabled codes. Intake args are the same objects the DMI reports pass.
 */
export function evaluateCertificationCallouts({
  seasonYear,
  today,
  standards = [],
  grazingSeasons = [],
  operationId = null,
  animals = [],
  animalClasses = [],
  speciesLabels = null,
  classNotRecordedLabel = 'Class not recorded',
  dmiAnimalArgs = null,
  dmiGroupArgs = null,
  tz = null,
  feedEntries = [],
  supplementLogs = [],
  batches = [],
  feedTypes = [],
} = {}) {
  const enabled = orderedStandards(standards);
  const year = Number(seasonYear);
  const ranges = declaredSeasonRanges(grazingSeasons, operationId, year);
  const configured = ranges.length > 0;
  const declaredDays = configured ? declaredSeasonDays(ranges) : null;
  const evaluation = configured
    ? seasonEvaluationWindow(ranges, today)
    : { state: 'not_configured', ranges: [], countedThrough: null };
  const seasonState = configured ? evaluation.state : 'not_configured';
  const seasonEnd = seasonEndOf(ranges);
  const intake = configured && evaluation.ranges.length
    ? seasonIntakeTotals({
      ranges,
      today,
      dmiAnimalArgs,
      dmiGroupArgs,
      tz,
    })
    : { animals: [], groups: [], historyOverlaps: false, unallocatedPresent: false, window: evaluation };
  const coverage = !!(intake.historyOverlaps || intake.unallocatedPresent);
  const nopClasses = nopClassRows({
    animalTotals: intake.animals,
    animals,
    animalClasses,
    standards: enabled,
    speciesLabels,
    classNotRecordedLabel,
  });
  const optAnimals = optAnimalRows({
    animalTotals: intake.animals,
    animals,
    seasonEnd,
    standards: enabled,
  });
  const feedFlags = grainAndFeedFlags({
    ranges: configured ? ranges : null,
    seasonYear: year,
    today,
    feedEntries,
    supplementLogs,
    batches,
    feedTypes,
  });
  const disqualified = disqualifiedCounts({ animals, standards: enabled });
  const summaries = [];

  const lengthSummary = (standard) => {
    const status = seasonLengthStatus(standard, declaredDays, seasonState);
    const min = CERT_THRESHOLDS[standard]?.seasonDays ?? null;
    return summaryBase(standard, 'season-length', status, {
      days: declaredDays,
      min,
      year,
      value: declaredDays == null ? '' : String(declaredDays),
      threshold: min == null || status === 'not_configured' ? '' : String(min),
    });
  };

  const pastureSummary = (standard, rows, min) => {
    if (!configured) {
      return summaryBase(standard, standard === 'nop' ? 'pasture-class' : 'pasture-animal', 'not_configured', {
        year,
        min,
      });
    }
    if (seasonState === 'not_started') {
      return summaryBase(standard, standard === 'nop' ? 'pasture-class' : 'pasture-animal', 'not_started', {
        year,
        min,
      });
    }
    const rollup = pastureRollup(rows, { coverage, emptyStatus: 'attention' });
    return summaryBase(standard, standard === 'nop' ? 'pasture-class' : 'pasture-animal', rollup.status, {
      year,
      min,
      counts: { met: rollup.met, below: rollup.below, attention: rollup.attention },
      threshold: `${min}%`,
    });
  };

  const feedSummary = (standard, check, reasonCodes) => {
    const items = flagItemsFor(feedFlags.flags, reasonCodes);
    return summaryBase(standard, check, items.length ? 'attention' : 'none_found', { flagItems: items });
  };

  const disqualifiedSummary = (standard) => {
    const count = disqualified[standard] || 0;
    return summaryBase(standard, 'disqualified', count > 0 ? 'attention' : 'none_found', {
      count,
      value: String(count),
    });
  };

  if (enabled.includes('nop')) {
    summaries.push(lengthSummary('nop'));
    summaries.push(pastureSummary('nop', nopClasses, CERT_THRESHOLDS.nop.pasturePct));
    summaries.push(feedSummary('nop', 'organic-feed', ['not_organic']));
    summaries.push(disqualifiedSummary('nop'));
  }
  if (enabled.includes('opt')) {
    if (!enabled.includes('nop')) summaries.push(summaryBase('opt', 'prerequisite', 'attention'));
    summaries.push(lengthSummary('opt'));
    summaries.push(pastureSummary('opt', optAnimals, CERT_THRESHOLDS.opt.pasturePct));
    summaries.push(feedSummary('opt', 'forage-grain', ['grain', 'not_grain_free', 'crop_opt']));
    summaries.push(feedSummary('opt', 'organic-feed', ['not_organic']));
    summaries.push(disqualifiedSummary('opt'));
  }
  if (enabled.includes('aga')) {
    summaries.push(lengthSummary('aga'));
    summaries.push(feedSummary('aga', 'forage-grain', ['grain', 'not_grain_free', 'crop_aga']));
    summaries.push(disqualifiedSummary('aga'));
  }

  const notes = ['implied'];
  if (intake.historyOverlaps) notes.push('history');
  if (intake.unallocatedPresent) notes.push('unallocated');

  return {
    seasonYear: year,
    standards: enabled,
    seasonState,
    declaredDays,
    ranges,
    countedThrough: evaluation.countedThrough || null,
    summaries,
    nopClasses: enabled.includes('nop') ? nopClasses : [],
    optAnimals: enabled.includes('opt') ? optAnimals : [],
    notes,
    historyOverlaps: intake.historyOverlaps,
    unallocatedPresent: intake.unallocatedPresent,
  };
}
