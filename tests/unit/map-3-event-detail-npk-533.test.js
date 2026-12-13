/** @file #533 Part D — event-detail detail-bale-npk block (UX §17.15). */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import { _reset, add, setSyncAdapter } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as GroupWindowEntity from '../../src/entities/event-group-window.js';
import * as NpkPriceEntity from '../../src/entities/npk-price-history.js';
import * as AnimalClassEntity from '../../src/entities/animal-class.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { openEventDetailSheet } from '../../src/features/events/detail.js';

const OP = '00000000-0000-4000-8000-0000000000aa';
const FARM = '00000000-0000-4000-8000-0000000000bb';
const L1 = '00000000-0000-4000-8000-0000000000c1';
const L2 = '00000000-0000-4000-8000-0000000000c2';
const L3 = '00000000-0000-4000-8000-0000000000c3';
const EVT = '00000000-0000-4000-8000-0000000000e1';
const GRP = '00000000-0000-4000-8000-0000000000d1';
const GW = '00000000-0000-4000-8000-0000000000f0';
const PRICE = '00000000-0000-4000-8000-0000000000p1';
const CLS = '00000000-0000-4000-8000-0000000000a1';
const ANIMALS = [
  '00000000-0000-4000-8000-000000000101',
  '00000000-0000-4000-8000-000000000102',
  '00000000-0000-4000-8000-000000000103',
];

beforeAll(() => setLocale('en', enLocale));

