import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Brief §3.6 E @ 9af54f04, Tim card t2166s8658: one exported constant
// DEFAULT_UNTIMED_TIME. Mocked here to 06:00 to prove every in-scope path
// reads it (the real value is '12:00').
vi.mock('../../src/calcs/partial-day-demand.js', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, DEFAULT_UNTIMED_TIME: '06:00' };
});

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
import { computeEventNpkToDate } from '../../src/calcs/event-npk.js';
import { computeBaleNpk } from '../../src/calcs/bale-npk.js';
import { computeLocationMetrics, baseEventAllocationForMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { DEFAULT_UNTIMED_TIME } from '../../src/calcs/partial-day-demand.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';

const OP = '00000000-0000-0000-0000-000000305c01';
const FARM = '00000000-0000-0000-0000-000000305c02';
const EVT = '00000000-0000-0000-0000-000000305c03';
const LOC = '00000000-0000-0000-0000-000000305c04';
const PW = '00000000-0000-0000-0000-000000305c05';
const GROUP = '00000000-0000-0000-0000-000000305c06';
const CLS = '00000000-0000-0000-0000-000000305c07';
const GW = '00000000-0000-0000-0000-000000305c08';

function put(store, entity, table, row) {
  add(store, entity.create(row), entity.validate, entity.toSupabaseShape, table);
}

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => {
  _reset();
  localStorage.clear();
  put('operations', OperationEntity, 'operations', { id: OP, name: 'Op', unitSystem: 'imperial' });
  put('farms', FarmEntity, 'farms', { id: FARM, operationId: OP, name: 'Farm' });
  put('farmSettings', FarmSettingEntity, 'farm_settings', { farmId: FARM, operationId: OP });
  put('locations', LocationEntity, 'locations', { id: LOC, operationId: OP, farmId: FARM, name: 'B-1', type: 'land', landUse: 'pasture', areaHectares: 2 });
  put('animalClasses', AnimalClassEntity, 'animal_classes', { id: CLS, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow', defaultWeightKg: 450, dmiPct: 2.5 });
  // Untimed open and untimed close: Oct 1 → Oct 3.
  put('events', EventEntity, 'events', { id: EVT, operationId: OP, farmId: FARM, type: 'graze', dateIn: '2026-10-01', dateOut: '2026-10-03', timeOut: null });
  put('eventPaddockWindows', PaddockWindowEntity, 'event_paddock_windows', {
    id: PW, operationId: OP, eventId: EVT, locationId: LOC,
    dateOpened: '2026-10-01', timeOpened: null, dateClosed: '2026-10-03', timeClosed: null, areaPct: 100, noPasture: true,
  });
  put('groups', GroupEntity, 'groups', { id: GROUP, operationId: OP, farmId: FARM, name: 'Herd' });
  const gw = GroupWindowEntity.create({
    id: GW, operationId: OP, eventId: EVT, groupId: GROUP, animalClassId: CLS,
    dateJoined: '2026-10-01', timeJoined: null, dateLeft: '2026-10-03', timeLeft: null,
    headCount: 10, avgWeightKg: 450,
  });
  add('eventGroupWindows', gw, GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
});

const lb = (x) => ((x.nKg ?? 0) + (x.pKg ?? 0) + (x.kKg ?? 0)) * 2.2046226218;

describe('Brief §3.6 E — changing DEFAULT_UNTIMED_TIME moves every in-scope path (card t2166s8658)', () => {
  it('with the constant at 06:00, event NPK, Locations and MAP-3 all count 1.25 days (0.75 open + 1 + 0.25 close)', () => {
    expect(DEFAULT_UNTIMED_TIME).toBe('06:00');
    const event = getById('events', EVT);
    const ctx = {
      today: '2026-10-10',
      events: [event],
      paddockWindows: getAll('eventPaddockWindows'),
      groupWindows: getAll('eventGroupWindows'),
      animalClasses: getAll('animalClasses'),
    };
    const dayLb = lb(computeEventNpkToDate(event, { today: '2026-10-10' }));
    const alloc = baseEventAllocationForMetrics(event, ctx);
    expect(alloc.byDate.get('2026-10-01').frac).toBeCloseTo(0.75, 4);
    expect(alloc.byDate.get('2026-10-02').frac).toBeCloseTo(1, 4);
    expect(alloc.byDate.get('2026-10-03').frac).toBeCloseTo(0.25, 4);

    const loc = getById('locations', LOC);
    const locations = lb(computeLocationMetrics(loc, { ...ctx, windowStart: '2026-10-01', windowEnd: '2026-10-03', linkEvents: [event] }));
    const map3 = lb(computeBaleNpk(loc, { ...ctx, windowStart: '2026-10-01', windowEnd: '2026-10-03' }));
    expect(dayLb).toBeGreaterThan(0);
    expect(locations).toBeCloseTo(dayLb, 6);
    expect(map3).toBeCloseTo(dayLb, 6);
  });
});
