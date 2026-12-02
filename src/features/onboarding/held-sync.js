/**
 * @file Onboarding-only held sync (#388).
 *
 * Offline / signed-out onboarding uses a two-stage hold: the owner
 * `operation_members` row stays off the queue until `operations` is
 * server-acked, then farm-scoped first-run rows stay off until the
 * member is acked. This is not a queue-wide dependsOn or flush barrier.
 * Holds are persisted beside the queue, keyed to the member id. Release
 * re-reads the current local row for each held id (skipping ids deleted
 * locally) and folds any already-queued write for that id into one
 * current insert. A refused or dead-lettered gate leaves the hold in
 * place (no silent drop); the existing dead-letter / sync-error path
 * surfaces the failure. The online path does not use the hold.
 */

import { getById } from '../../data/store.js';
import { dropQueuedWritesForRow } from '../../data/sync-queue-fold.js';
import {
  ONBOARDING_HELD_KEY,
  readOnboardingHeld,
  writeOnboardingHeld,
  clearOnboardingHeld,
  claimOnboardingHeld,
  isHeldGateAcked,
} from '../../data/onboarding-held-state.js';
import { toSupabaseShape as farmToSb } from '../../entities/farm.js';
import { toSupabaseShape as fsToSb } from '../../entities/farm-setting.js';
import { toSupabaseShape as memberToSb } from '../../entities/operation-member.js';
import { toSupabaseShape as prefToSb } from '../../entities/user-preference.js';
import { toSupabaseShape as classToSb } from '../../entities/animal-class.js';
import { toSupabaseShape as treatCatToSb } from '../../entities/treatment-category.js';
import { toSupabaseShape as prodCatToSb } from '../../entities/input-product-category.js';
import { toSupabaseShape as forageToSb } from '../../entities/forage-type.js';

export { ONBOARDING_HELD_KEY, readOnboardingHeld, clearOnboardingHeld };

const BOUND = Symbol('onboarding-held-release');

const TO_SB = {
  farms: farmToSb,
  farm_settings: fsToSb,
  operation_members: memberToSb,
  user_preferences: prefToSb,
  animal_classes: classToSb,
  treatment_categories: treatCatToSb,
  input_product_categories: prodCatToSb,
  forage_types: forageToSb,
};

/**
 * Persist an onboarding hold. `awaiting` is the gate row that must be
 * server-acked before the first stage is enqueued; each stage may then
 * point at the next gate via `thenAwait`.
 * @param {{ memberId: string, awaiting: { table: string, id: string }, stages: Array<{ entries: Array, thenAwait?: object|null }> }} spec
 */
export function holdOnboardingWrites(spec) {
  if (!spec?.memberId) throw new Error('onboarding-held-requires-member');
  if (!spec.awaiting?.table || spec.awaiting.id == null) throw new Error('onboarding-held-requires-gate');
  if (!spec.stages?.length) return;
  writeOnboardingHeld({
    memberId: spec.memberId,
    awaiting: spec.awaiting,
    stages: spec.stages,
  });
}

/**
 * True only when the owner member row is the current gate and has a
 * server ack: its unacked mark has been cleared.
 */
export function isOwnerMemberServerAcked(memberId) {
  if (!memberId) return false;
  const hold = readOnboardingHeld();
  if (!hold || hold.memberId !== memberId) return false;
  if (hold.awaiting?.table !== 'operation_members' || hold.awaiting.id !== memberId) return false;
  return isHeldGateAcked(hold);
}

function enqueueCurrentInsert(adapter, entry) {
  const local = getById(entry.entityType, entry.id);
  if (!local) return;
  const toSb = TO_SB[entry.table];
  if (!toSb) throw new Error(`onboarding-held-unknown-table:${entry.table}`);
  dropQueuedWritesForRow(entry.table, entry.id);
  adapter.enqueueWrite(entry.table, toSb(local), entry.operation || 'insert');
}

/**
 * If the current gate is server-acked, claim the hold and enqueue the
 * current stage from live local rows (insert, not upsert). Remaining
 * stages stay held behind the next gate. If enqueue fails, the hold is
 * restored so nothing is silently dropped.
 * @param {{ enqueueWrite?: Function, scheduleFlush?: Function }} [adapter]
 * @returns {boolean} whether a stage was released
 */
export function releaseHeldIfReady(adapter) {
  if (!adapter || typeof adapter.enqueueWrite !== 'function') return false;
  const claimed = claimOnboardingHeld();
  if (!claimed) return false;
  if (!isHeldGateAcked(claimed)) {
    try { writeOnboardingHeld(claimed._preclaim); }
    catch { /* unclaim failed; leave the claimed snapshot */ }
    return false;
  }
  const [stage, ...rest] = claimed.stages;
  try {
    for (const entry of stage.entries || []) {
      enqueueCurrentInsert(adapter, entry);
    }
    if (rest.length && stage.thenAwait) {
      writeOnboardingHeld({
        memberId: claimed.memberId,
        awaiting: stage.thenAwait,
        stages: rest,
      });
    } else {
      clearOnboardingHeld();
    }
  } catch (error) {
    try { writeOnboardingHeld(claimed._preclaim); }
    catch { /* restore failed; the original error is the one to surface */ }
    throw error;
  }
  adapter.scheduleFlush?.();
  return true;
}

/** @deprecated use releaseHeldIfReady */
export function releaseHeldIfMemberAcked(adapter) {
  return releaseHeldIfReady(adapter);
}

/**
 * Bind release to this adapter's flush / status path, and try once now
 * (covers a reload where the current gate was already acked). Idempotent per adapter.
 * @param {object|null} adapter
 * @returns {object|null}
 */
export function bindOnboardingHeldRelease(adapter) {
  if (!adapter || adapter[BOUND]) {
    if (adapter) releaseHeldIfReady(adapter);
    return adapter;
  }
  adapter[BOUND] = true;
  if (typeof adapter.flush === 'function') {
    const flush = adapter.flush.bind(adapter);
    adapter.flush = async function onboardingHeldFlush(...args) {
      const result = await flush(...args);
      releaseHeldIfReady(this);
      return result;
    };
  }
  if (typeof adapter.onStatusChange === 'function') {
    adapter.onStatusChange(() => { releaseHeldIfReady(adapter); });
  }
  releaseHeldIfReady(adapter);
  return adapter;
}
