/** @file #612 Part 2 — lot lactation split and periods. Tests 25–27, 29, 31. */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  lactatingHeadsOnLot,
  periodCoversDay,
  overdueWeaningLots,
} from '../../src/calcs/lactation.js';
import {
  groupDayDmi,
  groupDayMembers,
  groupDayExcretionRates,
} from '../../src/calcs/window-helpers.js';
import { dailyDmiForAnimal, farmWideActiveDmiKg } from '../../src/features/feed/feed-day-goal.js';
import { _reset, add, mergeRemote } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as AnimalClassEntity from '../../src/entities/animal-class.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';

const EWE = {
  id: 'c-ewe', species: 'sheep', role: 'ewe',
  dmiPct: 3.0, dmiPctLactating: 4.5, defaultWeightKg: 70,
  excretionNRate: 0.1, excretionPRate: 0.03, excretionKRate: 0.1, weaningAgeDays: null,
};
const LAMB = {
  id: 'c-lamb', species: 'sheep', role: 'lamb',
  dmiPct: 3.0, dmiPctLactating: null, defaultWeightKg: 30, weaningAgeDays: 90,
};
const RAM = { id: 'c-ram', species: 'sheep', role: 'ram', dmiPct: 3.0, dmiPctLactating: 4.5, defaultWeightKg: 90 };

const lot = (over = {}) => ({
  id: 'lot-1', sex: 'female', classId: 'c-ewe', isBulk: true, bulkHeadCount: 50, ...over,
});
const period = (over = {}) => ({
  id: 'p-1', animalId: 'lot-1', headCount: 20, startDate: '2026-03-01', endDate: null, calvedOn: '2026-03-01', ...over,
});

function groupCtx(over = {}) {
  const animal = over.animal || lot();
  return {
    memberships: [{ id: 'm-lot-1', animalId: animal.id, groupId: 'g', dateJoined: '2026-01-01', dateLeft: null }],
    animals: [animal],
    animalClasses: [EWE, LAMB, RAM],
    animalWeightRecords: [{ id: 'w-lot-1', animalId: animal.id, weightKg: (animal.bulkHeadCount || 50) * 70, recordedAt: '2026-02-01T08:00:00Z' }],
    calvingRecords: [],
    animalLactationPeriods: [period()],
    ...over,
  };
}

const gw = () => ({ id: 'gw', eventId: 'e', groupId: 'g', dateJoined: '2026-02-01', dateLeft: null, headCount: 99, avgWeightKg: 999 });

describe('OI-0293 Part 2 period coverage', () => {
  it('covers start inclusive and end exclusive', () => {
    const p = period({ startDate: '2026-03-01', endDate: '2026-04-01' });
    expect(periodCoversDay(p, '2026-02-28')).toBe(false);
    expect(periodCoversDay(p, '2026-03-01')).toBe(true);
    expect(periodCoversDay(p, '2026-03-31')).toBe(true);
    expect(periodCoversDay(p, '2026-04-01')).toBe(false);
  });
});

