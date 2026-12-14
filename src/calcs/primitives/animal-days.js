/**
 * @file Animal facts per group window and day (primitive ids animal.headWeight,
 * animal.bwDays, animal.au). Moved from window-helpers.js (same names,
 * signatures, behaviour and passMemo keys): who is in a group on a day, head,
 * live weight, class mix. Adds the per event-day group slices that the NPK
 * deposition loop, AUDs and Locations share.
 *
 * Live read rule (OI-0091): stored snapshot for closed windows, live recompute
 * for open windows. Membership gating: dateJoined <= now AND (dateLeft == null
 * OR dateLeft > now).
 *
 * Pure and store-free: callers pass rows and "today".
 */
import { passMemo, ref, metricsPassActive } from '../metrics-memo.js';
import { lactationStatusOn, splitLotDayMembers } from '../lactation.js';
import { addDays } from './time.js';
import {
  resolveEventCloseTime, groupPresenceFractionOnDate, applyGroupDayKeep, groupWindowsForEventDay,
} from './windows.js';

/** A membership row counts on now when it is the group's and live by dates. */
export function isMembershipLive(m, groupId, now) {
  if (m.groupId !== groupId) return false;
  if (m.dateJoined && m.dateJoined > now) return false;
  if (m.dateLeft && m.dateLeft <= now) return false;
  return true;
}

/**
 * Head represented by one animal row.
 * An individual is 1. A composite is bulkHeadCount, floored at 0.
 * A missing animal record stays 1 so older callers that lack the row do not drop a membership.
 */
