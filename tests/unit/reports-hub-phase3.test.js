import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { readMainCssSource } from '../helpers/main-css-source.js';
import '../../src/calcs/register-all.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { computeDmiByAnimal } from '../../src/calcs/dmi-by-animal-report.js';
import { computeDmiByGroup } from '../../src/calcs/dmi-by-group-report.js';
import { dmiByAnimalCsvModel, renderDmiByAnimalReport } from '../../src/features/reports/dmi-by-animal-report.js';
import { renderReportsScreen, REPORT_ROUTE_KEYS } from '../../src/features/reports/index.js';
import { toCsv, csvFilename } from '../../src/utils/csv.js';
import { _reset, add } from '../../src/data/store.js';
const seedCollection = (col, rows) => rows.forEach((r) => add(col, r, () => ({ valid: true }), (x) => x, col));
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import { setUnitSystem } from '../../src/utils/preferences.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';

function baseLocations() {
  return [
    { id: 'loc1', name: 'North Paddock', type: 'land', landUse: 'pasture', areaHectares: 4, archived: false },
  ];
}

function baseClasses() {
  return [
    { id: 'cls-cow', name: 'Cow', species: 'beef_cattle', defaultWeightKg: 500, dmiPct: 2.5, dmiPctLactating: 3.0 },
    { id: 'cls-calf', name: 'Calf', species: 'beef_cattle', defaultWeightKg: 200, dmiPct: 2.0 },
    { id: 'cls-noweight', name: 'Unweighed', species: 'beef_cattle', defaultWeightKg: null, dmiPct: 2.5 },
  ];
}

function makeFeedEntry({ id, eventId, date, quantity = 1, weightPerUnitKgSnapshot = 400, dmPctSnapshot = 85 }) {
  return {
    id,
    eventId,
    date,
    entryType: 'delivery',
    quantity,
    unitSnapshot: 'round_bale',
    weightPerUnitKgSnapshot,
    dmPctSnapshot,
  };
}

function makeSimpleFixture({
  groups,
  animals,
  memberships,
  animalWeightRecords = [],
  calvingRecords = [],
  animalLactationPeriods = [],
  events,
  groupWindows,
  paddockWindows,
  feedEntries = [],
  historicalAnimalBasis = [],
  historicalFeedings = [],
}) {
  const animalClasses = baseClasses();
  const locations = baseLocations();
  const metricCtx = {
    events,
    paddockWindows,
    groupWindows,
    memberships,
    animals,
    animalClasses,
    animalWeightRecords,
    calvingRecords,
    animalLactationPeriods,
    locations,
    feedEntries,
    feedChecks: [],
    feedCheckItems: [],
    batches: [],
    feedTypes: [{ id: 'ft1', name: 'Hay' }],
    forageTypes: [],
    batchNutritionalProfiles: [],
    historicalAnimalBasis,
    historicalFeedings,
    today: '2026-06-30',
  };
  return {
    groups,
    groupWindows,
    events,
    metricCtx,
    memberships,
    animals,
    animalClasses,
    animalWeightRecords,
    calvingRecords,
    animalLactationPeriods,
    historicalAnimalBasis,
    historicalFeedings,
  };
}

