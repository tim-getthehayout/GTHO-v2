/** @file OI-0314: event detail "DMI / NPK Breakdown" footer in the Locations list format. */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import { _reset, add, getAll, getById } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as GroupWindowEntity from '../../src/entities/event-group-window.js';
import * as AnimalClassEntity from '../../src/entities/animal-class.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';
import * as NpkPriceEntity from '../../src/entities/npk-price-history.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import {
  computeEventNpkToDate, formatEventNpkValue, eventPaddockAreaHa,
} from '../../src/calcs/event-npk.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { perAreaParenthetical } from '../../src/features/events/rotation-calendar/bale-npk-display.js';
import { openEventDetailSheet } from '../../src/features/events/detail.js';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';

// Synthetic ids only.
const OP = '00000000-0000-0000-0000-000000314a01';
const FARM = '00000000-0000-0000-0000-000000314b01';
const EVT = '00000000-0000-0000-0000-000000314d01';
const GROUP = '00000000-0000-0000-0000-000000314f01';
const GW = '00000000-0000-0000-0000-000000314101';
const CLS = '00000000-0000-0000-0000-000000314a02';
const PRICE = '00000000-0000-0000-0000-000000314a03';
const loc = (n) => `00000000-0000-0000-0000-000000314c0${n}`;
const pwId = (n) => `00000000-0000-0000-0000-000000314e0${n}`;

const TODAY = '2026-06-20';
const START = '2026-06-01';

beforeAll(() => setLocale('en', enLocale));

function put(store, entity, table, row) {
  add(store, entity.create(row), entity.validate, entity.toSupabaseShape, table);
}

/**
 * @param {Array<{ areaHa: number|null, areaPct?: number, noPasture?: boolean, extraWindows?: object[] }>} paddocks
 *   one location per entry (ids loc(1)...); each gets one paddock window from START
 */
function seed({ paddocks, unitSystem = 'imperial', withPrice = true }) {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  put('operations', OperationEntity, 'operations', { id: OP, name: 'Op', unitSystem });
  put('farms', FarmEntity, 'farms', { id: FARM, operationId: OP, name: 'Farm' });
  put('farmSettings', FarmSettingEntity, 'farm_settings', { farmId: FARM, operationId: OP });
  put('animalClasses', AnimalClassEntity, 'animal_classes', {
    id: CLS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
    defaultWeightKg: 450, dmiPct: 2.5, excretionNRate: 0.34, excretionPRate: 0.092, excretionKRate: 0.24,
  });
  put('events', EventEntity, 'events', {
    id: EVT, operationId: OP, farmId: FARM, type: 'graze', dateOut: null, timeOut: null,
  });
  paddocks.forEach((p, i) => {
    put('locations', LocationEntity, 'locations', {
      id: loc(i + 1), operationId: OP, farmId: FARM, name: `Pad ${i + 1}`, type: 'land', landUse: 'pasture',
      areaHectares: p.areaHa,
    });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: pwId(i + 1), operationId: OP, eventId: EVT, locationId: loc(i + 1),
      dateOpened: START, timeOpened: '08:00', dateClosed: null,
      areaPct: p.areaPct ?? 100, noPasture: !!p.noPasture,
    });
  });
  put('groups', GroupEntity, 'groups', { id: GROUP, operationId: OP, farmId: FARM, name: 'Herd' });
  put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
    id: GW, operationId: OP, eventId: EVT, groupId: GROUP,
    dateJoined: START, timeJoined: '08:00', dateLeft: null, timeLeft: null, headCount: 10, avgWeightKg: 450,
  });
  for (let i = 0; i < 10; i++) {
    const aid = `00000000-0000-0000-0000-00000031400${String(i).padStart(2, '0')}`;
    put('animals', AnimalEntity, 'animals', {
      id: aid, operationId: OP, tagNum: `t${i}`, active: true, classId: CLS, dateBorn: '2024-01-01', sex: 'F',
    });
    put('animalGroupMemberships', MembershipEntity, 'animal_group_memberships', {
      operationId: OP, animalId: aid, groupId: GROUP, dateJoined: START, dateLeft: null,
    });
    put('animalWeightRecords', WeightEntity, 'animal_weight_records', {
      operationId: OP, animalId: aid, recordedAt: START + 'T12:00:00.000Z', weightKg: 450, source: 'manual',
    });
  }
  if (withPrice) {
    put('npkPriceHistory', NpkPriceEntity, 'npk_price_history', {
      id: PRICE, farmId: FARM, operationId: OP, effectiveDate: '2026-01-01',
      nPricePerKg: 1.1, pPricePerKg: 2.2, kPricePerKg: 0.8,
    });
  }
}

