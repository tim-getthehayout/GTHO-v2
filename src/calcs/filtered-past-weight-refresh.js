/**
 * @file Filtered refresh of a closed group stay's saved average weight.
 * Pure and store-free. Selected members use today's weight. Not-selected
 * members keep the weight known before the stay closed. Not a registered calc:
 * the screen shows the same numbers this module returns.
 */
import { t } from '../i18n/i18n.js';
import { formatDate } from '../utils/date-utils.js';
import { eventDisplayNameFrom } from '../features/events/event-display-name.js';
import { assessOpenAnimal } from '../features/assistant/farm-reads.js';
import {
  animalHeadCount, isMembershipLive, latestWeightForAnimal, weightRecordDay,
} from './primitives/animal-days.js';
import {
  closedWindowDmiKgDay, weightsMatchOnScreen,
} from './past-event-weight-refresh.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function listOf(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (value instanceof Set) return [...value];
  return Object.values(value);
}

function asSet(value) {
  if (!value) return new Set();
  if (value instanceof Set) return value;
  return new Set(listOf(value));
}

function classByIdOf(animalClasses) {
  return new Map(listOf(animalClasses).filter((row) => row && row.id).map((row) => [row.id, row]));
}

function animalByIdOf(animals) {
  return new Map(listOf(animals).filter((row) => row && row.id).map((row) => [row.id, row]));
}

function classDefaultKg(animal, classes) {
  const cls = animal?.classId ? classes.get(animal.classId) : null;
  if (cls && typeof cls.defaultWeightKg === 'number' && cls.defaultWeightKg > 0) return cls.defaultWeightKg;
  return null;
}

/** Earliest created_at of the next stay for this group, or null when unknown. */
export function closeRecordedAtForWindow(gw, groupWindows) {
  if (!gw?.dateLeft) return null;
  let bestMs = null;
  let best = null;
  for (const other of listOf(groupWindows)) {
    if (!other || other.id === gw.id) continue;
    if (other.operationId !== gw.operationId || other.groupId !== gw.groupId) continue;
    if (other.dateJoined !== gw.dateLeft) continue;
    if (!other.createdAt) continue;
    const ms = Date.parse(other.createdAt);
    if (!Number.isFinite(ms)) continue;
    if (bestMs == null || ms < bestMs) {
      bestMs = ms;
      best = other.createdAt;
    }
  }
  return best;
}

function finiteOnOrBefore(records, animalId, basis) {
  const out = [];
  for (const record of listOf(records)) {
    if (!record || record.animalId !== animalId) continue;
    if (typeof record.weightKg !== 'number' || !Number.isFinite(record.weightKg)) continue;
    const day = weightRecordDay(record);
    if (basis && day && day > basis) continue;
    out.push(record);
  }
  return out;
}

function latestByStamp(records) {
  let best = null;
  let bestStamp = '';
  for (const record of records) {
    const stamp = record.recordedAt || record.date || '';
    if (!best || stamp > bestStamp) {
      best = record;
      bestStamp = stamp;
    }
  }
  return best;
}

/**
 * Weight record kept for a not-selected member.
 * @returns {{ record: object|null, unclear: boolean }}
 */
export function keptWeightRecord(animalId, basis, records, closeAt, timezone) {
  const candidates = finiteOnOrBefore(records, animalId, basis);
  if (closeAt) {
    const closeMs = Date.parse(closeAt);
    const eligible = candidates.filter((record) => {
      if (!record.createdAt || !Number.isFinite(closeMs)) return false;
      const ms = Date.parse(record.createdAt);
      return Number.isFinite(ms) && ms <= closeMs;
    });
    return { record: latestByStamp(eligible), unclear: false };
  }
  const zone = timezone || 'UTC';
  for (const record of candidates) {
    if (!record.createdAt) continue;
    const ms = Date.parse(record.createdAt);
    if (!Number.isFinite(ms)) continue;
    const day = formatDate(new Date(ms), zone);
    if (day > basis) return { record: null, unclear: true };
  }
  return { record: latestByStamp(candidates), unclear: false };
}

function addContribution(animal, weightKg, perHead) {
  if (animal?.isBulk === true) {
    const heads = animalHeadCount(animal);
    if (heads <= 0) return { sum: 0, count: 0 };
    return perHead
      ? { sum: weightKg * heads, count: heads }
      : { sum: weightKg, count: heads };
  }
  return { sum: weightKg, count: 1 };
}

/**
 * True when the animal's current record matches every active non-group criterion.
 * Empty species, class, status, and search mean all. A missing animal matches
 * only when every criterion is "all".
 */
