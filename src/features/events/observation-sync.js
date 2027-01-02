/**
 * OI-0369: Move linked event paddock observations when a paddock window boundary changes.
 *
 * Rules:
 * - Strict link match: source === 'event', same operationId, same locationId,
 *   sourceId === pw.id, and matching type ('open' or 'close').
 * - Only move observations whose observedAt equalled the old boundary instant.
 * - Only move the side (open or close) that actually changed.
 * - Clearing a close (reopening) leaves no new close boundary and leaves
 *   existing observations untouched.
 * - Never called during sync pulls, backup restore, or startup.
 */
import { getAll, update } from '../../data/store.js';
import * as PaddockObsEntity from '../../entities/paddock-observation.js';
import { windowBoundaryIso, instantsEqual } from '../../calcs/primitives/observation-timestamp.js';

/**
 * Find event observations strictly linked to a paddock window for a boundary type.
 * @param {object} pw
 * @param {'open'|'close'} type
 * @returns {object[]}
 */
export function findLinkedWindowObservations(pw, type) {
  if (!pw?.id) return [];
  return getAll('paddockObservations').filter(
    (o) => o
      && o.source === 'event'
      && o.type === type
      && o.operationId === pw.operationId
      && o.locationId === pw.locationId
      && o.sourceId === pw.id,
  );
}

/**
 * Compute observation timestamp moves needed when oldPw is updated to newPw.
 * Pure against the current store snapshot (performs no writes).
 *
 * @param {object|null|undefined} oldPw
 * @param {object|null|undefined} newPw
 * @returns {Array<{ obs: object, observedAt: string }>}
 */
export function planWindowObservationMoves(oldPw, newPw) {
  if (!oldPw?.id || !newPw) return [];
  const moves = [];
  const sides = ['open', 'close'];
  for (const type of sides) {
    const oldIso = windowBoundaryIso(oldPw, type);
    const newIso = windowBoundaryIso(newPw, type);
    if (!oldIso || !newIso || instantsEqual(oldIso, newIso)) continue;
    for (const obs of findLinkedWindowObservations(oldPw, type)) {
      if (instantsEqual(obs.observedAt, oldIso)) {
        moves.push({ obs, observedAt: newIso });
      }
    }
  }
  return moves;
}

/**
 * Update linked observations whose observedAt matched the old boundary of oldPw
 * so they move to the new boundary of newPw. Caller should wrap window + observation
 * writes in a batch when writing multiple rows.
 *
 * @param {object|null|undefined} oldPw
 * @param {object|null|undefined} newPw
 * @returns {string[]} updated observation ids
 */
export function syncWindowObservations(oldPw, newPw) {
  const moves = planWindowObservationMoves(oldPw, newPw);
  const updated = [];
  for (const { obs, observedAt } of moves) {
    update(
      'paddockObservations',
      obs.id,
      { observedAt },
      PaddockObsEntity.validate,
      PaddockObsEntity.toSupabaseShape,
      'paddock_observations',
    );
    updated.push(obs.id);
  }
  return updated;
}
