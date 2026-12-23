/** @file OI-0293 / #612 Part 1 — dry / lactating status drives DMI. Tests 1–17 (calc) and 19 (feed day-goal). */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  lactationStatusOn,
  DEPARTED_OFFSPRING_COUNTS_AS_WEANED,
  overdueWeaningDams,
  offspringWeaningAgeDays,
  calendarDateOf,
} from '../../src/calcs/lactation.js';
import {
  groupDayDmi, groupWindowsDailyDemand, dmiBasisNote,
} from '../../src/calcs/window-helpers.js';
import { groupDayMembers } from '../../src/calcs/primitives/animal-days.js';
import { classDmiPctFor, DEFAULT_DMI_PCT, groupDayExcretionRates } from '../../src/calcs/primitives/rates.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/lactation.js';
import { dailyDmiForAnimal, farmWideActiveDmiKg } from '../../src/features/feed/feed-day-goal.js';
import { _reset, add } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as AnimalClassEntity from '../../src/entities/animal-class.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';
import * as CalvingEntity from '../../src/entities/animal-calving-record.js';

const COW = { id: 'c-cow', species: 'beef_cattle', role: 'cow', dmiPct: 2.5, dmiPctLactating: 3.0, defaultWeightKg: 545, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136 };
const CALF_CLS = { id: 'c-calf', species: 'beef_cattle', role: 'calf', dmiPct: 3.0, dmiPctLactating: null, defaultWeightKg: 113, weaningAgeDays: 205 };
const DAIRY = { id: 'c-dcow', species: 'dairy_cattle', role: 'cow', dmiPct: 3.0, dmiPctLactating: 4.0, defaultWeightKg: 680 };
const HEIFER = { id: 'c-heifer', species: 'beef_cattle', role: 'heifer', dmiPct: 2.5, dmiPctLactating: null, defaultWeightKg: 363 };
const STEER = { id: 'c-steer', species: 'beef_cattle', role: 'steer', dmiPct: 2.5, dmiPctLactating: 3.0, defaultWeightKg: 454 };

function localNoon(year, monthIndex, day, hour = 12) {
  return new Date(year, monthIndex, day, hour).toISOString();
}

const cow = (over = {}) => ({ id: 'cow-1', sex: 'female', classId: 'c-cow', isBulk: false, ...over });
const calf = (over = {}) => ({ id: 'calf-1', sex: 'female', classId: 'c-calf', isBulk: false, weaned: false, weanedDate: null, ...over });
const calving = (over = {}) => ({
  id: 'cr-1', damId: 'cow-1', calfId: 'calf-1', calvedAt: localNoon(2026, 4, 1), stillbirth: false, driedOffDate: null, ...over,
});

function ctx(over = {}) {
  return {
    animals: [cow(), calf()],
    animalClasses: [COW, CALF_CLS],
    calvingRecords: [calving()],
    ...over,
  };
}

function groupCtx(over = {}) {
  const base = ctx(over);
  return {
    memberships: [{ id: 'm-cow-1', animalId: 'cow-1', groupId: 'g', dateJoined: '2026-01-01', dateLeft: null }],
    animals: base.animals,
    animalClasses: base.animalClasses,
    animalWeightRecords: [{ id: 'w-cow-1', animalId: 'cow-1', weightKg: 545, recordedAt: '2026-04-01T08:00:00Z' }],
    calvingRecords: base.calvingRecords,
  };
}

const gw = (extra = {}) => ({ id: 'gw', eventId: 'e', groupId: 'g', dateJoined: '2026-03-01', dateLeft: null, headCount: 99, avgWeightKg: 999, ...extra });

describe('OI-0293 Q-A1 named rule', () => {
  it('default A is no auto-wean for a departed calf', () => {
    expect(DEPARTED_OFFSPRING_COUNTS_AS_WEANED).toBe(false);
  });
});