export function memberMatchesCriteria(animal, criteria = {}, lookup = {}) {
  const species = asSet(criteria.species);
  const classIds = asSet(criteria.classIds);
  const statuses = asSet(criteria.statuses);
  const search = String(criteria.search || '').trim().toLowerCase();
  const classes = lookup.classes || classByIdOf(lookup.animalClasses);
  if (!animal) {
    if (species.size || classIds.size || statuses.size || search || criteria.missingWeight) return false;
    return true;
  }
  const cls = animal.classId ? classes.get(animal.classId) : null;
  if (species.size && (!cls || !species.has(cls.species))) return false;
  if (classIds.size && (!animal.classId || !classIds.has(animal.classId))) return false;
  if (statuses.size) {
    if (statuses.has('pregnancy_check')) {
      const ids = criteria.pregnancyCheckIds;
      if (!ids || !ids.has(animal.id)) return false;
    } else {
      const bred = animal.confirmedBred === true;
      const openRead = statuses.has('open') ? assessOpenAnimal(animal, cls) : null;
      const open = !!(openRead && openRead.state === 'known' && openRead.value === true);
      if (!(statuses.has('confirmed_bred') && bred) && !open) return false;
    }
  }
  if (criteria.missingWeight) {
    const today = criteria.today || '';
    if (latestWeightForAnimal(lookup.animalWeightRecords, animal.id, today)) return false;
  }
  if (search) {
    const tag = String(animal.tagNum || '').toLowerCase();
    const eid = String(animal.eid || '').toLowerCase();
    const name = String(animal.name || '').toLowerCase();
    const className = String(cls?.name || '').toLowerCase();
    if (!tag.includes(search) && !eid.includes(search) && !name.includes(search) && !className.includes(search)) {
      return false;
    }
  }
  return true;
}

export function headMismatchReason(saved, found) {
  return t('animal.pastRefresh.reasonHeads', { saved, found });
}

function reasonFor(status, saved, found) {
  if (status === 'head-mismatch') return headMismatchReason(saved, found);
  if (status === 'unclear') return t('animal.pastRefresh.reasonUnclear');
  if (status === 'no-weight') return t('animal.pastRefresh.reasonNoWeight');
  if (status === 'no-selected') return t('animal.pastRefresh.reasonNone');
  if (status === 'up-to-date') return t('animal.pastRefresh.reasonCurrent');
  return t('animal.pastRefresh.reasonUpdate');
}

function groupNameOf(groups, groupId) {
  const group = listOf(groups).find((row) => row && row.id === groupId);
  return group?.name ? String(group.name) : t('event.unnamedGroup');
}

function locationNameFn(locations) {
  const byId = new Map(listOf(locations).map((loc) => [loc?.id, loc?.name]));
  return (id) => byId.get(id) || null;
}

function savedAvgOf(gw) {
  const n = Number(gw?.avgWeightKg);
  return Number.isFinite(n) ? n : null;
}

/**
 * One closed stay under the frozen filter. Null when the stay is still open.
 * Skip order is fixed: head count, unclear kept weight, selected animal with
 * no weight, no selected animal, already up to date, will update.
 */
