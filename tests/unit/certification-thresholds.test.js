import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  addCalendarMonths,
  combineIntakeRanges,
  comparePastureShare,
  declaredSeasonDays,
  declaredSeasonRanges,
  declaredSeasonYears,
  disqualifiedCounts,
  evaluateCertificationCallouts,
  formatPastureShare,
  grainAndFeedFlags,
  isOlderThanMonths,
  matchingDeclaredSeason,
  nopClassRows,
  optAnimalRows,
  optPastureStatus,
  pastureSharePct,
  seasonEvaluationWindow,
  seasonIntakeTotals,
  seasonLengthStatus,
} from '../../src/calcs/certification-thresholds.js';

const NOP = ['nop'];
const OPT = ['opt'];
const AGA = ['aga'];
const ALL = ['nop', 'opt', 'aga'];

function season(year, start, end, extra = {}) {
  return { operationId: 'op', seasonYear: year, startDate: start, endDate: end, archivedAt: null, ...extra };
}

function animal(id, extra = {}) {
  return { id, name: id, classId: null, active: true, archivedAt: null, cullDate: null, ...extra };
}

function total(animalId, pastureKg, totalKg, extra = {}) {
  return { animalId, pastureKg, totalKg, partial: false, hayUnknown: false, ...extra };
}

describe('declared season days', () => {
  it('sums split ranges, merges overlaps and touching ranges, and ignores archived rows', () => {
    const rows = [
      season(2026, '2026-04-01', '2026-06-30'),
      season(2026, '2026-08-01', '2026-09-15'),
      season(2026, '2026-01-01', '2026-01-10'),
      season(2026, '2026-01-05', '2026-01-20'),
      season(2026, '2026-02-01', '2026-02-10'),
      season(2026, '2026-02-11', '2026-02-20'),
      season(2024, '2024-02-28', '2024-03-01'),
      season(2026, '2026-03-01', '2026-03-10', { archivedAt: '2026-04-01T00:00:00.000Z' }),
      season(2026, '2026-05-01', '2026-05-10', { operationId: 'other' }),
    ];
    expect(declaredSeasonDays(declaredSeasonRanges(rows, 'op', 2026))).toBe(
      91 + 46 + 20 + 20,
    );
    const merged = declaredSeasonRanges(rows, 'op', 2026);
    expect(merged.map((range) => `${range.start}:${range.end}`)).toEqual([
      '2026-01-01:2026-01-20',
      '2026-02-01:2026-02-20',
      '2026-04-01:2026-06-30',
      '2026-08-01:2026-09-15',
    ]);
    expect(declaredSeasonDays(declaredSeasonRanges(rows, 'op', 2024))).toBe(3);
    expect(declaredSeasonDays(declaredSeasonRanges([
      season(2024, '2024-01-01', '2024-12-31'),
    ], 'op', 2024))).toBe(366);
    expect(declaredSeasonYears(rows, 'op')).toEqual([2026, 2024]);
  });

  it('clips the evaluation window and keeps future declared days in the length', () => {
    const ranges = declaredSeasonRanges([
      season(2026, '2026-04-01', '2026-06-30'),
      season(2026, '2026-08-01', '2026-09-15'),
    ], 'op', 2026);
    expect(declaredSeasonDays(ranges)).toBe(137);
    expect(seasonEvaluationWindow(ranges, '2026-07-15')).toEqual({
      state: 'in_progress',
      ranges: [{ start: '2026-04-01', end: '2026-06-30' }],
      countedThrough: '2026-06-30',
    });
    expect(seasonEvaluationWindow(ranges, '2026-03-01').state).toBe('not_started');
    expect(seasonEvaluationWindow(ranges, '2026-12-01').state).toBe('ended');
    expect(seasonLengthStatus('nop', 119, 'ended')).toBe('below');
    expect(seasonLengthStatus('nop', 120, 'ended')).toBe('met');
    expect(seasonLengthStatus('nop', 119, 'in_progress')).toBe('in_progress');
    expect(seasonLengthStatus('nop', 119, 'not_started')).toBe('not_started');
    expect(seasonLengthStatus('nop', 200, 'not_started')).toBe('met');
    expect(seasonLengthStatus('opt', 149, 'ended')).toBe('below');
    expect(seasonLengthStatus('opt', 150, 'ended')).toBe('met');
    expect(seasonLengthStatus('aga', 10, 'ended')).toBe('no_threshold');
    expect(seasonLengthStatus('aga', null, 'not_configured')).toBe('not_configured');
    expect(seasonLengthStatus('nop', null, 'not_configured')).toBe('not_configured');
  });
});

