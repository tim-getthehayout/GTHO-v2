/**
 * @file Live read helpers for event_group_window — OI-0091.
 *
 * Rule: stored snapshot for closed windows, live recompute for open windows.
 * When an event_group_window has `dateLeft == null`, calc/render paths must
 * read through these helpers rather than the window's `headCount` /
 * `avgWeightKg` fields, which are authoritative only for closed windows.
 *
 * Membership gating (per session brief "Known traps"):
 *   dateJoined <= now  AND  (dateLeft == null OR dateLeft > now)
 * Inclusive lower bound, exclusive upper bound — a cull on 2026-04-15
 * closes the old window at 2026-04-15 and opens a new one on 2026-04-15;
 * the new window's live count excludes the animal that left that day.
 *
 * Pure functions, no store deps. Caller threads memberships / animals /
 * animalWeightRecords + `now`.
 */

import { passMemo, ref, metricsPassActive } from './metrics-memo.js';
import {
  isMembershipLive, animalHeadCount, latestWeightForAnimal, getLiveWindowHeadCount, getLiveWindowAvgWeight,
  groupDayMembers, weightedMix, classMapOf, classValuesOf, classesKey,
} from './primitives/animal-days.js';
import { DEFAULT_DMI_PCT, classDmiPctFor } from './primitives/rates.js';

// Animal facts and rates live in primitives/animal-days.js and primitives/rates.js;
// re-exported here for the many callers that read them from this module.
export {
  animalHeadCount, latestWeightForAnimal, getLiveWindowHeadCount, getLiveWindowAvgWeight,
} from './primitives/animal-days.js';
export { groupDayExcretionRates } from './primitives/rates.js';
import { localDayBounds } from './primitives/time.js';
import { resolveEventCloseTime, groupPresenceSpanOnDate, groupDayKeepByHours } from './primitives/windows.js';

/**
 * Yes on the composite-reduce prompt.
 * Head drops by the number of individuals added, floored at 0.
 * Weight drops by that same share of the composite's latest total weight, floored at 0.
 * No weight on file leaves weightKgAfter null (nothing to subtract).
 */
export function reduceCompositeTotals({ headBefore, weightKg, headsToRemove }) {
  const before = Math.max(0, Math.floor(Number(headBefore) || 0));
  const remove = Math.max(0, Math.floor(Number(headsToRemove) || 0));
  const applied = Math.min(remove, before);
  const headAfter = Math.max(0, before - remove);
  if (typeof weightKg !== 'number' || !Number.isFinite(weightKg)) {
    return { headAfter, weightKgAfter: null };
  }
  if (before <= 0 || applied <= 0) return { headAfter, weightKgAfter: Math.max(0, weightKg) };
  return { headAfter, weightKgAfter: Math.max(0, weightKg - (weightKg * applied / before)) };
}

/**
 * OI-0095 helper: return the single currently-open event_paddock_window for
 * a (locationId, eventId) pair, or null. Used by calcs/renders that need
 * "what area_pct is in force right now" without scanning every window.
 *
 * Pure — requires the `paddockWindows` array to be passed in. Callers threading
 * through fresh store state (e.g., dashboard/index.js, locations/index.js)
 * should `getAll('eventPaddockWindows')` and pass that array.
 *
 * @param {string} locationId
 * @param {string} eventId
 * @param {Array} paddockWindows
 * @returns {object|null}
 */
export function getOpenPwForLocation(locationId, eventId, paddockWindows) {
  if (!locationId || !eventId || !paddockWindows) return null;
  return paddockWindows.find(
    pw => pw.locationId === locationId && pw.eventId === eventId && !pw.dateClosed,
  ) || null;
}

// The one-window-per-group rules live in primitives/windows.js (brief §4).
export {
  resetWarnedDuplicateGroupDays, compareGroupWindowDemandPreference, dedupeGroupWindowsForEventDay,
  groupWindowKeepFractions, crossEventGroupDayKeep, applyGroupDayKeep,
} from './primitives/windows.js';

