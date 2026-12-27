/** @file Pure helpers for bulk unweaned calf, lamb, and kid weight estimates.
 * No calc-registry edits. Weight days come from the existing primitives.
 */

import { weightRecordDay } from '../../calcs/primitives/animal-days.js';
import { calendarDaysBetween } from '../../calcs/primitives/time.js';
import { isAnimalArchived } from '../cert/certification-helpers.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { convert, formatMeasure, shortUnit } from '../../utils/units.js';
import { animalDisplayName } from './animal-label.js';

/** kg/day. calf 2.00 lb/day, lamb 0.50 lb/day, kid 0.35 lb/day (factor 2.20462). */
export const UNWEANED_ADG_BUILT_IN_KG_DAY = Object.freeze({
  calf: 0.9072,
  lamb: 0.2268,
  kid: 0.1588,
});

const SPECIES_FIELD = {
  calf: 'unweanedAdgCalfKgDay',
  lamb: 'unweanedAdgLambKgDay',
  kid: 'unweanedAdgKidKgDay',
};

const OFFSPRING = [
  { role: 'calf', species: ['beef_cattle', 'dairy_cattle'], bucket: 'calf' },
  { role: 'lamb', species: ['sheep'], bucket: 'lamb' },
  { role: 'kid', species: ['goat'], bucket: 'kid' },
];

const SPECIES_ORDER = { calf: 0, lamb: 1, kid: 2 };
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function dayOf(value) {
  if (value == null || value === '') return null;
  const day = String(value).slice(0, 10);
  return ISO_DAY.test(day) ? day : null;
}

/** Same rule as the DMI forecast: unmarked animals stay unweaned; a wean day counts only after asOf. */
function unweanedOn(animal, asOf) {
  if (!animal || animal.weaned !== true) return true;
  const day = dayOf(animal.weanedDate) || dayOf(animal.updatedAt);
  if (!day) return false;
  return day > asOf;
}

function birthDateOf(animal, calvingRecords) {
  if (animal.birthDate && ISO_DAY.test(animal.birthDate)) return animal.birthDate;
  let latest = null;
  let latestStamp = '';
  for (const record of calvingRecords || []) {
    if (record?.calfId !== animal.id) continue;
    const stamp = String(record.calvedAt || '');
    if (!latest || stamp > latestStamp) {
      latest = record;
      latestStamp = stamp;
    }
  }
  return latest ? dayOf(latest.calvedAt) : null;
}

function departedOnOrBefore(animal, asOf) {
  const cullSet = animal.cullDate != null && animal.cullDate !== '';
  if (animal.active !== false && !cullSet) return false;
  const day = dayOf(animal.cullDate) || (animal.active === false ? getLocalTodayStr() : null);
  if (!day) return false;
  return day <= asOf;
}

function speciesBucket(animal, classById) {
  const cls = classById.get(animal.classId);
  if (!cls) return null;
  for (const rule of OFFSPRING) {
    if (cls.role === rule.role && rule.species.includes(cls.species)) return rule.bucket;
  }
  return null;
}

function positiveKg(value) {
  const kg = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(kg) && kg > 0 ? kg : null;
}

/**
 * Review rows for one as-of date. Class default weights are never used.
 * @returns {Array<{animal: object, animalId: string, species: string, className: string, status: string, startWeightKg: number|null, startDay: string|null, days: number|null, reasonDay: string|null, birthDate: string|null}>}
 */
