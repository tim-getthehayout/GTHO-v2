/** @file Entity: supplement_logs (077, held). Record only. Never changes inventory. */
import { isCertificationRecordsReleased, CERTIFICATION_RECORDS_SCHEMA_VERSION } from '../data/schema-release.js';
import { t } from '../i18n/i18n.js';
import { SUPPLEMENT_KINDS, SUPPLEMENT_UNITS } from '../features/cert/certification-helpers.js';

export const FIELDS = {
  id:             { type: 'uuid',        required: false, sbColumn: 'id' },
  operationId:    { type: 'uuid',        required: true,  sbColumn: 'operation_id' },
  fedOn:          { type: 'date',        required: true,  sbColumn: 'fed_on' },
  fedTime:        { type: 'text',        required: false, sbColumn: 'fed_time' },
  animalId:       { type: 'uuid',        required: false, sbColumn: 'animal_id' },
  groupId:        { type: 'uuid',        required: false, sbColumn: 'group_id' },
  batchId:        { type: 'uuid',        required: false, sbColumn: 'batch_id' },
  supplementName: { type: 'text',        required: true,  sbColumn: 'supplement_name' },
  supplementKind: { type: 'text',        required: false, sbColumn: 'supplement_kind' },
  amount:         { type: 'numeric',     required: true,  sbColumn: 'amount' },
  unit:           { type: 'text',        required: true,  sbColumn: 'unit' },
  headCount:      { type: 'integer',     required: false, sbColumn: 'head_count' },
  receiptRef:     { type: 'text',        required: false, sbColumn: 'receipt_ref' },
  notes:          { type: 'text',        required: false, sbColumn: 'notes' },
  archivedAt:     { type: 'timestamptz', required: false, sbColumn: 'archived_at' },
  createdAt:      { type: 'timestamptz', required: false, sbColumn: 'created_at' },
  updatedAt:      { type: 'timestamptz', required: false, sbColumn: 'updated_at' },
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function textOrNull(value, max) {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

function fedTime(value) {
  if (value == null || String(value).trim() === '') return null;
  const raw = String(value).trim();
  const match = /^([01][0-9]|2[0-3]):[0-5][0-9]/.exec(raw);
  return match ? match[0] : raw;
}

function asNumber(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function asInt(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

export function create(data = {}) {
  const now = new Date().toISOString();
  const heads = data.headCount == null || data.headCount === '' ? null : Number(data.headCount);
  return {
    id: data.id ?? crypto.randomUUID(),
    operationId: data.operationId ?? null,
    fedOn: data.fedOn ?? null,
    fedTime: fedTime(data.fedTime),
    animalId: data.animalId || null,
    groupId: data.groupId || null,
    batchId: data.batchId || null,
    supplementName: textOrNull(data.supplementName, 120) || '',
    supplementKind: data.supplementKind || null,
    amount: data.amount == null || data.amount === '' ? null : Number(data.amount),
    unit: data.unit ?? null,
    headCount: heads,
    receiptRef: textOrNull(data.receiptRef, 120),
    notes: textOrNull(data.notes, 500),
    archivedAt: data.archivedAt ?? null,
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
  };
}

export function validate(record) {
  const errors = [];
  if (!record.operationId) errors.push('operationId is required');
  if (!DATE.test(record.fedOn || '')) errors.push('fedOn is required');
  if (record.fedTime != null && !TIME.test(record.fedTime)) errors.push('fedTime must be HH:MM');
  if (!record.animalId && !record.groupId) errors.push('animalId or groupId is required');
  const name = textOrNull(record.supplementName, 120);
  if (!name || name.length > 120) errors.push('supplementName must be 1 to 120 characters');
  if (record.supplementKind != null && !Object.hasOwn(SUPPLEMENT_KINDS, record.supplementKind)) {
    errors.push('supplementKind is not a known kind');
  }
  const amount = asNumber(record.amount);
  if (amount == null || amount <= 0) errors.push('amount must be greater than 0');
  if (!SUPPLEMENT_UNITS.includes(record.unit)) errors.push('unit is not a known unit');
  if (record.headCount != null) {
    const heads = asInt(record.headCount);
    if (heads == null || heads <= 0) errors.push('headCount must be an integer greater than 0');
  }
  if (record.receiptRef != null && String(record.receiptRef).length > 120) errors.push('receiptRef must be 120 characters or fewer');
  if (record.notes != null && String(record.notes).length > 500) errors.push('notes must be 500 characters or fewer');
  return { valid: errors.length === 0, errors };
}

export function toSupabaseShape(record) {
  if (!isCertificationRecordsReleased()) {
    throw new Error(t('manualEntry.unreleasedSchema', { version: CERTIFICATION_RECORDS_SCHEMA_VERSION }));
  }
  return {
    id: record.id,
    operation_id: record.operationId,
    fed_on: record.fedOn,
    fed_time: fedTime(record.fedTime),
    animal_id: record.animalId || null,
    group_id: record.groupId || null,
    batch_id: record.batchId || null,
    supplement_name: textOrNull(record.supplementName, 120),
    supplement_kind: record.supplementKind || null,
    amount: asNumber(record.amount),
    unit: record.unit,
    head_count: record.headCount == null || record.headCount === '' ? null : asInt(record.headCount),
    receipt_ref: textOrNull(record.receiptRef, 120),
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
    fedOn: row.fed_on ?? null,
    fedTime: row.fed_time ?? null,
    animalId: row.animal_id ?? null,
    groupId: row.group_id ?? null,
    batchId: row.batch_id ?? null,
    supplementName: row.supplement_name ?? '',
    supplementKind: row.supplement_kind ?? null,
    amount: row.amount == null || row.amount === '' ? null : Number(row.amount),
    unit: row.unit ?? null,
    headCount: row.head_count == null || row.head_count === '' ? null : Number(row.head_count),
    receiptRef: row.receipt_ref ?? null,
    notes: row.notes ?? null,
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