/**
 * Part B (rulings 2-4, 11): the span of one group window that counts toward
 * demand on dt, from the one presence span function (groupPresenceSpanOnDate,
 * also used by the NPK / AUD loops). With an event: nothing before its dateIn
 * or after its dateOut; on the close date the S6 close (event timeOut, latest
 * group timeLeft, latest paddock timeClosed, noon), cut to the window's own
 * earlier timed timeLeft. Open windows run to the end of through (default dt).
 * clip { startMs, endMs } cuts it to an event-present interval (DMI-8, F1).
 */
export function groupDemandSpanOnDate(gw, dt, { event = null, paddockWindows = [], groupWindows = [], through = null, clip = null } = {}) {
  if (!gw || !dt) return null;
  if (event) {
    if (!event.dateIn || event.dateIn > dt) return null;
    if (event.dateOut && dt > event.dateOut) return null;
  }
  const isClose = !!(event?.dateOut && dt === event.dateOut);
  const span = groupPresenceSpanOnDate(gw, dt, {
    eventDateOut: event?.dateOut ?? null,
    eventTimeOut: event?.timeOut ?? null,
    throughDate: through || dt,
    ...(isClose ? {
      closeTime: resolveEventCloseTime(event.id ?? null, event.dateOut, event.timeOut ?? null, { paddockWindows, groupWindows }),
    } : {}),
  });
  if (!span) return null;
  const startMs = clip && Number.isFinite(clip.startMs) ? Math.max(span.startMs, clip.startMs) : span.startMs;
  const endMs = clip && Number.isFinite(clip.endMs) ? Math.min(span.endMs, clip.endMs) : span.endMs;
  return endMs > startMs ? { startMs, endMs } : null;
}

/**
 * Farm-wide filter for daily demand: the group windows that count on dt and
 * their spans. A window counts only if its event exists, dt is inside the
 * event's dates and the window overlaps dt by more than 0 h (S7; a leave day
 * counts to the leave instant, the close day to the S6 close). A group counts
 * once per instant (groupDayKeepByHours, ruling 4): keep gives each window's
 * kept share of its span. events is an array or an id-keyed map; groups
 * (optional) supplies names for the overlap warning.
 * @returns {{ windows: object[], duplicates: number, keep: Map, spans: Map }}
 */
export function farmDemandWindowsOn(dt, { groupWindows, events, groups, paddockWindows = [], through = null, clip = null } = {}) {
  const eventById = Array.isArray(events) ? new Map(events.map(e => [e.id, e])) : new Map(Object.entries(events || {}));
  const spans = new Map();
  for (const gw of groupWindows || []) {
    const event = eventById.get(gw.eventId);
    if (!event) continue;
    const span = groupDemandSpanOnDate(gw, dt, { event, paddockWindows, groupWindows, through, clip });
    if (span) spans.set(gw, span);
  }
  const candidates = [...spans.keys()];
  const keep = groupDayKeepByHours(candidates, dt, gw => spans.get(gw), { groups });
  const windows = candidates.filter(gw => (keep.get(gw) ?? 1) > 0);
  return { windows, duplicates: candidates.length - windows.length, keep, spans };
}

/**
 * Members live on `dt` by class species: heads, and live weight (latest weight
 * record on or before `dt`, else class default × heads, as the average-weight
 * helper). Works for closed windows too (membership dates decide). Null when
 * no member is live that day.
 */
function liveSpeciesMix(gw, dt, opts) {
  const { memberships, animals, animalClasses, animalWeightRecords } = opts;
  if (!memberships || !animals) return null;
  return passMemo('liveSpeciesMix', metricsPassActive()
    ? `${ref(gw)}|${dt}|${ref(memberships)}|${ref(animals)}|${ref(animalClasses)}|${ref(animalWeightRecords)}`
    : null, () => computeLiveSpeciesMix(gw, dt, opts));
}

