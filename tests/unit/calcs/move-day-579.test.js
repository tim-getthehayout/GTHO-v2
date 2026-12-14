/**
 * @file #579 / OI-0287 — close-day AUD/NPK and one pasture day per moved group.
 * Brief session_briefs/MOVE_DAY_CALC_579_2026-12-04.md §5 tests 1–18.
 * Synthetic ids only. No SQL, no migration.
 */
process.env.TZ = 'America/New_York';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../../src/calcs/core.js';
import '../../../src/calcs/advanced.js';
import '../../../src/calcs/feed-pools.js';
import '../../../src/calcs/feed-forage.js';
import '../../../src/calcs/window-helpers.js';
import { DEFAULT_UNTIMED_TIME } from '../../../src/calcs/partial-day-demand.js';

// Fraction of a 24 h local day from midnight to DEFAULT_UNTIMED_TIME (noon → 0.5).
const clockFraction = (clock) => {
  const [h, m] = clock.split(':').map(Number);
  return (h * 60 + m) / (24 * 60);
};
import { _reset, add, getAll, getById } from '../../../src/data/store.js';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as FarmSettingEntity from '../../../src/entities/farm-setting.js';
import * as LocationEntity from '../../../src/entities/location.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindowEntity from '../../../src/entities/event-paddock-window.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as GroupWindowEntity from '../../../src/entities/event-group-window.js';
import * as AnimalClassEntity from '../../../src/entities/animal-class.js';
import * as AnimalEntity from '../../../src/entities/animal.js';
import * as MembershipEntity from '../../../src/entities/animal-group-membership.js';
import * as WeightEntity from '../../../src/entities/animal-weight-record.js';
import * as FeedTypeEntity from '../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../src/entities/batch.js';
import * as FeedEntryEntity from '../../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../../src/entities/event-feed-check-item.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import {
  computeLocationMetrics,
  eventAllocationForMetrics,
  baseEventAllocationForMetrics,
  groupPresenceFractionOnDate,
} from '../../../src/features/events/rotation-calendar/location-metrics.js';
import {
  computePaddockWindowMetrics, pastWindowSpan,
} from '../../../src/features/events/rotation-calendar/past-window.js';
import { moveDayCarryKg, al1EventDayAllocation } from '../../../src/calcs/f1-close-allocation.js';
import { inMetricsPass } from '../../../src/calcs/metrics-memo.js';
import { computeEventNpkToDate } from '../../../src/calcs/event-npk.js';
import { computeFeedRunRate } from '../../../src/calcs/feed-run-rate.js';
import { resolveEventCloseTime } from '../../../src/calcs/primitives/windows.js';

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-000000057901';
const FARM = '00000000-0000-4000-8000-000000057902';
const CLS = '00000000-0000-4000-8000-000000057903';
const P1 = '00000000-0000-4000-8000-000000057911';
const P2 = '00000000-0000-4000-8000-000000057912';
const EV = '00000000-0000-4000-8000-000000057921';
const EVB = '00000000-0000-4000-8000-000000057922';
const EVC = '00000000-0000-4000-8000-000000057923';
const G = '00000000-0000-4000-8000-000000057931';
const G2 = '00000000-0000-4000-8000-000000057932';
const PW1 = '00000000-0000-4000-8000-000000057941';
const PW2 = '00000000-0000-4000-8000-000000057942';
const PWB = '00000000-0000-4000-8000-000000057943';
const PWC = '00000000-0000-4000-8000-000000057944';
const GW = '00000000-0000-4000-8000-000000057951';
const GW2ID = '00000000-0000-4000-8000-000000057952';
const GWB = '00000000-0000-4000-8000-000000057953';
const GWC = '00000000-0000-4000-8000-000000057954';
const A1 = '00000000-0000-4000-8000-000000057961';
const A2 = '00000000-0000-4000-8000-000000057962';
const A3 = '00000000-0000-4000-8000-000000057963';
const A4 = '00000000-0000-4000-8000-000000057964';
const FT = '00000000-0000-4000-8000-000000057971';
const BATCH = '00000000-0000-4000-8000-000000057972';
const J33 = '00000000-0000-4000-8000-000000057913';
const SRC = '00000000-0000-4000-8000-000000057924';
const DEST = '00000000-0000-4000-8000-000000057925';
const SRC_PW = '00000000-0000-4000-8000-000000057945';
const DEST_PW = '00000000-0000-4000-8000-000000057946';
const SRC_GW = '00000000-0000-4000-8000-000000057955';
const DEST_GW = '00000000-0000-4000-8000-000000057956';
const COW = '00000000-0000-4000-8000-000000057965';
const GRP = '00000000-0000-4000-8000-000000057933';

const TODAY_F = '2026-12-20';
const WIN = { windowStart: '2026-12-14', windowEnd: '2026-12-20', today: TODAY_F };

function put(store, entity, table, row) {
  add(store, entity.create(row), entity.validate, entity.toSupabaseShape, table);
}

function resetStore() {
  _reset();
  localStorage.clear();
}

function seedOp() {
  resetStore();
  put('operations', OperationEntity, 'operations', { id: OP, name: 'Op', unitSystem: 'metric' });
  put('farms', FarmEntity, 'farms', { id: FARM, operationId: OP, name: 'Farm' });
  put('farmSettings', FarmSettingEntity, 'farm_settings', { farmId: FARM, operationId: OP });
  put('animalClasses', AnimalClassEntity, 'animal_classes', {
    id: CLS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
    defaultWeightKg: 453.6, dmiPct: 2.5, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136,
  });
}

