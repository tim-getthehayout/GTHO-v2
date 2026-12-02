/**
 * @file #540 C — calving sheet defaults from the dam (brief CALVING_OFFSPRING_DEFAULTS_2026-12-02.md, 3e91c47).
 * Pure helpers, no DOM, no store reads:
 *  - Cl0 / Pk0 (R1-R4, R6): newborn classes of the dam's species, default the oldest.
 *  - Gm0 (R5): the dam's one open, non-archived group, else blank with a reason.
 *  - Sr0 (R13): default sire from the latest eligible breeding record, else the single counted,
 *    Cy-clipped exposed bull covering conception, else blank. Never the dam's own sire.
 */
import {
  toDateOnly, addDaysToDateOnly, gestationDaysForSpecies, resolveReturnToCycleDays, fertileFromDate, isBreedingSpecies,
} from '../../calcs/bull-exposure.js';

/** R2: one newborn role per species (by role, never by name). `other` has none. */
export const NEWBORN_ROLE_BY_SPECIES = Object.freeze({ beef_cattle: 'calf', dairy_cattle: 'calf', sheep: 'lamb', goat: 'kid' });
/** Legacy newborn role still listed in the picker (never a default). */
const LEGACY_NEWBORN_ROLE = 'young';
const ALL_NEWBORN_ROLES = new Set(['calf', 'lamb', 'kid', LEGACY_NEWBORN_ROLE]);
export const SPECIES_ORDER = Object.freeze(['beef_cattle', 'dairy_cattle', 'sheep', 'goat', 'other']);

/** Newborn roles listed for a species (its role plus legacy `young`); [] for `other`. */
export function newbornRolesForSpecies(species) {
  const role = NEWBORN_ROLE_BY_SPECIES[species];
  return role ? [role, LEGACY_NEWBORN_ROLE] : [];
}

/** Species of the dam's class, or null when the dam has no class (R1, R6). */
export function damSpecies(dam, classes) {
  if (!dam?.classId) return null;
  return (classes || []).find(c => c.id === dam.classId)?.species ?? null;
}

