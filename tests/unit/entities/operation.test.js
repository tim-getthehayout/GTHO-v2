/** @file Entity tests: operation */
import { describe, it, expect } from 'vitest';
import { FIELDS, create, validate, toSupabaseShape, fromSupabaseShape, toOnboardingSupabaseShape, operationPushShape } from '../../../src/entities/operation.js';

describe('entity: operation', () => {
  it('exports FIELDS with all columns', () => {
    expect(Object.keys(FIELDS)).toEqual(['id', 'name', 'timezone', 'currency', 'unitSystem', 'schemaVersion', 'archived', 'certificationStandards', 'createdAt', 'updatedAt']);
  });

  it('every FIELDS entry has sbColumn', () => {
    for (const [key, field] of Object.entries(FIELDS)) {
      expect(field.sbColumn, `${key} missing sbColumn`).toBeDefined();
    }
  });

  describe('create', () => {
    it('returns a valid record with defaults', () => {
      const record = create({ name: 'Test Farm' });
      expect(record.id).toBeDefined();
      expect(record.name).toBe('Test Farm');
      expect(record.currency).toBe('USD');
      expect(record.archived).toBe(false);
    });

    it('accepts overrides', () => {
      const record = create({ name: 'Op', currency: 'AUD', timezone: 'Australia/Sydney' });
      expect(record.currency).toBe('AUD');
      expect(record.timezone).toBe('Australia/Sydney');
    });

    it('defaults unitSystem to imperial', () => {
      const record = create({ name: 'Test' });
      expect(record.unitSystem).toBe('imperial');
    });

    it('accepts unitSystem override', () => {
      const record = create({ name: 'Test', unitSystem: 'metric' });
      expect(record.unitSystem).toBe('metric');
    });
  });

  describe('validate', () => {
    it('passes for valid record', () => {
      const record = create({ name: 'Test' });
      expect(validate(record)).toEqual({ valid: true, errors: [] });
    });

    it('fails when name is missing', () => {
      const record = create();
      const result = validate(record);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('name is required');
    });

    it('fails when name is whitespace-only', () => {
      const record = create({ name: '   ' });
      expect(validate(record).valid).toBe(false);
    });

    it('passes for valid unitSystem values', () => {
      expect(validate(create({ name: 'T', unitSystem: 'metric' })).valid).toBe(true);
      expect(validate(create({ name: 'T', unitSystem: 'imperial' })).valid).toBe(true);
    });

    it('fails for invalid unitSystem', () => {
      const record = create({ name: 'T' });
      record.unitSystem = 'metric-us';
      const result = validate(record);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('unitSystem');
    });
  });

  describe('shape round-trip', () => {
    it('fromSupabaseShape(toSupabaseShape(record)) returns original', () => {
      const record = create({ name: 'Round Trip', timezone: 'US/Central', currency: 'CAD' });
      const roundTripped = fromSupabaseShape(toSupabaseShape(record));
      expect(roundTripped).toEqual({ ...record, schemaVersion: undefined });
    });
  });

  describe('toSupabaseShape', () => {
    it('maps to snake_case', () => {
      const record = create({ name: 'Test' });
      const sb = toSupabaseShape(record);
      expect(sb.created_at).toBe(record.createdAt);
      expect(sb.updated_at).toBe(record.updatedAt);
      expect(sb.name).toBe('Test');
      expect(sb.unit_system).toBe(record.unitSystem);
    });
  });

  describe('shape round-trip with unitSystem', () => {
    it('preserves metric unitSystem', () => {
      const record = create({ name: 'Metric Op', unitSystem: 'metric' });
      const roundTripped = fromSupabaseShape(toSupabaseShape(record));
      expect(roundTripped.unitSystem).toBe('metric');
      expect(roundTripped).toEqual({ ...record, schemaVersion: undefined });
    });
  });

  describe('schemaVersion (CP-55)', () => {
    it('defaults to the compiled ceiling 66', () => {
      const record = create({ name: 'Test' });
      expect(record.schemaVersion).toBe(78);
    });

    it('keeps the server stamp read-only and the onboarding stamp compiled', () => {
      const record = create({ name: 'Test', schemaVersion: 15 });
      const sb = toSupabaseShape(record);
      expect(sb).not.toHaveProperty('schema_version');
      expect(fromSupabaseShape({ ...sb, schema_version: 43 }).schemaVersion).toBe(43);
      expect(toOnboardingSupabaseShape(record).schema_version).toBe(78);
      expect(record.schemaVersion).toBe(15);
    });
    it.each(['update','upsert','push'])('filters stale already-serialized %s payloads without mutating them', operation => {
      const row = { id: 'fixture', name: 'Renamed', schema_version: 14 };
      expect(operationPushShape(row,operation)).toEqual({id:'fixture',name:'Renamed'});
      expect(row.schema_version).toBe(14);
    });
  });
});