function computeLiveSpeciesMix(gw, dt, { memberships, animals, animalClasses, animalWeightRecords }) {
  const byId = new Map(animals.map(a => [a.id, a]));
  const heads = new Map(), weights = new Map();
  for (const m of memberships) {
    if (!isMembershipLive(m, gw.groupId, dt)) continue;
    const animal = byId.get(m.animalId);
    const cls = animal?.classId && animalClasses ? animalClasses[animal.classId] : null;
    const species = cls?.species ?? null;
    const n = animalHeadCount(animal);
    heads.set(species, (heads.get(species) ?? 0) + n);
    const rec = animalWeightRecords ? latestWeightForAnimal(animalWeightRecords, m.animalId, dt) : null;
    const kg = rec && typeof rec.weightKg === 'number' ? rec.weightKg
      : (cls && typeof cls.defaultWeightKg === 'number' && cls.defaultWeightKg > 0 ? cls.defaultWeightKg * n : 0);
    weights.set(species, (weights.get(species) ?? 0) + kg);
  }
  return heads.size ? { heads, weights } : null;
}

/**
 * OI-0279 — the one place DMI% is decided for a group on a day.
 * Effective DMI% = Σ(wᵢ × pctᵢ) ÷ Σwᵢ over members live on `dt` (wᵢ = live
 * weight, see groupDayMembers; class rate via classDmiPct). No live member
 * → W0: 2.5%. Demand kg = head × avg weight × effective % / 100, where head
 * and avg follow the live/snapshot rule (pass `head` / `avgWeightKg` to reuse
 * values the caller already has). Lactating members use classDmiPctFor
 * (OI-0293); a blank lactating % falls back to the dry % and is counted
 * in `noLactRateHeads`.
 * Returns { kg, dmiPct, basis, fallbacks, head, avgWeightKg } with basis
 * 'members' | 'members+default' | 'window-default' and fallbacks
 * { noClassHeads, noRateHeads, seedHeads, byHeadsHeads, noLactRateHeads }
 * counted over the members in the mix (byHeadsHeads: no member had a weight,
 * so heads weighted the mix — still 'members+default').
 */
export function groupDayDmi(gw, dt, ctx = {}) {
  return passMemo('groupDayDmi', gw && metricsPassActive()
    ? `${ref(gw)}|${dt}|${ref(ctx.memberships)}|${ref(ctx.animals)}|${classesKey(ctx.animalClasses)}|${ref(ctx.animalWeightRecords)}|${ref(ctx.calvingRecords)}|${ref(ctx.animalLactationPeriods)}|${ctx.head}|${ctx.avgWeightKg}`
    : null, () => computeGroupDayDmi(gw, dt, ctx));
}

function computeGroupDayDmi(gw, dt, ctx = {}) {
  const { memberships, animals, animalWeightRecords } = ctx;
  const head = ctx.head != null ? ctx.head
    : (memberships ? getLiveWindowHeadCount(gw, { memberships, animals, now: dt }) : (gw.headCount ?? 0));
  const avgWeightKg = ctx.avgWeightKg != null ? ctx.avgWeightKg
    : (memberships
      ? getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses: classValuesOf(ctx.animalClasses), animalWeightRecords, now: dt })
      : (gw.avgWeightKg ?? 0));
  const members = groupDayMembers(gw, dt, ctx);
  const fallbacks = { noClassHeads: 0, noRateHeads: 0, seedHeads: 0, byHeadsHeads: 0, noLactRateHeads: 0 };
  const pctOf = new Map(members.map(m => [m, classDmiPctFor(m.cls, m.lactating)]));
  const mix = weightedMix(members, m => pctOf.get(m).pct);
  let dmiPct = DEFAULT_DMI_PCT;
  let basis = 'window-default';
  if (mix) {
    dmiPct = mix.value;
    for (const m of mix.used) {
      const src = pctOf.get(m).source;
      if (src === 'no-class') fallbacks.noClassHeads += m.heads;
      else if (src === 'no-rate') fallbacks.noRateHeads += m.heads;
      else if (src === 'seed') fallbacks.seedHeads += m.heads;
      if (pctOf.get(m).noLactRate) fallbacks.noLactRateHeads += m.heads;
      if (mix.byHeads) fallbacks.byHeadsHeads += m.heads;
    }
    basis = fallbacks.noClassHeads || fallbacks.noRateHeads || fallbacks.seedHeads || fallbacks.byHeadsHeads || fallbacks.noLactRateHeads
      ? 'members+default' : 'members';
  }
  return { kg: (head || 0) * (avgWeightKg || 0) * (dmiPct / 100), dmiPct, basis, fallbacks, head, avgWeightKg };
}

