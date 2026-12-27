/** @file Entity tests: farm-setting */
import { describe, it, expect } from 'vitest';
import { FIELDS, create, validate, toSupabaseShape, fromSupabaseShape, DAIRY_DEFAULTS, FARM_SETTINGS_COLUMN_DEFAULTS } from '../../../src/entities/farm-setting.js';
import { HELD_SCHEMA_VERSIONS, STAGED_COLUMNS } from '../../../src/data/schema-release.js';

const HELD_COLUMNS = new Set(HELD_SCHEMA_VERSIONS.flatMap(v => STAGED_COLUMNS[v]?.farm_settings ?? []));
const HELD_FIELDS = new Set(Object.keys(FIELDS).filter(k => HELD_COLUMNS.has(FIELDS[k].sbColumn)));

describe('entity: farm-setting', () => {
  const FARM_ID = '550e8400-e29b-41d4-a716-446655440000';
  const OP_ID = '660e8400-e29b-41d4-a716-446655440000';

  it('exports FIELDS with all columns', () => {
    const keys = Object.keys(FIELDS);
    expect(keys).toContain('farmId');
    expect(keys).toContain('defaultAuWeightKg');
    expect(keys).toContain('feedDayGoal');
    expect(keys).toContain('forageQualityScaleMin');
    expect(keys).toContain('thresholdCostPerDayWarn');
    expect(keys).toContain('pregCheckMinDaysSinceExposureCattle');
    expect(keys).toContain('pregCheckMinDaysPostCalvingCattle');
    expect(keys).toContain('pregCheckMinDaysSinceExposureSheep');
    expect(keys).toContain('pregCheckMinDaysPostCalvingSheep');
    expect(keys).toContain('pregCheckMinDaysSinceExposureGoat');
    expect(keys).toContain('pregCheckMinDaysPostCalvingGoat');
    expect(keys).toContain('returnToCycleDaysCattle');
    expect(keys).toContain('returnToCycleDaysSheep');
    expect(keys).toContain('returnToCycleDaysGoat');
    // #402 schema 49 (released): farm season default month-days
    for (const k of ['seasonStartMonth', 'seasonStartDay', 'seasonEndMonth', 'seasonEndDay']) expect(keys).toContain(k);
    // OI-0251 schema 50 (held): include archived locations in metrics
    expect(keys).toContain('includeArchivedLocationsInMetrics');
    // #449 schema 51 (held): dairy settings
    for (const k of ['dairyMode', 'milkKgPerL', 'milkGrazingOffsetDays', 'milkTotalsMode']) expect(keys).toContain(k);
    // #437 Q-T3 schema 61 (released): share member names with connected assistants
    expect(keys).toContain('connectorShareMemberNames');
    expect(keys).toContain('unweanedAdgCalfKgDay');
    expect(keys).toContain('unweanedAdgLambKgDay');
    expect(keys).toContain('unweanedAdgKidKgDay');
    expect(keys).toHaveLength(48);
  });

  it('every FIELDS entry has sbColumn', () => {
    for (const [key, field] of Object.entries(FIELDS)) {
      expect(field.sbColumn, `${key} missing sbColumn`).toBeDefined();
    }
  });

  describe('create', () => {
    it('returns a record with correct defaults', () => {
      const record = create({ farmId: FARM_ID, operationId: OP_ID });
      expect(record.defaultAuWeightKg).toBe(454);
      expect(record.defaultUtilizationPct).toBe(65);
      expect(record.recoveryRequired).toBe(false);
      expect(record.feedDayGoal).toBe(90);
      expect(record.forageQualityScaleMin).toBe(1);
      expect(record.forageQualityScaleMax).toBe(100);
      expect(record.nPricePerKg).toBe(1.21);
      expect(record.thresholdNpkWarnPerHa).toBeNull();
    });
  });

  describe('validate', () => {
    it('passes for valid record', () => {
      const record = create({ farmId: FARM_ID, operationId: OP_ID });
      expect(validate(record)).toEqual({ valid: true, errors: [] });
    });

    it('fails when farmId is missing', () => {
      const record = create({ operationId: OP_ID });
      expect(validate(record).valid).toBe(false);
    });

    it('fails when operationId is missing', () => {
      const record = create({ farmId: FARM_ID });
      expect(validate(record).valid).toBe(false);
    });
  });

  describe('shape round-trip', () => {
    it('fromSupabaseShape(toSupabaseShape(record)) returns original', () => {
      const record = create({
        farmId: FARM_ID, operationId: OP_ID,
        nPricePerKg: 2.50, feedDayGoal: 120,
        thresholdNpkWarnPerHa: 50, thresholdCostPerDayTarget: 5.0,
      });
      const roundTripped = fromSupabaseShape(toSupabaseShape(record));
      // OI-0251 null-push: unset include_archived pushes the locked default true.
      // #449 (schema 51 released): unset dairy values push DAIRY_DEFAULTS.
      // #488: unset 047–049 values push their NOT NULL column defaults (never null).
      // A still-held migration's field is omitted on push and read back as null until released.
      const pushedDefaults = Object.fromEntries(Object.entries(FARM_SETTINGS_COLUMN_DEFAULTS)
        .map(([k, v]) => [k, HELD_FIELDS.has(k) ? null : record[k] ?? v]));
      expect(roundTripped).toEqual({ ...record, ...pushedDefaults, includeArchivedLocationsInMetrics: true, ...DAIRY_DEFAULTS });
      const explicit = { ...record, includeArchivedLocationsInMetrics: false };
      expect(fromSupabaseShape(toSupabaseShape(explicit))).toEqual({ ...explicit, ...pushedDefaults, includeArchivedLocationsInMetrics: false, ...DAIRY_DEFAULTS });
    });
  });

  describe('toSupabaseShape', () => {
    it('maps all camelCase to snake_case', () => {
      const record = create({ farmId: FARM_ID, operationId: OP_ID });
      const sb = toSupabaseShape(record);
      expect(sb.farm_id).toBe(FARM_ID);
      expect(sb.operation_id).toBe(OP_ID);
      expect(sb.default_au_weight_kg).toBe(454);
      expect(sb.forage_quality_scale_min).toBe(1);
      expect(sb.feed_day_goal).toBe(90);
    });
  });
});
