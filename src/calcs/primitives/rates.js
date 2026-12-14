/**
 * @file Per-class and per-group-day rates (primitive ids rates.excretion,
 * rates.dmiPct). Moved from window-helpers.js with the same memo keys: N/P/K
 * excretion from the weight-weighted member mix, and the class DMI % with its
 * seed and lactating fallbacks. Pure.
 */
import { passMemo, ref, metricsPassActive } from '../metrics-memo.js';
import { DEFAULT_EXCRETION_RATES } from '../excretion-defaults.js';
import { ANIMAL_CLASSES_BY_SPECIES } from './class-defaults.js';
import { groupDayMembers, weightedMix, classesKey } from './animal-days.js';

/** DMI% used when no class rate applies (no class, null class rate with no seed, or W0). */
export const DEFAULT_DMI_PCT = 2.5;

/**
 * OI-0279: DMI% for one class. Class rate when set; a null rate falls back to
 * the onboarding seed rate for the class species + role, else 2.5%. No class
 * is 2.5%. source is 'class' | 'seed' | 'no-class' | 'no-rate'.
 */
export function classDmiPct(cls) {
  if (!cls) return { pct: DEFAULT_DMI_PCT, source: 'no-class' };
  const own = Number(cls.dmiPct);
  if (cls.dmiPct != null && Number.isFinite(own) && own > 0) return { pct: own, source: 'class' };
  const seed = (ANIMAL_CLASSES_BY_SPECIES[cls.species] || []).find(c => c.role === cls.role);
  if (seed && typeof seed.dmiPct === 'number') return { pct: seed.dmiPct, source: 'seed' };
  return { pct: DEFAULT_DMI_PCT, source: 'no-rate' };
}

/**
 * OI-0293 / #612: DMI % for one class given lactation status.
 * Lactating and class dmiPctLactating > 0 → that rate (source 'lactating').
 * Lactating with a blank or zero lactating % → the dry rate (classDmiPct);
 * noLactRate is true so the fallback can be counted. The seed lactating %
 * is never a fallback (blank means the same as dry).
 */
export function classDmiPctFor(cls, lactating) {
  if (lactating) {
    const own = Number(cls?.dmiPctLactating);
    if (cls?.dmiPctLactating != null && Number.isFinite(own) && own > 0) {
      return { pct: own, source: 'lactating' };
    }
    return { ...classDmiPct(cls), noLactRate: true };
  }
  return classDmiPct(cls);
}

/**
 * OI-0279: N/P/K excretion rates for a group on a day from the same member
 * mix (weight-weighted class rates; a member without a class rate uses
 * defaults). No live member → defaults.
 */
export function groupDayExcretionRates(gw, dt, ctx = {}, defaults = DEFAULT_EXCRETION_RATES) {
  const rates = passMemo('groupDayExcretion', gw && metricsPassActive()
    ? ref(gw) + '|' + dt + '|' + ref(ctx.memberships) + '|' + ref(ctx.animals) + '|' + classesKey(ctx.animalClasses) + '|' + ref(ctx.animalWeightRecords) + '|' + defaults.n + '|' + defaults.p + '|' + defaults.k
    : null, () => computeGroupDayExcretionRates(gw, dt, ctx, defaults));
  return { ...rates };
}

function computeGroupDayExcretionRates(gw, dt, ctx = {}, defaults = DEFAULT_EXCRETION_RATES) {
  const members = groupDayMembers(gw, dt, ctx);
  const rate = (m, key, d) => {
    const v = m.cls?.[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : d;
  };
  const n = weightedMix(members, m => rate(m, 'excretionNRate', defaults.n));
  if (!n) return { ...defaults };
  return {
    n: n.value,
    p: weightedMix(members, m => rate(m, 'excretionPRate', defaults.p)).value,
    k: weightedMix(members, m => rate(m, 'excretionKRate', defaults.k)).value,
  };
}
