/** @file Entity: animal_lactation_periods (063, #612 Part 2).
 * One cohort of a female bulk lot that is lactating over a date range.
 * Written only once schema 63 is released; before that toSupabaseShape refuses. */
import { RELEASED_SCHEMA_VERSION, LACTATION_PERIODS_SCHEMA_VERSION } from '../data/schema-release.js';
import { t } from '../i18n/i18n.js';

export const FIELDS = {
  id:          { type: 'uuid',        required: false, sbColumn: 'id' },
  operationId: { type: 'uuid',        required: true,  sbColumn: 'operation_id' },
  animalId:    { type: 'uuid',        required: true,  sbColumn: 'animal_id' },
  headCount:   { type: 'integer',     required: true,  sbColumn: 'head_count' },
  startDate:   { type: 'date',        required: true,  sbColumn: 'start_date' },
  endDate:     { type: 'date',        required: false, sbColumn: 'end_date' },
  calvedOn:    { type: 'date',        required: true,  sbColumn: 'calved_on' },
  notes:       { type: 'text',        required: false, sbColumn: 'notes' },
  createdAt:   { type: 'timestamptz', required: false, sbColumn: 'created_at' },
  updatedAt:   { type: 'timestamptz', required: false, sbColumn: 'updated_at' },
};

const text = v => (v == null || String(v).trim() === '' ? null : String(v).trim());

export function create(data = {}) {
  const now = new Date().toISOString();
  return {
    id: data.id ?? crypto.randomUUID(),
    operationId: data.operationId ?? null,
    animalId: data.animalId ?? null,
    headCount: data.headCount ?? null,
    startDate: data.startDate ?? null,
    endDate: data.endDate ?? null,
    calvedOn: data.calvedOn ?? null,
    notes: text(data.notes),
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
  };
}

export function validate(record) {
  const errors = [];
  if (!record.operationId) errors.push('operationId is required');
  if (!record.animalId) errors.push('animalId is required');
  const heads = Number(record.headCount);
  if (!Number.isInteger(heads) || heads <= 0) errors.push('headCount must be an integer greater than 0');
  if (!record.startDate) errors.push('startDate is required');
  if (!record.calvedOn) errors.push('calvedOn is required');
  if (record.calvedOn && record.startDate && record.calvedOn > record.startDate) {
    errors.push('calvedOn cannot be after startDate');
  }
  if (record.endDate && record.startDate && record.endDate <= record.startDate) {
    errors.push('endDate must be after startDate');
  }
  return { valid: errors.length === 0, errors };
}

/** Refuses (throws) before the lactation-periods schema is released. */
export function assertLactationPeriodsWritable() {
  if (RELEASED_SCHEMA_VERSION < LACTATION_PERIODS_SCHEMA_VERSION) {
    throw new Error(t('manualEntry.unreleasedSchema', { version: LACTATION_PERIODS_SCHEMA_VERSION }));
  }
}

export function toSupabaseShape(record) {
  assertLactationPeriodsWritable();
  return {
    id: record.id,
    operation_id: record.operationId,
    animal_id: record.animalId,
    head_count: record.headCount,
    start_date: record.startDate,
    end_date: record.endDate ?? null,
    calved_on: record.calvedOn,
    notes: record.notes ?? null,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function fromSupabaseShape(row) {
  return {
    id: row.id,
    operationId: row.operation_id,
    animalId: row.animal_id,
    headCount: row.head_count,
    startDate: row.start_date,
    endDate: row.end_date ?? null,
    calvedOn: row.calved_on,
    notes: row.notes ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