function addLoc(id, name, areaHectares = 4) {
  put('locations', LocationEntity, 'locations', {
    id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares,
  });
}

function addAnimal(id, groupId, tag, weightKg = 453.6) {
  put('animals', AnimalEntity, 'animals', {
    id, operationId: OP, tagNum: tag, active: true, classId: CLS, dateBorn: '2024-01-01', sex: 'F',
  });
  put('animalGroupMemberships', MembershipEntity, 'animal_group_memberships', {
    operationId: OP, animalId: id, groupId, dateJoined: '2026-01-01', dateLeft: null,
  });
  put('animalWeightRecords', WeightEntity, 'animal_weight_records', {
    operationId: OP, animalId: id, recordedAt: '2026-11-01T00:00:00.000Z', weightKg, source: 'manual',
  });
}

function metricsCtx(extra = {}) {
  return {
    ...WIN,
    events: getAll('events'),
    paddockWindows: getAll('eventPaddockWindows'),
    groupWindows: getAll('eventGroupWindows'),
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'),
    locations: getAll('locations'),
    observations: [],
    feedEntries: getAll('eventFeedEntries'),
    feedChecks: getAll('eventFeedChecks'),
    feedCheckItems: getAll('eventFeedCheckItems'),
    batches: getAll('batches'),
    feedTypes: getAll('feedTypes'),
    batchNutritionalProfiles: [],
    ...extra,
  };
}

/** Shared fixture F for tests 1–6 (and variants). */
function seedFixtureF({
  timeOut = '06:00',
  closeP2 = null, // null = no P2; '06:00' = closes with P1; '04:00' = before close
  g2Leave = null, // '03:00' = G2 (1 AU) leaves at 03:00
} = {}) {
  seedOp();
  addLoc(P1, 'P1', 4);
  if (closeP2) addLoc(P2, 'P2', 2);
  put('groups', GroupEntity, 'groups', { id: G, operationId: OP, farmId: FARM, name: 'G' });
  addAnimal(A1, G, 'C1');
  addAnimal(A2, G, 'C2');
  const timed = !!timeOut;
  put('events', EventEntity, 'events', {
    id: EV, operationId: OP, farmId: FARM, type: 'graze',
    dateIn: '2026-12-14', dateOut: '2026-12-18', timeOut: timed ? timeOut : null,
  });
  put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
    id: PW1, operationId: OP, eventId: EV, locationId: P1,
    dateOpened: '2026-12-14', timeOpened: '00:00',
    dateClosed: '2026-12-18', timeClosed: timed ? timeOut : null,
    areaPct: 100,
  });
  if (closeP2) {
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: PW2, operationId: OP, eventId: EV, locationId: P2,
      dateOpened: '2026-12-14', timeOpened: '00:00',
      dateClosed: '2026-12-18', timeClosed: closeP2,
      areaPct: 100,
    });
  }
  put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
    id: GW, operationId: OP, eventId: EV, groupId: G,
    dateJoined: '2026-12-14', timeJoined: '00:00',
    dateLeft: '2026-12-18', timeLeft: timed ? timeOut : null,
    headCount: 2, avgWeightKg: 453.6,
  });
  if (g2Leave) {
    put('groups', GroupEntity, 'groups', { id: G2, operationId: OP, farmId: FARM, name: 'G2' });
    addAnimal(A3, G2, 'C3');
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GW2ID, operationId: OP, eventId: EV, groupId: G2,
      dateJoined: '2026-12-15', timeJoined: '00:00',
      dateLeft: '2026-12-18', timeLeft: g2Leave,
      headCount: 1, avgWeightKg: 453.6,
    });
  }
  return metricsCtx();
}

function loc(id) {
  return getById('locations', id);
}

const PW = { id: 'pw', eventId: 'e' };

