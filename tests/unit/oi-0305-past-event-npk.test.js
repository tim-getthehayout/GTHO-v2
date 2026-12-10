/**
 * @file OI-0305 — past-event sheet: each paddock's NPK share (A), one window per
 * group per event-day (B), "Bale grazed" label (D). Brief:
 * session_briefs/PAST_EVENT_NPK_PADDOCK_SHARE_2026-12-10.md @ a1f7ea45.
 * Synthetic ids and data only; the G-3 figures are the brief's example numbers.
 */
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
import { logger } from '../../src/utils/logger.js';
import { computeEventNpkToDate, formatEventNpkValue, npkDollarValue } from '../../src/calcs/event-npk.js';
import {
  dedupeGroupWindowsForEventDay, groupWindowKeepFractions, farmDemandWindowsOn, resetWarnedDuplicateGroupDays,
} from '../../src/calcs/window-helpers.js';
import { groupWindowPresenceDays, groupWindowPresenceSpan } from '../../src/calcs/partial-day-demand.js';
import { computeBaleNpk } from '../../src/calcs/bale-npk.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import {
  buildPastEventDetailModel, openPastEventDetailSheet, resetPastEventDetailSheet,
} from '../../src/features/events/rotation-calendar/past-event-detail-sheet.js';
import { pastWindowSpan } from '../../src/features/events/rotation-calendar/past-window.js';
import { renderPastBlock, formatEventTotalLine } from '../../src/features/events/rotation-calendar/past-block.js';
import { partialSuffix } from '../../src/features/events/rotation-calendar/bale-npk-display.js';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';
import { getEventStartDate } from '../../src/features/events/event-start.js';
import { loc, event as plainEvent, pw as plainPw, ctxOf } from '../fixtures/bale-grazed-533.js';

const OP = '00000000-0000-0000-0000-000000305a01';
const FARM = '00000000-0000-0000-0000-000000305b01';
const LOC_A = '00000000-0000-0000-0000-000000305c01';
const LOC_B = '00000000-0000-0000-0000-000000305c02';
const EVT = '00000000-0000-0000-0000-000000305d01';
const PW_A = '00000000-0000-0000-0000-000000305e01';
const PW_B = '00000000-0000-0000-0000-000000305e02';
const GROUP = '00000000-0000-0000-0000-000000305f01';
const CLS = '00000000-0000-0000-0000-000000305a02';
const PRICE = '00000000-0000-0000-0000-000000305a03';

const TODAY = '2026-11-10';

beforeAll(() => setLocale('en', enLocale));

function put(store, entity, table, row) {
  add(store, entity.create(row), entity.validate, entity.toSupabaseShape, table);
}

function addAnimals(groupId, head, joined, weightKg, withRecords = true) {
  for (let i = 0; i < head; i++) {
    const aid = `00000000-0000-0000-0000-0003051${String(i).padStart(5, '0')}`;
    put('animals', AnimalEntity, 'animals', {
      id: aid, operationId: OP, tagNum: `t${i}`, active: true, classId: CLS, dateBorn: '2024-01-01', sex: 'F',
    });
    put('animalGroupMemberships', MembershipEntity, 'animal_group_memberships', {
      operationId: OP, animalId: aid, groupId, dateJoined: joined, dateLeft: null,
    });
    if (!withRecords) continue;
    put('animalWeightRecords', WeightEntity, 'animal_weight_records', {
      operationId: OP, animalId: aid, recordedAt: `${joined}T12:00:00.000Z`, weightKg, source: 'manual',
    });
  }
}

/**
 * @param {object} p
 * @param {Array<object>} p.paddocks `{ id, locId, name, areaHa, areaPct, noPasture, isStripGraze, dateOpened, dateClosed }`
 * @param {Array<object>} p.groupWindows extra overrides per group window (ids are generated)
 */
