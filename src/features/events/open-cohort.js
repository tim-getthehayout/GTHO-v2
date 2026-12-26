/** @file OI-0102 — windows opened in one Save share open_cohort_id. */

import { getAll, getById, add } from '../../data/store.js';
import { t } from '../../i18n/i18n.js';
import { convert } from '../../utils/units.js';
import * as PaddockWindowEntity from '../../entities/event-paddock-window.js';

/** Imperial acres summed across the set. Missing area is left out of the sum. */
export function summedPaddockAcres(locationIds) {
  let hectares = 0;
  let any = false;
  for (const id of locationIds) {
    const loc = getById('locations', id);
    const ha = loc?.areaHectares ?? loc?.areaHa;
    if (ha == null || ha === '') continue;
    const n = Number(ha);
    if (!Number.isFinite(n)) continue;
    hectares += n;
    any = true;
  }
  if (!any) return null;
  return convert(hectares, 'area', 'toImperial');
}

/** Names of the open paddocks on an event, earliest open first. */
export function openLocationNames(eventId, { includeClosed = false } = {}) {
  return getAll('eventPaddockWindows')
    .filter((w) => w.eventId === eventId && (includeClosed || !w.dateClosed))
    .sort((a, b) => (a.dateOpened || '').localeCompare(b.dateOpened || '')
      || (a.timeOpened || '').localeCompare(b.timeOpened || ''))
    .map((w) => getById('locations', w.locationId)?.name)
    .filter(Boolean);
}

export function locationIdsInUse() {
  return new Set(
    getAll('eventPaddockWindows').filter((w) => !w.dateClosed).map((w) => w.locationId),
  );
}

/** Refuse a Save that includes a paddock with an open window. */
export function assertLocationsFree(locationIds) {
  const inUse = locationIdsInUse();
  if (locationIds.some((id) => inUse.has(id))) {
    throw new Error(t('event.locationPicker.inUseBlocked'));
  }
}

/**
 * Move wizard mode (OI-0066 / OI-0161). `scoped-remaining` means at least one
 * other open group window stays on the source event after this Save.
 * @param {string|null} scopedGroupWindowId
 * @param {Array<{id: string}>} allOpenGWs open group windows on the source event
 * @returns {'full-event'|'scoped-last'|'scoped-remaining'}
 */
export function deriveMoveWizardMode(scopedGroupWindowId, allOpenGWs) {
  const scopedMode = !!scopedGroupWindowId;
  const remainingAfterMove = scopedMode
    ? allOpenGWs.filter((w) => w.id !== scopedGroupWindowId).length
    : 0;
  return !scopedMode
    ? 'full-event'
    : (remainingAfterMove > 0 ? 'scoped-remaining' : 'scoped-last');
}

/** Wizard mode for a source event, read from live state (OI-0286). */
export function moveWizardModeForEvent(sourceEventId, scopedGroupWindowId = null) {
  const open = getAll('eventGroupWindows').filter((w) => w.eventId === sourceEventId && !w.dateLeft);
  return deriveMoveWizardMode(scopedGroupWindowId, open);
}

/**
 * OI-0286 — classify one destination location for a Move that closes the
 * source event. Pure read of live state; writes nothing.
 *
 * A location is self-owned eligible only when ALL hold:
 *   1. mode is `full-event` or `scoped-last` (every open group window leaves),
 *   2. exactly one open window on it across all events, and it is the source's,
 *   3. same farm as the source event, destination farm chip included,
 *   4. land paddock only (not confinement, not storage, not archived).
 *
 * @returns {{ status: 'free'|'self-owned'|'blocked', reason: string|null }}
 *   reason (blocked only): 'other-event' | 'duplicate' | 'groups-remain' | 'ineligible'
 */