export function unweanedAdgCandidates({ animals, animalClasses, calvingRecords, weightRecords, asOf }) {
  const classById = new Map((animalClasses || []).map((row) => [row.id, row]));
  const rows = [];
  for (const animal of animals || []) {
    if (!animal || animal.isBulk === true) continue;
    const bucket = speciesBucket(animal, classById);
    if (!bucket) continue;
    if (!unweanedOn(animal, asOf)) continue;
    if (isAnimalArchived(animal)) continue;
    if (departedOnOrBefore(animal, asOf)) continue;
    const birth = birthDateOf(animal, calvingRecords);
    if (birth && birth > asOf) continue;

    let start = null;
    let startStamp = '';
    const laterDays = [];
    for (const record of weightRecords || []) {
      if (record?.animalId !== animal.id) continue;
      const day = weightRecordDay(record);
      if (!ISO_DAY.test(day)) continue;
      if (day > asOf) {
        laterDays.push(day);
        continue;
      }
      const kg = positiveKg(record.weightKg);
      if (kg == null) continue;
      const stamp = String(record.recordedAt || record.date || '');
      if (!start || stamp > startStamp) {
        start = { weightKg: kg, day };
        startStamp = stamp;
      }
    }

    const skipDays = [];
    if (start && start.day === asOf) skipDays.push(asOf);
    skipDays.push(...laterDays);

    let status = 'needs_start';
    let startWeightKg = null;
    let startDay = null;
    let days = null;
    let reasonDay = null;
    if (skipDays.length) {
      status = 'skipped';
      reasonDay = skipDays.slice().sort()[0];
      if (start) {
        startWeightKg = start.weightKg;
        startDay = start.day;
      }
    } else if (start) {
      status = 'ready';
      startWeightKg = start.weightKg;
      startDay = start.day;
      days = calendarDaysBetween(startDay, asOf);
    } else if (birth && birth < asOf) {
      startDay = birth;
    }

    rows.push({
      animal,
      animalId: animal.id,
      species: bucket,
      className: classById.get(animal.classId)?.name || '',
      status,
      startWeightKg,
      startDay,
      days: Number.isFinite(days) ? days : null,
      reasonDay,
      birthDate: birth,
    });
  }
  rows.sort((a, b) => {
    const species = SPECIES_ORDER[a.species] - SPECIES_ORDER[b.species];
    if (species) return species;
    return animalDisplayName(a.animal).localeCompare(animalDisplayName(b.animal), undefined, { numeric: true, sensitivity: 'base' });
  });
  return rows;
}

export function proposedWeightKg(startKg, days, rateKgDay) {
  const start = Number(startKg);
  const span = Number(days);
  const rate = Number(rateKgDay);
  if (!Number.isFinite(start) || !Number.isFinite(span) || !Number.isFinite(rate)) return null;
  return start + span * rate;
}

export function isValidAdgKgDay(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 5;
}

/** Resolved kg/day per species. A stored rate wins only when it is finite, above 0, and at most 5. */
export function resolveUnweanedAdgDefaults(farmSettings) {
  const out = {};
  for (const species of ['calf', 'lamb', 'kid']) {
    const raw = farmSettings?.[SPECIES_FIELD[species]];
    const value = typeof raw === 'number' ? raw : (raw == null || raw === '' ? NaN : Number(raw));
    out[species] = isValidAdgKgDay(value) ? value : UNWEANED_ADG_BUILT_IN_KG_DAY[species];
  }
  return out;
}

export function adgRateUnit(unitSystem) {
  return shortUnit('weight', unitSystem);
}

/** Display-unit number from the shared formatter, without the unit label. */
export function displayWeightNumber(kg, unitSystem) {
  const text = formatMeasure(kg, 'weight', { unitSystem, decimals: 6, unitInHeader: true });
  if (text === '—') return NaN;
  return Number(String(text).replace(/,/g, ''));
}

/** Two-decimal rate in the farm's unit. Not formatMeasure: a kid's 0.35 lb must not become 0.4. */
export function formatAdgRate(kgPerDay, unitSystem) {
  const kg = Number(kgPerDay);
  if (!Number.isFinite(kg)) return '';
  return displayWeightNumber(kg, unitSystem).toFixed(2);
}

export function parseAdgRate(text, unitSystem) {
  const trimmed = String(text ?? '').trim();
  if (trimmed === '') return null;
  const display = Number(trimmed);
  if (!Number.isFinite(display)) return null;
  return unitSystem === 'metric' ? display : convert(display, 'weight', 'toMetric');
}

export function adgMaxRateDisplay(unitSystem) {
  return unitSystem === 'metric' ? '5.00' : '11.02';
}

export function adgEstimateNote({ rateText, unit, days, adjusted }) {
  const base = `Estimated via ADG (${rateText} ${unit}/day × ${days} days)`;
  return adjusted ? `${base} · weight adjusted before save` : base;
}