function seed({
  paddocks,
  dateIn = '2026-10-21', timeIn = '09:00',
  dateOut = '2026-11-02', timeOut = '10:00',
  groupWindows = [{}],
  head = 10, weightKg = 450,
  withPrice = false,
  noRates = false,
  unitSystem = 'imperial',
  weights = true,
  unknownWeight = false,
} = {}) {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  put('operations', OperationEntity, 'operations', { id: OP, name: 'Op', unitSystem });
  put('farms', FarmEntity, 'farms', { id: FARM, operationId: OP, name: 'Farm' });
  put('farmSettings', FarmSettingEntity, 'farm_settings', { farmId: FARM, operationId: OP });
  put('animalClasses', AnimalClassEntity, 'animal_classes', {
    id: CLS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
    defaultWeightKg: weights ? weightKg : null, dmiPct: 2.5,
    ...(noRates ? {} : { excretionNRate: 0.34, excretionPRate: 0.092, excretionKRate: 0.24 }),
  });
  for (const p of paddocks) {
    put('locations', LocationEntity, 'locations', {
      id: p.locId, operationId: OP, farmId: FARM, name: p.name, type: 'land', landUse: 'pasture',
      areaHectares: p.areaHa ?? null,
    });
  }
  put('events', EventEntity, 'events', {
    id: EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn, dateOut, timeOut,
  });
  for (const p of paddocks) {
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: p.id, operationId: OP, eventId: EVT, locationId: p.locId,
      dateOpened: p.dateOpened ?? dateIn, timeOpened: timeIn,
      dateClosed: p.dateClosed === undefined ? dateOut : p.dateClosed,
      timeClosed: (p.dateClosed === undefined ? dateOut : p.dateClosed) ? timeOut : null,
      areaPct: p.areaPct ?? 100, noPasture: !!p.noPasture, isStripGraze: !!p.isStripGraze,
    });
  }
  put('groups', GroupEntity, 'groups', { id: GROUP, operationId: OP, farmId: FARM, name: 'Herd' });
  groupWindows.forEach((over, i) => {
    // `unknownWeight`: a migrated row with no snapshot weight (validation skipped on purpose).
    const record = GroupWindowEntity.create({
      id: `00000000-0000-0000-0000-00030560${String(i).padStart(4, '0')}`,
      operationId: OP, eventId: EVT, groupId: GROUP,
      dateJoined: dateIn, timeJoined: timeIn, dateLeft: dateOut, timeLeft: timeOut,
      headCount: head, avgWeightKg: weightKg,
      createdAt: `2026-04-15T02:07:0${i}.000Z`,
      ...over,
    });
    add('eventGroupWindows', unknownWeight ? { ...record, avgWeightKg: 0 } : record,
      unknownWeight ? () => ({ valid: true, errors: [] }) : GroupWindowEntity.validate,
      GroupWindowEntity.toSupabaseShape, 'event_group_windows');
  });
  addAnimals(GROUP, head, dateIn, weightKg, weights);
  if (withPrice) {
    put('npkPriceHistory', NpkPriceEntity, 'npk_price_history', {
      id: PRICE, farmId: FARM, operationId: OP, effectiveDate: '2026-01-01',
      nPricePerKg: 1.1, pPricePerKg: 2.2, kPricePerKg: 0.8,
    });
  }
}

/** The metric ctx the sheet builds (store rows), for the parity calls. */
function storeCtx(today) {
  return {
    today,
    events: getAll('events'),
    paddockWindows: getAll('eventPaddockWindows'),
    groupWindows: getAll('eventGroupWindows'),
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'),
    calvingRecords: getAll('animalCalvingRecords'),
    animalLactationPeriods: getAll('animalLactationPeriods'),
    locations: getAll('locations'),
    observations: getAll('paddockObservations'),
    feedEntries: getAll('eventFeedEntries'),
    feedChecks: getAll('eventFeedChecks'),
    feedCheckItems: getAll('eventFeedCheckItems'),
    batches: getAll('batches'),
    feedTypes: getAll('feedTypes'),
    batchNutritionalProfiles: getAll('batchNutritionalProfiles'),
  };
}