function openDetail() {
  openEventDetailSheet(getById('events', EVT), OP, FARM);
  return document.querySelector('[data-testid="detail-npk-line"]');
}

const PAREN = /\([\d.,]+ (?:lb\/ac|kg\/ha)\)/g;
const PAREN_ONE = /\([\d.,]+ (?:lb\/ac|kg\/ha)\)/;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(TODAY + 'T12:00:00'));
});

afterEach(() => {
  resetSheetScrollLock();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('OI-0314 formatEventNpkValue per-acre parentheticals', () => {
  // 10 / 2 / 5 kg over 2 ha = 5 / 1 / 2.5 kg/ha.
  const totals = { nKg: 10, pKg: 2, kKg: 5, value: 6.4 };

  it('imperial: total lb with the Locations "(x lb/ac)" per nutrient, $ stays the total', () => {
    const fmt = formatEventNpkValue(totals, 'imperial', { areaHa: 2, perAcre: true });
    expect(fmt.line).toBe('NPK (elemental, lb): N22.0 (4.5 lb/ac) / P4.4 (0.9 lb/ac) / K11.0 (2.2 lb/ac) · $6.40 value');
  });

  it('metric: kg and kg/ha', () => {
    const fmt = formatEventNpkValue(totals, 'metric', { areaHa: 2, perAcre: true });
    expect(fmt.line).toBe('NPK (elemental, kg): N10.0 (5.0 kg/ha) / P2.0 (1.0 kg/ha) / K5.0 (2.5 kg/ha) · $6.40 value');
  });

  it('footer with no area (null, 0): totals only, the unit stays in the label', () => {
    expect(formatEventNpkValue(totals, 'imperial', { areaHa: null, perAcre: true }).line)
      .toBe('NPK (elemental, lb): N22.0 / P4.4 / K11.0 · $6.40 value');
    expect(formatEventNpkValue(totals, 'imperial', { areaHa: 0, perAcre: true }).line)
      .toBe('NPK (elemental, lb): N22.0 / P4.4 / K11.0 · $6.40 value');
    expect(formatEventNpkValue(totals, 'metric', { perAcre: true }).line)
      .toBe('NPK (elemental, kg): N10.0 / P2.0 / K5.0 · $6.40 value');
  });

  it('shared callers without perAcre keep the old line (past-event sheet, dashboard)', () => {
    const old = 'NPK (elemental): N22.0 / P4.4 / K11.0 lb · $6.40 value';
    expect(formatEventNpkValue(totals, 'imperial').line).toBe(old);
    expect(formatEventNpkValue(totals, 'imperial', { areaHa: null }).line).toBe(old);
  });

  it('uses the same parenthetical builder as the Locations list cell', () => {
    expect(perAreaParenthetical(5, 'imperial')).toBe(' (4.5 lb/ac)');
    expect(perAreaParenthetical(5, 'metric')).toBe(' (5.0 kg/ha)');
    expect(perAreaParenthetical(null, 'imperial')).toBe('');
    expect(perAreaParenthetical(Number.NaN, 'imperial')).toBe('');
  });
});

describe('OI-0314 eventPaddockAreaHa', () => {
  it('single paddock: its area', () => {
    seed({ paddocks: [{ areaHa: 4 }] });
    expect(eventPaddockAreaHa(EVT)).toBe(4);
  });

  it('multi-paddock: the sum of the paddock areas', () => {
    seed({ paddocks: [{ areaHa: 2.05 }, { areaHa: 1.95 }] });
    expect(eventPaddockAreaHa(EVT)).toBeCloseTo(4, 10);
  });

  it('a paddock with two windows counts once; strip windows use the full paddock area (Design ruling)', () => {
    seed({ paddocks: [{ areaHa: 4 }, { areaHa: 10, areaPct: 30 }] });
    // Pad 1 revisited by a second 100% window; Pad 2 gets a second 30% strip.
    for (const [id, n, pct] of [['b1', 1, 100], ['b2', 2, 30]]) {
      put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
        id: `00000000-0000-0000-0000-000000314f${id === 'b1' ? '11' : '12'}`, operationId: OP, eventId: EVT, locationId: loc(n),
        dateOpened: '2026-06-10', dateClosed: null, areaPct: pct,
      });
    }
    // Pad 1 = 4 (not 8); Pad 2 = its full 10 ha, not the 30% strips.
    expect(eventPaddockAreaHa(EVT)).toBeCloseTo(14, 10);
    seed({ paddocks: [{ areaHa: 10, areaPct: 30 }] });
    expect(eventPaddockAreaHa(EVT)).toBe(10);
  });

  it('several strip windows on one paddock still count its full area once', () => {
    seed({ paddocks: [{ areaHa: 10, areaPct: 60 }] });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: `00000000-0000-0000-0000-000000314f13`, operationId: OP, eventId: EVT, locationId: loc(1),
      dateOpened: '2026-06-10', dateClosed: null, areaPct: 60,
    });
    expect(eventPaddockAreaHa(EVT)).toBe(10);
  });

  it('any paddock without an area, or no paddock window: null (totals only)', () => {
    seed({ paddocks: [{ areaHa: 4 }, { areaHa: null }] });
    expect(eventPaddockAreaHa(EVT)).toBeNull();
    seed({ paddocks: [{ areaHa: 0 }] });
    expect(eventPaddockAreaHa(EVT)).toBeNull();
    expect(eventPaddockAreaHa('00000000-0000-0000-0000-000000314dff')).toBeNull();
  });
});

