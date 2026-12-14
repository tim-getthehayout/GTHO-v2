/**
 * @file Home NPK (src/features/dashboard/home-npk.js): the tile totals, the
 * event card and the group card share one deposition path. Pins Tim Q1 A
 * (newest NPK price row) and Q2 A (departed groups count on the event card).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import '../../src/calcs/register-all.js';
import { _reset, add } from '../../src/data/store.js';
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
import {
  EVENT_CARD_WINDOW_FILTER, homeNpkCtx, homeEventNpk, homeNpkTotals, homeGroupNpk, homeNpkValue,
} from '../../src/features/dashboard/home-npk.js';
import { buildLocationCard } from '../../src/features/dashboard/index.js';
import { eventNpkToDate } from '../../src/calcs/primitives/npk-deposition.js';
import { crossEventKeepFn } from '../../src/calcs/primitives/windows.js';
import { getAll } from '../../src/data/store.js';
import { inMetricsPass } from '../../src/calcs/metrics-memo.js';
import { formatMeasure } from '../../src/utils/units.js';

const TODAY = '2026-06-20';

/** A pure ctx: groups of head × kg (class-less, default rates), each event with its paddock windows. */
function pureCtx({ events, groups, paddockWindows, locations, priceRows = [], today = TODAY }) {
  const animals = [];
  const memberships = [];
  const animalWeightRecords = [];
  const groupWindows = [];
  for (const g of groups) {
    for (let i = 0; i < g.head; i++) {
      const id = g.id + '-a' + i;
      animals.push({ id, classId: null, active: true });
      memberships.push({ id: 'm' + id, animalId: id, groupId: g.id, dateJoined: '2026-01-01', dateLeft: null });
      animalWeightRecords.push({ id: 'w' + id, animalId: id, weightKg: g.kg, recordedAt: '2026-01-01T12:00:00.000Z', date: '2026-01-01' });
    }
    groupWindows.push({
      id: g.gwId, eventId: g.eventId, groupId: g.id, dateJoined: g.joined, timeJoined: null,
      dateLeft: g.left ?? null, timeLeft: null, headCount: g.head, avgWeightKg: g.kg,
    });
  }
  return {
    today, events, groupWindows, paddockWindows, memberships, animals, animalClasses: [], animalWeightRecords,
    locationsById: new Map(locations.map(l => [l.id, l])), priceRows,
    crossKeep: crossEventKeepFn({ events, paddockWindows, groupWindows, today }),
  };
}

const E1 = { id: 'e1', dateIn: '2026-06-01', dateOut: '2026-06-10' };
const E2 = { id: 'e2', dateIn: '2026-06-05', dateOut: '2026-06-12' };
const pw = (id, eventId, locationId, extra = {}) => ({ id, eventId, locationId, dateOpened: '2026-06-01', dateClosed: null, areaPct: 100, ...extra });
const LOCS = [{ id: 'A', areaHectares: 4 }, { id: 'B', areaHectares: 2 }, { id: 'X' }];

function twoEvents(priceRows = []) {
  return pureCtx({
    events: [E1, { ...E2, dateOut: null }],
    groups: [
      { id: 'g1', gwId: 'gw1', eventId: 'e1', head: 10, kg: 500, joined: '2026-06-01', left: '2026-06-10' },
      { id: 'g2', gwId: 'gw2', eventId: 'e2', head: 6, kg: 400, joined: '2026-06-05' },
    ],
    paddockWindows: [
      pw('p1', 'e1', 'A', { dateClosed: '2026-06-10' }),
      // one paddock, three strip windows of the same event: area counts once at full size
      pw('p2a', 'e2', 'B', { dateOpened: '2026-06-05', areaPct: 30 }),
      pw('p2b', 'e2', 'B', { dateOpened: '2026-06-05', areaPct: 30 }),
      pw('p2c', 'e2', 'B', { dateOpened: '2026-06-05', areaPct: 40 }),
    ],
    locations: LOCS,
    priceRows,
  });
}