describe('#579 / OI-0287 move-day calc (brief §5)', () => {
  afterEach(() => { resetStore(); });

  it('1. timed close, R1: close-day morning counts to 06:00 (4.25 days, 8.5 AUDs)', () => {
    const ctx = seedFixtureF();
    const m = computeLocationMetrics(loc(P1), ctx);
    expect(m.auds).toBeCloseTo(8.5, 6);
    expect(m.nKg).toBeCloseTo(0.559062, 6);
    expect(m.pKg).toBeCloseTo(0.1580796, 6);
    expect(m.kKg).toBeCloseTo(0.5243616, 6);
    expect(m.dmiKg).toBeCloseTo(96.39, 6);
    expect(m.countedDays).toBe(5);
  });

  it('2. untimed close: close day is DEFAULT_UNTIMED_TIME (noon → half day; 9.0 AUDs, DMI 102.06) — brief §3.6 E, card t2166s8658 (was 0 h, 8.0 AUDs)', () => {
    const ctx = seedFixtureF({ timeOut: null });
    const m = computeLocationMetrics(loc(P1), ctx);
    // Open Dec 14 00:00 → close Dec 18 untimed: 4 full days + the untimed close-day fraction.
    const closeFrac = clockFraction(DEFAULT_UNTIMED_TIME);
    expect(m.auds).toBeCloseTo(2 * (4 + closeFrac), 6);
    expect(m.nKg).toBeCloseTo(0.526176 * (4 + closeFrac) / 4, 6);
    expect(m.dmiKg).toBeCloseTo(90.72 * (4 + closeFrac) / 4, 6);
  });

  it('3. Ch1 pool, R1.3: close-day share follows windows closing at or after the close time', () => {
    const aCtx = seedFixtureF({ closeP2: '06:00' });
    const a1 = computeLocationMetrics(loc(P1), aCtx);
    const a2 = computeLocationMetrics(loc(P2), aCtx);
    expect(a1.auds).toBeCloseTo(5.666667, 6);
    expect(a2.auds).toBeCloseTo(2.833333, 6);
    expect(a1.auds + a2.auds).toBeCloseTo(8.5, 6);
    const allocA = eventAllocationForMetrics(aCtx.events[0], aCtx);
    const grazingA = allocA.byDate.get('2026-12-18').grazing.map(pw => pw.id).sort();
    expect(grazingA).toEqual([PW1, PW2].sort());

    const bCtx = seedFixtureF({ closeP2: '04:00' });
    const b1 = computeLocationMetrics(loc(P1), bCtx);
    const b2 = computeLocationMetrics(loc(P2), bCtx);
    // Part B (ruling 6): hours supersede "closing at or after the close": P2 closing at 04:00
    // keeps its 4 h of the close day (was 5.833 / 2.667 with P2 out of the pool). Total unchanged.
    expect(b1.auds).toBeCloseTo(5.722222, 6);
    expect(b2.auds).toBeCloseTo(2.777778, 6);
    expect(b1.auds + b2.auds).toBeCloseTo(8.5, 6);
    const allocB = eventAllocationForMetrics(bCtx.events[0], bCtx);
    const grazingB = allocB.byDate.get('2026-12-18').grazing.map(pw => pw.id).sort();
    expect(grazingB).toEqual([PW1, PW2].sort());
  });

  it('4. leaving window counts to its own earlier timeLeft on the close day (S6; G2 frac 0.125, total 11.625 AUDs)', () => {
    // Was 0.25 / 11.75 (to the 06:00 event close). A window's own timed stop
    // wins when it is earlier than the event close (S6, part B ruling 3).
    const ctx = seedFixtureF({ g2Leave: '03:00' });
    const m = computeLocationMetrics(loc(P1), ctx);
    expect(m.auds).toBeCloseTo(11.625, 6);
  });

  it('5. past block, R1: P1 window AUDs match test 1', () => {
    const ctx = seedFixtureF();
    const event = ctx.events[0];
    const pw = ctx.paddockWindows.find(w => w.id === PW1);
    const span = pastWindowSpan(pw, event, { today: TODAY_F });
    const raw = computePaddockWindowMetrics(pw, loc(P1), event, span, ctx);
    expect(raw.auds).toBeCloseTo(8.5, 6);
  });

  it('6. event NPK parity: paddock NPK equals computeEventNpkToDate to 1e-6', () => {
    const ctx = seedFixtureF();
    const m = computeLocationMetrics(loc(P1), ctx);
    const ev = computeEventNpkToDate(ctx.events[0], { today: TODAY_F });
    expect(m.nKg).toBeCloseTo(ev.nKg, 6);
    expect(m.pKg).toBeCloseTo(ev.pKg, 6);
    expect(m.kKg).toBeCloseTo(ev.kKg, 6);
    expect(m.nKg).toBeCloseTo(0.559062, 6);
    expect(m.pKg).toBeCloseTo(0.1580796, 6);
    expect(m.kKg).toBeCloseTo(0.5243616, 6);
  });

  it('8. moveDayCarryKg: full surplus carries the afternoon need', () => {
    const fromDay = { need: 6.85125, hay: 50, hayOver: 43.14875, kind: 'measured' };
    const toDay = { need: 4.48875, hay: 0, pasture: 4.48875, kind: 'measured', grazing: [PW] };
    const carry = moveDayCarryKg({ fromDay, toDay, fromShare: 1, toShare: 1, toEventOpen: true });
    expect(carry).toBeCloseTo(4.48875, 6);
    expect(toDay.pasture - carry).toBeCloseTo(0, 6);
    expect(fromDay.hayOver - carry).toBeCloseTo(38.66, 6);
  });

  it('9. moveDayCarryKg: no surplus, carry 0 (per-span already equals the group-day)', () => {
    const fromDay = { need: 6.85125, hay: 3, hayOver: 0, pasture: 3.85125, kind: 'measured' };
    const toDay = { need: 4.48875, hay: 0, pasture: 4.48875, kind: 'measured', grazing: [PW] };
    const carry = moveDayCarryKg({ fromDay, toDay, fromShare: 1, toShare: 1, toEventOpen: true });
    expect(carry).toBe(0);
    expect(fromDay.pasture + toDay.pasture).toBeCloseTo(8.34, 6);
    expect(11.34 - 3).toBeCloseTo(8.34, 6);
  });

  it('10. moveDayCarryKg: partial surplus', () => {
    const fromDay = { need: 6.85125, hay: 9, hayOver: 2.14875, kind: 'measured' };
    const toDay = { need: 4.48875, hay: 0, pasture: 4.48875, kind: 'measured', grazing: [PW] };
    const carry = moveDayCarryKg({ fromDay, toDay, fromShare: 1, toShare: 1, toEventOpen: true });
    expect(carry).toBeCloseTo(2.14875, 6);
    expect(toDay.pasture - carry).toBeCloseTo(2.34, 6);
    expect(fromDay.hayOver - carry).toBeCloseTo(0, 6);
  });

  it('11. moveDayCarryKg: shares', () => {
    const carry = moveDayCarryKg({
      fromDay: { hayOver: 10, kind: 'measured' },
      toDay: { pasture: 8, kind: 'measured', grazing: [PW] },
      fromShare: 0.5,
      toShare: 0.25,
      toEventOpen: true,
    });
    expect(carry).toBeCloseTo(2, 6);
  });

  it('12. moveDayCarryKg: zero cases, and OI-0285 B open estimate counts', () => {
    const baseFrom = { need: 6.85125, hay: 50, hayOver: 43.14875, kind: 'measured' };
    const baseTo = { need: 4.48875, hay: 0, pasture: 4.48875, kind: 'measured', grazing: [PW] };
    const full = { fromDay: baseFrom, toDay: baseTo, fromShare: 1, toShare: 1, toEventOpen: true };
    expect(moveDayCarryKg({ ...full, fromDay: { ...baseFrom, kind: 'unknown' } })).toBe(0);
    expect(moveDayCarryKg({
      ...full, toDay: { ...baseTo, kind: 'unknown', pendingCheck: false },
    })).toBe(0);
    expect(moveDayCarryKg({
      ...full,
      toDay: { ...baseTo, kind: 'unknown', pendingCheck: true },
      toEventOpen: false,
    })).toBe(0);
    expect(moveDayCarryKg({
      ...full, toDay: { ...baseTo, noPastureOnly: true, grazing: [] },
    })).toBe(0);
    expect(moveDayCarryKg({ ...full, fromDay: undefined })).toBe(0);
    expect(moveDayCarryKg({ ...full, toDay: undefined })).toBe(0);
    expect(moveDayCarryKg({
      ...full,
      toDay: { ...baseTo, kind: 'unknown', pendingCheck: true },
      toEventOpen: true,
    })).toBeCloseTo(4.48875, 6);
  });

  it('13. integration, two groups: each destination gets half of A hay-over, Σ carries ≤ A hayOver', () => {
    seedOp();
    addLoc(P1, 'P1', 4);
    addLoc(P2, 'P-B', 4);
    const pC = '00000000-0000-4000-8000-000000057914';
    addLoc(pC, 'P-C', 4);
    put('groups', GroupEntity, 'groups', { id: G, operationId: OP, farmId: FARM, name: 'G' });
    put('groups', GroupEntity, 'groups', { id: G2, operationId: OP, farmId: FARM, name: 'G2' });
    addAnimal(A1, G, 'C1');
    addAnimal(A2, G, 'C2');
    addAnimal(A3, G2, 'C3');
    addAnimal(A4, G2, 'C4');
    put('events', EventEntity, 'events', {
      id: EV, operationId: OP, farmId: FARM, type: 'graze',
      dateIn: '2026-12-14', dateOut: '2026-12-18', timeOut: '12:00',
    });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: PW1, operationId: OP, eventId: EV, locationId: P1,
      dateOpened: '2026-12-14', timeOpened: '00:00',
      dateClosed: '2026-12-18', timeClosed: '12:00', areaPct: 100,
    });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GW, operationId: OP, eventId: EV, groupId: G,
      dateJoined: '2026-12-14', timeJoined: '00:00',
      dateLeft: '2026-12-18', timeLeft: '12:00', headCount: 2, avgWeightKg: 453.6,
    });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GW2ID, operationId: OP, eventId: EV, groupId: G2,
      dateJoined: '2026-12-14', timeJoined: '00:00',
      dateLeft: '2026-12-18', timeLeft: '12:00', headCount: 2, avgWeightKg: 453.6,
    });
    // Plenty of hay so 12-18 morning has hay over need (both groups, frac 0.5, need 22.68).
    put('feedTypes', FeedTypeEntity, 'feed_types', {
      id: FT, operationId: OP, name: 'Hay', category: 'hay', unit: 'bale',
    });
    put('batches', BatchEntity, 'batches', {
      id: BATCH, operationId: OP, feedTypeId: FT, name: 'Hay batch',
      quantity: 20, remaining: 0, unit: 'bale', weightPerUnitKg: 500, dmPct: 90,
    });
    put('eventFeedEntries', FeedEntryEntity, 'event_feed_entries', {
      operationId: OP, eventId: EV, batchId: BATCH, locationId: P1,
      date: '2026-12-14', time: '00:00', quantity: 10,
    });
    const check = FeedCheckEntity.create({
      operationId: OP, eventId: EV, date: '2026-12-18', time: '12:00', isCloseReading: true,
    });
    add('eventFeedChecks', check, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    put('eventFeedCheckItems', FeedCheckItemEntity, 'event_feed_check_items', {
      operationId: OP, feedCheckId: check.id, batchId: BATCH, locationId: P1, remainingQuantity: 0,
    });
    // B and C: each takes one group, no hay, open from 12:00.
    put('events', EventEntity, 'events', {
      id: EVB, operationId: OP, farmId: FARM, type: 'graze',
      dateIn: '2026-12-18', timeIn: '12:00', dateOut: null,
    });
    put('events', EventEntity, 'events', {
      id: EVC, operationId: OP, farmId: FARM, type: 'graze',
      dateIn: '2026-12-18', timeIn: '12:00', dateOut: null,
    });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: PWB, operationId: OP, eventId: EVB, locationId: P2,
      dateOpened: '2026-12-18', timeOpened: '12:00', areaPct: 100,
    });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: PWC, operationId: OP, eventId: EVC, locationId: pC,
      dateOpened: '2026-12-18', timeOpened: '12:00', areaPct: 100,
    });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GWB, operationId: OP, eventId: EVB, groupId: G,
      dateJoined: '2026-12-18', timeJoined: '12:00', headCount: 2, avgWeightKg: 453.6,
    });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GWC, operationId: OP, eventId: EVC, groupId: G2,
      dateJoined: '2026-12-18', timeJoined: '12:00', headCount: 2, avgWeightKg: 453.6,
    });

    const ctx = metricsCtx();
    const evA = ctx.events.find(e => e.id === EV);
    const evB = ctx.events.find(e => e.id === EVB);
    const evC = ctx.events.find(e => e.id === EVC);
    const baseA = baseEventAllocationForMetrics(evA, ctx);
    const aHayOver = baseA.byDate.get('2026-12-18').hayOver;
    expect(aHayOver).toBeGreaterThan(0);
    // Each group is half of A's close-day demand; B/C afternoon need is 11.34.
    const fromShare = 0.5;
    const toPasture = 11.34;
    const carry = Math.min(aHayOver * fromShare, toPasture);
    const expectedPasture = Math.max(0, toPasture - carry);
    const adjB = eventAllocationForMetrics(evB, ctx);
    const adjC = eventAllocationForMetrics(evC, ctx);
    const adjA = eventAllocationForMetrics(evA, ctx);
    expect(adjB.byDate.get('2026-12-18').pasture).toBeCloseTo(expectedPasture, 6);
    expect(adjC.byDate.get('2026-12-18').pasture).toBeCloseTo(expectedPasture, 6);
    const sumCarry =
      (baseEventAllocationForMetrics(evB, ctx).byDate.get('2026-12-18').pasture
        - adjB.byDate.get('2026-12-18').pasture)
      + (baseEventAllocationForMetrics(evC, ctx).byDate.get('2026-12-18').pasture
        - adjC.byDate.get('2026-12-18').pasture);
    expect(sumCarry).toBeLessThanOrEqual(aHayOver + 1e-9);
    expect(sumCarry).toBeCloseTo(carry * 2, 6);
    expect(adjA.byDate.get('2026-12-18').hayOver).toBeCloseTo(aHayOver - sumCarry, 6);
  });

  it('13b. integration: hay-over below afternoon need does not cap the carry at B\'s need', () => {
    seedOp();
    addLoc(P1, 'P1', 4);
    addLoc(P2, 'P-B', 4);
    const pC = '00000000-0000-4000-8000-000000057914';
    addLoc(pC, 'P-C', 4);
    put('groups', GroupEntity, 'groups', { id: G, operationId: OP, farmId: FARM, name: 'G' });
    put('groups', GroupEntity, 'groups', { id: G2, operationId: OP, farmId: FARM, name: 'G2' });
    addAnimal(A1, G, 'C1');
    addAnimal(A2, G, 'C2');
    addAnimal(A3, G2, 'C3');
    addAnimal(A4, G2, 'C4');
    put('events', EventEntity, 'events', {
      id: EV, operationId: OP, farmId: FARM, type: 'graze',
      dateIn: '2026-12-14', dateOut: '2026-12-18', timeOut: '12:00',
    });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: PW1, operationId: OP, eventId: EV, locationId: P1,
      dateOpened: '2026-12-14', timeOpened: '00:00',
      dateClosed: '2026-12-18', timeClosed: '12:00', areaPct: 100,
    });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GW, operationId: OP, eventId: EV, groupId: G,
      dateJoined: '2026-12-14', timeJoined: '00:00',
      dateLeft: '2026-12-18', timeLeft: '12:00', headCount: 2, avgWeightKg: 453.6,
    });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GW2ID, operationId: OP, eventId: EV, groupId: G2,
      dateJoined: '2026-12-14', timeJoined: '00:00',
      dateLeft: '2026-12-18', timeLeft: '12:00', headCount: 2, avgWeightKg: 453.6,
    });
    // 1 bale × 300 kg × 90% DM = 270 kg DM, between total need (~204) and
    // 2× close-day need (~408), so close-day hay-over × 0.5 is below B's 11.34 need.
    put('feedTypes', FeedTypeEntity, 'feed_types', {
      id: FT, operationId: OP, name: 'Hay', category: 'hay', unit: 'bale',
    });
    put('batches', BatchEntity, 'batches', {
      id: BATCH, operationId: OP, feedTypeId: FT, name: 'Hay batch',
      quantity: 1, remaining: 0, unit: 'bale', weightPerUnitKg: 300, dmPct: 90,
    });
    put('eventFeedEntries', FeedEntryEntity, 'event_feed_entries', {
      operationId: OP, eventId: EV, batchId: BATCH, locationId: P1,
      date: '2026-12-14', time: '00:00', quantity: 1,
    });
    const check = FeedCheckEntity.create({
      operationId: OP, eventId: EV, date: '2026-12-18', time: '12:00', isCloseReading: true,
    });
    add('eventFeedChecks', check, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    put('eventFeedCheckItems', FeedCheckItemEntity, 'event_feed_check_items', {
      operationId: OP, feedCheckId: check.id, batchId: BATCH, locationId: P1, remainingQuantity: 0,
    });
    put('events', EventEntity, 'events', {
      id: EVB, operationId: OP, farmId: FARM, type: 'graze',
      dateIn: '2026-12-18', timeIn: '12:00', dateOut: null,
    });
    put('events', EventEntity, 'events', {
      id: EVC, operationId: OP, farmId: FARM, type: 'graze',
      dateIn: '2026-12-18', timeIn: '12:00', dateOut: null,
    });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: PWB, operationId: OP, eventId: EVB, locationId: P2,
      dateOpened: '2026-12-18', timeOpened: '12:00', areaPct: 100,
    });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: PWC, operationId: OP, eventId: EVC, locationId: pC,
      dateOpened: '2026-12-18', timeOpened: '12:00', areaPct: 100,
    });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GWB, operationId: OP, eventId: EVB, groupId: G,
      dateJoined: '2026-12-18', timeJoined: '12:00', headCount: 2, avgWeightKg: 453.6,
    });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: GWC, operationId: OP, eventId: EVC, groupId: G2,
      dateJoined: '2026-12-18', timeJoined: '12:00', headCount: 2, avgWeightKg: 453.6,
    });

    const ctx = metricsCtx();
    const evA = ctx.events.find(e => e.id === EV);
    const evB = ctx.events.find(e => e.id === EVB);
    const evC = ctx.events.find(e => e.id === EVC);
    const aHayOver = baseEventAllocationForMetrics(evA, ctx).byDate.get('2026-12-18').hayOver;
    const fromShare = 0.5;
    const toPasture = 11.34;
    expect(aHayOver).toBeGreaterThan(0);
    expect(aHayOver * fromShare).toBeLessThan(toPasture);
    const carry = aHayOver * fromShare;
    const expectedPasture = toPasture - carry;
    expect(expectedPasture).toBeGreaterThan(0);
    const adjB = eventAllocationForMetrics(evB, ctx);
    const adjC = eventAllocationForMetrics(evC, ctx);
    const adjA = eventAllocationForMetrics(evA, ctx);
    expect(adjB.byDate.get('2026-12-18').pasture).toBeCloseTo(expectedPasture, 6);
    expect(adjC.byDate.get('2026-12-18').pasture).toBeCloseTo(expectedPasture, 6);
    const sumCarry =
      (baseEventAllocationForMetrics(evB, ctx).byDate.get('2026-12-18').pasture
        - adjB.byDate.get('2026-12-18').pasture)
      + (baseEventAllocationForMetrics(evC, ctx).byDate.get('2026-12-18').pasture
        - adjC.byDate.get('2026-12-18').pasture);
    expect(sumCarry).toBeCloseTo(carry * 2, 6);
    expect(sumCarry).toBeCloseTo(aHayOver, 6);
    expect(adjA.byDate.get('2026-12-18').hayOver).toBeCloseTo(0, 6);
  });

  it('14. no link: eventAllocationForMetrics returns the same object as the base', () => {
    const ctx = seedFixtureF();
    const ev = ctx.events[0];
    inMetricsPass(() => {
      expect(eventAllocationForMetrics(ev, ctx)).toBe(baseEventAllocationForMetrics(ev, ctx));
    });
  });

  it('close-day fraction is 0.52 on a fall-back day (America/New_York)', () => {
    const date = '2026-11-01';
    const gw = {
      dateJoined: '2026-10-31', timeJoined: '00:00',
      dateLeft: date, timeLeft: '12:00',
    };
    expect(groupPresenceFractionOnDate(gw, date, {
      eventDateOut: date, closeTime: '12:00',
    })).toBe(0.52);
  });

  it('close-day fraction is 0.4783 on a spring-forward day (America/New_York)', () => {
    const date = '2026-03-08';
    const gw = {
      dateJoined: '2026-03-07', timeJoined: '00:00',
      dateLeft: date, timeLeft: '12:00',
    };
    expect(groupPresenceFractionOnDate(gw, date, {
      eventDateOut: date, closeTime: '12:00',
    })).toBe(0.4783);
  });
});