describe('OI-0293 Part 2 tests 25–27, 29, 31', () => {
  it('25. lot of 50 ewes, 20 lactating from 03-01: two members, total head and weight unchanged', () => {
    const members = groupDayMembers(gw(), '2026-03-15', groupCtx());
    expect(members).toHaveLength(2);
    const lact = members.find(m => m.lactating);
    const dry = members.find(m => !m.lactating);
    expect(lact).toMatchObject({ animalId: 'lot-1', heads: 20, lactating: true });
    expect(dry).toMatchObject({ animalId: 'lot-1', heads: 30, lactating: false });
    expect(lact.weightKg + dry.weightKg).toBeCloseTo(3500, 6);
    expect(lact.heads + dry.heads).toBe(50);
    expect(lact.weightKg).toBeCloseTo(1400, 6);
    expect(dry.weightKg).toBeCloseTo(2100, 6);

    const dmi = groupDayDmi(gw(), '2026-03-15', groupCtx());
    expect(dmi.head).toBe(50);
    expect(dmi.avgWeightKg).toBeCloseTo(70, 6);
    // weight-weighted mix: (1400*4.5 + 2100*3.0) / 3500 = 3.6
    expect(dmi.dmiPct).toBeCloseTo(3.6, 6);
    expect(dmi.kg).toBeCloseTo(50 * 70 * 0.036, 6);

    const excretion = groupDayExcretionRates(gw(), '2026-03-15', groupCtx());
    const dryOnly = groupDayExcretionRates(gw(), '2026-03-15', groupCtx({ animalLactationPeriods: [] }));
    expect(excretion).toEqual(dryOnly);
  });

  it('26. two overlapping waves (20 + 15) → 35 lactating; capped at 30 if the lot has 30', () => {
    const periods = [
      period({ id: 'p-a', headCount: 20, startDate: '2026-03-01', calvedOn: '2026-03-01' }),
      period({ id: 'p-b', headCount: 15, startDate: '2026-03-10', calvedOn: '2026-03-10' }),
    ];
    expect(lactatingHeadsOnLot(lot(), '2026-03-15', periods)).toBe(35);
    const members = groupDayMembers(gw(), '2026-03-15', groupCtx({ animalLactationPeriods: periods }));
    expect(members.find(m => m.lactating).heads).toBe(35);
    expect(members.find(m => !m.lactating).heads).toBe(15);

    const small = lot({ bulkHeadCount: 30 });
    expect(lactatingHeadsOnLot(small, '2026-03-15', periods)).toBe(30);
    const capped = groupDayMembers(gw(), '2026-03-15', groupCtx({
      animal: small,
      animals: [small],
      animalWeightRecords: [{ id: 'w', animalId: small.id, weightKg: 2100, recordedAt: '2026-02-01T08:00:00Z' }],
      animalLactationPeriods: periods,
    }));
    expect(capped).toHaveLength(1);
    expect(capped[0]).toMatchObject({ heads: 30, lactating: true });
    expect(capped[0].weightKg).toBeCloseTo(2100, 6);
  });

  it('27. end date: lactating on the last day before it, dry on it', () => {
    const periods = [period({ endDate: '2026-04-01' })];
    expect(lactatingHeadsOnLot(lot(), '2026-03-31', periods)).toBe(20);
    expect(lactatingHeadsOnLot(lot(), '2026-04-01', periods)).toBe(0);
    const before = groupDayMembers(gw(), '2026-03-31', groupCtx({ animalLactationPeriods: periods }));
    expect(before.find(m => m.lactating).heads).toBe(20);
    const onEnd = groupDayMembers(gw(), '2026-04-01', groupCtx({ animalLactationPeriods: periods }));
    expect(onEnd).toHaveLength(1);
    expect(onEnd[0]).toMatchObject({ heads: 50, lactating: false });
  });

  it('29. male lot: periods on a male lot are ignored', () => {
    const ram = lot({ id: 'ram-1', sex: 'male', classId: 'c-ram', bulkHeadCount: 10 });
    const periods = [period({ animalId: 'ram-1', headCount: 8 })];
    expect(lactatingHeadsOnLot(ram, '2026-03-15', periods)).toBe(0);
    const members = groupDayMembers(gw(), '2026-03-15', groupCtx({
      animal: ram,
      animals: [ram],
      animalWeightRecords: [{ id: 'w', animalId: 'ram-1', weightKg: 900, recordedAt: '2026-02-01T08:00:00Z' }],
      animalLactationPeriods: periods,
    }));
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ animalId: 'ram-1', heads: 10, lactating: false });
  });

  it('31. past day before any period is dry; a back-dated period changes past demand', () => {
    const none = groupDayDmi(gw(), '2026-02-15', groupCtx({ animalLactationPeriods: [] }));
    const before = groupDayDmi(gw(), '2026-02-15', groupCtx());
    expect(before.dmiPct).toBeCloseTo(3.0, 6);
    expect(before.kg).toBeCloseTo(none.kg, 6);
    expect(groupDayMembers(gw(), '2026-02-15', groupCtx())).toEqual([
      expect.objectContaining({ heads: 50, lactating: false }),
    ]);

    const backDated = [period({ startDate: '2026-02-01', calvedOn: '2026-02-01', headCount: 20 })];
    const after = groupDayDmi(gw(), '2026-02-15', groupCtx({ animalLactationPeriods: backDated }));
    expect(after.dmiPct).toBeCloseTo(3.6, 6);
    expect(after.kg).not.toBeCloseTo(none.kg, 6);
  });
});