export function animalHeadCount(animal) {
  if (!animal || animal.isBulk !== true) return 1;
  const n = Number(animal.bulkHeadCount);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/**
 * Head across memberships. Pass animals so composites contribute bulkHeadCount.
 * Without animals, each membership counts as 1 (pre-composite behavior).
 */
export function sumMembershipHeads(memberships, animals, pred) {
  const byId = new Map((animals || []).map(a => [a.id, a]));
  let head = 0;
  for (const m of memberships || []) {
    if (pred && !pred(m)) continue;
    head += animals ? animalHeadCount(byId.get(m.animalId)) : 1;
  }
  return head;
}

/** Calendar day of a weight row. Records store recordedAt; older rows may only have date. */
export function weightRecordDay(record) {
  const stamp = record?.recordedAt || record?.date || '';
  return String(stamp).slice(0, 10);
}

/**
 * Latest finite weight for one animal on or before now (YYYY-MM-DD).
 * Ordering uses the full recordedAt timestamp, then date. A same-day
 * timestamp is included: only the calendar day is compared with now.
 */
export function latestWeightForAnimal(records, animalId, now) {
  let best = null;
  let bestStamp = '';
  // L1: inside a metrics render pass, scan only this animal's records (same
  // order as records, so ties resolve exactly as the full scan does).
  const scan = records && metricsPassActive() ? (weightIndexOf(records).get(animalId) || []) : records;
  for (const w of scan || []) {
    if (w.animalId !== animalId) continue;
    if (typeof w.weightKg !== 'number' || !Number.isFinite(w.weightKg)) continue;
    const day = weightRecordDay(w);
    if (now && day && day > now) continue;
    const stamp = w.recordedAt || w.date || '';
    if (!best || stamp > bestStamp) {
      best = w;
      bestStamp = stamp;
    }
  }
  return best;
}

/**
 * L1: weight records grouped by animal, in their original order. One index per
 * record list per render pass (the pass is dropped on every store notify).
 */
function weightIndexOf(records) {
  return passMemo('weightIndex', String(ref(records)), () => {
    const byAnimal = new Map();
    for (const w of records) {
      const list = byAnimal.get(w.animalId);
      if (list) list.push(w);
      else byAnimal.set(w.animalId, [w]);
    }
    return byAnimal;
  });
}

export function getLiveWindowHeadCount(gw, { memberships, now, animals } = {}) {
  if (gw.dateLeft != null) return gw.headCount ?? 0;
  if (!memberships || !now) return gw.headCount ?? 0;
  const live = memberships.filter(m => isMembershipLive(m, gw.groupId, now));
  if (!animals) return live.length;
  return sumMembershipHeads(live, animals);
}

/**
 * Live average weight for a window (see computeLiveWindowAvgWeight). L1: inside
 * a metrics render pass the same inputs return the cached value.
 */
export function getLiveWindowAvgWeight(gw, opts) {
  const { memberships, animals, animalClasses, animalWeightRecords, now } = opts;
  return passMemo('liveAvgWeight', gw && metricsPassActive()
    ? ref(gw) + '|' + now + '|' + ref(memberships) + '|' + ref(animals) + '|' + ref(animalClasses) + '|' + ref(animalWeightRecords)
    : null, () => computeLiveWindowAvgWeight(gw, opts));
}

export function computeLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now }) {
  if (gw.dateLeft != null) return gw.avgWeightKg ?? 0;
  if (!memberships || !animals || !now) return gw.avgWeightKg ?? 0;

  const liveAnimalIds = memberships
    .filter(m => isMembershipLive(m, gw.groupId, now))
    .map(m => m.animalId);
  if (liveAnimalIds.length === 0) return gw.avgWeightKg ?? 0;

  const weightsByAnimal = new Map();
  if (animalWeightRecords) {
    const seen = new Set();
    for (const w of animalWeightRecords) {
      if (!w.animalId || seen.has(w.animalId)) continue;
      seen.add(w.animalId);
      const latest = latestWeightForAnimal(animalWeightRecords, w.animalId, now);
      if (latest) weightsByAnimal.set(w.animalId, latest);
    }
  }

  // OI-0130: class-default fallback tier. V2_CALCULATION_SPEC.md fallback
  // chain is live → snapshot → class default → 0; this map covers tier 3.
  const classDefaultByAnimalId = new Map();
  if (animalClasses && animals) {
    const classById = new Map(animalClasses.map(c => [c.id, c]));
    for (const id of liveAnimalIds) {
      const a = animals.find(an => an.id === id);
      const cls = a?.classId ? classById.get(a.classId) : null;
      if (cls && typeof cls.defaultWeightKg === 'number' && cls.defaultWeightKg > 0) {
        classDefaultByAnimalId.set(id, cls.defaultWeightKg);
      }
    }
  }

  const animalById = new Map(animals.map(a => [a.id, a]));
  let sum = 0;
  let count = 0;
  for (const id of liveAnimalIds) {
    const animal = animalById.get(id);
    const rec = weightsByAnimal.get(id);
    // A composite weight record is the lot total, and the class default is per head.
    if (animal?.isBulk === true) {
      const heads = animalHeadCount(animal);
      if (heads <= 0) continue;
      if (rec && typeof rec.weightKg === 'number') {
        sum += rec.weightKg;
        count += heads;
      } else if (classDefaultByAnimalId.has(id)) {
        sum += classDefaultByAnimalId.get(id) * heads;
        count += heads;
      }
      continue;
    }
    if (rec && typeof rec.weightKg === 'number') {
      sum += rec.weightKg;
      count += 1;
    } else if (classDefaultByAnimalId.has(id)) {
      sum += classDefaultByAnimalId.get(id);
      count += 1;
    }
    // else: no per-animal weight and no class default — drop from count
    // rather than pollute the average with a false zero.
  }
  if (count === 0) return gw.avgWeightKg ?? 0;
  return sum / count;
}

/** True when any live animal in an open window lacks a weight record and a class default. */
export function hasUnknownLiveWindowWeights(gw, opts) {
  if (gw.dateLeft != null) return false;
  if (!opts?.memberships || !opts?.animals || !opts?.now) return false;
  const liveAnimalIds = opts.memberships
    .filter(m => isMembershipLive(m, gw.groupId, opts.now))
    .map(m => m.animalId);
  if (!liveAnimalIds.length) return false;
  const animalById = new Map(opts.animals.map(a => [a.id, a]));
  const classes = opts.animalClasses;
  const classById = new Map(Array.isArray(classes) ? classes.map(c => [c.id, c]) : Object.entries(classes || {}).map(([id, c]) => [c.id || id, c]));
  for (const id of liveAnimalIds) {
    const rec = latestWeightForAnimal(opts.animalWeightRecords, id, opts.now);
    if (rec && typeof rec.weightKg === 'number') continue;
    const animal = animalById.get(id);
    const cls = animal?.classId ? classById.get(animal.classId) : null;
    if (cls && typeof cls.defaultWeightKg === 'number' && cls.defaultWeightKg > 0) continue;
    return true;
  }
  return false;
}

