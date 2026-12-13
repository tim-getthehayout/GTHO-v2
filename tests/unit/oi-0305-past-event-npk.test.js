/**
 * @file OI-0305 — past-event sheet: each paddock's NPK share (A), one window per
 * group per event-day (B), "Bale grazed" label (D). Brief:
 * session_briefs/PAST_EVENT_NPK_PADDOCK_SHARE_2026-12-10.md @ a1f7ea45.
 * Synthetic ids and data only; the G-3 figures are the brief's example numbers.
 */
process.env.TZ = 'America/New_York'; // the DST test below needs a DST zone; CI runs TZ=UTC (a farm-zone runtime stays OI-0309)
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
import { computeLocationMetrics, DEFAULT_UNTIMED_TIME, groupPresenceFractionOnDate } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { localDayStartMs, localHoursInDay } from '../../src/calcs/partial-day-demand.js';
import { localInstantMs } from '../../src/calcs/feed-pools.js';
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

/**
 * Brief §3.6 E: fraction of an untimed event close day that counts, from the
 * one shared constant (midnight → DEFAULT_UNTIMED_TIME ÷ the day's own
 * length). '00:00' → 0; '12:00' → 0.5 (0.48 / 0.52 on a DST-change day).
 */
function untimedCloseDayFraction(date) {
  const hours = (localInstantMs(date, DEFAULT_UNTIMED_TIME) - localDayStartMs(date)) / 3600000;
  return Math.max(0, hours / localHoursInDay(date));
}

/**
 * Brief §3.6 E @ 9af54f04, card t2166s8658: an untimed start (event open,
 * group timeJoined) is DEFAULT_UNTIMED_TIME too, so the open day counts from
 * noon: 1 − the close-day fraction (0.5 on a 24 h day).
 */
