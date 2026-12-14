/** @file #612 Part 2 — lot lactation split and periods. Tests 25–27, 29, 31. */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../src/data/schema-release.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    RELEASED_SCHEMA_VERSION: 63,
    isLactationPeriodsReleased: () => true,
  };
});
import {
  lactatingHeadsOnLot,
  periodCoversDay,
  overdueWeaningLots,
} from '../../src/calcs/lactation.js';
import { groupDayDmi } from '../../src/calcs/window-helpers.js';
import { groupDayExcretionRates } from '../../src/calcs/primitives/rates.js';
import { groupDayMembers } from '../../src/calcs/primitives/animal-days.js';
import { dailyDmiForAnimal, farmWideActiveDmiKg } from '../../src/features/feed/feed-day-goal.js';
import { _reset, add, getAll, getById, mergeRemote, setSyncAdapter } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as AnimalClassEntity from '../../src/entities/animal-class.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';
import * as PeriodEntity from '../../src/entities/animal-lactation-period.js';
import { startLotLactation, weanOrDryOffLot } from '../../src/features/animals/lactation-actions.js';
import { renderLambingButton, renderLotLactationChip, renderLotWeanButton, renderOverdueWeaningCard } from '../../src/features/animals/lactation-ui.js';
import { setLocale, t } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';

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
    localStorage.clear();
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

const LOT_ID = '00000000-0000-0000-0000-000000000741';
const MALE_LOT = '00000000-0000-0000-0000-000000000742';
const P_OPEN = '00000000-0000-0000-0000-000000000743';
const OP_LOT = '00000000-0000-0000-0000-000000000740';

function idleAdapter() {
  return {
    push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {}, delete: () => {},
    isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
  };
}

