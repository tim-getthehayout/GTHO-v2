import { nullableText, releasedColumns } from '../data/schema-columns.js';
import { isCertificationCaptureReleased } from '../data/schema-release.js';
import { normalizeStandardsArray } from './operation.js';

const ORIGIN_TYPES = ['born_on_farm', 'purchased', 'unknown'];
const SOURCE_PROGRAM_STATUSES = ['aga_certified', 'aga_stocker', 'nop_certified', 'opt_certified', 'none', 'unknown'];
const EXIT_TYPES = ['sold', 'harvested', 'died', 'other'];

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
  if (value.trim().length > max) errors.push(`${label} must be ${max} characters or fewer`);
}

function enumError(value, allowed, label, errors) {
  if (value == null || value === '') return;
  if (!allowed.includes(value)) errors.push(`${label} is not a recognized value`);
}

/** @file Entity: animals — V2_SCHEMA_DESIGN.md §3.2 */

export const FIELDS = {
  id:             { type: 'uuid',    required: false, sbColumn: 'id' },
  operationId:    { type: 'uuid',    required: true,  sbColumn: 'operation_id' },
  classId:        { type: 'uuid',    required: false, sbColumn: 'class_id' },
  tagNum:         { type: 'text',    required: false, sbColumn: 'tag_num' },
  eid:            { type: 'text',    required: false, sbColumn: 'eid' },
  name:           { type: 'text',    required: false, sbColumn: 'name' },
  sex:            { type: 'text',    required: true,  sbColumn: 'sex' },
  isBulk:         { type: 'boolean', required: false, sbColumn: 'is_bulk' },
  bulkHeadCount:  { type: 'integer', required: false, sbColumn: 'bulk_head_count' },
  damId:          { type: 'uuid',    required: false, sbColumn: 'dam_id' },
  sireAnimalId:   { type: 'uuid',    required: false, sbColumn: 'sire_animal_id' },
  sireAiBullId:   { type: 'uuid',    required: false, sbColumn: 'sire_ai_bull_id' },
  birthDate:      { type: 'date',    required: false, sbColumn: 'birth_date' },
  weaned:         { type: 'boolean', required: false, sbColumn: 'weaned' },
  weanedDate:     { type: 'date',    required: false, sbColumn: 'weaned_date' },
  confirmedBred:  { type: 'boolean', required: false, sbColumn: 'confirmed_bred' },
  confirmedBredDate: { type: 'date', required: false, sbColumn: 'confirmed_bred_date' },
  notes:          { type: 'text',    required: false, sbColumn: 'notes' },
  active:         { type: 'boolean', required: false, sbColumn: 'active' },
  cullDate:       { type: 'date',    required: false, sbColumn: 'cull_date' },
  cullReason:     { type: 'text',    required: false, sbColumn: 'cull_reason' },
  cullNotes:      { type: 'text',    required: false, sbColumn: 'cull_notes' },
  originType:     { type: 'text',    required: false, sbColumn: 'origin_type' },
  bornRaisedUsa:  { type: 'boolean', required: false, sbColumn: 'born_raised_usa' },
  sourceFarm:     { type: 'text',    required: false, sbColumn: 'source_farm' },
  sourceProgramStatus: { type: 'text', required: false, sbColumn: 'source_program_status' },
  acquiredDate:   { type: 'date',    required: false, sbColumn: 'acquired_date' },
  agaAffidavitReceived: { type: 'boolean', required: false, sbColumn: 'aga_affidavit_received' },
  agaAffidavitRef: { type: 'text',   required: false, sbColumn: 'aga_affidavit_ref' },
  exitType:       { type: 'text',    required: false, sbColumn: 'exit_type' },
  exitDestination: { type: 'text',   required: false, sbColumn: 'exit_destination' },
  disqualifiedStandards: { type: 'text[]', required: false, sbColumn: 'disqualified_standards' },
  disqualifiedAt: { type: 'timestamptz', required: false, sbColumn: 'disqualified_at' },
  disqualificationReason: { type: 'text', required: false, sbColumn: 'disqualification_reason' },
  certifierNotifiedAt: { type: 'timestamptz', required: false, sbColumn: 'certifier_notified_at' },
  archivedAt:     { type: 'timestamptz', required: false, sbColumn: 'archived_at' },
  createdAt:      { type: 'timestamptz', required: false, sbColumn: 'created_at' },
  updatedAt:      { type: 'timestamptz', required: false, sbColumn: 'updated_at' },
};

/**
 * The database pair rule (animals_confirmed_bred_date_check): a confirmed-bred
 * date exists only while confirmed_bred is true. Returns the record unchanged
 * when it already holds, else a copy with the date cleared. Never throws, so a
 * stale or imported bad row normalizes silently instead of blocking a screen.
 * @param {object} record camelCase animal record
 */