describe('OI-0314 event detail NPK-1 line', () => {
  it('single paddock: matches that paddock\'s Locations list N / P / K cells (same total, same per-acre text)', () => {
    seed({ paddocks: [{ areaHa: 4 }] });
    const lineEl = openDetail();
    const totals = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    expect(totals.nKg).toBeGreaterThan(0);
    expect(lineEl.textContent).toBe(formatEventNpkValue(totals, 'imperial', { areaHa: 4, perAcre: true }).line);
    expect(lineEl.textContent).toMatch(/^NPK \(elemental, lb\): N/);

    const m = computeLocationMetrics(getById('locations', loc(1)), {
      today: TODAY, windowStart: START, windowEnd: TODAY,
      events: getAll('events'), linkEvents: getAll('events'),
      paddockWindows: getAll('eventPaddockWindows'), groupWindows: getAll('eventGroupWindows'),
      memberships: getAll('animalGroupMemberships'), animals: getAll('animals'),
      animalClasses: getAll('animalClasses'), animalWeightRecords: getAll('animalWeightRecords'),
      calvingRecords: [], animalLactationPeriods: [], locations: getAll('locations'),
      observations: [], feedEntries: [], feedChecks: [], feedCheckItems: [], batches: [], feedTypes: [],
      batchNutritionalProfiles: [],
    });
    const listParens = [m.nPerHa, m.pPerHa, m.kPerHa].map(v => perAreaParenthetical(v, 'imperial').trim());
    expect(lineEl.textContent.match(PAREN)).toEqual(listParens);
    expect(lineEl.textContent).toMatch(/ · \$\d+\.\d{2} value$/);
  });

  it('multi-paddock: one line, one combined per-acre figure = event total ÷ sum of the paddock areas', () => {
    seed({ paddocks: [{ areaHa: 2.05 }, { areaHa: 1.95 }] });
    const lineEl = openDetail();
    const totals = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    expect(lineEl.textContent).toBe(formatEventNpkValue(totals, 'imperial', { areaHa: 4, perAcre: true }).line);
    expect(lineEl.textContent.match(PAREN)).toHaveLength(3);
    expect(document.querySelectorAll('[data-testid="detail-npk-line"]')).toHaveLength(1);
    expect(lineEl.textContent).toMatch(/ · \$\d+\.\d{2} value$/);
    expect(lineEl.textContent).not.toMatch(/\/ac\) \/ ac|\$\d+\.\d{2}\/ac/);
  });

  it('multi-paddock where one has no area: totals only, no parenthetical', () => {
    seed({ paddocks: [{ areaHa: 4 }, { areaHa: null }] });
    const lineEl = openDetail();
    expect(lineEl.textContent).toMatch(/^NPK \(elemental, lb\): N[\d.,]+ \/ P[\d.,]+ \/ K[\d.,]+ · \$\d+\.\d{2} value$/);
    expect(lineEl.textContent).not.toMatch(PAREN_ONE);
    expect(lineEl.textContent).not.toMatch(/—/);
  });

  it('metric farm: kg and kg/ha', () => {
    seed({ paddocks: [{ areaHa: 4 }], unitSystem: 'metric' });
    const lineEl = openDetail();
    expect(lineEl.textContent).toMatch(/^NPK \(elemental, kg\): N[\d.,]+ \([\d.,]+ kg\/ha\) \/ P[\d.,]+ \([\d.,]+ kg\/ha\) \/ K[\d.,]+ \([\d.,]+ kg\/ha\) · \$/);
  });

  it('phone width drops the parentheticals, as the Locations list does', () => {
    vi.stubGlobal('innerWidth', 600);
    seed({ paddocks: [{ areaHa: 4 }] });
    const lineEl = openDetail();
    expect(lineEl.textContent).toMatch(/^NPK \(elemental, lb\): N[\d.,]+ \/ P[\d.,]+ \/ K[\d.,]+ · \$/);
    expect(lineEl.textContent).not.toMatch(PAREN_ONE);
  });

  it('30% strip window on a single paddock: the event per-acre value equals the Locations list cell (full paddock area)', () => {
    seed({ paddocks: [{ areaHa: 10, areaPct: 30 }] });
    const lineEl = openDetail();
    expect(eventPaddockAreaHa(EVT)).toBe(10);
    const m = computeLocationMetrics(getById('locations', loc(1)), {
      today: TODAY, windowStart: START, windowEnd: TODAY,
      events: getAll('events'), linkEvents: getAll('events'),
      paddockWindows: getAll('eventPaddockWindows'), groupWindows: getAll('eventGroupWindows'),
      memberships: getAll('animalGroupMemberships'), animals: getAll('animals'),
      animalClasses: getAll('animalClasses'), animalWeightRecords: getAll('animalWeightRecords'),
      calvingRecords: [], animalLactationPeriods: [], locations: getAll('locations'),
      observations: [], feedEntries: [], feedChecks: [], feedCheckItems: [], batches: [], feedTypes: [],
      batchNutritionalProfiles: [],
    });
    const listParens = [m.nPerHa, m.pPerHa, m.kPerHa].map(v => perAreaParenthetical(v, 'imperial').trim());
    expect(listParens).toHaveLength(3);
    expect(lineEl.textContent.match(PAREN)).toEqual(listParens);
    // Not the strip's effective 3 ha.
    const totals = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    expect(lineEl.textContent).toContain(perAreaParenthetical(totals.nKg / 10, 'imperial').trim());
  });

  it('no price: no $ and the parentheticals still show', () => {
    seed({ paddocks: [{ areaHa: 4 }], withPrice: false });
    const lineEl = openDetail();
    expect(lineEl.textContent.match(PAREN)).toHaveLength(3);
    expect(lineEl.textContent).not.toMatch(/\$/);
  });
});