describe('Reports Hub Phase 3 — REP-3 DMI by animal', () => {
  beforeEach(() => {
    setLocale('en', en);
    _reset();
    localStorage.clear();
    document.body.innerHTML = '';
    const OP = '00000000-0000-0000-0000-0000000000aa';
    const FARM = '00000000-0000-0000-0000-0000000000bb';
    add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric', timezone: 'America/New_York' }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Oak Ridge Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    setUnitSystem('metric');
  });

  it('registers REP-3 in calc_registry', () => {
    const entry = getCalcByName('REP-3');
    expect(entry).toBeTruthy();
    expect(entry.category).toBe('dmi');
    expect(entry.title).toBe('DMI by animal');
    expect(typeof entry.fn).toBe('function');
  });

  it('reconciles per group with REP-2 computeDmiByGroup within 1e-6 for multi-group, multi-class, and lactating animals', () => {
    const groups = [
      { id: 'g1', name: 'Main Herd', headCount: 2, avgWeightKg: 500 },
      { id: 'g2', name: 'Heifers', headCount: 1, avgWeightKg: 350 },
    ];
    const animals = [
      { id: 'a1', name: 'Bessie', tag: '101', classId: 'cls-cow', sex: 'female' },
      { id: 'a2', name: 'Daisy', tag: '102', classId: 'cls-cow', sex: 'female' },
      { id: 'a3', name: 'Clover', tag: '201', classId: 'cls-calf', sex: 'female' },
    ];
    const memberships = [
      { animalId: 'a1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
      { animalId: 'a2', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
      { animalId: 'a3', groupId: 'g2', dateJoined: '2026-05-01', dateLeft: null },
    ];
    const animalWeightRecords = [
      { animalId: 'a1', weightKg: 600, recordedAt: '2026-05-01T08:00:00Z' },
      { animalId: 'a2', weightKg: 400, recordedAt: '2026-05-01T08:00:00Z' },
      { animalId: 'a3', weightKg: 300, recordedAt: '2026-05-01T08:00:00Z' },
    ];
    const calvingRecords = [
      { id: 'c1', damId: 'a1', calvedAt: '2026-04-15' },
    ];
    const events = [
      { id: 'ev1', name: 'Spring Graze', dateIn: '2026-05-01', dateOut: '2026-05-05' },
    ];
    const groupWindows = [
      { id: 'gw1', eventId: 'ev1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
      { id: 'gw2', eventId: 'ev1', groupId: 'g2', dateJoined: '2026-05-01', dateLeft: null },
    ];
    const paddockWindows = [
      { id: 'pw1', eventId: 'ev1', locationId: 'loc1', dateOpened: '2026-05-01', dateClosed: '2026-05-05', areaPct: 100 },
    ];
    const feedEntries = [
      makeFeedEntry({ id: 'fe1', eventId: 'ev1', date: '2026-05-02', quantity: 1, weightPerUnitKgSnapshot: 100, dmPctSnapshot: 80 }),
    ];

    const fix = makeSimpleFixture({
      groups, animals, memberships, animalWeightRecords, calvingRecords, events, groupWindows, paddockWindows, feedEntries,
    });
    const windowStart = '2026-05-01';
    const countedThrough = '2026-05-05';

    const byGroup = computeDmiByGroup({ ...fix, windowStart, countedThrough });
    const byAnimal = computeDmiByAnimal({ ...fix, windowStart, countedThrough });

    expect(byAnimal.unallocated).toHaveLength(0);
    expect(byAnimal.rows).toHaveLength(3);

    // Lactating Bessie (600kg * 3.0% = 18 kg/d) gets more than dry Daisy (400kg * 2.5% = 10 kg/d)
    const bessie = byAnimal.rows.find((r) => r.animalId === 'a1');
    const daisy = byAnimal.rows.find((r) => r.animalId === 'a2');
    expect(bessie.totalKg / daisy.totalKg).toBeCloseTo(18 / 10, 6);

    // Exact per-group reconciliation with REP-2
    for (const gRow of byGroup) {
      const alloc = byAnimal.groupAllocated[gRow.groupId];
      expect(alloc.pastureKg).toBeCloseTo(gRow.pastureKg, 6);
      expect(alloc.storedKg).toBeCloseTo(gRow.storedKg, 6);
      expect(alloc.totalKg).toBeCloseTo(gRow.totalKg, 6);
    }

    // Overall sum of all animal rows equals sum of all group rows
    const sumAnimals = byAnimal.rows.reduce((s, r) => s + r.totalKg, 0);
    const sumGroups = byGroup.reduce((s, r) => s + r.totalKg, 0);
    expect(sumAnimals).toBeCloseTo(sumGroups, 6);
  });

  it('handles mid-period membership change and animal in two groups on different days, still reconciling with REP-2', () => {
    const groups = [
      { id: 'gA', name: 'Group A' },
      { id: 'gB', name: 'Group B' },
    ];
    const animals = [
      { id: 'aMove', name: 'Mover', tag: 'M1', classId: 'cls-cow' },
      { id: 'aStay', name: 'Stayer', tag: 'S1', classId: 'cls-cow' },
    ];
    // Mover is in Group A May 1..3 (leaves May 4), joins Group B May 4..6
    const memberships = [
      { animalId: 'aMove', groupId: 'gA', dateJoined: '2026-05-01', dateLeft: '2026-05-04' },
      { animalId: 'aMove', groupId: 'gB', dateJoined: '2026-05-04', dateLeft: null },
      { animalId: 'aStay', groupId: 'gA', dateJoined: '2026-05-01', dateLeft: null },
    ];
    const events = [
      { id: 'evA', name: 'Event A', dateIn: '2026-05-01', dateOut: '2026-05-07' },
      { id: 'evB', name: 'Event B', dateIn: '2026-05-04', dateOut: '2026-05-07' },
    ];
    const groupWindows = [
      { id: 'gwA', eventId: 'evA', groupId: 'gA', dateJoined: '2026-05-01', dateLeft: null },
      { id: 'gwB', eventId: 'evB', groupId: 'gB', dateJoined: '2026-05-04', dateLeft: null },
    ];
    const paddockWindows = [
      { id: 'pwA', eventId: 'evA', locationId: 'loc1', dateOpened: '2026-05-01', dateClosed: '2026-05-07', areaPct: 100 },
      { id: 'pwB', eventId: 'evB', locationId: 'loc1', dateOpened: '2026-05-04', dateClosed: '2026-05-07', areaPct: 100 },
    ];
    const fix = makeSimpleFixture({ groups, animals, memberships, events, groupWindows, paddockWindows });
    const windowStart = '2026-05-01';
    const countedThrough = '2026-05-06';

    const byGroup = computeDmiByGroup({ ...fix, windowStart, countedThrough });
    const byAnimal = computeDmiByAnimal({ ...fix, windowStart, countedThrough });

    const mover = byAnimal.rows.find((r) => r.animalId === 'aMove');
    expect(mover.groupNames).toEqual(['Group A', 'Group B']);
    expect(mover.groupsLabel).toBe('Group A, Group B');
    expect(mover.daysInGroup).toBe(6);
    expect(mover.byGroup.gA.totalKg).toBeGreaterThan(0);
    expect(mover.byGroup.gB.totalKg).toBeGreaterThan(0);

    for (const gRow of byGroup) {
      expect(byAnimal.groupAllocated[gRow.groupId].totalKg).toBeCloseTo(gRow.totalKg, 6);
    }
  });

  it('uses latest weight -> class default -> head-weighted fallback with estimatedWeight flag', () => {
    const groups = [{ id: 'g1', name: 'Mixed Herd', headCount: 3, avgWeightKg: 400 }];
    const animals = [
      { id: 'aRec', name: 'Weighed', classId: 'cls-cow' },
      { id: 'aDef', name: 'DefaultWt', classId: 'cls-cow' },
      { id: 'aNone', name: 'NoWeight', classId: 'cls-noweight' },
    ];
    const memberships = [
      { animalId: 'aRec', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
      { animalId: 'aDef', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
      { animalId: 'aNone', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
    ];
    const animalWeightRecords = [
      { animalId: 'aRec', weightKg: 700, recordedAt: '2026-05-01T00:00:00Z' },
    ];
    const events = [{ id: 'ev1', name: 'E1', dateIn: '2026-05-01', dateOut: '2026-05-03' }];
    const groupWindows = [{ id: 'gw1', eventId: 'ev1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }];
    const paddockWindows = [{ id: 'pw1', eventId: 'ev1', locationId: 'loc1', dateOpened: '2026-05-01', dateClosed: '2026-05-03', areaPct: 100 }];

    const fix = makeSimpleFixture({
      groups, animals, memberships, animalWeightRecords, events, groupWindows, paddockWindows,
    });
    const res = computeDmiByAnimal({ ...fix, windowStart: '2026-05-01', countedThrough: '2026-05-02' });
    const byGroup = computeDmiByGroup({ ...fix, windowStart: '2026-05-01', countedThrough: '2026-05-02' });

    const rRec = res.rows.find((r) => r.animalId === 'aRec');
    const rDef = res.rows.find((r) => r.animalId === 'aDef');
    const rNone = res.rows.find((r) => r.animalId === 'aNone');

    expect(rRec.estimatedWeight).toBe(false);
    expect(rDef.estimatedWeight).toBe(false);
    expect(rNone.estimatedWeight).toBe(true);
    expect(rRec.totalKg).toBeGreaterThan(rDef.totalKg);
    expect(res.groupAllocated.g1.totalKg).toBeCloseTo(byGroup[0].totalKg, 6);

    // Pure head-weighted case when NO member has any weight or class default
    const fixNoWt = makeSimpleFixture({
      groups: [{ id: 'g2', name: 'Unweighed Herd', headCount: 2, avgWeightKg: 400 }],
      animals: [
        { id: 'u1', name: 'U1', classId: 'cls-noweight' },
        { id: 'u2', name: 'U2', classId: 'cls-noweight' },
      ],
      memberships: [
        { animalId: 'u1', groupId: 'g2', dateJoined: '2026-05-01', dateLeft: null },
        { animalId: 'u2', groupId: 'g2', dateJoined: '2026-05-01', dateLeft: null },
      ],
      events: [{ id: 'ev2', name: 'E2', dateIn: '2026-05-01', dateOut: '2026-05-03' }],
      groupWindows: [{ id: 'gw2', eventId: 'ev2', groupId: 'g2', dateJoined: '2026-05-01', dateLeft: '2026-05-03', headCount: 2, avgWeightKg: 400 }],
      paddockWindows: [{ id: 'pw2', eventId: 'ev2', locationId: 'loc1', dateOpened: '2026-05-01', dateClosed: '2026-05-03', areaPct: 100 }],
    });
    const resNoWt = computeDmiByAnimal({ ...fixNoWt, windowStart: '2026-05-01', countedThrough: '2026-05-02' });
    expect(resNoWt.rows).toHaveLength(2);
    expect(resNoWt.rows[0].estimatedWeight).toBe(true);
    expect(resNoWt.rows[1].estimatedWeight).toBe(true);
    expect(resNoWt.rows[0].totalKg).toBeCloseTo(resNoWt.rows[1].totalKg, 6);
  });

  it('handles composite (bulk) lots with one row per lot, lot total, and per-head average', () => {
    const groups = [{ id: 'g1', name: 'Feeder Group' }];
    const animals = [
      { id: 'lot1', name: 'Steer Lot A', isBulk: true, bulkHeadCount: 10, classId: 'cls-cow', sex: 'male' },
      { id: 'ind1', name: 'Solo Cow', classId: 'cls-cow', sex: 'female' },
    ];
    const memberships = [
      { animalId: 'lot1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
      { animalId: 'ind1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
    ];
    const events = [{ id: 'ev1', name: 'E1', dateIn: '2026-05-01', dateOut: '2026-05-04' }];
    const groupWindows = [{ id: 'gw1', eventId: 'ev1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }];
    const paddockWindows = [{ id: 'pw1', eventId: 'ev1', locationId: 'loc1', dateOpened: '2026-05-01', dateClosed: '2026-05-04', areaPct: 100 }];

    const fix = makeSimpleFixture({ groups, animals, memberships, events, groupWindows, paddockWindows });
    const res = computeDmiByAnimal({ ...fix, windowStart: '2026-05-01', countedThrough: '2026-05-03' });
    const byGroup = computeDmiByGroup({ ...fix, windowStart: '2026-05-01', countedThrough: '2026-05-03' });

    const lot = res.rows.find((r) => r.animalId === 'lot1');
    const ind = res.rows.find((r) => r.animalId === 'ind1');
    expect(lot.isBulk).toBe(true);
    expect(lot.bulkHeadCount).toBe(10);
    expect(lot.perHeadTotalKg).toBeCloseTo(lot.totalKg / 10, 6);
    // Same class & default weight per head -> lot per-head average equals individual total
    expect(lot.perHeadTotalKg).toBeCloseTo(ind.totalKg, 6);
    expect(res.groupAllocated.g1.totalKg).toBeCloseTo(byGroup[0].totalKg, 6);
  });

  it('keeps 045 historical rows in Group-only history and never allocates them to animals', () => {
    const groups = [{ id: 'g1', name: 'Herd' }];
    const animals = [{ id: 'a1', name: 'Bessie', classId: 'cls-cow' }];
    const memberships = [{ animalId: 'a1', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null }];
    const historicalAnimalBasis = [
      {
        id: 'hb1',
        species: 'beef_cattle',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-10',
        headCount: 20,
        avgWeightKg: 500,
        dmiPctSnapshot: 2.5,
      },
    ];
    const historicalFeedings = [
      {
        id: 'hf1',
        species: 'beef_cattle',
        date: '2026-01-05',
        quantity: 2,
        unitSnapshot: 'round_bale',
        weightPerUnitKgSnapshot: 400,
        dmPctSnapshot: 85,
      },
    ];
    const fix = makeSimpleFixture({
      groups, animals, memberships, events: [], groupWindows: [], paddockWindows: [],
      historicalAnimalBasis, historicalFeedings,
    });
    const res = computeDmiByAnimal({ ...fix, windowStart: '2026-01-01', countedThrough: '2026-01-31' });
    // Animal row gets 0 DM (historical rows are NOT allocated to animals)
    expect(res.rows[0].totalKg).toBe(0);
    expect(res.historicalGroups).toHaveLength(1);
    expect(res.historicalGroups[0].storedKg).toBeCloseTo(680, 6);
    expect(res.historicalGroups[0].totalKg).toBeGreaterThan(680);
  });

  it('records unallocated intake for groups with no live members and unknown feed days without spreading silently', () => {
    // 1. Group with snapshot head/weight on closed window but zero memberships
    const fixNoMembers = makeSimpleFixture({
      groups: [{ id: 'gEmpty', name: 'Legacy Group', headCount: 5, avgWeightKg: 500 }],
      animals: [],
      memberships: [],
      events: [{ id: 'ev1', name: 'E1', dateIn: '2026-05-01', dateOut: '2026-05-03' }],
      groupWindows: [{ id: 'gw1', eventId: 'ev1', groupId: 'gEmpty', dateJoined: '2026-05-01', dateLeft: '2026-05-03', headCount: 5, avgWeightKg: 500 }],
      paddockWindows: [{ id: 'pw1', eventId: 'ev1', locationId: 'loc1', dateOpened: '2026-05-01', dateClosed: '2026-05-03', areaPct: 100 }],
    });
    const resNoMem = computeDmiByAnimal({ ...fixNoMembers, windowStart: '2026-05-01', countedThrough: '2026-05-02' });
    const grpNoMem = computeDmiByGroup({ ...fixNoMembers, windowStart: '2026-05-01', countedThrough: '2026-05-02' });
    expect(resNoMem.rows).toHaveLength(0);
    expect(resNoMem.unallocated).toHaveLength(1);
    expect(resNoMem.unallocated[0].reason).toBe('no_live_member');
    expect(resNoMem.unallocated[0].totalKg).toBeCloseTo(grpNoMem[0].totalKg, 6);

    // 2. Unknown allocation day (feed entry missing dmPctSnapshot)
    const fixUnknown = makeSimpleFixture({
      groups: [{ id: 'g1', name: 'Herd' }],
      animals: [{ id: 'a1', name: 'Bessie', classId: 'cls-cow' }],
      memberships: [{ animalId: 'a1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }],
      events: [{ id: 'evU', name: 'Unknown Feed', dateIn: '2026-05-01', dateOut: '2026-05-03' }],
      groupWindows: [{ id: 'gwU', eventId: 'evU', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }],
      paddockWindows: [{ id: 'pwU', eventId: 'evU', locationId: 'loc1', dateOpened: '2026-05-01', dateClosed: '2026-05-03', areaPct: 100 }],
      feedEntries: [
        { id: 'feU', eventId: 'evU', date: '2026-05-01', entryType: 'delivery', feedTypeId: 'ft1', quantity: 2, unitSnapshot: 'round_bale', weightPerUnitKgSnapshot: null, dmPctSnapshot: null },
      ],
    });
    const resU = computeDmiByAnimal({ ...fixUnknown, windowStart: '2026-05-01', countedThrough: '2026-05-02' });
    expect(resU.unallocated.some((u) => u.reason === 'unknown')).toBe(true);
    expect(resU.rows[0].hayUnknown).toBe(true);
  });

  it('exports CSV matching on-screen sort, active farm filename, raw numbers, and renders hub card + screen', () => {
    seedCollection('groups', [{ id: 'g1', name: 'Main Herd' }]);
    seedCollection('animalClasses', baseClasses());
    seedCollection('locations', baseLocations());
    seedCollection('animals', [
      { id: 'a1', name: 'Zara', tag: 'Z1', classId: 'cls-cow' },
      { id: 'a2', name: 'Alpha Lot', isBulk: true, bulkHeadCount: 4, classId: 'cls-noweight' },
    ]);
    seedCollection('animalGroupMemberships', [
      { animalId: 'a1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
      { animalId: 'a2', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
    ]);
    seedCollection('events', [{ id: 'ev1', name: 'Graze', dateIn: '2026-05-01', dateOut: '2026-05-04' }]);
    seedCollection('eventGroupWindows', [{ id: 'gw1', eventId: 'ev1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }]);
    seedCollection('eventPaddockWindows', [{ id: 'pw1', eventId: 'ev1', locationId: 'loc1', dateOpened: '2026-05-01', dateClosed: '2026-05-04', areaPct: 100 }]);
    seedCollection('historicalAnimalBasis', [
      { id: 'hb1', species: 'beef_cattle', periodStart: '2026-05-01', periodEnd: '2026-05-02', headCount: 5, avgWeightKg: 500, dmiPctSnapshot: 2.5 },
    ]);
    seedCollection('historicalFeedings', []);

    expect(REPORT_ROUTE_KEYS).toContain('dmiByAnimal');
    window.location.hash = '#/reports';
    const hub = document.createElement('div'); renderReportsScreen(hub);
    expect(hub.querySelector('[data-report-key="dmiByAnimal"]')).toBeTruthy();

    window.location.hash = '#/reports/dmiByAnimal?start=2026-05-01&end=2026-05-03';
    const screen = renderDmiByAnimalReport();
    expect(screen.dataset.testid).toBe('reports-dmi-by-animal');
    expect(screen.querySelector('[data-testid="reports-csv-export"]')).toBeTruthy();
    expect(screen.querySelector('[data-testid="reports-dmi-animal-history"]')).toBeTruthy();
    expect(screen.textContent).toContain('Estimated weight');
    expect(screen.textContent).toContain('Group-only history (not split by animal)');

    const fname = csvFilename({ farmName: 'Oak Ridge Farm', reportKey: 'dmiByAnimal', start: '2026-05-01', end: '2026-05-03' });
    expect(fname).toBe('oak-ridge-farm-dmi-by-animal-2026-05-01_2026-05-03.csv');

    const model = dmiByAnimalCsvModel([
      { name: 'Alpha Lot', groupsLabel: 'Main Herd', daysInGroup: 3, pastureKg: 100, storedKg: 20, totalKg: 120, isBulk: true, bulkHeadCount: 4, perHeadTotalKg: 30, estimatedWeight: true, known: true },
    ], 'metric');
    const csv = toCsv(model.columns, model.rows);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Pasture DM (kg)');
    expect(csv).toContain('Per-head total DM (kg)');
    expect(csv).toContain('Alpha Lot,Main Herd,3,100,20,120,');
    const alphaLine = csv.replace(/^\uFEFF/, '').split('\r\n').find((row) => row.startsWith('Alpha Lot,'));
    expect(alphaLine.endsWith(',4,30,Estimated weight')).toBe(true);
    expect(csv).toContain('% DMI from pasture,Pasture days,Stored-only days');
  });

  it('guards against getLocalTodayStr() and verifies .reports-flag-row gap: 6px;', () => {
    const uiSrc = fs.readFileSync(path.resolve('src/features/reports/dmi-by-animal-report.js'), 'utf8');
    const calcSrc = fs.readFileSync(path.resolve('src/calcs/dmi-by-animal-report.js'), 'utf8');
    expect(uiSrc).not.toContain('getLocalTodayStr');
    expect(calcSrc).not.toContain('getLocalTodayStr');

    const css = readMainCssSource();
    expect(css).toMatch(/\.reports-flag-row\s*\{[^}]*gap:\s*6px;/s);
  });
});
