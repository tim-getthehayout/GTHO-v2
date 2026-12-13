/** @file OI-0291 / #597 — event NPK in the past / current event detail sheet. */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import { _reset, add, getById } from '../../src/data/store.js';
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
import { t } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { computeEventNpkToDate, formatEventNpkValue, eventPaddockAreaHa } from '../../src/calcs/event-npk.js';
import * as eventNpk from '../../src/calcs/event-npk.js';
import { buildLocationCard } from '../../src/features/dashboard/index.js';
import { openEventDetailSheet } from '../../src/features/events/detail.js';
import {
  buildPastEventDetailModel,
  openPastEventDetailSheet,
  resetPastEventDetailSheet,
} from '../../src/features/events/rotation-calendar/past-event-detail-sheet.js';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';
import { renderCalendarGrid, teardownScrollSurface } from '../../src/features/events/rotation-calendar/calendar-grid.js';
import { resetCalendarState } from '../../src/features/events/calendar-state.js';
import { fertilizerHover } from '../../src/calcs/fertilizer-equivalents.js';

// Synthetic ids only.
const OP = '00000000-0000-0000-0000-000000007aa1';
const FARM = '00000000-0000-0000-0000-000000007bb1';
const LOC_A = '00000000-0000-0000-0000-000000007c11';
const LOC_B = '00000000-0000-0000-0000-000000007c12';
const EVT = '00000000-0000-0000-0000-000000007d11';
const PW_A = '00000000-0000-0000-0000-000000007e11';
const PW_B = '00000000-0000-0000-0000-000000007e12';
const GROUP_A = '00000000-0000-0000-0000-000000007f11';
const GROUP_B = '00000000-0000-0000-0000-000000007f12';
const GW_A = '00000000-0000-0000-0000-000000007101';
const GW_B = '00000000-0000-0000-0000-000000007102';
const CLS = '00000000-0000-0000-0000-000000007a01';
const PRICE = '00000000-0000-0000-0000-000000007p01';

const TODAY = '2026-06-20';

beforeAll(() => setLocale('en', enLocale));

function put(store, entity, table, row) {
  add(store, entity.create(row), entity.validate, entity.toSupabaseShape, table);
}

function addAnimals(groupId, prefix, head, joined, weightKg = 450) {
  for (let i = 0; i < head; i++) {
    const aid = `00000000-0000-0000-0000-00000007${prefix}${i.toString().padStart(2, '0')}`;
    put('animals', AnimalEntity, 'animals', {
      id: aid, operationId: OP, tagNum: `${prefix}${i}`, active: true,
      classId: CLS, dateBorn: '2024-01-01', sex: 'F',
    });
    put('animalGroupMemberships', MembershipEntity, 'animal_group_memberships', {
      operationId: OP, animalId: aid, groupId, dateJoined: joined, dateLeft: null,
    });
    put('animalWeightRecords', WeightEntity, 'animal_weight_records', {
      operationId: OP, animalId: aid, recordedAt: `${joined}T12:00:00.000Z`,
      weightKg, source: 'manual',
    });
  }
}

