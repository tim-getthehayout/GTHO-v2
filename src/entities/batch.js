/** @file Entity: batches — V2_SCHEMA_DESIGN.md §4.2
 * #377 slice 3 Bf1 (055): includeInBudget, default true. Held: the column is not sent until
 * schema 55 is released, and a missing or null column reads as true (old rows, old backups). */
import { nullableText } from '../data/schema-columns.js';
import { RELEASED_SCHEMA_VERSION, isBatchBudgetFlagReleased, isBatchSupplierReleased, isCertificationCaptureReleased } from '../data/schema-release.js';

const FORAGE_CROP_STAGES = ['vegetative', 'boot', 'late_boot', 'headed_pre_dough', 'dough_or_later', 'mature', 'not_applicable', 'unknown'];

function triState(value) {
  return value === true || value === false ? value : null;
}

function enumOrKeep(value) {
  if (value == null || value === '') return null;
  return value;
}

function textError(value, max, label, errors) {
  if (value == null) return;
  if (typeof value !== 'string') {
    errors.push(`${label} must be text`);
    return;
  }
  const trimmed = value.trim();
  if (trimmed.length > max) errors.push(`${label} must be ${max} characters or fewer`);
}

export const FIELDS = {
  id:               { type: 'uuid',        required: false, sbColumn: 'id' },
  operationId:      { type: 'uuid',        required: true,  sbColumn: 'operation_id' },
  feedTypeId:       { type: 'uuid',        required: true,  sbColumn: 'feed_type_id' },
  name:             { type: 'text',        required: true,  sbColumn: 'name' },
  batchNumber:      { type: 'text',        required: false, sbColumn: 'batch_number' },
  source:           { type: 'text',        required: false, sbColumn: 'source' },
  quantity:         { type: 'numeric',     required: true,  sbColumn: 'quantity' },
  remaining:        { type: 'numeric',     required: true,  sbColumn: 'remaining' },
  unit:             { type: 'text',        required: true,  sbColumn: 'unit' },
  weightPerUnitKg:  { type: 'numeric',     required: false, sbColumn: 'weight_per_unit_kg' },
  dmPct:            { type: 'numeric',     required: false, sbColumn: 'dm_pct' },
  costPerUnit:      { type: 'numeric',     required: false, sbColumn: 'cost_per_unit' },
  purchaseDate:     { type: 'date',        required: false, sbColumn: 'purchase_date' },
  notes:            { type: 'text',        required: false, sbColumn: 'notes' },
  archived:         { type: 'boolean',     required: false, sbColumn: 'archived' },
  includeInBudget:  { type: 'boolean',     required: false, sbColumn: 'include_in_budget' },
  supplier:         { type: 'text',        required: false, sbColumn: 'supplier' },
  forageCropStage:  { type: 'text',        required: false, sbColumn: 'forage_crop_stage' },
  grainFreeAttested:{ type: 'boolean',     required: false, sbColumn: 'grain_free_attested' },
  organicCertified: { type: 'boolean',     required: false, sbColumn: 'organic_certified' },
  organicCertificateRef: { type: 'text',   required: false, sbColumn: 'organic_certificate_ref' },
  supplierAttestationRef: { type: 'text',  required: false, sbColumn: 'supplier_attestation_ref' },
  createdAt:        { type: 'timestamptz', required: false, sbColumn: 'created_at' },
  updatedAt:        { type: 'timestamptz', required: false, sbColumn: 'updated_at' },
};

export function create(data = {}) {
  return {
    id: data.id ?? crypto.randomUUID(),
    operationId: data.operationId ?? null,
    feedTypeId: data.feedTypeId ?? null,
    name: data.name ?? '',
    batchNumber: data.batchNumber ?? null,
    source: data.source ?? 'purchase',
    quantity: data.quantity ?? 0,
    remaining: data.remaining ?? data.quantity ?? 0,
    unit: data.unit ?? '',
    weightPerUnitKg: data.weightPerUnitKg ?? null,
    dmPct: data.dmPct ?? null,
    costPerUnit: data.costPerUnit ?? null,
    purchaseDate: data.purchaseDate ?? null,
    notes: data.notes ?? null,
    archived: data.archived ?? false,
    includeInBudget: data.includeInBudget !== false,
    supplier: typeof data.supplier === 'string' ? (data.supplier.trim() || null) : null,
    forageCropStage: enumOrKeep(data.forageCropStage),
    grainFreeAttested: triState(data.grainFreeAttested),
    organicCertified: triState(data.organicCertified),
    organicCertificateRef: nullableText(data.organicCertificateRef),
    supplierAttestationRef: nullableText(data.supplierAttestationRef),
    createdAt: data.createdAt ?? new Date().toISOString(),
    updatedAt: data.updatedAt ?? new Date().toISOString(),
  };
}

