/** @file OI-0293 / #612 Part 1 — writers, chips, overdue card, R7 grep, demand callers (tests 18, 20–24). */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { _reset, add, getById, getAll, setSyncAdapter } from '../../src/data/store.js';
import { setLocale, t } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import * as OperationEntity from '../../src/entities/operation.js';
import * as AnimalEntity from '../../src/entities/animal.js';
import * as AnimalClassEntity from '../../src/entities/animal-class.js';
import * as WeightEntity from '../../src/entities/animal-weight-record.js';
import * as CalvingEntity from '../../src/entities/animal-calving-record.js';
import * as MembershipEntity from '../../src/entities/animal-group-membership.js';
import * as GroupEntity from '../../src/entities/group.js';
import * as EventEntity from '../../src/entities/event.js';
import * as GroupWindowEntity from '../../src/entities/event-group-window.js';
import { setDryOffDate, markOffspringWeaned, markAllOffspringWeaned } from '../../src/features/animals/lactation-actions.js';
import { renderLactationChip, renderOverdueWeaningCard, openOverdueWeaningSheet } from '../../src/features/animals/lactation-ui.js';
import { groupWindowsDailyDmiKg } from '../../src/calcs/window-helpers.js';
import { computeFeedRunRate } from '../../src/calcs/feed-run-rate.js';

function localNoon(year, monthIndex, day, hour = 12) {
  return new Date(year, monthIndex, day, hour).toISOString();
}
import { needOnDate } from '../../src/calcs/stored-feed-plan.js';
import { computeEventDmiActual } from '../../src/calcs/event-dmi-actual.js';
import { addDays } from '../../src/utils/date-utils.js';

const OP = '00000000-0000-0000-0000-000000000611';
const FARM = '00000000-0000-0000-0000-000000000612';
const COW_ID = '00000000-0000-0000-0000-000000000613';
const CALF_ID = '00000000-0000-0000-0000-000000000614';
const CLASS_COW = '00000000-0000-0000-0000-000000000615';
const CLASS_CALF = '00000000-0000-0000-0000-000000000616';
const CR1 = '00000000-0000-0000-0000-000000000618';
const CR2 = '00000000-0000-0000-0000-000000000619';
const GRP = '00000000-0000-0000-0000-00000000061a';
const EVT = '00000000-0000-0000-0000-00000000061b';
const GW = '00000000-0000-0000-0000-00000000061c';