/** #574 test 15 fixture, built directly (close then open at T, 4 bales carried). */
function seedMove574({ timed = true } = {}) {
  seedOp();
  addLoc(J33, 'J3-3', 4);
  put('groups', GroupEntity, 'groups', { id: GRP, operationId: OP, farmId: FARM, name: 'Herd' });
  addAnimal(COW, GRP, 'T1');
  const t = timed ? '14:30' : null;
  put('events', EventEntity, 'events', {
    id: SRC, operationId: OP, farmId: FARM, type: 'graze',
    dateIn: '2026-11-23', dateOut: '2026-12-02', timeOut: t,
  });
  put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
    id: SRC_PW, operationId: OP, eventId: SRC, locationId: J33,
    dateOpened: '2026-11-23', timeOpened: '00:00',
    dateClosed: '2026-12-02', timeClosed: t, areaPct: 100,
  });
  put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
    id: SRC_GW, operationId: OP, eventId: SRC, groupId: GRP,
    dateJoined: '2026-11-23', timeJoined: '00:00',
    dateLeft: '2026-12-02', timeLeft: t, headCount: 1, avgWeightKg: 453.6,
  });
  put('feedTypes', FeedTypeEntity, 'feed_types', {
    // Neutral name and category: no hay-kind default applies, so the leftover credit stays 0 (as the oracles expect).
    id: FT, operationId: OP, name: 'Round bale', category: 'other', unit: 'bale',
  });
  put('batches', BatchEntity, 'batches', {
    id: BATCH, operationId: OP, feedTypeId: FT, name: 'Hay batch',
    quantity: 40, remaining: 10, unit: 'bale', weightPerUnitKg: 500, dmPct: 90,
  });
  put('eventFeedEntries', FeedEntryEntity, 'event_feed_entries', {
    operationId: OP, eventId: SRC, batchId: BATCH, locationId: J33,
    date: '2026-11-24', time: '08:00', quantity: 10,
  });
  const check = FeedCheckEntity.create({
    operationId: OP, eventId: SRC, date: '2026-12-02', time: t || '00:00', isCloseReading: true,
  });
  add('eventFeedChecks', check, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
  put('eventFeedCheckItems', FeedCheckItemEntity, 'event_feed_check_items', {
    operationId: OP, feedCheckId: check.id, batchId: BATCH, locationId: J33, remainingQuantity: 4,
  });
  put('events', EventEntity, 'events', {
    id: DEST, operationId: OP, farmId: FARM, type: 'graze',
    dateIn: '2026-12-02', timeIn: t, dateOut: null,
  });
  put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
    id: DEST_PW, operationId: OP, eventId: DEST, locationId: J33,
    dateOpened: '2026-12-02', timeOpened: t, areaPct: 100,
  });
  put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
    id: DEST_GW, operationId: OP, eventId: DEST, groupId: GRP,
    dateJoined: '2026-12-02', timeJoined: t, headCount: 1, avgWeightKg: 453.6,
  });
  // Opening carry of the 4 remaining bales (Cv1 ignores pool_carry as intake;
  // a delivery on DEST would be net-new). Use a synthetic carryover entry if
  // the entity allows sourceEventId / kind pool_carry.
  put('eventFeedEntries', FeedEntryEntity, 'event_feed_entries', {
    operationId: OP, eventId: DEST, locationId: J33,
    date: '2026-12-02', time: t || '00:00', quantity: 4,
    kind: 'pool_carry', entryType: 'delivery', feedTypeId: FT,
    transferId: '00000000-0000-4000-8000-000000057981',
    unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 90,
    sourceEventId: SRC, sourceLocationId: J33,
  });
  return metricsCtx({ windowStart: '2026-11-23', windowEnd: '2026-12-10', today: '2026-12-10' });
}