export function classifyMoveDestination({ sourceEventId, mode, destFarmId, locationId }) {
  const open = getAll('eventPaddockWindows').filter((w) => !w.dateClosed && w.locationId === locationId);
  if (open.length === 0) return { status: 'free', reason: null };
  if (open.some((w) => w.eventId !== sourceEventId)) return { status: 'blocked', reason: 'other-event' };
  if (open.length > 1) return { status: 'blocked', reason: 'duplicate' };
  if (mode !== 'full-event' && mode !== 'scoped-last') return { status: 'blocked', reason: 'groups-remain' };
  const loc = getById('locations', locationId);
  const sourceEvent = getById('events', sourceEventId);
  if (!loc || !sourceEvent || loc.archived || loc.type !== 'land') return { status: 'blocked', reason: 'ineligible' };
  if (!destFarmId || loc.farmId !== destFarmId || sourceEvent.farmId !== destFarmId) {
    return { status: 'blocked', reason: 'ineligible' };
  }
  return { status: 'self-owned', reason: null };
}

/**
 * OI-0286 — ids of locations the Move wizard may offer as destinations even
 * though they are open, because the only open window belongs to the source
 * event that is closing in this same Save.
 * @returns {Set<string>}
 */
export function selfOwnedMoveLocationIds({ sourceEventId, mode, destFarmId }) {
  const ids = new Set();
  if (!sourceEventId) return ids;
  for (const locationId of locationIdsInUse()) {
    if (classifyMoveDestination({ sourceEventId, mode, destFarmId, locationId }).status === 'self-owned') {
      ids.add(locationId);
    }
  }
  return ids;
}

/**
 * OI-0286 pre-flight, run BEFORE the first write of a Move Save. Every
 * destination must be free or self-owned eligible per live state. Returns a
 * plain message for the first blocked one, or null. `assertLocationsFree`
 * stays strict; the close-then-open order in `executeMoveWizard` is what makes
 * a self-owned paddock free at open time.
 * @returns {string|null}
 */
export function moveDestinationPreflightError({ sourceEventId, mode, destFarmId, locationIds }) {
  for (const locationId of locationIds) {
    const { status, reason } = classifyMoveDestination({ sourceEventId, mode, destFarmId, locationId });
    if (status !== 'blocked') continue;
    const name = getById('locations', locationId)?.name || t('event.anotherPaddock');
    if (reason === 'groups-remain') return t('event.moveSelfOwned.groupsRemain');
    if (reason === 'duplicate') return t('event.moveSelfOwned.duplicateWindows', { name });
    if (reason === 'ineligible') return t('event.moveSelfOwned.ineligible', { name });
    return t('event.moveSelfOwned.openOnOtherEvent', { name });
  }
  return null;
}

/**
 * Write N paddock windows for one open action.
 * A single id gets a null cohort. Two or more share one new cohort id.
 * Strip graze applies only when there is exactly one location.
 * @returns {object[]} created windows
 */
export function openPaddockWindows({
  operationId, eventId, locationIds, dateOpened, timeOpened, strip,
  noPasture = false, noPastureByLocationId = null,
  confinementReason = null, confinementNote = null,
}) {
  const ids = [...locationIds];
  assertLocationsFree(ids);
  const openCohortId = ids.length > 1 ? crypto.randomUUID() : null;
  const useStrip = ids.length === 1 && strip?.enabled;
  const windows = [];
  for (const locationId of ids) {
    const flagged = noPastureByLocationId && Object.prototype.hasOwnProperty.call(noPastureByLocationId, locationId)
      ? !!noPastureByLocationId[locationId]
      : !!noPasture;
    const loc = getById('locations', locationId);
    const confinementApplies = flagged || loc?.type === 'confinement';
    const pw = PaddockWindowEntity.create({
      operationId,
      eventId,
      locationId,
      dateOpened,
      timeOpened: timeOpened || null,
      openCohortId,
      noPasture: flagged,
      confinementReason: confinementApplies ? (confinementReason || null) : null,
      confinementNote: confinementApplies ? (confinementNote || null) : null,
      ...(useStrip ? {
        isStripGraze: true,
        stripGroupId: crypto.randomUUID(),
        areaPct: strip.areaPct,
      } : {}),
    });
    add(
      'eventPaddockWindows', pw,
      PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows',
    );
    windows.push(pw);
  }
  return windows;
}