function untimedOpenDayFraction(date) {
  return 1 - untimedCloseDayFraction(date);
}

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
  // 31 hd × 421.4 kg × (0.35 + 0.08 + 0.25) per 1000 kg per day, in lb.
  const G3_DAY_LB = 31 * 421.4 / 1000 * 0.68 * LB;

  function locationsLb() {
    const m = windowMetrics(PW_A, '2026-03-20');
    return (m.nKg + m.pKg + m.kKg) * LB;
  }
  function eventLb() {
    const e = computeEventNpkToDate(getById('events', EVT), { today: '2026-03-20' });
    return (e.nKg + e.pKg + e.kKg) * LB;
  }

  it('G-3-style fixture (pre-fix example, since cleaned in prod): Locations counts the duplicated row once (97.9 lb: untimed Mar 4 join and Mar 9 close each count half, noon)', () => {
    seed(G3_ONE);
    const single = locationsLb();
    expect(single).toBeCloseTo(G3_DAY_LB * (4 + untimedOpenDayFraction('2026-03-04') + untimedCloseDayFraction('2026-03-09')), 1);
    seed(G3);
    expect(getAll('eventGroupWindows')).toHaveLength(2);
    expect(locationsLb()).toBeCloseTo(single, 9);
  });

  it('G-3-style fixture (pre-fix example, since cleaned in prod): the sheet\'s event figure is one window, not two, on the Locations day basis (§3.6 E)', () => {
    seed(G3_ONE);
    const single = eventLb();
    seed(G3);
    expect(eventLb()).toBeCloseTo(single, 9);
    // The duplicate would have doubled it.
    expect(eventLb()).not.toBeCloseTo(2 * single, 1);
    // §3.6 E: the event figure equals Locations. Expected days = 5 full days
    // (Mar 4–8) + the untimed close day, which follows DEFAULT_UNTIMED_TIME.
    expect(single).toBeCloseTo(locationsLb(), 6);
    expect(single).toBeCloseTo(G3_DAY_LB * (4 + untimedOpenDayFraction('2026-03-04') + untimedCloseDayFraction('2026-03-09')), 1);
    // Old behavior (whole-span groupWindowPresenceDays, untimed close to 23:59)
    // was 116.7 lb. groupWindowPresenceDays now goes through the shared time
    // primitive (presence per local day, noon default), so it gives the same
    // day basis as Locations.
    const gw = getAll('eventGroupWindows')[0];
    const days = groupWindowPresenceDays(gw, {
      eventStartDate: '2026-03-04', eventDateOut: '2026-03-09', eventTimeOut: null, throughDate: '2026-03-20',
    });
    expect(G3_DAY_LB * days).toBeCloseTo(single, 6);
    // And the sheet row shows the event figure.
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

describe('OI-0305 E — event NPK uses the Locations day basis (brief §3.6)', () => {
  const LB = 2.2046226218;
  const lb = (x) => ((x.nKg ?? 0) + (x.pKg ?? 0) + (x.kKg ?? 0)) * LB;
  const eventLb = (today = TODAY) => lb(computeEventNpkToDate(getById('events', EVT), { today }));
  // One day of the single herd in the seed: 10 hd × 450 kg × (0.34 + 0.092 + 0.24).
  const DAY_LB = 10 * 450 / 1000 * (0.34 + 0.092 + 0.24) * LB;

  function locationsTotalLb(pwIds, today = TODAY) {
    return pwIds.reduce((sum, id) => sum + lb(windowMetrics(id, today)), 0);
  }
  function baleLb(today = TODAY) {
    const ctx = storeCtx(today);
    const loc = getById('locations', LOC_A);
    return lb(computeBaleNpk(loc, { ...ctx, windowStart: '2026-01-01', windowEnd: '2026-12-31' }));
  }

  it('timed mid-day close counts the actual hours of the close day', () => {
    // Oct 1 00:00 → Oct 3 12:00: two full days + half of Oct 3.
    seed({
      paddocks: [{ id: PW_A, locId: LOC_A, name: 'T-1', areaHa: 2 }],
      dateIn: '2026-10-01', timeIn: '00:00', dateOut: '2026-10-03', timeOut: '12:00',
    });
    expect(eventLb()).toBeCloseTo(DAY_LB * 2.5, 1);
    expect(eventLb()).toBeCloseTo(locationsTotalLb([PW_A]), 6);
  });

  it('untimed start and untimed close each count DEFAULT_UNTIMED_TIME (half a day at noon, card t2166s8658)', () => {
    seed({
      paddocks: [{ id: PW_A, locId: LOC_A, name: 'U-1', areaHa: 2, noPasture: true }],
      dateIn: '2026-10-01', timeIn: undefined, dateOut: '2026-10-03', timeOut: null,
      groupWindows: [{ timeJoined: null, timeLeft: null }],
    });
    const expected = DAY_LB * (1 + untimedOpenDayFraction('2026-10-01') + untimedCloseDayFraction('2026-10-03'));
    expect(eventLb()).toBeCloseTo(expected, 1);
    expect(eventLb()).toBeCloseTo(locationsTotalLb([PW_A]), 6);
    expect(eventLb()).toBeCloseTo(baleLb(), 6);
    if (DEFAULT_UNTIMED_TIME === '00:00') expect(untimedCloseDayFraction('2026-10-03')).toBe(0);
    if (DEFAULT_UNTIMED_TIME === '12:00') expect(untimedCloseDayFraction('2026-10-03')).toBeCloseTo(0.5, 6);
  });

  it('the fall-back DST day (Sun Nov 1 2026, 25 h) counts 1.0, not 25/24', () => {
    // Oct 31 00:00 → Nov 3 00:00 timed: Oct 31, Nov 1 (25 h), Nov 2 = 3.0 days.
    seed({
      paddocks: [{ id: PW_A, locId: LOC_A, name: 'D-1', areaHa: 2 }],
      dateIn: '2026-10-31', timeIn: '00:00', dateOut: '2026-11-03', timeOut: '00:00',
    });
    expect(localHoursInDay('2026-11-01')).toBe(25);
    expect(eventLb()).toBeCloseTo(DAY_LB * 3, 1);
    expect(eventLb()).toBeCloseTo(locationsTotalLb([PW_A]), 6);
  });

  it('56e907d1-style fixture: the whole-event figure equals the G-1 + G-2 paddock sum (noon default)', () => {
    seed({ paddocks: TWO, withPrice: true });
    const g1 = lb(windowMetrics(PW_A));
    const g2 = lb(windowMetrics(PW_B));
    expect(g1 + g2).toBeGreaterThan(0);
    expect(eventLb()).toBeCloseTo(g1 + g2, 6);
    // The sheet: paddock row + paddock row = whole-event row.
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    const whole = rowText('past-event-detail-event-total-npk');
    const a = rowText('past-event-detail-dmi-npk-paddock');
    resetPastEventDetailSheet();
    document.body.innerHTML = '';
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_B });
    const b = rowText('past-event-detail-dmi-npk-paddock');
    const sum = (t) => t.match(/N([\d.,]+)/)[1];
    expect(Number(sum(a).replace(',', '')) + Number(sum(b).replace(',', ''))).toBeCloseTo(Number(sum(whole).replace(',', '')), 0);
  });

  it('G-3-style fixture: event NPK equals Locations and MAP-3 (97.9 lb: untimed join and close each half, noon)', () => {
    seed({
      paddocks: [{ id: PW_A, locId: LOC_A, name: 'G-3', areaHa: 4, noPasture: true }],
      dateIn: '2026-03-04', timeIn: undefined, dateOut: '2026-03-09', timeOut: null,
      head: 31, weightKg: 421.4, noRates: true,
      groupWindows: [{ timeJoined: null, timeLeft: null }],
    });
    const dayLb = 31 * 421.4 / 1000 * 0.68 * LB;
    const expected = dayLb * (4 + untimedOpenDayFraction('2026-03-04') + untimedCloseDayFraction('2026-03-09'));
    const e = eventLb('2026-03-20');
    expect(e).toBeCloseTo(expected, 1);
    expect(e).toBeCloseTo(locationsTotalLb([PW_A], '2026-03-20'), 6);
    expect(e).toBeCloseTo(baleLb('2026-03-20'), 6);
  });

  it('single-paddock sheet and event detail show the same event figure on the new basis', () => {
    seed({
      paddocks: [{ id: PW_A, locId: LOC_A, name: 'S-1', areaHa: 2 }],
      dateIn: '2026-10-01', timeIn: undefined, dateOut: '2026-10-03', timeOut: null,
      groupWindows: [{ timeJoined: null, timeLeft: null }],
    });
    openPastEventDetailSheet({ eventId: EVT, paddockWindowId: PW_A });
    const sheet = rowText('past-event-detail-dmi-npk');
    const ev = computeEventNpkToDate(getById('events', EVT), { today: TODAY });
    expect(sheet).toBe(formatEventNpkValue(ev, 'imperial').text);
    expect(eventLb()).toBeCloseTo(locationsTotalLb([PW_A]), 6);
  });
});

