/** @file #621 — Home card honours no_pasture in forage aggregate and pre-graze callers. */
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { _reset, add, getById } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { pickPreGraze, aggregateOpenPaddockForage } from '../../src/calcs/feed-forage.js';
import { buildLocationCard } from '../../src/features/dashboard/index.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as ForageTypeEntity from '../../src/entities/forage-type.js';
import * as AnimalClassEntity from '../../src/entities/animal-class.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import * as GroupWindowEntity from '../../src/entities/event-group-window.js';
import * as FeedTypeEntity from '../../src/entities/feed-type.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as FeedEntryEntity from '../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../src/entities/event-feed-check-item.js';
import * as PaddockObsEntity from '../../src/entities/paddock-observation.js';

const OP = '00000000-0000-4621-8000-0000000000aa';
const FARM = '00000000-0000-4621-8000-0000000000bb';
const FORAGE = '00000000-0000-4621-8000-0000000000cc';
const CLASS = '00000000-0000-4621-8000-0000000000cd';
const LOC = '00000000-0000-4621-8000-0000000000d1';
const LOC_G = '00000000-0000-4621-8000-0000000000d2';
const EVT = '00000000-0000-4621-8000-0000000000e1';
const PRIOR = '00000000-0000-4621-8000-0000000000e2';
const PW = '00000000-0000-4621-8000-0000000000f1';
const PW_PRIOR = '00000000-0000-4621-8000-0000000000f2';
const PW_G = '00000000-0000-4621-8000-0000000000f3';
const GROUP = '00000000-0000-4621-8000-000000000101';
const GW = '00000000-0000-4621-8000-000000000102';
const ANIMAL = '00000000-0000-4621-8000-000000000201';
const FT = '00000000-0000-4621-8000-000000000111';
const BATCH = '00000000-0000-4621-8000-000000000112';