/** Class rows as an id-keyed Map, from an array or an id-keyed object. */
export function classMapOf(animalClasses) {
  if (!animalClasses) return new Map();
  if (animalClasses instanceof Map) return animalClasses;
  // L1: one Map per class list per render pass, so callers key on the same object.
  return passMemo('classMap', metricsPassActive() ? String(ref(animalClasses)) : null, () => {
    if (Array.isArray(animalClasses)) return new Map(animalClasses.map(c => [c.id, c]));
    return new Map(Object.entries(animalClasses).map(([id, c]) => [c?.id || id, c]));
  });
}

/** L1: class rows as an array, one array per class Map per render pass. */
export function classValuesOf(animalClasses) {
  const map = classMapOf(animalClasses);
  return passMemo('classValues', metricsPassActive() ? String(ref(map)) : null, () => [...map.values()]);
}

/** L1: the classes key used by the pass memo (same Map → same key). */
export function classesKey(animalClasses) {
  return animalClasses instanceof Map ? ref(animalClasses) : ref(classMapOf(animalClasses));
}

/**
 * Day whose member mix applies to dt. A closed window read on or after its
 * leave day (window totals evaluated at dateLeft) uses its last present day.
 */
export function mixDay(gw, dt) {
  if (gw.dateLeft && dt >= gw.dateLeft) {
    const last = addDays(gw.dateLeft, -1);
    return gw.dateJoined && last < gw.dateJoined ? gw.dateJoined : last;
  }
  return dt;
}

/**
 * OI-0279 / OI-0293: members of the window's group live on dt (open or
 * closed window; membership dates decide), each with heads, weight (latest
 * record on or before the day; a composite's record is the lot total; else
 * class default × heads; else null), class, and lactating. Individuals use
 * lactationStatusOn (ctx.calvingRecords). Female bulk lots are split into
 * lactating and dry members from ctx.animalLactationPeriods (Part 2); male
 * lots stay a single member and periods on them are ignored. Empty when no
 * member is live that day.
 */
export function groupDayMembers(gw, dt, ctx = {}) {
  const { memberships, animals, animalClasses, animalWeightRecords, calvingRecords } = ctx;
  if (!memberships || !animals || !gw) return [];
  return passMemo('groupDayMembers', metricsPassActive()
    ? ref(gw) + '|' + dt + '|' + ref(memberships) + '|' + ref(animals) + '|' + classesKey(animalClasses) + '|' + ref(animalWeightRecords) + '|' + ref(calvingRecords) + '|' + ref(ctx.animalLactationPeriods)
    : null, () => computeGroupDayMembers(gw, dt, ctx));
}

export function computeGroupDayMembers(gw, dt, ctx = {}) {
  const { memberships, animals, animalClasses, animalWeightRecords } = ctx;
  if (!memberships || !animals || !gw) return [];
  const day = mixDay(gw, dt);
  const byId = new Map(animals.map(a => [a.id, a]));
  const classes = classMapOf(animalClasses);
  const out = [];
  for (const m of memberships) {
    if (!isMembershipLive(m, gw.groupId, day)) continue;
    const animal = byId.get(m.animalId);
    const heads = animalHeadCount(animal);
    if (heads <= 0) continue;
    const cls = animal?.classId ? (classes.get(animal.classId) || null) : null;
    const rec = animalWeightRecords ? latestWeightForAnimal(animalWeightRecords, m.animalId, day) : null;
    let weightKg = null;
    if (rec && typeof rec.weightKg === 'number' && rec.weightKg > 0) weightKg = rec.weightKg;
    else if (cls && typeof cls.defaultWeightKg === 'number' && cls.defaultWeightKg > 0) weightKg = cls.defaultWeightKg * heads;
    if (animal?.isBulk === true && animal.sex === 'female') {
      out.push(...splitLotDayMembers({
        animal, heads, weightKg, cls, dateStr: day, periods: ctx.animalLactationPeriods,
      }));
      continue;
    }
    const lactating = animal
      ? lactationStatusOn(animal, day, { calvingRecords: ctx.calvingRecords, animals, animalClasses }).lactating
      : false;
    out.push({ animalId: m.animalId, heads, weightKg, cls, lactating });
  }
  return out;
}

