/**
 * Filtered past-weight math. Pure, store-free.
 * Brief session_briefs/ANIMALS_BATCH_CANCEL_AND_FILTERED_PAST_WEIGHT_REFRESH_2026-12-27.md §2.5–§2.7.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import {
  closeRecordedAtForWindow,
  keptWeightRecord,
  previewFilteredClosedWindow,
  weightChangedSinceRun,
} from '../../src/calcs/filtered-past-weight-refresh.js';
import { previewClosedWindowWeight } from '../../src/calcs/past-event-weight-refresh.js';

function id(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

const OP = id(1);
const GROUP = id(2);
const EVENT = id(3);
const COW_CLASS = id(4);
const CALF_CLASS = id(5);

function animal(n, classId, extra = {}) {
  return { id: id(100 + n), classId, isBulk: false, active: true, tagNum: `T${n}`, ...extra };
}

function membership(animalId, extra = {}) {
  return { animalId, groupId: GROUP, dateJoined: '2026-01-01', dateLeft: null, ...extra };
}

function weight(animalId, weightKg, recordedAt, createdAt = recordedAt) {
  return { animalId, weightKg, recordedAt, createdAt };
}

function windowRow(extra = {}) {
  return {
    id: id(9),
    operationId: OP,
    eventId: EVENT,
    groupId: GROUP,
    dateJoined: '2026-05-01',
    dateLeft: '2026-06-01',
    headCount: 15,
    avgWeightKg: 1000,
    createdAt: '2026-05-01T00:00:00Z',
    ...extra,
  };
}

function ctx(animals, records, extra = {}) {
  return {
    unitSystem: 'metric',
    timezone: 'UTC',
    animals,
    animalClasses: [
      { id: COW_CLASS, name: 'Cows', species: 'beef_cattle', defaultWeightKg: 500 },
      { id: CALF_CLASS, name: 'Calves', species: 'beef_cattle', defaultWeightKg: 80 },
    ],
    memberships: animals.map((row) => membership(row.id)),
    animalWeightRecords: records,
    groups: [{ id: GROUP, name: 'Herd' }],
    events: [{ id: EVENT }],
    groupWindows: extra.groupWindows || [],
    locations: [],
    paddockWindows: [],
    calvingRecords: [],
    animalLactationPeriods: [],
    criteria: extra.criteria || { classIds: new Set([COW_CLASS]) },
  };
}

beforeEach(() => {
  setLocale('en', enLocale);
});

describe('filtered past weight refresh math', () => {
  it('uses the worked example: selected cows at 1100 and calves kept at 300', () => {
    const cows = Array.from({ length: 10 }, (_, i) => animal(i, COW_CLASS));
    const calves = Array.from({ length: 5 }, (_, i) => animal(20 + i, CALF_CLASS));
    const records = [
      ...cows.map((row) => weight(row.id, 1100, '2026-05-20T00:00:00Z')),
      ...calves.map((row) => weight(row.id, 300, '2026-05-20T00:00:00Z', '2026-05-20T00:00:00Z')),
      ...calves.map((row) => weight(row.id, 900, '2026-07-01T00:00:00Z', '2026-07-01T00:00:00Z')),
    ];
    const preview = previewFilteredClosedWindow(windowRow(), ctx([...cows, ...calves], records));
    expect(preview.newAvgWeightKg).toBeCloseTo((10 * 1100 + 5 * 300) / 15, 6);
    expect(preview.status).toBe('will-update');
    expect(preview.checkedDefault).toBe(true);
    expect(preview.selectedHeads).toBe(10);
    expect(preview.notSelectedHeads).toBe(5);
    expect(preview.reason).toBe('Will update');
  });

  it('matches previewClosedWindowWeight when every reconstructed member is selected and has a weight', () => {
    const cows = Array.from({ length: 3 }, (_, i) => animal(i, COW_CLASS));
    const records = cows.map((row) => weight(row.id, 640, '2026-05-20T00:00:00Z'));
    const gw = windowRow({ headCount: 3, avgWeightKg: 500 });
    const base = ctx(cows, records, { criteria: {} });
    const filtered = previewFilteredClosedWindow(gw, base);
    const full = previewClosedWindowWeight(gw, base);
    expect(filtered.status).toBe('will-update');
    expect(filtered.newAvgWeightKg).toBeCloseTo(full.recomputedAvgWeightKg, 6);
  });

  it('flags a head-count mismatch before any later skip', () => {
    const cow = animal(1, COW_CLASS);
    const calf = animal(2, CALF_CLASS);
    const records = [
      weight(cow.id, 1100, '2026-05-20T00:00:00Z'),
      weight(calf.id, 300, '2026-05-20T00:00:00Z', '2026-07-02T00:00:00Z'),
    ];
    const preview = previewFilteredClosedWindow(windowRow({ headCount: 99 }), ctx([cow, calf], records));
    expect(preview.status).toBe('head-mismatch');
    expect(preview.disabled).toBe(true);
    expect(preview.checkedDefault).toBe(false);
    expect(preview.newAvgWeightKg).toBeNull();
    expect(preview.reason).toContain('saved 99, found 2');
  });

  it('flags an unclear kept weight before a missing selected weight and before no-selected', () => {
    const calf = animal(2, CALF_CLASS);
    const records = [weight(calf.id, 300, '2026-05-20T00:00:00Z', '2026-06-02T00:00:00Z')];
    const preview = previewFilteredClosedWindow(windowRow({ headCount: 1 }), ctx([calf], records));
    expect(preview.status).toBe('unclear');
    expect(preview.reason).toContain('cannot tell which weight');
    expect(preview.disabled).toBe(true);
  });

  it('flags a selected animal with no usable weight', () => {
    const cow = animal(1, COW_CLASS);
    const classes = [
      { id: COW_CLASS, name: 'Cows', species: 'beef_cattle', defaultWeightKg: 0 },
      { id: CALF_CLASS, name: 'Calves', species: 'beef_cattle', defaultWeightKg: 80 },
    ];
    const base = ctx([cow], [], { criteria: { classIds: new Set([COW_CLASS]) } });
    base.animalClasses = classes;
    const preview = previewFilteredClosedWindow(windowRow({ headCount: 1 }), base);
    expect(preview.status).toBe('no-weight');
    expect(preview.reason).toContain('no weight on or before the leave date');
    expect(preview.disabled).toBe(true);
  });

  it('flags a stay with no selected animals', () => {
    const calf = animal(2, CALF_CLASS);
    const records = [weight(calf.id, 300, '2026-05-20T00:00:00Z')];
    const preview = previewFilteredClosedWindow(windowRow({ headCount: 1 }), ctx([calf], records));
    expect(preview.status).toBe('no-selected');
    expect(preview.reason).toBe('No selected animals in this stay');
    expect(preview.disabled).toBe(true);
    expect(preview.checkedDefault).toBe(false);
  });

  it('leaves an on-screen match unchecked', () => {
    const cow = animal(1, COW_CLASS);
    const records = [weight(cow.id, 640, '2026-05-20T00:00:00Z')];
    const preview = previewFilteredClosedWindow(
      windowRow({ headCount: 1, avgWeightKg: 640 }),
      ctx([cow], records, { criteria: {} }),
    );
    expect(preview.status).toBe('up-to-date');
    expect(preview.reason).toBe('Already up to date');
    expect(preview.checkedDefault).toBe(false);
    expect(preview.disabled).toBe(false);
  });

  it('keeps a weight created at or before the next stay, and ignores a later correction', () => {
    const gw = windowRow({ headCount: 1 });
    const next = {
      id: id(10),
      operationId: OP,
      groupId: GROUP,
      dateJoined: '2026-06-01',
      createdAt: '2026-06-01T18:00:00Z',
    };
    const laterNext = { ...next, id: id(11), createdAt: '2026-06-03T00:00:00Z' };
    expect(closeRecordedAtForWindow(gw, [gw, laterNext, next])).toBe('2026-06-01T18:00:00Z');
    const cow = animal(1, COW_CLASS);
    const calf = animal(2, CALF_CLASS);
    const cowWeight = weight(cow.id, 1100, '2026-05-20T00:00:00Z', '2026-05-20T00:00:00Z');
    const kept = weight(calf.id, 300, '2026-05-15T00:00:00Z', '2026-05-15T00:00:00Z');
    const corrected = weight(calf.id, 900, '2026-05-28T00:00:00Z', '2026-06-02T00:00:00Z');
    const preview = previewFilteredClosedWindow(windowRow({ headCount: 2 }), {
      ...ctx([cow, calf], [cowWeight, kept, corrected], { groupWindows: [gw, next] }),
    });
    expect(preview.closeRecordedAt).toBe('2026-06-01T18:00:00Z');
    expect(preview.notSelectedHeads).toBe(1);
    expect(preview.newAvgWeightKg).toBeCloseTo((1100 + 300) / 2, 6);
    expect(preview.newAvgWeightKg).not.toBeCloseTo((1100 + 900) / 2, 6);
    expect(preview.status).toBe('will-update');
  });

  it('treats a close-unknown weight as unclear only when its farm day is after the leave date', () => {
    const basis = '2026-06-01';
    const record = {
      animalId: id(101),
      weightKg: 400,
      recordedAt: '2026-06-01T12:00:00Z',
      createdAt: '2026-06-02T03:30:00Z',
    };
    expect(keptWeightRecord(record.animalId, basis, [record], null, 'UTC').unclear).toBe(true);
    const ny = keptWeightRecord(record.animalId, basis, [record], null, 'America/New_York');
    expect(ny.unclear).toBe(false);
    expect(ny.record.weightKg).toBe(400);
    const missingCreated = { ...record, createdAt: null };
    expect(keptWeightRecord(record.animalId, basis, [missingCreated], null, 'UTC').unclear).toBe(false);
  });

  it('includes sold, culled, and archived animals that were in the group on the leave date', () => {
    const sold = animal(1, COW_CLASS, { active: false, archivedAt: '2026-07-01T00:00:00Z', tagNum: 'SOLD' });
    const records = [weight(sold.id, 700, '2026-05-20T00:00:00Z')];
    const preview = previewFilteredClosedWindow(
      windowRow({ headCount: 1, avgWeightKg: 400 }),
      ctx([sold], records, { criteria: {} }),
    );
    expect(preview.foundHeads).toBe(1);
    expect(preview.selectedHeads).toBe(1);
    expect(preview.newAvgWeightKg).toBe(700);
    expect(preview.status).toBe('will-update');
  });

  it('treats only a real edit past 1e-6 kg as a conflict', () => {
    expect(weightChangedSinceRun('1000.0000001', 1000)).toBe(false);
    expect(weightChangedSinceRun(1000 + 1e-7, 1000)).toBe(false);
    expect(weightChangedSinceRun(1000 + 2e-6, 1000)).toBe(true);
    expect(weightChangedSinceRun('nope', 1000)).toBe(true);
  });
});