const byAge = (a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  || String(a.name || '').localeCompare(String(b.name || ''));
const bySpeciesThenAge = (a, b) => SPECIES_ORDER.indexOf(a.species) - SPECIES_ORDER.indexOf(b.species) || byAge(a, b);

/**
 * R3/R4/R6. `{ species, classes, defaultId, speciesKnown }`.
 * Species known: non-archived classes of that species with a newborn role, oldest first; default the
 * oldest non-legacy one. `other` (no newborn role): empty. Unknown species: every non-archived newborn
 * class of every species, no default.
 */
export function newbornClassesFor(dam, classes) {
  const live = (classes || []).filter(c => !c.archived);
  const species = damSpecies(dam, classes);
  if (!species) {
    return {
      species: null, speciesKnown: false, defaultId: null,
      classes: live.filter(c => ALL_NEWBORN_ROLES.has(c.role)).sort(bySpeciesThenAge),
    };
  }
  const roles = newbornRolesForSpecies(species);
  const list = live.filter(c => c.species === species && roles.includes(c.role)).sort(byAge);
  const preferred = list.find(c => c.role !== LEGACY_NEWBORN_ROLE) || null;
  return { species, speciesKnown: true, classes: list, defaultId: preferred?.id ?? null };
}

/** R9: a class id the calving sheet may save for this dam. */
export function isAllowedNewbornClass(dam, classId, classes) {
  if (!classId) return true;
  return newbornClassesFor(dam, classes).classes.some(c => c.id === classId);
}

/** Wording for "Add another …" and the hint: calf / lamb / kid / offspring. */
export function newbornNoun(species) {
  return NEWBORN_ROLE_BY_SPECIES[species] || 'offspring';
}

/**
 * R5 / Gm0. `{ groupId, reason }`: reason 'one' (default to it), 'none', 'several' (two or more open
 * memberships: blank and ask), or 'archived' (the one open group is archived: blank).
 */
export function damGroupDefault(damId, memberships, groups) {
  const open = (memberships || []).filter(m => m.animalId === damId && !m.dateLeft);
  const groupIds = [...new Set(open.map(m => m.groupId))];
  if (!groupIds.length) return { groupId: null, reason: 'none' };
  if (groupIds.length > 1) return { groupId: null, reason: 'several' };
  const group = (groups || []).find(g => g.id === groupIds[0]);
  if (!group || group.archivedAt) return { groupId: null, reason: 'archived' };
  return { groupId: group.id, reason: 'one' };
}

const EMPTY_SIRE = Object.freeze({ sireAnimalId: null, sireAiBullId: null, source: null });

/**
 * R13 / Sr0. Default sire for a calving on `calvingDate` (date-only).
 *  1. Latest breeding record for this dam bred on or before the calving date and after the previous
 *     calving (latest calving strictly before the date). A name-only row (no sire id) falls through.
 *     `bull` → sireAnimalId, `ai` → sireAiBullId (a row with both follows `method`).
 *  2. Else exactly one bull with a counted (`includeInView`) exposure interval, clipped to not start
 *     before fertileFrom (previous calving + return-to-cycle days), that covers conception
 *     (calving date − gestation). None, two or more, or no gestation (other / unknown) → blank.
 *  3. Else blank.
 * The dam's own sire (the grandsire) is never the default: such a candidate is dropped.
 * Returns `{ sireAnimalId, sireAiBullId, source: 'breeding'|'exposure'|null }`.
 */
export function defaultSireForCalving({
  dam, damClass, calvingDate, breedingRecords, calvingRecords, intervals, farmSettings,
} = {}) {
  const D = toDateOnly(calvingDate);
  if (!dam?.id || !D) return { ...EMPTY_SIRE };
  const grandsire = dam.sireAnimalId || null;
  let previous = null;
  for (const r of calvingRecords || []) {
    if (r.damId !== dam.id) continue;
    const d = toDateOnly(r.calvedAt);
    if (d && d < D && (!previous || d > previous)) previous = d;
  }

  // (1) Latest eligible breeding record.
  const eligible = (breedingRecords || [])
    .filter(r => r.animalId === dam.id)
    .map(r => ({ r, bred: toDateOnly(r.bredAt) }))
    .filter(({ bred }) => bred && bred <= D && (!previous || bred > previous))
    .sort((a, b) => b.bred.localeCompare(a.bred)
      || String(b.r.bredAt || '').localeCompare(String(a.r.bredAt || ''))
      || String(b.r.createdAt || '').localeCompare(String(a.r.createdAt || '')));
  const latest = eligible[0]?.r;
  if (latest) {
    const useAi = latest.sireAiBullId && (latest.method === 'ai' || !latest.sireAnimalId);
    if (useAi && latest.sireAiBullId !== (dam.sireAiBullId || null)) {
      return { sireAnimalId: null, sireAiBullId: latest.sireAiBullId, source: 'breeding' };
    }
    if (!useAi && latest.sireAnimalId && latest.sireAnimalId !== grandsire) {
      return { sireAnimalId: latest.sireAnimalId, sireAiBullId: null, source: 'breeding' };
    }
    // name-only (or the grandsire): fall through to exposure
  }

  // (2) Single counted, Cy-clipped exposed bull covering conception.
  const species = damClass?.species;
  const gestation = isBreedingSpecies(species) ? gestationDaysForSpecies(species) : null;
  if (!gestation) return { ...EMPTY_SIRE };
  const conception = addDaysToDateOnly(D, -gestation);
  const fertileFrom = previous ? fertileFromDate(previous, resolveReturnToCycleDays(farmSettings, species)) : null;
  const bulls = new Set();
  for (const iv of intervals || []) {
    if (iv.femaleId !== dam.id || iv.includeInView !== true) continue;
    const bullId = iv.bullId ?? iv.maleId;
    if (!bullId || bullId === grandsire) continue;
    let start = toDateOnly(iv.exposureStart);
    const end = toDateOnly(iv.exposureEnd);
    if (!start) continue;
    if (fertileFrom) {
      if (end && end < fertileFrom) continue;
      if (start < fertileFrom) start = fertileFrom;
    }
    if (start <= conception && (!end || conception <= end)) bulls.add(bullId);
  }
  if (bulls.size === 1) return { sireAnimalId: [...bulls][0], sireAiBullId: null, source: 'exposure' };
  return { ...EMPTY_SIRE };
}