function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00`);
  d.setDate(d.getDate() + n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dates() {
  const today = getLocalTodayStr();
  return { today, dateIn: addDays(today, -3), checkDate: addDays(today, -1) };
}

function seedShell({ secondLoc = false } = {}) {
  _reset();
  setLocale('en', en);
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('forageTypes', ForageTypeEntity.create({
    id: FORAGE, operationId: OP, name: 'Mixed',
    dmKgPerCmPerHa: 110, minResidualHeightCm: 5, utilizationPct: 100,
  }), ForageTypeEntity.validate, ForageTypeEntity.toSupabaseShape, 'forage_types');
  add('animalClasses', AnimalClassEntity.create({
    id: CLASS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
    dmiPct: 2.5, defaultWeightKg: 500,
  }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  add('groups', GroupEntity.create({ id: GROUP, operationId: OP, name: 'Herd' }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  const { dateIn } = dates();
  // headCount on the group window is 20; seed 20 members so the card's
  // head and hay-eaten % stay consistent (1 member / 20 head showed 11346%).
  for (let i = 0; i < 20; i += 1) {
    const id = `00000000-0000-4621-8000-000000000${String(201 + i).padStart(3, '0')}`;
    add('animals', AnimalEntity.create({
      id, operationId: OP, classId: CLASS, sex: 'female', active: true,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalGroupMemberships', MembershipEntity.create({
      operationId: OP, animalId: id, groupId: GROUP, dateJoined: dateIn,
    }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
  }
  add('locations', LocationEntity.create({
    id: LOC, operationId: OP, farmId: FARM, name: 'J3-3',
    type: 'land', landUse: 'pasture', areaHectares: 4, forageTypeId: FORAGE,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  if (secondLoc) {
    add('locations', LocationEntity.create({
      id: LOC_G, operationId: OP, farmId: FARM, name: 'J3-G',
      type: 'land', landUse: 'pasture', areaHectares: 4, forageTypeId: FORAGE,
    }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  }
  add('feedTypes', FeedTypeEntity.create({
    id: FT, operationId: OP, name: 'Round bale', category: 'forage', unit: 'bale', dmPct: 80,
  }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({
    id: BATCH, operationId: OP, feedTypeId: FT, name: 'Grass Hay',
    unit: 'bale', quantity: 16, remaining: 0, weightPerUnitKg: 500, dmPct: 80, costPerUnit: 40,
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
}

function seedEvent({
  noPasture = true, includeGrazing = false, includeOwnGrazeObs = false,
  quantity = 16, remainingQuantity = 8.1,
} = {}) {
  const { dateIn, checkDate } = dates();
  add('events', EventEntity.create({ id: EVT, operationId: OP, farmId: FARM }),
    EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id: PW, operationId: OP, eventId: EVT, locationId: LOC,
    dateOpened: dateIn, timeOpened: '10:30', areaPct: 100, noPasture,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  if (includeGrazing) {
    add('eventPaddockWindows', PaddockWindowEntity.create({
      id: PW_G, operationId: OP, eventId: EVT, locationId: LOC_G,
      dateOpened: dateIn, timeOpened: '10:30', areaPct: 100, noPasture: false,
    }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
    add('paddockObservations', PaddockObsEntity.create({
      operationId: OP, locationId: LOC_G, type: 'open', source: 'event', sourceId: PW_G,
      observedAt: `${dateIn}T10:30:00Z`, createdAt: `${dateIn}T10:30:00Z`,
      forageHeightCm: 25, forageCoverPct: 80,
    }), PaddockObsEntity.validate, PaddockObsEntity.toSupabaseShape, 'paddock_observations');
  }
  if (includeOwnGrazeObs) {
    add('paddockObservations', PaddockObsEntity.create({
      operationId: OP, locationId: LOC, type: 'open', source: 'event', sourceId: PW,
      observedAt: `${dateIn}T10:30:00Z`, createdAt: `${dateIn}T10:30:00Z`,
      forageHeightCm: 25, forageCoverPct: 80,
    }), PaddockObsEntity.validate, PaddockObsEntity.toSupabaseShape, 'paddock_observations');
  }
  add('eventGroupWindows', GroupWindowEntity.create({
    id: GW, operationId: OP, eventId: EVT, groupId: GROUP,
    dateJoined: dateIn, timeJoined: '10:30', headCount: 20, avgWeightKg: 500,
  }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
  add('eventFeedEntries', FeedEntryEntity.create({
    operationId: OP, eventId: EVT, batchId: BATCH, locationId: LOC,
    date: dateIn, time: '10:45', quantity, entryType: 'delivery',
  }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
  add('eventFeedChecks', FeedCheckEntity.create({
    id: '00000000-0000-4621-8000-0000000000c1',
    operationId: OP, eventId: EVT, date: checkDate, time: '15:52',
  }), FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
  add('eventFeedCheckItems', FeedCheckItemEntity.create({
    operationId: OP, feedCheckId: '00000000-0000-4621-8000-0000000000c1',
    locationId: LOC, batchId: BATCH, remainingQuantity,
  }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
}

function seedStalePriorObs() {
  const { dateIn } = dates();
  const priorOpen = addDays(dateIn, -8);
  add('events', EventEntity.create({ id: PRIOR, operationId: OP, farmId: FARM }),
    EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id: PW_PRIOR, operationId: OP, eventId: PRIOR, locationId: LOC,
    dateOpened: priorOpen, dateClosed: dateIn, timeOpened: '08:00', areaPct: 100,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  add('paddockObservations', PaddockObsEntity.create({
    operationId: OP, locationId: LOC, type: 'open', source: 'event', sourceId: PW_PRIOR,
    observedAt: `${priorOpen}T12:00:00Z`, createdAt: `${priorOpen}T12:00:00Z`,
    forageHeightCm: 20.3, forageCoverPct: 90,
  }), PaddockObsEntity.validate, PaddockObsEntity.toSupabaseShape, 'paddock_observations');
}

const staleObs = {
  locationId: LOC, type: 'open', source: 'event', sourceId: PW_PRIOR,
  forageHeightCm: 20.3, forageCoverPct: 90, createdAt: '2026-11-23T12:00:00Z',
};

describe('#621 aggregateOpenPaddockForage and pickPreGraze', () => {
  let for1Fn;
  beforeAll(() => { for1Fn = getCalcByName('FOR-1').fn; });

  const locations = { [LOC]: { areaHa: 4, type: 'land' }, [LOC_G]: { areaHa: 4, type: 'land' } };
  const forageTypes = {
    [LOC]: { dmKgPerCmPerHa: 110, minResidualHeightCm: 5 },
    [LOC_G]: { dmKgPerCmPerHa: 110, minResidualHeightCm: 5 },
  };

  it('a no_pasture window contributes 0 forage and does not borrow a prior pre-graze', () => {
    const pw = { id: PW, locationId: LOC, areaPct: 100, noPasture: true };
    expect(pickPreGraze(pw, [staleObs])).toBeNull();
    const agg = aggregateOpenPaddockForage([pw], {
      observations: [staleObs], locations, forageTypes, for1Fn,
    });
    expect(agg.availableDmKg).toBe(0);
    expect(agg.heightCm).toBeNull();
    expect(agg.landOpenCount).toBe(0);
    expect(agg.missingPreGraze).toBe(0);
    expect(agg.withUsablePreGraze).toBe(0);
  });

  it('honours snake_case no_pasture on the window', () => {
    const pw = { id: PW, locationId: LOC, areaPct: 100, no_pasture: true };
    expect(pickPreGraze(pw, [staleObs])).toBeNull();
    const agg = aggregateOpenPaddockForage([pw], {
      observations: [staleObs], locations, forageTypes, for1Fn,
    });
    expect(agg.availableDmKg).toBe(0);
    expect(agg.landOpenCount).toBe(0);
  });

  it('mixed events keep pasture from the grazing window only', () => {
    const flagged = { id: PW, locationId: LOC, areaPct: 100, noPasture: true };
    const grazing = { id: PW_G, locationId: LOC_G, areaPct: 100, noPasture: false };
    const grazingObs = {
      locationId: LOC_G, type: 'open', source: 'event', sourceId: PW_G,
      forageHeightCm: 25, forageCoverPct: 80, createdAt: '2026-12-01T10:30:00Z',
    };
    const mixed = aggregateOpenPaddockForage([flagged, grazing], {
      observations: [staleObs, grazingObs], locations, forageTypes, for1Fn,
    });
    const onlyGrazing = aggregateOpenPaddockForage([grazing], {
      observations: [grazingObs], locations, forageTypes, for1Fn,
    });
    expect(mixed.availableDmKg).toBeCloseTo(onlyGrazing.availableDmKg, 8);
    expect(mixed.heightCm).toBeCloseTo(onlyGrazing.heightCm, 8);
    expect(mixed.landOpenCount).toBe(1);
    expect(mixed.availableDmKg).toBeGreaterThan(0);
  });
});

function pastureDmLbFromCard(text) {
  const m = text.match(/Pasture:\s*([\d,]+)\s*lb\s*DM/);
  expect(m).toBeTruthy();
  return Number(m[1].replace(/,/g, ''));
}

describe('#621 Home card (buildLocationCard)', () => {
  beforeEach(() => {
    setLocale('en', en);
  });

  it('J3-3 shape: 100% stored, 0 est. pasture, no pre-graze prompt', () => {
    seedShell();
    seedStalePriorObs();
    seedEvent({ noPasture: true });
    const card = buildLocationCard(getById('events', EVT), OP, FARM, 'imperial');
    const text = card.textContent;
    // Last-check yesterday: the card shows the OI-0280 actual line, not the
    // forecast "% stored · % est. pasture" line. kind=stored is 100% stored;
    // the breakdown's Pasture: 0 is 0 est. pasture.
    const dmi = card.querySelector(`[data-testid="dashboard-loc-dmi-${EVT}"]`);
    expect(dmi).toBeTruthy();
    expect(dmi.getAttribute('data-dmi-actual')).toBe('stored');
    expect(card.querySelector(`[data-testid="dashboard-loc-dmi-actual-pasture-${EVT}"]`)).toBeNull();
    expect(text).toMatch(/Pasture:\s*0\s*lb\s*DM/);
    expect(text).toMatch(/Stored feed:/);
    expect(text).not.toMatch(/Add pre-graze/i);
    expect(text).not.toMatch(/forage height/i);
    expect(card.querySelector(`[data-testid="dashboard-capacity-hint-${EVT}"]`)).toBeNull();
    // Stale 20.3 cm is about 8.0 in — must not appear as a height prompt.
    expect(text).not.toMatch(/20\.3/);
    expect(text).not.toMatch(/8\.0\s*in/);
    // 20 members match headCount 20; the 1-member fixture showed "hay eaten 11346%".
    expect(text).not.toMatch(/11346\s*%/);
    const eaten = text.match(/hay eaten\s+([\d,]+)\s*%/i);
    if (eaten) {
      const pct = Number(eaten[1].replace(/,/g, ''));
      expect(pct).toBeGreaterThan(0);
      expect(pct).toBeLessThan(2000);
    }
  });

  it('mixed grazing + no_pasture: pasture % comes from the grazing window only', () => {
    seedShell({ secondLoc: true });
    seedStalePriorObs();
    // 1 bale in, 0.9 left: stored eaten is under period demand, so leftover
    // DMI is est. pasture — only if the grazing window's FOR-1 is counted.
    seedEvent({ noPasture: true, includeGrazing: true, quantity: 1, remainingQuantity: 0.9 });
    const mixedCard = buildLocationCard(getById('events', EVT), OP, FARM, 'imperial');
    const mixedText = mixedCard.textContent;
    const mixedPasture = pastureDmLbFromCard(mixedText);
    expect(mixedPasture).toBeGreaterThan(0);
    // Same last-check-yesterday shape: actual line, not the forecast % split.
    expect(mixedCard.querySelector(`[data-testid="dashboard-loc-dmi-${EVT}"]`)
      ?.getAttribute('data-dmi-actual')).not.toBe('stored');

    // Grazing-only: drop the flagged window; only PW_G is open. Same hay mass
    // so the DMI-4 pasture remainder is comparable.
    const onlyGrazingSeed = () => {
      _reset();
      seedShell({ secondLoc: true });
      const { dateIn, checkDate } = dates();
      add('events', EventEntity.create({ id: EVT, operationId: OP, farmId: FARM }),
        EventEntity.validate, EventEntity.toSupabaseShape, 'events');
      add('eventPaddockWindows', PaddockWindowEntity.create({
        id: PW_G, operationId: OP, eventId: EVT, locationId: LOC_G,
        dateOpened: dateIn, timeOpened: '10:30', areaPct: 100, noPasture: false,
      }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
      add('paddockObservations', PaddockObsEntity.create({
        operationId: OP, locationId: LOC_G, type: 'open', source: 'event', sourceId: PW_G,
        observedAt: `${dateIn}T10:30:00Z`, createdAt: `${dateIn}T10:30:00Z`,
        forageHeightCm: 25, forageCoverPct: 80,
      }), PaddockObsEntity.validate, PaddockObsEntity.toSupabaseShape, 'paddock_observations');
      add('eventGroupWindows', GroupWindowEntity.create({
        id: GW, operationId: OP, eventId: EVT, groupId: GROUP,
        dateJoined: dateIn, timeJoined: '10:30', headCount: 20, avgWeightKg: 500,
      }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
      add('eventFeedEntries', FeedEntryEntity.create({
        operationId: OP, eventId: EVT, batchId: BATCH, locationId: LOC_G,
        date: dateIn, time: '10:45', quantity: 1, entryType: 'delivery',
      }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
      add('eventFeedChecks', FeedCheckEntity.create({
        id: '00000000-0000-4621-8000-0000000000c1',
        operationId: OP, eventId: EVT, date: checkDate, time: '15:52',
      }), FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
      add('eventFeedCheckItems', FeedCheckItemEntity.create({
        operationId: OP, feedCheckId: '00000000-0000-4621-8000-0000000000c1',
        locationId: LOC_G, batchId: BATCH, remainingQuantity: 0.9,
      }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
    };
    onlyGrazingSeed();
    const grazingText = buildLocationCard(getById('events', EVT), OP, FARM, 'imperial').textContent;
    const grazingPasture = pastureDmLbFromCard(grazingText);
    expect(grazingPasture).toBeGreaterThan(0);
    expect(mixedPasture).toBe(grazingPasture);
  });
});
