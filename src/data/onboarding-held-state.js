/**
 * @file Persisted onboarding hold state (#388).
 *
 * Shared by the store (so updates to held ids stay local) and the
 * onboarding held-sync helper. This module must not import the store
 * or any feature module (no import cycle).
 */

import { listUnacked } from './unacked.js';

export const ONBOARDING_HELD_KEY = '_onboarding_held_sync';

function isHoldShape(hold) {
  if (!hold || typeof hold !== 'object') return false;
  if (!hold.awaiting?.table || hold.awaiting.id == null) return false;
  if (!Array.isArray(hold.stages) || !hold.stages.length) return false;
  return hold.stages.every(stage => Array.isArray(stage?.entries));
}

function decorate(hold) {
  return {
    ...hold,
    entries: hold.stages.flatMap(stage => stage.entries || []),
  };
}

/** Raw persisted hold, or null. Does not attach flattened `entries`. */
export function readOnboardingHeldRaw() {
  try {
    const raw = localStorage.getItem(ONBOARDING_HELD_KEY);
    const hold = raw ? JSON.parse(raw) : null;
    return isHoldShape(hold) ? hold : null;
  } catch {
    return null;
  }
}

/** Persisted hold with `entries` flattened across remaining stages, or null. */
export function readOnboardingHeld() {
  const hold = readOnboardingHeldRaw();
  return hold ? decorate(hold) : null;
}

/** Persist a two-stage (or one-stage) hold. Throws if storage refuses. */
export function writeOnboardingHeld(hold) {
  if (!isHoldShape(hold)) throw new Error('onboarding-held-invalid');
  const stored = {
    memberId: hold.memberId,
    awaiting: hold.awaiting,
    stages: hold.stages,
    awaitingAck: true,
  };
  localStorage.setItem(ONBOARDING_HELD_KEY, JSON.stringify(stored));
}

export function clearOnboardingHeld() {
  localStorage.removeItem(ONBOARDING_HELD_KEY);
}

/**
 * Claim the hold before enqueue so two tabs cannot both release it.
 * Returns the decorated hold plus `_preclaim` (the unclaimed snapshot to
 * restore on failure), or null if missing or already claimed.
 */
export function claimOnboardingHeld() {
  const hold = readOnboardingHeldRaw();
  if (!hold || hold.claimed) return null;
  const claim = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const claimed = { ...hold, claimed: claim };
  localStorage.setItem(ONBOARDING_HELD_KEY, JSON.stringify(claimed));
  let reread;
  try {
    reread = JSON.parse(localStorage.getItem(ONBOARDING_HELD_KEY) || 'null');
  } catch {
    return null;
  }
  if (!reread || reread.claimed !== claim) return null;
  return { ...decorate(reread), _preclaim: hold };
}

/** True when the hold's current gate row has no unacked mark (server ack). */
export function isHeldGateAcked(hold = readOnboardingHeld()) {
  if (!hold?.awaiting?.table || hold.awaiting.id == null) return false;
  if (hold.awaitingAck === false) return false;
  return !listUnacked().some(mark => mark.table === hold.awaiting.table && mark.id === hold.awaiting.id);
}

/** True when this table/id is on the remaining held list (any stage). */
export function isOnboardingHeldRow(table, id) {
  if (!table || id == null) return false;
  const hold = readOnboardingHeld();
  if (!hold) return false;
  return hold.entries.some(entry => entry.table === table && entry.id === id);
}
