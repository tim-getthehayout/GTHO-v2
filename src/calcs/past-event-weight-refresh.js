/**
 * @file Explicit refresh of a closed group window's saved average weight.
 * Pure and store-free: callers pass rows. Open windows are never listed.
 * The recompute matches the close stamp (live average as of dateLeft).
 */
import { t } from '../i18n/i18n.js';
import { convert, shortUnit } from '../utils/units-core.js';
import { addDays, getLocalTodayStr } from '../utils/date-utils.js';
import { eventDisplayNameFrom } from '../features/events/event-display-name.js';
import {
  animalHeadCount, getLiveWindowAvgWeight, isMembershipLive, latestWeightForAnimal, mixDay,
} from './primitives/animal-days.js';
import { groupDayDmi } from './window-helpers.js';

/**
 * Last 90 days including today: start is 89 days before end.
 * @param {string} [today]
 * @returns {{ start: string, end: string }}
 */
export function defaultClosedWindowRange(today = getLocalTodayStr()) {
  return { end: today, start: addDays(today, -89) };
}

function unitSystemOf(unitSystem) {
  return unitSystem === 'metric' ? 'metric' : 'imperial';
}

/** Display number formatMeasure would show for a weight, before the unit label. */
export function displayedWeightNumber(kg, unitSystem) {
  if (kg == null || kg === '' || !Number.isFinite(Number(kg))) return null;
  const us = unitSystemOf(unitSystem);
  const v = us === 'imperial' ? convert(Number(kg), 'weight', 'toImperial') : Number(kg);
  const dp = Math.abs(v) > 0 && Math.abs(v) < 10 ? 1 : 0;
  return Number(v.toFixed(dp));
}

/** True when the two weights round to the same on-screen number. */
export function weightsMatchOnScreen(aKg, bKg, unitSystem) {
  const a = displayedWeightNumber(aKg, unitSystem);
  const b = displayedWeightNumber(bKg, unitSystem);
  return a != null && b != null && a === b;
}

/**
 * Farm-unit text for a numeric input, at the same precision the screen shows.
 * @returns {string}
 */
export function weightInputValue(kg, unitSystem) {
  if (kg == null || !Number.isFinite(Number(kg))) return '';
  const us = unitSystemOf(unitSystem);
  const v = us === 'imperial' ? convert(Number(kg), 'weight', 'toImperial') : Number(kg);
  const dp = Math.abs(v) > 0 && Math.abs(v) < 10 ? 1 : 0;
  return v.toFixed(dp);
}

/**
 * Parse a typed weight. Null when empty, not finite, or <= 0.
 * Imperial divides by the weight factor (full precision, no whole-unit round).
 * @returns {number|null}
 */
export function manualWeightToKg(inputValue, unitSystem) {
  const raw = String(inputValue ?? '').trim();
  if (raw === '') return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  const us = unitSystemOf(unitSystem);
  return us === 'imperial' ? convert(value, 'weight', 'toMetric') : value;
}

function listOf(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return Object.values(value);
}

function groupNameOf(groups, groupId) {
  const group = listOf(groups).find((g) => g && g.id === groupId);
  const name = group?.name;
  return name ? String(name) : t('event.unnamedGroup');
}

function locationNameFn(locations) {
  const byId = new Map(listOf(locations).map((loc) => [loc?.id, loc?.name]));
  return (id) => byId.get(id) || null;
}

function classByIdOf(animalClasses) {
  return new Map(listOf(animalClasses).filter((row) => row && row.id).map((row) => [row.id, row]));
}

function memberHasWeight(animal, animalId, basisDate, records, classes) {
  const rec = latestWeightForAnimal(records, animalId, basisDate);
  if (rec && typeof rec.weightKg === 'number' && Number.isFinite(rec.weightKg)) return true;
  const cls = animal?.classId ? classes.get(animal.classId) : null;
  return !!(cls && typeof cls.defaultWeightKg === 'number' && cls.defaultWeightKg > 0);
}