describe('pasture share', () => {
  it('compares unrounded shares and shows two decimals when one decimal would hide a miss', () => {
    expect(comparePastureShare(pastureSharePct(29.9, 100), 30)).toBe('below');
    expect(comparePastureShare(pastureSharePct(30, 100), 30)).toBe('met');
    expect(comparePastureShare(pastureSharePct(59.9, 100), 60)).toBe('below');
    expect(comparePastureShare(pastureSharePct(60, 100), 60)).toBe('met');
    expect(comparePastureShare(pastureSharePct(30, 100), 30)).toBe('met');
    expect(comparePastureShare(null, 30)).toBe('attention');
    expect(pastureSharePct(1, 0)).toBeNull();
    expect(pastureSharePct(null, 10)).toBeNull();
    expect(formatPastureShare(29.96, 30)).toBe('29.96%');
    expect(formatPastureShare(29.9, 30)).toBe('29.9%');
    expect(formatPastureShare(30, 30)).toBe('30.0%');
    expect(formatPastureShare(59.96, 60)).toBe('59.96%');
    expect(formatPastureShare(60, 60)).toBe('60.0%');
    const combined = combineIntakeRanges([
      { animals: [total('a', 10, 40)], groups: [{ groupId: 'g', pastureKg: 10, totalKg: 40 }] },
      { animals: [total('a', 50, 60)], groups: [{ groupId: 'g', pastureKg: 50, totalKg: 60 }] },
      { animals: [total('a', null, null)] },
    ]);
    expect(pastureSharePct(combined.animals[0].pastureKg, combined.animals[0].totalKg)).toBe(60);
    expect(pastureSharePct(combined.groups[0].pastureKg, combined.groups[0].totalKg)).toBe(60);
  });

  it('marks a summed row partial when any range is partial or hay is unknown', () => {
    const combined = combineIntakeRanges([
      { animals: [total('a', 10, 40, { hayUnknown: true })], historicalGroups: [{ label: 'Beef' }], unallocated: [] },
      { animals: [total('a', 10, 20)], unallocated: [{ reason: 'unknown' }] },
    ]);
    expect(combined.animals[0].partial).toBe(true);
    expect(combined.historyOverlaps).toBe(true);
    expect(combined.unallocatedPresent).toBe(true);
  });
});