export function normalizeConfirmedBredPair(record) {
  if (record && record.confirmedBred !== true && record.confirmedBredDate != null) {
    return { ...record, confirmedBredDate: null };
  }
  return record;
}

/**
 * Push-time form of the same rule for a server-shaped (snake_case) row, so a
 * payload queued or dead-lettered before the fix replays clean. Unchanged when
 * the row has no date or the column is absent (held schema).
 * @param {object} row snake_case animal row
 */
export function animalPushShape(row) {
  if (row && row.confirmed_bred !== true && row.confirmed_bred_date != null) {
    return { ...row, confirmed_bred_date: null };
  }
  return row;
}

/**
 * Errors for NEW user input only (Edit Animal form, action layer). Deliberately
 * not part of validate(): store.update() runs validate() on the merged row, and
 * an old bad row must never block an unrelated edit.
 * @param {{confirmedBred?: boolean, confirmedBredDate?: string|null}} data
 * @returns {string[]}
 */
export function confirmedBredInputErrors(data = {}) {
  return data.confirmedBred !== true && data.confirmedBredDate != null
    ? ['confirmedBredDate requires confirmedBred to be true']
    : [];
}

export function create(data = {}) {
  return {
    id: data.id ?? crypto.randomUUID(),
    operationId: data.operationId ?? null,
    classId: data.classId ?? null,
    tagNum: data.tagNum ?? null,
    eid: data.eid ?? null,
    name: data.name ?? null,
    sex: data.sex ?? 'female',
    isBulk: data.isBulk ?? false,
    bulkHeadCount: data.isBulk ? (data.bulkHeadCount ?? 0) : (data.bulkHeadCount ?? null),
    damId: data.damId ?? null,
    sireAnimalId: data.sireAnimalId ?? null,
    sireAiBullId: data.sireAiBullId ?? null,
    birthDate: data.birthDate ?? null,
    weaned: data.weaned ?? null,
    weanedDate: data.weanedDate ?? null,
    // OI-0099: confirmed_bred column is NOT NULL DEFAULT false in the DB (migration 026).
    // `?? false` matches the DB default so new records validate and old-backup records
    // (missing the key before schema_version 26) also resolve to false on read.
    confirmedBred: data.confirmedBred ?? false,
    confirmedBredDate: (data.confirmedBred ?? false) === true ? (data.confirmedBredDate ?? null) : null,
    notes: data.notes ?? null,
    active: data.active ?? true,
    cullDate: data.cullDate ?? null,
    cullReason: data.cullReason ?? null,
    cullNotes: data.cullNotes ?? null,
    originType: enumOrKeep(data.originType),
    bornRaisedUsa: triState(data.bornRaisedUsa),
    sourceFarm: nullableText(data.sourceFarm),
    sourceProgramStatus: enumOrKeep(data.sourceProgramStatus),
    acquiredDate: data.acquiredDate ?? null,
    agaAffidavitReceived: triState(data.agaAffidavitReceived),
    agaAffidavitRef: nullableText(data.agaAffidavitRef),
    exitType: enumOrKeep(data.exitType),
    exitDestination: nullableText(data.exitDestination),
    disqualifiedStandards: normalizeStandardsArray(data.disqualifiedStandards),
    disqualifiedAt: data.disqualifiedAt ?? null,
    disqualificationReason: nullableText(data.disqualificationReason),
    certifierNotifiedAt: data.certifierNotifiedAt ?? null,
    archivedAt: data.archivedAt ?? null,
    createdAt: data.createdAt ?? new Date().toISOString(),
    updatedAt: data.updatedAt ?? new Date().toISOString(),
  };
}

export function validate(record) {
  const errors = [];
  if (!record.operationId) errors.push('operationId is required');
  if (!record.sex || typeof record.sex !== 'string') {
    errors.push('sex is required');
  }
  if (typeof record.isBulk !== 'boolean') {
    errors.push('isBulk must be a boolean');
  } else if (record.isBulk) {
    const n = record.bulkHeadCount;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
      errors.push('bulkHeadCount must be an integer >= 0 when isBulk is true');
    }
  } else if (record.bulkHeadCount != null) {
    errors.push('bulkHeadCount must be null when isBulk is false');
  }
  enumError(record.originType, ORIGIN_TYPES, 'originType', errors);
  enumError(record.sourceProgramStatus, SOURCE_PROGRAM_STATUSES, 'sourceProgramStatus', errors);
  enumError(record.exitType, EXIT_TYPES, 'exitType', errors);
  if (record.bornRaisedUsa != null && typeof record.bornRaisedUsa !== 'boolean') {
    errors.push('bornRaisedUsa must be yes, no, or not recorded');
  }
  if (record.agaAffidavitReceived != null && typeof record.agaAffidavitReceived !== 'boolean') {
    errors.push('agaAffidavitReceived must be yes, no, or not recorded');
  }
  textError(record.sourceFarm, 120, 'sourceFarm', errors);
  textError(record.agaAffidavitRef, 120, 'agaAffidavitRef', errors);
  textError(record.exitDestination, 120, 'exitDestination', errors);
  textError(record.disqualificationReason, 500, 'disqualificationReason', errors);
  if (record.disqualifiedStandards != null && !Array.isArray(record.disqualifiedStandards)) {
    errors.push('disqualifiedStandards must be an array');
  } else if (Array.isArray(record.disqualifiedStandards)) {
    const bad = record.disqualifiedStandards.some((code) => !['aga', 'nop', 'opt'].includes(code));
    if (bad) errors.push('disqualifiedStandards has an unrecognized value');
  }
  return { valid: errors.length === 0, errors };
}