describe('home-npk tile totals', () => {
  it('kg equals Σ eventNpkToDate over the events; a paddock with three strip windows adds its full area once', () => {
    const ctx = twoEvents();
    const sum = ctx.events.map(e => eventNpkToDate(e, ctx, { today: TODAY, crossKeep: ctx.crossKeep }));
    const tile = homeNpkTotals(ctx.events, ctx);
    expect(tile.n).toBeCloseTo(sum[0].nKg + sum[1].nKg, 9);
    expect(tile.p).toBeCloseTo(sum[0].pKg + sum[1].pKg, 9);
    expect(tile.k).toBeCloseTo(sum[0].kKg + sum[1].kKg, 9);
    expect(tile.n).toBeGreaterThan(0);
    expect(tile.totalHa).toBeCloseTo(4 + 2, 9); // A once + B once (not 3 × 2)
  });

  it('a paddock with no area adds 0 ha and the other paddocks still count', () => {
    const ctx = pureCtx({
      events: [E1],
      groups: [{ id: 'g1', gwId: 'gw1', eventId: 'e1', head: 10, kg: 500, joined: '2026-06-01', left: '2026-06-10' }],
      paddockWindows: [pw('p1', 'e1', 'A', { dateClosed: '2026-06-10' }), pw('p2', 'e1', 'X', { dateClosed: '2026-06-10' })],
      locations: LOCS,
    });
    expect(homeNpkTotals(ctx.events, ctx).totalHa).toBeCloseTo(4, 9);
  });
});

