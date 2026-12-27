import { describe, it, expect, beforeEach } from 'vitest';
import { _reset, add, getAll } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import { setUnitSystem } from '../../src/utils/preferences.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { toCsv } from '../../src/utils/csv.js';
import { addDays, withZone } from '../../src/calcs/primitives/time.js';
import { computeStoredFeedInventory } from '../../src/calcs/stored-feed-inventory-report.js';
import { computeStoredFeedTrace, traceLines } from '../../src/calcs/stored-feed-trace-report.js';
import {
  batchNumberById, computePastureDayCounts, pastureDmiPct, pasturePctText,
} from '../../src/features/reports/cert-phase1.js';
import { dmiByAnimalCsvModel, renderDmiByAnimalReport } from '../../src/features/reports/dmi-by-animal-report.js';
import { dmiByGroupCsvModel, renderDmiByGroupReport } from '../../src/features/reports/dmi-by-group-report.js';
import {
  renderStoredFeedInventoryReport, storedFeedInventoryCsvModel,
} from '../../src/features/reports/stored-feed-inventory-report.js';
import {
  renderStoredFeedTraceReport, storedFeedTraceCsvModel,
} from '../../src/features/reports/stored-feed-trace-report.js';
import { readReportFarm } from '../../src/features/reports/report-period.js';

const OP = '11111111-1111-1111-1111-111111111111';
const FARM = '22222222-2222-2222-2222-222222222222';
const EM = '\u2014';
const BANNED = ['Meets', 'Below', 'OPT', 'AGA', 'NOP'];

const CLASSES = [
  { id: 'cls-cow', name: 'Cow', species: 'beef_cattle', defaultWeightKg: 500, dmiPct: 2.5, dmiPctLactating: 3 },
];
const LAND = { id: 'loc-land', name: 'North', type: 'land', landUse: 'crop', areaHectares: 4, archived: false };
const BARN = { id: 'loc-barn', name: 'Barn', type: 'confinement', landUse: 'pasture', archived: false };

const ANIMAL_HEADERS = [
  'Animal', 'Group(s) in period', 'Days in group', 'Pasture DM (kg)', 'Stored feed DM (kg)',
  'Total DM (kg)', '% DMI from pasture', 'Pasture days', 'Stored-only days',
  'Origin', 'USA', 'AGA affidavit', 'Exit', 'Disqualified', 'Partial / unknown', 'Attachments',
];
const GROUP_HEADERS = [
  'Group', 'Head (end of period)', 'Pasture DM (kg)', 'Stored feed DM (kg)', 'Total DM (kg)',
  '% DMI from pasture', 'Days counted', 'Pasture days', 'Stored-only days', 'Partial / unknown',
];
const ANIMAL_CSV_HEADERS = [
  'Animal', 'Group(s) in period', 'Days in group', 'Pasture DM (kg)', 'Stored feed DM (kg)',
  'Total DM (kg)', '% DMI from pasture', 'Pasture days', 'Stored-only days', 'Lot head count',
  'Per-head total DM (kg)', 'Flags',
];
const GROUP_CSV_HEADERS = [
  'Group', 'Head (end of period)', 'Pasture DM (kg)', 'Stored feed DM (kg)', 'Total DM (kg)',
  '% DMI from pasture', 'Days counted', 'Pasture days', 'Stored-only days', 'Partial',
  'Hay unknown', 'Feed check needed', 'Known',
];