export function toSupabaseShape(record) {
  return {
    id: record.id,
    operation_id: record.operationId,
    class_id: record.classId,
    tag_num: record.tagNum,
    eid: record.eid,
    name: record.name,
    sex: record.sex,
    is_bulk: record.isBulk ?? false,
    bulk_head_count: record.isBulk ? record.bulkHeadCount : null,
    dam_id: record.damId,
    sire_animal_id: record.sireAnimalId,
    sire_ai_bull_id: record.sireAiBullId,
    birth_date: record.birthDate,
    weaned: record.weaned,
    weaned_date: record.weanedDate,
    confirmed_bred: record.confirmedBred ?? false,
    ...releasedColumns(46, { confirmed_bred_date: record.confirmedBred === true ? (record.confirmedBredDate ?? null) : null }),
    notes: record.notes,
    active: record.active,
    cull_date: record.cullDate,
    cull_reason: record.cullReason,
    cull_notes: record.cullNotes,
    ...(isCertificationCaptureReleased() ? {
      origin_type: record.originType ?? null,
      born_raised_usa: triState(record.bornRaisedUsa),
      source_farm: nullableText(record.sourceFarm),
      source_program_status: record.sourceProgramStatus ?? null,
      acquired_date: record.acquiredDate ?? null,
      aga_affidavit_received: triState(record.agaAffidavitReceived),
      aga_affidavit_ref: nullableText(record.agaAffidavitRef),
      exit_type: record.exitType ?? null,
      exit_destination: nullableText(record.exitDestination),
      disqualified_standards: normalizeStandardsArray(record.disqualifiedStandards),
      disqualified_at: record.disqualifiedAt ?? null,
      disqualification_reason: nullableText(record.disqualificationReason),
      certifier_notified_at: record.certifierNotifiedAt ?? null,
      archived_at: record.archivedAt ?? null,
    } : {}),
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function fromSupabaseShape(row) {
  return {
    id: row.id,
    operationId: row.operation_id,
    classId: row.class_id,
    tagNum: row.tag_num,
    eid: row.eid,
    name: row.name,
    sex: row.sex,
    isBulk: row.is_bulk === true,
    bulkHeadCount: row.bulk_head_count != null && row.bulk_head_count !== ''
      ? Number(row.bulk_head_count)
      : null,
    damId: row.dam_id,
    sireAnimalId: row.sire_animal_id,
    sireAiBullId: row.sire_ai_bull_id,
    birthDate: row.birth_date,
    weaned: row.weaned,
    weanedDate: row.weaned_date,
    // Coerce missing (old backup) → false so downstream code can trust the boolean.
    confirmedBred: row.confirmed_bred ?? false,
    confirmedBredDate: (row.confirmed_bred ?? false) === true ? (row.confirmed_bred_date ?? null) : null,
    notes: row.notes,
    active: row.active,
    cullDate: row.cull_date,
    cullReason: row.cull_reason,
    cullNotes: row.cull_notes,
    originType: row.origin_type ?? null,
    bornRaisedUsa: triState(row.born_raised_usa),
    sourceFarm: typeof row.source_farm === 'string' ? (row.source_farm.trim() || null) : null,
    sourceProgramStatus: row.source_program_status ?? null,
    acquiredDate: row.acquired_date ?? null,
    agaAffidavitReceived: triState(row.aga_affidavit_received),
    agaAffidavitRef: typeof row.aga_affidavit_ref === 'string' ? (row.aga_affidavit_ref.trim() || null) : null,
    exitType: row.exit_type ?? null,
    exitDestination: typeof row.exit_destination === 'string' ? (row.exit_destination.trim() || null) : null,
    disqualifiedStandards: Array.isArray(row.disqualified_standards)
      ? normalizeStandardsArray(row.disqualified_standards)
      : [],
    disqualifiedAt: row.disqualified_at ?? null,
    disqualificationReason: typeof row.disqualification_reason === 'string' ? (row.disqualification_reason.trim() || null) : null,
    certifierNotifiedAt: row.certifier_notified_at ?? null,
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