describe('OI-0293 lactationStatusOn', () => {
  it('1. beef cow, calf not weaned, 2026-06-01: lactating', () => {
    const s = lactationStatusOn(cow(), '2026-06-01', ctx());
    expect(s.lactating).toBe(true);
    expect(s.since).toBe('2026-05-01');
    expect(s.record.id).toBe('cr-1');
    const d = groupDayDmi(gw(), '2026-06-01', groupCtx());
    expect(d.dmiPct).toBeCloseTo(3.0, 6);
    expect(d.kg).toBeCloseTo(16.35, 6);
  });

  it('2. weanedDate 2026-06-10: lactating on 06-09, dry on 06-10', () => {
    const c = ctx({ animals: [cow(), calf({ weaned: true, weanedDate: '2026-06-10' })] });
    expect(lactationStatusOn(cow(), '2026-06-09', c).lactating).toBe(true);
    expect(lactationStatusOn(cow(), '2026-06-10', c).lactating).toBe(false);
    expect(groupDayDmi(gw(), '2026-06-09', groupCtx({ animals: c.animals })).kg).toBeCloseTo(16.35, 6);
    expect(groupDayDmi(gw(), '2026-06-10', groupCtx({ animals: c.animals })).kg).toBeCloseTo(13.625, 6);
  });

  it('3. weaned true with no date ends on the calf row updatedAt date', () => {
    const c = ctx({ animals: [cow(), calf({ weaned: true, weanedDate: null, updatedAt: localNoon(2026, 5, 12) })] });
    expect(lactationStatusOn(cow(), '2026-06-11', c).lactating).toBe(true);
    expect(lactationStatusOn(cow(), '2026-06-12', c).lactating).toBe(false);
  });

  it('4. twins: lactating until both are weaned', () => {
    const calf2 = calf({ id: 'calf-2' });
    const records = [
      calving(),
      calving({ id: 'cr-2', calfId: 'calf-2' }),
    ];
    const oneWeaned = ctx({
      animals: [cow(), calf({ weaned: true, weanedDate: '2026-06-01' }), calf2],
      calvingRecords: records,
    });
    expect(lactationStatusOn(cow(), '2026-07-01', oneWeaned).lactating).toBe(true);
    const both = ctx({
      animals: [
        cow(),
        calf({ weaned: true, weanedDate: '2026-06-01' }),
        calf({ id: 'calf-2', weaned: true, weanedDate: '2026-06-20' }),
      ],
      calvingRecords: records,
    });
    expect(lactationStatusOn(cow(), '2026-06-19', both).lactating).toBe(true);
    expect(lactationStatusOn(cow(), '2026-06-20', both).lactating).toBe(false);
  });

  it('5. dairy cow: weaning does not end it; dried_off_date 2026-09-01 does', () => {
    const dam = cow({ classId: 'c-dcow' });
    const weaned = ctx({
      animals: [dam, calf({ weaned: true, weanedDate: '2026-05-10' })],
      animalClasses: [DAIRY, CALF_CLS],
      calvingRecords: [calving({ driedOffDate: '2026-09-01' })],
    });
    expect(lactationStatusOn(dam, '2026-08-31', weaned).lactating).toBe(true);
    expect(lactationStatusOn(dam, '2026-09-01', weaned).lactating).toBe(false);
  });

  it('6. future-dated dry-off is respected', () => {
    const c = ctx({ calvingRecords: [calving({ driedOffDate: '2026-12-15' })] });
    expect(lactationStatusOn(cow(), '2026-12-14', c).lactating).toBe(true);
    expect(lactationStatusOn(cow(), '2026-12-15', c).lactating).toBe(false);
    expect(lactationStatusOn(cow(), '2026-12-20', c).lactating).toBe(false);
  });

  it('7. calf sold / culled / inactive / reclassed, no weaning: still lactating (Q1 C)', () => {
    const cases = [
      calf({ active: false, cullDate: '2026-05-20', cullReason: 'Sold' }),
      calf({ active: false, cullDate: '2026-05-20', cullReason: 'Died (natural)' }),
      calf({ active: false }),
      calf({ classId: 'c-steer' }),
    ];
    for (const offspring of cases) {
      const c = ctx({ animals: [cow(), offspring], animalClasses: [COW, CALF_CLS, STEER] });
      expect(lactationStatusOn(cow(), '2026-08-01', c).lactating).toBe(true);
    }
  });

  it('8. no calving record, or bred but not calved: dry (Q4)', () => {
    expect(lactationStatusOn(cow({ confirmedBred: true }), '2026-06-01', { ...ctx(), calvingRecords: [] }).lactating).toBe(false);
    expect(lactationStatusOn(cow({ confirmedBred: true }), '2026-06-01', { animals: [cow()], animalClasses: [COW], calvingRecords: [] }).lactating).toBe(false);
  });

  it('9. male, steer, ram, wether, no-class female: dry; lactating % ignored', () => {
    const day = '2026-06-01';
    const records = [calving({ damId: 'other-1' })];
    const c = { calvingRecords: records, animals: [], animalClasses: [COW, STEER] };
    expect(lactationStatusOn({ id: 'bull-1', sex: 'male', classId: 'c-cow' }, day, c).lactating).toBe(false);
    expect(lactationStatusOn({ id: 'steer-1', sex: 'male', classId: 'c-steer' }, day, { ...c, calvingRecords: [calving({ damId: 'steer-1' })] }).lactating).toBe(false);
    expect(lactationStatusOn({ id: 'ram-1', sex: 'male', classId: 'c-ram' }, day, c).lactating).toBe(false);
    expect(lactationStatusOn({ id: 'wether-1', sex: 'male', classId: 'c-wether' }, day, c).lactating).toBe(false);
    expect(lactationStatusOn({ id: 'plain-f', sex: 'female' }, day, { ...c, calvingRecords: [] }).lactating).toBe(false);
  });

  it('10. heifer-class female with a calving and blank lactating %: dry % + noLactRateHeads', () => {
    const dam = cow({ classId: 'c-heifer' });
    const g = groupCtx({
      animals: [dam, calf()],
      animalClasses: [HEIFER, CALF_CLS],
    });
    g.animals[0] = dam;
    const d = groupDayDmi(gw(), '2026-06-01', g);
    expect(lactationStatusOn(dam, '2026-06-01', g).lactating).toBe(true);
    expect(d.dmiPct).toBeCloseTo(2.5, 6);
    expect(d.kg).toBeCloseTo(13.625, 6);
    expect(d.fallbacks.noLactRateHeads).toBe(1);
  });

  it('11. class lactating % blank on a cow: dry %, fallback counted, tooltip from dmiBasisNote', () => {
    const blankCow = { ...COW, dmiPctLactating: null };
    const g = groupCtx({ animalClasses: [blankCow, CALF_CLS] });
    const d = groupDayDmi(gw(), '2026-06-01', g);
    expect(d.dmiPct).toBeCloseTo(2.5, 6);
    expect(d.fallbacks.noLactRateHeads).toBe(1);
    expect(dmiBasisNote(d)).toBe('1 lactating head at the dry % (class has no lactating %)');
  });

  it('12. a second, later calving replaces the first (first dried_off_date does not carry)', () => {
    const c = ctx({
      calvingRecords: [
        calving({ id: 'cr-old', calvedAt: localNoon(2025, 3, 1), driedOffDate: '2025-10-01', calfId: 'calf-old' }),
        calving({ id: 'cr-new', calvedAt: localNoon(2026, 4, 1), driedOffDate: null, calfId: 'calf-1' }),
      ],
      animals: [cow(), calf(), calf({ id: 'calf-old', weaned: true, weanedDate: '2025-10-01' })],
    });
    const s = lactationStatusOn(cow(), '2026-06-01', c);
    expect(s.lactating).toBe(true);
    expect(s.since).toBe('2026-05-01');
    expect(s.record.id).toBe('cr-new');
  });

  it('13. stillbirth: beef dry, dairy lactating', () => {
    const beef = ctx({ calvingRecords: [calving({ stillbirth: true, calfId: null })] });
    expect(lactationStatusOn(cow(), '2026-06-01', beef).lactating).toBe(false);
    const dam = cow({ classId: 'c-dcow' });
    const dairy = ctx({
      animals: [dam],
      animalClasses: [DAIRY],
      calvingRecords: [calving({ stillbirth: true, calfId: null })],
    });
    expect(lactationStatusOn(dam, '2026-06-01', dairy).lactating).toBe(true);
  });
});