/** Full-day estimated DMI (kg) for a closed window at a chosen average weight. */
export function closedWindowDmiKgDay(gw, ctx, avgWeightKg) {
  if (!gw?.dateLeft) return null;
  const weight = typeof avgWeightKg === 'number' && Number.isFinite(avgWeightKg) ? avgWeightKg : 0;
  const day = mixDay(gw, gw.dateLeft);
  return groupDayDmi(gw, day, {
    memberships: ctx.memberships,
    animals: ctx.animals,
    animalClasses: ctx.animalClasses,
    animalWeightRecords: ctx.animalWeightRecords,
    calvingRecords: ctx.calvingRecords,
    animalLactationPeriods: ctx.animalLactationPeriods,
    head: gw.headCount,
    avgWeightKg: weight,
  }).kg;
}

/**
 * Preview one closed window. Null when the window is still open.
 * Does not mutate gw or ctx.
 */
export function previewClosedWindowWeight(gw, ctx = {}) {
  if (!gw || gw.dateLeft == null) return null;
  const basisDate = gw.dateLeft;
  const us = unitSystemOf(ctx.unitSystem);
  const animals = listOf(ctx.animals);
  const animalById = new Map(animals.map((animal) => [animal.id, animal]));
  const classes = classByIdOf(ctx.animalClasses);
  let membersConsidered = 0;
  let membersWithoutWeight = 0;
  let anyContributingWeight = false;
  for (const membership of listOf(ctx.memberships)) {
    if (!isMembershipLive(membership, gw.groupId, basisDate)) continue;
    const animal = animalById.get(membership.animalId);
    const heads = animalHeadCount(animal);
    membersConsidered += heads;
    const hasWeight = memberHasWeight(animal, membership.animalId, basisDate, ctx.animalWeightRecords, classes);
    if (hasWeight && heads > 0) anyContributingWeight = true;
    else membersWithoutWeight += heads;
  }

  const savedAvgWeightKg = typeof gw.avgWeightKg === 'number' ? gw.avgWeightKg : gw.avgWeightKg ?? null;
  const savedDmiKgDay = closedWindowDmiKgDay(gw, ctx, typeof savedAvgWeightKg === 'number' ? savedAvgWeightKg : 0);
  const noWeights = membersConsidered === 0 || !anyContributingWeight;
  let recomputedAvgWeightKg = null;
  if (!noWeights) {
    const live = getLiveWindowAvgWeight(
      { ...gw, dateLeft: null },
      {
        memberships: ctx.memberships,
        animals: ctx.animals,
        animalClasses: ctx.animalClasses,
        animalWeightRecords: ctx.animalWeightRecords,
        now: basisDate,
      },
    );
    if (typeof live === 'number' && Number.isFinite(live) && live > 0) recomputedAvgWeightKg = live;
  }
  const weightsMissing = recomputedAvgWeightKg == null;
  let proposedDmiKgDay = null;
  let dmiDeltaKgDay = null;
  let deltaKg = null;
  if (!weightsMissing) {
    proposedDmiKgDay = closedWindowDmiKgDay(gw, ctx, recomputedAvgWeightKg);
    dmiDeltaKgDay = proposedDmiKgDay - savedDmiKgDay;
    deltaKg = recomputedAvgWeightKg - (typeof savedAvgWeightKg === 'number' ? savedAvgWeightKg : 0);
  }
  let status = 'changed';
  if (weightsMissing) status = 'no-weights';
  else if (weightsMatchOnScreen(recomputedAvgWeightKg, savedAvgWeightKg, us)) status = 'up-to-date';

  return {
    windowId: gw.id,
    eventId: gw.eventId,
    groupId: gw.groupId,
    eventLabel: eventDisplayNameFrom(gw.eventId, ctx.paddockWindows, locationNameFn(ctx.locations)),
    groupName: groupNameOf(ctx.groups, gw.groupId),
    dateJoined: gw.dateJoined,
    dateLeft: gw.dateLeft,
    basisDate,
    headCount: gw.headCount,
    savedAvgWeightKg,
    recomputedAvgWeightKg: weightsMissing ? null : recomputedAvgWeightKg,
    deltaKg: weightsMissing ? null : deltaKg,
    savedDmiKgDay,
    proposedDmiKgDay: weightsMissing ? null : proposedDmiKgDay,
    dmiDeltaKgDay: weightsMissing ? null : dmiDeltaKgDay,
    status,
    membersConsidered,
    membersWithoutWeight,
  };
}