describe('home-npk dollar value (Tim Q1 A: newest price row)', () => {
  const old = { id: 'r1', farmId: 'f', effectiveDate: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', nPricePerKg: 1, pPricePerKg: 1, kPricePerKg: 1 };
  const newest = { id: 'r2', farmId: 'f', effectiveDate: '2026-06-01', createdAt: '2026-06-01T00:00:00Z', nPricePerKg: 3, pPricePerKg: 4, kPricePerKg: 5 };

  it('uses the newest row when two exist, in either row order', () => {
    for (const rows of [[old, newest], [newest, old]]) {
      const ctx = twoEvents(rows);
      const tile = homeNpkTotals(ctx.events, ctx);
      expect(tile.value).toBeCloseTo(tile.n * 3 + tile.p * 4 + tile.k * 5, 6);
      expect(homeNpkValue({ nKg: 1, pKg: 1, kKg: 1 }, ctx)).toBeCloseTo(12, 9);
    }
  });

  it('is 0 on the tile and null on the cards without a price row', () => {
    const ctx = twoEvents([]);
    expect(homeNpkTotals(ctx.events, ctx).value).toBe(0);
    expect(homeNpkValue({ nKg: 1, pKg: 1, kKg: 1 }, ctx)).toBeNull();
  });

  it('is 0 on the tile when no paddock has area, even with a price', () => {
    const ctx = pureCtx({
      events: [E1],
      groups: [{ id: 'g1', gwId: 'gw1', eventId: 'e1', head: 10, kg: 500, joined: '2026-06-01', left: '2026-06-10' }],
      paddockWindows: [pw('p1', 'e1', 'X', { dateClosed: '2026-06-10' })],
      locations: LOCS, priceRows: [newest],
    });
    expect(homeNpkTotals(ctx.events, ctx).value).toBe(0);
  });
});

describe('home-npk event card (Tim Q2 A: departed groups count)', () => {
  function withLeaver() {
    return pureCtx({
      events: [{ id: 'e1', dateIn: '2026-06-01', dateOut: null }],
      groups: [
        { id: 'g1', gwId: 'gw1', eventId: 'e1', head: 10, kg: 500, joined: '2026-06-01' },
        { id: 'g2', gwId: 'gw2', eventId: 'e1', head: 4, kg: 400, joined: '2026-06-01', left: '2026-06-05' },
      ],
      paddockWindows: [pw('p1', 'e1', 'A')],
      locations: LOCS,
    });
  }

  it('the switch is null (Q2 A); the Q2 B filter is gw => !gw.dateLeft and is lower', () => {
    expect(EVENT_CARD_WINDOW_FILTER).toBeNull();
    const ctx = withLeaver();
    const ev = ctx.events[0];
    const a = homeEventNpk(ev, ctx, { windowFilter: EVENT_CARD_WINDOW_FILTER });
    const b = homeEventNpk(ev, ctx, { windowFilter: gw => !gw.dateLeft });
    expect(a.nKg).toBeGreaterThan(b.nKg);
    // The departed group's own share is exactly the gap.
    const leaver = homeGroupNpk(ev, ctx.groupWindows[1], ctx);
    expect(a.nKg - b.nKg).toBeCloseTo(leaver.nKg, 9);
    expect(leaver.nKg).toBeGreaterThan(0);
  });

  it('group cards over all windows of an event sum to the event figure (conservation)', () => {
    const ctx = withLeaver();
    const ev = ctx.events[0];
    const whole = homeEventNpk(ev, ctx);
    const parts = ctx.groupWindows.map(gw => homeGroupNpk(ev, gw, ctx));
    expect(parts.reduce((s, x) => s + x.nKg, 0)).toBeCloseTo(whole.nKg, 9);
    expect(parts.reduce((s, x) => s + x.pKg, 0)).toBeCloseTo(whole.pKg, 9);
    expect(parts.reduce((s, x) => s + x.kKg, 0)).toBeCloseTo(whole.kKg, 9);
  });
});

describe('home-npk on the store (location card prints $ only with a price row)', () => {
  const OP = '00000000-0000-0000-0000-000000009a01';
  const FARM = '00000000-0000-0000-0000-000000009b01';
  const LOC = '00000000-0000-0000-0000-000000009c01';
  const EVT = '00000000-0000-0000-0000-000000009d01';
  const GRP = '00000000-0000-0000-0000-000000009e01';
  const CLS = '00000000-0000-0000-0000-000000009f01';
  const put = (store, entity, table, row) => add(store, entity.create(row), entity.validate, entity.toSupabaseShape, table);

  function seed({ prices = [] } = {}) {
    _reset();
    localStorage.clear();
    put('operations', OperationEntity, 'operations', { id: OP, name: 'Op', unitSystem: 'imperial' });
    put('farms', FarmEntity, 'farms', { id: FARM, operationId: OP, name: 'Farm' });
    put('farmSettings', FarmSettingEntity, 'farm_settings', { farmId: FARM, operationId: OP });
    put('locations', LocationEntity, 'locations', { id: LOC, operationId: OP, farmId: FARM, name: 'P', type: 'land', landUse: 'pasture', areaHectares: 4 });
    put('animalClasses', AnimalClassEntity, 'animal_classes', {
      id: CLS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
      defaultWeightKg: 450, dmiPct: 2.5, excretionNRate: 0.34, excretionPRate: 0.092, excretionKRate: 0.24,
    });
    put('events', EventEntity, 'events', { id: EVT, operationId: OP, farmId: FARM, type: 'graze', dateOut: null });
    put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
      id: '00000000-0000-0000-0000-000000009e11', operationId: OP, eventId: EVT, locationId: LOC,
      dateOpened: '2026-06-01', timeOpened: '08:00', areaPct: 100,
    });
    put('groups', GroupEntity, 'groups', { id: GRP, operationId: OP, farmId: FARM, name: 'Herd' });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: '00000000-0000-0000-0000-000000009e21', operationId: OP, eventId: EVT, groupId: GRP,
      dateJoined: '2026-06-01', timeJoined: '08:00', headCount: 5, avgWeightKg: 450,
    });
    for (let i = 0; i < 5; i++) {
      const aid = '00000000-0000-0000-0000-00000009a0' + i;
      put('animals', AnimalEntity, 'animals', { id: aid, operationId: OP, tagNum: 't' + i, active: true, classId: CLS, dateBorn: '2024-01-01', sex: 'F' });
      put('animalGroupMemberships', MembershipEntity, 'animal_group_memberships', { operationId: OP, animalId: aid, groupId: GRP, dateJoined: '2026-06-01', dateLeft: null });
      put('animalWeightRecords', WeightEntity, 'animal_weight_records', { operationId: OP, animalId: aid, recordedAt: '2026-06-01T12:00:00.000Z', weightKg: 450, source: 'manual' });
    }
    for (const p of prices) put('npkPriceHistory', NpkPriceEntity, 'npk_price_history', { farmId: FARM, operationId: OP, ...p });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(TODAY + 'T12:00:00'));
    return () => vi.useRealTimers();
  });

  it('homeNpkCtx reads the store and the event card matches the pure figure', () => {
    seed();
    const ctx = homeNpkCtx({ today: TODAY });
    expect(ctx.events).toHaveLength(1);
    const direct = eventNpkToDate(ctx.events[0], ctx, { today: TODAY, crossKeep: ctx.crossKeep });
    expect(homeEventNpk(ctx.events[0], ctx).nKg).toBeCloseTo(direct.nKg, 9);
    expect(direct.nKg).toBeGreaterThan(0);
  });

  it('the event card counts a departed group (pins index.js EVENT_CARD_WINDOW_FILTER, Tim Q2 A)', () => {
    seed();
    const GRP2 = '00000000-0000-0000-0000-000000009e02';
    put('groups', GroupEntity, 'groups', { id: GRP2, operationId: OP, farmId: FARM, name: 'Leavers' });
    put('eventGroupWindows', GroupWindowEntity, 'event_group_windows', {
      id: '00000000-0000-0000-0000-000000009e22', operationId: OP, eventId: EVT, groupId: GRP2,
      dateJoined: '2026-06-01', timeJoined: '08:00', dateLeft: '2026-06-10', timeLeft: '08:00', headCount: 6, avgWeightKg: 450,
    });
    for (let i = 0; i < 6; i++) {
      const aid = '00000000-0000-0000-0000-00000009b0' + i;
      put('animals', AnimalEntity, 'animals', { id: aid, operationId: OP, tagNum: 'l' + i, active: true, classId: CLS, dateBorn: '2024-01-01', sex: 'F' });
      put('animalGroupMemberships', MembershipEntity, 'animal_group_memberships', { operationId: OP, animalId: aid, groupId: GRP2, dateJoined: '2026-06-01', dateLeft: '2026-06-10' });
      put('animalWeightRecords', WeightEntity, 'animal_weight_records', { operationId: OP, animalId: aid, recordedAt: '2026-06-01T12:00:00.000Z', weightKg: 450, source: 'manual' });
    }
    const ctx = homeNpkCtx({ today: TODAY });
    const ev = ctx.events[0];
    const all = homeEventNpk(ev, ctx);
    const stayers = homeEventNpk(ev, ctx, { windowFilter: gw => !gw.dateLeft });
    const fmt = (kg) => formatMeasure(kg, 'npk', { unitSystem: 'imperial', unitInHeader: true });
    expect(fmt(all.nKg)).not.toBe(fmt(stayers.nKg));
    const line = buildLocationCard(getAll('events')[0], OP, FARM, 'imperial')
      .querySelector('[data-testid="dashboard-loc-npk-' + EVT + '"]').textContent;
    expect(line).toContain('N' + fmt(all.nKg) + ' / P' + fmt(all.pKg) + ' / K' + fmt(all.kKg));
  });

  it('homeNpkCtx is built once per render pass and today; outside a pass each call is fresh', () => {
    seed();
    const [a, b, c] = inMetricsPass(() => [homeNpkCtx({ today: TODAY }), homeNpkCtx({ today: TODAY }), homeNpkCtx({ today: '2026-06-21' })]);
    expect(a).toBe(b);
    expect(c).not.toBe(a);
    expect(homeNpkCtx({ today: TODAY })).not.toBe(homeNpkCtx({ today: TODAY }));
    const d = inMetricsPass(() => homeNpkCtx({ today: TODAY }));
    expect(d).not.toBe(a);
  });

  it('the card line has no $ without a price row, and the newest row prices it with one', () => {
    seed();
    const none = buildLocationCard(getAll('events')[0], OP, FARM, 'imperial')
      .querySelector('[data-testid="dashboard-loc-npk-' + EVT + '"]').textContent;
    expect(none).toMatch(/^NPK \(elemental\): N/);
    expect(none).not.toMatch(/\$/);
    seed({ prices: [
      { effectiveDate: '2026-01-01', nPricePerKg: 1, pPricePerKg: 1, kPricePerKg: 1 },
      { effectiveDate: '2026-06-01', nPricePerKg: 2, pPricePerKg: 2, kPricePerKg: 2 },
    ] });
    const ctx = homeNpkCtx({ today: TODAY });
    const r = homeEventNpk(ctx.events[0], ctx);
    const want = (r.nKg + r.pKg + r.kKg) * 2;
    const line = buildLocationCard(getAll('events')[0], OP, FARM, 'imperial')
      .querySelector('[data-testid="dashboard-loc-npk-' + EVT + '"]').textContent;
    expect(line).toContain('$' + want.toFixed(2) + ' value');
  });
});