/** Locations call scoped to one paddock window (the brief's parity target). */
function windowMetrics(pwId, today = TODAY) {
  const event = getById('events', EVT);
  const pw = getById('eventPaddockWindows', pwId);
  const location = getById('locations', pw.locationId);
  const span = pastWindowSpan(pw, event, { today, fallbackStart: getEventStartDate(EVT) });
  const ctx = storeCtx(today);
  return computeLocationMetrics(location, {
    ...ctx, windowStart: span.start, windowEnd: span.end, events: [event], linkEvents: ctx.events, onlyPaddockWindowId: pw.id,
  });
}

const rowText = (testid) => document.querySelector(`[data-testid="${testid}-value"]`)?.textContent;
const rowLabel = (testid) => document.querySelector(`[data-testid="${testid}"] span`)?.textContent;

function expectedPaddockText(pwId, today = TODAY) {
  const m = windowMetrics(pwId, today);
  const totals = { nKg: m.nKg, pKg: m.pKg, kKg: m.kKg, value: npkDollarValue(m) };
  return formatEventNpkValue(totals, 'imperial').text + partialSuffix({ npkPartial: m.npkPartial });
}

const TWO = [
  { id: PW_A, locId: LOC_A, name: 'G-1', areaHa: 2.05 },
  { id: PW_B, locId: LOC_B, name: 'G-2', areaHa: 1.95 },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
  resetWarnedDuplicateGroupDays();
});

