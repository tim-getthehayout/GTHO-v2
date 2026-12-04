/**
 * @file OI-0293 / #612 Part 1 writers: Dry off and Mark weaned.
 * Each action uses one runDurableWrite and rolls back on throw.
 */
import { getAll, getById, update, runDurableWrite } from '../../data/store.js';
import * as CalvingEntity from '../../entities/animal-calving-record.js';
import * as AnimalEntity from '../../entities/animal.js';
import { isCalendarDate } from '../../utils/form-values.js';
import { t } from '../../i18n/i18n.js';
import { calendarDateOf, lactationStatusOn } from '../../calcs/lactation.js';

function latestCalvingForDam(damId, { asOf = null } = {}) {
  const records = getAll('animalCalvingRecords').filter(r => r.damId === damId);
  let latest = null;
  let latestDay = null;
  for (const r of records) {
    const day = calendarDateOf(r.calvedAt);
    if (!day || (asOf && day > asOf)) continue;
    if (!latest || day > latestDay || (day === latestDay && String(r.calvedAt || '') > String(latest.calvedAt || ''))) {
      latest = r;
      latestDay = day;
    }
  }
  return latest ? { record: latest, day: latestDay } : null;
}

function durableKey(operationId, kind, id) {
  return JSON.stringify([operationId, kind, id, 1]);
}

/**
 * Write `dried_off_date` on the dam's latest calving record (or clear it).
 * @param {string} damId
 * @param {string|null} date YYYY-MM-DD, or null to clear and resume lactating
 * @param {{ executionKey?: string }} [opts]
 * @returns {object} the updated calving record (runDurableWrite receipt's saved id path returns the record)
 */
export function setDryOffDate(damId, date, opts = {}) {
  const dam = getById('animals', damId);
  if (!dam) throw new Error(t('animal.dryOffMissingDam'));
  if (date != null && !isCalendarDate(date)) throw new Error(t('manualEntry.invalidDate'));

  const latest = latestCalvingForDam(damId);
  if (!latest) throw new Error(t('animal.dryOffNeedCalving'));
  if (date != null && date < latest.day) throw new Error(t('animal.dryOffBeforeCalving'));

  const operationId = dam.operationId || latest.record.operationId;
  const key = opts.executionKey || durableKey(operationId, 'dry-off', crypto.randomUUID());
  let updated;
  runDurableWrite(key, () => {
    updated = update(
      'animalCalvingRecords',
      latest.record.id,
      { driedOffDate: date || null },
      CalvingEntity.validate,
      CalvingEntity.toSupabaseShape,
      'animal_calving_records',
    );
    return updated.id;
  });
  return updated;
}

/**
 * Mark one offspring weaned on `date`.
 * @param {string} calfId
 * @param {string} date YYYY-MM-DD
 * @param {{ executionKey?: string }} [opts]
 */
export function markOffspringWeaned(calfId, date, opts = {}) {
  if (!calfId) throw new Error(t('animal.weanNeedsCalf'));
  if (!isCalendarDate(date)) throw new Error(t('manualEntry.invalidDate'));
  const calf = getById('animals', calfId);
  if (!calf) throw new Error(t('animal.weanNeedsCalf'));
  const key = opts.executionKey || durableKey(calf.operationId, 'mark-weaned', crypto.randomUUID());
  let updated;
  runDurableWrite(key, () => {
    updated = update(
      'animals',
      calfId,
      { weaned: true, weanedDate: date },
      AnimalEntity.validate,
      AnimalEntity.toSupabaseShape,
      'animals',
    );
    return updated.id;
  });
  return updated;
}

/**
 * Mark every listed calf weaned on `date` in one durable write.
 * Rows without a calf id are skipped.
 * @param {string[]} calfIds
 * @param {string} date
 * @param {{ executionKey?: string }} [opts]
 */
export function markAllOffspringWeaned(calfIds, date, opts = {}) {
  if (!isCalendarDate(date)) throw new Error(t('manualEntry.invalidDate'));
  const ids = [...new Set((calfIds || []).filter(Boolean))];
  const calves = ids.map(id => getById('animals', id)).filter(Boolean);
  if (!calves.length) throw new Error(t('animal.weanNeedsCalf'));
  const operationId = calves[0].operationId;
  const key = opts.executionKey || durableKey(operationId, 'mark-all-weaned', crypto.randomUUID());
  let lastId = null;
  runDurableWrite(key, () => {
    for (const calf of calves) {
      lastId = update(
        'animals',
        calf.id,
        { weaned: true, weanedDate: date },
        AnimalEntity.validate,
        AnimalEntity.toSupabaseShape,
        'animals',
      ).id;
    }
    return lastId;
  });
  return calves.map(c => getById('animals', c.id));
}

/** Latest calving for a dam, for the Dry off sheet. */
export function latestCalvingRecord(damId, asOf = null) {
  return latestCalvingForDam(damId, { asOf })?.record || null;
}

/** True when the Dry off button should show (lactating today, or a dry-off to change). */
export function canShowDryOff(animal, dateStr, ctx) {
  if (!animal || animal.isBulk === true || animal.sex !== 'female') return false;
  const latest = latestCalvingForDam(animal.id, { asOf: dateStr });
  if (!latest) return false;
  if (latest.record.driedOffDate) return true;
  return lactationStatusOn(animal, dateStr, ctx).lactating;
}
