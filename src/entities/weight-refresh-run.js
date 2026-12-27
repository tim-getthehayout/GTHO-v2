/** @file Entity: weight_refresh_runs (079, released). Cross-device undo log for past weight refresh. */
import { isWeightRefreshRunsReleased, WEIGHT_REFRESH_RUNS_SCHEMA_VERSION } from '../data/schema-release.js';
import { t } from '../i18n/i18n.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const FIELDS = {
  id:               { type: 'uuid',        required: false, sbColumn: 'id' },
  operationId:      { type: 'uuid',        required: true,  sbColumn: 'operation_id' },
  createdBy:        { type: 'uuid',        required: false, sbColumn: 'created_by' },
  createdAt:        { type: 'timestamptz', required: false, sbColumn: 'created_at' },
  updatedAt:        { type: 'timestamptz', required: false, sbColumn: 'updated_at' },
  dateFrom:         { type: 'date',        required: true,  sbColumn: 'date_from' },
  dateTo:           { type: 'date',        required: true,  sbColumn: 'date_to' },
  filterSummary:    { type: 'jsonb',       required: true,  sbColumn: 'filter_summary' },
  affectedWindows:  { type: 'jsonb',       required: true,  sbColumn: 'affected_windows' },
  undoneAt:         { type: 'timestamptz', required: false, sbColumn: 'undone_at' },
  undoneBy:         { type: 'uuid',        required: false, sbColumn: 'undone_by' },
  undoResult:       { type: 'jsonb',       required: false, sbColumn: 'undo_result' },
};

function textOrNull(value) {
  if (value == null || value === '') return null;
  return String(value);
}

function positiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function windowFromRow(row) {
  if (!row || typeof row !== 'object') return null;
  const windowId = row.windowId || row.window_id;
  const prev = positiveNumber(row.prevAvgWeightKg ?? row.prev_avg_weight_kg);
  const written = positiveNumber(row.writtenAvgWeightKg ?? row.written_avg_weight_kg);
  if (!UUID.test(String(windowId || '')) || prev == null || written == null) return null;
  return { windowId: String(windowId), prevAvgWeightKg: prev, writtenAvgWeightKg: written };
}

function windowsFrom(value) {
  if (!Array.isArray(value)) return [];
  return value.map(windowFromRow).filter(Boolean);
}

function summaryFrom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return {
    groupIds: Array.isArray(value.groupIds) ? value.groupIds.map(String) : [],
    groupNames: Array.isArray(value.groupNames) ? value.groupNames.map(String) : [],
    species: Array.isArray(value.species) ? value.species.map(String) : [],
    classIds: Array.isArray(value.classIds) ? value.classIds.map(String) : [],
    classNames: Array.isArray(value.classNames) ? value.classNames.map(String) : [],
    statuses: Array.isArray(value.statuses) ? value.statuses.map(String) : [],
    missingWeight: value.missingWeight === true,
    search: value.search == null ? '' : String(value.search),
    showArchived: value.showArchived === true,
  };
}

function idList(value) {
  if (!Array.isArray(value)) return [];
  return value.map(String);
}

function undoFrom(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  return {
    restored: idList(value.restored),
    skippedChanged: idList(value.skippedChanged || value.skipped_changed),
    skippedMissing: idList(value.skippedMissing || value.skipped_missing),
  };
}

export function create(data = {}) {
  const now = new Date().toISOString();
  return {
    id: data.id ?? crypto.randomUUID(),
    operationId: data.operationId ?? null,
    createdBy: textOrNull(data.createdBy),
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
    dateFrom: data.dateFrom ?? null,
    dateTo: data.dateTo ?? null,
    filterSummary: summaryFrom(data.filterSummary) || summaryFrom({}),
    affectedWindows: windowsFrom(data.affectedWindows),
    undoneAt: data.undoneAt ?? null,
    undoneBy: textOrNull(data.undoneBy),
    undoResult: undoFrom(data.undoResult),
  };
}

export function validate(record) {
  const errors = [];
  if (!record.operationId || !UUID.test(String(record.operationId))) errors.push('operationId is required');
  if (record.createdBy != null && !UUID.test(String(record.createdBy))) errors.push('createdBy must be a uuid');
  if (!DATE.test(record.dateFrom || '')) errors.push('dateFrom is required');
  if (!DATE.test(record.dateTo || '')) errors.push('dateTo is required');
  if (DATE.test(record.dateFrom || '') && DATE.test(record.dateTo || '') && record.dateTo < record.dateFrom) {
    errors.push('dateTo must be on or after dateFrom');
  }
  if (!record.filterSummary || typeof record.filterSummary !== 'object' || Array.isArray(record.filterSummary)) {
    errors.push('filterSummary is required');
  }
  if (!Array.isArray(record.affectedWindows) || record.affectedWindows.length < 1) {
    errors.push('affectedWindows must list at least one stay');
  } else if (record.affectedWindows.some((row) => !windowFromRow(row))) {
    errors.push('affectedWindows weights must be positive numbers');
  }
  const undoneAt = record.undoneAt ?? null;
  const undoneBy = record.undoneBy ?? null;
  if ((undoneAt == null) !== (undoneBy == null)) errors.push('undoneAt and undoneBy must be set together');
  if (undoneBy != null && !UUID.test(String(undoneBy))) errors.push('undoneBy must be a uuid');
  return { valid: errors.length === 0, errors };
}

export function assertWeightRefreshRunsWritable() {
  if (!isWeightRefreshRunsReleased()) {
    throw new Error(t('manualEntry.unreleasedSchema', { version: WEIGHT_REFRESH_RUNS_SCHEMA_VERSION }));
  }
}

export function toSupabaseShape(record) {
  assertWeightRefreshRunsWritable();
  const summary = summaryFrom(record.filterSummary) || {};
  const windows = windowsFrom(record.affectedWindows).map((row) => ({
    window_id: row.windowId,
    prev_avg_weight_kg: row.prevAvgWeightKg,
    written_avg_weight_kg: row.writtenAvgWeightKg,
  }));
  const undo = undoFrom(record.undoResult);
  return {
    id: record.id,
    operation_id: record.operationId,
    created_by: textOrNull(record.createdBy),
    created_at: record.createdAt,
    updated_at: record.updatedAt,
    date_from: record.dateFrom,
    date_to: record.dateTo,
    filter_summary: summary,
    affected_windows: windows,
    undone_at: record.undoneAt ?? null,
    undone_by: textOrNull(record.undoneBy),
    undo_result: undo == null ? null : {
      restored: undo.restored,
      skipped_changed: undo.skippedChanged,
      skipped_missing: undo.skippedMissing,
    },
  };
}

export function fromSupabaseShape(row) {
  return {
    id: row.id,
    operationId: row.operation_id,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    dateFrom: row.date_from ?? null,
    dateTo: row.date_to ?? null,
    filterSummary: summaryFrom(row.filter_summary) || summaryFrom({}),
    affectedWindows: windowsFrom(row.affected_windows),
    undoneAt: row.undone_at ?? null,
    undoneBy: row.undone_by ?? null,
    undoResult: undoFrom(row.undo_result),
  };
}