afterEach(() => {
  resetPastEventDetailSheet();
  resetSheetScrollLock();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('OI-0305 i18n', () => {
  it('has the locked keys and copy', () => {
    expect(enLocale.event.detailNpkPaddock).toBe('NPK (elemental) · this paddock');
    expect(enLocale.event.detailNpkWholeEvent).toBe('NPK (elemental) · whole event ({n} paddocks)');
    expect(enLocale.event.baleGrazedPrefix).toBe('Bale grazed');
  });
});

describe('OI-0305 A — paddock NPK share on the sheet', () => {
  it('multi-paddock: the paddock section has its own primary NPK row; the event figure is labeled whole event', () => {
    seed({ paddocks: TWO, withPrice: true });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(rowLabel('past-event-detail-dmi-npk-paddock')).toBe('NPK (elemental) · this paddock');
    expect(rowLabel('past-event-detail-event-total-npk')).toBe('NPK (elemental) · whole event (2 paddocks)');
    // Placement: paddock row sits above the event-total heading, event row below it.
    const order = [...document.querySelectorAll('[data-testid]')].map(n => n.getAttribute('data-testid'));
    const iPad = order.indexOf('past-event-detail-dmi-npk-paddock');
    const iHead = order.indexOf('past-event-detail-event-total-heading');
    const iTot = order.indexOf('past-event-detail-event-total-npk');
    expect(iPad).toBeGreaterThan(-1);
    expect(iPad).toBeLessThan(iHead);
    expect(iHead).toBeLessThan(iTot);
    expect(document.querySelector('[data-testid="past-event-detail-dmi-npk"]')).toBeNull();
    // Event figure is still computeEventNpkToDate.
    const ev = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    expect(rowText('past-event-detail-event-total-npk')).toBe(formatEventNpkValue(ev, 'imperial').text);
    expect(rowText('past-event-detail-dmi-npk-paddock')).toMatch(/ · \$\d+\.\d{2} value$/);
  });

  it('parity with Locations: each window\'s row equals the window-scoped computeLocationMetrics, and the shares follow acreage', () => {
    seed({ paddocks: TWO, withPrice: true });
    for (const id of [PW_A, PW_B]) {
      resetPastEventDetailSheet();
      document.body.innerHTML = '';
      openPastEventDetailSheet({ eventId: EVT, paddockWindowId: id });
      expect(rowText('past-event-detail-dmi-npk-paddock')).toBe(expectedPaddockText(id));
    }
    const a = windowMetrics(PW_A);
    const b = windowMetrics(PW_B);
    expect(a.nKg / (a.nKg + b.nKg)).toBeCloseTo(2.05 / 4.0, 6);
    expect(a.kKg / (a.kKg + b.kKg)).toBeCloseTo(2.05 / 4.0, 6);
    // The paddock rows sum to the Locations total, not necessarily the event-level figure.
    const m = buildPastEventDetailModel({ eventId: EVT, paddockWindowId: PW_A, today: TODAY });
    expect(m.paddockNpk.nKg).toBeCloseTo(a.nKg, 9);
    expect(m.paddockNpk.value).toBeCloseTo(npkDollarValue(a), 9);
  });

  it('parity holds for a strip (area_pct) window', () => {
    seed({
      paddocks: [
        { id: PW_A, locId: LOC_A, name: 'S-1', areaHa: 4, areaPct: 25, isStripGraze: true },
        { id: PW_B, locId: LOC_B, name: 'S-2', areaHa: 4, areaPct: 75, isStripGraze: true },
      ],
    });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(rowText('past-event-detail-dmi-npk-paddock')).toBe(expectedPaddockText(PW_A));
    const a = windowMetrics(PW_A);
    const b = windowMetrics(PW_B);
    expect(a.nKg / (a.nKg + b.nKg)).toBeCloseTo(0.25, 6);
  });

  it('parity holds for a no_pasture (bale grazing) window: it still gets its NPK share', () => {
    seed({
      paddocks: [
        { id: PW_A, locId: LOC_A, name: 'B-1', areaHa: 2, noPasture: true },
        { id: PW_B, locId: LOC_B, name: 'B-2', areaHa: 2, noPasture: true },
      ],
    });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(windowMetrics(PW_A).nKg).toBeGreaterThan(0);
    expect(rowText('past-event-detail-dmi-npk-paddock')).toBe(expectedPaddockText(PW_A));
  });

  it('parity holds for zero-acre windows (equal split by window count)', () => {
    seed({
      paddocks: [
        { id: PW_A, locId: LOC_A, name: 'Z-1', areaHa: null },
        { id: PW_B, locId: LOC_B, name: 'Z-2', areaHa: null },
      ],
    });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_B });
    expect(rowText('past-event-detail-dmi-npk-paddock')).toBe(expectedPaddockText(PW_B));
    const a = windowMetrics(PW_A);
    const b = windowMetrics(PW_B);
    expect(a.nKg).toBeCloseTo(b.nKg, 9);
  });

  it('parity holds for an open event (through today)', () => {
    seed({
      paddocks: [
        { id: PW_A, locId: LOC_A, name: 'O-1', areaHa: 2, dateClosed: null },
        { id: PW_B, locId: LOC_B, name: 'O-2', areaHa: 2, dateClosed: null },
      ],
      dateIn: '2026-11-01', timeIn: '08:00', dateOut: null, timeOut: null,
      groupWindows: [{ dateLeft: null, timeLeft: null }],
    });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(document.querySelector('[data-testid="past-event-detail-dmi-through-today"]')).toBeTruthy();
    expect(rowText('past-event-detail-dmi-npk-paddock')).toBe(expectedPaddockText(PW_A));
    expect(windowMetrics(PW_A).nKg).toBeGreaterThan(0);
  });

  it('unknown NPK shows — (never 0) and no NPK row when the event has no groups', () => {
    // Open event, live animals with no weight record and no class default → unknown (OI-0249).
    seed({
      paddocks: [
        { id: PW_A, locId: LOC_A, name: 'U-1', areaHa: 2, dateClosed: null },
        { id: PW_B, locId: LOC_B, name: 'U-2', areaHa: 2, dateClosed: null },
      ],
      dateIn: '2026-11-01', timeIn: '08:00', dateOut: null, timeOut: null,
      groupWindows: [{ dateLeft: null, timeLeft: null }],
      weights: false, unknownWeight: true,
    });
    const m = windowMetrics(PW_A);
    expect(m.npkKnown).toBe(false);
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(rowText('past-event-detail-dmi-npk-paddock')).toBe('—');

    resetPastEventDetailSheet();
    seed({ paddocks: TWO, groupWindows: [] });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(document.querySelector('[data-testid="past-event-detail-dmi-npk-paddock"]')).toBeNull();
    expect(document.querySelector('[data-testid="past-event-detail-event-total-npk"]')).toBeNull();
  });

  it('single-paddock event is unchanged: one NPK row (the event figure) with the plain label', () => {
    seed({ paddocks: [TWO[0]], withPrice: true });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    expect(rowLabel('past-event-detail-dmi-npk')).toBe('NPK (elemental)');
    expect(document.querySelector('[data-testid="past-event-detail-dmi-npk-paddock"]')).toBeNull();
    expect(document.querySelector('[data-testid="past-event-detail-event-total-npk"]')).toBeNull();
    const ev = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    expect(rowText('past-event-detail-dmi-npk')).toBe(formatEventNpkValue(ev, 'imperial').text);
  });
});

