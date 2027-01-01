/**
 * @file Lactation status (OI-0293 / #612 Part 1).
 * Individuals: derived on read from calving and weaning records (Part 1).
 * Bulk lots: dated animal_lactation_periods (Part 2, #612).
 */
import { registerCalc } from '../utils/calc-registry.js';
import { addDays } from '../utils/date-utils.js';
import { activeZone, calendarDaysBetween, localDateOf } from './primitives/time.js';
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

/** Farm-local calendar date (YYYY-MM-DD) of a date or timestamptz value (S1/S8). */
const CALENDAR_DATE_CACHE_MAX = 5000;
const calendarDateCache = new Map();
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function calendarDateOf(stamp) {
  if (stamp == null || stamp === '') return null;
  // Date objects, numbers and date-only strings stay uncached. A Date's
  // String() form is not the stamp, and withZone changes the farm zone per request.
  if (typeof stamp === 'string' && !DATE_ONLY.test(stamp)) {
    const key = `${activeZone()}\0${stamp}`;
    if (calendarDateCache.has(key)) return calendarDateCache.get(key);
    const value = calendarDateOfUncached(stamp);
    calendarDateCache.set(key, value);
    if (calendarDateCache.size > CALENDAR_DATE_CACHE_MAX) {
      calendarDateCache.clear();
      calendarDateCache.set(key, value);
    }
    return value;
  }
  return calendarDateOfUncached(stamp);
}

function calendarDateOfUncached(stamp) {
  const s = String(stamp);
  if (DATE_ONLY.test(s)) return s;
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) {
    const slice = s.slice(0, 10);
    return DATE_ONLY.test(slice) ? slice : null;
  }
  return localDateOf(ms);
}


/**
 * Calendar day of a calving timestamp (OI-0360).
 * A calvedAt stored at exactly 12:00:00.000 UTC is a date-only value, so its
 * calendar day is its UTC date in every zone, including UTC+14. Any other
 * instant keeps the farm-local calendarDateOf rule.
 */
export function calvingDateOf(stamp) {
  if (stamp == null || stamp === '') return null;
  const s = String(stamp);
  if (DATE_ONLY.test(s)) return s;
  const ms = stamp instanceof Date ? stamp.getTime() : Date.parse(s);
  if (Number.isNaN(ms)) return calendarDateOfUncached(stamp);
  const d = new Date(ms);
  if (d.getUTCHours() === 12 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0) {
    return d.toISOString().slice(0, 10);
  }
  return calendarDateOf(stamp);
}

/** Exclusive calendar-day span (same day = 0). */
export function calendarDaysSince(start, end) {
  const a = calendarDateOf(start);
  const b = calendarDateOf(end);
  if (!a || !b) return null;
  return calendarDaysBetween(a, b);
}

function asClassList(animalClasses) {
  if (!animalClasses) return [];
  if (Array.isArray(animalClasses)) return animalClasses;
  if (animalClasses instanceof Map) return [...animalClasses.values()];
  return Object.values(animalClasses).filter(Boolean);
}