describe('NOP classes and OPT animals', () => {
  const cows = { id: 'cows', species: 'beef_cattle', role: 'cow', name: 'Cows' };
  const bulls = { id: 'bulls', species: 'beef_cattle', role: 'bull', name: 'Bulls' };

  it('groups by class, exempts breeding bulls, and rolls the summary up', () => {
    const rows = nopClassRows({
      standards: NOP,
      animalClasses: [cows, bulls],
      animals: [
        animal('a', { classId: 'cows', name: 'Ann' }),
        animal('b', { classId: 'cows', name: 'Bee' }),
        animal('bull', { classId: 'bulls', name: 'Bull' }),
        animal('none', { classId: null, name: 'Stray' }),
        animal('gone', { classId: 'cows', archivedAt: '2026-01-01', name: 'Gone' }),
        animal('ate', { classId: 'cows', active: false, name: 'Ate' }),
      ],
      animalTotals: [
        total('a', 40, 100),
        total('b', 10, 100),
        total('bull', 10, 100),
        total('none', 10, 100),
        total('gone', 0, 0),
        total('ate', 5, 10),
      ],
    });
    const byLabel = Object.fromEntries(rows.map((row) => [row.label, row]));
    expect(byLabel['Beef Cattle — Cows'].share).toBeCloseTo((40 + 10 + 5) / (100 + 100 + 10) * 100);
    expect(byLabel['Beef Cattle — Cows'].status).toBe('below');
    expect(byLabel['Beef Cattle — Bulls'].status).toBe('exempt');
    expect(byLabel['Beef Cattle — Bulls'].display).toBe('10.0%');
    expect(byLabel['Class not recorded'].status).toBe('below');
    expect(rows.some((row) => row.label.includes('Gone'))).toBe(false);
    const view = evaluateCertificationCallouts({
      seasonYear: 2026,
      today: '2026-12-01',
      standards: NOP,
      operationId: 'op',
      grazingSeasons: [season(2026, '2026-04-01', '2026-07-29')],
      animals: [
        animal('a', { classId: 'cows' }),
        animal('bull', { classId: 'bulls' }),
      ],
      animalClasses: [cows, bulls],
      dmiAnimalArgs: null,
      dmiGroupArgs: null,
    });
    const summary = view.summaries.find((row) => row.check === 'pasture-class');
    expect(summary.status).toBe('attention');
  });

  it('counts a partial met class as attention and an exempt-only herd as met', () => {
    const partial = nopClassRows({
      standards: NOP,
      animalClasses: [cows],
      animals: [animal('a', { classId: 'cows' })],
      animalTotals: [total('a', 40, 100, { partial: true })],
    });
    expect(partial[0].status).toBe('met');
    expect(partial[0].partial).toBe(true);
    const onlyBulls = evaluateCertificationCallouts({
      seasonYear: 2026,
      today: '2026-12-01',
      standards: NOP,
      operationId: 'op',
      grazingSeasons: [season(2026, '2026-04-01', '2026-07-29')],
      animals: [animal('bull', { classId: 'bulls' })],
      animalClasses: [bulls],
    });
    const nopRows = nopClassRows({
      standards: NOP,
      animalClasses: [bulls],
      animals: [animal('bull', { classId: 'bulls' })],
      animalTotals: [total('bull', 10, 100)],
    });
    expect(nopRows[0].status).toBe('exempt');
    const rolled = evaluateCertificationCallouts({
      seasonYear: 2026,
      today: '2026-12-01',
      standards: NOP,
      operationId: 'op',
      grazingSeasons: [season(2026, '2026-04-01', '2026-07-29')],
      animals: [animal('bull', { classId: 'bulls' })],
      animalClasses: [bulls],
      dmiAnimalArgs: { animals: [] },
      dmiGroupArgs: { groups: [] },
    });
    expect(rolled.nopClasses).toEqual([]);
    expect(onlyBulls.summaries.find((row) => row.check === 'pasture-class').status).toBe('attention');
  });

  it('applies the six-month age test, including the August 31 month-end clamp', () => {
    expect(addCalendarMonths('2024-08-31', 6)).toBe('2025-02-28');
    expect(addCalendarMonths('2023-08-31', 6)).toBe('2024-02-29');
    expect(isOlderThanMonths('2023-08-31', '2024-02-29', 6)).toBe(false);
    expect(isOlderThanMonths('2023-08-31', '2024-03-01', 6)).toBe(true);
    expect(optPastureStatus({ birthDate: '2026-01-01', share: 70, seasonEnd: '2026-07-01' }).status).toBe('not_applicable');
    expect(optPastureStatus({ birthDate: '2026-01-01', share: 70, seasonEnd: '2026-07-02' }).status).toBe('met');
    expect(optPastureStatus({ birthDate: '2026-02-01', share: 50, seasonEnd: '2026-07-01' }).status).toBe('not_applicable');
    expect(optPastureStatus({ birthDate: null, share: 70, seasonEnd: '2026-07-29' })).toEqual({
      status: 'met',
      ageNotRecorded: true,
    });
    expect(optPastureStatus({ birthDate: null, share: 50, seasonEnd: '2026-07-29' }).status).toBe('below');
    expect(optPastureStatus({ birthDate: '2020-01-01', share: null, seasonEnd: '2026-07-29' }).status).toBe('attention');
    const rows = optAnimalRows({
      standards: OPT,
      seasonEnd: '2026-07-29',
      animals: [
        animal('old', { name: 'Old', birthDate: '2020-01-01' }),
        animal('young', { name: 'Calf', birthDate: '2026-04-01' }),
        animal('lot', { name: 'Lot', birthDate: '2020-01-01', isBulk: true, bulkHeadCount: 12 }),
        animal('unknown', { name: 'Unknown', birthDate: null }),
      ],
      animalTotals: [
        total('old', 70, 100),
        total('young', 80, 100),
        total('lot', 50, 100),
        total('unknown', 70, 100),
      ],
    });
    expect(rows.find((row) => row.animalId === 'old').status).toBe('met');
    expect(rows.find((row) => row.animalId === 'young').status).toBe('not_applicable');
    expect(rows.find((row) => row.animalId === 'lot')).toMatchObject({ status: 'below', isBulk: true, lotHead: 12 });
    expect(rows.find((row) => row.animalId === 'unknown')).toMatchObject({ status: 'met', ageNotRecorded: true });
  });
});