function seed({
  unitSystem = 'imperial',
  closed = false,
  secondPw = false,
  earlyLeaver = false,
  noGroups = false,
  zeroHead = false,
  withPrice = false,
  dateOpened = '2026-06-01',
  dateClosed = '2026-06-10',
} = {}) {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  put('operations', OperationEntity, 'operations', { id: OP, name: 'Op', unitSystem });
  put('farms', FarmEntity, 'farms', { id: FARM, operationId: OP, name: 'Farm' });
  put('farmSettings', FarmSettingEntity, 'farm_settings', { farmId: FARM, operationId: OP });
  for (const [id, name] of [[LOC_A, 'Paddock A'], [LOC_B, 'Paddock B']]) {
    put('locations', LocationEntity, 'locations', {
      id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4,
    });
  }
  put('animalClasses', AnimalClassEntity, 'animal_classes', {
    id: CLS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
    defaultWeightKg: 450, dmiPct: 2.5, excretionNRate: 0.34, excretionPRate: 0.092, excretionKRate: 0.24,
  });
  put('events', EventEntity, 'events', {
    id: EVT, operationId: OP, farmId: FARM, type: 'graze',
    dateOut: closed ? dateClosed : null,
    timeOut: closed ? '16:00' : null,
  });
  put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
    id: PW_A, operationId: OP, eventId: EVT, locationId: LOC_A,
    dateOpened, timeOpened: '08:00',
    dateClosed: closed ? dateClosed : null,
    timeClosed: closed ? '16:00' : null,
    areaPct: 100,
  });
  if (secondPw) {
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: PW_B, operationId: OP, eventId: EVT, locationId: LOC_B,
      dateOpened, timeOpened: '08:00',
      dateClosed: closed ? dateClosed : null,
      timeClosed: closed ? '16:00' : null,
      areaPct: 100,
    });
  }
  if (!noGroups) {
    put('groups', GroupEntity, 'groups', { id: GROUP_A, operationId: OP, farmId: FARM, name: 'Herd A' });
    const head = zeroHead ? 0 : 10;
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GW_A, operationId: OP, eventId: EVT, groupId: GROUP_A,
      dateJoined: dateOpened, timeJoined: '08:00',
      dateLeft: closed ? dateClosed : null,
      timeLeft: closed ? '16:00' : null,
      headCount: head, avgWeightKg: 450,
    });
    if (!zeroHead) addAnimals(GROUP_A, 'a', 10, dateOpened, 450);
    if (earlyLeaver) {
      put('groups', GroupEntity, 'groups', { id: GROUP_B, operationId: OP, farmId: FARM, name: 'Herd B' });
      put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
        id: GW_B, operationId: OP, eventId: EVT, groupId: GROUP_B,
        dateJoined: dateOpened, timeJoined: '08:00',
        dateLeft: '2026-06-05', timeLeft: '12:00',
        headCount: 4, avgWeightKg: 400,
      });
      addAnimals(GROUP_B, 'b', 4, dateOpened, 400);
    }
  }
  if (withPrice) {
    put('npkPriceHistory', NpkPriceEntity, 'npk_price_history', {
      id: PRICE, farmId: FARM, operationId: OP, effectiveDate: '2026-01-01',
      nPricePerKg: 1.1, pPricePerKg: 2.2, kPricePerKg: 0.8,
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
});

afterEach(() => {
  resetPastEventDetailSheet();
  resetSheetScrollLock();
  resetCalendarState();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('OI-0291 i18n', () => {
  it('has the locked keys and copy', () => {
    expect(enLocale.event.detailNpk).toBe('NPK (elemental)');
    expect(enLocale.event.detailNpkValue).toBe('N{n} / P{p} / K{k} {unit}');
    expect(enLocale.event.detailNpkDollar).toBe(' · ${value} value');
    expect(t('event.detailNpk')).toBe('NPK (elemental)');
    expect(t('event.detailNpkValue', { n: '1.0', p: '2.0', k: '3.0', unit: 'lb' }))
      .toBe('N1.0 / P2.0 / K3.0 lb');
    expect(t('event.detailNpkDollar', { value: '4.50' })).toBe(' · $4.50 value');
  });
});

describe('OI-0291 computeEventNpkToDate and sheet', () => {
  it('parity: current event with no early leavers matches the dashboard location card', () => {
    seed({ closed: false, withPrice: true });
    const event = getById('events', EVT);
    const totals = computeEventNpkToDate(event, { today: TODAY });
    expect(totals.hasGroups).toBe(true);
    expect(totals.nKg).toBeGreaterThan(0);
    expect(totals.pKg).toBeGreaterThan(0);
    expect(totals.kKg).toBeGreaterThan(0);
    expect(totals.value).not.toBeNull();

    const card = buildLocationCard(event, OP, FARM, 'imperial');
    const cardLine = card.querySelector(`[data-testid="dashboard-loc-npk-${EVT}"]`);
    expect(cardLine).toBeTruthy();
    const fmt = formatEventNpkValue(totals, 'imperial');
    expect(cardLine.textContent).toBe(fmt.line);
    expect(fmt.line).toMatch(/^NPK \(elemental\): N\d/);
    expect(fmt.line).not.toMatch(/N \d/);

    const model = buildPastEventDetailModel({ eventId: EVT, paddockWindowId: PW_A, today: TODAY });
    expect(model.npk.nKg).toBeCloseTo(totals.nKg, 8);
    expect(model.npk.pKg).toBeCloseTo(totals.pKg, 8);
    expect(model.npk.kKg).toBeCloseTo(totals.kKg, 8);
    expect(model.npk.value).toBeCloseTo(totals.value, 8);

    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    const sheetVal = document.querySelector('[data-testid="past-event-detail-dmi-npk-value"]');
    expect(sheetVal.textContent).toBe(fmt.text);
    expect(document.querySelector('[data-testid="past-event-detail-dmi-npk"]').textContent)
      .toContain('NPK (elemental)');
  });

  it('past (closed) event totals cap at the close; a later today does not add more', () => {
    seed({ closed: true, dateClosed: '2026-06-10' });
    const event = getById('events', EVT);
    const atClose = computeEventNpkToDate(event, { today: '2026-06-10' });
    const later = computeEventNpkToDate(event, { today: '2026-07-01' });
    expect(atClose.hasGroups).toBe(true);
    expect(atClose.nKg).toBeGreaterThan(0);
    expect(later.nKg).toBeCloseTo(atClose.nKg, 8);
    expect(later.pKg).toBeCloseTo(atClose.pKg, 8);
    expect(later.kKg).toBeCloseTo(atClose.kKg, 8);

    const model = buildPastEventDetailModel({ eventId: EVT, paddockWindowId: PW_A, today: '2026-07-01' });
    expect(model.npk.nKg).toBeCloseTo(atClose.nKg, 8);

    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    const sheetVal = document.querySelector('[data-testid="past-event-detail-dmi-npk-value"]');
    expect(sheetVal.textContent).toBe(formatEventNpkValue(atClose, 'imperial').text);

    openEventDetailSheet(event, OP, FARM);
    const detail = document.querySelector('[data-testid="detail-npk-line"]');
    // OI-0314: the detail line adds the per-acre parentheticals (one 4 ha paddock here).
    expect(eventPaddockAreaHa(EVT)).toBe(4);
    expect(detail.textContent).toBe(formatEventNpkValue(atClose, 'imperial', { areaHa: 4, perAcre: true }).line);
  });

  it('includes an early leaver on a still-open event', () => {
    seed({ closed: false, earlyLeaver: true });
    const event = getById('events', EVT);
    const withLeaver = computeEventNpkToDate(event, { today: TODAY });
    const stayingOnly = (() => {
      // Card filter (!dateLeft) omits the leaver; helper must be higher.
      const card = buildLocationCard(event, OP, FARM, 'imperial');
      return card.querySelector(`[data-testid="dashboard-loc-npk-${EVT}"]`)?.textContent;
    })();
    expect(withLeaver.hasGroups).toBe(true);
    expect(withLeaver.nKg).toBeGreaterThan(0);
    const helperLine = formatEventNpkValue(withLeaver, 'imperial').line;
    expect(stayingOnly).toBeTruthy();
    expect(helperLine).not.toBe(stayingOnly);
    // Parse N amounts — helper includes the leaver so N should be larger.
    const nOf = (s) => Number(String(s).match(/N([\d.]+)/)[1]);
    expect(nOf(helperLine)).toBeGreaterThan(nOf(stayingOnly));
  });

  it('places NPK under event total on 2+ paddocks, and in the DMI section on one paddock', () => {
    seed({ closed: false, secondPw: true });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(document.querySelector('[data-testid="past-event-detail-event-total-npk"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="past-event-detail-dmi-npk"]')).toBeNull();
    expect(document.querySelector('[data-testid="past-event-detail-event-total-through-today"]').textContent)
      .toMatch(/through today/i);
    const fromA = document.querySelector('[data-testid="past-event-detail-event-total-npk-value"]').textContent;

    resetPastEventDetailSheet();
    document.body.innerHTML = '';
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_B });
    const fromB = document.querySelector('[data-testid="past-event-detail-event-total-npk-value"]').textContent;
    expect(fromB).toBe(fromA);
    expect(document.querySelector('[data-testid="past-event-detail-dmi-npk"]')).toBeNull();

    resetPastEventDetailSheet();
    document.body.innerHTML = '';
    seed({ closed: false, secondPw: false });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(document.querySelector('[data-testid="past-event-detail-dmi-npk"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="past-event-detail-event-total-npk"]')).toBeNull();
    expect(document.querySelector('[data-testid="past-event-detail-event-total-heading"]')).toBeNull();
  });

  it('hides the NPK row when there are no group windows, and shows formatted zeros when head/weight are 0', () => {
    seed({ closed: true, noGroups: true });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(document.querySelector('[data-testid="past-event-detail-dmi-npk"]')).toBeNull();
    expect(document.querySelector('[data-testid="past-event-detail-event-total-npk"]')).toBeNull();

    resetPastEventDetailSheet();
    document.body.innerHTML = '';
    seed({ closed: true, zeroHead: true });
    const totals = computeEventNpkToDate(getById('events', EVT), { today: '2026-07-01' });
    expect(totals.hasGroups).toBe(true);
    expect(totals.nKg).toBe(0);
    expect(totals.pKg).toBe(0);
    expect(totals.kKg).toBe(0);
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    const row = document.querySelector('[data-testid="past-event-detail-dmi-npk"]');
    expect(row).toBeTruthy();
    expect(row.textContent).toMatch(/N0(?:\.0+)? \/ P0(?:\.0+)? \/ K0(?:\.0+)? lb/);
  });

  it('uses imperial lb and metric kg, 1 decimal, elemental label, dollar suffix only with a price, and hover when P or K is non-zero', () => {
    seed({ closed: false, unitSystem: 'imperial', withPrice: true });
    let totals = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    let fmt = formatEventNpkValue(totals, 'imperial');
    expect(fmt.line).toMatch(/NPK \(elemental\): N[\d.]+ \/ P[\d.]+ \/ K[\d.]+ lb/);
    expect(fmt.line).toMatch(/ · \$\d+\.\d{2} value$/);
    expect(fmt.hover).toBe(fertilizerHover(totals.pKg, totals.kKg, { unitSystem: 'imperial' }));
    expect(fmt.hover).toMatch(/P₂O₅/);
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    const row = document.querySelector('[data-testid="past-event-detail-dmi-npk"]');
    expect(row.getAttribute('title')).toBe(fmt.hover);
    expect(row.textContent).toContain('lb');
    expect(row.textContent).toMatch(/\$\d+\.\d{2} value/);

    resetPastEventDetailSheet();
    document.body.innerHTML = '';
    seed({ closed: false, unitSystem: 'metric', withPrice: false });
    totals = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    fmt = formatEventNpkValue(totals, 'metric');
    expect(fmt.line).toMatch(/NPK \(elemental\): N[\d.]+ \/ P[\d.]+ \/ K[\d.]+ kg/);
    expect(fmt.line).not.toMatch(/\$/);
    expect(fmt.text).not.toMatch(/\$/);
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    const metricVal = document.querySelector('[data-testid="past-event-detail-dmi-npk-value"]');
    expect(metricVal.textContent).toMatch(/ kg$/);
    expect(metricVal.textContent).not.toMatch(/\$/);
  });

  it('does not call computeEventNpkToDate when rendering the calendar grid, and calls it once when the sheet opens', () => {
    const gridSrc = readFileSync('src/features/events/rotation-calendar/calendar-grid.js', 'utf8');
    const blockSrc = readFileSync('src/features/events/rotation-calendar/past-block.js', 'utf8');
    expect(gridSrc).not.toMatch(/computeEventNpkToDate|calcs\/event-npk/);
    expect(blockSrc).not.toMatch(/computeEventNpkToDate|calcs\/event-npk/);

    seed({ closed: false });
    resetCalendarState();
    const spy = vi.spyOn(eventNpk, 'computeEventNpkToDate');
    const c = document.createElement('div');
    document.body.appendChild(c);
    renderCalendarGrid(c);
    expect(spy).not.toHaveBeenCalled();
    teardownScrollSurface(c);
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].id).toBe(EVT);
  });
});
