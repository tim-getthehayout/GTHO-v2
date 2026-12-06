/** @file #655 (OI-0295) Part 1 on the real Home card: J3-3 fixture (event 68bc35e1)
 * viewed on Dec 4 and Dec 6, R6 zero-days line, Home/Event Detail parity.
 * Design brief: session_briefs/FEED_BARS_MEASURED_CONSUMPTION_2026-12-06.md
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { _reset, add, getById } from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import en from '../../../src/i18n/locales/en.json';
import '../../../src/calcs/core.js';
import '../../../src/calcs/feed-forage.js';
import { getCalcByName } from '../../../src/utils/calc-registry.js';
import { buildLocationCard } from '../../../src/features/dashboard/index.js';
import { computeDmi8Days } from '../../../src/features/events/dmi-chart-context.js';
import { renderDmiChart } from '../../../src/ui/dmi-chart.js';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as LocationEntity from '../../../src/entities/location.js';
import * as AnimalClassEntity from '../../../src/entities/animal-class.js';
import * as AnimalEntity from '../../../src/entities/animal.js';
import * as MembershipEntity from '../../../src/entities/animal-group-membership.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindowEntity from '../../../src/entities/event-paddock-window.js';
import * as GroupWindowEntity from '../../../src/entities/event-group-window.js';
import * as FeedTypeEntity from '../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../src/entities/batch.js';
import * as FeedEntryEntity from '../../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../../src/entities/event-feed-check-item.js';

const OP = '00000000-0000-0000-0000-0000000000aa';
const FARM = '00000000-0000-0000-0000-0000000000bb';
const CLASS = '00000000-0000-0000-0000-0000000000cd';
const LOC = '00000000-0000-0000-0000-0000000000d1';
const EVT = '00000000-0000-0000-0000-0000000000e1';
const PW = '00000000-0000-0000-0000-0000000000f1';
const GROUP = '00000000-0000-0000-0000-000000000101';
const GW = '00000000-0000-0000-0000-000000000102';
const FT = '00000000-0000-0000-0000-000000000111';
const BATCH = '00000000-0000-0000-0000-000000000112';

const LB = 2.20462262185;

function seedJ33({ withFeed = true } = {}) {
  _reset();
  setLocale('en', en);
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('animalClasses', AnimalClassEntity.create({
    id: CLASS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
    dmiPct: 2.5, defaultWeightKg: 395.2,
  }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  add('locations', LocationEntity.create({
    id: LOC, operationId: OP, farmId: FARM, name: 'J3 - 3',
    type: 'land', landUse: 'pasture', areaHectares: 1.2,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('groups', GroupEntity.create({ id: GROUP, operationId: OP, name: 'Herd' }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  for (let i = 0; i < 50; i++) {
    const id = `00000000-0000-0000-0000-00000000${String(1000 + i)}`;
    add('animals', AnimalEntity.create({
      id, operationId: OP, classId: CLASS, sex: 'female', active: true,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalGroupMemberships', MembershipEntity.create({
      operationId: OP, animalId: id, groupId: GROUP, dateJoined: '2026-12-01',
    }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
  }
  add('events', EventEntity.create({ id: EVT, operationId: OP, farmId: FARM }),
    EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id: PW, operationId: OP, eventId: EVT, locationId: LOC,
    dateOpened: '2026-12-01', timeOpened: '10:30', areaPct: 100, noPasture: true,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  add('eventGroupWindows', GroupWindowEntity.create({
    id: GW, operationId: OP, eventId: EVT, groupId: GROUP,
    dateJoined: '2026-12-01', timeJoined: '10:30', headCount: 50, avgWeightKg: 395.2,
  }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
  if (!withFeed) return;
  add('feedTypes', FeedTypeEntity.create({
    id: FT, operationId: OP, name: 'Round bale', category: 'forage', unit: 'bale', dmPct: 90,
  }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({
    id: BATCH, operationId: OP, feedTypeId: FT, name: 'Grass Hay',
    unit: 'bale', quantity: 40, remaining: 0, weightPerUnitKg: 272.16, dmPct: 90, costPerUnit: 56,
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  const delivery = (quantity, date, time) => add('eventFeedEntries', FeedEntryEntity.create({
    operationId: OP, eventId: EVT, batchId: BATCH, locationId: LOC, date, time, quantity, entryType: 'delivery',
  }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
  delivery(16, '2026-12-01', '10:45');
  delivery(1, '2026-12-04', '15:00');
  const check = (date, time, remainingQuantity) => {
    const c = FeedCheckEntity.create({ operationId: OP, eventId: EVT, date, time, isCloseReading: false });
    add('eventFeedChecks', c, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    add('eventFeedCheckItems', FeedCheckItemEntity.create({
      operationId: OP, feedCheckId: c.id, batchId: BATCH, locationId: LOC, remainingQuantity,
    }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
  };
  check('2026-12-03', '15:52', 8.1);
  check('2026-12-04', '14:19', 4.64);
}

function card() {
  return buildLocationCard(getById('events', EVT), OP, FARM, 'imperial');
}
const bar = (root, date) => root.querySelector(`[data-dmi-date="${date}"]`);
const label = (root, date) => bar(root, date).children[0].textContent;

describe('#655 J3-3 on the Home card', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('viewed on Dec 4: Dec 2 / Dec 3 read 1,928 / 1,951 lb (not 1,089), Dec 4 reads 1,089 (est.) (acceptance 1)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = card();
    expect(label(el, '2026-12-02')).toBe('1,928');
    expect(label(el, '2026-12-03')).toBe('1,951');
    expect(label(el, '2026-12-04')).toBe('1,089');
    expect(bar(el, '2026-12-02').textContent).toContain('Actual');
    expect(bar(el, '2026-12-03').textContent).toContain('Actual');
    expect(bar(el, '2026-12-04').textContent).toContain('(est.) · Forecast');
    expect(bar(el, '2026-12-02').dataset.dmiMeasured).toBe('true');
    expect(bar(el, '2026-12-04').dataset.dmiMeasured).toBe('false');
    // Hay above the 1,089 target: neutral line, not a bigger label.
    const over2 = bar(el, '2026-12-02').querySelector('[data-testid="dmi-chart-over-target"]');
    expect(over2.textContent).toMatch(/^\+83[89] over target$/); // 1,928 - 1,089, rounded from kg
    expect(bar(el, '2026-12-02').title).toMatch(/^Measured from feed checks: hay 1,928 lb · target 1,089 lb$/);
    expect(bar(el, '2026-12-04').title).toBe('Calculated estimate: 1,089 lb (no feed check covers this day yet)');
    // No bar is taller than its number: heights are proportional to the labels.
    const heightOf = (date) => [...bar(el, date).children]
      .find((c) => c.style?.flexDirection === 'column').children;
    const total = (date) => [...heightOf(date)].reduce((s, c) => s + Number.parseFloat(c.style.height), 0);
    expect(total('2026-12-03')).toBeCloseTo(80, 6); // compact scale: tallest = 1,951 fills the 80px bar
    expect(total('2026-12-02')).toBeCloseTo(80 * 1928 / 1951, 1);
    expect(total('2026-12-04')).toBeCloseTo(80 * 1089 / 1951, 1);
  });

  it('Home and Event Detail show identical labels for the same event and date (acceptance 10)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const home = card();
    const days = computeDmi8Days(getById('events', EVT), getCalcByName('DMI-8'), { today: '2026-12-04' });
    const detail = renderDmiChart(days, 'imperial', {});
    for (const date of ['2026-12-02', '2026-12-03', '2026-12-04']) {
      expect(bar(detail, date).textContent).toBe(bar(home, date).textContent);
      expect(bar(detail, date).title).toBe(bar(home, date).title);
    }
  });

  it('viewed on Dec 6: three estimate bars, today keeps "+223 deficit", R6 zero line shown (acceptance 2)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 6, 15, 0));
    const el = card();
    for (const date of ['2026-12-04', '2026-12-05', '2026-12-06']) {
      expect(bar(el, date).dataset.dmiMeasured).toBe('false');
      expect(bar(el, date).textContent).toContain('(est.) · Forecast');
      expect(bar(el, date).textContent).not.toContain('Actual');
      expect(label(el, date)).toBe('1,089');
    }
    expect(bar(el, '2026-12-06').textContent).toMatch(/\+22[23] deficit/);
    const line = el.querySelector(`[data-testid="dashboard-feed-depleted-${EVT}"]`);
    expect(line).not.toBeNull();
    expect(line.textContent).toContain('Stored feed projected out · ~0.00 days after today');
    expect(line.textContent).toContain('end-of-today daily-model estimate');
    // Amber, not the green capacity colour.
    expect(line.querySelector('.event-feed-remaining-line').style.color).toContain('amber');
    // Not the capacity line (that gate stays closed) and not the confinement line.
    expect(el.querySelector(`[data-testid="dashboard-capacity-${EVT}"]`)).toBeNull();
  });
});

describe('#655 R6 zero-days line gating (acceptance 11)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('absent while days remain (Dec 4 evening, stored feed left)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = card();
    expect(bar(el, '2026-12-04')).not.toBeNull(); // the card really rendered the chart
    expect(el.querySelector(`[data-testid="dashboard-feed-depleted-${EVT}"]`)).toBeNull();
    expect(el.textContent).not.toContain('Stored feed projected out');
  });

  it('absent when the event has no stored feed', () => {
    seedJ33({ withFeed: false });
    vi.setSystemTime(new Date(2026, 11, 6, 15, 0));
    const el = card();
    expect(bar(el, '2026-12-06')).not.toBeNull();
    expect(el.querySelector(`[data-testid="dashboard-feed-depleted-${EVT}"]`)).toBeNull();
    expect(el.textContent).not.toContain('Stored feed projected out');
  });
});

describe('#655 units (acceptance 9)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('metric farm: bar label, hay line and hover are in kg', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = buildLocationCard(getById('events', EVT), OP, FARM, 'metric');
    const kg = (lb) => Math.round(lb / LB);
    expect(Number(label(el, '2026-12-02').replace(/,/g, ''))).toBeGreaterThan(800); // ≈ 875 kg, not 1,928
    expect(Number(label(el, '2026-12-02').replace(/,/g, ''))).toBeLessThan(kg(1928) + 2);
    expect(bar(el, '2026-12-02').title).toContain(' kg');
    expect(bar(el, '2026-12-02').title).not.toContain(' lb');
  });
});