// ── Brief §3.6 E @ 9af54f04, Tim card t2166s8658: untimed = 12:00 noon ──
const clockFrac = (clock) => {
  const [h, m] = clock.split(':').map(Number);
  return (h * 60 + m) / (24 * 60);
};

describe('Brief §3.6 E @ 9af54f04 — untimed start/stop = DEFAULT_UNTIMED_TIME (card t2166s8658)', () => {
  const LB = 2.2046226218;
  const lb = (x) => ((x.nKg ?? 0) + (x.pKg ?? 0) + (x.kKg ?? 0)) * LB;
  const eventLb = (today = TODAY) => lb(computeEventNpkToDate(getById('events', EVT), { today }));
  const DAY_LB = 10 * 450 / 1000 * (0.34 + 0.092 + 0.24) * LB;
  const locationsTotalLb = (pwIds, today = TODAY) => pwIds.reduce((sum, id) => sum + lb(windowMetrics(id, today)), 0);

  it('untimed join counts half the open day (timed 00:00 open is a full day)', () => {
    seed({
      paddocks: [{ id: PW_A, locId: LOC_A, name: 'J-1', areaHa: 2 }],
      dateIn: '2026-10-01', timeIn: '00:00', dateOut: '2026-10-03', timeOut: '00:00',
      groupWindows: [{ timeJoined: null }],
    });
    // Oct 1 from noon, Oct 2 full, close Oct 3 00:00.
    expect(eventLb()).toBeCloseTo(DAY_LB * (1 + untimedOpenDayFraction('2026-10-01')), 1);
    expect(eventLb()).toBeCloseTo(locationsTotalLb([PW_A]), 6);
    seed({
      paddocks: [{ id: PW_A, locId: LOC_A, name: 'J-1', areaHa: 2 }],
      dateIn: '2026-10-01', timeIn: '00:00', dateOut: '2026-10-03', timeOut: '00:00',
      groupWindows: [{ timeJoined: '00:00' }],
    });
    expect(eventLb()).toBeCloseTo(DAY_LB * 2, 1);
  });

  it('an untimed move day across two events sums to 1.0 group-day (close half + join half)', () => {
    // Event A closes untimed on Oct 3; event B opens untimed on Oct 3.
    const gwA = { eventId: 'A', groupId: 'g', dateJoined: '2026-10-01', timeJoined: '00:00', dateLeft: '2026-10-03', timeLeft: null };
    const gwB = { eventId: 'B', groupId: 'g', dateJoined: '2026-10-03', timeJoined: null, dateLeft: null, timeLeft: null };
    const a = groupPresenceFractionOnDate(gwA, '2026-10-03', { eventDateOut: '2026-10-03', eventTimeOut: null, closeTime: null });
    const b = groupPresenceFractionOnDate(gwB, '2026-10-03', { eventDateOut: null, throughDate: '2026-10-10' });
    expect(a).toBeCloseTo(untimedCloseDayFraction('2026-10-03'), 4);
    expect(b).toBeCloseTo(untimedOpenDayFraction('2026-10-03'), 4);
    expect(a + b).toBeCloseTo(1, 4);
  });

  it('a timed close uses the actual hours; a full timed day counts 1.0', () => {
    const gw = { eventId: 'A', groupId: 'g', dateJoined: '2026-10-01', timeJoined: '00:00', dateLeft: '2026-10-03', timeLeft: '06:00' };
    expect(groupPresenceFractionOnDate(gw, '2026-10-03', { eventDateOut: '2026-10-03', eventTimeOut: '06:00', closeTime: '06:00' })).toBeCloseTo(0.25, 4);
    expect(groupPresenceFractionOnDate(gw, '2026-10-02', { eventDateOut: '2026-10-03', eventTimeOut: '06:00' })).toBe(1);
  });

  it('partial-day same-group overlap: event NPK uses the Locations rule (latest-joined window per day) and equals the paddock sum', () => {
    // One group, two rows on Oct 3: 00:00–10:00 and 08:00–18:00 (latest-joined 08:00).
    const first = { dateJoined: '2026-10-01', timeJoined: '00:00', dateLeft: '2026-10-03', timeLeft: '10:00' };
    const second = { dateJoined: '2026-10-03', timeJoined: '08:00', dateLeft: '2026-10-05', timeLeft: '18:00' };
    seed({
      paddocks: TWO, dateIn: '2026-10-01', timeIn: '00:00', dateOut: '2026-10-05', timeOut: '18:00',
      groupWindows: [first, second],
    });
    const paddockSum = locationsTotalLb([PW_A, PW_B]);
    expect(eventLb()).toBeCloseTo(paddockSum, 6);
    // Latest-joined rule: Oct 3 counts the 08:00 row only (08:00 → end of day).
    const expectedDays = 2 + (1 - clockFrac('08:00')) + 1 + clockFrac('18:00');
    expect(eventLb()).toBeCloseTo(DAY_LB * expectedDays, 1);
  });
});