function seedLotFarm({ heads = 50, sex = 'female', id = LOT_ID } = {}) {
  add('operations', OperationEntity.create({ id: OP_LOT, name: 'Lot farm' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('animalClasses', AnimalClassEntity.create({
    id: 'c-ewe', operationId: OP_LOT, name: 'Ewe', species: 'sheep', role: 'ewe',
    defaultWeightKg: 70, dmiPct: 3.0, dmiPctLactating: 4.5,
  }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  add('animals', AnimalEntity.create({
    id, operationId: OP_LOT, sex, tagNum: 'EWE-LOT', classId: 'c-ewe',
    isBulk: true, bulkHeadCount: heads, active: true,
  }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
}

describe('OI-0293 tests 28, 29, 32 — lot writers and lambing button', () => {
  beforeEach(() => {
    localStorage.clear();
    _reset();
    document.body.innerHTML = '';
    setLocale('en', en);
    setSyncAdapter(idleAdapter());
  });

  it('28. Lambing writes an open period; partial wean ends the row and starts a remainder with the same calved_on', () => {
    seedLotFarm({ heads: 50 });
    const lambKey = JSON.stringify([OP_LOT, 'lot-lambing', '00000000-0000-0000-0000-000000000751', 1]);
    const saved = startLotLactation(LOT_ID, { date: '2026-03-01', headCount: 20 }, { executionKey: lambKey });
    expect(saved.startDate).toBe('2026-03-01');
    expect(saved.calvedOn).toBe('2026-03-01');
    expect(saved.endDate).toBeNull();
    expect(saved.headCount).toBe(20);
    expect(getAll('animalLactationPeriods')).toHaveLength(1);


    const weanKey = JSON.stringify([OP_LOT, 'lot-wean', '00000000-0000-0000-0000-000000000752', 1]);
    weanOrDryOffLot(LOT_ID, { date: '2026-04-01', headCount: 10 }, { executionKey: weanKey });
    const rows = getAll('animalLactationPeriods').sort((a, b) => a.startDate.localeCompare(b.startDate) || String(a.id).localeCompare(String(b.id)));
    const ended = rows.find(r => r.id === saved.id);
    const remainder = rows.find(r => r.id !== saved.id);
    expect(ended.endDate).toBe('2026-04-01');
    expect(ended.headCount).toBe(20);
    expect(remainder).toBeTruthy();
    expect(remainder.headCount).toBe(10);
    expect(remainder.startDate).toBe('2026-04-01');
    expect(remainder.calvedOn).toBe('2026-03-01');
    expect(remainder.endDate).toBeNull();
  });

  it('28b. Wean of All ends covering rows; wean on or before start_date is rejected and writes nothing', () => {
    seedLotFarm({ heads: 20 });
    const p = PeriodEntity.create({
      id: P_OPEN, operationId: OP_LOT, animalId: LOT_ID, headCount: 20,
      startDate: '2026-03-01', endDate: null, calvedOn: '2026-03-01',
    });
    add('animalLactationPeriods', p, PeriodEntity.validate, PeriodEntity.toSupabaseShape, 'animal_lactation_periods');
    weanOrDryOffLot(LOT_ID, { date: '2026-04-15' }, {
      executionKey: JSON.stringify([OP_LOT, 'lot-wean', '00000000-0000-0000-0000-000000000753', 1]),
    });
    expect(getById('animalLactationPeriods', P_OPEN).endDate).toBe('2026-04-15');
    expect(getAll('animalLactationPeriods')).toHaveLength(1);

    startLotLactation(LOT_ID, { date: '2026-05-01', headCount: 5 }, {
      executionKey: JSON.stringify([OP_LOT, 'lot-lambing', '00000000-0000-0000-0000-000000000754', 1]),
    });
    const before = getAll('animalLactationPeriods').map(r => ({ id: r.id, endDate: r.endDate, headCount: r.headCount, startDate: r.startDate }));
    expect(() => weanOrDryOffLot(LOT_ID, { date: '2026-05-01', headCount: 5 }, {
      executionKey: JSON.stringify([OP_LOT, 'lot-wean', '00000000-0000-0000-0000-000000000755', 1]),
    })).toThrow('Weaning date must be after the start date (2026-05-01).');
    expect(getAll('animalLactationPeriods').map(r => ({ id: r.id, endDate: r.endDate, headCount: r.headCount, startDate: r.startDate }))).toEqual(before);

    expect(() => weanOrDryOffLot(LOT_ID, { date: '2026-04-30', headCount: 2 }, {
      executionKey: JSON.stringify([OP_LOT, 'lot-wean', '00000000-0000-0000-0000-000000000757', 1]),
    })).toThrow('No lactating heads on this date to wean or dry off.');
    expect(getAll('animalLactationPeriods').map(r => ({ id: r.id, endDate: r.endDate, headCount: r.headCount, startDate: r.startDate }))).toEqual(before);

    // Partial wean on the start date is also rejected and writes nothing.
    const openId = before.find(r => r.startDate === '2026-05-01' && r.endDate == null).id;
    expect(() => weanOrDryOffLot(LOT_ID, { date: '2026-05-01', headCount: 2 }, {
      executionKey: JSON.stringify([OP_LOT, 'lot-wean', '00000000-0000-0000-0000-000000000758', 1]),
    })).toThrow('Weaning date must be after the start date (2026-05-01).');
    expect(getById('animalLactationPeriods', openId).endDate).toBeNull();
    expect(getById('animalLactationPeriods', openId).headCount).toBe(5);
    expect(getAll('animalLactationPeriods')).toHaveLength(before.length);
  });

  it('29. Male lot: lambing is not offered; periods on a male lot are ignored', () => {
    seedLotFarm({ sex: 'male', id: MALE_LOT, heads: 20 });
    const animal = getById('animals', MALE_LOT);
    expect(renderLambingButton(animal, '2026-03-01')).toBeNull();
    expect(renderLotWeanButton(animal, '2026-03-01')).toBeNull();
    expect(renderLotLactationChip(animal, '2026-03-01')).toBeNull();
    expect(() => startLotLactation(MALE_LOT, { date: '2026-03-01', headCount: 5 })).toThrow();
    const members = groupDayMembers(
      { groupId: 'g' },
      '2026-03-15',
      {
        memberships: [{ animalId: MALE_LOT, groupId: 'g', dateJoined: '2026-01-01', dateLeft: null }],
        animals: [animal],
        animalClasses: [{ ...RAM, id: 'c-ewe' }],
        animalWeightRecords: [{ animalId: MALE_LOT, weightKg: 1800, recordedAt: '2026-02-01T08:00:00Z' }],
        calvingRecords: [],
        animalLactationPeriods: [period({ animalId: MALE_LOT, headCount: 10 })],
      },
    );
    expect(members).toHaveLength(1);
    expect(members[0].lactating).toBe(false);
    expect(members[0].heads).toBe(20);
  });

  it('29b. Female lot chip and Lambing / kidding button; Wean / Dry off when lactating', () => {
    seedLotFarm({ heads: 50 });
    const animal = getById('animals', LOT_ID);
    expect(renderLotLactationChip(animal, '2026-03-15', {
      animalLactationPeriods: [],
    })).toBeNull();
    const lactatingChip = renderLotLactationChip(animal, '2026-03-15', {
      animalLactationPeriods: [period({ animalId: LOT_ID, headCount: 20 })],
    });
    expect(lactatingChip.textContent).toBe('20 lactating of 50');
    const lambing = renderLambingButton(animal, '2026-03-01');
    expect(lambing).toBeTruthy();
    expect(lambing.textContent).toBe('Lambing');
    expect(renderLotWeanButton(animal, '2026-03-15', { animalLactationPeriods: [] })).toBeNull();
    const weanBtn = renderLotWeanButton(animal, '2026-03-15', {
      animalLactationPeriods: [period({ animalId: LOT_ID, headCount: 20 })],
    });
    expect(weanBtn).toBeTruthy();
    expect(weanBtn.textContent).toBe('Wean / Dry off');
  });


  it('29c. Lambing button label is species-aware (sheep, goat, cattle, mixed/unknown)', () => {
    seedLotFarm({ heads: 10 });
    const animal = getById('animals', LOT_ID);
    const buttonFor = (species, classId = 'c-label') => renderLambingButton(
      { ...animal, classId },
      '2026-03-01',
      { animalClasses: [{ id: classId, species, role: 'dam' }] },
    );
    expect(buttonFor('sheep').textContent).toBe('Lambing');
    expect(buttonFor('goat').textContent).toBe('Kidding');
    expect(buttonFor('beef_cattle').textContent).toBe('Calving');
    expect(buttonFor('dairy_cattle').textContent).toBe('Calving');
    expect(buttonFor('other').textContent).toBe('Lambing / kidding');
    expect(buttonFor(null).textContent).toBe('Lambing / kidding');
    const noClass = renderLambingButton({ ...animal, classId: null }, '2026-03-01', { animalClasses: [] });
    expect(noClass.textContent).toBe('Lambing / kidding');
  });

  it('32. Lot writes run in one runDurableWrite and roll back on throw', () => {
    seedLotFarm({ heads: 20 });
    const p = PeriodEntity.create({
      id: P_OPEN, operationId: OP_LOT, animalId: LOT_ID, headCount: 20,
      startDate: '2026-03-01', endDate: null, calvedOn: '2026-03-01',
    });
    add('animalLactationPeriods', p, PeriodEntity.validate, PeriodEntity.toSupabaseShape, 'animal_lactation_periods');
    let calls = 0;
    const spy = vi.spyOn(PeriodEntity, 'toSupabaseShape').mockImplementation((record) => {
      calls += 1;
      if (calls >= 2) throw new Error('forced-write-failure');
      return {
        id: record.id,
        operation_id: record.operationId,
        animal_id: record.animalId,
        head_count: record.headCount,
        start_date: record.startDate,
        end_date: record.endDate ?? null,
        calved_on: record.calvedOn,
        notes: record.notes ?? null,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      };
    });
    try {
      expect(() => weanOrDryOffLot(LOT_ID, { date: '2026-04-01', headCount: 10 }, {
        executionKey: JSON.stringify([OP_LOT, 'lot-wean', '00000000-0000-0000-0000-000000000756', 1]),
      })).toThrow('forced-write-failure');
      const rows = getAll('animalLactationPeriods');
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(P_OPEN);
      expect(rows[0].endDate).toBeNull();
      expect(rows[0].headCount).toBe(20);
    } finally {
      spy.mockRestore();
    }
  });

  it('Home overdue card shows the lot name with the lactation meta', () => {
    seedLotFarm({ heads: 50 });
    add('animalClasses', AnimalClassEntity.create({
      id: 'c-lamb', operationId: OP_LOT, name: 'Lamb', species: 'sheep', role: 'lamb',
      defaultWeightKg: 30, dmiPct: 3.0, weaningAgeDays: 90,
    }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
    add('animalLactationPeriods', PeriodEntity.create({
      id: P_OPEN, operationId: OP_LOT, animalId: LOT_ID, headCount: 20,
      startDate: '2026-01-01', endDate: null, calvedOn: '2026-01-01',
    }), PeriodEntity.validate, PeriodEntity.toSupabaseShape, 'animal_lactation_periods');
    const host = document.createElement('div');
    host.setAttribute('data-testid', 'dashboard-weaning-overdue');
    document.body.appendChild(host);
    renderOverdueWeaningCard(host, '2026-04-05');
    expect(host.querySelector('[data-testid="dashboard-weaning-overdue-card"]')).toBeTruthy();
    expect(host.textContent).toContain('EWE-LOT');
    expect(host.textContent).toContain('20 lactating of 50');
    expect(host.textContent).toContain('oldest calved 2026-01-01');
  });
});