function seedFarm(timezone = 'America/New_York') {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  setLocale('en', en);
  add('operations', OperationEntity.create({
    id: OP, name: 'Home', unitSystem: 'metric', timezone,
  }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({
    id: FARM, operationId: OP, name: 'Ridge Farm',
  }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  setUnitSystem('metric');
}

function seedRows(map) {
  for (const [col, rows] of Object.entries(map)) {
    for (const row of rows) add(col, row, () => ({ valid: true }), (x) => x, col);
  }
}

function hashFor(route, start, end) {
  window.location.hash = `#/reports/${route}?start=${start}&end=${end}`;
}

function headerLabels(root) {
  return [...root.querySelectorAll('thead th')].map((th) => th.childNodes[0].textContent.trim());
}

function rowByName(root, name) {
  return [...root.querySelectorAll('tbody tr')].find((tr) => (tr.children[0]?.textContent || '').includes(name));
}

function cellText(tr, index) {
  return tr.children[index].textContent.trim();
}

function expectPlain(tr, index) {
  expect(tr.children[index].querySelector('.reports-flag')).toBeNull();
}

function expectNeutral(root) {
  const text = root.textContent.replaceAll('AGA affidavit', '');
  for (const word of BANNED) expect(text).not.toContain(word);
}

function expectNote(root, testId, key) {
  const csv = root.querySelector('[data-testid="reports-csv-export"]');
  const note = root.querySelector(`[data-testid="${testId}"]`);
  const table = root.querySelector('table');
  expect(note).not.toBeNull();
  expect(note.tagName).toBe('P');
  expect(note.className).toBe('reports-note');
  expect(note.textContent).toBe(en.reports[key]);
  expect(note.querySelector('.reports-flag')).toBeNull();
  expect(csv.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING)
    .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(note.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING)
    .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  return note;
}

function absent(root, testId) {
  expect(root.querySelector(`[data-testid="${testId}"]`)).toBeNull();
}

function csvBody(csv) {
  return csv.replace(/^\uFEFF/, '').split('\r\n');
}

function dayCounts(spec) {
  return computePastureDayCounts({
    events: [],
    paddockWindows: [],
    groupWindows: [],
    memberships: [],
    animals: [],
    locations: [LAND, BARN],
    windowStart: '2026-05-01',
    countedThrough: '2026-05-03',
    ...spec,
  });
}

function stay({
  eventId = 'e',
  groupId = 'g',
  locationId = 'loc-land',
  opened = '2026-05-01',
  closed = null,
  dateOut = null,
  joined = '2026-05-01',
  left = null,
  noPasture = false,
  snake = false,
  animal = { id: 'a', name: 'Bessie' },
  membershipJoined = '2026-05-01',
  membershipLeft = null,
  skipMembership = false,
  headCount = null,
  avgWeightKg = null,
}) {
  const paddock = {
    id: `pw-${eventId}`,
    eventId,
    locationId,
    dateOpened: opened,
    dateClosed: closed,
    areaPct: 100,
    noPasture,
  };
  if (snake) paddock.no_pasture = true;
  const gw = {
    id: `gw-${eventId}`,
    eventId,
    groupId,
    dateJoined: joined,
    dateLeft: left,
  };
  if (headCount != null) gw.headCount = headCount;
  if (avgWeightKg != null) gw.avgWeightKg = avgWeightKg;
  return {
    events: [{ id: eventId, dateOut }],
    paddockWindows: [paddock],
    groupWindows: [gw],
    memberships: skipMembership || !animal ? [] : [{
      animalId: animal.id,
      groupId,
      dateJoined: membershipJoined,
      dateLeft: membershipLeft,
    }],
    animals: animal ? [animal] : [],
  };
}

function seedGraze({
  animals,
  memberships,
  start = '2026-05-01',
  closed = '2026-05-04',
  groupId = 'g1',
  groupName = 'Herd',
  eventId = 'ev1',
  extra = {},
}) {
  seedRows({
    groups: [{ id: groupId, name: groupName }, ...(extra.groups || [])],
    animals,
    animalGroupMemberships: memberships,
    animalClasses: CLASSES,
    locations: [LAND],
    events: [{ id: eventId, name: 'Graze', dateOut: closed }, ...(extra.events || [])],
    eventGroupWindows: [
      { id: `gw-${eventId}`, eventId, groupId, dateJoined: start, dateLeft: null },
      ...(extra.groupWindows || []),
    ],
    eventPaddockWindows: [
      {
        id: `pw-${eventId}`, eventId, locationId: LAND.id, dateOpened: start,
        dateClosed: closed, areaPct: 100,
      },
      ...(extra.paddockWindows || []),
    ],
    historicalAnimalBasis: extra.historicalAnimalBasis || [],
    historicalFeedings: extra.historicalFeedings || [],
    eventFeedEntries: extra.feedEntries || [],
  });
}

const HISTORY_BASIS = {
  id: 'hb1',
  species: 'beef_cattle',
  periodStart: '2026-01-01',
  periodEnd: '2026-01-10',
  headCount: 20,
  avgWeightKg: 500,
  dmiPctSnapshot: 2.5,
};
const HISTORY_FEEDING = {
  id: 'hf1',
  species: 'beef_cattle',
  date: '2026-01-05',
  quantity: 2,
  unitSnapshot: 'round_bale',
  weightPerUnitKgSnapshot: 400,
  dmPctSnapshot: 85,
};

beforeEach(() => {
  seedFarm();
  window.location.hash = '#/reports';
});

describe('pasture % and batch numbers', () => {
  it('rounds a pasture share to a whole number and treats unknown as empty', () => {
    expect(pastureDmiPct(30, 100)).toBe(30);
    expect(pastureDmiPct(62.5, 100)).toBe(63);
    expect(pastureDmiPct(0, 50)).toBe(0);
    expect(pastureDmiPct(50, 50)).toBe(100);
    expect(pastureDmiPct(150, 100)).toBe(100);
    expect(pastureDmiPct(-10, 100)).toBe(0);
    expect(pastureDmiPct(10, 0)).toBeNull();
    expect(pastureDmiPct(10, -5)).toBeNull();
    expect(pastureDmiPct(10, null)).toBeNull();
    expect(pastureDmiPct(10, Number.NaN)).toBeNull();
    expect(pastureDmiPct(null, 100)).toBeNull();
    expect(pasturePctText(null)).toBe(EM);
    expect(pasturePctText(0)).toBe('0%');
    expect(pasturePctText(63)).toBe('63%');
  });

  it('keeps a trimmed batch number, including leading zeros, and drops blanks', () => {
    const map = batchNumberById([
      { id: 'a', batchNumber: '0012' },
      { id: 'b', batchNumber: '  0012  ' },
      { id: 'c', batchNumber: '' },
      { id: 'd', batchNumber: '   ' },
      { id: 'e' },
      { id: 'f', batchNumber: null },
      { id: '', batchNumber: '9' },
      null,
    ]);
    expect(map.get('a')).toBe('0012');
    expect(map.get('b')).toBe('0012');
    expect(map.get('c')).toBeNull();
    expect(map.get('d')).toBeNull();
    expect(map.get('e')).toBeNull();
    expect(map.get('f')).toBeNull();
    expect(map.has('')).toBe(false);
  });
});

describe('pasture and stored-only day counts', () => {
  it('counts grazing land days as pasture, even when land use is not pasture', () => {
    const spec = stay({ closed: null, dateOut: null });
    spec.groupWindows.push({ ...spec.groupWindows[0], id: 'gw-dup' });
    const again = dayCounts(spec);
    expect(again.byGroup.get('g')).toEqual({ pastureDays: 3, storedOnlyDays: 0 });
    expect(again.byAnimal.get('a')).toEqual({ pastureDays: 3, storedOnlyDays: 0 });
  });

  it('counts a noPasture window as stored-only', () => {
    const res = dayCounts(stay({ noPasture: true }));
    expect(res.byGroup.get('g')).toEqual({ pastureDays: 0, storedOnlyDays: 3 });
    expect(res.byAnimal.get('a')).toEqual({ pastureDays: 0, storedOnlyDays: 3 });
  });

  it('counts a confinement window as stored-only when noPasture is false', () => {
    const res = dayCounts(stay({ locationId: 'loc-barn', noPasture: false }));
    expect(res.byGroup.get('g')).toEqual({ pastureDays: 0, storedOnlyDays: 3 });
  });

  it('counts a mixed grazing and no_pasture day as one pasture day', () => {
    const base = stay({
      opened: '2026-05-01', closed: null, dateOut: null, windowStart: '2026-05-02', countedThrough: '2026-05-02',
    });
    base.paddockWindows.push({
      id: 'pw-stored',
      eventId: 'e',
      locationId: 'loc-land',
      dateOpened: '2026-05-01',
      dateClosed: null,
      areaPct: 50,
      no_pasture: true,
    });
    const res = dayCounts({ ...base, windowStart: '2026-05-02', countedThrough: '2026-05-02' });
    expect(res.byGroup.get('g')).toEqual({ pastureDays: 1, storedOnlyDays: 0 });
    expect(res.byAnimal.get('a')).toEqual({ pastureDays: 1, storedOnlyDays: 0 });
  });

  it('counts a group day with no live members and gives it to no animal', () => {
    const spec = stay({
      skipMembership: true,
      animal: null,
      headCount: 5,
      avgWeightKg: 500,
    });
    const one = dayCounts({ ...spec, windowStart: '2026-05-01', countedThrough: '2026-05-01' });
    expect(one.byGroup.get('g')).toEqual({ pastureDays: 1, storedOnlyDays: 0 });
    expect(one.byAnimal.size).toBe(0);
  });

  it('counts only live membership days and leaves the dateLeft day out', () => {
    const spec = stay({
      opened: '2026-05-01',
      closed: null,
      dateOut: null,
      joined: '2026-05-01',
      left: null,
      membershipJoined: '2026-05-02',
      membershipLeft: '2026-05-04',
    });
    const wide = dayCounts({ ...spec, windowStart: '2026-05-01', countedThrough: '2026-05-05' });
    expect(wide.byGroup.get('g')).toEqual({ pastureDays: 5, storedOnlyDays: 0 });
    expect(wide.byAnimal.get('a')).toEqual({ pastureDays: 2, storedOnlyDays: 0 });
  });

  it('counts the event close day for the group that leaves at close', () => {
    const res = dayCounts(stay({
      opened: '2026-05-01',
      closed: '2026-05-03',
      dateOut: '2026-05-03',
      joined: '2026-05-01',
      left: '2026-05-03',
    }));
    expect(res.byGroup.get('g')).toEqual({ pastureDays: 3, storedOnlyDays: 0 });
    expect(res.byAnimal.get('a').pastureDays).toBe(3);
  });

  it('does not count a leave day on an event that stays open', () => {
    const res = dayCounts(stay({
      opened: '2026-05-01',
      closed: '2026-05-04',
      dateOut: '2026-05-04',
      joined: '2026-05-01',
      left: '2026-05-03',
    }));
    expect(res.byGroup.get('g')).toEqual({ pastureDays: 2, storedOnlyDays: 0 });
  });

  it('counts a move day once, and pasture wins when the same day is also stored-only', () => {
    const leaveOpen = dayCounts({
      windowStart: '2026-05-04',
      countedThrough: '2026-05-04',
      events: [
        { id: 'barn-ev', dateOut: '2026-05-10' },
        { id: 'grass-ev', dateOut: null },
      ],
      paddockWindows: [
        {
          id: 'pw-barn', eventId: 'barn-ev', locationId: 'loc-barn',
          dateOpened: '2026-05-01', dateClosed: null, areaPct: 100, noPasture: false,
        },
        {
          id: 'pw-grass', eventId: 'grass-ev', locationId: 'loc-land',
          dateOpened: '2026-05-04', dateClosed: null, areaPct: 100,
        },
      ],
      groupWindows: [
        { id: 'gw-barn', eventId: 'barn-ev', groupId: 'g', dateJoined: '2026-05-01', dateLeft: '2026-05-04' },
        { id: 'gw-grass', eventId: 'grass-ev', groupId: 'g', dateJoined: '2026-05-04', dateLeft: null },
      ],
      memberships: [{ animalId: 'a', groupId: 'g', dateJoined: '2026-05-01', dateLeft: null }],
      animals: [{ id: 'a', name: 'Bessie' }],
    });
    expect(leaveOpen.byGroup.get('g')).toEqual({ pastureDays: 1, storedOnlyDays: 0 });
    expect(leaveOpen.byAnimal.get('a')).toEqual({ pastureDays: 1, storedOnlyDays: 0 });

    const closeAndJoin = dayCounts({
      windowStart: '2026-05-04',
      countedThrough: '2026-05-04',
      events: [
        { id: 'barn-ev', dateOut: '2026-05-04' },
        { id: 'grass-ev', dateOut: null },
      ],
      paddockWindows: [
        {
          id: 'pw-barn', eventId: 'barn-ev', locationId: 'loc-barn',
          dateOpened: '2026-05-01', dateClosed: '2026-05-04', areaPct: 100,
        },
        {
          id: 'pw-grass', eventId: 'grass-ev', locationId: 'loc-land',
          dateOpened: '2026-05-04', dateClosed: null, areaPct: 100,
        },
      ],
      groupWindows: [
        { id: 'gw-barn', eventId: 'barn-ev', groupId: 'g', dateJoined: '2026-05-01', dateLeft: '2026-05-04' },
        { id: 'gw-grass', eventId: 'grass-ev', groupId: 'g', dateJoined: '2026-05-04', dateLeft: null },
      ],
      memberships: [{ animalId: 'a', groupId: 'g', dateJoined: '2026-05-01', dateLeft: null }],
      animals: [{ id: 'a', name: 'Bessie' }],
    });
    expect(closeAndJoin.byGroup.get('g')).toEqual({ pastureDays: 1, storedOnlyDays: 0 });

    const twoBarns = dayCounts({
      windowStart: '2026-05-04',
      countedThrough: '2026-05-04',
      events: [
        { id: 'barn-a', dateOut: null },
        { id: 'barn-b', dateOut: null },
      ],
      paddockWindows: [
        { id: 'pw-a', eventId: 'barn-a', locationId: 'loc-barn', dateOpened: '2026-05-01', dateClosed: null, areaPct: 100 },
        { id: 'pw-b', eventId: 'barn-b', locationId: 'loc-barn', dateOpened: '2026-05-01', dateClosed: null, areaPct: 100 },
      ],
      groupWindows: [
        { id: 'gw-a', eventId: 'barn-a', groupId: 'g', dateJoined: '2026-05-01', dateLeft: null },
        { id: 'gw-b', eventId: 'barn-b', groupId: 'g', dateJoined: '2026-05-01', dateLeft: null },
      ],
      memberships: [{ animalId: 'a', groupId: 'g', dateJoined: '2026-05-01', dateLeft: null }],
      animals: [{ id: 'a', name: 'Bessie' }],
    });
    expect(twoBarns.byGroup.get('g')).toEqual({ pastureDays: 0, storedOnlyDays: 1 });
  });

  it('drops days outside the period and returns empty maps when the period is missing or reversed', () => {
    const clipped = stay({
      opened: '2026-05-01',
      closed: null,
      dateOut: null,
    });
    const mid = dayCounts({ ...clipped, windowStart: '2026-05-03', countedThrough: '2026-05-05' });
    expect(mid.byGroup.get('g')).toEqual({ pastureDays: 3, storedOnlyDays: 0 });

    expect(dayCounts({ windowStart: '2026-05-05', countedThrough: '2026-05-01' }).byGroup.size).toBe(0);
    expect(dayCounts({ windowStart: null, countedThrough: '2026-05-01' }).byAnimal.size).toBe(0);
    expect(dayCounts({ windowStart: '2026-05-01', countedThrough: null }).byGroup.size).toBe(0);
  });

  it('counts neither column when the event has no paddock-window hours', () => {
    const res = dayCounts({
      events: [{ id: 'e', dateOut: null }],
      paddockWindows: [],
      groupWindows: [{ id: 'gw', eventId: 'e', groupId: 'g', dateJoined: '2026-05-01', dateLeft: null }],
      memberships: [{ animalId: 'a', groupId: 'g', dateJoined: '2026-05-01', dateLeft: null }],
      animals: [{ id: 'a', name: 'Bessie' }],
    });
    expect(res.byGroup.has('g')).toBe(false);
    expect(res.byAnimal.has('a')).toBe(false);
  });

  it('counts a lot as one row and skips a lot whose head count is zero', () => {
    const lot = stay({
      animal: { id: 'lot', name: 'Lot A', isBulk: true, bulkHeadCount: 4 },
    });
    const one = dayCounts({ ...lot, windowStart: '2026-05-02', countedThrough: '2026-05-02' });
    expect(one.byAnimal.get('lot')).toEqual({ pastureDays: 1, storedOnlyDays: 0 });

    const empty = stay({
      animal: { id: 'lot', name: 'Empty lot', isBulk: true, bulkHeadCount: 0 },
    });
    const skipped = dayCounts({ ...empty, windowStart: '2026-05-02', countedThrough: '2026-05-02' });
    expect(skipped.byGroup.get('g')).toEqual({ pastureDays: 1, storedOnlyDays: 0 });
    expect(skipped.byAnimal.has('lot')).toBe(false);
  });

  it('matches UTC and America/New_York on a close day', () => {
    const spec = stay({
      opened: '2026-05-01',
      closed: '2026-05-03',
      dateOut: '2026-05-03',
      joined: '2026-05-01',
      left: '2026-05-03',
    });
    const utc = withZone('UTC', () => dayCounts(spec));
    const ny = withZone('America/New_York', () => dayCounts(spec));
    expect(utc.byGroup.get('g')).toEqual({ pastureDays: 3, storedOnlyDays: 0 });
    expect([...ny.byGroup.entries()]).toEqual([...utc.byGroup.entries()]);
    expect([...ny.byAnimal.entries()]).toEqual([...utc.byAnimal.entries()]);
  });
});

describe('DMI by animal screen', () => {
  it('shows the new columns, a known percent, zeros, and the implied note', () => {
    seedGraze({
      animals: [
        { id: 'a1', name: 'Bessie', classId: 'cls-cow' },
        { id: 'a2', name: 'Idle', classId: 'cls-cow' },
      ],
      memberships: [
        { animalId: 'a1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null },
        { animalId: 'a2', groupId: 'g2', dateJoined: '2026-05-01', dateLeft: null },
      ],
      extra: { groups: [{ id: 'g2', name: 'Spare' }] },
    });
    hashFor('dmiByAnimal', '2026-05-01', '2026-05-03');
    const root = renderDmiByAnimalReport();
    expect(headerLabels(root)).toEqual(ANIMAL_HEADERS);
    const bessie = rowByName(root, 'Bessie');
    expect(cellText(bessie, 4)).toBe('0');
    expect(cellText(bessie, 6)).toBe('100%');
    expect(cellText(bessie, 7)).toBe('3');
    expect(cellText(bessie, 8)).toBe('0');
    expectPlain(bessie, 6);
    expectPlain(bessie, 7);
    expectPlain(bessie, 8);
    const idle = rowByName(root, 'Idle');
    expect(cellText(idle, 2)).toBe('3');
    expect(cellText(idle, 5)).toBe('0');
    expect(cellText(idle, 6)).toBe(EM);
    expect(cellText(idle, 7)).toBe('0');
    expect(cellText(idle, 8)).toBe('0');
    const implied = expectNote(root, 'reports-dmi-animal-implied-note', 'certImpliedNote');
    absent(root, 'reports-dmi-animal-history-coverage-note');
    absent(root, 'reports-dmi-animal-unallocated-coverage-note');
    absent(root, 'reports-dmi-animal-lot-note');
    expectNeutral(root);
    expect(implied.classList.contains('reports-flag')).toBe(false);
  });

  it('puts the implied note after the CSV button and before the empty line', () => {
    seedRows({ groups: [{ id: 'g1', name: 'Herd' }], animalClasses: CLASSES });
    hashFor('dmiByAnimal', '2026-05-01', '2026-05-03');
    const root = renderDmiByAnimalReport();
    const note = expectNote(root, 'reports-dmi-animal-implied-note', 'certImpliedNote');
    const empty = root.querySelector('[data-testid="reports-dmi-animal-empty"]');
    expect(empty.textContent).toContain('No animals in groups during this period.');
    expect(note.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('leaves group-only history out of the animal percent and day counts', () => {
    seedRows({
      groups: [{ id: 'g1', name: 'Herd' }],
      animals: [{ id: 'a1', name: 'Bessie', classId: 'cls-cow' }],
      animalGroupMemberships: [{ animalId: 'a1', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null }],
      animalClasses: CLASSES,
      locations: [LAND],
      historicalAnimalBasis: [HISTORY_BASIS],
      historicalFeedings: [HISTORY_FEEDING],
    });
    hashFor('dmiByAnimal', '2026-01-01', '2026-01-10');
    const root = renderDmiByAnimalReport();
    expectNote(root, 'reports-dmi-animal-history-coverage-note', 'certAnimalHistoryNote');
    const bessie = rowByName(root, 'Bessie');
    expect(cellText(bessie, 5)).toBe('0');
    expect(cellText(bessie, 6)).toBe(EM);
    expect(cellText(bessie, 7)).toBe('0');
    expect(cellText(bessie, 8)).toBe('0');
    const history = root.querySelector('[data-testid="reports-dmi-animal-history"]');
    expect(history.textContent).toContain('680');
    expect(history.textContent).toContain('Cattle');

    hashFor('dmiByAnimal', '2026-05-01', '2026-05-03');
    const may = renderDmiByAnimalReport();
    absent(may, 'reports-dmi-animal-history-coverage-note');
    expectNote(may, 'reports-dmi-animal-implied-note', 'certImpliedNote');
  });

  it('keeps a grazing percent at the row kg when history overlaps the same dates', () => {
    seedGraze({
      animals: [{ id: 'a1', name: 'Bessie', classId: 'cls-cow' }],
      memberships: [{ animalId: 'a1', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null }],
      start: '2026-01-01',
      closed: '2026-01-11',
      extra: {
        historicalAnimalBasis: [HISTORY_BASIS],
        historicalFeedings: [HISTORY_FEEDING],
      },
    });
    hashFor('dmiByAnimal', '2026-01-01', '2026-01-10');
    const root = renderDmiByAnimalReport();
    const bessie = rowByName(root, 'Bessie');
    expect(cellText(bessie, 4)).toBe('0');
    expect(cellText(bessie, 6)).toBe('100%');
    expect(cellText(bessie, 7)).toBe('10');
    expect(cellText(bessie, 8)).toBe('0');
    expect(root.querySelector('[data-testid="reports-dmi-animal-history"]').textContent).toContain('680');
  });

  it('shows the unallocated note when intake could not be split, and an unknown row has no percent', () => {
    seedRows({
      groups: [{ id: 'g1', name: 'Herd' }],
      animals: [{ id: 'a1', name: 'Bessie', classId: 'cls-cow' }],
      animalGroupMemberships: [{ animalId: 'a1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }],
      animalClasses: CLASSES,
      locations: [LAND],
      feedTypes: [{ id: 'ft1', name: 'Hay' }],
      events: [{ id: 'evU', name: 'Unknown feed', dateOut: '2026-05-02' }],
      eventGroupWindows: [{ id: 'gwU', eventId: 'evU', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }],
      eventPaddockWindows: [{
        id: 'pwU', eventId: 'evU', locationId: 'loc-land', dateOpened: '2026-05-01', dateClosed: '2026-05-02', areaPct: 100,
      }],
      eventFeedEntries: [{
        id: 'feU', eventId: 'evU', date: '2026-05-01', entryType: 'delivery', feedTypeId: 'ft1',
        quantity: 2, unitSnapshot: 'round_bale', weightPerUnitKgSnapshot: null, dmPctSnapshot: null,
      }],
    });
    hashFor('dmiByAnimal', '2026-05-01', '2026-05-01');
    const root = renderDmiByAnimalReport();
    expectNote(root, 'reports-dmi-animal-unallocated-coverage-note', 'certAnimalUnallocatedNote');
    const bessie = rowByName(root, 'Bessie');
    expect(cellText(bessie, 5)).toBe(EM);
    expect(cellText(bessie, 6)).toBe(EM);
    expect(root.querySelector('[data-testid="reports-dmi-animal-unallocated"]')).not.toBeNull();
  });

  it('shows the lot note for a bulk row and counts the lot as one set of days', () => {
    seedGraze({
      animals: [{ id: 'lot1', name: 'Lot A', isBulk: true, bulkHeadCount: 4, classId: 'cls-cow' }],
      memberships: [{ animalId: 'lot1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }],
    });
    hashFor('dmiByAnimal', '2026-05-01', '2026-05-03');
    const root = renderDmiByAnimalReport();
    expectNote(root, 'reports-dmi-animal-lot-note', 'certAnimalLotNote');
    const lot = rowByName(root, 'Lot A');
    expect(cellText(lot, 6)).toBe('100%');
    expect(cellText(lot, 7)).toBe('3');
    expect(cellText(lot, 8)).toBe('0');
    expectPlain(lot, 6);
  });

  it('shows implied, history, unallocated, and lot notes in that order', () => {
    seedGraze({
      animals: [{ id: 'lot1', name: 'Lot A', isBulk: true, bulkHeadCount: 4, classId: 'cls-cow' }],
      memberships: [{ animalId: 'lot1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }],
      extra: {
        groups: [{ id: 'gEmpty', name: 'Legacy', headCount: 5, avgWeightKg: 500 }],
        events: [{ id: 'evEmpty', name: 'Old stay', dateOut: '2026-05-03' }],
        groupWindows: [{
          id: 'gwE', eventId: 'evEmpty', groupId: 'gEmpty', dateJoined: '2026-05-01',
          dateLeft: '2026-05-03', headCount: 5, avgWeightKg: 500,
        }],
        paddockWindows: [{
          id: 'pwE', eventId: 'evEmpty', locationId: 'loc-land', dateOpened: '2026-05-01',
          dateClosed: '2026-05-03', areaPct: 100,
        }],
        historicalAnimalBasis: [{
          ...HISTORY_BASIS, periodStart: '2026-05-01', periodEnd: '2026-05-10',
        }],
        historicalFeedings: [{ ...HISTORY_FEEDING, date: '2026-05-02' }],
      },
    });
    hashFor('dmiByAnimal', '2026-05-01', '2026-05-03');
    const root = renderDmiByAnimalReport();
    const ids = [
      'reports-dmi-animal-implied-note',
      'reports-dmi-animal-history-coverage-note',
      'reports-dmi-animal-unallocated-coverage-note',
      'reports-dmi-animal-lot-note',
    ];
    const notes = ids.map((id) => root.querySelector(`[data-testid="${id}"]`));
    expect(notes.every(Boolean)).toBe(true);
    for (let i = 1; i < notes.length; i += 1) {
      expect(notes[i - 1].compareDocumentPosition(notes[i]) & Node.DOCUMENT_POSITION_FOLLOWING)
        .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
    const lot = rowByName(root, 'Lot A');
    expect(cellText(lot, 6)).toBe('100%');
    expect(lot.children[4].querySelector('.reports-bulk-dm > span').textContent).toBe('0');
    expectNeutral(root);
  });

  it('shows no new notes when the period is invalid', () => {
    hashFor('dmiByAnimal', '2026-06-10', '2026-06-01');
    const root = renderDmiByAnimalReport();
    absent(root, 'reports-dmi-animal-implied-note');
    absent(root, 'reports-dmi-animal-history-coverage-note');
    absent(root, 'reports-dmi-animal-unallocated-coverage-note');
    absent(root, 'reports-dmi-animal-lot-note');
    expect(root.textContent).toContain('The end date is before the start date. Nothing is counted.');
  });

  it('stops a period that ends after today on the farm today', () => {
    seedFarm('UTC');
    const today = readReportFarm().today;
    const start = addDays(today, -2);
    const end = addDays(today, 4);
    const opened = addDays(today, -5);
    seedRows({
      groups: [{ id: 'g1', name: 'Herd' }],
      animals: [{ id: 'a1', name: 'Bessie', classId: 'cls-cow' }],
      animalGroupMemberships: [{ animalId: 'a1', groupId: 'g1', dateJoined: opened, dateLeft: null }],
      animalClasses: CLASSES,
      locations: [LAND],
      events: [{ id: 'ev1', name: 'Graze', dateOut: null }],
      eventGroupWindows: [{ id: 'gw1', eventId: 'ev1', groupId: 'g1', dateJoined: opened, dateLeft: null }],
      eventPaddockWindows: [{
        id: 'pw1', eventId: 'ev1', locationId: 'loc-land', dateOpened: opened, dateClosed: null, areaPct: 100,
      }],
    });
    hashFor('dmiByAnimal', start, end);
    const animal = renderDmiByAnimalReport();
    expect(cellText(rowByName(animal, 'Bessie'), 7)).toBe('3');
    expect(cellText(rowByName(animal, 'Bessie'), 8)).toBe('0');
    hashFor('dmiByGroup', start, end);
    const group = renderDmiByGroupReport();
    expect(cellText(rowByName(group, 'Herd'), 7)).toBe('3');
    expect(cellText(rowByName(group, 'Herd'), 8)).toBe('0');
  });
});

describe('DMI by group screen', () => {
  it('shows the new columns, the percent, the day counts, and the implied note', () => {
    seedGraze({
      animals: [{ id: 'a1', name: 'Bessie', classId: 'cls-cow' }],
      memberships: [{ animalId: 'a1', groupId: 'g1', dateJoined: '2026-05-01', dateLeft: null }],
    });
    hashFor('dmiByGroup', '2026-05-01', '2026-05-03');
    const root = renderDmiByGroupReport();
    expect(headerLabels(root)).toEqual(GROUP_HEADERS);
    const herd = rowByName(root, 'Herd');
    expect(cellText(herd, 3)).toBe('0');
    expect(cellText(herd, 5)).toBe('100%');
    expect(cellText(herd, 7)).toBe('3');
    expect(cellText(herd, 8)).toBe('0');
    expectPlain(herd, 5);
    expectPlain(herd, 7);
    expectPlain(herd, 8);
    expectNote(root, 'reports-dmi-group-implied-note', 'certImpliedNote');
    absent(root, 'reports-dmi-group-history-note');
    expectNeutral(root);
  });

  it('shows the group history note only when group-only history overlaps', () => {
    seedGraze({
      animals: [{ id: 'a1', name: 'Bessie', classId: 'cls-cow' }],
      memberships: [{ animalId: 'a1', groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null }],
      start: '2026-01-01',
      closed: '2026-01-11',
      extra: {
        historicalAnimalBasis: [HISTORY_BASIS],
        historicalFeedings: [HISTORY_FEEDING],
      },
    });
    hashFor('dmiByGroup', '2026-01-01', '2026-01-10');
    const january = renderDmiByGroupReport();
    expectNote(january, 'reports-dmi-group-implied-note', 'certImpliedNote');
    expectNote(january, 'reports-dmi-group-history-note', 'certGroupHistoryNote');
    const herd = rowByName(january, 'Herd');
    expect(cellText(herd, 3)).toBe('0');
    expect(cellText(herd, 5)).toBe('100%');
    expectNeutral(january);

    hashFor('dmiByGroup', '2026-05-01', '2026-05-03');
    const may = renderDmiByGroupReport();
    expectNote(may, 'reports-dmi-group-implied-note', 'certImpliedNote');
    absent(may, 'reports-dmi-group-history-note');
  });

  it('shows no new notes when the period is invalid', () => {
    hashFor('dmiByGroup', '2026-06-10', '2026-06-01');
    const root = renderDmiByGroupReport();
    absent(root, 'reports-dmi-group-implied-note');
    absent(root, 'reports-dmi-group-history-note');
    expect(root.textContent).toContain('The end date is before the start date. Nothing is counted.');
  });
});

describe('DMI CSV columns', () => {
  it('writes animal and group headers in order, with an empty unknown percent and no percent sign', () => {
    const animal = dmiByAnimalCsvModel([
      {
        name: 'Bessie', groupsLabel: 'Herd', daysInGroup: 3,
        pastureKg: 62.5, storedKg: 37.5, totalKg: 100,
        pastureDmiPct: pastureDmiPct(62.5, 100), pastureDays: 2, storedOnlyDays: 0, known: true,
      },
      {
        name: 'Idle', groupsLabel: 'Herd', daysInGroup: 1,
        pastureKg: null, storedKg: null, totalKg: null,
        pastureDmiPct: null, pastureDays: 0, storedOnlyDays: 0, known: false,
      },
    ], 'metric');
    expect(animal.columns.map((col) => col.header)).toEqual(ANIMAL_CSV_HEADERS);
    const animalCsv = csvBody(toCsv(animal.columns, animal.rows));
    expect(animalCsv[1].split(',')[6]).toBe('63');
    expect(animalCsv[1].split(',')[7]).toBe('2');
    expect(animalCsv[1].split(',')[8]).toBe('0');
    expect(animalCsv[1]).not.toContain('%');
    expect(animalCsv[2].split(',')[6]).toBe('');
    expect(animalCsv[2].split(',')[7]).toBe('0');
    expect(animalCsv[2].split(',')[8]).toBe('0');

    const group = dmiByGroupCsvModel([
      {
        name: 'Herd', headCount: 2, pastureKg: 62.5, storedKg: 37.5, totalKg: 100,
        pastureDmiPct: pastureDmiPct(62.5, 100), countedDays: 3, pastureDays: 2, storedOnlyDays: 1,
        partial: false, hayUnknown: false, feedCheckNeeded: false, known: true,
      },
      {
        name: 'Spare', headCount: 0, pastureKg: null, storedKg: null, totalKg: null,
        pastureDmiPct: null, countedDays: 0, pastureDays: 0, storedOnlyDays: 0,
        partial: false, hayUnknown: false, feedCheckNeeded: false, known: false,
      },
    ], 'metric');
    expect(group.columns.map((col) => col.header)).toEqual(GROUP_CSV_HEADERS);
    const groupCsv = csvBody(toCsv(group.columns, group.rows));
    expect(groupCsv[1].split(',')[5]).toBe('63');
    expect(groupCsv[1].split(',')[7]).toBe('2');
    expect(groupCsv[1].split(',')[8]).toBe('1');
    expect(groupCsv[1]).not.toContain('%');
    expect(groupCsv[2].split(',')[5]).toBe('');
    expect(groupCsv[2].split(',')[7]).toBe('0');
    expect(groupCsv[2].split(',')[8]).toBe('0');
  });
});

describe('stored feed batch numbers', () => {
  const batches = [
    {
      id: 'b-num', name: 'Alpha numbered', feedTypeId: 'ft', source: 'purchase', supplier: 'Mill',
      quantity: 10, remaining: 4, unit: 'bale', weightPerUnitKg: 20, dmPct: 50,
      purchaseDate: '2026-03-01', archived: false, batchNumber: '0012',
    },
    {
      id: 'b-plain', name: 'Plain stack', feedTypeId: 'ft', source: 'purchase',
      quantity: 5, remaining: 5, unit: 'bale', weightPerUnitKg: 20, dmPct: 50,
      purchaseDate: '2026-03-02', archived: false, batchNumber: '   ',
    },
    {
      id: 'b-quiet', name: 'Quiet stack', feedTypeId: 'ft', source: 'purchase',
      quantity: 2, remaining: 2, unit: 'bale', weightPerUnitKg: 20, dmPct: 50,
      purchaseDate: '2026-03-03', archived: false, batchNumber: '0099',
    },
  ];

  function seedBatches() {
    seedRows({
      batches,
      feedTypes: [{ id: 'ft', name: 'Grass hay' }],
      events: [{ id: 'ev1', name: 'Graze' }],
      eventFeedEntries: [
        { id: 'd1', batchId: 'b-num', eventId: 'ev1', entryType: 'delivery', date: '2026-05-01', quantity: 1 },
        { id: 'd2', batchId: 'b-num', eventId: 'ev1', entryType: 'delivery', date: '2026-05-02', quantity: 2 },
      ],
    });
  }

  function expectBatchColumn(headers, released) {
    expect(headers[0]).toBe('Batch');
    expect(headers[1]).toBe('Batch #');
    expect(headers[2]).toBe('Feed type');
    expect(headers[3]).toBe('Source');
    expect(headers[headers.indexOf('Source') + 1]).toBe(released ? 'Supplier' : 'Source field');
  }

  it('shows Batch # after Batch on screen and in CSV, hidden or released', () => {
    seedBatches();
    window.location.hash = '#/reports/storedFeedInventory';
    const hidden = renderStoredFeedInventoryReport({ supplierReleased: false });
    expectBatchColumn(headerLabels(hidden), false);
    expect(hidden.querySelector('[data-testid="reports-stored-inv-row-b-num"]').children[1].textContent).toBe('0012');
    expect(hidden.querySelector('[data-testid="reports-stored-inv-row-b-plain"]').children[1].textContent).toBe(EM);
    expect(hidden.querySelector('[data-testid="reports-stored-inv-row-b-num"]').children[1].querySelector('.reports-flag')).toBeNull();
    expectNeutral(hidden);

    const released = renderStoredFeedInventoryReport({ supplierReleased: true });
    expectBatchColumn(headerLabels(released), true);
    expect(released.querySelector('[data-testid="reports-stored-inv-row-b-quiet"]').children[1].textContent).toBe('0099');

    const hiddenResult = computeStoredFeedInventory({
      batches: getAll('batches'), feedTypes: getAll('feedTypes'), mode: 'all', supplierReleased: false,
    });
    const hiddenModel = storedFeedInventoryCsvModel(hiddenResult, 'metric');
    expectBatchColumn(hiddenModel.columns.map((col) => col.header), false);
    const hiddenCsv = csvBody(toCsv(hiddenModel.columns, hiddenModel.rows));
    expect(hiddenCsv.find((row) => row.startsWith('Alpha numbered,')).split(',')[1]).toBe('0012');
    expect(hiddenCsv.find((row) => row.startsWith('Plain stack,')).split(',')[1]).toBe('');

    const shownResult = computeStoredFeedInventory({
      batches: getAll('batches'), feedTypes: getAll('feedTypes'), mode: 'all', supplierReleased: true,
    });
    const shownModel = storedFeedInventoryCsvModel(shownResult, 'metric');
    expectBatchColumn(shownModel.columns.map((col) => col.header), true);
    expect(csvBody(toCsv(shownModel.columns, shownModel.rows)).find((row) => row.startsWith('Quiet stack,')).split(',')[1]).toBe('0099');
  });

  it('repeats Batch # on each delivery and on a row with no deliveries', () => {
    seedBatches();
    window.location.hash = '#/reports/storedFeedTrace';
    const hidden = renderStoredFeedTraceReport({ supplierReleased: false });
    expectBatchColumn(headerLabels(hidden), false);
    for (const id of ['d1', 'd2']) {
      const tr = hidden.querySelector(`[data-testid="reports-feed-trace-row-${id}"]`).closest('tr');
      expect(tr.children[1].textContent).toBe('0012');
      expect(tr.children[1].querySelector('.reports-flag')).toBeNull();
    }
    const plain = hidden.querySelector('[data-testid="reports-feed-trace-row-b-plain"]').closest('tr');
    expect(plain.children[1].textContent).toBe(EM);
    const quiet = hidden.querySelector('[data-testid="reports-feed-trace-row-b-quiet"]').closest('tr');
    expect(quiet.children[1].textContent).toBe('0099');
    expect(quiet.textContent).toContain('No deliveries');
    expectNeutral(hidden);

    const released = renderStoredFeedTraceReport({ supplierReleased: true });
    expectBatchColumn(headerLabels(released), true);

    const result = computeStoredFeedTrace({
      batches: getAll('batches'),
      feedTypes: getAll('feedTypes'),
      feedEntries: getAll('eventFeedEntries'),
      events: getAll('events'),
      mode: 'all',
      supplierReleased: true,
      today: '2026-12-26',
      tz: 'UTC',
    });
    const model = storedFeedTraceCsvModel(result, 'metric', traceLines(result));
    expectBatchColumn(model.columns.map((col) => col.header), true);
    const lines = csvBody(toCsv(model.columns, model.rows));
    const numbered = lines.filter((row) => row.startsWith('Alpha numbered,'));
    expect(numbered).toHaveLength(2);
    expect(numbered.every((row) => row.split(',')[1] === '0012')).toBe(true);
    expect(lines.find((row) => row.startsWith('Plain stack,')).split(',')[1]).toBe('');
    const quietLine = lines.find((row) => row.startsWith('Quiet stack,'));
    expect(quietLine.split(',')[1]).toBe('0099');
    expect(quietLine).toContain('No deliveries');
  });
});