/**
 * Weight-weighted mix over live members. Members with no weight are left out;
 * when members are live but none has a weight or class default, heads weight
 * the mix instead (Design ruling, OI-0279 Q3; byHeads). Null when no member
 * is live.
 */
export function weightedMix(members, valueOf) {
  if (!members.length) return null;
  const weighed = members.filter(m => m.weightKg > 0);
  const use = weighed.length ? weighed : members;
  const w = m => (weighed.length ? m.weightKg : m.heads);
  let sw = 0, sv = 0;
  for (const m of use) { sw += w(m); sv += w(m) * valueOf(m); }
  return sw > 0 ? { value: sv / sw, used: use, byHeads: !weighed.length } : null;
}

// ---------------------------------------------------------------------------
// Event-day slices, animal units
// ---------------------------------------------------------------------------

/**
 * The date head and weight are read at for a window: gw.dateLeft, else the
 * event's dateOut, else today. The only place this expression is written.
 */
export function windowBasisDate(gw, event, today) {
  return gw?.dateLeft || event?.dateOut || today;
}

/**
 * The group slices of one event on one date, in the order the NPK / AUD loops
 * have always used: one window per group (windows leaving that day included by
 * hours), head at the window-end basis (skip when not > 0), the presence
 * fraction for the day cut by the cross-event keep (skip when not > 0), then
 * the live average weight (0 when unknown). A slice with known: false is
 * returned, not dropped. The caller decides whether the day counts (event open
 * or close date) and supplies crossKeep (windows.crossEventKeepFn, built once
 * per pass).
 * ctx = { groupWindows, paddockWindows, memberships, animals, animalClasses, animalWeightRecords }.
 * @returns {Array<{ gw, groupId, eventId, date, frac, headCount, avgWeightKg, known }>}
 */
export function eventDaySlices({ event, date, today, ctx = {}, crossKeep = null, closeTime } = {}) {
  if (!event || !date) return [];
  const {
    groupWindows = [], paddockWindows = [], memberships = [], animals = [], animalClasses = [], animalWeightRecords = [],
  } = ctx;
  const isCloseDate = !!(event.dateOut && date === event.dateOut);
  const close = isCloseDate
    ? (closeTime !== undefined
      ? closeTime
      : resolveEventCloseTime(event.id, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows }))
    : undefined;
  const dayGws = groupWindowsForEventDay(groupWindows, event.id, date, isCloseDate, {
    eventDateOut: event.dateOut ?? null, eventTimeOut: event.timeOut ?? null, throughDate: today,
  });
  const slices = [];
  for (const gw of dayGws) {
    const now = windowBasisDate(gw, event, today);
    const headCount = getLiveWindowHeadCount(gw, { memberships, animals, now });
    if (!(headCount > 0)) continue;
    const raw = groupPresenceFractionOnDate(gw, date, {
      eventDateOut: event.dateOut,
      eventTimeOut: event.timeOut,
      throughDate: today,
      ...(isCloseDate ? { closeTime: close } : {}),
    });
    const frac = crossKeep ? applyGroupDayKeep(raw, crossKeep(gw, date)) : raw;
    if (!(frac > 0)) continue;
    const avg = getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now });
    const known = avg > 0;
    slices.push({ gw, groupId: gw.groupId, eventId: event.id, date, frac, headCount, avgWeightKg: known ? avg : 0, known });
  }
  return slices;
}

/** Animal units: head × average weight (kg) ÷ 453.6 (1 AU = 1000 lb). ANI-AU's registered fn. */
export function animalUnits(headCount, avgWeightKg) {
  return (headCount * avgWeightKg) / 453.6;
}

/**
 * Animal-unit days: AU × days × (1 − storedShare). ANI-AUD's registered fn.
 * OI-0343 (Tim t2396s9529): storedShare (0 to 1, default 0) is the stored-feed
 * share of the day's intake, so AUDs count only the pasture-supported share.
 * The default keeps every presence AU-days call unchanged.
 */
export function animalUnitDays(au, days, storedShare = 0) {
  return au * days * (1 - storedShare);
}