describe('OI-0293 Part 2 overdue lots and farm-wide (test 30 setup + farmWide)', () => {
  it('30. overdue lot reminder uses calved_on (and skips dairy lots)', () => {
    const eweLot = lot({ operationId: 'op' });
    const classes = [EWE, { ...LAMB, weaningAgeDays: 90 }];
    const periods = [period({ calvedOn: '2026-01-01', startDate: '2026-01-01', headCount: 20 })];
    const due = overdueWeaningLots('2026-04-05', { animals: [eweLot], animalClasses: classes, animalLactationPeriods: periods });
    expect(due).toHaveLength(1);
    expect(due[0].calvedDate).toBe('2026-01-01');
    expect(due[0].weaningAgeDays).toBe(90);
    const early = overdueWeaningLots('2026-03-31', { animals: [eweLot], animalClasses: classes, animalLactationPeriods: periods });
    expect(early).toHaveLength(0);

    const dairyLot = lot({ id: 'dairy-1', classId: 'c-dcow' });
    const dairyCls = { id: 'c-dcow', species: 'dairy_cattle', role: 'cow', dmiPct: 3.0, dmiPctLactating: 4.0 };
    const dairyAge = { id: 'c-calf', species: 'dairy_cattle', role: 'calf', weaningAgeDays: 60 };
    expect(overdueWeaningLots('2026-06-01', {
      animals: [dairyLot],
      animalClasses: [dairyCls, dairyAge],
      animalLactationPeriods: [period({ animalId: 'dairy-1', calvedOn: '2026-01-01', startDate: '2026-01-01' })],
    })).toHaveLength(0);
  });

  it('farmWideActiveDmiKg splits a lactating lot the same way', () => {
    _reset();
    const OP = '00000000-0000-0000-0000-000000000701';
    add('operations', OperationEntity.create({ id: OP, name: 'Op' }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('animalClasses', AnimalClassEntity.create({
      id: 'c-ewe', operationId: OP, name: 'Ewe', species: 'sheep', role: 'ewe',
      defaultWeightKg: 70, dmiPct: 3.0, dmiPctLactating: 4.5,
    }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
    add('animals', AnimalEntity.create({
      id: 'lot-1', operationId: OP, sex: 'female', classId: 'c-ewe', isBulk: true, bulkHeadCount: 50, active: true,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalWeightRecords', WeightEntity.create({
      id: 'w-lot-1', operationId: OP, animalId: 'lot-1', weightKg: 3500, recordedAt: '2026-02-01T08:00:00Z', source: 'manual',
    }), WeightEntity.validate, WeightEntity.toSupabaseShape, 'animal_weight_records');
    mergeRemote('animalLactationPeriods', [{
      id: 'p-1', operationId: OP, animalId: 'lot-1', headCount: 20,
      startDate: '2026-03-01', endDate: null, calvedOn: '2026-03-01',
    }]);
    const expected = dailyDmiForAnimal(1400, EWE, true) + dailyDmiForAnimal(2100, EWE, false);
    expect(farmWideActiveDmiKg()).toBeCloseTo(expected, 6);
    expect(expected).toBeCloseTo(3500 * 0.036, 6);
  });
});
