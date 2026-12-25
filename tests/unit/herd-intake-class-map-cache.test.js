/**
 * groupDayMembers pass-memo hit guard.
 * herd_intake group scope calls allocatedIntake once per group inside one metrics
 * pass, with animalClasses as an array. A new class object on every
 * eventDayDemandRowsFn call makes classesKey miss and rescan memberships.
 * The row loader copies fake-DB rows into a new array, so this drives the same
 * allocatedIntake call through the metrics pass with a counting memberships proxy.
 */
import { describe, it, expect } from 'vitest';
import { allocatedIntake } from '../../src/calcs/allocated-intake.js';
import { inMetricsPass } from '../../src/calcs/metrics-memo.js';
import { eachDate, withZone } from '../../src/calcs/primitives/time.js';
import * as AnimalClass from '../../src/entities/animal-class.js';
import * as Animal from '../../src/entities/animal.js';
import * as AnimalWeight from '../../src/entities/animal-weight-record.js';
import * as Calving from '../../src/entities/animal-calving-record.js';
import * as Group from '../../src/entities/group.js';
import * as Membership from '../../src/entities/animal-group-membership.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindow from '../../src/entities/event-paddock-window.js';
import * as GroupWindow from '../../src/entities/event-group-window.js';
import * as Location from '../../src/entities/location.js';

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OP = uid(1);
const FARM = uid(2);
const CALVED_AT = '2026-03-15T15:00:00.000Z';

const SPANS = [
  ['2026-06-01', '2026-06-10'],
  ['2026-06-11', '2026-06-20'],
  ['2026-06-21', '2026-06-30'],
];

function countingMemberships(rows) {
  let scans = 0;
  const array = new Proxy(rows, {
    get(target, prop, receiver) {
      if (prop === Symbol.iterator) {
        scans += 1;
        return target[Symbol.iterator].bind(target);
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { array, get scans() { return scans; } };
}

function seasonFixture() {
  let n = 10;
  const next = () => uid(n++);
  const cowClass = AnimalClass.create({
    id: next(), operationId: OP, name: 'Beef Cow', species: 'beef_cattle', role: 'cow',
    defaultWeightKg: 500, dmiPct: 2.5, dmiPctLactating: 3,
  });
  const location = Location.create({
    id: next(), operationId: OP, farmId: FARM, name: 'North Pasture', type: 'land', landUse: 'pasture', areaHectares: 4,
  });
  const groups = [0, 1, 2].map((i) => Group.create({ id: next(), operationId: OP, name: `Herd ${i + 1}` }));
  const animals = [];
  const weights = [];
  const calvings = [];
  const membershipRows = [];
  for (const group of groups) {
    for (let i = 0; i < 2; i += 1) {
      const animal = Animal.create({
        id: next(), operationId: OP, classId: cowClass.id, sex: 'female', tagNum: `${group.name}-${i}`, active: true,
      });
      animals.push(animal);
      weights.push(AnimalWeight.create({
        id: next(), operationId: OP, animalId: animal.id, weightKg: 500, recordedAt: '2026-01-15T15:00:00.000Z', source: 'manual',
      }));
      calvings.push(Calving.create({
        id: next(), operationId: OP, damId: animal.id, calvedAt: CALVED_AT, stillbirth: false,
      }));
      membershipRows.push(Membership.create({
        id: next(), operationId: OP, groupId: group.id, animalId: animal.id, dateJoined: '2026-01-01',
      }));
    }
  }
  const events = [];
  const paddockWindows = [];
  const groupWindows = [];
  for (const [start, end] of SPANS) {
    const event = EventEntity.create({ id: next(), operationId: OP, farmId: FARM, dateOut: end, timeOut: '08:00' });
    events.push(event);
    paddockWindows.push(PaddockWindow.create({
      id: next(), operationId: OP, eventId: event.id, locationId: location.id,
      dateOpened: start, timeOpened: '08:00', dateClosed: end, timeClosed: '08:00',
    }));
    for (const group of groups) {
      groupWindows.push(GroupWindow.create({
        id: next(), operationId: OP, eventId: event.id, groupId: group.id,
        dateJoined: start, timeJoined: '08:00', dateLeft: end, timeLeft: '08:00',
        headCount: 2, avgWeightKg: 500,
      }));
    }
  }
  const counted = countingMemberships(membershipRows);
  const animalClasses = [cowClass];
  const metricCtx = {
    events,
    paddockWindows,
    groupWindows,
    memberships: counted.array,
    animals,
    animalClasses,
    animalWeightRecords: weights,
    calvingRecords: calvings,
    animalLactationPeriods: [],
    locations: [location],
    feedEntries: [],
    feedChecks: [],
    feedCheckItems: [],
    batches: [],
    feedTypes: [],
    today: '2026-07-01',
  };
  const distinctPairs = events.reduce((sum, event, i) => {
    const [start, end] = SPANS[i];
    const windows = groupWindows.filter((gw) => gw.eventId === event.id).length;
    return sum + eachDate(start, end).length * windows;
  }, 0);
  return { groups, events, metricCtx, counted, distinctPairs };
}

describe('groupDayMembers class-map cache', () => {
  it('scans memberships about once per group-window day, not again on repeated group intake', () => {
    const { groups, events, metricCtx, counted, distinctPairs } = seasonFixture();
    const windowStart = '2026-06-01';
    const countedThrough = '2026-06-30';
    let afterFirst = 0;
    withZone('America/New_York', () => inMetricsPass(() => {
      allocatedIntake({
        events, metricCtx, windowStart, countedThrough, groupId: groups[0].id,
      });
      afterFirst = counted.scans;
      for (let round = 0; round < 5; round += 1) {
        for (const group of groups) {
          allocatedIntake({
            events, metricCtx, windowStart, countedThrough, groupId: group.id,
          });
        }
      }
    }));
    const extra = counted.scans - afterFirst;
    expect(distinctPairs).toBe(90);
    expect(afterFirst, `first pass scans ${afterFirst}, distinct pairs ${distinctPairs}`).toBeGreaterThanOrEqual(distinctPairs);
    expect(afterFirst, `first pass scans ${afterFirst}, distinct pairs ${distinctPairs}`).toBeLessThanOrEqual(distinctPairs * 3);
    expect(extra, `membership scans grew by ${extra} after the first pass (${afterFirst} scans)`).toBe(0);
  });
});
