/**
 * @file Onboarding-only held sync (#388).
 *
 * Farm-scoped first-run rows (farms, farm_settings, user_preferences, seeds)
 * stay off the sync queue until the owner `operation_members` row is
 * server-acked. This is not a queue-wide dependsOn or flush barrier: later
 * rows are persisted beside the queue, keyed to the member id, and only
 * enqueued after that ack. A refused or dead-lettered member leaves the
 * hold in place (no silent drop); the existing dead-letter / sync-error
 * path surfaces the failure.
 */

import { listUnacked } from '../../data/unacked.js';

export const ONBOARDING_HELD_KEY = '_onboarding_held_sync';

const BOUND = Symbol('onboarding-held-release');

/** Persisted hold, or null. */
export function readOnboardingHeld() {
  try {
    const raw = localStorage.getItem(ONBOARDING_HELD_KEY);
    const hold = raw ? JSON.parse(raw) : null;
    if (!hold || typeof hold !== 'object' || !hold.memberId || !Array.isArray(hold.entries)) return null;
    return hold;
  } catch {
    return null;
  }
}

/** Persist later onboarding writes, keyed to the owner member row. Throws if storage refuses. */
export function holdOnboardingWrites(memberId, entries) {
  if (!memberId) throw new Error('onboarding-held-requires-member');
  if (!entries?.length) return;
  const hold = {
    memberId,
    table: 'operation_members',
    awaitingAck: true,
    entries: entries.map(entry => ({
      table: entry.table,
      record: entry.record,
      operation: entry.operation || 'insert',
    })),
  };
  localStorage.setItem(ONBOARDING_HELD_KEY, JSON.stringify(hold));
}

export function clearOnboardingHeld() {
  localStorage.removeItem(ONBOARDING_HELD_KEY);
}

/**
 * True only when the owner member row has a server ack: its unacked mark
 * has been cleared. A dead-lettered or still-queued create keeps that
 * mark, so a refused or unfinished member never looks like an ack.
 */
export function isOwnerMemberServerAcked(memberId) {
  if (!memberId) return false;
  const hold = readOnboardingHeld();
  if (!hold || hold.memberId !== memberId || !hold.awaitingAck) return false;
  return !listUnacked().some(mark => mark.table === 'operation_members' && mark.id === memberId);
}

/**
 * If the held member row is server-acked, enqueue the held inserts (still
 * insert, not upsert) and drop the hold. If enqueue fails, the hold is
 * restored so nothing is silently dropped.
 * @param {{ enqueueWrite?: Function, scheduleFlush?: Function }} [adapter]
 * @returns {boolean} whether the hold was released
 */
export function releaseHeldIfMemberAcked(adapter) {
  const hold = readOnboardingHeld();
  if (!hold?.entries?.length) return false;
  if (!isOwnerMemberServerAcked(hold.memberId)) return false;
  if (!adapter || typeof adapter.enqueueWrite !== 'function') return false;
  clearOnboardingHeld();
  try {
    for (const entry of hold.entries) {
      adapter.enqueueWrite(entry.table, entry.record, entry.operation || 'insert');
    }
  } catch (error) {
    try { localStorage.setItem(ONBOARDING_HELD_KEY, JSON.stringify(hold)); }
    catch { /* restore failed; the original error is the one to surface */ }
    throw error;
  }
  adapter.scheduleFlush?.();
  return true;
}

/**
 * Bind release to this adapter's flush / status path, and try once now
 * (covers a reload where the member was already acked). Idempotent per adapter.
 * @param {object|null} adapter
 * @returns {object|null}
 */
export function bindOnboardingHeldRelease(adapter) {
  if (!adapter || adapter[BOUND]) {
    if (adapter) releaseHeldIfMemberAcked(adapter);
    return adapter;
  }
  adapter[BOUND] = true;
  if (typeof adapter.flush === 'function') {
    const flush = adapter.flush.bind(adapter);
    adapter.flush = async function onboardingHeldFlush(...args) {
      const result = await flush(...args);
      releaseHeldIfMemberAcked(this);
      return result;
    };
  }
  if (typeof adapter.onStatusChange === 'function') {
    adapter.onStatusChange(() => { releaseHeldIfMemberAcked(adapter); });
  }
  releaseHeldIfMemberAcked(adapter);
  return adapter;
}