/**
 * OI-0279 tooltip note for fallbacks across groupDayDmi results or demand
 * rows, e.g. "2 head at default 2.5% (no class)". Rows that carry the same
 * `groupWindow` (one per day) count once, at their largest head. Null when
 * every result is on class rates.
 */
export function dmiBasisNote(results) {
  const list = (Array.isArray(results) ? results : [results]).filter(Boolean);
  const byKey = new Map();
  list.forEach((r, i) => {
    const key = r.groupWindow?.id ?? `#${i}`;
    const cur = byKey.get(key) || { noClass: 0, noRate: 0, seed: 0, byHeads: 0, noLactRate: 0, w0: false };
    if (r.basis === 'window-default') cur.w0 = cur.w0 || r.head > 0;
    else {
      cur.noClass = Math.max(cur.noClass, r.fallbacks?.noClassHeads || 0);
      cur.noRate = Math.max(cur.noRate, r.fallbacks?.noRateHeads || 0);
      cur.seed = Math.max(cur.seed, r.fallbacks?.seedHeads || 0);
      cur.byHeads = Math.max(cur.byHeads, r.fallbacks?.byHeadsHeads || 0);
      cur.noLactRate = Math.max(cur.noLactRate, r.fallbacks?.noLactRateHeads || 0);
    }
    byKey.set(key, cur);
  });
  let noClass = 0, noRate = 0, seed = 0, byHeads = 0, noLactRate = 0, w0 = 0;
  for (const v of byKey.values()) {
    noClass += v.noClass; noRate += v.noRate; seed += v.seed; byHeads += v.byHeads; noLactRate += v.noLactRate; if (v.w0) w0 += 1;
  }
  const parts = [];
  if (noClass) parts.push(`${noClass} head at default ${DEFAULT_DMI_PCT}% (no class)`);
  if (noRate) parts.push(`${noRate} head at default ${DEFAULT_DMI_PCT}% (class has no DMI %)`);
  if (seed) parts.push(`${seed} head at standard class DMI % (class has no DMI %)`);
  if (byHeads) parts.push(`${byHeads} head weighted by head (no weights)`);
  if (noLactRate) parts.push(`${noLactRate} lactating head at the dry % (class has no lactating %)`);
  if (w0) parts.push(`${w0} group window${w0 === 1 ? '' : 's'} at default ${DEFAULT_DMI_PCT}% (no members that day)`);
  return parts.length ? parts.join('; ') : null;
}

/**
 * Per-window predicted DMI on `dt`: one row per group window that counts on
 * `dt` with head, average weight, effective per-class DMI% (OI-0279
 * groupDayDmi), its basis and fallbacks, kg and, when members are live that
 * day (open or closed window), their heads and live weight by class species
 * (`speciesMix`). Windows carry no class, so `species` is null and pasture
 * splits read `speciesMix`. `groupWindowsDailyDmiKg` is the sum of `kg`, so
 * DMI-8, FED-6 and DMI-9 share one demand. `animalClasses` is an id-keyed map
 * or an array. When `events` is given (farm demand), only windows on events
 * open on `dt` count, once per group (farmDemandWindowsOn); DMI-8 passes one
 * event's windows and no `events`.
 */
