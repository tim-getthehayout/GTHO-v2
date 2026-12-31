/** @file #574 / OI-0286 — Move wizard may pick the paddock the closing event already holds.
 *
 * Brief: session_briefs/MOVE_INTO_OWN_PADDOCK_2026-12-02.md (§9 acceptance tests 1-17).
 * Real wizard in jsdom, schema-59 pool path, synthetic ids only, no SQL.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../../../src/features/map/picker.js', () => ({
  openLocationMapPicker: vi.fn(),
  closeMapPicker: vi.fn(),
  mapPickButton: vi.fn(),
}));

import { _reset, add, getAll, getById, update } from '../../../src/data/store.js';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as FarmSettingEntity from '../../../src/entities/farm-setting.js';
import * as LocationEntity from '../../../src/entities/location.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as PaddockWindowEntity from '../../../src/entities/event-paddock-window.js';
import * as GroupEntity from '../../../src/entities/group.js';
import * as GroupWindowEntity from '../../../src/entities/event-group-window.js';
import * as AnimalEntity from '../../../src/entities/animal.js';
import * as MembershipEntity from '../../../src/entities/animal-group-membership.js';
import * as FeedTypeEntity from '../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../src/entities/batch.js';
import * as FeedEntryEntity from '../../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../../src/entities/event-feed-check-item.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import { openLocationMapPicker } from '../../../src/features/map/picker.js';
import { openMoveWizard } from '../../../src/features/events/move-wizard.js';
import {
  openPaddockWindows, locationIdsInUse, selfOwnedMoveLocationIds, deriveMoveWizardMode,
} from '../../../src/features/events/open-cohort.js';
import { renderLocationPicker } from '../../../src/features/events/index.js';
import { poolWritesEnabled, liveFeedPools, writePoolTransfer } from '../../../src/features/feed/pool-ledger.js';
import { storedFedByDate, sumFed } from '../../../src/calcs/stored-forage-cost.js';
import { isSyntheticCarryoverEntry } from '../../../src/calcs/f1-close-allocation.js';
import * as GroupWindowModule from '../../../src/entities/event-group-window.js';
import * as AnimalClassEntity from '../../../src/entities/animal-class.js';
import * as AnimalWeightEntity from '../../../src/entities/animal-weight-record.js';
import '../../../src/calcs/core.js';
import '../../../src/calcs/advanced.js';
import { computeLocationMetrics, eventAllocationForMetrics } from '../../../src/features/events/rotation-calendar/location-metrics.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');

const OP = '00000000-0000-0000-0000-000005740001';
const FARM = '00000000-0000-0000-0000-000005740002';
const FARM2 = '00000000-0000-0000-0000-000005740003';
const J33 = '00000000-0000-0000-0000-000005740011';
const J31 = '00000000-0000-0000-0000-000005740012';
const J34 = '00000000-0000-0000-0000-000005740013';
const CONF = '00000000-0000-0000-0000-000005740014';
const STORE = '00000000-0000-0000-0000-000005740015';
const ARCH = '00000000-0000-0000-0000-000005740016';
const FAR = '00000000-0000-0000-0000-000005740017';
const SRC = '00000000-0000-0000-0000-000005740021';
const OTHER_EVT = '00000000-0000-0000-0000-000005740022';
const COHORT = '00000000-0000-0000-0000-000005740031';
const G1 = '00000000-0000-0000-0000-000005740041';
const G2 = '00000000-0000-0000-0000-000005740042';
const GW1 = '00000000-0000-0000-0000-000005740051';
const GW2 = '00000000-0000-0000-0000-000005740052';
const FEED_TYPE = '00000000-0000-0000-0000-000005740061';
const BATCH = '00000000-0000-0000-0000-000005740062';
const DATE_OUT = '2026-12-02';
const TIME_OUT = '14:30';

const sourceEvent = () => ({ id: SRC, dateIn: '2026-11-23', dateOut: null });

beforeAll(() => setLocale('en', enLocale));

function addLoc(id, name, extra = {}) {
  add('locations', LocationEntity.create({
    id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4, ...extra,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
}

function addPw(id, eventId, locationId, extra = {}) {
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id, operationId: OP, eventId, locationId, dateOpened: '2026-11-23', areaPct: 100, ...extra,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
}

function addGroup(groupId, gwId, animalId, eventId = SRC) {
  add('groups', GroupEntity.create({ id: groupId, operationId: OP, farmId: FARM, name: `Group ${groupId.slice(-2)}` }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  add('eventGroupWindows', GroupWindowEntity.create({
    id: gwId, operationId: OP, eventId, groupId, dateJoined: '2026-11-23', headCount: 10, avgWeightKg: 450,
  }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
  add('animals', AnimalEntity.create({
    id: animalId, operationId: OP, tagNum: `T${animalId.slice(-2)}`, active: true, dateBorn: '2024-01-01', sex: 'F',
  }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
  add('animalGroupMemberships', MembershipEntity.create({
    operationId: OP, animalId, groupId, dateJoined: '2026-11-23', dateLeft: null,
  }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
}

const CLASS = '00000000-0000-0000-0000-000005740091';
const END = '2026-12-10';

/** One event, J33 + J31 open together (one cohort), one group. */
function seed({ twoGroups = false, flaggedJ33 = false, onlyJ33 = false } = {}) {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  openLocationMapPicker.mockClear();
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  for (const [id, name] of [[FARM, 'Home'], [FARM2, 'Away']]) {
    add('farms', FarmEntity.create({ id, operationId: OP, name }),
      FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  }
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  addLoc(J33, 'J3-3');
  addLoc(J31, 'J3-1');
  addLoc(J34, 'J3-4');
  addLoc(CONF, 'Corral', { type: 'confinement', landUse: null });
  addLoc(STORE, 'Hay barn', { type: 'storage', landUse: null });
  addLoc(ARCH, 'Old field', { archived: true });
  addLoc(FAR, 'Far field', { farmId: FARM2 });
  add('events', EventEntity.create({
    id: SRC, operationId: OP, farmId: FARM, type: 'graze', dateIn: '2026-11-23', dateOut: null,
  }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  addPw('00000000-0000-0000-0000-000005740071', SRC, J33, { openCohortId: COHORT, noPasture: flaggedJ33 });
  if (!onlyJ33) addPw('00000000-0000-0000-0000-000005740072', SRC, J31, { openCohortId: COHORT });
  addGroup(G1, GW1, '00000000-0000-0000-0000-0000057400a1');
  if (twoGroups) addGroup(G2, GW2, '00000000-0000-0000-0000-0000057400a2');
}

function seedHay({ j33 = 10, j31 = 0 } = {}) {
  add('feedTypes', FeedTypeEntity.create({
    // Neutral name and category: no hay-kind default applies, so the leftover credit stays 0 and the oracles are unchanged.
    id: FEED_TYPE, operationId: OP, name: 'Round bale', category: 'other', unit: 'bale',
  }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({
    id: BATCH, operationId: OP, feedTypeId: FEED_TYPE, name: 'Hay batch',
    quantity: 40, remaining: 10, unit: 'bale', weightPerUnitKg: 500, dmPct: 90,
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  for (const [locationId, quantity] of [[J33, j33], [J31, j31]]) {
    if (!quantity) continue;
    add('eventFeedEntries', FeedEntryEntity.create({
      operationId: OP, eventId: SRC, batchId: BATCH, locationId, date: '2026-11-24', time: '08:00', quantity,
    }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
  }
}

const q = (id) => document.querySelector(`[data-testid="${id}"]`);
const status = () => q('move-wizard-status')?.textContent || '';

function fire(input, value) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Open the wizard and walk to Step 3. `pick` taps picker items; `seedIds` forces a stale/blocked set. */
function driveToStep3({ pick = [], seedIds = null, opts = {} } = {}) {
  const initialFields = seedIds
    ? { destType: 'new', locationIds: seedIds, locationId: seedIds[0], ...(opts.initialFields || {}) }
    : opts.initialFields;
  openMoveWizard(sourceEvent(), OP, FARM, { ...opts, initialFields });
  q('move-wizard-dest-new').click();
  q('move-wizard-step-1-next').click();
  for (const id of pick) q(`location-picker-item-${id}`).click();
  q('move-wizard-step-2-next').click();
}

function setClose(time = TIME_OUT, date = DATE_OUT) {
  fire(q('move-wizard-date-out'), date);
  if (time != null) fire(q('move-wizard-time-out'), time);
}

const save = () => q('move-wizard-save').click();
const residualInput = (loc) => q(`move-wizard-residual-input-${FEED_TYPE}-${loc}`);

function seedDemand() {
  add('animalClasses', AnimalClassEntity.create({
    id: CLASS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
    defaultWeightKg: 453.6, dmiPct: 2.5, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136,
  }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  for (const animal of getAll('animals')) {
    update('animals', animal.id, { classId: CLASS },
      AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalWeightRecords', AnimalWeightEntity.create({
      operationId: OP, animalId: animal.id, weightKg: 453.6, recordedAt: '2026-11-01T00:00:00Z', source: 'manual',
    }), AnimalWeightEntity.validate, AnimalWeightEntity.toSupabaseShape, 'animal_weight_records');
  }
}

function metricsCtx(extra = {}) {
  return {
    windowStart: '2026-11-23',
    windowEnd: END,
    today: END,
    events: getAll('events'),
    paddockWindows: getAll('eventPaddockWindows'),
    groupWindows: getAll('eventGroupWindows'),
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'),
    locations: getAll('locations'),
    observations: getAll('paddockObservations'),
    feedEntries: getAll('eventFeedEntries'),
    feedChecks: getAll('eventFeedChecks'),
    feedCheckItems: getAll('eventFeedCheckItems'),
    batches: getAll('batches'),
    feedTypes: getAll('feedTypes'),
    batchNutritionalProfiles: [],
    ...extra,
  };
}

function j33Totals() {
  const loc = getById('locations', J33);
  const m = computeLocationMetrics(loc, metricsCtx());
  const fed = sumFed(storedFedByDate({
    entries: getAll('eventFeedEntries'),
    batches: getAll('batches'),
    from: '2026-11-23',
    to: END,
    today: END,
  }), '2026-11-23', END);
  return {
    auds: m.auds,
    audsKnown: m.audsKnown,
    pastureDmiKg: m.dmiKg,
    storedDmiKg: m.storedFeedDmiKg,
    nKg: m.nKg,
    pKg: m.pKg,
    kKg: m.kKg,
    hayCost: fed.cost,
    hayDmKg: fed.dmKg,
    countedDays: m.countedDays,
    eventHayOverNeedKg: m.eventHayOverNeedKg,
  };
}

function demandTotals(eventList, ctx) {
  let need = 0;
  let frac = 0;
  let pasture = 0;
  let hay = 0;
  for (const ev of eventList) {
    const alloc = eventAllocationForMetrics(ev, ctx);
    for (const date of alloc.dates) {
      if (date < '2026-11-23' || date > END) continue;
      const day = alloc.byDate.get(date);
      need += day.need || 0;
      frac += day.frac || 0;
      pasture += day.pasture || 0;
      hay += day.hay || 0;
    }
  }
  return { need, frac, pasture, hay };
}




/** Mid-period self-owned move vs one uninterrupted window over [2026-11-23, END].
 * Continuous baseline stays open through END, with the same close-reading of 4
 * remaining at T so hay timing matches the move (6 eaten by T, 4 still there).
 * No extra check on the new event (Design 4:46 AM ET: optional; omit for clarity).
 */
function runMoveTotalsFixture() {
  seed({ onlyJ33: true });
  seedDemand();
  seedHay({ j33: 10 });
  const check = FeedCheckEntity.create({
    operationId: OP, eventId: SRC, date: DATE_OUT, time: TIME_OUT, isCloseReading: true,
  });
  const item = FeedCheckItemEntity.create({
    operationId: OP, feedCheckId: check.id, batchId: BATCH, locationId: J33,
    remainingQuantity: 4,
  });
  const loc = getById('locations', J33);
  const continuousMetrics = computeLocationMetrics(loc, metricsCtx({
    feedChecks: [...getAll('eventFeedChecks'), check],
    feedCheckItems: [...getAll('eventFeedCheckItems'), item],
  }));
  const continuousFed = sumFed(storedFedByDate({
    entries: getAll('eventFeedEntries'), batches: getAll('batches'),
    from: '2026-11-23', to: END, today: END,
  }), '2026-11-23', END);
  const continuous = {
    auds: continuousMetrics.auds,
    pastureDmiKg: continuousMetrics.dmiKg,
    storedDmiKg: continuousMetrics.storedFeedDmiKg,
    nKg: continuousMetrics.nKg,
    pKg: continuousMetrics.pKg,
    kKg: continuousMetrics.kKg,
    hayCost: continuousFed.cost,
    hayDmKg: continuousFed.dmKg,
    countedDays: continuousMetrics.countedDays,
    eventHayOverNeedKg: continuousMetrics.eventHayOverNeedKg,
  };
  const continuousCtx = metricsCtx({
    feedChecks: [...getAll('eventFeedChecks'), check],
    feedCheckItems: [...getAll('eventFeedCheckItems'), item],
  });
  const continuousDemand = demandTotals(getAll('events'), continuousCtx);

  driveToStep3({ pick: [J33] });
  setClose();
  residualInput(J33).value = '4';
  save();
  expect(status()).toBe('');
  expect(newEvents()).toHaveLength(1);

  return {
    continuous,
    continuousDemand,
    split: j33Totals(),
    splitDemand: demandTotals(getAll('events'), metricsCtx()),
  };
}

const snapshot = () => JSON.stringify(
  ['events', 'eventPaddockWindows', 'eventGroupWindows', 'eventFeedEntries', 'eventFeedChecks', 'eventFeedCheckItems']
    .map((k) => getAll(k)),
);
const newEvents = () => getAll('events').filter((e) => e.id !== SRC);
const srcPw = (loc) => getAll('eventPaddockWindows').filter((w) => w.eventId === SRC && w.locationId === loc);
const newPw = (loc) => getAll('eventPaddockWindows').filter((w) => w.eventId !== SRC && w.locationId === loc);
const stamp = (d, t) => `${d}T${t || '00:00'}`;

afterEach(() => { vi.restoreAllMocks(); });

describe('#574 OI-0286 — Move into the paddock the closing event holds', () => {
  beforeEach(() => {
    seed();
    expect(poolWritesEnabled()).toBe(true);
  });

  describe('picker (R1, R4)', () => {
    it('lists an eligible paddock in its own section above Ready, tagged and selectable; others stay greyed', () => {
      addLoc('00000000-0000-0000-0000-000005740018', 'J3-5'); // free: fills the Ready section
      addPw('00000000-0000-0000-0000-000005740081', OTHER_EVT, J34); // open on another event
      add('events', EventEntity.create({ id: OTHER_EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn: '2026-11-25', dateOut: null }),
        EventEntity.validate, EventEntity.toSupabaseShape, 'events');
      openMoveWizard(sourceEvent(), OP, FARM, {});
      q('move-wizard-dest-new').click();
      q('move-wizard-step-1-next').click();
      const sections = [...document.querySelectorAll('[data-testid^="location-picker-section-"]')].map((n) => n.dataset.testid);
      expect(sections.indexOf('location-picker-section-selfOwned')).toBe(0);
      expect(sections.indexOf('location-picker-section-selfOwned')).toBeLessThan(sections.indexOf('location-picker-section-ready'));
      const tag = q(`location-picker-self-owned-tag-${J33}`);
      expect(tag.textContent).toBe('On this event, closes when you move');
      expect(q(`location-picker-self-owned-tag-${J31}`)).toBeTruthy();
      expect(q(`location-picker-item-${J34}`).className).toContain('in-use');
      q(`location-picker-item-${J33}`).click();
      expect(q(`location-picker-item-${J33}`).className).toContain('selected');
      q(`location-picker-item-${J34}`).click();
      expect(q(`location-picker-item-${J34}`).className).not.toContain('selected');
    });

    it('map picker blockedIds exclude eligible ids and keep the others', () => {
      add('events', EventEntity.create({ id: OTHER_EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn: '2026-11-25', dateOut: null }),
        EventEntity.validate, EventEntity.toSupabaseShape, 'events');
      addPw('00000000-0000-0000-0000-000005740081', OTHER_EVT, J34);
      openMoveWizard(sourceEvent(), OP, FARM, {});
      q('move-wizard-dest-new').click();
      q('move-wizard-step-1-next').click();
      q('location-picker-map').click();
      const arg = openLocationMapPicker.mock.calls.at(-1)[0];
      expect(arg.blockedIds).toContain(J34);
      expect(arg.blockedIds).not.toContain(J33);
      expect(arg.blockedIds).not.toContain(J31);
    });

    it('test 8: confinement, storage, archived and cross-farm are never eligible', () => {
      addPw('00000000-0000-0000-0000-000005740082', SRC, CONF);
      addPw('00000000-0000-0000-0000-000005740083', SRC, STORE);
      addPw('00000000-0000-0000-0000-000005740084', SRC, ARCH);
      addPw('00000000-0000-0000-0000-000005740085', SRC, FAR);
      const ids = selfOwnedMoveLocationIds({ sourceEventId: SRC, mode: 'full-event', destFarmId: FARM });
      expect([...ids].sort()).toEqual([J31, J33].sort());
      // Cross-farm chip: the same paddocks are not eligible for another farm.
      expect(selfOwnedMoveLocationIds({ sourceEventId: SRC, mode: 'full-event', destFarmId: FARM2 }).size).toBe(0);
    });

    it('test 8: forced Save to confinement / archived / cross-farm on the source aborts with zero writes', () => {
      addPw('00000000-0000-0000-0000-000005740082', SRC, CONF);
      addPw('00000000-0000-0000-0000-000005740084', SRC, ARCH);
      addPw('00000000-0000-0000-0000-000005740085', SRC, FAR);
      for (const id of [CONF, ARCH, FAR]) {
        const before = snapshot();
        document.body.innerHTML = '';
        driveToStep3({ seedIds: [id] });
        setClose();
        save();
        expect(status()).toBe(getById('locations', id)?.name + " isn't available for this move. Pick another paddock.");
        expect(snapshot()).toBe(before);
      }
    });

    it('renderLocationPicker without selfOwnedIds is unchanged (sub-move / new-event stay strict)', () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const locations = getAll('locations').filter((l) => l.farmId === FARM);
      const selection = { locationId: null, locationIds: [] };
      renderLocationPicker(container, locations, selection, { multi: true });
      expect(container.querySelector('[data-testid="location-picker-section-selfOwned"]')).toBeNull();
      container.querySelector(`[data-testid="location-picker-item-${J33}"]`).click();
      expect(selection.locationIds).toEqual([]);
    });
  });

  describe('R1 eligibility modes', () => {
    it('test 4: scoped-remaining (a group stays) is not selectable and a forced Save aborts with zero writes', () => {
      seed({ twoGroups: true });
      const opts = { scopedGroupWindowId: GW1 };
      expect(selfOwnedMoveLocationIds({ sourceEventId: SRC, mode: 'scoped-remaining', destFarmId: FARM }).size).toBe(0);
      openMoveWizard(sourceEvent(), OP, FARM, opts);
      q('move-wizard-dest-new').click();
      q('move-wizard-step-1-next').click();
      expect(q(`location-picker-self-owned-tag-${J33}`)).toBeNull();
      expect(q(`location-picker-item-${J33}`).className).toContain('in-use');

      const before = snapshot();
      document.body.innerHTML = '';
      driveToStep3({ seedIds: [J33], opts });
      setClose();
      save();
      expect(status()).toBe('Other groups are still on this event.');
      expect(snapshot()).toBe(before);
    });

    it('test 5: scoped-last (the last group of a one-group event leaves) may pick its own paddock', () => {
      const opts = { scopedGroupWindowId: GW1 };
      expect(deriveMoveWizardMode(GW1, getAll('eventGroupWindows'))).toBe('scoped-last');
      driveToStep3({ pick: [J33], opts });
      setClose();
      save();
      expect(newEvents()).toHaveLength(1);
      expect(srcPw(J33)[0].dateClosed).toBe(DATE_OUT);
      expect(newPw(J33)).toHaveLength(1);
    });

    it('test 6: a location also open on another event is blocked, even when the source holds it too', () => {
      add('events', EventEntity.create({ id: OTHER_EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn: '2026-11-25', dateOut: null }),
        EventEntity.validate, EventEntity.toSupabaseShape, 'events');
      addPw('00000000-0000-0000-0000-000005740081', OTHER_EVT, J33);
      expect(selfOwnedMoveLocationIds({ sourceEventId: SRC, mode: 'full-event', destFarmId: FARM }).has(J33)).toBe(false);
      const before = snapshot();
      driveToStep3({ seedIds: [J33] });
      setClose();
      save();
      expect(status()).toBe('J3-3 is open on another event.');
      expect(snapshot()).toBe(before);
    });

    it('test 7: two open windows on the source for the location (duplicate) block, zero writes', () => {
      addPw('00000000-0000-0000-0000-000005740086', SRC, J33);
      expect(selfOwnedMoveLocationIds({ sourceEventId: SRC, mode: 'full-event', destFarmId: FARM }).has(J33)).toBe(false);
      const before = snapshot();
      driveToStep3({ seedIds: [J33] });
      setClose();
      save();
      expect(status()).toMatch(/more than one open window on this event/i);
      expect(snapshot()).toBe(before);
    });

    it('test 17: a window for the destination appears on another event after Step 2; pre-flight aborts with zero writes', () => {
      driveToStep3({ pick: [J33] });
      setClose();
      add('events', EventEntity.create({ id: OTHER_EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn: '2026-11-26', dateOut: null }),
        EventEntity.validate, EventEntity.toSupabaseShape, 'events');
      addPw('00000000-0000-0000-0000-000005740081', OTHER_EVT, J33);
      const before = snapshot();
      save();
      expect(status()).toBe('J3-3 is open on another event.');
      expect(snapshot()).toBe(before);
    });
  });

  describe('close-then-open at one timestamp (R2, R6)', () => {
    it('tests 1+2: source closes at T, new window opens at T, no overlap, one holder', () => {
      driveToStep3({ pick: [J33] });
      setClose();
      save();
      expect(status()).toBe('');
      const [old] = srcPw(J33);
      const [fresh] = newPw(J33);
      expect(old.dateClosed).toBe(DATE_OUT);
      expect(old.timeClosed).toBe(TIME_OUT);
      expect(fresh.dateOpened).toBe(DATE_OUT);
      expect(fresh.timeOpened).toBe(TIME_OUT);
      expect(getById('events', SRC).dateOut).toBe(DATE_OUT);
      expect(getById('events', SRC).timeOut).toBe(TIME_OUT);
      // half-open intervals: old [.., T), new [T, ..) — zero-length intersection
      expect(stamp(old.dateClosed, old.timeClosed)).toBe(stamp(fresh.dateOpened, fresh.timeOpened));
      expect(fresh.dateClosed).toBeNull();
      // for every location at most one window is open; J3-3 is held by the new event only
      const open = getAll('eventPaddockWindows').filter((w) => !w.dateClosed);
      expect(new Set(open.map((w) => w.locationId)).size).toBe(open.length);
      expect(locationIdsInUse().has(J33)).toBe(true);
      expect(open.find((w) => w.locationId === J33).eventId).toBe(newEvents()[0].id);
      // the other source paddock closed too, at T
      expect(srcPw(J31)[0].dateClosed).toBe(DATE_OUT);
      // no window moved between events
      expect(old.eventId).toBe(SRC);
      expect(newEvents()[0].sourceEventId).toBe(SRC);
    });

    it('test 3: assertLocationsFree stays strict and un-allow-listed; direct opens on in-use locations still throw', () => {
      const src = readFileSync(join(ROOT, 'src/features/events/open-cohort.js'), 'utf8');
      const body = src.slice(src.indexOf('export function assertLocationsFree'), src.indexOf('/**', src.indexOf('export function assertLocationsFree')));
      expect(body).toContain('locationIdsInUse()');
      expect(body).toContain('inUse.has(id)');
      expect(body).not.toMatch(/selfOwned|allow|except|ignore/i);
      // sub-move open / new-event dialog call openPaddockWindows: J3-3 is open on the source, so it throws
      expect(() => openPaddockWindows({
        operationId: OP, eventId: OTHER_EVT, locationIds: [J33], dateOpened: DATE_OUT, timeOpened: TIME_OUT,
      })).toThrow(/already has an open window/i);
      // after a Save the close landed before the open, so the strict check passed inside the wizard's own order
      driveToStep3({ pick: [J33] });
      setClose();
      save();
      expect(newPw(J33)).toHaveLength(1);
      expect(() => openPaddockWindows({
        operationId: OP, eventId: OTHER_EVT, locationIds: [J33], dateOpened: DATE_OUT, timeOpened: TIME_OUT,
      })).toThrow(/already has an open window/i);
    });

    it('test 9: Time out is required for a self-owned paddock and Save aborts with zero writes', () => {
      driveToStep3({ pick: [J33] });
      setClose(null);
      fire(q('move-wizard-time-out'), '');
      const before = snapshot();
      save();
      expect(status()).toBe('Enter the time the cows moved');
      expect(snapshot()).toBe(before);
    });

    it('test 9: dateIn/timeIn are read-only, follow dateOut/timeOut and are forced equal at Save regardless of touched state', () => {
      driveToStep3({ pick: [J33] });
      expect(q('move-wizard-date-in').hasAttribute('readonly')).toBe(true);
      expect(q('move-wizard-time-in').hasAttribute('readonly')).toBe(true);
      expect(q('move-wizard-open-time-locked-hint')).toBeTruthy();
      setClose();
      expect(q('move-wizard-date-in').value).toBe(DATE_OUT);
      expect(q('move-wizard-time-in').value).toBe(TIME_OUT);
      // even a programmatic edit of the in-fields cannot split the instants
      fire(q('move-wizard-date-in'), '2026-12-05');
      fire(q('move-wizard-time-in'), '18:00');
      save();
      const [fresh] = newPw(J33);
      expect([fresh.dateOpened, fresh.timeOpened]).toEqual([DATE_OUT, TIME_OUT]);
      const gw = getAll('eventGroupWindows').find((w) => w.eventId === newEvents()[0].id);
      expect([gw.dateJoined, gw.timeJoined]).toEqual([DATE_OUT, TIME_OUT]);
    });

    it('a free destination keeps the existing behaviour: in-fields editable, time optional', () => {
      driveToStep3({ pick: [J34] });
      expect(q('move-wizard-date-in').hasAttribute('readonly')).toBe(false);
      expect(q('move-wizard-open-time-locked-hint')).toBeNull();
      setClose(null);
      save();
      expect(status()).toBe('');
      expect(newPw(J34)).toHaveLength(1);
    });

    it('test 16: an error after the source close restores both windows, group windows and events.date_out', () => {
      driveToStep3({ pick: [J33] });
      setClose();
      const before = snapshot();
      const real = GroupWindowModule.create;
      let calls = 0;
      vi.spyOn(GroupWindowModule, 'create').mockImplementation((...args) => {
        calls += 1;
        if (calls >= 1) throw new Error('forced failure after source close');
        return real(...args);
      });
      save();
      expect(calls).toBeGreaterThan(0);
      expect(snapshot()).toBe(before);
      expect(getById('events', SRC).dateOut).toBeNull();
      expect(srcPw(J33)[0].dateClosed).toBeNull();
      expect(newEvents()).toHaveLength(0);
    });
  });

  describe('cohorts (§3.3)', () => {
    it('test 13: one self-owned destination gets a null cohort; source windows keep theirs', () => {
      driveToStep3({ pick: [J33] });
      setClose();
      save();
      expect(newPw(J33)[0].openCohortId).toBeNull();
      expect(srcPw(J33)[0].openCohortId).toBe(COHORT);
      expect(srcPw(J31)[0].openCohortId).toBe(COHORT);
    });

    it('test 13: self-owned + free share one new cohort id different from the source cohort', () => {
      driveToStep3({ pick: [J33, J34] });
      setClose();
      save();
      const a = newPw(J33)[0];
      const b = newPw(J34)[0];
      expect(a.openCohortId).toBeTruthy();
      expect(a.openCohortId).toBe(b.openCohortId);
      expect(a.openCohortId).not.toBe(COHORT);
      expect(srcPw(J33)[0].openCohortId).toBe(COHORT);
    });
  });

  describe('100% stored feed (R3)', () => {
    it('test 14: unchecked by default even when the old window was flagged, with the hint; no pre-graze skipped', () => {
      seed({ flaggedJ33: true });
      driveToStep3({ pick: [J33] });
      expect(q('move-wizard-no-pasture').checked).toBe(false);
      expect(q(`move-wizard-no-pasture-old-flag-hint-${J33}`).textContent)
        .toBe('J3-3 was 100% stored feed on the old event. Tick to keep it.');
      expect(q('move-wizard-pre-graze-card')).toBeTruthy();
      setClose();
      save();
      expect(newPw(J33)[0].noPasture).toBe(false);
    });

    it('test 14: no hint when the old window was not flagged; checked writes no_pasture and skips the pre-graze observation', () => {
      driveToStep3({ pick: [J33, J34] });
      expect(q(`move-wizard-no-pasture-old-flag-hint-${J33}`)).toBeNull();
      q('move-wizard-no-pasture').click();
      expect(q('move-wizard-pre-graze-card')).toBeNull();
      setClose();
      const obsBefore = getAll('paddockObservations').filter((o) => o.type === 'open').length;
      save();
      expect(newPw(J33)[0].noPasture).toBe(true);
      expect(newPw(J34)[0].noPasture).toBe(true);
      expect(getAll('paddockObservations').filter((o) => o.type === 'open').length).toBe(obsBefore);
    });

    it('test 14: unchecked writes an open observation for each new window', () => {
      driveToStep3({ pick: [J33, J34] });
      setClose();
      save();
      const ids = new Set(newPw(J33).concat(newPw(J34)).map((w) => w.id));
      const opens = getAll('paddockObservations').filter((o) => o.type === 'open' && ids.has(o.sourceId));
      expect(opens).toHaveLength(2);
    });
  });

  describe('hay (OI-0259 / OI-0258 Cv1 / R5)', () => {
    const entriesOf = (kind) => getAll('eventFeedEntries').filter((e) => e.kind === kind);
    const pool = (eventId, loc, date = '2026-12-31') => liveFeedPools(eventId, date, null).get(`${eventId}|${loc}|${FEED_TYPE}`);

    it('test 10 (Move): carried once — source fed = deliveries − r, carry = r, total fed unchanged by the move', () => {
      seedHay({ j33: 10 });
      const entriesBefore = getAll('eventFeedEntries').slice();
      const fedBefore = sumFed(storedFedByDate({ entries: entriesBefore, batches: getAll('batches'), from: '2026-11-01', to: '2026-12-31', today: '2026-12-31' }), '2026-11-01', '2026-12-31');
      driveToStep3({ pick: [J33] });
      setClose();
      residualInput(J33).value = '4';
      save();
      expect(status()).toBe('');
      const [removal] = entriesOf('pool_removal');
      const [carry] = entriesOf('pool_carry');
      const dest = newEvents()[0];
      expect(Number(removal.quantity)).toBe(4);
      expect(removal.eventId).toBe(SRC);
      expect(carry.eventId).toBe(dest.id);
      expect(Number(carry.quantity)).toBe(4);
      expect(carry.transferId).toBe(removal.transferId);
      expect(carry.locationId).toBe(J33);
      expect(carry.sourceEventId).toBe(SRC);
      // carry arrives at T + 1 ms (arrival equals removal)
      expect(carry.time).toBe(removal.time);
      // source pool: 10 delivered − 6 fed − 4 moved = 0 left; new pool starts with the 4 carried
      expect(Number(pool(SRC, J33).q)).toBeCloseTo(0, 6);
      expect(Number(pool(dest.id, J33).q)).toBeCloseTo(4, 6);
      // stored-forage-cost: pool_carry and a non-return pool_removal are not fed
      const fedAfter = sumFed(storedFedByDate({ entries: getAll('eventFeedEntries'), batches: getAll('batches'), from: '2026-11-01', to: '2026-12-31', today: '2026-12-31' }), '2026-11-01', '2026-12-31');
      expect(fedAfter.dmKg).toBe(fedBefore.dmKg);
      // F1 allocation treats the carry as opening carryover, not new intake
      expect(isSyntheticCarryoverEntry(carry)).toBe(true);
    });

    it('test 10 (Residual): the new pool starts at 0 and nothing is carried', () => {
      seedHay({ j33: 10 });
      driveToStep3({ pick: [J33] });
      setClose();
      q(`move-wizard-transfer-residual-${FEED_TYPE}-${J33}`).click();
      residualInput(J33).value = '4';
      save();
      expect(entriesOf('pool_carry')).toHaveLength(0);
      expect(entriesOf('pool_removal')).toHaveLength(0);
      expect(pool(newEvents()[0].id, J33)).toBeUndefined();
    });

    it('test 11: hay left at another closing paddock (J3-1) moves into the self-owned paddock new pool, counted once', () => {
      seedHay({ j33: 0, j31: 8 });
      driveToStep3({ pick: [J33] });
      setClose();
      residualInput(J31).value = '5';
      save();
      const dest = newEvents()[0];
      const [carry] = entriesOf('pool_carry');
      expect(carry.locationId).toBe(J33);
      expect(carry.eventId).toBe(dest.id);
      expect(Number(carry.quantity)).toBe(5);
      expect(Number(pool(dest.id, J33).q)).toBeCloseTo(5, 6);
      expect(Number(pool(SRC, J31).q)).toBeCloseTo(0, 6);
      expect(entriesOf('pool_removal')).toHaveLength(1);
    });

    it('R5: bale destination defaults to the self-owned paddock when the hay is already there, and to the first selected otherwise', () => {
      seedHay({ j33: 10 });
      // J3-4 is selected first, J3-3 (self-owned, holds hay) second
      driveToStep3({ pick: [J34, J33] });
      expect(q('move-wizard-feed-destination').value).toBe(J33);
      document.body.innerHTML = '';
      seed();
      seedHay({ j33: 0, j31: 6 });
      driveToStep3({ pick: [J34, J33] });
      expect(q('move-wizard-feed-destination').value).toBe(J34); // no hay at J3-3: existing default
    });

    it('R5: a destination the user picks in the select is kept', () => {
      seedHay({ j33: 10 });
      driveToStep3({ pick: [J34, J33] });
      const sel = q('move-wizard-feed-destination');
      sel.value = J34;
      sel.dispatchEvent(new Event('change'));
      setClose();
      residualInput(J33).value = '4';
      save();
      expect(getAll('eventFeedEntries').find((e) => e.kind === 'pool_carry').locationId).toBe(J34);
    });

    it('test 12: writePoolTransfer guards are unchanged', () => {
      seedHay({ j33: 10 });
      const base = {
        operationId: OP, eventId: SRC, feedTypeId: FEED_TYPE, locationId: J33,
        date: DATE_OUT, time: TIME_OUT, quantity: 2, unit: 'bale', allowClosed: true,
      };
      // same event + same location still fails
      expect(() => writePoolTransfer({ ...base, destinationEventId: SRC, destinationLocationId: J33 }))
        .toThrow(/different destination pool/i);
      // a destination event that does not exist yet fails (a transfer before createDestinationEvent)
      expect(() => writePoolTransfer({ ...base, destinationEventId: OTHER_EVT, destinationLocationId: J33 }))
        .toThrow();
      // the new event, created with its window open, accepts a same-location transfer
      // (the wizard's own Move does this in Save; here Residual leaves the pool for a direct call)
      driveToStep3({ pick: [J33] });
      setClose();
      q(`move-wizard-transfer-residual-${FEED_TYPE}-${J33}`).click();
      residualInput(J33).value = '4';
      save();
      const dest = newEvents()[0];
      expect(() => writePoolTransfer({
        ...base, quantity: 2, destinationEventId: dest.id, destinationLocationId: J33,
      })).not.toThrow();
      const carry = getAll('eventFeedEntries').find((e) => e.kind === 'pool_carry');
      expect([carry.eventId, carry.locationId]).toEqual([dest.id, J33]);
    });

    it('test 15: group and paddock history is continuous across the split (no gap, no double count)', () => {
      seedHay({ j33: 10 });
      driveToStep3({ pick: [J33] });
      setClose();
      residualInput(J33).value = '4';
      save();
      const destId = newEvents()[0].id;
      const oldGw = getAll('eventGroupWindows').find((w) => w.eventId === SRC);
      const newGw = getAll('eventGroupWindows').find((w) => w.eventId === destId);
      expect([oldGw.dateLeft, oldGw.timeLeft]).toEqual([DATE_OUT, TIME_OUT]);
      expect([newGw.dateJoined, newGw.timeJoined]).toEqual([DATE_OUT, TIME_OUT]);
      expect(newGw.headCount).toBe(oldGw.headCount);
      expect(newGw.groupId).toBe(oldGw.groupId);
      // head-days over [window start, T) + [T, later) equals one continuous span
      const day = (d) => Date.parse(`${d}T00:00:00Z`) / 86400000;
      const split = (day(oldGw.dateLeft) - day(oldGw.dateJoined)) + (day('2026-12-10') - day(newGw.dateJoined));
      expect(split).toBe(day('2026-12-10') - day(oldGw.dateJoined));
    });

    it('test 15: stored DMI, hay, cost, countedDays and allocation are conserved; AUD/NPK/pasture equal one uninterrupted window', () => {
      const { split, continuous, splitDemand, continuousDemand } = runMoveTotalsFixture();
      // OI-0343: forage AUDs (was 17.5 AU-days present): hay over need (s = 1) and
      // no-check-yet days (left out) leave 0.5; split still equals continuous.
      expect(continuous.auds).toBeCloseTo(0.5, 4);
      expect(continuous.pastureDmiKg).toBeCloseTo(102.06 - 5.67, 5);
      expect(continuous.nKg).toBeCloseTo(1.183896 * 17.5 / 18, 6);
      expect(continuous.pKg).toBeCloseTo(0.3347568 * 17.5 / 18, 6);
      expect(continuous.kKg).toBeCloseTo(1.1104128 * 17.5 / 18, 6);
      // Conserved across the split (real calcs over [2026-11-23, 2026-12-10]).
      expect(split.storedDmiKg).toBeCloseTo(continuous.storedDmiKg, 6);
      expect(split.hayDmKg).toBeCloseTo(continuous.hayDmKg, 6);
      expect(split.hayCost).toBeCloseTo(continuous.hayCost, 6);
      expect(split.countedDays).toBe(continuous.countedDays);
      expect(splitDemand.hay).toBeCloseTo(continuousDemand.hay, 6);
      expect(splitDemand.need).toBeCloseTo(continuousDemand.need, 6);
      expect(splitDemand.frac).toBeCloseTo(continuousDemand.frac, 6);
      // #579: close-day AUD/NPK and move-day pasture now equal the continuous window.
      expect(split.auds).toBeCloseTo(continuous.auds, 6);
      expect(split.nKg).toBeCloseTo(continuous.nKg, 6);
      expect(split.pKg).toBeCloseTo(continuous.pKg, 6);
      expect(split.kKg).toBeCloseTo(continuous.kKg, 6);
      expect(split.pastureDmiKg).toBeCloseTo(continuous.pastureDmiKg, 6);
      expect(split.eventHayOverNeedKg).toBeCloseTo(continuous.eventHayOverNeedKg, 6);
    });

    // #579: Locations close-day AUD/NPK now count midnight → the Ch1 close instant.
    it('test 15: split AUD and NPK equal one uninterrupted window (#579 Ch1 morning gap)', () => {
      const { split, continuous } = runMoveTotalsFixture();
      // OI-0343: forage AUDs (was 17.5 AU-days present); see the test above.
      expect(continuous.auds).toBeCloseTo(0.5, 4);
      expect(continuous.nKg).toBeCloseTo(1.183896 * 17.5 / 18, 6);
      expect(continuous.pKg).toBeCloseTo(0.3347568 * 17.5 / 18, 6);
      expect(continuous.kKg).toBeCloseTo(1.1104128 * 17.5 / 18, 6);
      expect(split.auds).toBeCloseTo(continuous.auds, 6);
      expect(split.nKg).toBeCloseTo(continuous.nKg, 6);
      expect(split.pKg).toBeCloseTo(continuous.pKg, 6);
      expect(split.kKg).toBeCloseTo(continuous.kKg, 6);
    });

    // #579: a moved group's move day is one pasture day (carry from A's hay over need).
    it('test 15: split pasture DMI equals one uninterrupted window (#579 per-span pasture)', () => {
      const { split, continuous } = runMoveTotalsFixture();
      expect(continuous.pastureDmiKg).toBeCloseTo(102.06 - 5.67, 5);
      expect(split.pastureDmiKg).toBeCloseTo(continuous.pastureDmiKg, 6);
    });
  });

  describe('assistant review path (OI-0210 / brief §3.2)', () => {
    it('uses the same pre-flight with time required and locked, and writes only through executeMoveWizard', () => {
      // OI-0210: the assistant does not have its own write path. reviewSave
      // hands executeMoveWizard to requestConfirmation; after confirm, the
      // same function runs the §3.2 pre-flight and the form Save body.
      const src = readFileSync(join(ROOT, 'src/features/events/move-wizard.js'), 'utf8');
      expect(src).toMatch(/if\s*\(\s*opts\.review\s*\)\s*reviewSave\(\s*opts\.review\s*,\s*\(\)\s*=>\s*executeMoveWizard\(/);
      expect(src).toMatch(/if\s*\(\s*poolWritesEnabled\(\)\s*&&\s*!review\s*\)\s*runDurableWrite\(/);
      expect(src).not.toMatch(/function\s+assistant|executeAssistant|saveFromReview/);

      const review = {
        bind() {},
        pending: null,
        requestConfirmation(write) { this.pending = write; },
        confirm() { this.pending(); },
      };
      driveToStep3({ pick: [J33], opts: { review } });
      expect(q('move-wizard-date-in').hasAttribute('readonly')).toBe(true);
      expect(q('move-wizard-time-in').hasAttribute('readonly')).toBe(true);
      setClose(null);
      fire(q('move-wizard-time-out'), '');
      const before = snapshot();
      save();
      // Save only queued the real form path; it has not written yet.
      expect(review.pending).toEqual(expect.any(Function));
      expect(snapshot()).toBe(before);
      review.confirm();
      expect(status()).toBe('Enter the time the cows moved');
      expect(snapshot()).toBe(before);

      setClose();
      expect(q('move-wizard-date-in').value).toBe(DATE_OUT);
      expect(q('move-wizard-time-in').value).toBe(TIME_OUT);
      save();
      review.confirm();
      expect(status()).toBe('');
      expect(newEvents()).toHaveLength(1);
      const [old] = srcPw(J33);
      const [fresh] = newPw(J33);
      expect([old.dateClosed, old.timeClosed]).toEqual([DATE_OUT, TIME_OUT]);
      expect([fresh.dateOpened, fresh.timeOpened]).toEqual([DATE_OUT, TIME_OUT]);
    });
  });

});
