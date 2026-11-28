/**
 * @file #511 (Sf1 + Af1) — which farm the stored-feed plan surfaces show.
 * Compute-on-read: a single-farm operation resolves to its one active farm
 * even while `user_preferences.activeFarmId` is null (All farms). Nothing
 * here writes user_preferences.
 */
import { getAll, getActiveFarmId, setActiveFarm } from '../data/store.js';

/** Non-archived farms of the loaded operation, sorted by name. */
export function listActiveFarms() {
  return getAll('farms')
    .filter(f => !f.archived)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

/** Exactly one non-archived farm: "All farms" is not a real choice. */
export function isSingleFarmOperation() {
  return listActiveFarms().length === 1;
}

/** activeFarmId, else the sole active farm, else null (multi-farm All farms). */
export function resolvePlanFarmId() {
  const id = getActiveFarmId();
  if (id) return id;
  const farms = listActiveFarms();
  return farms.length === 1 ? farms[0].id : null;
}

/** Force the router to re-render the current route (same as the header picker). */
export function rerenderApp() {
  const hash = window.location.hash || '#/';
  window.location.hash = '';
  setTimeout(() => { window.location.hash = hash; }, 0);
}

/** The header picker's path for choosing a farm. */
export function chooseFarm(farmId) {
  setActiveFarm(farmId);
  rerenderApp();
}