export function previewFilteredClosedWindow(gw, ctx = {}) {
  if (!gw || gw.dateLeft == null) return null;
  const basis = gw.dateLeft;
  const classes = classByIdOf(ctx.animalClasses);
  const animals = animalByIdOf(ctx.animals);
  const criteria = ctx.criteria || {};
  const lookup = { classes, animalClasses: ctx.animalClasses, animalWeightRecords: ctx.animalWeightRecords };
  const members = listOf(ctx.memberships).filter((row) => isMembershipLive(row, gw.groupId, basis));
  const closeAt = closeRecordedAtForWindow(gw, ctx.groupWindows);
  let foundHeads = 0;
  let selectedCount = 0;
  let selectedHeads = 0;
  let notSelectedHeads = 0;
  let unclear = false;
  let selectedMissing = false;
  let sum = 0;
  let count = 0;

  for (const membership of members) {
    const animal = animals.get(membership.animalId) || null;
    const heads = animalHeadCount(animal);
    foundHeads += heads;
    const selected = memberMatchesCriteria(animal, criteria, lookup);
    if (selected) {
      selectedCount += 1;
      selectedHeads += heads;
      const record = latestWeightForAnimal(ctx.animalWeightRecords, membership.animalId, basis);
      const hasRecord = !!(record && typeof record.weightKg === 'number' && Number.isFinite(record.weightKg));
      const fallback = classDefaultKg(animal, classes);
      if (!hasRecord && fallback == null) {
        selectedMissing = true;
        continue;
      }
      const part = hasRecord
        ? addContribution(animal, record.weightKg, false)
        : addContribution(animal, fallback, true);
      sum += part.sum;
      count += part.count;
    } else {
      notSelectedHeads += heads;
      const kept = keptWeightRecord(
        membership.animalId, basis, ctx.animalWeightRecords, closeAt, ctx.timezone,
      );
      if (kept.unclear) {
        unclear = true;
        continue;
      }
      if (kept.record) {
        const part = addContribution(animal, kept.record.weightKg, false);
        sum += part.sum;
        count += part.count;
      } else {
        const fallback = classDefaultKg(animal, classes);
        if (fallback != null) {
          const part = addContribution(animal, fallback, true);
          sum += part.sum;
          count += part.count;
        }
      }
    }
  }

  const savedHeads = Number(gw.headCount);
  const headMismatch = savedHeads !== foundHeads;
  let status = 'will-update';
  if (headMismatch) status = 'head-mismatch';
  else if (unclear) status = 'unclear';
  else if (selectedMissing) status = 'no-weight';
  else if (selectedCount === 0) status = 'no-selected';

  const savedAvgWeightKg = savedAvgOf(gw);
  let newAvgWeightKg = null;
  if (status === 'will-update') {
    if (count > 0) newAvgWeightKg = sum / count;
    else status = 'no-weight';
  }
  if (status === 'will-update' && weightsMatchOnScreen(newAvgWeightKg, savedAvgWeightKg, ctx.unitSystem)) {
    status = 'up-to-date';
  }

  const flagged = status === 'head-mismatch' || status === 'unclear' || status === 'no-weight' || status === 'no-selected';
  const savedDmiKgDay = closedWindowDmiKgDay(gw, ctx, typeof savedAvgWeightKg === 'number' ? savedAvgWeightKg : 0);
  const proposedDmiKgDay = newAvgWeightKg == null ? null : closedWindowDmiKgDay(gw, ctx, newAvgWeightKg);

  return {
    windowId: gw.id,
    eventId: gw.eventId,
    groupId: gw.groupId,
    eventLabel: eventDisplayNameFrom(gw.eventId, ctx.paddockWindows, locationNameFn(ctx.locations)),
    groupName: groupNameOf(ctx.groups, gw.groupId),
    dateJoined: gw.dateJoined,
    dateLeft: gw.dateLeft,
    headCount: gw.headCount,
    foundHeads,
    savedAvgWeightKg,
    newAvgWeightKg: flagged ? null : newAvgWeightKg,
    savedDmiKgDay,
    proposedDmiKgDay: flagged ? null : proposedDmiKgDay,
    selectedHeads,
    notSelectedHeads,
    selectedCount,
    closeRecordedAt: closeAt,
    status,
    reason: reasonFor(status, gw.headCount ?? '—', foundHeads),
    disabled: flagged,
    checkedDefault: status === 'will-update',
  };
}

/** Closed stays of the selected groups whose leave date is inside start..end. */
export function listFilteredClosedWindows({
  start, end, groupIds, groupWindows, events, ...ctx
} = {}) {
  const ids = asSet(groupIds);
  const eventIds = new Set(listOf(events).map((event) => event && event.id).filter(Boolean));
  const rows = [];
  for (const gw of listOf(groupWindows)) {
    if (!gw || gw.dateLeft == null) continue;
    if (!ids.has(gw.groupId)) continue;
    if (!eventIds.has(gw.eventId)) continue;
    if (!start || !end || gw.dateLeft < start || gw.dateLeft > end) continue;
    const preview = previewFilteredClosedWindow(gw, { ...ctx, groupWindows, events });
    if (preview) rows.push(preview);
  }
  rows.sort((a, b) => String(b.dateLeft).localeCompare(String(a.dateLeft))
    || String(a.eventLabel).localeCompare(String(b.eventLabel))
    || String(a.groupName).localeCompare(String(b.groupName))
    || String(a.dateJoined || '').localeCompare(String(b.dateJoined || '')));
  return rows;
}

/** PostgREST numeric noise only. A real later edit beyond 1e-6 kg counts as changed. */
export function weightChangedSinceRun(currentKg, writtenKg) {
  const current = Number(currentKg);
  const written = Number(writtenKg);
  if (!Number.isFinite(current) || !Number.isFinite(written)) return true;
  return Math.abs(current - written) > 1e-6;
}

export function isUuid(value) {
  return typeof value === 'string' && UUID.test(value);
}
