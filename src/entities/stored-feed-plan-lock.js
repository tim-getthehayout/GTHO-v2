/** @file Entity: stored_feed_plan_locks (055, #377 slice 3 Le1 + Os1) — one lock of a
 * stored-feed plan: a full plan snapshot, the starting on-hand (computed and confirmed or
 * overridden), the budget price and a note. A re-lock supersedes the old row and adds a new
 * one; the app never deletes a lock. Held: the table is not pulled, pushed or exported until
 * schema 55 is released (STAGED_TABLES[55]), and toSupabaseShape refuses before that.
 * `planSnapshot` is the stored jsonb verbatim: `{ period_start, period_end, notes,
 * excluded_batch_ids, rows: [{ id, start_date, end_date, planned_kg_dm_per_day,
 * amount_source, legacy_planned_pct? }] }` (snake_case keys, kg DM). */
import { RELEASED_SCHEMA_VERSION, STORED_FEED_LOCK_SCHEMA_VERSION } from '../data/schema-release.js';
import { t } from '../i18n/i18n.js';

export const FIELDS = {
  id:                  { type: 'uuid',        required: false, sbColumn: 'id' },
  operationId:         { type: 'uuid',        required: true,  sbColumn: 'operation_id' },
  planId:              { type: 'uuid',        required: true,  sbColumn: 'plan_id' },
  lockedAt:            { type: 'timestamptz', required: false, sbColumn: 'locked_at' },
  lockDate:            { type: 'date',        required: true,  sbColumn: 'lock_date' },
  note:                { type: 'text',        required: true,  sbColumn: 'note' },
  computedOnHandKgDm:  { type: 'numeric',     required: false, sbColumn: 'computed_on_hand_kg_dm' },
  openingOnHandKgDm:   { type: 'numeric',     required: true,  sbColumn: 'opening_on_hand_kg_dm' },
  budgetPricePerKgDm:  { type: 'numeric',     required: false, sbColumn: 'budget_price_per_kg_dm' },
  planSnapshot:        { type: 'jsonb',       required: true,  sbColumn: 'plan_snapshot' },
  supersededAt:        { type: 'timestamptz', required: false, sbColumn: 'superseded_at' },
  createdAt:           { type: 'timestamptz', required: false, sbColumn: 'created_at' },
  updatedAt:           { type: 'timestamptz', required: false, sbColumn: 'updated_at' },
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const finite = v => v != null && v !== '' && Number.isFinite(Number(v));
const numOrNull = v => (finite(v) ? Number(v) : null);

export function create(data = {}) {
  const now = new Date().toISOString();
  return {
    id: data.id ?? crypto.randomUUID(),
    operationId: data.operationId ?? null,
    planId: data.planId ?? null,
    lockedAt: data.lockedAt ?? now,
    lockDate: data.lockDate ?? null,
    note: data.note == null ? '' : String(data.note).trim(),
    computedOnHandKgDm: numOrNull(data.computedOnHandKgDm),
    openingOnHandKgDm: numOrNull(data.openingOnHandKgDm),
    budgetPricePerKgDm: numOrNull(data.budgetPricePerKgDm),
    planSnapshot: data.planSnapshot ?? null,
    supersededAt: data.supersededAt ?? null,
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
  };
}

export function validate(record) {
  const errors = [];
  if (!record.operationId) errors.push('operationId is required');
  if (!record.planId) errors.push('planId is required');
  if (!DATE_RE.test(record.lockDate ?? '')) errors.push('invalid_date');
  if (!record.note || String(record.note).trim() === '') errors.push('note_required');
  if (!finite(record.openingOnHandKgDm) || Number(record.openingOnHandKgDm) < 0) errors.push('opening_required');
  if (record.computedOnHandKgDm != null && (!finite(record.computedOnHandKgDm) || Number(record.computedOnHandKgDm) < 0)) errors.push('computed_invalid');
  if (record.budgetPricePerKgDm != null && (!finite(record.budgetPricePerKgDm) || Number(record.budgetPricePerKgDm) < 0)) errors.push('price_invalid');
  const snap = record.planSnapshot;
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) errors.push('snapshot_required');
  return { valid: errors.length === 0, errors };
}

/** Refuses (throws) before the lock schema (055) is released. */
export function assertPlanLockWritable() {
  if (RELEASED_SCHEMA_VERSION < STORED_FEED_LOCK_SCHEMA_VERSION) {
    throw new Error(t('manualEntry.unreleasedSchema', { version: STORED_FEED_LOCK_SCHEMA_VERSION }));
  }
}

export function toSupabaseShape(record) {
  assertPlanLockWritable();
  return {
    id: record.id,
    operation_id: record.operationId,
    plan_id: record.planId,
    locked_at: record.lockedAt,
    lock_date: record.lockDate,
    note: record.note,
    computed_on_hand_kg_dm: record.computedOnHandKgDm ?? null,
    opening_on_hand_kg_dm: record.openingOnHandKgDm,
    budget_price_per_kg_dm: record.budgetPricePerKgDm ?? null,
    plan_snapshot: record.planSnapshot,
    superseded_at: record.supersededAt ?? null,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function fromSupabaseShape(row) {
  return {
    id: row.id,
    operationId: row.operation_id,
    planId: row.plan_id,
    lockedAt: row.locked_at,
    lockDate: row.lock_date,
    note: row.note,
    computedOnHandKgDm: numOrNull(row.computed_on_hand_kg_dm),
    openingOnHandKgDm: numOrNull(row.opening_on_hand_kg_dm),
    budgetPricePerKgDm: numOrNull(row.budget_price_per_kg_dm),
    planSnapshot: typeof row.plan_snapshot === 'string' ? JSON.parse(row.plan_snapshot) : row.plan_snapshot,
    supersededAt: row.superseded_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
