/**
 * Migration 078 released behavior tests. The unweaned ADG gate is on by default
 * at ceiling 79 with nothing held.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

import * as FarmSetting from '../../src/entities/farm-setting.js';
import * as Animal from '../../src/entities/animal.js';
import * as AnimalClass from '../../src/entities/animal-class.js';
import * as WeightRecord from '../../src/entities/animal-weight-record.js';
import * as Group from '../../src/entities/group.js';
import * as GroupMembership from '../../src/entities/animal-group-membership.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import {
  RELEASED_SCHEMA_VERSION,
  HELD_SCHEMA_VERSIONS,
  isUnweanedAdgReleased,
} from '../../src/data/schema-release.js';
import * as store from '../../src/data/store.js';
import { resetForms, OP, FARM } from './manual-entry-helpers.js';
import { setUnitSystem } from '../../src/utils/preferences.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import {
  UNWEANED_ADG_BUILT_IN_KG_DAY,
  unweanedAdgCandidates,
  proposedWeightKg,
  resolveUnweanedAdgDefaults,
  adgEstimateNote,
  formatAdgRate,
} from '../../src/features/animals/unweaned-adg.js';
import {
  openUnweanedAdgSheet,
  commitUnweanedAdgSave,
  renderUnweanedAdgSettingsBlock,
} from '../../src/features/animals/unweaned-adg-sheet.js';
import { renderAnimalsScreen, openAnimalSheet } from '../../src/features/animals/index.js';
import { renderToolsSection } from '../../src/features/settings/tools-section.js';

function makeClass(overrides) {
  return AnimalClass.create({
    operationId: OP,
    farmId: FARM,
    name: 'Beef Calf',
    species: 'beef_cattle',
    role: 'calf',
    defaultWeightKg: 100,
    dmiPctBw: 2.5,
    ...overrides,
  });
}

function makeAnimal(overrides) {
  return Animal.create({
    operationId: OP,
    farmId: FARM,
    tagNumber: 'T-1',
    name: 'Spot',
    species: 'beef_cattle',
    active: true,
    ...overrides,
  });
}

describe('migration 078 released default gate', () => {
  it('is released by default at ceiling 79 with nothing held', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(79);
    expect(HELD_SCHEMA_VERSIONS).toEqual([80]);
    expect(isUnweanedAdgReleased()).toBe(true);
  });
});

describe('migration 078 released behavior (unweaned ADG)', () => {
  beforeEach(() => {
    resetForms('imperial');
    vi.restoreAllMocks();
  });

  it('round-trips farm-setting ADG fields, coerces numeric strings, and validates (> 0 and <= 5)', () => {
    const fs = FarmSetting.create({
      operationId: OP,
      farmId: FARM,
      unweanedAdgCalfKgDay: 0.9072,
      unweanedAdgLambKgDay: 0.25,
      unweanedAdgKidKgDay: 5,
    });
    expect(FarmSetting.validate(fs).valid).toBe(true);

    const sb = FarmSetting.toSupabaseShape(fs);
    expect(sb.unweaned_adg_calf_kg_day).toBe(0.9072);
    expect(sb.unweaned_adg_lamb_kg_day).toBe(0.25);
    expect(sb.unweaned_adg_kid_kg_day).toBe(5);

    const back = FarmSetting.fromSupabaseShape({
      ...sb,
      unweaned_adg_calf_kg_day: '1.15',
      unweaned_adg_lamb_kg_day: null,
      unweaned_adg_kid_kg_day: '0.20',
    });
    expect(back.unweanedAdgCalfKgDay).toBe(1.15);
    expect(back.unweanedAdgLambKgDay).toBeNull();
    expect(back.unweanedAdgKidKgDay).toBe(0.2);

    for (const bad of [0, -0.5, 5.01, Number.NaN]) {
      const invalid = { ...fs, unweanedAdgCalfKgDay: bad };
      const res = FarmSetting.validate(invalid);
      expect(res.valid).toBe(false);
      expect(res.errors.join(' ')).toMatch(/unweanedAdgCalfKgDay must be greater than 0 and at most 5 kg\/day/);
    }
  });

  it('resolves built-in defaults, prefers stored values, and formats kid default to 2 decimals in both units', () => {
    expect(resolveUnweanedAdgDefaults(null)).toEqual(UNWEANED_ADG_BUILT_IN_KG_DAY);
    expect(resolveUnweanedAdgDefaults({ unweanedAdgCalfKgDay: 1.2, unweanedAdgLambKgDay: null })).toEqual({
      calf: 1.2,
      lamb: 0.2268,
      kid: 0.1588,
    });
    expect(formatAdgRate(UNWEANED_ADG_BUILT_IN_KG_DAY.kid, 'imperial')).toBe('0.35');
    expect(formatAdgRate(UNWEANED_ADG_BUILT_IN_KG_DAY.kid, 'metric')).toBe('0.16');
    expect(formatAdgRate(UNWEANED_ADG_BUILT_IN_KG_DAY.calf, 'imperial')).toBe('2.00');
  });

  it('migrates backups 77 -> 78 adding null columns only when absent and stamping 78', () => {
    const backup = {
      schema_version: 77,
      tables: {
        operations: [{ id: OP, schema_version: 77 }],
        farm_settings: [
          { id: 'fs-1' },
          { id: 'fs-2', unweaned_adg_calf_kg_day: 1.1 },
        ],
      },
    };
    const migrated = BACKUP_MIGRATIONS[77](backup);
    expect(migrated.schema_version).toBe(78);
    expect(migrated.tables.operations[0].schema_version).toBe(78);
    expect(migrated.tables.farm_settings[0]).toEqual({
      id: 'fs-1',
      unweaned_adg_calf_kg_day: null,
      unweaned_adg_lamb_kg_day: null,
      unweaned_adg_kid_kg_day: null,
    });
    expect(migrated.tables.farm_settings[1].unweaned_adg_calf_kg_day).toBe(1.1);
    expect(migrated.tables.farm_settings[1].unweaned_adg_lamb_kg_day).toBeNull();
    expect(migrated.tables.farm_settings[1].unweaned_adg_kid_kg_day).toBeNull();
  });

  it('filters candidates by species/role, bulk, archived, departed, weaned, and birth date (including calving fallback)', () => {
    const calfCls = makeClass({ name: 'Beef Calf', species: 'beef_cattle', role: 'calf' });
    const lambCls = makeClass({ name: 'Lamb', species: 'sheep', role: 'lamb' });
    const kidCls = makeClass({ name: 'Kid', species: 'goat', role: 'kid' });
    const cowCls = makeClass({ name: 'Cow', species: 'beef_cattle', role: 'cow' });
    const otherCls = makeClass({ name: 'Other', species: 'other', role: 'calf' });

    const asOf = '2026-12-20';
    const readyCalf = makeAnimal({ name: 'Alpha', classId: calfCls.id, birthDate: '2026-11-01' });
    const bulkCalf = makeAnimal({ name: 'Bulk', classId: calfCls.id, isBulk: true });
    const archivedCalf = makeAnimal({ name: 'Archived', classId: calfCls.id, archivedAt: '2026-12-01T00:00:00Z' });
    const culledBefore = makeAnimal({ name: 'CulledBefore', classId: calfCls.id, active: false, cullDate: '2026-12-19' });
    const culledAfter = makeAnimal({ name: 'CulledAfter', classId: calfCls.id, active: false, cullDate: '2026-12-22' });
    const weanedBefore = makeAnimal({ name: 'WeanedBefore', classId: lambCls.id, species: 'sheep', weaned: true, weanedDate: '2026-12-15' });
    const weanedAfter = makeAnimal({ name: 'WeanedAfter', classId: lambCls.id, species: 'sheep', weaned: true, weanedDate: '2026-12-25' });
    const bornAfter = makeAnimal({ name: 'BornAfter', classId: kidCls.id, species: 'goat', birthDate: '2026-12-21' });
    const calvingFallback = makeAnimal({ name: 'CalvingKid', classId: kidCls.id, species: 'goat', birthDate: null });
    const adultCow = makeAnimal({ name: 'Cow', classId: cowCls.id });
    const otherSp = makeAnimal({ name: 'Other', classId: otherCls.id, species: 'other' });

    const weightRecords = [
      WeightRecord.create({ operationId: OP, animalId: readyCalf.id, recordedAt: '2026-11-10T12:00:00', weightKg: 40, source: 'manual' }),
      WeightRecord.create({ operationId: OP, animalId: readyCalf.id, recordedAt: '2026-11-20T12:00:00', weightKg: 50, source: 'manual' }),
      WeightRecord.create({ operationId: OP, animalId: culledAfter.id, recordedAt: '2026-12-10T12:00:00', weightKg: 60, source: 'manual' }),
      WeightRecord.create({ operationId: OP, animalId: weanedAfter.id, recordedAt: '2026-12-20T12:00:00', weightKg: 25, source: 'manual' }),
    ];
    const calvingRecords = [
      { id: 'calv-1', calfId: calvingFallback.id, calvedAt: '2026-12-01T14:00:00Z' },
    ];

    const rows = unweanedAdgCandidates({
      animals: [readyCalf, bulkCalf, archivedCalf, culledBefore, culledAfter, weanedBefore, weanedAfter, bornAfter, calvingFallback, adultCow, otherSp],
      animalClasses: [calfCls, lambCls, kidCls, cowCls, otherCls],
      calvingRecords,
      weightRecords,
      asOf,
    });

    const byId = new Map(rows.map((r) => [r.animalId, r]));
    expect([...byId.keys()].sort()).toEqual([readyCalf.id, culledAfter.id, weanedAfter.id, calvingFallback.id].sort());

    // Latest record on/before asOf used; days count timezone-stable (Nov 20 -> Dec 20 = 30 days)
    expect(byId.get(readyCalf.id).status).toBe('ready');
    expect(byId.get(readyCalf.id).startWeightKg).toBe(50);
    expect(byId.get(readyCalf.id).days).toBe(30);
    expect(proposedWeightKg(50, 30, 0.9072)).toBeCloseTo(50 + 30 * 0.9072, 6);

    // Culled after asOf is included on backdated run
    expect(byId.get(culledAfter.id).status).toBe('ready');
    expect(byId.get(culledAfter.id).days).toBe(10);

    // Weighed on asOf -> skipped
    expect(byId.get(weanedAfter.id).status).toBe('skipped');
    expect(byId.get(weanedAfter.id).reasonDay).toBe('2026-12-20');

    // No weight -> needs_start with calving fallback birth date; class default (100 kg) never used
    expect(byId.get(calvingFallback.id).status).toBe('needs_start');
    expect(byId.get(calvingFallback.id).startWeightKg).toBeNull();
    expect(byId.get(calvingFallback.id).startDay).toBe('2026-12-01');
  });

  it('builds estimate notes with and without adjustment suffix', () => {
    expect(adgEstimateNote({ rateText: '2.00', unit: 'lb', days: 45, adjusted: false }))
      .toBe('Estimated via ADG (2.00 lb/day × 45 days)');
    expect(adgEstimateNote({ rateText: '0.35', unit: 'lb', days: 30, adjusted: true }))
      .toBe('Estimated via ADG (0.35 lb/day × 30 days) · weight adjusted before save');
  });

  it('supports sheet interactions: rate change, override/reset, needs-start manual check, backdated save + confirmation, and Weight history badge', () => {
    setUnitSystem('imperial');
    const fs = FarmSetting.create({ operationId: OP, farmId: FARM });
    store.add('farmSettings', fs, FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');

    const calfCls = makeClass({ name: 'Beef Calf', species: 'beef_cattle', role: 'calf' });
    const lambCls = makeClass({ name: 'Lamb', species: 'sheep', role: 'lamb' });
    const kidCls = makeClass({ name: 'Kid', species: 'goat', role: 'kid' });
    store.add('animalClasses', calfCls, AnimalClass.validate, AnimalClass.toSupabaseShape, 'animal_classes');
    store.add('animalClasses', lambCls, AnimalClass.validate, AnimalClass.toSupabaseShape, 'animal_classes');
    store.add('animalClasses', kidCls, AnimalClass.validate, AnimalClass.toSupabaseShape, 'animal_classes');

    const grp = Group.create({ operationId: OP, farmId: FARM, name: 'Nursery', species: 'beef_cattle', active: true });
    store.add('groups', grp, Group.validate, Group.toSupabaseShape, 'groups');

    const readyCalf = makeAnimal({ name: 'Bessie', classId: calfCls.id, birthDate: '2026-10-01' });
    const needsLamb = makeAnimal({ name: 'Woolly', classId: lambCls.id, species: 'sheep', birthDate: '2026-11-01' });
    const skippedKid = makeAnimal({ name: 'Billy', classId: kidCls.id, species: 'goat', birthDate: '2026-11-01' });
    for (const a of [readyCalf, needsLamb, skippedKid]) {
      store.add('animals', a, Animal.validate, Animal.toSupabaseShape, 'animals');
    }
    const mem = GroupMembership.create({ operationId: OP, animalId: readyCalf.id, groupId: grp.id, dateJoined: '2026-10-01' });
    store.add('animalGroupMemberships', mem, GroupMembership.validate, GroupMembership.toSupabaseShape, 'animal_group_memberships');

    store.add('animalWeightRecords', WeightRecord.create({
      operationId: OP, animalId: readyCalf.id, recordedAt: '2026-11-10T12:00:00', weightKg: 50, source: 'manual',
    }), WeightRecord.validate, WeightRecord.toSupabaseShape, 'animal_weight_records');
    store.add('animalWeightRecords', WeightRecord.create({
      operationId: OP, animalId: skippedKid.id, recordedAt: '2026-12-20T12:00:00', weightKg: 15, source: 'manual',
    }), WeightRecord.validate, WeightRecord.toSupabaseShape, 'animal_weight_records');

    // Entry points render when released
    const settingsBlock = renderUnweanedAdgSettingsBlock(fs);
    expect(settingsBlock.el.querySelector('[data-testid="settings-farm-unweanedAdgKid"]').value).toBe('0.35');
    expect(renderToolsSection(OP).querySelector('[data-testid="tools-unweaned-adg-open"]')).not.toBeNull();
    const animalsRoot = document.createElement('div');
    document.body.appendChild(animalsRoot);
    renderAnimalsScreen(animalsRoot);
    expect(animalsRoot.querySelector('[data-testid="animals-unweaned-adg-open"]')).not.toBeNull();
    animalsRoot.remove();

    const confirmEl = document.createElement('div');
    document.body.appendChild(confirmEl);
    openUnweanedAdgSheet({ operationId: OP, confirmEl });

    // Backdate to 2026-12-10
    const dateInput = document.querySelector('[data-testid="adg-asof-date"]');
    dateInput.value = '2026-12-10';
    dateInput.dispatchEvent(new Event('change'));

    // Skipped kid checkbox disabled
    expect(document.querySelector(`[data-testid="adg-save-${skippedKid.id}"]`).disabled).toBe(true);
    // Needs-start lamb checkbox disabled until start weight & date entered, and never auto-checked
    expect(document.querySelector(`[data-testid="adg-save-${needsLamb.id}"]`).disabled).toBe(true);
    const startW = document.querySelector(`[data-testid="adg-start-weight-${needsLamb.id}"]`);
    startW.value = '20';
    startW.dispatchEvent(new Event('input'));
    const lambBox = document.querySelector(`[data-testid="adg-save-${needsLamb.id}"]`);
    expect(lambBox.disabled).toBe(false);
    expect(lambBox.checked).toBe(false);

    // Override readyCalf proposed weight -> Adjusted status & suffix; run-rate change keeps override
    const propInput = document.querySelector(`[data-testid="adg-proposed-${readyCalf.id}"]`);
    propInput.value = '185';
    propInput.dispatchEvent(new Event('input'));
    expect(document.querySelector(`[data-testid="adg-row-${readyCalf.id}"]`).textContent).toContain('Adjusted');
    expect(document.querySelector(`[data-testid="adg-note-${readyCalf.id}"]`).value).toContain('weight adjusted before save');

    // Change calf run rate -> override stays 185, Save defaults checkbox appears
    const calfRate = document.querySelector('[data-testid="adg-run-rate-calf"]');
    calfRate.value = '2.50';
    calfRate.dispatchEvent(new Event('input'));
    expect(document.querySelector(`[data-testid="adg-proposed-${readyCalf.id}"]`).value).toBe('185');
    const saveDefaultsBox = document.querySelector('[data-testid="adg-save-defaults"]');
    expect(saveDefaultsBox).not.toBeNull();
    expect(saveDefaultsBox.checked).toBe(false);

    // Save selected weights
    const splitSpy = vi.spyOn(store, 'maybeSplitForGroup').mockImplementation(() => {});
    document.querySelector('[data-testid="adg-save"]').click();

    const savedWeights = store.getAll('animalWeightRecords').filter((w) => w.source === 'adg_estimate');
    expect(savedWeights).toHaveLength(1);
    expect(savedWeights[0].animalId).toBe(readyCalf.id);
    expect(savedWeights[0].recordedAt).toMatch(/^2026-12-10T12:00/);
    expect(savedWeights[0].notes).toContain('weight adjusted before save');
    // maybeSplitForGroup called with TODAY, not backdated asOf
    expect(splitSpy).toHaveBeenCalledWith(grp.id, getLocalTodayStr());
    // Farm defaults NOT updated since checkbox remained unchecked
    expect(store.getAll('farmSettings')[0].unweanedAdgCalfKgDay).toBeNull();
    // Backdated confirmation includes Past-event weight refresh hint
    expect(confirmEl.textContent).toContain('Past-event weight refresh');
    confirmEl.remove();

    // Weight history badge appears on adg_estimate row only
    openAnimalSheet(readyCalf, OP, FARM);
    const badge = document.querySelector(`[data-testid="adg-weight-badge-${savedWeights[0].id}"]`);
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain('ADG estimate');
    const manualWr = store.getAll('animalWeightRecords').find((w) => w.animalId === readyCalf.id && w.source === 'manual');
    expect(document.querySelector(`[data-testid="adg-weight-badge-${manualWr.id}"]`)).toBeNull();
  });

  it('commits all-or-nothing inside runDurableWrite and saves farm defaults only when checked', () => {
    const fs = FarmSetting.create({ operationId: OP, farmId: FARM });
    store.add('farmSettings', fs, FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');
    const calfCls = makeClass({ name: 'Beef Calf', species: 'beef_cattle', role: 'calf' });
    store.add('animalClasses', calfCls, AnimalClass.validate, AnimalClass.toSupabaseShape, 'animal_classes');
    const calf = makeAnimal({ name: 'Sunny', classId: calfCls.id });
    store.add('animals', calf, Animal.validate, Animal.toSupabaseShape, 'animals');

    const badRecord = WeightRecord.create({
      operationId: OP,
      animalId: calf.id,
      recordedAt: '2026-12-20T12:00:00',
      weightKg: -5,
      source: 'adg_estimate',
    });
    expect(() => commitUnweanedAdgSave({
      operationId: OP,
      asOf: '2026-12-20',
      records: [badRecord],
      saveDefaults: true,
      defaultChanges: { unweanedAdgCalfKgDay: 1.2 },
    })).toThrow();
    expect(store.getAll('animalWeightRecords')).toHaveLength(0);
    expect(store.getAll('farmSettings')[0].unweanedAdgCalfKgDay).toBeNull();

    const goodRecord = WeightRecord.create({
      operationId: OP,
      animalId: calf.id,
      recordedAt: '2026-12-20T12:00:00',
      weightKg: 75,
      source: 'adg_estimate',
      notes: 'Estimated via ADG (2.50 lb/day × 20 days)',
    });
    commitUnweanedAdgSave({
      operationId: OP,
      asOf: '2026-12-20',
      records: [goodRecord],
      saveDefaults: true,
      defaultChanges: { unweanedAdgCalfKgDay: 1.134 },
    });
    expect(store.getAll('animalWeightRecords')).toHaveLength(1);
    expect(store.getAll('farmSettings')[0].unweanedAdgCalfKgDay).toBe(1.134);
  });
});