describe('OI-0293 groupDayDmi mix and R7 empty ctx', () => {
  it('14. back-dating a weaning changes the earlier day group DMI (compute-on-read)', () => {
    const before = groupDayDmi(gw(), '2026-06-05', groupCtx());
    expect(before.kg).toBeCloseTo(16.35, 6);
    const after = groupDayDmi(gw(), '2026-06-05', groupCtx({
      animals: [cow(), calf({ weaned: true, weanedDate: '2026-06-01' })],
    }));
    expect(after.kg).toBeCloseTo(13.625, 6);
  });

  it('15. group of 10 cows, 4 lactating: weight-weighted mix', () => {
    const animals = [];
    const memberships = [];
    const weights = [];
    const records = [];
    for (let i = 1; i <= 10; i += 1) {
      const id = `cow-${i}`;
      animals.push(cow({ id }));
      memberships.push({ id: `m-${id}`, animalId: id, groupId: 'g', dateJoined: '2026-01-01', dateLeft: null });
      weights.push({ id: `w-${id}`, animalId: id, weightKg: 545, recordedAt: '2026-04-01T08:00:00Z' });
      if (i <= 4) {
        const calfId = `calf-${i}`;
        animals.push(calf({ id: calfId }));
        records.push(calving({ id: `cr-${i}`, damId: id, calfId }));
      }
    }
    const d = groupDayDmi(gw(), '2026-06-01', {
      memberships, animals, animalClasses: [COW, CALF_CLS], animalWeightRecords: weights, calvingRecords: records,
    });
    const pct = (4 * 3.0 + 6 * 2.5) / 10;
    expect(d.dmiPct).toBeCloseTo(pct, 6);
    expect(d.head).toBe(10);
    expect(d.kg).toBeCloseTo(10 * 545 * pct / 100, 6);
  });

  it('16. groupDayDmi with no calvingRecords ctx equals today (all dry) for the same fixture', () => {
    const withEmpty = groupDayDmi(gw(), '2026-06-01', { ...groupCtx(), calvingRecords: [] });
    const without = groupDayDmi(gw(), '2026-06-01', { ...groupCtx(), calvingRecords: undefined });
    const dry = groupDayDmi(gw(), '2026-06-01', groupCtx({
      animals: [cow(), calf({ weaned: true, weanedDate: '2026-05-02' })],
    }));
    expect(withEmpty.kg).toBeCloseTo(dry.kg, 6);
    expect(without.kg).toBeCloseTo(dry.kg, 6);
    expect(withEmpty.dmiPct).toBeCloseTo(2.5, 6);
  });

  it('17. forecast day = today + 10: lactating iff still lactating today (no auto end at weaning age)', () => {
    const today = '2026-06-01';
    const forecast = '2026-06-11';
    const c = ctx();
    expect(lactationStatusOn(cow(), today, c).lactating).toBe(true);
    expect(lactationStatusOn(cow(), forecast, c).lactating).toBe(true);
    const dried = ctx({ calvingRecords: [calving({ driedOffDate: today })] });
    expect(lactationStatusOn(cow(), today, dried).lactating).toBe(false);
    expect(lactationStatusOn(cow(), forecast, dried).lactating).toBe(false);
  });

  it('excretion rates are unchanged when members lactate (S3)', () => {
    const g = groupCtx();
    const wet = groupDayExcretionRates(gw(), '2026-06-01', g);
    const dry = groupDayExcretionRates(gw(), '2026-06-01', { ...g, calvingRecords: [] });
    expect(wet).toEqual(dry);
    expect(wet.n).toBeCloseTo(0.145, 6);
  });

  it('classDmiPctFor uses lactating % only when it is > 0', () => {
    expect(classDmiPctFor(COW, true)).toEqual({ pct: 3.0, source: 'lactating' });
    expect(classDmiPctFor(COW, false).pct).toBeCloseTo(2.5, 6);
    expect(classDmiPctFor({ ...COW, dmiPctLactating: 0 }, true).noLactRate).toBe(true);
    expect(classDmiPctFor({ ...COW, dmiPctLactating: 0 }, true).pct).toBeCloseTo(2.5, 6);
    expect(classDmiPctFor(null, false).pct).toBe(DEFAULT_DMI_PCT);
  });

  it('groupDayMembers sets lactating on individuals only', () => {
    const members = groupDayMembers(gw(), '2026-06-01', groupCtx());
    expect(members).toHaveLength(1);
    expect(members[0].lactating).toBe(true);
    const lot = groupDayMembers(gw(), '2026-06-01', groupCtx({
      animals: [cow({ isBulk: true, bulkHeadCount: 10 }), calf()],
    }));
    expect(lot[0].lactating).toBe(false);
    expect(lot[0].heads).toBe(10);
  });

  it('Lactation status registry example matches fn', () => {
    const calc = getCalcByName('Lactation status');
    expect(calc).toBeTruthy();
    const out = calc.fn(calc.example.inputs);
    expect(out.lactating).toBe(calc.example.output.lactating);
    expect(out.since).toBe(calc.example.output.since);
  });

  it('calendarDateOf reads a date-only string or local noon as that calendar day', () => {
    expect(calendarDateOf('2026-05-01')).toBe('2026-05-01');
    expect(calendarDateOf(localNoon(2026, 4, 1))).toBe('2026-05-01');
  });
});


