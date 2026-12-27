/**
 * @file Explicit past-event weight refresh and adjustment.
 * Cases 1–18 from session_briefs/PAST_EVENT_WEIGHT_REFRESH_2026-12-26.md.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import { _reset, add, getAll, getById } from '../../src/data/store.js';
import * as storeMod from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { addDays, getLocalTodayStr } from '../../src/utils/date-utils.js';
import { formatShortDate } from '../../src/utils/date-format.js';
import { convert, formatMeasure } from '../../src/utils/units-core.js';
import { resetSheetScrollLock } from '../../src/ui/sheet.js';
import * as animalDays from '../../src/calcs/primitives/animal-days.js';
import {
  defaultClosedWindowRange,
  dmiDeltaLabel,
  listClosedWindowsInRange,
  manualWeightToKg,
  previewClosedWindowWeight,
  weightDeltaLabel,
  weightInputValue,
} from '../../src/calcs/past-event-weight-refresh.js';
import {
  openAdjustWindowWeightSheet,
  resetAdjustWindowWeightSheet,
} from '../../src/features/events/adjust-window-weight.js';
import { openEditGroupWindowDialog } from '../../src/features/events/edit-group-window.js';
import {
  openPastEventDetailSheet,
  resetPastEventDetailSheet,
} from '../../src/features/events/rotation-calendar/past-event-detail-sheet.js';
import {
  openRefreshPastWeightsSheet,
  resetRefreshPastWeightsSheet,
} from '../../src/features/settings/refresh-past-weights.js';
import { renderToolsSection } from '../../src/features/settings/tools-section.js';
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS } from '../../src/data/schema-release.js';
import { TOOL_VERSION } from '../../src/features/connector/server/config.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PwEntity from '../../src/entities/event-paddock-window.js';
import * as GwEntity from '../../src/entities/event-group-window.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as ClassEntity from '../../src/entities/animal-class.js';
import * as MemberEntity from '../../src/entities/animal-group-membership.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';

const OP = '10000000-0000-4000-8000-000000000001';
const FARM = '10000000-0000-4000-8000-000000000002';
const LOC = '10000000-0000-4000-8000-000000000003';
const realUpdate = storeMod.update;

beforeAll(() => setLocale('en', enLocale));

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  resetPastEventDetailSheet();
  resetAdjustWindowWeightSheet();
  resetRefreshPastWeightsSheet();
  resetSheetScrollLock();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetPastEventDetailSheet();
  resetAdjustWindowWeightSheet();
  resetRefreshPastWeightsSheet();
  resetSheetScrollLock();
  document.body.innerHTML = '';
});

function put(type, entity, data, table) {
  return add(type, entity.create(data), entity.validate, entity.toSupabaseShape, table);
}

function boot(unitSystem = 'imperial') {
  put('operations', OperationEntity, { id: OP, name: 'Op', unitSystem }, 'operations');
  put('farms', FarmEntity, { id: FARM, operationId: OP, name: 'Farm' }, 'farms');
  put('locations', LocationEntity, {
    id: LOC, operationId: OP, farmId: FARM, name: 'North Field', type: 'land', landUse: 'pasture',
  }, 'locations');
}

function addLocation(id, name) {
  put('locations', LocationEntity, {
    id, operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture',
  }, 'locations');
}

function addGroup(id, name) {
  put('groups', GroupEntity, { id, operationId: OP, name }, 'groups');
}

function addEventStay({ eventId, pwId, locationId = LOC, opened, closed }) {
  put('events', EventEntity, {
    id: eventId, operationId: OP, farmId: FARM, dateOut: closed,
  }, 'events');
  put('eventPaddockWindows', PwEntity, {
    id: pwId, operationId: OP, eventId, locationId,
    dateOpened: opened, dateClosed: closed,
  }, 'event_paddock_windows');
}

function addGw({ id, eventId, groupId, dateJoined, dateLeft, headCount, avgWeightKg }) {
  put('eventGroupWindows', GwEntity, {
    id, operationId: OP, eventId, groupId, dateJoined, dateLeft, headCount, avgWeightKg,
  }, 'event_group_windows');
}

function addAnimal({ id, classId = null, isBulk = false, bulkHeadCount = null }) {
  put('animals', AnimalEntity, {
    id, operationId: OP, classId, sex: 'female', isBulk, bulkHeadCount, name: id,
  }, 'animals');
}

function addMember({ id, animalId, groupId, dateJoined, dateLeft = null }) {
  put('animalGroupMemberships', MemberEntity, {
    id, operationId: OP, animalId, groupId, dateJoined, dateLeft,
  }, 'animal_group_memberships');
}

function addWt({ id, animalId, day, kg }) {
  put('animalWeightRecords', WeightEntity, {
    id, operationId: OP, animalId, recordedAt: `${day}T12:00:00.000Z`, weightKg: kg, source: 'manual',
  }, 'animal_weight_records');
}

function rememberBasis() {
  add('historicalAnimalBasis', {
    id: 'hab-1', operationId: OP, marker: 'keep-me',
  }, () => ({ valid: true }), (row) => row, 'historical_animal_basis');
  return getAll('historicalAnimalBasis').map((row) => ({ ...row }));
}

function gwPlain(overrides = {}) {
  return {
    id: 'gw-1',
    eventId: 'ev-1',
    groupId: 'g-1',
    dateJoined: '2026-06-01',
    dateLeft: '2026-06-10',
    headCount: 1,
    avgWeightKg: 400,
    ...overrides,
  };
}

function plainCtx(extra = {}) {
  return {
    unitSystem: 'metric',
    events: [{ id: 'ev-1' }],
    groups: [{ id: 'g-1', name: 'Herd' }],
    paddockWindows: [],
    locations: [],
    memberships: [],
    animals: [],
    animalClasses: [],
    animalWeightRecords: [],
    ...extra,
  };
}

function animalMember(weightKg, day = '2026-06-01') {
  return plainCtx({
    animals: [{ id: 'a-1', isBulk: false, classId: null }],
    memberships: [{ id: 'm-1', animalId: 'a-1', groupId: 'g-1', dateJoined: '2026-05-01', dateLeft: null }],
    animalWeightRecords: weightKg == null ? [] : [{
      animalId: 'a-1', weightKg, recordedAt: `${day}T12:00:00.000Z`,
    }],
  });
}

function q(testid) {
  return document.querySelector(`[data-testid="${testid}"]`);
}

function fire(node, type) {
  node.dispatchEvent(new Event(type, { bubbles: true }));
}

describe('helper', () => {
  it('1. recomputes as of dateLeft on a dateLeft-null copy and ignores a later weight', () => {
    const gw = Object.freeze(gwPlain({ avgWeightKg: 300, headCount: 1 }));
    const early = { animalId: 'a-1', weightKg: 320, recordedAt: '2026-06-01T12:00:00.000Z' };
    const after = { animalId: 'a-1', weightKg: 900, recordedAt: '2026-06-11T12:00:00.000Z' };
    const onLeave = { animalId: 'a-1', weightKg: 450, recordedAt: '2026-06-10T18:00:00.000Z' };
    const ctx = plainCtx({
      animals: [{ id: 'a-1', isBulk: false }],
      memberships: [{ id: 'm-1', animalId: 'a-1', groupId: 'g-1', dateJoined: '2026-05-01', dateLeft: null }],
      animalWeightRecords: [early, after],
    });
    const spy = vi.spyOn(animalDays, 'getLiveWindowAvgWeight');
    const preview = previewClosedWindowWeight(gw, ctx);
    expect(preview.recomputedAvgWeightKg).toBe(320);
    expect(preview.basisDate).toBe('2026-06-10');
    expect(gw.dateLeft).toBe('2026-06-10');
    expect(spy).toHaveBeenCalled();
    const [copy, opts] = spy.mock.calls[0];
    expect(copy).not.toBe(gw);
    expect(copy.dateLeft).toBeNull();
    expect(copy.id).toBe(gw.id);
    expect(opts.now).toBe('2026-06-10');
    const withLeaveDay = previewClosedWindowWeight(gw, {
      ...ctx, animalWeightRecords: [early, onLeave, after],
    });
    expect(withLeaveDay.recomputedAvgWeightKg).toBe(450);
  });

  it('2. counts a class default, and divides a bulk lot total by represented head', () => {
    const gw = gwPlain();
    const byDefault = previewClosedWindowWeight(gw, plainCtx({
      animals: [{ id: 'a-1', isBulk: false, classId: 'cls' }],
      animalClasses: [{ id: 'cls', defaultWeightKg: 500 }],
      memberships: [{ id: 'm-1', animalId: 'a-1', groupId: 'g-1', dateJoined: '2026-05-01', dateLeft: null }],
    }));
    expect(byDefault.recomputedAvgWeightKg).toBe(500);
    expect(byDefault.status).not.toBe('no-weights');

    const lot = { id: 'lot', isBulk: true, bulkHeadCount: 4, classId: 'cls' };
    const member = { id: 'm-lot', animalId: 'lot', groupId: 'g-1', dateJoined: '2026-05-01', dateLeft: null };
    const withRecord = previewClosedWindowWeight(gw, plainCtx({
      animals: [lot],
      animalClasses: [{ id: 'cls', defaultWeightKg: 100 }],
      memberships: [member],
      animalWeightRecords: [{ animalId: 'lot', weightKg: 800, recordedAt: '2026-06-01T12:00:00.000Z' }],
    }));
    expect(withRecord.recomputedAvgWeightKg).toBe(200);
    const byClass = previewClosedWindowWeight(gw, plainCtx({
      animals: [lot],
      animalClasses: [{ id: 'cls', defaultWeightKg: 100 }],
      memberships: [member],
    }));
    expect(byClass.recomputedAvgWeightKg).toBe(100);
  });

  it('3. returns no-weights instead of the stored average when nobody can be weighed', () => {
    const gw = gwPlain({ avgWeightKg: 400 });
    const gone = previewClosedWindowWeight(gw, plainCtx({
      animals: [{ id: 'a-1', isBulk: false }],
      memberships: [{
        id: 'm-1', animalId: 'a-1', groupId: 'g-1', dateJoined: '2026-05-01', dateLeft: '2026-06-10',
      }],
    }));
    expect(gone.status).toBe('no-weights');
    expect(gone.recomputedAvgWeightKg).toBeNull();
    expect(gone.deltaKg).toBeNull();
    expect(gone.proposedDmiKgDay).toBeNull();
    expect(gone.savedAvgWeightKg).toBe(400);

    const bare = previewClosedWindowWeight(gw, plainCtx({
      animals: [{ id: 'a-1', isBulk: false, classId: null }],
      memberships: [{ id: 'm-1', animalId: 'a-1', groupId: 'g-1', dateJoined: '2026-05-01', dateLeft: null }],
    }));
    expect(bare.status).toBe('no-weights');
    expect(bare.recomputedAvgWeightKg).toBeNull();
    expect(bare.membersConsidered).toBe(1);
    expect(bare.membersWithoutWeight).toBe(1);
  });

  it('4. treats a display-rounding tie as up to date in imperial and metric', () => {
    const gw = gwPlain({ avgWeightKg: 400 });
    const imperialTie = previewClosedWindowWeight(gw, { ...animalMember(400.1), unitSystem: 'imperial' });
    const imperialChange = previewClosedWindowWeight(gw, { ...animalMember(401), unitSystem: 'imperial' });
    expect(imperialTie.status).toBe('up-to-date');
    expect(imperialChange.status).toBe('changed');
    const metricTie = previewClosedWindowWeight(gw, { ...animalMember(400.4), unitSystem: 'metric' });
    const metricChange = previewClosedWindowWeight(gw, { ...animalMember(401), unitSystem: 'metric' });
    expect(metricTie.status).toBe('up-to-date');
    expect(metricChange.status).toBe('changed');
  });

  it('5. estimates DMI from the stored head count, with the right delta sign', () => {
    const up = previewClosedWindowWeight(gwPlain({ headCount: 10, avgWeightKg: 400 }), animalMember(450));
    expect(up.headCount).toBe(10);
    expect(up.savedDmiKgDay).toBeCloseTo(10 * 400 * 0.025, 5);
    expect(up.proposedDmiKgDay).toBeCloseTo(10 * 450 * 0.025, 5);
    expect(up.deltaKg).toBeGreaterThan(0);
    expect(up.dmiDeltaKgDay).toBeGreaterThan(0);
    const down = previewClosedWindowWeight(gwPlain({ headCount: 10, avgWeightKg: 500 }), animalMember(400));
    expect(down.savedDmiKgDay).toBeCloseTo(10 * 500 * 0.025, 5);
    expect(down.proposedDmiKgDay).toBeCloseTo(10 * 400 * 0.025, 5);
    expect(down.deltaKg).toBeLessThan(0);
    expect(down.dmiDeltaKgDay).toBeLessThan(0);
  });

  it('6. skips open windows, includes both range ends, and defaults to the last 90 days', () => {
    const open = previewClosedWindowWeight(gwPlain({ dateLeft: null }), animalMember(450));
    expect(open).toBeNull();
    const today = getLocalTodayStr();
    const start = addDays(today, -89);
    const before = addDays(today, -90);
    const rows = [
      gwPlain({ id: 'in-start', dateLeft: start, dateJoined: start }),
      gwPlain({ id: 'in-end', dateLeft: today, dateJoined: today }),
      gwPlain({ id: 'before', dateLeft: before, dateJoined: before }),
      gwPlain({ id: 'open', dateLeft: null, dateJoined: today }),
      gwPlain({ id: 'missing-event', eventId: 'gone', dateLeft: today, dateJoined: today }),
    ];
    const events = [{ id: 'ev-1' }];
    const listed = listClosedWindowsInRange({
      start, end: today, groupWindows: rows, events, ...plainCtx({ events }),
    });
    expect(listed.map((row) => row.windowId)).toEqual(['in-end', 'in-start']);
    const defaults = defaultClosedWindowRange();
    expect(defaults).toEqual({ end: today, start });
    const implied = listClosedWindowsInRange({
      groupWindows: rows, events, ...plainCtx({ events }),
    });
    expect(implied.map((row) => row.windowId)).toEqual(['in-end', 'in-start']);

    const alpha = { id: 'ev-a' };
    const zulu = { id: 'ev-z' };
    const sorted = listClosedWindowsInRange({
      start: '2026-06-01',
      end: '2026-06-10',
      events: [alpha, zulu],
      groupWindows: [
        gwPlain({ id: 'cows', eventId: 'ev-a', groupId: 'cows', dateLeft: '2026-06-10', dateJoined: '2026-06-02' }),
        gwPlain({ id: 'bulls', eventId: 'ev-a', groupId: 'bulls', dateLeft: '2026-06-10', dateJoined: '2026-06-03' }),
        gwPlain({ id: 'zulu', eventId: 'ev-z', groupId: 'cows', dateLeft: '2026-06-10', dateJoined: '2026-06-01' }),
        gwPlain({ id: 'older', eventId: 'ev-a', groupId: 'cows', dateLeft: '2026-06-09', dateJoined: '2026-06-01' }),
      ],
      groups: [{ id: 'cows', name: 'Cows' }, { id: 'bulls', name: 'Bulls' }],
      paddockWindows: [
        { eventId: 'ev-a', locationId: 'loc-a', dateOpened: '2026-06-01' },
        { eventId: 'ev-z', locationId: 'loc-z', dateOpened: '2026-06-01' },
      ],
      locations: [{ id: 'loc-a', name: 'Alpha' }, { id: 'loc-z', name: 'Zulu' }],
    });
    expect(sorted.map((row) => row.windowId)).toEqual(['bulls', 'cows', 'zulu', 'older']);
  });
});

describe.each(['imperial', 'metric'])('sheets (%s)', (unitSystem) => {
  const changedKg = 450;
  const tieKg = unitSystem === 'imperial' ? 400.1 : 400.4;

  function seedChanged(avg = 400, live = changedKg) {
    boot(unitSystem);
    addGroup('g-1', 'Herd A');
    addEventStay({ eventId: 'ev-1', pwId: 'pw-1', opened: '2026-06-01', closed: '2026-06-10' });
    addGw({
      id: 'gw-1', eventId: 'ev-1', groupId: 'g-1',
      dateJoined: '2026-06-01', dateLeft: '2026-06-10', headCount: 12, avgWeightKg: avg,
    });
    addAnimal({ id: 'a-1' });
    addMember({ id: 'm-1', animalId: 'a-1', groupId: 'g-1', dateJoined: '2026-05-01' });
    if (live != null) addWt({ id: 'w-1', animalId: 'a-1', day: '2026-06-01', kg: live });
    return rememberBasis();
  }

  function openAdjust() {
    openAdjustWindowWeightSheet(getById('eventGroupWindows', 'gw-1'), { unitSystem });
  }

  it('7. recompute save writes only the average weight', () => {
    const basis = seedChanged();
    openPastEventDetailSheet({ eventId: 'ev-1', paddockWindowId: 'pw-1' });
    const spy = vi.spyOn(storeMod, 'update');
    q('past-event-adjust-weights-gw-1').click();
    const save = q('adjust-weight-save');
    expect(save.disabled).toBe(false);
    save.click();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe('eventGroupWindows');
    expect(spy.mock.calls[0][1]).toBe('gw-1');
    expect(spy.mock.calls[0][2]).toEqual({ avgWeightKg: changedKg });
    expect(spy.mock.calls[0][5]).toBe('event_group_windows');
    const saved = getById('eventGroupWindows', 'gw-1');
    expect(saved.avgWeightKg).toBe(changedKg);
    expect(saved.headCount).toBe(12);
    expect(saved.dateJoined).toBe('2026-06-01');
    expect(saved.dateLeft).toBe('2026-06-10');
    expect(saved.timeJoined).toBeNull();
    expect(saved.timeLeft).toBeNull();
    expect(getAll('historicalAnimalBasis').map((row) => ({ ...row }))).toEqual(basis);
    expect(q('adjust-weight-saved-toast').textContent).toContain('Herd A');
    expect(q('adjust-weight-saved-toast').textContent).toContain('→');
    expect(q('past-event-weight-status-gw-1').textContent).toBe('Up to date');
    expect(document.getElementById('adjust-window-weight-wrap').classList.contains('open')).toBe(false);
  });

  it('8. manual override converts imperial pounds and rejects 0, negative, and empty', () => {
    seedChanged();
    const spy = vi.spyOn(storeMod, 'update');
    openAdjust();
    q('adjust-weight-mode-manual').click();
    fire(q('adjust-weight-mode-manual'), 'change');
    const input = q('adjust-weight-manual-input');
    for (const bad of ['', '0', '-4']) {
      input.value = bad;
      fire(input, 'input');
      expect(q('adjust-weight-status').textContent).toBe('Enter a weight greater than 0.');
      expect(q('adjust-weight-save').disabled).toBe(true);
      q('adjust-weight-save').click();
    }
    expect(spy).not.toHaveBeenCalled();
    expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(400);
    const typed = unitSystem === 'imperial' ? '1000' : '455';
    input.value = typed;
    fire(input, 'input');
    expect(q('adjust-weight-save').disabled).toBe(false);
    q('adjust-weight-save').click();
    expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(manualWeightToKg(typed, unitSystem));
    if (unitSystem === 'imperial') {
      expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(convert(1000, 'weight', 'toMetric'));
    } else {
      expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(455);
    }
  });

  it('9. writes nothing on input, change, blur, radio, Cancel, backdrop, or Escape', () => {
    seedChanged();
    const spy = vi.spyOn(storeMod, 'update');
    openAdjust();
    const input = q('adjust-weight-manual-input');
    input.value = '700';
    fire(input, 'input');
    fire(input, 'change');
    fire(input, 'blur');
    fire(q('adjust-weight-mode-manual'), 'change');
    fire(q('adjust-weight-mode-recompute'), 'change');
    q('adjust-weight-cancel').click();
    expect(document.getElementById('adjust-window-weight-wrap').classList.contains('open')).toBe(false);
    openAdjust();
    document.getElementById('adjust-window-weight-wrap').querySelector('.sheet-backdrop').click();
    openAdjust();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('adjust-window-weight-wrap').classList.contains('open')).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(400);
    openAdjustWindowWeightSheet({ ...getById('eventGroupWindows', 'gw-1'), dateLeft: null });
    expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(400);
  });

  it('10. refuses a stale preview and a thrown write', () => {
    seedChanged();
    openAdjust();
    realUpdate(
      'eventGroupWindows', 'gw-1', { avgWeightKg: 410 },
      GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows',
    );
    q('adjust-weight-save').click();
    expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(410);
    expect(q('adjust-weight-status').textContent).toBe(
      'Weights changed since this preview. Check the new values and save again.',
    );
    resetAdjustWindowWeightSheet();
    _reset();
    seedChanged();
    openAdjust();
    addWt({ id: 'w-2', animalId: 'a-1', day: '2026-06-09', kg: 900 });
    q('adjust-weight-save').click();
    expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(400);
    expect(q('adjust-weight-status').textContent).toBe(
      'Weights changed since this preview. Check the new values and save again.',
    );
    resetAdjustWindowWeightSheet();
    openAdjust();
    vi.spyOn(storeMod, 'update').mockImplementation(() => {
      throw new Error('disk');
    });
    q('adjust-weight-save').click();
    expect(q('adjust-weight-status').textContent).toBe("Couldn't save. Nothing was changed.");
    expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(400);
    expect(document.getElementById('adjust-window-weight-wrap').classList.contains('open')).toBe(true);
  });

  it('11. no-weights starts on Manual and saves a typed weight', () => {
    boot(unitSystem);
    addGroup('g-1', 'Herd A');
    addEventStay({ eventId: 'ev-1', pwId: 'pw-1', opened: '2026-06-01', closed: '2026-06-10' });
    addGw({
      id: 'gw-1', eventId: 'ev-1', groupId: 'g-1',
      dateJoined: '2026-06-01', dateLeft: '2026-06-10', headCount: 4, avgWeightKg: 400,
    });
    openAdjust();
    expect(q('adjust-weight-mode-recompute').disabled).toBe(true);
    expect(q('adjust-weight-mode-manual').checked).toBe(true);
    const input = q('adjust-weight-manual-input');
    expect(input.value).toBe(weightInputValue(400, unitSystem));
    if (unitSystem === 'imperial') expect(input.value).not.toBe('400');
    expect(q('adjust-weight-preview').textContent).toContain('No weights available');
    expect(q('adjust-weight-preview').textContent).toContain('Enter a weight manually.');
    const typed = unitSystem === 'imperial' ? '900' : '455';
    input.value = typed;
    fire(input, 'input');
    expect(q('adjust-weight-save').disabled).toBe(false);
    q('adjust-weight-save').click();
    expect(getById('eventGroupWindows', 'gw-1').avgWeightKg).toBe(manualWeightToKg(typed, unitSystem));
    expect(getById('eventGroupWindows', 'gw-1').headCount).toBe(4);
  });

  function seedBatchTrio() {
    boot(unitSystem);
    addLocation('loc-2', 'South Field');
    const today = getLocalTodayStr();
    const specs = [
      ['changed', 'Changed Herd', today, 400, changedKg],
      ['current', 'Current Herd', addDays(today, -1), 400, tieKg],
      ['missing', 'Empty Herd', addDays(today, -2), 400, null],
    ];
    for (const [id, name, day, saved, live] of specs) {
      addGroup(`g-${id}`, name);
      addEventStay({
        eventId: `ev-${id}`, pwId: `pw-${id}`,
        locationId: id === 'current' ? 'loc-2' : LOC,
        opened: addDays(day, -5), closed: day,
      });
      addGw({
        id: `gw-${id}`, eventId: `ev-${id}`, groupId: `g-${id}`,
        dateJoined: addDays(day, -5), dateLeft: day, headCount: 6, avgWeightKg: saved,
      });
      if (live != null) {
        addAnimal({ id: `a-${id}` });
        addMember({ id: `m-${id}`, animalId: `a-${id}`, groupId: `g-${id}`, dateJoined: addDays(day, -9) });
        addWt({ id: `w-${id}`, animalId: `a-${id}`, day: addDays(day, -3), kg: live });
      }
    }
    return rememberBasis();
  }

  function check(id) {
    return q(`refresh-weights-check-${id}`);
  }

  it('12. batch defaults, select all, deselect, and manual no-weights checks', () => {
    seedBatchTrio();
    document.body.appendChild(renderToolsSection(OP));
    const row = q('tools-refresh-past-weights-row');
    expect(row.textContent).toContain('Refresh past event weights');
    expect(row.textContent).toContain('Recompute the saved average weight on past group stays from animal weights, as of each stay\'s leave date. You review every change before saving.');
    q('tools-refresh-past-weights-open').click();
    expect(document.getElementById('refresh-past-weights-wrap').classList.contains('open')).toBe(true);
    expect(check('gw-changed').checked).toBe(true);
    expect(check('gw-current').checked).toBe(false);
    expect(check('gw-missing').checked).toBe(false);
    expect(check('gw-missing').disabled).toBe(true);
    expect(q('refresh-weights-summary').textContent).toBe(
      '1 selected of 3 past group stays · 1 changed · 1 up to date · 1 with no weights available',
    );
    check('gw-current').checked = true;
    fire(check('gw-current'), 'change');
    q('refresh-weights-select-changed').click();
    expect(check('gw-changed').checked).toBe(true);
    expect(check('gw-current').checked).toBe(true);
    expect(check('gw-missing').checked).toBe(false);
    q('refresh-weights-deselect-all').click();
    expect(check('gw-changed').checked).toBe(false);
    expect(check('gw-current').checked).toBe(false);
    expect(check('gw-missing').checked).toBe(false);
    expect(q('refresh-weights-save').disabled).toBe(true);

    const manual = q('refresh-weights-manual-gw-missing');
    manual.value = unitSystem === 'imperial' ? '800' : '360';
    fire(manual, 'input');
    expect(check('gw-missing').disabled).toBe(false);
    expect(check('gw-missing').checked).toBe(true);
    expect(q('refresh-weights-proposed-gw-missing').textContent).toBe(
      formatMeasure(manualWeightToKg(manual.value, unitSystem), 'weight', { unitSystem }),
    );
    manual.value = '';
    fire(manual, 'input');
    expect(check('gw-missing').disabled).toBe(true);
    expect(check('gw-missing').checked).toBe(false);
    manual.value = '0';
    fire(manual, 'input');
    expect(q('refresh-weights-error-gw-missing').textContent).toBe('Enter a weight greater than 0.');
    expect(check('gw-missing').checked).toBe(false);

    check('gw-changed').checked = false;
    fire(check('gw-changed'), 'change');
    const end = q('refresh-weights-end');
    end.value = addDays(getLocalTodayStr(), 1);
    fire(end, 'change');
    expect(check('gw-changed').checked).toBe(true);
    expect(check('gw-current').checked).toBe(false);

    const start = q('refresh-weights-start');
    start.value = addDays(getLocalTodayStr(), 3);
    fire(start, 'change');
    expect(q('refresh-weights-summary').textContent).toBe('Choose a From date on or before the To date.');
    expect(q('refresh-weights-empty')).toBeNull();
    expect(q('refresh-weights-save').disabled).toBe(true);
    const startAgain = q('refresh-weights-start');
    const endAgain = q('refresh-weights-end');
    startAgain.value = '2001-01-01';
    endAgain.value = '2001-01-10';
    fire(endAgain, 'change');
    expect(q('refresh-weights-empty').textContent).toBe('No past group stays left in this date range.');
    expect(q('refresh-weights-summary').textContent).not.toContain('Choose a From');
  });

  function addOtherChanged() {
    const day = addDays(getLocalTodayStr(), -3);
    addGroup('g-other', 'Other Herd');
    addEventStay({
      eventId: 'ev-other', pwId: 'pw-other', opened: addDays(day, -5), closed: day,
    });
    addGw({
      id: 'gw-other', eventId: 'ev-other', groupId: 'g-other',
      dateJoined: addDays(day, -5), dateLeft: day, headCount: 6, avgWeightKg: 400,
    });
    addAnimal({ id: 'a-other' });
    addMember({ id: 'm-other', animalId: 'a-other', groupId: 'g-other', dateJoined: addDays(day, -9) });
    addWt({ id: 'w-other', animalId: 'a-other', day: addDays(day, -3), kg: 480 });
  }

  it('13–14. save selected writes changed rows, counts skips and stale rows, and keeps head count', () => {
    const basis = seedBatchTrio();
    addOtherChanged();
    openRefreshPastWeightsSheet(OP);
    check('gw-current').checked = true;
    fire(check('gw-current'), 'change');
    const spy = vi.spyOn(storeMod, 'update');
    realUpdate(
      'eventGroupWindows', 'gw-other', { avgWeightKg: 420 },
      GwEntity.validate, GwEntity.toSupabaseShape, 'event_group_windows',
    );
    q('refresh-weights-save').click();
    const writes = spy.mock.calls.filter((call) => call[2] && Object.hasOwn(call[2], 'avgWeightKg'));
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((call) => Object.keys(call[2]).length === 1)).toBe(true);
    expect(getById('eventGroupWindows', 'gw-changed').avgWeightKg).toBe(changedKg);
    expect(getById('eventGroupWindows', 'gw-changed').headCount).toBe(6);
    expect(getById('eventGroupWindows', 'gw-other').avgWeightKg).toBe(420);
    expect(getById('eventGroupWindows', 'gw-other').headCount).toBe(6);
    expect(getById('eventGroupWindows', 'gw-current').avgWeightKg).toBe(400);
    expect(getById('eventGroupWindows', 'gw-current').headCount).toBe(6);
    expect(q('refresh-weights-result').textContent).toBe(
      'Saved 1 · Skipped 1 unchanged · Not saved 1 because weights changed since the preview',
    );
    expect(getAll('historicalAnimalBasis').map((row) => ({ ...row }))).toEqual(basis);
  });

  it('13. a thrown batch write restores rows already written in that save', () => {
    const basis = seedBatchTrio();
    addOtherChanged();
    openRefreshPastWeightsSheet(OP);
    vi.spyOn(storeMod, 'update').mockImplementation((type, id, changes, ...rest) => {
      if (id === 'gw-other') throw new Error('disk');
      return realUpdate(type, id, changes, ...rest);
    });
    q('refresh-weights-save').click();
    expect(q('refresh-weights-result').textContent).toBe("Couldn't save. Nothing was changed.");
    expect(getById('eventGroupWindows', 'gw-changed').avgWeightKg).toBe(400);
    expect(getById('eventGroupWindows', 'gw-other').avgWeightKg).toBe(400);
    expect(getById('eventGroupWindows', 'gw-changed').headCount).toBe(6);
    expect(getAll('historicalAnimalBasis').map((row) => ({ ...row }))).toEqual(basis);
  });

  it('16. Group weights lists closed windows and stays off when every window is open', () => {
    seedChanged();
    addGroup('g-open', 'Still Here');
    addGw({
      id: 'gw-open', eventId: 'ev-1', groupId: 'g-open',
      dateJoined: '2026-06-02', dateLeft: null, headCount: 3, avgWeightKg: 380,
    });
    openPastEventDetailSheet({ eventId: 'ev-1', paddockWindowId: 'pw-1' });
    expect(q('past-event-detail-location-value').textContent).toContain('North Field');
    expect(q('past-event-weight-heading').textContent).toBe('Group weights');
    const row = q('past-event-weight-row-gw-1');
    expect(row.textContent).toContain('Herd A');
    expect(row.textContent).toContain('12 head');
    expect(row.textContent).toContain(formatMeasure(400, 'weight', { unitSystem }));
    expect(row.textContent).toContain(formatShortDate('2026-06-01'));
    expect(row.textContent).toContain(formatShortDate('2026-06-10'));
    expect(q('past-event-weight-status-gw-1').textContent).toBe('Changed since saved');
    expect(q('past-event-adjust-weights-gw-1').textContent).toBe('Adjust weights');
    expect(q('past-event-adjust-weights-gw-1').getAttribute('aria-label')).toBe(
      `Adjust weights for Herd A, ${formatShortDate('2026-06-01')} to ${formatShortDate('2026-06-10')}`,
    );
    expect(q('past-event-weight-row-gw-open')).toBeNull();
    expect(q('past-event-detail-opening-heading')).toBeTruthy();

    resetPastEventDetailSheet();
    document.body.innerHTML = '';
    _reset();
    boot(unitSystem);
    addGroup('g-open', 'Still Here');
    put('events', EventEntity, {
      id: 'ev-open', operationId: OP, farmId: FARM, dateOut: null,
    }, 'events');
    put('eventPaddockWindows', PwEntity, {
      id: 'pw-open', operationId: OP, eventId: 'ev-open', locationId: LOC,
      dateOpened: '2026-06-01', dateClosed: null,
    }, 'event_paddock_windows');
    addGw({
      id: 'gw-open', eventId: 'ev-open', groupId: 'g-open',
      dateJoined: '2026-06-01', dateLeft: null, headCount: 3, avgWeightKg: 380,
    });
    openPastEventDetailSheet({ eventId: 'ev-open', paddockWindowId: 'pw-open' });
    expect(q('past-event-weight-heading')).toBeNull();
    expect(q('past-event-detail-groups-value').textContent).toContain('Still Here');
  });

  it('17. delta labels carry a sign and a direction word, and status is text', () => {
    const heavier = weightDeltaLabel(450, 400, unitSystem);
    const lighter = weightDeltaLabel(300, 400, unitSystem);
    expect(heavier.text).toContain('+');
    expect(heavier.text).toContain('increase');
    expect(lighter.text).toContain('\u2212');
    expect(lighter.text).toContain('decrease');
    expect(heavier.triangle).toBe('\u25B2');
    expect(lighter.triangle).toBe('\u25BC');
    expect(weightDeltaLabel(400, 400, unitSystem).text).toBe('= Up to date');
    expect(weightDeltaLabel(null, 400, unitSystem).text).toBe('— No weights available');
    const dmi = dmiDeltaLabel(12, 9, unitSystem);
    expect(dmi.text).toContain('/day');
    expect(dmi.text).toContain('increase');
    seedChanged();
    openAdjust();
    const preview = q('adjust-weight-preview');
    expect(preview.textContent).toMatch(/\+|−/);
    expect(preview.textContent).toMatch(/increase|decrease/);
    expect(preview.querySelector('[aria-hidden="true"]')).toBeTruthy();
    expect(preview.textContent).toContain('Est. DMI:');
    expect(preview.textContent).toContain('per day');
    q('past-event-weight-status-gw-1');
    openPastEventDetailSheet({ eventId: 'ev-1', paddockWindowId: 'pw-1' });
    const status = q('past-event-weight-status-gw-1');
    expect(status.textContent).toBe('Changed since saved');
    expect(status.className).not.toMatch(/red|green|amber/);
  });
});

describe('edit dialog and schema', () => {
  it('15. blur writes nothing, Save still writes an open join date, and a closed window opens nothing', () => {
    boot('metric');
    addGroup('g-1', 'Herd A');
    put('events', EventEntity, {
      id: 'ev-1', operationId: OP, farmId: FARM, dateOut: null,
    }, 'events');
    put('eventPaddockWindows', PwEntity, {
      id: 'pw-1', operationId: OP, eventId: 'ev-1', locationId: LOC, dateOpened: '2026-06-01',
    }, 'event_paddock_windows');
    addGw({
      id: 'gw-open', eventId: 'ev-1', groupId: 'g-1',
      dateJoined: '2026-06-01', dateLeft: null, headCount: 4, avgWeightKg: 400,
    });
    const event = getById('events', 'ev-1');
    openEditGroupWindowDialog(getById('eventGroupWindows', 'gw-open'), event, OP);
    const dateInput = document.querySelector('#edit-gw-panel input[type="date"]');
    dateInput.value = '2026-06-05';
    for (const input of document.querySelectorAll('#edit-gw-panel input')) {
      fire(input, 'input');
      fire(input, 'change');
      fire(input, 'blur');
    }
    expect(getById('eventGroupWindows', 'gw-open').dateJoined).toBe('2026-06-01');
    [...document.querySelectorAll('#edit-gw-panel button')].find((btn) => btn.textContent === 'Save').click();
    expect(getById('eventGroupWindows', 'gw-open').dateJoined).toBe('2026-06-05');
    expect(getById('eventGroupWindows', 'gw-open').avgWeightKg).toBe(400);
    expect(getById('eventGroupWindows', 'gw-open').headCount).toBe(4);

    document.body.innerHTML = '';
    addGw({
      id: 'gw-closed', eventId: 'ev-1', groupId: 'g-1',
      dateJoined: '2026-05-01', dateLeft: '2026-05-20', headCount: 4, avgWeightKg: 390,
    });
    const before = { ...getById('eventGroupWindows', 'gw-closed') };
    const spy = vi.spyOn(storeMod, 'update');
    openEditGroupWindowDialog(getById('eventGroupWindows', 'gw-closed'), event, OP);
    expect(document.getElementById('edit-gw-wrap')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(getById('eventGroupWindows', 'gw-closed')).toMatchObject({
      dateJoined: before.dateJoined,
      dateLeft: before.dateLeft,
      headCount: before.headCount,
      avgWeightKg: before.avgWeightKg,
    });
  });

  it('18. released schema stays 76 and held versions stay [77]', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    expect(TOOL_VERSION).toBe('16');
    const demo = fs.readFileSync('scripts/demo-clone.mjs', 'utf8');
    expect(demo).toContain('export const TARGET_SCHEMA_VERSION = 76;');
  });
});