function seedBase({ dairy = false, weaningAgeDays = 205, secondCalving = false } = {}) {
  add('operations', OperationEntity.create({ id: OP, name: 'Op 612', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('animalClasses', AnimalClassEntity.create({
    id: CLASS_COW, operationId: OP, name: 'Cow', species: dairy ? 'dairy_cattle' : 'beef_cattle', role: 'cow',
    defaultWeightKg: 545, dmiPct: 2.5, dmiPctLactating: 3.0,
  }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  add('animalClasses', AnimalClassEntity.create({
    id: CLASS_CALF, operationId: OP, name: 'Calf', species: dairy ? 'dairy_cattle' : 'beef_cattle', role: 'calf',
    defaultWeightKg: 113, dmiPct: 3.0, weaningAgeDays,
  }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
  if (dairy) {
    // reuse CLASS_COW as dairy when dairy=true
  }
  add('animals', AnimalEntity.create({
    id: COW_ID, operationId: OP, sex: 'female', tagNum: 'C-01', name: 'Bess', classId: CLASS_COW, active: true,
  }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
  add('animals', AnimalEntity.create({
    id: CALF_ID, operationId: OP, sex: 'female', tagNum: 'CF-01', classId: CLASS_CALF, active: true, weaned: false,
  }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
  add('animalCalvingRecords', CalvingEntity.create({
    id: CR1, operationId: OP, damId: COW_ID, calfId: CALF_ID, calvedAt: localNoon(2026, 4, 1),
  }), CalvingEntity.validate, CalvingEntity.toSupabaseShape, 'animal_calving_records');
  if (secondCalving) {
    add('animalCalvingRecords', CalvingEntity.create({
      id: CR2, operationId: OP, damId: COW_ID, calfId: null, calvedAt: localNoon(2025, 3, 1), driedOffDate: '2025-10-01',
    }), CalvingEntity.validate, CalvingEntity.toSupabaseShape, 'animal_calving_records');
  }
}

describe('OI-0293 tests 20–23 — Dry off, overdue card, chips', () => {
  beforeEach(() => {
    _reset();
    document.body.innerHTML = '';
    setLocale('en', en);
    setSyncAdapter({
      push: () => {},
      pushBatch: () => {},
      pull: () => {},
      pullAll: () => {},
      delete: () => {},
      isOnline: () => true,
      getStatus: () => 'idle',
      onStatusChange: () => {},
    });
  });

  it('20. setDryOffDate writes the latest record only; Clear writes null; date before calved_at rejected; throws roll back', () => {
    seedBase({ secondCalving: true });
    const key = JSON.stringify([OP, 'dry-off', '00000000-0000-0000-0000-000000000621', 1]);
    setDryOffDate(COW_ID, '2026-09-01', { executionKey: key });
    expect(getById('animalCalvingRecords', CR1).driedOffDate).toBe('2026-09-01');
    expect(getById('animalCalvingRecords', CR2).driedOffDate).toBe('2025-10-01');

    setDryOffDate(COW_ID, null, { executionKey: JSON.stringify([OP, 'dry-off', '00000000-0000-0000-0000-000000000622', 1]) });
    expect(getById('animalCalvingRecords', CR1).driedOffDate).toBeNull();

    expect(() => setDryOffDate(COW_ID, '2026-04-01')).toThrow(t('animal.dryOffBeforeCalving'));
    expect(getById('animalCalvingRecords', CR1).driedOffDate).toBeNull();

    const spy = vi.spyOn(CalvingEntity, 'toSupabaseShape').mockImplementation(() => {
      throw new Error('forced-write-failure');
    });
    try {
      expect(() => setDryOffDate(COW_ID, '2026-10-01', {
        executionKey: JSON.stringify([OP, 'dry-off', '00000000-0000-0000-0000-000000000623', 1]),
      })).toThrow('forced-write-failure');
      expect(getById('animalCalvingRecords', CR1).driedOffDate).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('21. overdue card: 206 days listed, 204 not; dairy never; no weaning_age_days means no reminder', () => {
    seedBase({ weaningAgeDays: 205 });
    const host = document.createElement('div');
    host.setAttribute('data-testid', 'dashboard-weaning-overdue');
    document.body.appendChild(host);

    const listed = renderOverdueWeaningCard(host, addDays('2026-05-01', 206));
    expect(listed).toHaveLength(1);
    expect(listed[0].dam.id).toBe(COW_ID);
    expect(host.querySelector('[data-testid="dashboard-weaning-overdue-card"]')).toBeTruthy();
    expect(host.textContent).toContain('cows past weaning age (205 days)');

    clearHost(host);
    expect(renderOverdueWeaningCard(host, addDays('2026-05-01', 204))).toHaveLength(0);
    expect(host.querySelector('[data-testid="dashboard-weaning-overdue-card"]')).toBeNull();

    _reset();
    setSyncAdapter({ push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {}, delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {} });
    seedBase({ dairy: true, weaningAgeDays: 60 });
    // dairy class was set via species on CLASS_COW
    clearHost(host);
    expect(renderOverdueWeaningCard(host, addDays('2026-05-01', 200))).toHaveLength(0);

    _reset();
    setSyncAdapter({ push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {}, delete: () => {}, isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {} });
    seedBase({ weaningAgeDays: null });
    clearHost(host);
    expect(renderOverdueWeaningCard(host, addDays('2026-05-01', 300))).toHaveLength(0);
  });

  it('22. overdue sheet: Mark weaned writes the calf; calf-gone still lists; null calf_id disables Mark weaned; Mark all weaned', () => {
    seedBase();
    // Second dam with a gone calf and a third dam with no calf_id
    const dam2 = '00000000-0000-0000-0000-000000000631';
    const calf2 = '00000000-0000-0000-0000-000000000632';
    const dam3 = '00000000-0000-0000-0000-000000000633';
    add('animals', AnimalEntity.create({
      id: dam2, operationId: OP, sex: 'female', tagNum: 'C-02', classId: CLASS_COW, active: true,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animals', AnimalEntity.create({
      id: calf2, operationId: OP, sex: 'female', tagNum: 'CF-02', classId: CLASS_CALF, active: false, cullDate: '2026-06-01', weaned: false,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalCalvingRecords', CalvingEntity.create({
      operationId: OP, damId: dam2, calfId: calf2, calvedAt: localNoon(2026, 4, 1),
    }), CalvingEntity.validate, CalvingEntity.toSupabaseShape, 'animal_calving_records');
    add('animals', AnimalEntity.create({
      id: dam3, operationId: OP, sex: 'female', tagNum: 'C-03', classId: CLASS_COW, active: true,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalCalvingRecords', CalvingEntity.create({
      operationId: OP, damId: dam3, calfId: null, calvedAt: localNoon(2026, 4, 1),
    }), CalvingEntity.validate, CalvingEntity.toSupabaseShape, 'animal_calving_records');

    const day = addDays('2026-05-01', 206);
    openOverdueWeaningSheet(day);
    const sheet = document.getElementById('overdue-weaning-sheet-panel');
    expect(sheet).toBeTruthy();
    expect(sheet.textContent).toContain('calf gone');
    expect(sheet.querySelector('[data-testid="overdue-weaning-date"]').value).toBe(day);
    expect(sheet.querySelector(`[data-testid="overdue-wean-date-${calf2}"]`).value).toBe('2026-06-01');
    const markNull = sheet.querySelector(`[data-testid="overdue-mark-weaned-${dam3}"]`);
    expect(markNull.disabled).toBe(true);
    expect(sheet.querySelector(`[data-testid="dry-off-${dam3}"]`)).toBeTruthy();

    sheet.querySelector(`[data-testid="overdue-mark-weaned-${COW_ID}"]`).click();
    expect(getById('animals', CALF_ID).weaned).toBe(true);
    expect(getById('animals', CALF_ID).weanedDate).toBe(day);

    // Re-open list still has the gone-calf dam; Mark all uses each row's date (cull_date pre-fill)
    openOverdueWeaningSheet(day);
    const panel = document.getElementById('overdue-weaning-sheet-panel');
    expect(panel.querySelector(`[data-testid="overdue-wean-date-${calf2}"]`).value).toBe('2026-06-01');
    panel.querySelector('[data-testid="overdue-mark-all-weaned"]').click();
    expect(getById('animals', calf2).weaned).toBe(true);
    expect(getById('animals', calf2).weanedDate).toBe('2026-06-01');
  });

  it('22b. overdue sheet lists every same-day offspring', () => {
    seedBase();
    const twin = '00000000-0000-0000-0000-000000000634';
    add('animals', AnimalEntity.create({
      id: twin, operationId: OP, sex: 'female', tagNum: 'CF-T', classId: CLASS_CALF, active: true, weaned: false,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalCalvingRecords', CalvingEntity.create({
      operationId: OP, damId: COW_ID, calfId: twin, calvedAt: localNoon(2026, 4, 1, 15),
    }), CalvingEntity.validate, CalvingEntity.toSupabaseShape, 'animal_calving_records');
    const day = addDays('2026-05-01', 206);
    openOverdueWeaningSheet(day);
    const sheet = document.getElementById('overdue-weaning-sheet-panel');
    expect(sheet.textContent).toContain('CF-01');
    expect(sheet.textContent).toContain('CF-T');
    expect(sheet.querySelector(`[data-testid="overdue-mark-weaned-${COW_ID}"]`)).toBeTruthy();
    expect(sheet.querySelector(`[data-testid="overdue-mark-weaned-calf-${twin}"]`)).toBeTruthy();
  });

  it('23. chip: Lactating on a lactating female; Dry only when the class has a lactating %; never on males or bulk', () => {
    const cowCls = { id: 'c-cow', species: 'beef_cattle', role: 'cow', dmiPct: 2.5, dmiPctLactating: 3.0 };
    const heiferCls = { id: 'c-heifer', species: 'beef_cattle', role: 'heifer', dmiPct: 2.5, dmiPctLactating: null };
    const ctx = {
      animalClasses: [cowCls, heiferCls],
      animals: [
        { id: 'cow-1', sex: 'female', classId: 'c-cow', isBulk: false },
        { id: 'calf-1', weaned: false },
      ],
      calvingRecords: [{ damId: 'cow-1', calfId: 'calf-1', calvedAt: '2026-05-01', stillbirth: false }],
    };
    const lact = renderLactationChip({ id: 'cow-1', sex: 'female', classId: 'c-cow', isBulk: false }, '2026-06-01', ctx);
    expect(lact.textContent).toBe('Lactating');
    const dryCtx = { ...ctx, animals: [{ id: 'cow-1', sex: 'female', classId: 'c-cow', isBulk: false }, { id: 'calf-1', weaned: true, weanedDate: '2026-05-15' }] };
    const dry = renderLactationChip({ id: 'cow-1', sex: 'female', classId: 'c-cow', isBulk: false }, '2026-06-01', dryCtx);
    expect(dry.textContent).toBe('Dry');
    const heifer = renderLactationChip({ id: 'h-1', sex: 'female', classId: 'c-heifer', isBulk: false }, '2026-06-01', {
      animalClasses: [heiferCls], animals: [], calvingRecords: [],
    });
    expect(heifer).toBeNull();
    expect(renderLactationChip({ id: 'bull', sex: 'male', classId: 'c-cow' }, '2026-06-01', ctx)).toBeNull();
    expect(renderLactationChip({ id: 'lot', sex: 'female', classId: 'c-cow', isBulk: true, bulkHeadCount: 10 }, '2026-06-01', ctx)).toBeNull();
  });
});

const NULL_CALF_DAM = '00000000-0000-0000-0000-000000000633';

function herdSnapshot() {
  return JSON.parse(JSON.stringify({
    animals: getAll('animals'),
    animalLactationPeriods: getAll('animalLactationPeriods'),
  }));
}

function overdueSheetOpen() {
  const wrap = document.getElementById('overdue-weaning-sheet-wrap');
  return !!(wrap && wrap.classList.contains('open'));
}

describe('Overdue weaning Cancel button', () => {
  beforeEach(() => {
    _reset();
    document.body.innerHTML = '';
    setLocale('en', en);
    setSyncAdapter({
      push: () => {},
      pushBatch: () => {},
      pull: () => {},
      pullAll: () => {},
      delete: () => {},
      isOnline: () => true,
      getStatus: () => 'idle',
      onStatusChange: () => {},
    });
  });

  it('1. Cancel is present, outlined, enabled, and after Mark all weaned', () => {
    seedBase();
    const day = addDays('2026-05-01', 206);
    openOverdueWeaningSheet(day);
    const actions = document.querySelector('[data-testid="overdue-weaning-actions"]');
    const markAll = document.querySelector('[data-testid="overdue-mark-all-weaned"]');
    const cancel = document.querySelector('[data-testid="overdue-weaning-cancel"]');
    expect(actions).toBeTruthy();
    expect(cancel).toBeTruthy();
    expect(cancel.textContent).toBe('Cancel');
    expect(cancel.tagName).toBe('BUTTON');
    expect(cancel.getAttribute('type')).toBe('button');
    expect(cancel.classList.contains('btn')).toBe(true);
    expect(cancel.classList.contains('btn-outline')).toBe(true);
    expect(cancel.disabled).toBe(false);
    expect(cancel.closest('[data-testid="overdue-weaning-actions"]')).toBe(actions);
    expect(markAll.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(actions.children[0]).toBe(markAll);
    expect(actions.children[1]).toBe(cancel);
  });

  it('2. Cancel closes without writing or repainting', () => {
    seedBase();
    const day = addDays('2026-05-01', 206);
    openOverdueWeaningSheet(day);
    const before = herdSnapshot();
    const cancel = document.querySelector('[data-testid="overdue-weaning-cancel"]');
    cancel.click();
    expect(overdueSheetOpen()).toBe(false);
    expect(cancel.isConnected).toBe(true);
    expect(herdSnapshot()).toEqual(before);
    const calf = getById('animals', CALF_ID);
    expect(calf.weaned).toBe(false);
    expect(calf.weanedDate ?? null).toBeNull();
  });

  it('3. Cancel stays enabled and closes when Mark all weaned is disabled', () => {
    add('operations', OperationEntity.create({ id: OP, name: 'Op 612', unitSystem: 'metric' }),
      OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('animalClasses', AnimalClassEntity.create({
      id: CLASS_COW, operationId: OP, name: 'Cow', species: 'beef_cattle', role: 'cow',
      defaultWeightKg: 545, dmiPct: 2.5, dmiPctLactating: 3.0,
    }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
    add('animalClasses', AnimalClassEntity.create({
      id: CLASS_CALF, operationId: OP, name: 'Calf', species: 'beef_cattle', role: 'calf',
      defaultWeightKg: 113, dmiPct: 3.0, weaningAgeDays: 205,
    }), AnimalClassEntity.validate, AnimalClassEntity.toSupabaseShape, 'animal_classes');
    add('animals', AnimalEntity.create({
      id: NULL_CALF_DAM, operationId: OP, sex: 'female', tagNum: 'C-03', classId: CLASS_COW, active: true,
    }), AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals');
    add('animalCalvingRecords', CalvingEntity.create({
      operationId: OP, damId: NULL_CALF_DAM, calfId: null, calvedAt: localNoon(2026, 4, 1),
    }), CalvingEntity.validate, CalvingEntity.toSupabaseShape, 'animal_calving_records');

    const day = addDays('2026-05-01', 206);
    openOverdueWeaningSheet(day);
    const markAll = document.querySelector('[data-testid="overdue-mark-all-weaned"]');
    const cancel = document.querySelector('[data-testid="overdue-weaning-cancel"]');
    expect(markAll).toBeTruthy();
    expect(markAll.disabled).toBe(true);
    expect(cancel).toBeTruthy();
    expect(cancel.disabled).toBe(false);
    const before = herdSnapshot();
    cancel.click();
    expect(overdueSheetOpen()).toBe(false);
    expect(herdSnapshot()).toEqual(before);
  });

  it('4. Empty state shows Cancel and clicking it closes the sheet', () => {
    seedBase();
    const day = addDays('2026-05-01', 10);
    openOverdueWeaningSheet(day);
    expect(document.querySelector('[data-testid="overdue-weaning-empty"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="overdue-mark-all-weaned"]')).toBeNull();
    const actions = document.querySelector('[data-testid="overdue-weaning-actions"]');
    const cancel = document.querySelector('[data-testid="overdue-weaning-cancel"]');
    const status = document.querySelector('[data-testid="overdue-weaning-status"]');
    expect(cancel).toBeTruthy();
    expect(actions.querySelectorAll('button')).toHaveLength(1);
    expect(actions.children[0]).toBe(cancel);
    expect(status.nextElementSibling).toBe(actions);
    cancel.click();
    expect(overdueSheetOpen()).toBe(false);
  });

  it('5. Reopen after Cancel lists the same rows', () => {
    seedBase();
    const day = addDays('2026-05-01', 206);
    openOverdueWeaningSheet(day);
    const before = [...document.querySelectorAll('[data-testid^="overdue-weaning-row-"]')]
      .map((node) => node.getAttribute('data-testid'));
    expect(before.length).toBeGreaterThan(0);
    document.querySelector('[data-testid="overdue-weaning-cancel"]').click();
    expect(overdueSheetOpen()).toBe(false);
    openOverdueWeaningSheet(day);
    expect(overdueSheetOpen()).toBe(true);
    const after = [...document.querySelectorAll('[data-testid^="overdue-weaning-row-"]')]
      .map((node) => node.getAttribute('data-testid'));
    expect(after).toEqual(before);
    expect(document.querySelector('[data-testid="overdue-weaning-cancel"]')).toBeTruthy();
  });

  it('6. Header Close and backdrop close the sheet without writing', () => {
    seedBase();
    const day = addDays('2026-05-01', 206);
    openOverdueWeaningSheet(day);
    const closeBtn = document.querySelector('[data-testid="overdue-weaning-close"]');
    expect(closeBtn.textContent).toBe('Close');
    expect(closeBtn.className).toBe('btn btn-outline btn-xs');
    const beforeClose = herdSnapshot();
    closeBtn.click();
    expect(overdueSheetOpen()).toBe(false);
    expect(herdSnapshot()).toEqual(beforeClose);
    expect(getById('animals', CALF_ID).weaned).toBe(false);

    openOverdueWeaningSheet(day);
    expect(overdueSheetOpen()).toBe(true);
    const beforeBackdrop = herdSnapshot();
    document.querySelector('#overdue-weaning-sheet-wrap .sheet-backdrop').click();
    expect(overdueSheetOpen()).toBe(false);
    expect(herdSnapshot()).toEqual(beforeBackdrop);
    expect(getById('animals', CALF_ID).weaned).toBe(false);
    expect(getById('animals', CALF_ID).weanedDate ?? null).toBeNull();
  });
});

function clearHost(host) {
  host.replaceChildren();
}

describe('OI-0293 test 18 — DMI-9, FED-6, stored-feed plan and Actual use the new demand', () => {
  beforeEach(() => {
    _reset();
    setSyncAdapter({
      push: () => {}, pushBatch: () => {}, pull: () => {}, pullAll: () => {}, delete: () => {},
      isOnline: () => true, getStatus: () => 'idle', onStatusChange: () => {},
    });
  });

  it('one event fixture: lactating demand is 16.35 kg, dry is 13.625 kg, all four readers agree', () => {
    seedBase();
    add('groups', GroupEntity.create({ id: GRP, operationId: OP, name: 'Cows' }),
      GroupEntity.validate, GroupEntity.toSupabaseShape, 'groups');
    add('events', EventEntity.create({
      id: EVT, operationId: OP, farmId: FARM, dateOut: null,
    }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('eventGroupWindows', GroupWindowEntity.create({
      id: GW, operationId: OP, eventId: EVT, groupId: GRP, dateJoined: '2026-06-01', timeJoined: '00:00', dateLeft: null, // whole first day (part B hours)
      headCount: 1, avgWeightKg: 545,
    }), GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    add('animalGroupMemberships', MembershipEntity.create({
      operationId: OP, animalId: COW_ID, groupId: GRP, dateJoined: '2026-01-01', dateLeft: null,
    }), MembershipEntity.validate, MembershipEntity.toSupabaseShape, 'animal_group_memberships');
    add('animalWeightRecords', WeightEntity.create({
      operationId: OP, animalId: COW_ID, recordedAt: '2026-04-01T12:00:00.000Z', weightKg: 545, source: 'manual',
    }), WeightEntity.validate, WeightEntity.toSupabaseShape, 'animal_weight_records');

    const demandOpts = {
      groupWindows: getAll('eventGroupWindows'),
      memberships: getAll('animalGroupMemberships'),
      animals: getAll('animals'),
      animalClasses: getAll('animalClasses'),
      animalWeightRecords: getAll('animalWeightRecords'),
      calvingRecords: getAll('animalCalvingRecords'),
      events: getAll('events').map(e => ({ ...e, dateIn: '2026-06-01' })),
      groups: getAll('groups'),
    };
    const date = '2026-06-01';
    const wet = groupWindowsDailyDmiKg(date, demandOpts);
    expect(wet).toBeCloseTo(16.35, 6);
    expect(needOnDate(date, { today: date, demandOpts })).toBeCloseTo(16.35, 6);

    const dryOpts = { ...demandOpts, calvingRecords: [] };
    expect(groupWindowsDailyDmiKg(date, dryOpts)).toBeCloseTo(13.625, 6);
    expect(needOnDate(date, { today: date, demandOpts: dryOpts })).toBeCloseTo(13.625, 6);

    const runArgs = {
      today: date, days: 1, events: demandOpts.events,
      groupWindows: demandOpts.groupWindows, memberships: demandOpts.memberships,
      animals: demandOpts.animals, animalClasses: demandOpts.animalClasses,
      animalWeightRecords: demandOpts.animalWeightRecords, groups: demandOpts.groups,
    };
    const wetRun = computeFeedRunRate({ ...runArgs, calvingRecords: demandOpts.calvingRecords });
    const dryRun = computeFeedRunRate({ ...runArgs, calvingRecords: [] });
    expect(wetRun.impliedPasture.status).toBe('ok');
    expect(wetRun.impliedPasture.demandDmKg).toBeCloseTo(16.35, 6);
    expect(dryRun.impliedPasture.demandDmKg).toBeCloseTo(13.625, 6);

    const LOC = '00000000-0000-0000-0000-00000000061d';
    const FT = '00000000-0000-0000-0000-00000000061e';
    const FE = '00000000-0000-0000-0000-00000000061f';
    const FC = '00000000-0000-0000-0000-000000000620';
    const FCI = '00000000-0000-0000-0000-000000000621';
    const PW = '00000000-0000-0000-0000-000000000622';
    const actual = computeEventDmiActual({
      event: { ...getById('events', EVT), dateIn: '2026-06-01' },
      groupWindows: demandOpts.groupWindows,
      memberships: demandOpts.memberships,
      animals: demandOpts.animals,
      animalClasses: demandOpts.animalClasses,
      animalWeightRecords: demandOpts.animalWeightRecords,
      calvingRecords: demandOpts.calvingRecords,
      paddockWindows: [{
        id: PW, eventId: EVT, locationId: LOC,
        dateOpened: '2026-06-01', timeOpened: '00:00', dateClosed: null, areaPct: 100,
      }],
      locations: { [LOC]: { id: LOC, type: 'land', areaHa: 4 } },
      feedEntries: [{
        id: FE, eventId: EVT, locationId: LOC,
        date: '2026-06-01', time: '00:00', quantity: 4,
        weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, kind: 'inventory_feeding', feedTypeId: FT,
      }],
      feedChecks: [{ id: FC, eventId: EVT, date: '2026-06-02', time: '00:00', isCloseReading: false }],
      feedCheckItems: [{
        id: FCI, feedCheckId: FC, locationId: LOC, feedTypeId: FT,
        remainingQuantity: 3, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85,
      }],
      batches: {},
      feedTypes: [{ id: FT, unit: 'bale', dmPct: 85 }],
    }, { today: '2026-06-10' });
    expect(actual.show).toBe(true);
    expect(actual.targetKgPerDay).toBeCloseTo(16.35, 6);
  });
});

describe('OI-0293 test 24 — R7 grep: every listed caller passes calvingRecords', () => {
  const ROOT = join(__dirname, '../..');
  const FNS = [
    'groupDayDmi',
    'groupDayMembers',
    'groupWindowsDailyDemand',
    'groupWindowsDailyDmiKg',
    'dailyDmiForAnimal',
    'farmWideActiveDmiKg',
  ];
  const REASONS = new Map([
    ['src/calcs/window-helpers.js:groupDayMembers', 'definition / forwards ctx'],
    ['src/calcs/primitives/rates.js:groupDayMembers', 'groupDayExcretionRates forwards ctx (moved from window-helpers)'],
    ['src/calcs/primitives/animal-days.js:groupDayMembers', 'definition / forwards ctx'],
    ['src/calcs/window-helpers.js:groupDayDmi', 'definition / forwards ctx'],
    ['src/calcs/window-helpers.js:groupWindowsDailyDemand', 'definition / forwards opts'],
    ['src/calcs/window-helpers.js:groupWindowsDailyDmiKg', 'sums demand rows; opts already carry calvingRecords'],
    ['src/calcs/stored-feed-plan.js:groupWindowsDailyDmiKg', 'forwards demandOpts (includes calvingRecords)'],
    ['src/calcs/event-dmi-actual.js:groupWindowsDailyDmiKg', 'forwards demandOpts (includes calvingRecords)'],
    ['src/calcs/feed-check-plausibility.js:groupWindowsDailyDmiKg', 'forwards demand (includes calvingRecords)'],
    ['src/calcs/feed-run-rate.js:groupWindowsDailyDemand', 'forwards demandOpts (includes calvingRecords)'],
    ['src/features/feed/stored-feed-fill-preview.js:groupWindowsDailyDemand', 'forwards demandOpts (includes calvingRecords)'],
    ['src/features/feed/stored-feed-fill-preview.js:groupDayMembers', 'forwards demandOpts (includes calvingRecords)'],
    ['src/features/events/rotation-calendar/location-metrics.js:groupWindowsDailyDemand', 'eventDayDemandRows and computeLocationMetrics pass calvingRecords in demandOpts'],
    ['src/features/events/rotation-calendar/winter-history-metrics.js:groupWindowsDailyDemand', 'forwards demandOpts (includes calvingRecords)'],
    ['src/features/dashboard/index.js:groupDayDmi', 'spreads groupDmiCtx() which includes calvingRecords'],
    ['src/features/feed/feed-day-goal.js:dailyDmiForAnimal', 'takes a lactating flag; farmWideActiveDmiKg reads animalCalvingRecords'],
    ['src/features/feed/feed-day-goal.js:farmWideActiveDmiKg', 'loads animalCalvingRecords from the store'],
    ['src/calcs/feed-forage.js:groupWindowsDailyDmiKg', 'DMI-8 dailyDemand forwards opts that include calvingRecords'],
  ]);

  function walk(dir, out = []) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(js|mjs)$/.test(name)) out.push(p);
    }
    return out;
  }

  function callersOf(fnName) {
    const re = new RegExp(String.raw`\b${fnName}\s*\(`, 'g');
    const hits = [];
    for (const file of walk(join(ROOT, 'src'))) {
      const rel = relative(ROOT, file).replaceAll('\\', '/');
      const text = readFileSync(file, 'utf8');
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        re.lastIndex = 0;
        if (!re.test(lines[i])) continue;
        if (/^\s*(export\s+)?(function|async\s+function)\s/.test(lines[i])) continue;
        const window = lines.slice(i, Math.min(lines.length, i + 12)).join('\n');
        hits.push({ rel, line: i + 1, window, fnName });
      }
    }
    return hits;
  }

  it('every listed caller passes calvingRecords, or is named here with a reason', () => {
    const missing = [];
    const demandCallers = [];
    for (const fnName of FNS) {
      for (const hit of callersOf(fnName)) {
        if (fnName === 'groupWindowsDailyDemand') demandCallers.push(`${hit.rel}:${hit.line}`);
        const key = `${hit.rel}:${fnName}`;
        if (REASONS.has(key)) continue;
        if (hit.window.includes('calvingRecords')) continue;
        missing.push(`${hit.rel}:${hit.line}:${fnName}`);
      }
    }
    expect(missing).toEqual([]);
    const eventDay = demandCallers.filter(s => s.includes('location-metrics.js') && readFileSync(join(ROOT, 'src/features/events/rotation-calendar/location-metrics.js'), 'utf8').includes('export function eventDayDemandRows'));
    expect(demandCallers.some(s => s.includes('location-metrics.js'))).toBe(true);
    // Acceptance: eventDayDemandRows is a groupWindowsDailyDemand caller.
    const loc = readFileSync(join(ROOT, 'src/features/events/rotation-calendar/location-metrics.js'), 'utf8');
    const fnStart = loc.indexOf('export function eventDayDemandRows');
    const fnEnd = loc.indexOf('\nexport function', fnStart + 10);
    const body = loc.slice(fnStart, fnEnd > fnStart ? fnEnd : fnStart + 4000);
    expect(body).toMatch(/groupWindowsDailyDemand\s*\(/);
    expect(eventDay.length).toBeGreaterThan(0);
    void eventDay;

    const dmi8Missing = [];
    const dmi8CallRe = /\b(?:dmi8\.fn|dmi8Fn)\s*\(/;
    const calcFnRe = /\bcalc\.fn\s*\(/;
    for (const file of walk(join(ROOT, 'src'))) {
      const rel = relative(ROOT, file).replaceAll('\\', '/');
      const text = readFileSync(file, 'utf8');
      const lines = text.split('\n');
      const mentionsDmi8 = text.includes("getCalcByName('DMI-8')") || text.includes('getCalcByName("DMI-8")') || rel.endsWith('event-feed-days.js') || rel.endsWith('dmi-chart-context.js');
      for (let i = 0; i < lines.length; i += 1) {
        const isNamedDmi8Call = dmi8CallRe.test(lines[i]);
        dmi8CallRe.lastIndex = 0;
        let isCalcDmi8Call = false;
        if (mentionsDmi8 && calcFnRe.test(lines[i])) {
          const prior = lines.slice(Math.max(0, i - 80), i + 1).join('\n');
          isCalcDmi8Call = /getCalcByName\(['"]DMI-8['"]\)/.test(prior)
            && !/getCalcByName\(['"](?!DMI-8)[^'"]+['"]\)/.test(prior.split(/getCalcByName\(['"]DMI-8['"]\)/).pop());
        }
        calcFnRe.lastIndex = 0;
        if (!isNamedDmi8Call && !isCalcDmi8Call) continue;
        if (/^\s*(export\s+)?(function|async\s+function)\s/.test(lines[i])) continue;
        const window = lines.slice(i, Math.min(lines.length, i + 40)).join('\n');
        if (window.includes('calvingRecords')) continue;
        dmi8Missing.push(`${rel}:${i + 1}`);
      }
    }
    expect(dmi8Missing).toEqual([]);

    const sheet = readFileSync(join(ROOT, 'src/features/events/rotation-calendar/past-event-detail-sheet.js'), 'utf8');
    const ctxStart = sheet.indexOf('function metricCtxFromStore');
    expect(ctxStart).toBeGreaterThan(-1);
    const ctxEnd = sheet.indexOf('\nfunction ', ctxStart + 10);
    const ctxBody = sheet.slice(ctxStart, ctxEnd > ctxStart ? ctxEnd : ctxStart + 2000);
    expect(ctxBody).toMatch(/calvingRecords:\s*getAll\('animalCalvingRecords'\)/);
  });
});