export function validate(record) {
  const errors = [];
  if (!record.operationId) errors.push('operationId is required');
  if (!record.feedTypeId) errors.push('feedTypeId is required');
  if (!record.name || typeof record.name !== 'string' || record.name.trim() === '') {
    errors.push('name is required');
  }
  if (typeof record.quantity !== 'number') errors.push('quantity is required');
  if (typeof record.remaining !== 'number') errors.push('remaining is required');
  if (!record.unit || typeof record.unit !== 'string' || record.unit.trim() === '') {
    errors.push('unit is required');
  }
  if (record.forageCropStage != null && !FORAGE_CROP_STAGES.includes(record.forageCropStage)) {
    errors.push('forageCropStage is not a recognized value');
  }
  if (record.grainFreeAttested != null && typeof record.grainFreeAttested !== 'boolean') {
    errors.push('grainFreeAttested must be yes, no, or not recorded');
  }
  if (record.organicCertified != null && typeof record.organicCertified !== 'boolean') {
    errors.push('organicCertified must be yes, no, or not recorded');
  }
  textError(record.organicCertificateRef, 120, 'organicCertificateRef', errors);
  textError(record.supplierAttestationRef, 120, 'supplierAttestationRef', errors);
  return { valid: errors.length === 0, errors };
}

export function toSupabaseShape(record) {
  return {
    id: record.id,
    operation_id: record.operationId,
    feed_type_id: record.feedTypeId,
    name: record.name,
    batch_number: record.batchNumber,
    source: record.source,
    quantity: record.quantity,
    remaining: record.remaining,
    unit: record.unit,
    weight_per_unit_kg: record.weightPerUnitKg,
    dm_pct: record.dmPct,
    cost_per_unit: record.costPerUnit,
    purchase_date: record.purchaseDate,
    notes: record.notes,
    archived: record.archived,
    // 055 is held: the flag is only sent once schema 55 is released.
    ...(isBatchBudgetFlagReleased(RELEASED_SCHEMA_VERSION) ? { include_in_budget: record.includeInBudget !== false } : {}),
    // 075 is held: supplier is only sent once schema 75 is released.
    ...(isBatchSupplierReleased() ? { supplier: typeof record.supplier === 'string' ? (record.supplier.trim() || null) : null } : {}),
    ...(isCertificationCaptureReleased() ? {
      forage_crop_stage: record.forageCropStage ?? null,
      grain_free_attested: triState(record.grainFreeAttested),
      organic_certified: triState(record.organicCertified),
      organic_certificate_ref: nullableText(record.organicCertificateRef),
      supplier_attestation_ref: nullableText(record.supplierAttestationRef),
    } : {}),
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function fromSupabaseShape(row) {
  // OI-0106: PostgREST returns numeric/decimal columns as JavaScript strings.
  // Coerce via Number() so downstream math, typeof checks, and .toFixed() calls
  // work on pulled records. Null-safe. Pattern: `paddock-observation.js`.
  return {
    id: row.id,
    operationId: row.operation_id,
    feedTypeId: row.feed_type_id,
    name: row.name,
    batchNumber: row.batch_number,
    source: row.source,
    quantity: row.quantity != null ? Number(row.quantity) : null,
    remaining: row.remaining != null ? Number(row.remaining) : null,
    unit: row.unit,
    weightPerUnitKg: row.weight_per_unit_kg != null ? Number(row.weight_per_unit_kg) : null,
    dmPct: row.dm_pct != null ? Number(row.dm_pct) : null,
    costPerUnit: row.cost_per_unit != null ? Number(row.cost_per_unit) : null,
    purchaseDate: row.purchase_date,
    notes: row.notes,
    archived: row.archived,
    includeInBudget: row.include_in_budget !== false,
    supplier: typeof row.supplier === 'string' ? (row.supplier.trim() || null) : null,
    forageCropStage: row.forage_crop_stage ?? null,
    grainFreeAttested: triState(row.grain_free_attested),
    organicCertified: triState(row.organic_certified),
    organicCertificateRef: typeof row.organic_certificate_ref === 'string' ? (row.organic_certificate_ref.trim() || null) : null,
    supplierAttestationRef: typeof row.supplier_attestation_ref === 'string' ? (row.supplier_attestation_ref.trim() || null) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