describe('OI-0293 test 19 — farmWideActiveDmiKg and dailyDmiForAnimal', () => {
  const OP = '00000000-0000-0000-0000-000000000601';
  const COW_ID = '00000000-0000-0000-0000-000000000602';
  const CALF_ID = '00000000-0000-0000-0000-000000000603';
  const CLASS_ID = '00000000-0000-0000-0000-000000000604';

  beforeEach(() => {
    _reset();
    add('operations', OperationEntity.create({ id: OP, name: 'Op 612', unitSystem: 'metric' }),
      OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('animalClasses', AnimalClassEntity.create({
      id: CLASS_ID, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
      defaultWeightKg: 545, dmiPct: 2.5, dmiPctLactating: 3.0,
    }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
    add('animals', AnimalEntity.create({
      id: COW_ID, operationId: OP, sex: 'female', tagNum: 'C-01', classId: CLASS_ID, active: true,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animals', AnimalEntity.create({
      id: CALF_ID, operationId: OP, sex: 'female', tagNum: 'CF-01', active: false, weaned: false,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalWeightRecords', WeightEntity.create({
      operationId: OP, animalId: COW_ID, recordedAt: '2026-04-01T12:00:00.000Z', weightKg: 545, source: 'manual',
    }), WeightEntity.validate, WeightEntity.toSupabaseShape, 'animal_weight_records');
    add('animalCalvingRecords', CalvingEntity.create({
      operationId: OP, damId: COW_ID, calfId: CALF_ID, calvedAt: localNoon(2026, 4, 1),
    }), CalvingEntity.validate, CalvingEntity.toSupabaseShape, 'animal_calving_records');
  });

  it('dailyDmiForAnimal(weight, cls, true) uses the lactating %', () => {
    const cls = { dmiPct: 2.5, dmiPctLactating: 3.0 };
    expect(dailyDmiForAnimal(545, cls, true)).toBeCloseTo(16.35, 6);
    expect(dailyDmiForAnimal(545, cls, false)).toBeCloseTo(13.625, 6);
    expect(dailyDmiForAnimal(545, { dmiPct: 2.5, dmiPctLactating: null }, true)).toBeCloseTo(13.625, 6);
  });

  it('farmWideActiveDmiKg includes the lactation uplift', () => {
    expect(farmWideActiveDmiKg()).toBeCloseTo(16.35, 6);
  });
});