describe('OI-0314 bale-grazing rows', () => {
  it('a paddock without an area shows totals only on its row and on the total row', () => {
    seed({ paddocks: [{ areaHa: 4, noPasture: true }, { areaHa: null, noPasture: true }] });
    openDetail();
    const row1 = document.querySelector('[data-testid="detail-bale-npk-row-' + loc(1) + '"]');
    const row2 = document.querySelector('[data-testid="detail-bale-npk-row-' + loc(2) + '"]');
    const total = document.querySelector('[data-testid="detail-bale-npk-total"]');
    expect(row1.textContent.match(PAREN)).toHaveLength(3);
    expect(row2.textContent).not.toMatch(PAREN_ONE);
    expect(total.textContent).not.toMatch(PAREN_ONE);
    // Locations list rule: no "—" stand-in for a missing area.
    expect(row2.textContent).not.toMatch(/—/);
  });

  it('total row: summed total ÷ summed paddock areas, one parenthetical per nutrient', () => {
    seed({ paddocks: [{ areaHa: 2, noPasture: true }, { areaHa: 6, noPasture: true }] });
    openDetail();
    const total = document.querySelector('[data-testid="detail-bale-npk-total"]');
    const nums = (el) => [...el.textContent.matchAll(/([NPK]) ([\d.,]+)(?: \(([\d.,]+) lb\/ac\))?/g)]
      .map(([, , tot, per]) => [Number(tot.replace(/,/g, '')), per == null ? null : Number(per.replace(/,/g, ''))]);
    const [[n, nPer]] = nums(total);
    expect(nPer).not.toBeNull();
    // 8 ha = 19.77 ac
    expect(nPer).toBeCloseTo(n / (8 * 2.47105), 0);
    expect(total.textContent.match(PAREN)).toHaveLength(3);
    expect(total.textContent).toMatch(/ · \$\d+\.\d{2} value$/);
  });

  it('phone width drops the bale-row parentheticals too', () => {
    vi.stubGlobal('innerWidth', 600);
    seed({ paddocks: [{ areaHa: 4, noPasture: true }] });
    openDetail();
    const row = document.querySelector('[data-testid="detail-bale-npk-row-' + loc(1) + '"]');
    expect(row.textContent).not.toMatch(PAREN_ONE);
    expect(row.textContent).toMatch(/NPK \(elemental, lb\): N [\d.,]+ \/ P [\d.,]+ \/ K [\d.,]+ · \$\d+\.\d{2} value$/);
  });
});