export function classOf(animal, animalClasses) {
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
    const day = calvingDateOf(r.calvedAt);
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
  const cohort = mine.filter(r => calvingDateOf(r.calvedAt) === latest.day);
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
    const calvedDate = calvingDateOf(status.record.calvedAt);
    if (!calvedDate || dateStr < addDays(calvedDate, age)) continue;
    const cohort = (calvingRecords || []).filter(r => (
      r.damId === dam.id && calvingDateOf(r.calvedAt) === calvedDate && !r.stillbirth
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

/**
 * Lot head count used to cap lactating heads. Same rule as animalHeadCount
 * for a bulk animal; 0 when the row is not a bulk lot.
 */
export function lotHeadCount(animal) {
  if (!animal || animal.isBulk !== true) return 0;
  const n = Number(animal.bulkHeadCount);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/** A period covers day d when start_date ≤ d < end_date (or end_date is null). */
export function periodCoversDay(period, dateStr) {
  const start = calendarDateOf(period?.startDate);
  if (!start || !dateStr || start > dateStr) return false;
  const end = calendarDateOf(period?.endDate);
  if (end && dateStr >= end) return false;
  return true;
}

/**
 * Lactating heads of a bulk lot on day d: the sum of covering period
 * head_count, capped at today's lot head count. Male lots and non-bulk
 * animals are 0 (periods on a male lot are ignored).
 */
export function lactatingHeadsOnLot(animal, dateStr, periods = []) {
  if (!animal || animal.isBulk !== true || animal.sex !== 'female' || !dateStr) return 0;
  const cap = lotHeadCount(animal);
  if (cap <= 0) return 0;
  let sum = 0;
  for (const p of periods || []) {
    if (p.animalId !== animal.id) continue;
    if (!periodCoversDay(p, dateStr)) continue;
    const n = Number(p.headCount);
    if (Number.isInteger(n) && n > 0) sum += n;
  }
  return Math.min(sum, cap);
}

/**
 * Two-member (or one-member) split of a lot for groupDayMembers.
 * Total heads and weight are unchanged. Zero-head members are skipped.
 */
export function splitLotDayMembers({ animal, heads, weightKg, cls, dateStr, periods }) {
  const L = lactatingHeadsOnLot(animal, dateStr, periods);
  const H = heads;
  const members = [];
  const weightFor = (h) => {
    if (weightKg == null || !(H > 0)) return weightKg;
    return weightKg * (h / H);
  };
  if (L > 0) members.push({ animalId: animal.id, heads: L, weightKg: weightFor(L), cls, lactating: true });
  if (H - L > 0) members.push({ animalId: animal.id, heads: H - L, weightKg: weightFor(H - L), cls, lactating: false });
  return members;
}

/**
 * Female bulk lots with an open period whose calved_on + weaning age ≤ today.
 * Dairy lots are skipped (same threshold rule as individuals).
 */
export function overdueWeaningLots(dateStr, ctx = {}) {
  const { animals, animalLactationPeriods } = ctx;
  if (!animals || !dateStr) return [];
  const rows = [];
  for (const lot of animals) {
    if (lot.isBulk !== true || lot.sex !== 'female') continue;
    const species = classOf(lot, ctx.animalClasses)?.species;
    if (species === 'dairy_cattle') continue;
    const open = (animalLactationPeriods || []).filter(p => p.animalId === lot.id && periodCoversDay(p, dateStr));
    if (!open.length) continue;
    const oldest = [...open].sort((a, b) => {
      const ca = calendarDateOf(a.calvedOn) || '';
      const cb = calendarDateOf(b.calvedOn) || '';
      if (ca !== cb) return ca < cb ? -1 : 1;
      const sa = calendarDateOf(a.startDate) || '';
      const sb = calendarDateOf(b.startDate) || '';
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    })[0];
    const calvedOn = calendarDateOf(oldest.calvedOn);
    const age = offspringWeaningAgeDays({ calfId: null }, lot, ctx);
    if (age == null || !calvedOn || dateStr < addDays(calvedOn, age)) continue;
    rows.push({
      kind: 'lot',
      dam: lot,
      lot,
      record: oldest,
      calvedDate: calvedOn,
      daysSince: calendarDaysSince(calvedOn, dateStr),
      weaningAgeDays: age,
      species: species || null,
      lactatingHeads: lactatingHeadsOnLot(lot, dateStr, animalLactationPeriods),
      totalHeads: lotHeadCount(lot),
      offspring: [],
    });
  }
  return rows;
}

registerCalc({
  name: 'ANI-LAC',
  primitives: ['time.calendar'],
  aliases: ['Lactation status'],
  title: 'Dry / Lactating Status',
  category: 'animal',
  description: 'Derived dry or lactating status of one animal on a day, from calving and weaning records',
  formula: 'lactating from latest calved_at ≤ day until dried_off_date, or (non-dairy) until all same-day offspring are weaned; stillbirth starts dairy only; a departed calf does not end it (Q-A1 A)',
  source: 'GTHO rule',
  ruling: 'session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md',
  specRef: 'V2_CALCULATION_SPEC.md §4.4',
  screens: ['animals', 'feed'],
  connector: { tools: ['group_metrics'] },
  notes: 'MCP list and get on animals also return derived lactating and lactating_heads (OI-0367). Compute-on-read. Nothing stored. Status comes from lactationStatusOn. Blank class lactating % falls back to the dry %. Forecast days use the same function (no auto end at weaning age; no expected-calving forecast).',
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
