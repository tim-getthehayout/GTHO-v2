/**
 * @file #540 PR B — due-date calc: Cy (count from last calving + return-to-cycle days) and Eb (a dam that
 * has calved is open, so no expected calving until a later breeding record).
 * Brief: session_briefs/CALVING_OFFSPRING_DEFAULTS_2026-12-02.md (3e91c47) §2.1, S33-S39.
 */
import { describe, it, expect } from 'vitest';
import {
  dueBandForFemale,
  isPregnancyCheckMember,
  fertileFromDate,
  clipIntervalsToFertileFrom,
  latestCalvingDate,
  resolvePregCheckProtocol,
  addDaysToDateOnly,
} from '../../../src/calcs/bull-exposure.js';

const OP = '00000000-0000-0000-0000-000000054001';
const COW69 = '00000000-0000-0000-0000-000000054069';
const EWE = '00000000-0000-0000-0000-0000000540e1';
const DOE = '00000000-0000-0000-0000-0000000540d1';
const OTHER = '00000000-0000-0000-0000-0000000540a1';

const cowClass = { id: 'c-cow', operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow' };
const eweClass = { id: 'c-ewe', operationId: OP, name: 'Ewe', species: 'sheep', role: 'ewe' };
const doeClass = { id: 'c-doe', operationId: OP, name: 'Doe', species: 'goat', role: 'doe' };
const otherClass = { id: 'c-oth', operationId: OP, name: 'Llama', species: 'other', role: 'cow' };

const animal = (id, cls, overrides = {}) => ({
  id, operationId: OP, classId: cls.id, sex: 'female', active: true, confirmedBred: false, ...overrides,
});
const iv = (femaleId, exposureStart, exposureEnd, extra = {}) => ({
  femaleId, maleId: 'bull-omar', exposureStart, exposureEnd, includeInView: true, ...extra,
});

describe('S34 cow 69: calved 2026-11-26, cattle P=45, shared-event exposure 2026-08-31 → open', () => {
  const cow69 = animal(COW69, cowClass);
  const calving = [
    { damId: COW69, calvedAt: '2025-06-10' },
    { damId: COW69, calvedAt: '2026-11-26' },
  ];
  const open = [iv(COW69, '2026-08-31', null)];
  const band = (asOfDate, extra = {}) => dueBandForFemale({
    animal: cow69, animalClass: cowClass, intervals: open, breedingRecords: [],
    calvingRecords: calving, farmSettings: null, asOfDate, ...extra,
  });

  it('fertileFrom is last calving + 45 = 2027-01-10', () => {
    expect(latestCalvingDate(calving, COW69)).toBe('2026-11-26');
    expect(fertileFromDate('2026-11-26', 45)).toBe('2027-01-10');
    expect(band('2026-12-02').fertileFrom).toBe('2027-01-10');
  });

  it('2026-12-02 and 2027-01-09: no earliest, no latest, no expected calving', () => {
    for (const day of ['2026-12-02', '2027-01-09']) {
      const b = band(day);
      expect(b.earliestDue).toBeNull();
      expect(b.latestDue).toBeNull();
      expect(b.expectedCalving).toBeNull();
      expect(b.missingExposure).toBe(false);
    }
  });

  it('2027-01-10: 2027-10-20 – open', () => {
    const b = band('2027-01-10');
    expect(b.earliestDue).toBe('2027-10-20');
    expect(b.latestDue).toBeNull();
    expect(b.usedCalvingForEarliest).toBe(true);
  });

  it('bull window closed on 2027-01-09: no band on or after 2027-01-10', () => {
    const closed = [iv(COW69, '2026-08-31', '2027-01-09')];
    for (const day of ['2027-01-10', '2027-03-01']) {
      const b = dueBandForFemale({
        animal: cow69, animalClass: cowClass, intervals: closed, breedingRecords: [],
        calvingRecords: calving, farmSettings: null, asOfDate: day,
      });
      expect(b.earliestDue).toBeNull();
      expect(b.latestDue).toBeNull();
    }
  });

  it('stale confirmed_bred_date 2026-04-20 with the tick on never produces 2027-01-28', () => {
    const stale = animal(COW69, cowClass, { confirmedBred: true, confirmedBredDate: '2026-04-20' });
    for (const day of ['2026-12-02', '2027-01-10']) {
      const b = dueBandForFemale({
        animal: stale, animalClass: cowClass, intervals: open, breedingRecords: [],
        calvingRecords: calving, farmSettings: null, asOfDate: day,
      });
      expect(b.latestDue).not.toBe('2027-01-28');
      expect(b.latestDue).toBeNull();
    }
    expect(dueBandForFemale({
      animal: stale, animalClass: cowClass, intervals: open, breedingRecords: [],
      calvingRecords: calving, farmSettings: null, asOfDate: '2026-12-02',
    }).earliestDue).toBeNull();
  });

  it('honours the farm return_to_cycle_days_cattle value (60 → fertileFrom 2027-01-25)', () => {
    const b = band('2027-01-24', { farmSettings: { returnToCycleDaysCattle: 60 } });
    expect(b.fertileFrom).toBe('2027-01-25');
    expect(b.earliestDue).toBeNull();
    expect(band('2027-01-25', { farmSettings: { returnToCycleDaysCattle: 60 } }).earliestDue)
      .toBe(addDaysToDateOnly('2027-01-25', 283));
  });
});

describe('S35 no calving record / calving row without a calf', () => {
  it('a dam with no calving record shows the raw exposure window with no wait', () => {
    const a = animal(OTHER, cowClass);
    const b = dueBandForFemale({
      animal: a, animalClass: cowClass, intervals: [iv(OTHER, '2026-05-01', '2026-06-01')],
      breedingRecords: [], calvingRecords: [], farmSettings: null, asOfDate: '2026-05-02',
    });
    expect(b.fertileFrom).toBeNull();
    expect(b.earliestDue).toBe(addDaysToDateOnly('2026-05-01', 283));
    expect(b.latestDue).toBe(addDaysToDateOnly('2026-06-01', 283));
    expect(b.missingCalving).toBe(true);
  });

  it('a calving row with calf_id null still sets fertileFrom from calved_at', () => {
    const a = animal(OTHER, cowClass);
    const calvingRecords = [{ damId: OTHER, calvedAt: '2026-11-26', calfId: null }];
    const b = dueBandForFemale({
      animal: a, animalClass: cowClass, intervals: [iv(OTHER, '2026-08-31', null)],
      breedingRecords: [], calvingRecords, farmSettings: null, asOfDate: '2026-12-02',
    });
    expect(b.fertileFrom).toBe('2027-01-10');
    expect(b.earliestDue).toBeNull();
  });
});

describe('S36 species: own return-to-cycle days; other never gets a band', () => {
  it('ewe and doe use P=25 and gestation 150; the farm value wins when saved', () => {
    for (const [id, cls] of [[EWE, eweClass], [DOE, doeClass]]) {
      const a = animal(id, cls);
      const calvingRecords = [{ damId: id, calvedAt: '2026-11-26' }];
      const args = {
        animal: a, animalClass: cls, intervals: [iv(id, '2026-08-31', null)],
        breedingRecords: [], calvingRecords,
      };
      expect(dueBandForFemale({ ...args, farmSettings: null, asOfDate: '2026-12-20' }).earliestDue).toBeNull();
      const b = dueBandForFemale({ ...args, farmSettings: null, asOfDate: '2026-12-21' });
      expect(b.fertileFrom).toBe('2026-12-21');
      expect(b.earliestDue).toBe(addDaysToDateOnly('2026-12-21', 150));
      const saved = cls === eweClass ? { returnToCycleDaysSheep: 40 } : { returnToCycleDaysGoat: 40 };
      expect(dueBandForFemale({ ...args, farmSettings: saved, asOfDate: '2026-12-21' }).earliestDue).toBeNull();
      expect(dueBandForFemale({ ...args, farmSettings: saved, asOfDate: '2027-01-05' }).fertileFrom).toBe('2027-01-05');
    }
  });

  it('an "other" species animal never joins Pregnancy Check', () => {
    const a = animal(OTHER, otherClass);
    expect(isPregnancyCheckMember({
      animal: a, animalClass: otherClass, intervals: [iv(OTHER, '2025-01-01', null)],
      calvingRecords: [], protocol: resolvePregCheckProtocol(null), farmSettings: null, asOfDate: '2026-12-02',
    })).toBe(false);
  });
});

describe('S37 Pregnancy Check uses the same clip (28/70 protocol, cattle)', () => {
  const cow69 = animal(COW69, cowClass);
  const calving = [{ damId: COW69, calvedAt: '2026-11-26' }];
  const protocol = { minDaysSinceExposure: 28, minDaysPostCalving: 70, combine: 'AND', family: 'cattle' };
  const member = (intervals, asOfDate) => isPregnancyCheckMember({
    animal: cow69, animalClass: cowClass, intervals, calvingRecords: calving, protocol, farmSettings: null, asOfDate,
  });

  it('cow 69 qualifies no earlier than 2027-02-07 (28 days from the clipped start 2027-01-10)', () => {
    const open = [iv(COW69, '2026-08-31', null)];
    expect(member(open, '2027-02-04')).toBe(false); // 70-day gate met, 25 days from the clipped start
    expect(member(open, '2027-02-06')).toBe(false);
    expect(member(open, '2027-02-07')).toBe(true);
  });

  it('without the clip the Aug 31 start would have qualified on 2027-02-04 (regression pin)', () => {
    const a = animal(OTHER, cowClass);
    expect(isPregnancyCheckMember({
      animal: a, animalClass: cowClass, intervals: [iv(OTHER, '2026-08-31', null)],
      calvingRecords: [], protocol, farmSettings: null, asOfDate: '2026-12-02',
    })).toBe(true);
  });

  it('exposure that ended before fertileFrom never qualifies, even long after', () => {
    const closed = [iv(COW69, '2026-08-31', '2027-01-09')];
    expect(member(closed, '2027-02-07')).toBe(false);
    expect(member(closed, '2027-06-01')).toBe(false);
  });

  it('exposure ending on fertileFrom counts one day from that start', () => {
    const edge = [iv(COW69, '2026-08-31', '2027-01-10')];
    expect(member(edge, '2027-02-07')).toBe(true);
  });

  it('a later interval after fertileFrom still counts when an earlier one ended before it', () => {
    const two = [iv(COW69, '2026-08-31', '2026-12-01'), iv(COW69, '2027-01-20', null)];
    expect(member(two, '2027-02-16')).toBe(false); // 27 days from 2027-01-20
    expect(member(two, '2027-02-17')).toBe(true);
  });

  it('clipIntervalsToFertileFrom leaves intervals alone when there is no calving', () => {
    const list = [iv(COW69, '2026-08-31', null)];
    expect(clipIntervalsToFertileFrom(list, null)).toBe(list);
  });
});

describe('S38 confirm date before the last calving / fertileFrom is ignored', () => {
  const calvingRecords = [{ damId: COW69, calvedAt: '2026-11-26' }];
  const intervals = [iv(COW69, '2026-08-31', null)];
  const run = (confirmedBredDate, asOfDate = '2027-02-01') => dueBandForFemale({
    animal: animal(COW69, cowClass, { confirmedBred: true, confirmedBredDate }),
    animalClass: cowClass, intervals, breedingRecords: [], calvingRecords, farmSettings: null, asOfDate,
  });

  it('a confirm date before the last calving cannot cap or invert the band', () => {
    const b = run('2026-04-20');
    expect(b.earliestDue).toBe('2027-10-20');
    expect(b.latestDue).toBeNull();
  });

  it('a confirm date after the calving but before fertileFrom is ignored too', () => {
    const b = run('2027-01-05');
    expect(b.latestDue).toBeNull();
  });

  it('a confirm date on or after fertileFrom caps as before (L1)', () => {
    const b = run('2027-01-10');
    expect(b.earliestDue).toBe('2027-10-20');
    expect(b.latestDue).toBe('2027-10-20');
    expect(run('2027-01-20').latestDue).toBe(addDaysToDateOnly('2027-01-20', 283));
  });
});

describe('S39 Eb: a dam that calved shows no expected calving until a later breeding record', () => {
  const calvingRecords = [{ damId: COW69, calvedAt: '2026-11-26' }];
  const a = animal(COW69, cowClass);
  const run = (breedingRecords, calvings = calvingRecords) => dueBandForFemale({
    animal: a, animalClass: cowClass, intervals: [], breedingRecords, calvingRecords: calvings,
    farmSettings: null, asOfDate: '2027-06-01',
  });

  it('a breeding record bred before fertileFrom is history only', () => {
    expect(run([
      { animalId: COW69, bredAt: '2026-02-01T12:00:00Z', expectedCalving: '2026-11-12' },
      { animalId: COW69, bredAt: '2027-01-09T12:00:00Z', expectedCalving: '2027-10-19' },
    ]).expectedCalving).toBeNull();
  });

  it('a record bred on or after fertileFrom shows its expected calving (latest wins)', () => {
    expect(run([
      { animalId: COW69, bredAt: '2026-02-01T12:00:00Z', expectedCalving: '2026-11-12' },
      { animalId: COW69, bredAt: '2027-01-10T12:00:00Z', expectedCalving: '2027-10-20' },
      { animalId: COW69, bredAt: '2027-02-01T12:00:00Z', expectedCalving: '2027-11-12' },
    ]).expectedCalving).toBe('2027-11-12');
  });

  it('a record without a bred date cannot count after a calving', () => {
    expect(run([{ animalId: COW69, bredAt: null, expectedCalving: '2027-10-20' }]).expectedCalving).toBeNull();
  });

  it('a dam with no calving is unaffected', () => {
    expect(run([
      { animalId: COW69, bredAt: '2026-02-01T12:00:00Z', expectedCalving: '2026-11-12' },
    ], []).expectedCalving).toBe('2026-11-12');
  });

  it("another dam's records are never read", () => {
    expect(run([{ animalId: OTHER, bredAt: '2027-02-01T12:00:00Z', expectedCalving: '2027-11-12' }]).expectedCalving).toBeNull();
  });
});

describe('S33 twins: two calving rows on one date leave the band unchanged', () => {
  it('latestCalvingDate is the shared date and fertileFrom is unchanged', () => {
    const one = [{ damId: COW69, calvedAt: '2026-11-26', calfId: 'a' }];
    const twins = [...one, { damId: COW69, calvedAt: '2026-11-26', calfId: 'b' }];
    expect(latestCalvingDate(twins, COW69)).toBe('2026-11-26');
    const args = {
      animal: animal(COW69, cowClass), animalClass: cowClass, intervals: [iv(COW69, '2026-08-31', null)],
      breedingRecords: [], farmSettings: null, asOfDate: '2027-01-10',
    };
    expect(dueBandForFemale({ ...args, calvingRecords: twins })).toEqual(dueBandForFemale({ ...args, calvingRecords: one }));
  });
});
