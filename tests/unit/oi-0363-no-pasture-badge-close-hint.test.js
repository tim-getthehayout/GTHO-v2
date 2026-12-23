/** @file OI-0363 Option A — Home badge, Move close observation, Step 3 previous-stay hint.
 *
 * Placeholder names only. Open today for the badge is openPws (!dateClosed).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { _reset, add, getAll, getById } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import { buildLocationCard } from '../../src/features/dashboard/index.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import { openMoveWizard } from '../../src/features/events/move-wizard.js';
import { openCloseEventSheet } from '../../src/features/events/close.js';
import { heightInputToCm, getUnitSystem } from '../../src/features/observations/_shared.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as GroupWindowEntity from '../../src/entities/event-group-window.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';
import * as FeedTypeEntity from '../../src/entities/feed-type.js';
import * as BatchEntity from '../../src/entities/batch.js';
import * as FeedEntryEntity from '../../src/entities/event-feed-entry.js';

const OP = '00000000-0000-0000-0000-000000036301';
const FARM = '00000000-0000-0000-0000-000000036302';
const G5 = '00000000-0000-0000-0000-000000036311';
const G6 = '00000000-0000-0000-0000-000000036312';
const G7 = '00000000-0000-0000-0000-000000036313';
const CORRAL = '00000000-0000-0000-0000-000000036314';
const EVT = '00000000-0000-0000-0000-000000036321';
const EVT2 = '00000000-0000-0000-0000-000000036322';
const PW5 = '00000000-0000-0000-0000-000000036331';
const PW6 = '00000000-0000-0000-0000-000000036332';
const PW7 = '00000000-0000-0000-0000-000000036333';
const GROUP = '00000000-0000-0000-0000-000000036341';
const GROUP_B = '00000000-0000-0000-0000-000000036342';
const GW = '00000000-0000-0000-0000-000000036351';
const GW_B = '00000000-0000-0000-0000-000000036352';
const ANIMAL = '00000000-0000-0000-0000-000000036361';
const ANIMAL_B = '00000000-0000-0000-0000-000000036362';
const FT = '00000000-0000-0000-0000-000000036371';
const BATCH = '00000000-0000-0000-0000-000000036372';

const HINT = 'move-wizard-prev-stay-flag-hint';
const PREV = 'G - 5 was 100% stored feed. Tick to keep it for the new stay.';
const OLD = 'G - 5 was 100% stored feed on the old event. Tick to keep it.';

beforeAll(() => setLocale('en', en));

function shiftDate(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

function q(id) {
  return document.querySelector(`[data-testid="${id}"]`);
}

function chipText() {
  const card = buildLocationCard(getById('events', EVT), OP, FARM, 'imperial');
  return card.querySelector('.dash-chip-green').textContent;
}

function closeRows() {
  return getAll('paddockObservations').filter((o) => o.type === 'close');
}

function addLoc(id, name, extra = {}) {
  add('locations', LocationEntity.create({
    id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4, ...extra,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
}

function seedShell() {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  setLocale('en', en);
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
}

function seedCard({ locations, windows, storedFeed = true }) {
  seedShell();
  const opened = shiftDate(getLocalTodayStr(), -10);
  for (const loc of locations) addLoc(loc.id, loc.name, loc.extra || {});
  add('events', EventEntity.create({ id: EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn: opened }),
    EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  for (const win of windows) {
    const rec = PaddockWindowEntity.create({
      id: win.id, operationId: OP, eventId: EVT, locationId: win.locationId,
      dateOpened: opened, timeOpened: '10:00', areaPct: 100,
      noPasture: win.snake ? false : !!win.noPasture,
    });
    if (win.snake) rec.no_pasture = true;
    add('eventPaddockWindows', rec, PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  }
  if (storedFeed) {
    add('feedTypes', FeedTypeEntity.create({
      id: FT, operationId: OP, name: 'Round bale', category: 'forage', unit: 'bale', dmPct: 80,
    }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
    add('batches', BatchEntity.create({
      id: BATCH, operationId: OP, feedTypeId: FT, name: 'Grass hay',
      unit: 'bale', quantity: 4, remaining: 2, weightPerUnitKg: 500, dmPct: 80, costPerUnit: 40,
    }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    add('eventFeedEntries', FeedEntryEntity.create({
      operationId: OP, eventId: EVT, batchId: BATCH, locationId: windows[0].locationId,
      date: opened, time: '10:30', quantity: 2, entryType: 'delivery',
    }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
  }
}

function addGroup(groupId, gwId, animalId, name) {
  const opened = shiftDate(getLocalTodayStr(), -10);
  add('groups', GroupEntity.create({ id: groupId, operationId: OP, name }),
    GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
  add('eventGroupWindows', GroupWindowEntity.create({
    id: gwId, operationId: OP, eventId: EVT, groupId, dateJoined: opened, headCount: 1, avgWeightKg: 500,
  }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
  add('animals', AnimalEntity.create({
    id: animalId, operationId: OP, tagNum: name, active: true, dateBorn: '2024-01-01', sex: 'female',
  }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
  add('animalGroupMemberships', MembershipEntity.create({
    operationId: OP, animalId, groupId, dateJoined: opened, dateLeft: null,
  }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
}

function seedMove({
  windows,
  extraLocations = [],
  secondGroup = false,
  recoveryRequired = false,
  joinEvent = false,
} = {}) {
  seedShell();
  const opened = shiftDate(getLocalTodayStr(), -10);
  add('farmSettings', FarmSettingEntity.create({
    farmId: FARM, operationId: OP, recoveryRequired,
  }), FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  const locs = new Map();
  for (const win of windows) locs.set(win.locationId, win);
  for (const loc of extraLocations) locs.set(loc.id, loc);
  for (const loc of locs.values()) {
    addLoc(loc.locationId || loc.id, loc.name, loc.extra || {});
  }
  add('events', EventEntity.create({
    id: EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn: opened, dateOut: null,
  }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  for (const win of windows) {
    add('eventPaddockWindows', PaddockWindowEntity.create({
      id: win.id, operationId: OP, eventId: EVT, locationId: win.locationId,
      dateOpened: opened, timeOpened: '10:00', areaPct: 100, noPasture: !!win.noPasture,
    }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  }
  addGroup(GROUP, GW, ANIMAL, 'Herd');
  if (secondGroup) addGroup(GROUP_B, GW_B, ANIMAL_B, 'Herd B');
  if (joinEvent) {
    add('events', EventEntity.create({
      id: EVT2, operationId: OP, farmId: FARM, type: 'graze', dateIn: opened, dateOut: null,
    }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventPaddockWindows', PaddockWindowEntity.create({
      id: PW7, operationId: OP, eventId: EVT2, locationId: G7,
      dateOpened: opened, areaPct: 100,
    }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
  }
  return opened;
}

const g5 = (noPasture = true) => ({ id: PW5, locationId: G5, name: 'G - 5', noPasture });
const g6 = (noPasture = true) => ({ id: PW6, locationId: G6, name: 'G - 6', noPasture });
const g7 = { id: G7, name: 'G - 7' };
const corral = { id: CORRAL, name: 'Corral', extra: { type: 'confinement', landUse: null } };

function driveNew(destId, opts = {}) {
  const opened = shiftDate(getLocalTodayStr(), -10);
  openMoveWizard({ id: EVT, dateIn: opened, dateOut: null }, OP, FARM, opts);
  q('move-wizard-dest-new').click();
  q('move-wizard-step-1-next').click();
  q(`location-picker-item-${destId}`).click();
  q('move-wizard-step-2-next').click();
}

function driveJoin() {
  const opened = shiftDate(getLocalTodayStr(), -10);
  openMoveWizard({ id: EVT, dateIn: opened, dateOut: null }, OP, FARM);
  q('move-wizard-dest-join').click();
  q('move-wizard-step-1-next').click();
  q(`move-wizard-event-${EVT2}`).click();
  q('move-wizard-step-2-next').click();
}

const save = () => q('move-wizard-save').click();

describe('OI-0363 Home card badge', () => {
  const land = (id, name, extra = {}) => ({ id, name, extra });

  it('land no_pasture true with stored feed reads stored feed', () => {
    seedCard({
      locations: [land(G5, 'G - 5')],
      windows: [{ id: PW5, locationId: G5, noPasture: true }],
    });
    expect(chipText()).toBe('stored feed');
  });

  it('land no_pasture false with stored feed reads stored feed & grazing', () => {
    seedCard({
      locations: [land(G5, 'G - 5')],
      windows: [{ id: PW5, locationId: G5, noPasture: false }],
    });
    expect(chipText()).toBe('stored feed & grazing');
  });

  it('no_pasture land plus confinement with stored feed reads stored feed', () => {
    seedCard({
      locations: [land(G5, 'G - 5'), land(CORRAL, 'Corral', { type: 'confinement', landUse: null })],
      windows: [
        { id: PW5, locationId: G5, noPasture: true },
        { id: PW6, locationId: CORRAL, noPasture: false },
      ],
    });
    expect(chipText()).toBe('stored feed');
  });

  it('no_pasture land plus grazing land with stored feed reads stored feed & grazing', () => {
    seedCard({
      locations: [land(G5, 'G - 5'), land(G6, 'G - 6')],
      windows: [
        { id: PW5, locationId: G5, noPasture: true },
        { id: PW6, locationId: G6, noPasture: false },
      ],
    });
    expect(chipText()).toBe('stored feed & grazing');
  });

  it('confinement only with stored feed reads confinement', () => {
    seedCard({
      locations: [land(CORRAL, 'Corral', { type: 'confinement', landUse: null, areaHectares: 1 })],
      windows: [{ id: PW5, locationId: CORRAL, noPasture: false }],
    });
    expect(chipText()).toBe('confinement');
  });

  it('snake_case no_pasture on the land window reads stored feed', () => {
    seedCard({
      locations: [land(G5, 'G - 5')],
      windows: [{ id: PW5, locationId: G5, snake: true }],
    });
    expect(chipText()).toBe('stored feed');
  });

  it('grazing land with area 0 and stored feed stays stored feed', () => {
    seedCard({
      locations: [land(G5, 'G - 5', { areaHectares: 0 })],
      windows: [{ id: PW5, locationId: G5, noPasture: false }],
    });
    expect(chipText()).toBe('stored feed');
  });

  it('land no_pasture true with no stored feed stays grazing', () => {
    seedCard({
      locations: [land(G5, 'G - 5')],
      windows: [{ id: PW5, locationId: G5, noPasture: true }],
      storedFeed: false,
    });
    expect(chipText()).toBe('grazing');
  });
});

describe('OI-0363 Move close observation', () => {
  it('a new land destination from a no_pasture source writes no close row', () => {
    seedMove({ windows: [g5(true)], extraLocations: [g7] });
    driveNew(G7);
    save();
    expect(closeRows()).toHaveLength(0);
    expect(getById('eventPaddockWindows', PW5).dateClosed).toBeTruthy();
  });

  it('a join destination from a no_pasture source writes no close row', () => {
    seedMove({ windows: [g5(true)], extraLocations: [g7], joinEvent: true });
    driveJoin();
    expect(q(HINT)).toBeNull();
    save();
    expect(closeRows()).toHaveLength(0);
    expect(getById('eventPaddockWindows', PW5).dateClosed).toBeTruthy();
  });

  it('a no_pasture false source still writes its close row', () => {
    seedMove({ windows: [g5(false)], extraLocations: [g7] });
    driveNew(G7);
    save();
    const rows = closeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceId).toBe(PW5);
  });

  it('a mixed source with post-graze values writes a close row on every closed window', () => {
    seedMove({
      windows: [g6(false), g5(true)],
      extraLocations: [g7],
    });
    driveNew(G7);
    const residual = document.querySelector('[data-testid="obs-card-residual-height"]');
    expect(residual).toBeTruthy();
    residual.value = '8';
    save();
    const rows = closeRows();
    expect(rows.map((o) => o.sourceId).sort()).toEqual([PW5, PW6].sort());
    const expected = heightInputToCm('8', getUnitSystem());
    expect(expected).toBeGreaterThan(0);
    for (const row of rows) expect(row.residualHeightCm).toBeCloseTo(expected, 5);
  });

  it('the Close sheet on a no_pasture window still writes no close row', () => {
    seedMove({ windows: [g5(true)], extraLocations: [g7] });
    openCloseEventSheet(getById('events', EVT), OP);
    q('close-event-save').click();
    expect(closeRows()).toHaveLength(0);
    expect(getById('eventPaddockWindows', PW5).dateClosed).toBeTruthy();
  });

  it('a scoped-remaining move writes no close row', () => {
    seedMove({ windows: [g5(true)], extraLocations: [g7], secondGroup: true });
    driveNew(G7, { scopedGroupWindowId: GW });
    save();
    expect(closeRows()).toHaveLength(0);
    expect(getById('eventPaddockWindows', PW5).dateClosed).toBeFalsy();
    expect(getById('events', EVT).dateOut).toBeFalsy();
  });
});

describe('OI-0363 Move Step 3 previous-stay hint', () => {
  it('G - 5 to a different land paddock shows the new hint, unticked, with Starting Pasture', () => {
    seedMove({ windows: [g5(true)], extraLocations: [g7] });
    driveNew(G7);
    expect(q('move-wizard-no-pasture').checked).toBe(false);
    expect(q(HINT).textContent).toBe(PREV);
    expect(q(HINT).className).toBe('form-hint');
    expect(q('move-wizard-pre-graze-card').textContent).toContain('Starting Pasture');
    q('move-wizard-no-pasture').click();
    expect(q(HINT)).toBeNull();
    expect(q('move-wizard-pre-graze-card')).toBeNull();
    save();
    const dest = getAll('eventPaddockWindows').find((w) => w.locationId === G7 && w.eventId !== EVT);
    expect(dest.noPasture).toBe(true);
    expect(closeRows()).toHaveLength(0);
  });

  it('a self-owned move keeps the old hint and does not show the new one', () => {
    seedMove({ windows: [g5(true)] });
    driveNew(G5);
    expect(q(`move-wizard-no-pasture-old-flag-hint-${G5}`).textContent).toBe(OLD);
    expect(q(HINT)).toBeNull();
  });

  it('a source that is not 100% stored feed shows no hint', () => {
    seedMove({ windows: [g5(false)], extraLocations: [g7] });
    driveNew(G7);
    expect(q(HINT)).toBeNull();
    expect(q(`move-wizard-no-pasture-old-flag-hint-${G5}`)).toBeNull();
  });

  it('a split from a no_pasture source to a land destination shows the hint', () => {
    seedMove({ windows: [g5(true)], extraLocations: [g7], secondGroup: true });
    driveNew(G7, { scopedGroupWindowId: GW });
    expect(q(HINT).textContent).toBe(PREV);
    expect(q('move-wizard-no-pasture').checked).toBe(false);
  });

  it('lists every flagged land source when the whole stay is 100% stored feed', () => {
    seedMove({ windows: [g5(true), g6(true)], extraLocations: [g7] });
    driveNew(G7);
    expect(q(HINT).textContent).toBe('G - 5, G - 6 was 100% stored feed. Tick to keep it for the new stay.');
  });

  it('hides the hint when any open land window is not 100% stored feed', () => {
    seedMove({ windows: [g5(true), g6(false)], extraLocations: [g7] });
    driveNew(G7);
    expect(q(HINT)).toBeNull();
  });

  it('ignores an open confinement window when the land stay is 100% stored feed', () => {
    seedMove({
      windows: [g5(true), { id: PW6, locationId: CORRAL, name: 'Corral', noPasture: false, extra: corral.extra }],
      extraLocations: [g7],
    });
    driveNew(G7);
    expect(q(HINT).textContent).toBe(PREV);
  });

  it('a confinement destination shows no hint', () => {
    seedMove({ windows: [g5(true)], extraLocations: [corral] });
    driveNew(CORRAL);
    expect(q(HINT)).toBeNull();
    expect(q('move-wizard-no-pasture')).toBeNull();
  });

  it('a join destination shows no hint', () => {
    seedMove({ windows: [g5(true)], extraLocations: [g7], joinEvent: true });
    driveJoin();
    expect(q(HINT)).toBeNull();
    expect(q('move-wizard-no-pasture')).toBeNull();
  });

  it('with recovery required, an unticked save is still blocked and a ticked save works', () => {
    seedMove({ windows: [g5(true)], extraLocations: [g7], recoveryRequired: true });
    driveNew(G7);
    expect(q(HINT).textContent).toBe(PREV);
    save();
    expect(q('move-wizard-status').textContent).toBe('Forage Height, Forage Cover');
    expect(getAll('events')).toHaveLength(1);
    q('move-wizard-no-pasture').click();
    expect(q(HINT)).toBeNull();
    expect(q('move-wizard-pre-graze-card')).toBeNull();
    save();
    expect(q('move-wizard-status')?.textContent || '').toBe('');
    const dest = getAll('eventPaddockWindows').find((w) => w.locationId === G7 && w.eventId !== EVT);
    expect(dest.noPasture).toBe(true);
  });
});