/**
 * Closed windows whose leave date is inside start..end (inclusive), for events
 * that still exist. Missing start/end use the last 90 days including today.
 */
export function listClosedWindowsInRange({ start, end, groupWindows, events, ...ctx } = {}) {
  const range = defaultClosedWindowRange();
  const from = start || range.start;
  const to = end || range.end;
  const eventIds = new Set(listOf(events).map((event) => event && event.id).filter(Boolean));
  const rows = [];
  for (const gw of listOf(groupWindows)) {
    if (!gw || gw.dateLeft == null) continue;
    if (!eventIds.has(gw.eventId)) continue;
    if (gw.dateLeft < from || gw.dateLeft > to) continue;
    const preview = previewClosedWindowWeight(gw, ctx);
    if (preview) rows.push(preview);
  }
  rows.sort((a, b) => b.dateLeft.localeCompare(a.dateLeft)
    || a.eventLabel.localeCompare(b.eventLabel)
    || a.groupName.localeCompare(b.groupName)
    || String(a.dateJoined || '').localeCompare(String(b.dateJoined || '')));
  return rows;
}

export function weightStatusText(status) {
  if (status === 'changed') return t('event.adjustWeights.statusChanged');
  if (status === 'up-to-date') return t('event.adjustWeights.statusUpToDate');
  return t('event.adjustWeights.statusNoWeights');
}

/**
 * Signed weight delta, or the up-to-date / no-weights words.
 * Triangles stay out of the amount so the caller can hide them from AT.
 */
export function weightDeltaLabel(proposedKg, savedKg, unitSystem) {
  return signedDeltaLabel(proposedKg, savedKg, unitSystem, false);
}

/** Same words as the weight delta, with /day on the unit. */
export function dmiDeltaLabel(proposedKgDay, savedKgDay, unitSystem) {
  return signedDeltaLabel(proposedKgDay, savedKgDay, unitSystem, true);
}

function signedDeltaLabel(proposedKg, savedKg, unitSystem, perDay) {
  if (proposedKg == null || !Number.isFinite(Number(proposedKg))) {
    return { text: t('event.adjustWeights.deltaNone'), direction: 'none' };
  }
  const us = unitSystemOf(unitSystem);
  if (weightsMatchOnScreen(proposedKg, savedKg, us)) {
    return { text: t('event.adjustWeights.deltaUpToDate'), direction: 'same' };
  }
  const deltaKg = Number(proposedKg) - (typeof savedKg === 'number' && Number.isFinite(savedKg) ? savedKg : 0);
  const deltaDisplay = us === 'imperial' ? convert(deltaKg, 'weight', 'toImperial') : deltaKg;
  const basis = typeof savedKg === 'number' && Number.isFinite(savedKg) ? savedKg : deltaKg;
  const basisDisplay = us === 'imperial' ? convert(basis, 'weight', 'toImperial') : basis;
  const dp = Math.abs(basisDisplay) > 0 && Math.abs(basisDisplay) < 10 ? 1 : 0;
  const increase = deltaKg > 0;
  const sign = increase ? '+' : '\u2212';
  const num = Math.abs(deltaDisplay).toFixed(dp);
  const unit = shortUnit('weight', us);
  const word = t(increase ? 'event.adjustWeights.increase' : 'event.adjustWeights.decrease');
  const triangle = increase ? '\u25B2' : '\u25BC';
  const amount = perDay ? `${sign}${num} ${unit}/day` : `${sign}${num} ${unit}`;
  return {
    text: `${triangle} ${amount} (${word})`,
    direction: increase ? 'increase' : 'decrease',
    triangle,
    amount,
    word,
  };
}
