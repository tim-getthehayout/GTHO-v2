/**
 * @file REP-2 DMI by group. Same pasture and stored figures as herd intake group scope.
 * Historical winter rows are not an input.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { allocatedIntake } from './allocated-intake.js';
import { groupDayDmi } from './window-helpers.js';

function asClassList(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value);
  return [];
}

function asClassMap(value) {
  if (Array.isArray(value)) {
    return Object.fromEntries(value.filter((row) => row && row.id).map((row) => [row.id, row]));
  }
  if (value && typeof value === 'object') return value;
  return {};
}

/**
 * One row per group. Head is groupDayDmi's live head count on countedThrough.
 * @param {object} args
 * @returns {object[]}
 */
export function computeDmiByGroup({
  groups = [],
  groupWindows = [],
  events = [],
  metricCtx = {},
  windowStart,
  countedThrough,
  groupId = null,
  memberships,
  animals,
  animalClasses,
  animalWeightRecords,
  calvingRecords,
  animalLactationPeriods,
} = {}) {
  const target = groupId
    ? (groups || []).filter((group) => group.id === groupId)
    : (groups || []).filter((group) => !group.archived);
  const classSource = animalClasses ?? metricCtx.animalClasses;
  const classList = asClassList(classSource);
  const classesById = asClassMap(classSource);
  const windows = metricCtx.groupWindows || groupWindows || [];
  const intakeCtx = {
    ...metricCtx,
    events: metricCtx.events || events || [],
    groupWindows: windows,
    animalClasses: classList,
  };

  return target.map((group) => {
    const liveGw = windows.find((gw) => gw.groupId === group.id && gw.dateLeft == null
      && (!gw.dateJoined || gw.dateJoined <= countedThrough))
      ?? {
        id: `group:${group.id}`,
        groupId: group.id,
        dateLeft: null,
        headCount: group.headCount ?? null,
        avgWeightKg: group.avgWeightKg ?? null,
      };
    const dmiCtx = { animalClasses: classesById };
    if (memberships !== undefined) dmiCtx.memberships = memberships;
    else if (metricCtx.memberships !== undefined) dmiCtx.memberships = metricCtx.memberships;
    if (animals !== undefined) dmiCtx.animals = animals;
    else if (metricCtx.animals !== undefined) dmiCtx.animals = metricCtx.animals;
    if (animalWeightRecords !== undefined) dmiCtx.animalWeightRecords = animalWeightRecords;
    else if (metricCtx.animalWeightRecords !== undefined) dmiCtx.animalWeightRecords = metricCtx.animalWeightRecords;
    if (calvingRecords !== undefined) dmiCtx.calvingRecords = calvingRecords;
    else if (metricCtx.calvingRecords !== undefined) dmiCtx.calvingRecords = metricCtx.calvingRecords;
    if (animalLactationPeriods !== undefined) dmiCtx.animalLactationPeriods = animalLactationPeriods;
    else if (metricCtx.animalLactationPeriods !== undefined) dmiCtx.animalLactationPeriods = metricCtx.animalLactationPeriods;

    // calvingRecords ride in dmiCtx (set above), matching herd intake group scope.
    const demand = groupDayDmi(liveGw, countedThrough, { ...dmiCtx, calvingRecords: dmiCtx.calvingRecords });
    const intake = allocatedIntake({
      events: intakeCtx.events,
      metricCtx: intakeCtx,
      windowStart,
      countedThrough,
      groupId: group.id,
    });
    const pastureKg = intake.pastureKg;
    const storedKg = intake.storedKg;
    return {
      groupId: group.id,
      name: group.name ?? null,
      headCount: demand.head ?? 0,
      pastureKg,
      storedKg,
      totalKg: pastureKg != null && storedKg != null ? pastureKg + storedKg : null,
      countedDays: intake.countedDays,
      known: intake.known,
      partial: intake.partial,
      hayUnknown: intake.hayUnknown,
      feedCheckNeeded: intake.feedCheckNeeded,
    };
  });
}

registerCalc({
  name: 'REP-2',
  primitives: ['time.calendar'],
  title: 'DMI by group',
  category: 'dmi',
  description: 'Pasture dry matter eaten and stored dry matter fed for each group over a date range, using the same allocation as herd intake for a group. Head is the live head count on the last counted day. Historical winter rows are not included.',
  formula: 'For each group, head = groupDayDmi head on countedThrough; pastureKg and storedKg = allocatedIntake for that group over [windowStart, countedThrough]; totalKg = pastureKg + storedKg when both are known.',
  source: 'GTHO rule',
  ruling: 'Reports Hub Phase 1 (ask-xs2jkc)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  screens: ['Reports'],
  connector: { folded: 'herd_intake group scope: the report reads the same allocated intake' },
  inputs: [
    { name: 'groups', type: 'object[]', unit: 'groups' },
    { name: 'windowStart', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'countedThrough', type: 'date', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object[]', unit: 'kg DM' },
  example: {
    inputs: {
      groups: [{ id: 'g', name: 'Herd', headCount: 4, avgWeightKg: 500 }],
      events: [],
      groupWindows: [],
      windowStart: '2026-01-01',
      countedThrough: '2026-06-01',
    },
    output: [{
      groupId: 'g',
      name: 'Herd',
      headCount: 4,
      pastureKg: 0,
      storedKg: 0,
      totalKg: 0,
      countedDays: 0,
      known: true,
      partial: false,
      hayUnknown: false,
      feedCheckNeeded: false,
    }],
  },
  fn: computeDmiByGroup,
});
