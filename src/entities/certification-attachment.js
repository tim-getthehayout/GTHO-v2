/** @file Entity: certification_attachments (077, held). Metadata only. File bytes stay in storage. */
import { isCertificationRecordsReleased, CERTIFICATION_RECORDS_SCHEMA_VERSION } from '../data/schema-release.js';
import { t } from '../i18n/i18n.js';
import { ATTACHMENT_KINDS, ATTACHMENT_MIME_TYPES, ATTACHMENT_MAX_BYTES, attachmentStoragePath } from '../features/cert/certification-helpers.js';

export const FIELDS = {
  id:          { type: 'uuid',        required: false, sbColumn: 'id' },
  operationId: { type: 'uuid',        required: true,  sbColumn: 'operation_id' },
  subjectType: { type: 'text',        required: true,  sbColumn: 'subject_type' },
  subjectId:   { type: 'uuid',        required: true,  sbColumn: 'subject_id' },
  kind:        { type: 'text',        required: true,  sbColumn: 'kind' },
  label:       { type: 'text',        required: false, sbColumn: 'label' },
  fileName:    { type: 'text',        required: true,  sbColumn: 'file_name' },
  storagePath: { type: 'text',        required: true,  sbColumn: 'storage_path' },
  mimeType:    { type: 'text',        required: true,  sbColumn: 'mime_type' },
  byteSize:    { type: 'integer',     required: true,  sbColumn: 'byte_size' },
  uploadedBy:  { type: 'uuid',        required: false, sbColumn: 'uploaded_by' },
  archivedAt:  { type: 'timestamptz', required: false, sbColumn: 'archived_at' },
  createdAt:   { type: 'timestamptz', required: false, sbColumn: 'created_at' },
  updatedAt:   { type: 'timestamptz', required: false, sbColumn: 'updated_at' },
};

const SUBJECTS = ['operation', 'batch', 'animal', 'treatment', 'supplement_log', 'grazing_season'];
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const id = data.id ?? crypto.randomUUID();
  const fileName = data.fileName ?? null;
  const operationId = data.operationId ?? null;
  return {
    id,
    operationId,
    subjectType: data.subjectType ?? null,
    subjectId: data.subjectId ?? null,
    kind: data.kind ?? null,
    label: textOrNull(data.label, 120),
    fileName,
    storagePath: data.storagePath ?? (operationId && fileName ? attachmentStoragePath(operationId, id, fileName) : null),
    mimeType: data.mimeType ?? null,
    byteSize: data.byteSize == null || data.byteSize === '' ? null : Number(data.byteSize),
    uploadedBy: data.uploadedBy ?? null,
    archivedAt: data.archivedAt ?? null,
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
  };
}

export function validate(record) {
  const errors = [];
  if (!record.operationId) errors.push('operationId is required');
  if (!record.id) errors.push('id is required');
  if (!SUBJECTS.includes(record.subjectType)) errors.push('subjectType is not a known subject');
  if (!record.subjectId) errors.push('subjectId is required');
  if (!Object.hasOwn(ATTACHMENT_KINDS, record.kind || '')) errors.push('kind is not a known kind');
  if (record.label != null && String(record.label).length > 120) errors.push('label must be 120 characters or fewer');
  if (!FILE_NAME.test(record.fileName || '')) errors.push('fileName is not a safe file name');
  if (record.storagePath !== attachmentStoragePath(record.operationId, record.id, record.fileName)) {
    errors.push('storagePath must match the operation, id, and file name');
  }
  if (!ATTACHMENT_MIME_TYPES.includes(record.mimeType)) errors.push('mimeType is not allowed');
  const size = asInt(record.byteSize);
  if (size == null || size < 1 || size > ATTACHMENT_MAX_BYTES) errors.push('byteSize must be from 1 to 10485760');
  if (record.uploadedBy != null && !UUID.test(String(record.uploadedBy))) errors.push('uploadedBy must be a uuid or null');
  return { valid: errors.length === 0, errors };
}

export function toSupabaseShape(record) {
  if (!isCertificationRecordsReleased()) {
    throw new Error(t('manualEntry.unreleasedSchema', { version: CERTIFICATION_RECORDS_SCHEMA_VERSION }));
  }
  const check = validate(record);
  if (!check.valid) {
    throw new Error(check.errors.join(', '));
  }
  return {
    id: record.id,
    operation_id: record.operationId,
    subject_type: record.subjectType,
    subject_id: record.subjectId,
    kind: record.kind,
    label: textOrNull(record.label, 120),
    file_name: record.fileName,
    storage_path: record.storagePath,
    mime_type: record.mimeType,
    byte_size: asInt(record.byteSize),
    uploaded_by: record.uploadedBy ?? null,
    archived_at: record.archivedAt ?? null,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function fromSupabaseShape(row) {
  return {
    id: row.id,
    operationId: row.operation_id,
    subjectType: row.subject_type ?? null,
    subjectId: row.subject_id ?? null,
    kind: row.kind ?? null,
    label: row.label ?? null,
    fileName: row.file_name ?? null,
    storagePath: row.storage_path ?? null,
    mimeType: row.mime_type ?? null,
    byteSize: row.byte_size == null || row.byte_size === '' ? null : Number(row.byte_size),
    uploadedBy: row.uploaded_by ?? null,
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