function addLoc(id, name) {
  add('locations', LocationEntity.create({
    id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
}

function addWindow(id, locationId, noPasture) {
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id, operationId: OP, eventId: EVT, locationId,
    dateOpened: '2026-10-01', dateClosed: null, areaPct: 100, noPasture,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
}

/**
 * Open event from Oct 1 through today, constant group, optional flagged paddocks.
 * @param {{ unitSystem?: 'imperial'|'metric', flagged?: string[] }} opts
 */
function seed({ unitSystem = 'imperial', flagged = [L1, L2] } = {}) {
  _reset();
  localStorage.clear();
  setSyncAdapter(null);
  document.body.innerHTML = '';
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Home' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  addLoc(L1, 'East pad');
  addLoc(L2, 'West pad');
  addLoc(L3, 'Grazed');
  add('events', EventEntity.create({
    id: EVT, operationId: OP, farmId: FARM, dateIn: '2026-10-01', dateOut: null,
  }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  addWindow('00000000-0000-4000-8000-0000000000f1', L1, flagged.includes(L1));
  addWindow('00000000-0000-4000-8000-0000000000f2', L2, flagged.includes(L2));
  addWindow('00000000-0000-4000-8000-0000000000f3', L3, flagged.includes(L3));
  add('groups', GroupEntity.create({ id: GRP, operationId: OP, name: 'Herd' }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  add('eventGroupWindows', GroupWindowEntity.create({
    id: GW, operationId: OP, eventId: EVT, groupId: GRP,
    dateJoined: '2026-10-01', dateLeft: null, headCount: 10, avgWeightKg: 453.6,
  }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
  add('npkPriceHistory', NpkPriceEntity.create({
    id: PRICE, operationId: OP, farmId: FARM,
    effectiveDate: '2026-01-01', nPricePerKg: 1, pPricePerKg: 2, kPricePerKg: 1.5,
  }), NpkPriceEntity.validate, NpkPriceEntity.toSupabaseShape, 'npk_price_history');
}

/** Live animals with weights in GRP from the event start, so NPK-1 / MAP-3 are non-zero. */
function seedLiveAnimals() {
  add('animalClasses', AnimalClassEntity.create({
    id: CLS, operationId: OP, name: 'Cows', species: 'beef_cattle', role: 'cow',
    defaultWeightKg: 453.6, dmiPct: 2.5,
    excretionNRate: 0.34, excretionPRate: 0.092, excretionKRate: 0.24,
  }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  ANIMALS.forEach((id, i) => {
    add('animals', AnimalEntity.create({
      id, operationId: OP, classId: CLS, tagNum: `C${i + 1}`, sex: 'female', active: true,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalGroupMemberships', MembershipEntity.create({
      id: `00000000-0000-4000-8000-0000000002${String(i + 1).padStart(2, '0')}`,
      operationId: OP, animalId: id, groupId: GRP, dateJoined: '2026-10-01', dateLeft: null,
    }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
    add('animalWeightRecords', WeightEntity.create({
      id: `00000000-0000-4000-8000-0000000003${String(i + 1).padStart(2, '0')}`,
      operationId: OP, animalId: id, recordedAt: '2026-09-15T12:00:00.000Z',
      weightKg: 453.6, source: 'manual',
    }), WeightEntity.validate, WeightEntity.toSupabaseShape, 'animal_weight_records');
  });
}

function openDetail() {
  openEventDetailSheet({ id: EVT }, OP, FARM);
  return document.body;
}

function npkChunk(text) {
  // OI-0314: the per-acre parentheticals are asserted on their own; this compares the totals.
  const m = String(text).replace(/ \([^)]*\)/g, '').match(/N ?([\d.,]+) \/ P ?([\d.,]+) \/ K ?([\d.,]+) (\S+)/);
  return m ? `N${m[1]} / P${m[2]} / K${m[3]} ${m[4]}` : '';
}

function dollarChunk(text) {
  const m = String(text).match(/\$\d+\.\d{2} value/);
  return m ? m[0] : '';
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-24T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('#533 Part D event-detail detail-bale-npk', () => {
  it('is absent when no paddock window is flagged', () => {
    seed({ flagged: [] });
    openDetail();
    expect(document.querySelector('[data-testid="detail-npk-line"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="detail-bale-npk"]')).toBeNull();
  });

  it('renders one row per flagged paddock and no total when only one is flagged', () => {
    seed({ flagged: [L1] });
    openDetail();
    const block = document.querySelector('[data-testid="detail-bale-npk"]');
    expect(block).toBeTruthy();
    expect(document.querySelector(`[data-testid="detail-bale-npk-row-${L1}"]`)).toBeTruthy();
    expect(document.querySelector(`[data-testid="detail-bale-npk-row-${L2}"]`)).toBeNull();
    expect(document.querySelector(`[data-testid="detail-bale-npk-row-${L3}"]`)).toBeNull();
    expect(document.querySelector('[data-testid="detail-bale-npk-total"]')).toBeNull();
    const row = document.querySelector(`[data-testid="detail-bale-npk-row-${L1}"]`);
    expect(dollarChunk(row.textContent)).toMatch(/\$\d+\.\d{2} value/);
    // OI-0314: one NPK line in the Locations list format (total + "(x lb/ac)" per nutrient),
    // no separate per-area line. East pad is 4 ha = 9.88 ac, so lb/ac is total lb ÷ 9.88.
    expect(row.textContent).toContain('NPK (elemental, lb): N ');
    const m = row.textContent.match(/N ([\d.,]+) \(([\d.,]+) lb\/ac\) \/ P ([\d.,]+) \(([\d.,]+) lb\/ac\) \/ K ([\d.,]+) \(([\d.,]+) lb\/ac\)/);
    expect(m).toBeTruthy();
    const acres = 4 * 2.47105;
    expect(Number(m[2].replace(/,/g, ''))).toBeCloseTo(Number(m[1].replace(/,/g, '')) / acres, 0);
    expect(Number(m[6].replace(/,/g, ''))).toBeCloseTo(Number(m[5].replace(/,/g, '')) / acres, 0);
    expect(row.querySelectorAll('div').length).toBe(1);
  });

  it('shows a total and NPK-2 $ only with 2+ flagged paddocks, and the total matches detail-npk-line', () => {
    // All paddock windows flagged 100% stored feed, plus live weighted animals,
    // so the equality is on a non-zero total (an unflagged third paddock plus no
    // animals made both sides 0 and the assertion passed trivially).
    seed({ flagged: [L1, L2, L3] });
    seedLiveAnimals();
    // detail-npk-line uses TIM-3 presenceDays (elapsed hours / 24). MAP-3 sums
    // calendar bale days. A window that spans the fall-back (2026-11-01 is a
    // 25 h day) differs by that extra hour. Pin today before the transition so
    // this assertion checks all-flagged equality, not the DST day-count rule.
    vi.setSystemTime(new Date('2026-10-31T12:00:00'));
    openDetail();
    expect(document.querySelector(`[data-testid="detail-bale-npk-row-${L1}"]`)).toBeTruthy();
    expect(document.querySelector(`[data-testid="detail-bale-npk-row-${L2}"]`)).toBeTruthy();
    expect(document.querySelector(`[data-testid="detail-bale-npk-row-${L3}"]`)).toBeTruthy();
    const total = document.querySelector('[data-testid="detail-bale-npk-total"]');
    const line = document.querySelector('[data-testid="detail-npk-line"]');
    expect(total).toBeTruthy();
    expect(line).toBeTruthy();
    expect(dollarChunk(total.textContent)).toMatch(/\$\d+\.\d{2} value/);
    expect(dollarChunk(total.textContent)).not.toBe('$0.00 value');
    expect(dollarChunk(total.textContent)).toBe(dollarChunk(line.textContent));
    expect(npkChunk(total.textContent)).toBe(npkChunk(line.textContent));
    expect(npkChunk(total.textContent)).toMatch(/N[\d.,]+ \/ P[\d.,]+ \/ K[\d.,]+ \S+/);
    expect(npkChunk(total.textContent)).not.toMatch(/N 0(?:\.0+)? \/ P 0(?:\.0+)? \/ K 0(?:\.0+)? /);
    // OI-0314: all three paddocks are bale-grazed, so the bale total and the NPK-1 line
    // divide by the same combined area (3 x 4 ha) and show the same parentheticals.
    const parens = (text) => (String(text).match(/\([\d.,]+ lb\/ac\)/g) || []);
    expect(parens(total.textContent)).toHaveLength(3);
    expect(parens(line.textContent)).toEqual(parens(total.textContent));
  });

  it('uses kg/ha for the per-area unit when the operation is metric', () => {
    seed({ unitSystem: 'metric', flagged: [L1] });
    openDetail();
    const row = document.querySelector(`[data-testid="detail-bale-npk-row-${L1}"]`);
    expect(row.textContent).toMatch(/NPK \(elemental, kg\): N [\d.,]+ \([\d.,]+ kg\/ha\) \/ P [\d.,]+ \([\d.,]+ kg\/ha\) \/ K [\d.,]+ \([\d.,]+ kg\/ha\)/);
    expect(row.textContent).not.toMatch(/lb\/ac/);
  });
});
