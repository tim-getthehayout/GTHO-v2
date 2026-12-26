/**
 * @file Reports Hub certification Phase 1.
 * % DMI from pasture, pasture and stored-only day counts, and batch numbers.
 * Pure helpers. They do not read the store and do not change intake math.
 */
import { eachDate } from '../../calcs/primitives/time.js';
import {
  groupPresentOnDate, paddockWindowsWithHoursOnDate, resolveEventCloseTime,
} from '../../calcs/primitives/windows.js';
import { animalHeadCount, isMembershipLive } from '../../calcs/primitives/animal-days.js';
import { isConfinementLocation } from '../../calcs/location-type.js';

/** Whole-number pasture share of total DM, clamped to 0–100. Null when unknown. */
export function pastureDmiPct(pastureKg, totalKg) {
  if (pastureKg == null || totalKg == null) return null;
  const p = Number(pastureKg);
  const total = Number(totalKg);
  if (!Number.isFinite(p) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((p / total) * 100)));
}

/** Screen text for a pasture %. Unknown is an em dash. */
export function pasturePctText(pct) {
  if (pct == null) return '\u2014';
  return `${pct}%`;
}

/** Trimmed batch number by id. Blank or missing is null. Leading zeros stay. */
export function batchNumberById(batches) {
  const map = new Map();
  for (const batch of batches || []) {
    if (!batch || batch.id == null || batch.id === '') continue;
    const raw = batch.batchNumber;
    const trimmed = raw == null ? '' : String(raw).trim();
    map.set(batch.id, trimmed === '' ? null : trimmed);
  }
  return map;
}

function locationsById(locations) {
  const map = new Map();
  for (const loc of locations || []) {
    if (loc && loc.id != null) map.set(loc.id, loc);
  }
  return map;
}

function isStoredOnlyWindow(pw, locById) {
  if (pw.noPasture === true || pw.no_pasture === true) return true;
  return isConfinementLocation(locById.get(pw.locationId));
}

function preferDayKind(current, next) {
  if (current === 'pasture' || next === 'pasture') return 'pasture';
  if (current === 'stored' || next === 'stored') return 'stored';
  return 'none';
}

function addCount(map, id, kind) {
  if (kind !== 'pasture' && kind !== 'stored') return;
  let row = map.get(id);
  if (!row) {
    row = { pastureDays: 0, storedOnlyDays: 0 };
    map.set(id, row);
  }
  if (kind === 'pasture') row.pastureDays += 1;
  else row.storedOnlyDays += 1;
}

function eventDayKind(event, date, paddockWindows, groupWindows, locById, closeTimes) {
  let closeTime = null;
  if (event.dateOut) {
    if (!closeTimes.has(event.id)) {
      closeTimes.set(event.id, resolveEventCloseTime(
        event.id,
        event.dateOut,
        event.timeOut ?? null,
        { paddockWindows, groupWindows },
      ));
    }
    closeTime = closeTimes.get(event.id);
  }
  const open = paddockWindowsWithHoursOnDate(paddockWindows, {
    eventId: event.id,
    date,
    dateOut: event.dateOut ?? null,
    closeTime,
  });
  if (!open.length) return 'none';
  return open.every((pw) => isStoredOnlyWindow(pw, locById)) ? 'stored' : 'pasture';
}

/** Present on this event-day, including the event close day the group leaves. */
function groupOnEventDate(gw, event, date) {
  if (groupPresentOnDate(gw, date)) return true;
  return gw.dateLeft === date && event.dateOut === date;
}

/**
 * Pasture days and stored-only days for each group and animal in the period.
 * A day with no paddock-window hours counts in neither column.
 * @returns {{ byGroup: Map<string, { pastureDays: number, storedOnlyDays: number }>, byAnimal: Map<string, { pastureDays: number, storedOnlyDays: number }> }}
 */
export function computePastureDayCounts({
  events, paddockWindows, groupWindows, memberships, animals, locations,
  windowStart, countedThrough,
} = {}) {
  const byGroup = new Map();
  const byAnimal = new Map();
  if (!windowStart || !countedThrough || countedThrough < windowStart) {
    return { byGroup, byAnimal };
  }

  const locById = locationsById(locations);
  const dates = eachDate(windowStart, countedThrough);
  const eventList = (events || []).filter((event) => event && event.id != null && event.id !== '');
  const windowsByEvent = new Map();
  for (const gw of groupWindows || []) {
    if (!gw || gw.eventId == null || gw.groupId == null || gw.groupId === '') continue;
    let list = windowsByEvent.get(gw.eventId);
    if (!list) {
      list = [];
      windowsByEvent.set(gw.eventId, list);
    }
    list.push(gw);
  }
  const animalsById = new Map();
  for (const animal of animals || []) {
    if (animal && animal.id != null) animalsById.set(animal.id, animal);
  }
  const closeTimes = new Map();

  for (const date of dates) {
    const groupKind = new Map();
    for (const event of eventList) {
      const kind = eventDayKind(event, date, paddockWindows, groupWindows, locById, closeTimes);
      const seen = new Set();
      for (const gw of windowsByEvent.get(event.id) || []) {
        if (!groupOnEventDate(gw, event, date)) continue;
        if (seen.has(gw.groupId)) continue;
        seen.add(gw.groupId);
        const prev = groupKind.get(gw.groupId) || 'none';
        groupKind.set(gw.groupId, preferDayKind(prev, kind));
      }
    }
    for (const [groupId, kind] of groupKind) addCount(byGroup, groupId, kind);

    const animalKind = new Map();
    for (const membership of memberships || []) {
      if (!membership || membership.animalId == null || membership.groupId == null) continue;
      if (!isMembershipLive(membership, membership.groupId, date)) continue;
      const animal = animalsById.get(membership.animalId);
      if (animalHeadCount(animal) <= 0) continue;
      const prev = animalKind.get(membership.animalId) || 'none';
      const kind = groupKind.get(membership.groupId) || 'none';
      animalKind.set(membership.animalId, preferDayKind(prev, kind));
    }
    for (const [animalId, kind] of animalKind) addCount(byAnimal, animalId, kind);
  }

  return { byGroup, byAnimal };
}
