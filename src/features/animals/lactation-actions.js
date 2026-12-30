/**
 * @file OI-0293 / #612 Part 1 writers: Dry off and Mark weaned.
 * Each action uses one runDurableWrite and rolls back on throw.
 */
import { getAll, getById, add, update, runDurableWrite } from '../../data/store.js';
import * as CalvingEntity from '../../entities/animal-calving-record.js';
import * as AnimalEntity from '../../entities/animal.js';
import * as PeriodEntity from '../../entities/animal-lactation-period.js';
import { isCalendarDate } from '../../utils/form-values.js';
import { t } from '../../i18n/i18n.js';
import { calendarDateOf, calvingDateOf, lactationStatusOn, lotHeadCount, periodCoversDay } from '../../calcs/lactation.js';

function latestCalvingForDam(damId, { asOf = null } = {}) {
  const records = getAll('animalCalvingRecords').filter(r => r.damId === damId);
  let latest = null;
  let latestDay = null;
  for (const r of records) {
    const day = calvingDateOf(r.calvedAt);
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

function coveringLotPeriods(animalId, date) {
  return getAll('animalLactationPeriods')
    .filter(p => p.animalId === animalId && periodCoversDay(p, date))
    .sort((a, b) => {
      const ca = calendarDateOf(a.calvedOn) || '';
      const cb = calendarDateOf(b.calvedOn) || '';
      if (ca !== cb) return ca < cb ? -1 : 1;
      const sa = calendarDateOf(a.startDate) || '';
      const sb = calendarDateOf(b.startDate) || '';
      if (sa !== sb) return sa < sb ? -1 : 1;
      return String(a.id).localeCompare(String(b.id));
    });
}

function endPeriodOn(period, date) {
  return update(
    'animalLactationPeriods',
    period.id,
    { endDate: date },
    PeriodEntity.validate,
    PeriodEntity.toSupabaseShape,
    'animal_lactation_periods',
  );
}

function periodsTouchedByWean(covering, headCount) {
  const touched = [];
  let remaining = headCount;
  for (const period of covering) {
    if (remaining <= 0) break;
    touched.push(period);
    remaining -= Number(period.headCount) || 0;
  }
  return touched;
}

function assertWeanAfterStart(periods, date) {
  for (const period of periods) {
    const start = calendarDateOf(period.startDate);
    if (start && date <= start) {
      throw new Error(t('animal.lotWeanAfterStart', { date: start }));
    }
  }
}

/**
 * Lambing / kidding on a female lot: write one open period
 * (start_date = calved_on = date, end_date null). One runDurableWrite.
 */
export function startLotLactation(animalId, { date, headCount }, opts = {}) {
  const animal = getById('animals', animalId);
  if (!animal || animal.isBulk !== true || animal.sex !== 'female') {
    throw new Error(t('animal.lambingNeedsFemaleLot'));
  }
  if (!isCalendarDate(date)) throw new Error(t('manualEntry.invalidDate'));
  const cap = lotHeadCount(animal);
  const n = Number(headCount);
  if (!Number.isInteger(n) || n < 1 || n > cap) throw new Error(t('animal.lambingHeadsRange'));
  const key = opts.executionKey || durableKey(animal.operationId, 'lot-lambing', crypto.randomUUID());
  let saved;
  runDurableWrite(key, () => {
    saved = add(
      'animalLactationPeriods',
      PeriodEntity.create({
        operationId: animal.operationId,
        animalId: animal.id,
        headCount: n,
        startDate: date,
        endDate: null,
        calvedOn: date,
      }),
      PeriodEntity.validate,
      PeriodEntity.toSupabaseShape,
      'animal_lactation_periods',
    );
    return saved.id;
  });
  return saved;
}

/**
 * Wean / Dry off on a lot. `headCount` defaults to all lactating heads
 * covering `date`, oldest cohort first. All ends covering rows; a partial
 * wean ends the row and writes a remainder with the same calved_on and
 * start_date = the date. One runDurableWrite.
 */
export function weanOrDryOffLot(animalId, { date, headCount } = {}, opts = {}) {
  const animal = getById('animals', animalId);
  if (!animal || animal.isBulk !== true || animal.sex !== 'female') {
    throw new Error(t('animal.lambingNeedsFemaleLot'));
  }
  if (!isCalendarDate(date)) throw new Error(t('manualEntry.invalidDate'));
  const covering = coveringLotPeriods(animalId, date);
  const available = covering.reduce((sum, p) => sum + (Number(p.headCount) || 0), 0);
  if (!covering.length || available <= 0) throw new Error(t('animal.lotWeanNothing'));
  const n = headCount == null ? available : Number(headCount);
  if (!Number.isInteger(n) || n < 1 || n > available) throw new Error(t('animal.lotWeanHeadsRange'));
  assertWeanAfterStart(periodsTouchedByWean(covering, n), date);
  const key = opts.executionKey || durableKey(animal.operationId, 'lot-wean', crypto.randomUUID());
  let lastId = covering[0].id;
  runDurableWrite(key, () => {
    let remaining = n;
    for (const period of covering) {
      if (remaining <= 0) break;
      const heads = Number(period.headCount) || 0;
      if (remaining >= heads) {
        endPeriodOn(period, date);
        remaining -= heads;
        lastId = period.id;
        continue;
      }
      endPeriodOn(period, date);
      const leftover = PeriodEntity.create({
        operationId: period.operationId || animal.operationId,
        animalId: animal.id,
        headCount: heads - remaining,
        startDate: date,
        endDate: period.endDate || null,
        calvedOn: period.calvedOn,
      });
      const saved = add(
        'animalLactationPeriods',
        leftover,
        PeriodEntity.validate,
        PeriodEntity.toSupabaseShape,
        'animal_lactation_periods',
      );
      lastId = saved.id;
      remaining = 0;
    }
    return lastId;
  });
  return getById('animalLactationPeriods', lastId) || { id: lastId };
}