describe('OI-0305 B — one window per group per event-day', () => {
  // Fixture modeled on the brief's G-3 pre-fix example (the live duplicate row was deleted in prod on Dec 10; these tests never read live data): event Mar 4–9 (untimed close), 100% stored feed, 31 head × 421.4 kg,
  // two identical Cow-Calf Herd rows. Class has no own rates → NRCS defaults (0.35/0.08/0.25).
  const G3 = {
    paddocks: [{ id: PW_A, locId: LOC_A, name: 'G-3', areaHa: 4, noPasture: true }],
    dateIn: '2026-03-04', timeIn: undefined, dateOut: '2026-03-09', timeOut: null,
    head: 31, weightKg: 421.4, noRates: true,
    groupWindows: [{ timeJoined: null, timeLeft: null }, { timeJoined: null, timeLeft: null }],
  };
  const G3_ONE = { ...G3, groupWindows: [G3.groupWindows[0]] };
  const LB = 2.2046226218;

  function locationsLb() {
    const m = windowMetrics(PW_A, '2026-03-20');
    return (m.nKg + m.pKg + m.kKg) * LB;
  }
  function eventLb() {
    const e = computeEventNpkToDate(getById('events', EVT), { today: '2026-03-20' });
    return (e.nKg + e.pKg + e.kKg) * LB;
  }

  it('G-3-style fixture (pre-fix example, since cleaned in prod): Locations 195.8 → 97.9 lb', () => {
    seed(G3_ONE);
    const single = locationsLb();
    expect(single).toBeCloseTo(97.9, 1);
    seed(G3);
    expect(getAll('eventGroupWindows')).toHaveLength(2);
    expect(locationsLb()).toBeCloseTo(single, 9);
  });

  it('G-3-style fixture (pre-fix example, since cleaned in prod): the sheet\'s event figure is one window, not two (233.4 → 116.7 lb on an EST clock)', () => {
    seed(G3_ONE);
    const single = eventLb();
    const gw = getAll('eventGroupWindows')[0];
    const days = groupWindowPresenceDays(gw, {
      eventStartDate: '2026-03-04', eventDateOut: '2026-03-09', eventTimeOut: null, throughDate: '2026-03-20',
    });
    // 31 hd × 421.4 kg × (0.35 + 0.08 + 0.25) per 1000 kg per day × days.
    expect(single).toBeCloseTo(31 * 421.4 / 1000 * 0.68 * days * LB, 6);
    seed(G3);
    expect(eventLb()).toBeCloseTo(single, 9);
    // Before the fix this was exactly 2 × the single row.
    expect(eventLb()).not.toBeCloseTo(2 * single, 1);
    // DST-independent check of the brief's number: 143 h (EST/EDT) → 116.7; 144 h (no DST) → 116.9 … tolerate both.
    expect(single).toBeGreaterThan(116);
    expect(single).toBeLessThan(118);
    // And the sheet row shows the single-window figure.
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    const ev = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    expect(rowText('past-event-detail-dmi-npk')).toBe(formatEventNpkValue(ev, 'imperial').text);
  });

  it('AUDs in the Locations loop count the duplicated group once', () => {
    seed({ ...G3_ONE, paddocks: [{ id: PW_A, locId: LOC_A, name: 'G-3', areaHa: 4 }] });
    const one = windowMetrics(PW_A, '2026-03-20').auds;
    seed({ ...G3, paddocks: [{ id: PW_A, locId: LOC_A, name: 'G-3', areaHa: 4 }] });
    expect(windowMetrics(PW_A, '2026-03-20').auds).toBeCloseTo(one, 9);
    expect(one).toBeGreaterThan(0);
  });

  it('a legitimate sequential same-group pair (left, rejoined later) is unchanged', () => {
    const first = { dateJoined: '2026-10-21', timeJoined: '09:00', dateLeft: '2026-10-25', timeLeft: '12:00' };
    const second = { dateJoined: '2026-10-28', timeJoined: '08:00', dateLeft: '2026-11-02', timeLeft: '10:00' };
    seed({ paddocks: [TWO[0]], groupWindows: [first, second] });
    const gws = getAll('eventGroupWindows');
    const fractions = groupWindowKeepFractions(gws, gw => groupWindowPresenceSpan(gw, {
      eventStartDate: '2026-10-21', eventDateOut: '2026-11-02', eventTimeOut: '10:00', throughDate: TODAY,
    }));
    expect([...fractions.values()]).toEqual([1, 1]);
    const both = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    const solo = (w) => { seed({ paddocks: [TWO[0]], groupWindows: [w] }); return computeEventNpkToDate(getById('events', EVT), { today: TODAY }); };
    const a = solo(first);
    const b = solo(second);
    expect(both.nKg).toBeCloseTo(a.nKg + b.nKg, 9);
    expect(both.kKg).toBeCloseTo(a.kKg + b.kKg, 9);
  });

  it('partially overlapping rows of one group count the overlap once', () => {
    const first = { dateJoined: '2026-10-21', timeJoined: '00:00', dateLeft: '2026-10-25', timeLeft: '00:00' };
    const second = { dateJoined: '2026-10-23', timeJoined: '00:00', dateLeft: '2026-10-27', timeLeft: '00:00' };
    seed({ paddocks: [TWO[0]], groupWindows: [first, second] });
    const gws = getAll('eventGroupWindows');
    const span = (gw) => groupWindowPresenceSpan(gw, { throughDate: TODAY });
    const fractions = groupWindowKeepFractions(gws, span);
    const byDate = Object.fromEntries([...fractions].map(([gw, f]) => [gw.dateJoined, f]));
    // Latest-joined (Oct 23) counts in full; the earlier row loses its 2 overlapping days of 4.
    expect(byDate['2026-10-23']).toBe(1);
    expect(byDate['2026-10-21']).toBeCloseTo(0.5, 3);
  });

  it('brief §3.1 shapes: identical same-day rows inside a longer row add no group-time beyond the union', () => {
    // eeb2febe-like: a main row plus 3 identical same-day rows (Nov 6 → Nov 6 09:00).
    const main = { dateJoined: '2026-11-02', timeJoined: '08:00', dateLeft: '2026-11-16', timeLeft: '12:00' };
    const dup = { dateJoined: '2026-11-06', timeJoined: '00:00', dateLeft: '2026-11-06', timeLeft: '09:00' };
    seed({ paddocks: [TWO[0]], dateIn: '2026-11-02', timeIn: '08:00', dateOut: '2026-11-16', timeOut: '12:00', groupWindows: [main, dup, dup, dup] });
    const gws = getAll('eventGroupWindows');
    const opts = { eventStartDate: '2026-11-02', eventDateOut: '2026-11-16', eventTimeOut: '12:00', throughDate: TODAY };
    const fractions = groupWindowKeepFractions(gws, gw => groupWindowPresenceSpan(gw, opts));
    const hours = gws.reduce((sum, gw) => sum + groupWindowPresenceDays(gw, opts) * 24 * fractions.get(gw), 0);
    const mainOnly = gws.find(gw => gw.dateLeft === '2026-11-16');
    expect(hours).toBeCloseTo(groupWindowPresenceDays(mainOnly, opts) * 24, 6);
    // Of the three identical rows only one counts in full.
    const dupFractions = gws.filter(gw => gw.dateLeft === '2026-11-06').map(gw => fractions.get(gw)).sort();
    expect(dupFractions).toEqual([0, 0, 1]);
  });

  it('dedupeGroupWindowsForEventDay keeps the latest-joined window and warns once per group-day', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const a = { id: 'a', groupId: 'g1', dateJoined: '2026-03-04', createdAt: '2026-04-15T02:07:00Z' };
    const b = { id: 'b', groupId: 'g1', dateJoined: '2026-03-04', createdAt: '2026-04-15T02:07:01Z' };
    const c = { id: 'c', groupId: 'g1', dateJoined: '2026-03-06', createdAt: '2026-04-15T02:07:00Z' };
    const other = { id: 'o', groupId: 'g2', dateJoined: '2026-03-04' };
    const r = dedupeGroupWindowsForEventDay([a, b, other], '2026-03-05', { groups: [{ id: 'g1', name: 'Herd' }] });
    expect(r.windows.map(w => w.id).sort()).toEqual(['b', 'o']);
    expect(r.duplicates).toBe(1);
    dedupeGroupWindowsForEventDay([a, b, other], '2026-03-05');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][1]).toBe('Herd has 2 open windows on 2026-03-05; counted once');
    expect(dedupeGroupWindowsForEventDay([a, c], '2026-03-07').windows).toEqual([c]);
    // The farm demand filter shares the rule and the once-per-group-day log.
    resetWarnedDuplicateGroupDays();
    warn.mockClear();
    const events = [{ id: 'e1', dateIn: '2026-03-01', dateOut: null }];
    const gws = [a, b].map(w => ({ ...w, eventId: 'e1', dateLeft: null }));
    expect(farmDemandWindowsOn('2026-03-05', { groupWindows: gws, events }).windows.map(w => w.id)).toEqual(['b']);
    dedupeGroupWindowsForEventDay(gws, '2026-03-05');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('MAP-3 (computeBaleNpk) counts a duplicated group window once, like Locations', () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const L1 = loc('L1');
    const base = {
      locations: [L1],
      events: [plainEvent('ev1', '2026-10-11')],
      paddockWindows: [plainPw('p1', 'ev1', 'L1', '2026-10-01', '2026-10-11')],
    };
    const w1 = { id: 'w1', eventId: 'ev1', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2026-10-01', dateLeft: '2026-10-11', headCount: 10, avgWeightKg: 453.6, createdAt: '2026-04-15T02:07:00Z' };
    const w2 = { ...w1, id: 'w2', createdAt: '2026-04-15T02:07:01Z' };
    const one = computeBaleNpk(L1, ctxOf({ ...base, groupWindows: [w1] }));
    const two = computeBaleNpk(L1, ctxOf({ ...base, groupWindows: [w1, w2] }));
    expect(one.nKg).toBeGreaterThan(0);
    expect(two.nKg).toBeCloseTo(one.nKg, 9);
    expect(two.pKg).toBeCloseTo(one.pKg, 9);
    expect(two.kKg).toBeCloseTo(one.kKg, 9);
    const m = computeLocationMetrics(L1, ctxOf({ ...base, groupWindows: [w1, w2] }));
    expect(two.nKg).toBeCloseTo(m.nKg, 9);
  });
});