describe('Group overlap prevention (b) — one window per group per day across two events', () => {
  const LB = 2.2046226218;
  const lb = (x) => ((x.nKg ?? 0) + (x.pKg ?? 0) + (x.kKg ?? 0)) * LB;
  const DAY_LB = 10 * 450 / 1000 * (0.34 + 0.092 + 0.24) * LB;
  const EVT2 = '00000000-0000-0000-0000-000000305d02';
  const GW2 = '00000000-0000-0000-0000-000000305699';
  const FIRST_GW = '00000000-0000-0000-0000-000305600000';

  /** Down East-shaped: the herd stays open in event 1 (LOC_A) after it starts event 2 (LOC_B). */
  function seedTwo({ fixed = false, secondJoin = '2026-10-25', secondTime = '08:00' } = {}) {
    seed({
      paddocks: [{ id: PW_A, locId: LOC_A, name: 'D', areaHa: 2 }],
      dateIn: '2026-10-21', timeIn: '09:00',
      dateOut: fixed ? secondJoin : '2026-11-02', timeOut: fixed ? secondTime : '10:00',
    });
    put('locations', LocationEntity, 'locations', { id: LOC_B, operationId: OP, farmId: FARM, name: 'G-2', type: 'land', landUse: 'pasture', areaHectares: 2 });
    put('events', EventEntity, 'events', { id: EVT2, operationId: OP, farmId: FARM, type: 'graze', dateIn: secondJoin, timeIn: secondTime, dateOut: '2026-11-05', timeOut: '10:00' });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: PW_B, operationId: OP, eventId: EVT2, locationId: LOC_B, dateOpened: secondJoin, timeOpened: secondTime,
      dateClosed: '2026-11-05', timeClosed: '10:00', areaPct: 100,
    });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GW2, operationId: OP, eventId: EVT2, groupId: GROUP, dateJoined: secondJoin, timeJoined: secondTime,
      dateLeft: '2026-11-05', timeLeft: '10:00', headCount: 10, avgWeightKg: 450,
    });
  }
  const yearLb = (locId) => lb(computeLocationMetrics(getById('locations', locId), { ...storeCtx(TODAY), windowStart: '2026-01-01', windowEnd: '2026-12-31' }));
  const eventLb = (id) => lb(computeEventNpkToDate(getById('events', id), { today: TODAY }));
  const baleLb = (locId) => lb(computeBaleNpk(getById('locations', locId), { ...storeCtx(TODAY), windowStart: '2026-01-01', windowEnd: '2026-12-31' }));

  function figures() {
    return { locA: yearLb(LOC_A), locB: yearLb(LOC_B), evt1: eventLb(EVT), evt2: eventLb(EVT2), baleA: baleLb(LOC_A), baleB: baleLb(LOC_B) };
  }

  it('acceptance 6: farm demand (farmDemandWindowsOn) is unchanged by the cross-event rule', () => {
    // The day-level farm-demand rule is untouched: on an overlap day the group's
    // two open windows still dedupe to one (latest-joined wins), exactly as on main.
    const demandOn = (date) => farmDemandWindowsOn(date, {
      groupWindows: getAll('eventGroupWindows'),
      events: getAll('events').map((e) => ({ ...e, dateIn: getEventStartDate(e.id) })),
    });
    seedTwo({ fixed: false });
    const overlap = demandOn('2026-10-28');
    expect(overlap.windows.map((w) => w.id)).toEqual([GW2]);
    expect(overlap.duplicates).toBe(1);
    // Before the second stay starts, and the day before it, the first stay is the only row.
    expect(demandOn('2026-10-23').windows.map((w) => w.id)).toEqual([FIRST_GW]);
    expect(demandOn('2026-10-23').duplicates).toBe(0);
    // The fixed data (first stay ended when the second began) gives the same rows on the same days.
    seedTwo({ fixed: true });
    expect(demandOn('2026-10-28').windows.map((w) => w.id)).toEqual([GW2]);
    expect(demandOn('2026-10-23').windows.map((w) => w.id)).toEqual([FIRST_GW]);
  });

  it('acceptance 5: pre-fix data gives the same Locations, event and MAP-3 NPK as the fixed data', () => {
    seedTwo({ fixed: false });
    const pre = figures();
    seedTwo({ fixed: true });
    const post = figures();
    for (const k of Object.keys(pre)) expect(pre[k]).toBeCloseTo(post[k], 6);
    // Event 1 counts Oct 21 09:00 → Oct 25 08:00 only; the later stay counts in full.
    expect(post.evt1).toBeCloseTo(DAY_LB * (4 - 1 / 24), 1);
    expect(pre.locA).toBeCloseTo(pre.evt1, 6);
    expect(pre.locB).toBeCloseTo(pre.evt2, 6);
  });

  it('the earlier event keeps the hours outside the later stay (counted once, not zero)', () => {
    seedTwo({ fixed: false });
    expect(yearLb(LOC_A) + yearLb(LOC_B)).toBeCloseTo(DAY_LB * ((4 - 1 / 24) + (11 + 2 / 24)), 1);
  });

  it('a same-start pair (both joined at the same instant) is out of scope and not clipped', () => {
    seedTwo({ fixed: false });
    const before = yearLb(LOC_A);
    // Re-seed with the second stay joining exactly when the first did.
    seedTwo({ fixed: false, secondJoin: '2026-10-21', secondTime: '09:00' });
    expect(getById('eventGroupWindows', FIRST_GW).timeJoined).toBe('09:00');
    expect(yearLb(LOC_A)).toBeGreaterThan(before);
  });

  it('a clean handoff (first stay left when the second began) is unchanged by the rule', () => {
    seedTwo({ fixed: true });
    const t = figures();
    expect(t.locA).toBeCloseTo(DAY_LB * (4 - 1 / 24), 1);
    expect(t.locB).toBeCloseTo(DAY_LB * (11 + 2 / 24), 1);
  });
});
