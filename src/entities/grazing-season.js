/** @file Entity: grazing_seasons (077, held). Declared certification grazing ranges. */
import { isCertificationRecordsReleased, CERTIFICATION_RECORDS_SCHEMA_VERSION } from '../data/schema-release.js';
import { t } from '../i18n/i18n.js';

export const FIELDS = {
  id:          { type: 'uuid',        required: false, sbColumn: 'id' },
  operationId: { type: 'uuid',        required: true,  sbColumn: 'operation_id' },
  seasonYear:  { type: 'integer',     required: true,  sbColumn: 'season_year' },
  startDate:   { type: 'date',        required: true,  sbColumn: 'start_date' },
  endDate:     { type: 'date',        required: true,  sbColumn: 'end_date' },
  notes:       { type: 'text',        required: false, sbColumn: 'notes' },
  archivedAt:  { type: 'timestamptz', required: false, sbColumn: 'archived_at' },
  createdAt:   { type: 'timestamptz', required: false, sbColumn: 'created_at' },
  updatedAt:   { type: 'timestamptz', required: false, sbColumn: 'updated_at' },
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function textOrNull(value, max) {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

function asInt(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

export function create(data = {}) {
  const now = new Date().toISOString();
  return {
    id: data.id ?? crypto.randomUUID(),
    operationId: data.operationId ?? null,
    seasonYear: data.seasonYear == null || data.seasonYear === '' ? null : Number(data.seasonYear),
    startDate: data.startDate ?? null,
    endDate: data.endDate ?? null,
    notes: textOrNull(data.notes, 500),
    archivedAt: data.archivedAt ?? null,
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
  };
}

export function validate(record) {
  const errors = [];
  if (!record.operationId) errors.push('operationId is required');
  const year = asInt(record.seasonYear);
  if (year == null || year < 2000 || year > 2100) errors.push('seasonYear must be between 2000 and 2100');
  if (!DATE.test(record.startDate || '')) errors.push('startDate is required');
  if (!DATE.test(record.endDate || '')) errors.push('endDate is required');
  if (DATE.test(record.startDate || '') && DATE.test(record.endDate || '') && record.endDate < record.startDate) {
    errors.push('endDate must be on or after startDate');
  }
  if (record.notes != null && String(record.notes).length > 500) errors.push('notes must be 500 characters or fewer');
  return { valid: errors.length === 0, errors };
}

export function assertCertificationRecordsWritable() {
  if (!isCertificationRecordsReleased()) {
    throw new Error(t('manualEntry.unreleasedSchema', { version: CERTIFICATION_RECORDS_SCHEMA_VERSION }));
  }
}

export function toSupabaseShape(record) {
  assertCertificationRecordsWritable();
  return {
    id: record.id,
    operation_id: record.operationId,
    season_year: asInt(record.seasonYear),
    start_date: record.startDate,
    end_date: record.endDate,
    notes: textOrNull(record.notes, 500),
    archived_at: record.archivedAt ?? null,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function fromSupabaseShape(row) {
  return {
    id: row.id,
    operationId: row.operation_id,
    seasonYear: row.season_year == null || row.season_year === '' ? null : Number(row.season_year),
    startDate: row.start_date ?? null,
    endDate: row.end_date ?? null,
    notes: row.notes ?? null,
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