describe('OI-0305 D — "Bale grazed" label', () => {
  const blockArgs = {
    leftPx: 0, widthPx: 200, groups: [{ id: 'a', name: 'A' }], auds: 1, days: 5,
    pasturePct: 80, feedPct: 20, dmi: 100, headCount: 10, isActive: false, isStripGraze: false, strips: [],
    eventId: 'E', onClickBlock: () => {},
  };

  it('flagged window: Line 2 starts with "Bale grazed · "; unflagged: absent', () => {
    const flagged = renderPastBlock({ ...blockArgs, dmi: 0, storedFeedOnly: true });
    expect(flagged.querySelector('.past-block__line2').textContent)
      .toMatch(/^Bale grazed · Pasture 0% · Feed 100% · 0 (lb|kg) pasture DMI · 10 hd$/);
    const plain = renderPastBlock({ ...blockArgs, storedFeedOnly: false });
    expect(plain.querySelector('.past-block__line2').textContent).not.toContain('Bale grazed');
    expect(plain.querySelector('.past-block__line2').textContent).toMatch(/^Pasture 80% · Feed 20%/);
  });

  it('linked secondary rows are unchanged', () => {
    const linked = renderPastBlock({ ...blockArgs, storedFeedOnly: true, isLinkedSecondary: true, linkedPrimaryName: 'P1' });
    expect(linked.querySelector('.past-block__line2').textContent).toBe('↳ linked to P1');
  });

  it('the Event total line takes the prefix only when the event total is stored-feed-only', () => {
    const only = formatEventTotalLine({ label: 'Event total · 2 paddocks', pasturePct: 0, feedPct: 100, dmi: 0, headCount: 10, storedFeedOnly: true });
    expect(only).toMatch(/^Event total · 2 paddocks · Bale grazed · Pasture 0% · Feed 100%/);
    const mixed = formatEventTotalLine({ label: 'Event total · 2 paddocks', pasturePct: 50, feedPct: 50, dmi: 10, headCount: 10, storedFeedOnly: false });
    expect(mixed).not.toContain('Bale grazed');
    const block = renderPastBlock({
      ...blockArgs, storedFeedOnly: true, dmi: 0,
      eventTotal: { label: 'Event total · 2 paddocks', pasturePct: 0, feedPct: 100, dmi: 0, headCount: 10, storedFeedOnly: true },
    });
    expect(block.querySelector('[data-testid="past-block-event-total"]').textContent).toContain('Bale grazed · Pasture 0%');
  });

  it('the sheet shows a "Bale grazed" chip beside the paddock name of a flagged window only', () => {
    seed({
      paddocks: [
        { id: PW_A, locId: LOC_A, name: 'B-1', areaHa: 2, noPasture: true },
        { id: PW_B, locId: LOC_B, name: 'P-2', areaHa: 2, noPasture: false },
      ],
    });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    const chip = document.querySelector('[data-testid="past-event-detail-bale-grazed-chip"]');
    expect(chip).toBeTruthy();
    expect(chip.textContent).toBe('Bale grazed');
    expect(document.querySelector('[data-testid="past-event-detail-location-value"]').textContent).toContain('B-1');

    resetPastEventDetailSheet();
    document.body.innerHTML = '';
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_B });
    expect(document.querySelector('[data-testid="past-event-detail-bale-grazed-chip"]')).toBeNull();
    expect(document.querySelector('[data-testid="past-event-detail-location-value"]').textContent).toBe('P-2');
  });
});
