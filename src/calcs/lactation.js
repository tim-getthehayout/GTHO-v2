/**
 * @file Lactation status (OI-0293 / #612 Part 1).
 * Derived on read from calving and weaning records. Nothing is stored.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { addDays } from '../utils/date-utils.js';
import { passMemo, ref, metricsPassActive } from './metrics-memo.js';

/**
 * Q-A1 default A (pending Tim): a sold, culled or dead calf does not end
 * its dam's lactation. Set to true for option B (count as weaned on the
 * day the calf left). A change here is the small R4 switch the brief names.
 */
export const DEPARTED_OFFSPRING_COUNTS_AS_WEANED = false;

const OFFSPRING_ROLE_BY_SPECIES = {
  beef_cattle: 'calf',
  dairy_cattle: 'calf',
  sheep: 'lamb',
  goat: 'kid',
};

const DRY = Object.freeze({ lactating: false, since: null, record: null });

/** Local calendar date (YYYY-MM-DD) of a date or timestamptz value. */
export function calendarDateOf(stamp) {
  if (stamp == null || stamp === '') return null;
  const s = String(stamp);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    const slice = s.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(slice) ? slice : null;
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Exclusive calendar-day span (same day = 0). */
export function calendarDaysSince(start, end) {
  const a = calendarDateOf(start);
  const b = calendarDateOf(end);
  if (!a || !b) return null;
  const ms = new Date(`${b}T00:00:00`).getTime() - new Date(`${a}T00:00:00`).getTime();
  return Math.round(ms / 86_400_000);
}

function asClassList(animalClasses) {
  if (!animalClasses) return [];
  if (Array.isArray(animalClasses)) return animalClasses;
  if (animalClasses instanceof Map) return [...animalClasses.values()];
  return Object.values(animalClasses).filter(Boolean);
}

function classOf(animal, animalClasses) {
  if (!animal?.classId || !animalClasses) return null;
  if (animalClasses instanceof Map) return animalClasses.get(animal.classId) || null;
  if (Array.isArray(animalClasses)) return animalClasses.find(c => c.id === animal.classId) || null;
  return animalClasses[animal.classId] || asClassList(animalClasses).find(c => c?.id === animal.classId) || null;
}

function animalById(animals, id) {
  if (!id || !animals) return null;
  if (animals instanceof Map) return animals.get(id) || null;
  return animals.find(a => a.id === id) || null;
}

function recordsByDam(calvingRecords) {
  const map = new Map();
  for (const r of calvingRecords || []) {
    if (!r?.damId) continue;
    const list = map.get(r.damId);
    if (list) list.push(r);
    else map.set(r.damId, [r]);
  }
  return map;
}

function memoizedRecordsByDam(calvingRecords) {
  return passMemo('lactationRecordsByDam', metricsPassActive() ? String(ref(calvingRecords)) : null, () => recordsByDam(calvingRecords));
}

function isDeparted(animal) {
  if (!animal) return false;
  if (animal.active === false) return true;
  if (animal.cullDate) return true;
  return false;
}

function departedDay(animal) {
  return calendarDateOf(animal.cullDate) || calendarDateOf(animal.updatedAt);
}

function offspringWeanDay(record, ctx) {
  const calf = animalById(ctx.animals, record.calfId);
  if (DEPARTED_OFFSPRING_COUNTS_AS_WEANED && isDeparted(calf)) {
    return departedDay(calf);
  }
  if (!calf || calf.weaned !== true) return null;
  return calendarDateOf(calf.weanedDate) || calendarDateOf(calf.updatedAt);
}

/** Latest wean day when every (live) record of the cohort is weaned; else null. */
function cohortWeanDay(records, ctx) {
  const live = records.filter(r => !r.stillbirth);
  const use = live.length ? live : records;
  let last = null;
  for (const r of use) {
    const day = offspringWeanDay(r, ctx);
    if (!day) return null;
    if (!last || day > last) last = day;
  }
  return last;
}

function latestCalvingOnOrBefore(records, dateStr) {
  let latest = null;
  let latestDay = null;
  for (const r of records) {
    const day = calendarDateOf(r.calvedAt);
    if (!day || day > dateStr) continue;
    if (
      !latest
      || day > latestDay
      || (day === latestDay && String(r.calvedAt || '') > String(latest.calvedAt || ''))
    ) {
      latest = r;
      latestDay = day;
    }
  }
  return latest ? { record: latest, day: latestDay } : null;
}

/**
 * Derived dry / lactating status of one animal on a local calendar day.
 * @param {object|null} animal
 * @param {string} dateStr YYYY-MM-DD
 * @param {{ calvingRecords?: object[], animals?: object[], animalClasses?: object }} [ctx]
 * @returns {{ lactating: boolean, since: string|null, record: object|null }}
 */
export function lactationStatusOn(animal, dateStr, ctx = {}) {
  if (!animal || animal.isBulk === true || animal.sex !== 'female' || !dateStr) return DRY;
  const records = ctx.calvingRecords;
  if (!records || records.length === 0) return DRY;

  const byDam = memoizedRecordsByDam(records);
  const mine = byDam.get(animal.id) || [];
  if (!mine.length) return DRY;

  const key = metricsPassActive()
    ? `${animal.id}|${dateStr}|${ref(records)}|${ref(ctx.animals)}|${ref(ctx.animalClasses)}`
    : null;
  return passMemo('lactationStatusOn', key, () => computeLactationStatusOn(animal, dateStr, ctx, mine));
}

function computeLactationStatusOn(animal, dateStr, ctx, mine) {
  const latest = latestCalvingOnOrBefore(mine, dateStr);
  if (!latest) return DRY;

  const species = classOf(animal, ctx.animalClasses)?.species;
  const isDairy = species === 'dairy_cattle';
  const cohort = mine.filter(r => calendarDateOf(r.calvedAt) === latest.day);
  const hasLiveBirth = cohort.some(r => !r.stillbirth);

  // R3: a stillbirth starts lactation for dairy only. The latest day decides.
  if (!isDairy && !hasLiveBirth) return DRY;

  const dryOff = calendarDateOf(latest.record.driedOffDate)
    || cohort.map(r => calendarDateOf(r.driedOffDate)).filter(Boolean).sort()[0]
    || null;
  if (dryOff && dateStr >= dryOff) return DRY;

  // Dairy: weaning a calf never ends lactation. Only dry-off does.
  if (!isDairy) {
    const weanDay = cohortWeanDay(cohort, ctx);
    if (weanDay && dateStr >= weanDay) return DRY;
  }

  return { lactating: true, since: latest.day, record: latest.record };
}

/**
 * Weaning-age threshold (days) for the overdue reminder. Null means no
 * reminder (class has no weaning_age_days). Uses the calf's own class when
 * it is still in the offspring role, else the species' offspring-role class
 * in the same operation.
 */
export function offspringWeaningAgeDays(record, dam, ctx = {}) {
  const species = classOf(dam, ctx.animalClasses)?.species;
  const role = OFFSPRING_ROLE_BY_SPECIES[species];
  if (!role) return null;
  const calf = animalById(ctx.animals, record?.calfId);
  const calfCls = calf ? classOf(calf, ctx.animalClasses) : null;
  let cls = (calfCls && calfCls.role === role) ? calfCls : null;
  if (!cls) {
    const opId = dam?.operationId;
    cls = asClassList(ctx.animalClasses).find(c => (
      c.species === species
      && c.role === role
      && (!opId || !c.operationId || c.operationId === opId)
    )) || null;
  }
  const days = Number(cls?.weaningAgeDays);
  if (cls?.weaningAgeDays == null || !Number.isFinite(days) || days <= 0) return null;
  return days;
}

/**
 * Non-dairy dams that are lactating today, have no dry-off on the latest
 * record, and are at or past the offspring-class weaning age.
 * @returns {Array<{ dam: object, record: object, calvedDate: string, daysSince: number, weaningAgeDays: number, species: string|null, offspring: object[] }>}
 */
export function overdueWeaningDams(dateStr, ctx = {}) {
  const { calvingRecords, animals } = ctx;
  if (!animals || !calvingRecords || !dateStr) return [];
  const rows = [];
  for (const dam of animals) {
    if (dam.isBulk === true || dam.sex !== 'female') continue;
    const species = classOf(dam, ctx.animalClasses)?.species;
    if (species === 'dairy_cattle') continue;
    const status = lactationStatusOn(dam, dateStr, ctx);
    if (!status.lactating || !status.record) continue;
    if (status.record.driedOffDate) continue;
    const age = offspringWeaningAgeDays(status.record, dam, ctx);
    if (age == null) continue;
    const calvedDate = calendarDateOf(status.record.calvedAt);
    if (!calvedDate || dateStr < addDays(calvedDate, age)) continue;
    const cohort = (calvingRecords || []).filter(r => (
      r.damId === dam.id && calendarDateOf(r.calvedAt) === calvedDate && !r.stillbirth
    ));
    const offspring = cohort.map(r => {
      const calf = animalById(animals, r.calfId);
      return {
        record: r,
        calf,
        calfId: r.calfId || null,
        gone: !r.calfId || isDeparted(calf),
      };
    });
    rows.push({
      dam,
      record: status.record,
      calvedDate,
      daysSince: calendarDaysSince(calvedDate, dateStr),
      weaningAgeDays: age,
      species: species || null,
      offspring,
    });
  }
  return rows;
}

registerCalc({
  name: 'Lactation status',
  category: 'animal',
  description: 'Derived dry or lactating status of one animal on a day, from calving and weaning records',
  formula: 'lactating from latest calved_at ≤ day until dried_off_date, or (non-dairy) until all same-day offspring are weaned; stillbirth starts dairy only; a departed calf does not end it (Q-A1 A)',
  source: 'V2_CALCULATION_SPEC.md §4.2 DMI-2; session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md',
  notes: 'Compute-on-read. Nothing stored. Status comes from lactationStatusOn. Blank class lactating % falls back to the dry %. Forecast days use the same function (no auto end at weaning age; no expected-calving forecast).',
  inputs: [
    { name: 'animal', type: 'object', unit: 'animals row' },
    { name: 'dateStr', type: 'string', unit: 'YYYY-MM-DD' },
    { name: 'ctx', type: 'object', unit: '{ calvingRecords, animals, animalClasses }' },
  ],
  output: { type: 'object', shape: '{ lactating, since, record }', unit: 'status' },
  example: {
    inputs: {
      animal: { id: 'cow-1', sex: 'female', classId: 'c-cow', isBulk: false },
      dateStr: '2026-06-01',
      ctx: {
        calvingRecords: [{ id: 'cr-1', damId: 'cow-1', calfId: 'calf-1', calvedAt: '2026-05-01T12:00:00.000Z', stillbirth: false, driedOffDate: null }],
        animals: [
          { id: 'cow-1', sex: 'female', classId: 'c-cow', isBulk: false },
          { id: 'calf-1', weaned: false },
        ],
        animalClasses: [{ id: 'c-cow', species: 'beef_cattle', role: 'cow' }],
      },
    },
    output: { lactating: true, since: '2026-05-01' },
  },
  fn({ animal, dateStr, ctx }) {
    return lactationStatusOn(animal, dateStr, ctx);
  },
});