describe('#579 / OI-0287 — #574 fixture and consumers (brief §5 tests 7, 15–18)', () => {
  afterEach(() => { resetStore(); });

  it('7. #574 test 15 fixture: split AUD/NPK/pasture equal the continuous oracles', () => {
    const ctx = seedMove574();
    const m = computeLocationMetrics(loc(J33), ctx);
    // OI-0343: forage AUDs (was 18 AU-days present). Day 1 has no hay (1 AUD); the
    // source's hay days are over need (s = 1, 0); the destination's carried hay has no
    // check yet (pending → left out under PENDING_CHECK_AUD_RULE 'exclude', partial).
    expect(m.auds).toBeCloseTo(1, 6);
    expect(m.audsPartial).toBe(true);
    expect(m.audsExcludedAuDays).toBeCloseTo(8 + 4.49 / 11.34, 2);
    expect(m.audsHayNotCounted).toBe(true);
    expect(m.nKg).toBeCloseTo(1.183896, 6);
    expect(m.pKg).toBeCloseTo(0.3347568, 6);
    expect(m.kKg).toBeCloseTo(1.1104128, 6);
    expect(m.dmiKg).toBeCloseTo(102.06, 6);
  });

  it('15. no mutation: cached base B 12-02 pasture stays 4.48875 after the adjusted alloc', () => {
    const ctx = seedMove574();
    const evB = ctx.events.find(e => e.id === DEST);
    eventAllocationForMetrics(evB, ctx);
    const baseB = baseEventAllocationForMetrics(evB, ctx);
    expect(baseB.byDate.get('2026-12-02').pasture).toBeCloseTo(4.48875, 6);
  });

  it('16. past block link: B J3-3 window pasture DMI is 90.72 after the carry', () => {
    const ctx = seedMove574();
    const evB = ctx.events.find(e => e.id === DEST);
    const pw = ctx.paddockWindows.find(w => w.id === DEST_PW);
    const span = pastWindowSpan(pw, evB, { today: '2026-12-10' });
    const raw = computePaddockWindowMetrics(pw, loc(J33), evB, span, ctx);
    expect(raw.dmi).toBeCloseTo(90.72, 6);
  });

  it('17. untimed move: A close day is DEFAULT_UNTIMED_TIME (noon, half day); carry stays 0 because the stored close time is null (brief §3.6 E, card t2166s8658)', () => {
    const ctx = seedMove574({ timed: false });
    const evA = ctx.events.find(e => e.id === SRC);
    const evB = ctx.events.find(e => e.id === DEST);
    const baseA = baseEventAllocationForMetrics(evA, ctx);
    const baseB = baseEventAllocationForMetrics(evB, ctx);
    const closeDay = baseA.byDate.get('2026-12-02');
    // Part B (ruling 2): demand is already the noon-cut day amount, so need = demand, and that is
    // the full-day rate × the noon clock fraction.
    expect(closeDay.need).toBeCloseTo(closeDay.demand, 6);
    expect(closeDay.frac).toBeCloseTo(clockFraction(DEFAULT_UNTIMED_TIME), 6);
    inMetricsPass(() => {
      expect(eventAllocationForMetrics(evA, ctx)).toBe(baseEventAllocationForMetrics(evA, ctx));
      expect(eventAllocationForMetrics(evB, ctx)).toBe(baseEventAllocationForMetrics(evB, ctx));
    });
    const m = computeLocationMetrics(loc(J33), ctx);
    // The carry is 0, so the row matches the unadjusted split (not 102.06).
    const unadj = computeLocationMetrics(loc(J33), { ...ctx, linkEvents: [evA] });
    expect(m.dmiKg).toBeCloseTo(unadj.dmiKg, 6);
    expect(m.dmiKg).not.toBeCloseTo(102.06, 5);
  });

  it('18. unchanged consumers: DMI-9 implied pasture and B 12-02 al1 stay per-span; event NPK uses the Locations day basis (brief §3.6 E)', () => {
    const ctx = seedMove574();
    const evA = ctx.events.find(e => e.id === SRC);
    const evB = ctx.events.find(e => e.id === DEST);
    const npkA = computeEventNpkToDate(evA, { today: '2026-12-10' });
    const npkB = computeEventNpkToDate(evB, { today: '2026-12-10' });
    // Event NPK counts the close-day morning on the Locations day basis (brief
    // §3.6 E). Each day's fraction is rounded to 4 decimals, hence precision 4.
    // A: 11-23 → 12-02 14:30 = 9 + 14.5/24 days; B: 12-02 14:30 → 12-10 = 8 + 9.5/24.
    const daysA = 9 + 14.5 / 24;
    const daysB = 8 + 9.5 / 24;
    const nPer = 0.4536 * 0.145;
    const pPer = 0.4536 * 0.041;
    const kPer = 0.4536 * 0.136;
    expect(npkA.nKg).toBeCloseTo(nPer * daysA, 4);
    expect(npkA.pKg).toBeCloseTo(pPer * daysA, 4);
    expect(npkA.kKg).toBeCloseTo(kPer * daysA, 4);
    expect(npkB.nKg).toBeCloseTo(nPer * daysB, 4);
    expect(npkB.pKg).toBeCloseTo(pPer * daysB, 4);
    expect(npkB.kKg).toBeCloseTo(kPer * daysB, 4);

    const closeTime = resolveEventCloseTime(DEST, evB.dateOut, evB.timeOut, {
      paddockWindows: ctx.paddockWindows, groupWindows: ctx.groupWindows,
    });
    const demandByDate = new Map([['2026-12-02', 11.34]]);
    const al1 = al1EventDayAllocation({
      date: '2026-12-02',
      dates: ['2026-12-02'],
      hayArgs: {
        eventId: DEST,
        openDate: '2026-12-02',
        openTime: '14:30',
        feedEntries: ctx.feedEntries,
        feedChecks: ctx.feedChecks,
        feedCheckItems: ctx.feedCheckItems,
        batches: ctx.batches,
        feedTypes: ctx.feedTypes,
      },
      demandByDate,
      paddockWindows: ctx.paddockWindows,
      locationsById: new Map(ctx.locations.map(l => [l.id, l])),
      dateOut: evB.dateOut ?? null,
      closeTime,
      through: '2026-12-10',
    });
    // This fixture's B day (open, pool_carry, no check) takes kind 'unknown'.
    expect(al1.kind).toBe('unknown');
    expect(al1.pastureDmiKg).toBeNull();

    const dmi9Args = {
      today: '2026-12-10',
      days: 18,
      events: ctx.events.map(e => ({ ...e, dateIn: e.dateIn || (e.id === SRC ? '2026-11-23' : '2026-12-02') })),
      entries: ctx.feedEntries,
      checks: ctx.feedChecks,
      items: ctx.feedCheckItems,
      batches: ctx.batches,
      feedTypes: ctx.feedTypes,
      groupWindows: ctx.groupWindows,
      memberships: ctx.memberships,
      animals: ctx.animals,
      animalWeightRecords: ctx.animalWeightRecords,
      animalClasses: ctx.animalClasses,
      groups: getAll('groups'),
      paddockWindows: ctx.paddockWindows,
      locations: ctx.locations,
    };
    // DMI-9 before the move-day allocation, then after. DMI-9 does not read
    // computeLocationMetrics or the event allocation, so the pin is identical.
    const before = computeFeedRunRate(dmi9Args).impliedPasture;
    expect(before).toEqual(expect.any(Object));
    expect(before.status).toBe('ok');
    expect(before.demandDmKg).toBeCloseTo(11.34, 6);
    expect(before.storedDmKg).toBeCloseTo(0, 6);
    expect(before.pastureDmKgPerDay).toBeCloseTo(11.34, 6);
    expect(before.signedPct).toBeCloseTo(100, 6);

    eventAllocationForMetrics(evA, ctx);
    eventAllocationForMetrics(evB, ctx);

    const after = computeFeedRunRate(dmi9Args).impliedPasture;
    expect(after.status).toBe(before.status);
    expect(after.demandDmKg).toBeCloseTo(before.demandDmKg, 6);
    expect(after.storedDmKg).toBeCloseTo(before.storedDmKg, 6);
    expect(after.pastureDmKgPerDay).toBeCloseTo(before.pastureDmKgPerDay, 6);
    expect(after.signedPct).toBeCloseTo(before.signedPct, 6);
    expect(after.demandDmKg).toBeCloseTo(11.34, 6);
    expect(after.storedDmKg).toBeCloseTo(0, 6);
    expect(after.pastureDmKgPerDay).toBeCloseTo(11.34, 6);
    expect(after.signedPct).toBeCloseTo(100, 6);
  });
});
