/**
 * Migration 078 held proof. Ceiling stays 76 and [77, 78] are held, so the three
 * farm_settings unweaned ADG columns and all UI controls/badges stay off.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  RELEASED_SCHEMA_VERSION,
  HELD_SCHEMA_VERSIONS,
  UNWEANED_ADG_SCHEMA_VERSION,
  STAGED_COLUMNS,
  STAGED_TABLES,
  isUnweanedAdgReleased,
} from '../../src/data/schema-release.js';
import * as FarmSetting from '../../src/entities/farm-setting.js';
import * as Animal from '../../src/entities/animal.js';
import * as WeightRecord from '../../src/entities/animal-weight-record.js';
import { add } from '../../src/data/store.js';
import { resetForms, OP, FARM } from './manual-entry-helpers.js';
import { renderSettingsScreen } from '../../src/features/settings/index.js';
import { renderToolsSection } from '../../src/features/settings/tools-section.js';
import { renderAnimalsScreen, openAnimalSheet } from '../../src/features/animals/index.js';

const SQL_PATH = resolve('supabase/migrations/078_farm_settings_unweaned_adg.sql');
const ADG_COLS = [
  'unweaned_adg_calf_kg_day',
  'unweaned_adg_lamb_kg_day',
  'unweaned_adg_kid_kg_day',
];

describe('migration 078 held gate (unweaned ADG)', () => {
  beforeEach(() => {
    resetForms('imperial');
  });

  it('keeps ceiling at 76, holds [77, 78], and registers STAGED_COLUMNS[78]', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(UNWEANED_ADG_SCHEMA_VERSION).toBe(78);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    expect(isUnweanedAdgReleased()).toBe(false);
    expect(isUnweanedAdgReleased(78, [78])).toBe(false);
    expect(isUnweanedAdgReleased(78, [77])).toBe(true);
    expect(isUnweanedAdgReleased(78, [])).toBe(true);
    expect(STAGED_COLUMNS[78]).toEqual({ farm_settings: ADG_COLS });
    expect(STAGED_TABLES[78]).toBeUndefined();
  });

  it('omits the three columns from farm-setting toSupabaseShape and nulls them on read while held', () => {
    const fs = FarmSetting.create({
      operationId: OP,
      farmId: FARM,
      unweanedAdgCalfKgDay: 1.1,
      unweanedAdgLambKgDay: 0.3,
      unweanedAdgKidKgDay: 0.2,
    });
    const payload = FarmSetting.toSupabaseShape(fs);
    for (const col of ADG_COLS) {
      expect(Object.hasOwn(payload, col)).toBe(false);
    }

    const parsed = FarmSetting.fromSupabaseShape({
      id: fs.id,
      operation_id: OP,
      farm_id: FARM,
      unweaned_adg_calf_kg_day: '1.1',
      unweaned_adg_lamb_kg_day: '0.3',
      unweaned_adg_kid_kg_day: '0.2',
    });
    expect(parsed.unweanedAdgCalfKgDay).toBeNull();
    expect(parsed.unweanedAdgLambKgDay).toBeNull();
    expect(parsed.unweanedAdgKidKgDay).toBeNull();
  });

  it('renders no Settings fields, Tools row, Animals button, or Weight history badge while held', () => {
    const fs = FarmSetting.create({ operationId: OP, farmId: FARM });
    add('farmSettings', fs, FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');

    const settingsRoot = document.createElement('div');
    document.body.appendChild(settingsRoot);
    renderSettingsScreen(settingsRoot);
    expect(settingsRoot.querySelector('[data-testid="settings-farm-unweaned-adg"]')).toBeNull();
    expect(settingsRoot.querySelector('[data-testid="settings-farm-unweanedAdgCalf"]')).toBeNull();
    settingsRoot.remove();

    const toolsEl = renderToolsSection(OP);
    expect(toolsEl.querySelector('[data-testid="tools-unweaned-adg-row"]')).toBeNull();
    expect(toolsEl.querySelector('[data-testid="tools-unweaned-adg-open"]')).toBeNull();

    const animalsRoot = document.createElement('div');
    document.body.appendChild(animalsRoot);
    renderAnimalsScreen(animalsRoot);
    expect(animalsRoot.querySelector('[data-testid="animals-unweaned-adg-open"]')).toBeNull();
    animalsRoot.remove();

    const calf = Animal.create({
      operationId: OP,
      farmId: FARM,
      tagNumber: 'C-101',
      name: 'Clover',
      species: 'beef_cattle',
      active: true,
    });
    add('animals', calf, Animal.validate, Animal.toSupabaseShape, 'animals');
    const wr = WeightRecord.create({
      operationId: OP,
      animalId: calf.id,
      recordedAt: '2026-12-20T12:00:00',
      weightKg: 80,
      source: 'adg_estimate',
      notes: 'Estimated via ADG (2.00 lb/day × 20 days)',
    });
    add('animalWeightRecords', wr, WeightRecord.validate, WeightRecord.toSupabaseShape, 'animal_weight_records');

    openAnimalSheet(calf, OP, FARM);
    expect(document.querySelector(`[data-testid="adg-weight-badge-${wr.id}"]`)).toBeNull();
  });

  it('has a valid file-only 078 migration SQL with BEGIN/COMMIT, 3 nullable cols, 3 CHECKs, no policy changes, and schema_version 78 stamp', () => {
    const sql = readFileSync(SQL_PATH, 'utf8');
    expect(sql).toMatch(/\bBEGIN;/);
    expect(sql).toMatch(/\bCOMMIT;/);
    for (const col of ADG_COLS) {
      expect(sql).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS ${col}\\s+numeric NULL`));
      expect(sql).toMatch(new RegExp(`farm_settings_${col}_check`));
      expect(sql).toMatch(new RegExp(`CHECK \\(${col} IS NULL OR \\(${col} > 0 AND ${col} <= 5\\)\\)`));
    }
    expect(sql).not.toMatch(/CREATE POLICY|DROP POLICY|ALTER POLICY/i);
    expect(sql).toMatch(/UPDATE public\.operations\s+SET schema_version = 78\s+WHERE schema_version < 78;/);
  });
});