describe('feed flags, disqualification and the view model', () => {
  const batches = [
    { id: 'grain', name: 'Spring oats', batchNumber: '1042', feedTypeId: 'grain-type', grainFreeAttested: false, organicCertified: false, forageCropStage: null },
    { id: 'hay', name: 'Meadow', batchNumber: null, feedTypeId: 'hay-type', grainFreeAttested: null, organicCertified: null, forageCropStage: 'late_boot' },
    { id: 'headed', name: 'Headed', feedTypeId: 'hay-type', grainFreeAttested: true, organicCertified: true, forageCropStage: 'headed_pre_dough' },
    { id: 'dough', name: 'Dough', feedTypeId: 'hay-type', grainFreeAttested: true, organicCertified: true, forageCropStage: 'dough_or_later' },
  ];
  const types = [
    { id: 'grain-type', category: 'grain' },
    { id: 'hay-type', category: 'forage' },
  ];

  function flags(extra = {}) {
    return grainAndFeedFlags({
      ranges: [ { start: '2026-04-01', end: '2026-07-29' } ],
      seasonYear: 2026,
      today: '2026-12-01',
      batches,
      feedTypes: types,
      feedEntries: [],
      supplementLogs: [],
      ...extra,
    });
  }

  it('flags grain, a recorded no, crop stage and organic status, and ignores nulls and pool moves', () => {
    const found = flags({
      feedEntries: [
        { batchId: 'grain', date: '2026-05-01', kind: 'inventory_feeding' },
        { batchId: 'hay', date: '2026-05-02', kind: 'inventory_feeding' },
        { batchId: 'headed', date: '2026-05-03', kind: null },
        { batchId: 'dough', date: '2026-05-04', kind: 'inventory_feeding' },
        { batchId: 'grain', date: '2026-05-05', kind: 'pool_carry' },
        { batchId: 'grain', date: '2026-08-01', kind: 'inventory_feeding' },
      ],
      supplementLogs: [
        { batchId: 'hay', fedOn: '2026-06-01', archivedAt: null },
        { batchId: 'dough', fedOn: '2026-06-02', archivedAt: '2026-06-03T00:00:00.000Z' },
      ],
    });
    const byName = Object.fromEntries(found.flags.map((row) => [row.name, row.reasons.map((reason) => reason.reason)]));
    expect(byName['Spring oats']).toEqual(['grain', 'not_grain_free', 'not_organic']);
    expect(byName.Headed).toEqual(['crop_opt']);
    expect(byName.Dough).toEqual(['crop_opt', 'crop_aga']);
    expect(byName.Meadow).toBeUndefined();
  });

  it('uses the calendar year only when no season is declared', () => {
    const noSeason = grainAndFeedFlags({
      ranges: null,
      seasonYear: 2026,
      today: '2026-06-15',
      batches,
      feedTypes: types,
      feedEntries: [{ batchId: 'grain', date: '2026-06-01', kind: 'inventory_feeding' }],
      supplementLogs: [],
    });
    expect(noSeason.flags).toHaveLength(1);
    const notStarted = grainAndFeedFlags({
      ranges: [{ start: '2026-08-01', end: '2026-12-01' }],
      seasonYear: 2026,
      today: '2026-06-15',
      batches,
      feedTypes: types,
      feedEntries: [{ batchId: 'grain', date: '2026-06-01', kind: 'inventory_feeding' }],
      supplementLogs: [],
    });
    expect(notStarted.ranges).toEqual([]);
    expect(notStarted.flags).toEqual([]);
    const beforeYear = grainAndFeedFlags({
      ranges: null,
      seasonYear: 2026,
      today: '2025-12-31',
      batches,
      feedTypes: types,
      feedEntries: [{ batchId: 'grain', date: '2026-06-01' }],
      supplementLogs: [],
    });
    expect(beforeYear.ranges).toEqual([]);
  });

  it('counts disqualified animals, including archived ones, and orders the checks', () => {
    const animals = [
      animal('a', { disqualifiedStandards: ['nop', 'aga'], archivedAt: '2026-01-01' }),
      animal('b', { disqualifiedStandards: ['opt'], active: false }),
      animal('c', { disqualifiedStandards: [] }),
    ];
    expect(disqualifiedCounts({ animals, standards: ALL })).toEqual({ nop: 1, opt: 1, aga: 1 });
    const view = evaluateCertificationCallouts({
      seasonYear: 2026,
      today: '2026-12-01',
      standards: ALL,
      operationId: 'op',
      grazingSeasons: [season(2026, '2026-04-01', '2026-07-29')],
      animals,
    });
    expect(view.summaries.map((row) => `${row.standard}:${row.check}`)).toEqual([
      'nop:season-length',
      'nop:pasture-class',
      'nop:organic-feed',
      'nop:disqualified',
      'opt:season-length',
      'opt:pasture-animal',
      'opt:forage-grain',
      'opt:organic-feed',
      'opt:disqualified',
      'aga:season-length',
      'aga:forage-grain',
      'aga:disqualified',
    ]);
    expect(view.summaries.find((row) => row.standard === 'aga' && row.check === 'season-length').status).toBe('no_threshold');
    expect(view.summaries.find((row) => row.standard === 'nop' && row.check === 'disqualified')).toMatchObject({
      status: 'attention',
      count: 1,
      value: '1',
    });
    const optOnly = evaluateCertificationCallouts({
      seasonYear: 2026,
      today: '2026-12-01',
      standards: OPT,
      operationId: 'op',
      grazingSeasons: [],
      animals,
    });
    expect(optOnly.summaries[0]).toMatchObject({ standard: 'opt', check: 'prerequisite', status: 'attention' });
    expect(optOnly.summaries.find((row) => row.check === 'season-length').status).toBe('not_configured');
    expect(optOnly.summaries.find((row) => row.check === 'pasture-animal').status).toBe('not_configured');
    const agaOnly = evaluateCertificationCallouts({
      seasonYear: 2026,
      today: '2026-12-01',
      standards: AGA,
      operationId: 'op',
      grazingSeasons: [],
    });
    expect(agaOnly.summaries.find((row) => row.check === 'season-length').status).toBe('not_configured');
  });

  it('matches a report period only when one merged range equals it', () => {
    const continuous = [season(2026, '2026-04-01', '2026-09-15')];
    const overlap = [
      season(2026, '2026-04-01', '2026-06-01'),
      season(2026, '2026-05-01', '2026-09-15'),
    ];
    const gap = [
      season(2026, '2026-04-01', '2026-06-30'),
      season(2026, '2026-08-01', '2026-09-15'),
    ];
    expect(matchingDeclaredSeason(continuous, 'op', '2026-04-01', '2026-09-15')?.seasonYear).toBe(2026);
    expect(matchingDeclaredSeason(overlap, 'op', '2026-04-01', '2026-09-15')?.seasonYear).toBe(2026);
    expect(matchingDeclaredSeason(continuous, 'op', '2026-04-01', '2026-09-14')).toBeNull();
    expect(matchingDeclaredSeason(gap, 'op', '2026-04-01', '2026-09-15')).toBeNull();
  });

  it('runs intake over clipped ranges without throwing when the store inputs are empty', () => {
    const totals = seasonIntakeTotals({
      ranges: [{ start: '2026-04-01', end: '2026-04-03' }],
      today: '2026-12-01',
      tz: 'UTC',
    });
    expect(totals.window.state).toBe('ended');
    expect(totals.animals).toEqual([]);
    expect(totals.historyOverlaps).toBe(false);
  });
});

describe('calc scope', () => {
  it('stays unregistered, store-free, and free of innerHTML', () => {
    const src = readFileSync('src/calcs/certification-thresholds.js', 'utf8');
    expect(src).not.toMatch(/innerHTML/);
    expect(src).not.toMatch(/registerCalc\s*\(/);
    expect(src).not.toMatch(/from '\.\.\/features\//);
    expect(src).not.toMatch(/from '\.\.\/data\//);
    expect(src).not.toMatch(/\bnew Date\b/);
    expect(src).not.toMatch(/86400000/);
  });
});