export function groupWindowsDailyDemand(dt, opts = {}) {
  const { groupWindows, memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods, events, groups } = opts;
  const clip = opts.clip ? (opts.clip.startMs + ':' + opts.clip.endMs) : '';
  const rows = passMemo('groupWindowsDailyDemand', metricsPassActive()
    ? (dt + '|' + ref(groupWindows) + '|' + ref(memberships) + '|' + ref(animals) + '|' + classesKey(animalClasses) + '|' + ref(animalWeightRecords) + '|' + ref(calvingRecords) + '|' + ref(animalLactationPeriods) + '|' + ref(events) + '|' + ref(groups)
      + '|' + (opts.event ? ref(opts.event) : '') + '|' + ref(opts.paddockWindows) + '|' + (opts.through || '') + '|' + clip + '|' + (opts.endOfDayHerd ? 1 : 0))
    : null, () => computeGroupWindowsDailyDemand(dt, opts));
  return rows.slice();
}

function computeGroupWindowsDailyDemand(dt, { groupWindows, memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods, events, groups,
  event = null, paddockWindows = [], through = null, clip = null, endOfDayHerd = false } = {}) {
  const rows = [];
  let counted = groupWindows || [];
  let keep = null;
  let spans = null;
  if (events) {
    const farm = farmDemandWindowsOn(dt, { groupWindows, events, groups, paddockWindows, through, clip });
    counted = farm.windows;
    keep = farm.keep;
    spans = farm.spans;
  }
  const day = localDayBounds(dt);
  const dayMs = day.endMs - day.startMs;
  const classMap = classMapOf(animalClasses);
  const classObj = passMemo('classObj', metricsPassActive() ? String(ref(classMap)) : null, () => Object.fromEntries(classMap));
  for (const gw of counted) {
    const span = spans ? spans.get(gw) : groupDemandSpanOnDate(gw, dt, { event, paddockWindows, groupWindows, through, clip });
    if (!span || !(dayMs > 0)) continue;
    // Ruling 5: future days use the herd present at the end of today at
    // full-day kg (a group that joined today counts in full, one that left
    // today not at all), so today's partial hours are never carried forward.
    let fraction;
    if (endOfDayHerd) fraction = span.endMs >= day.endMs ? 1 : 0;
    else fraction = Math.min(1, (span.endMs - span.startMs) / dayMs) * (keep ? (keep.get(gw) ?? 1) : 1);
    if (!(fraction > 0)) continue;
    const d = groupDayDmi(gw, dt, { memberships, animals, animalClasses: classMap, animalWeightRecords, calvingRecords, animalLactationPeriods });
    rows.push({ groupWindow: gw, eventId: gw.eventId, species: null, speciesMix: liveSpeciesMix(gw, dt, { memberships, animals, animalClasses: classObj, animalWeightRecords }),
      head: d.head, avgWeightKg: d.avgWeightKg, dmiPct: d.dmiPct, basis: d.basis, fallbacks: d.fallbacks,
      // kg is the full-day rate (unchanged meaning); need is the day amount
      // (kg x the window's presence fraction that day, ruling 13).
      kg: d.kg, fraction, need: d.kg * fraction, span });
  }
  return rows;
}

/**
 * Day amount (kg) of predicted DMI on dt: Σ row.need, each group window's
 * full-day kg (head × average weight × effective per-class DMI%, OI-0279)
 * times its presence fraction that day (part B: group-level hours, S4).
 * When events is given (farm demand), only windows on events present on dt
 * count, once per group per instant (farmDemandWindowsOn); DMI-8 passes one
 * event's windows with event (and clip).
 * Sums `groupWindowsDailyDemand` so DMI-8, FED-6 and DMI-9 share one demand.
 */
export function groupWindowsDailyDmiKg(dt, opts = {}) {
  let total = 0;
  for (const row of groupWindowsDailyDemand(dt, opts)) total += row.need;
  return total;
}

/**
 * Full-day rate (kg / day) of the group windows present on dt (Σ kg, not
 * scaled by hours). For "per day" denominators such as FOR-4's days remaining.
 */
export function groupWindowsDailyRateKg(dt, opts = {}) {
  let total = 0;
  for (const row of groupWindowsDailyDemand(dt, opts)) total += row.kg;
  return total;
}
