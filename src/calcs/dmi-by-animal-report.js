/**
 * @file REP-3 DMI by animal (Reports Hub Phase 3, Report #1).
 * Splits each event-day's F1 allocated pasture DM and stored feed DM across live
 * groups by groupDayDmi demand, then across each group's live members by
 * member demand (weight × class/lactation DMI %).
 *
 * Pure: no store, no preferences, no browser units.
 */
import { registerCalc } from '../utils/calc-registry.js';
import { eventAllocationForMetrics, eventDayDemandRows } from '../features/events/rotation-calendar/location-metrics.js';
import { animalHeadCount, groupDayMembers, isMembershipLive } from './primitives/animal-days.js';
import { classDmiPctFor } from './primitives/rates.js';
import { eachDate } from './primitives/time.js';
import { computeWinterHistory, sliceWinterHistory } from './winter-history.js';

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

function animalDisplayLabel(animal, animalId) {
  if (!animal) return animalId || '';
  const tag = animal.tag || animal.earTag || '';
  const name = animal.name || '';
  if (tag && name && tag !== name) return `${tag} — ${name}`;
  return name || tag || animal.id || animalId || '';
}

const SPECIES_LABELS = {
  cattle: 'Cattle',
  beef_cattle: 'Beef cattle',
  dairy_cattle: 'Dairy cattle',
  sheep: 'Sheep',
  goat: 'Goats',
  other: 'Other',
};

function speciesLabel(key) {
  return SPECIES_LABELS[key] || key || 'Group history';
}

function buildDmiCtx(classesById, args, metricCtx) {
  const dmiCtx = { animalClasses: classesById };
  const pick = (key) => (args[key] !== undefined ? args[key] : metricCtx[key]);
  for (const key of ['memberships', 'animals', 'animalWeightRecords', 'calvingRecords', 'animalLactationPeriods']) {
    const val = pick(key);
    if (val !== undefined) dmiCtx[key] = val;
  }
  return dmiCtx;
}

/**
 * Split a group's single-day pasture & stored DM across its live member slices.
 * Note: groupDayMembers already stores lot-total weightKg for composite (bulk) lots,
 * so member demand is weightKg * pct / 100 (not multiplied by heads again).
 */
function splitAcrossMembers(members, groupPastureKg, groupStoredKg) {
  const evaluated = members.map((m) => {
    const pct = classDmiPctFor(m.cls, m.lactating).pct;
    const hasWeight = typeof m.weightKg === 'number' && Number.isFinite(m.weightKg) && m.weightKg > 0;
    const demand = hasWeight && pct > 0 ? (m.weightKg * pct) / 100 : null;
    return { m, demand, heads: m.heads > 0 ? m.heads : 1 };
  });

  const weighted = evaluated.filter((e) => e.demand != null && e.demand > 0);
  let weights;
  if (weighted.length === evaluated.length) {
    weights = evaluated.map((e) => ({ ...e, weight: e.demand, estimated: false }));
  } else if (weighted.length === 0) {
    // Same fallback as weightedMix when no member has a weight or class default: weight by heads.
    weights = evaluated.map((e) => ({ ...e, weight: e.heads, estimated: true }));
  } else {
    const totalWeightedDemand = weighted.reduce((s, e) => s + e.demand, 0);
    const totalWeightedHeads = weighted.reduce((s, e) => s + e.heads, 0);
    const avgPerHead = totalWeightedHeads > 0 ? totalWeightedDemand / totalWeightedHeads : 1;
    weights = evaluated.map((e) => (
      e.demand != null && e.demand > 0
        ? { ...e, weight: e.demand, estimated: false }
        : { ...e, weight: e.heads * avgPerHead, estimated: true }
    ));
  }

  const sumW = weights.reduce((s, e) => s + e.weight, 0);
  if (!(sumW > 0)) return [];
  return weights.map((e) => {
    const share = e.weight / sumW;
    return {
      animalId: e.m.animalId,
      pastureKg: groupPastureKg * share,
      storedKg: groupStoredKg * share,
      estimated: e.estimated,
    };
  });
}

/**
 * Per-animal DMI report over [windowStart, countedThrough].
 * @param {object} args
 * @returns {{ rows: object[], unallocated: object[], historicalGroups: object[], groupAllocated: Record<string, { pastureKg: number, storedKg: number, totalKg: number }> }}
 */
export function computeDmiByAnimal(args = {}) {
  const {
    groups = [],
    groupWindows = [],
    events = [],
    metricCtx = {},
    windowStart,
    countedThrough,
    historicalAnimalBasis,
    historicalFeedings,
  } = args;

  const classSource = args.animalClasses ?? metricCtx.animalClasses;
  const classList = asClassList(classSource);
  const classesById = asClassMap(classSource);
  const windows = metricCtx.groupWindows || groupWindows || [];
  const allEvents = metricCtx.events || events || [];
  const dmiCtx = buildDmiCtx(classesById, args, metricCtx);
  const memberships = dmiCtx.memberships || [];
  const animals = dmiCtx.animals || [];
  const animalsById = new Map(animals.map((a) => [a.id, a]));
  const groupsById = new Map((groups || []).map((g) => [g.id, g]));

  const intakeCtx = {
    ...metricCtx,
    events: allEvents,
    groupWindows: windows,
    animalClasses: classList,
    memberships,
    animals,
    animalWeightRecords: dmiCtx.animalWeightRecords ?? metricCtx.animalWeightRecords ?? [],
    calvingRecords: dmiCtx.calvingRecords ?? metricCtx.calvingRecords ?? [],
    animalLactationPeriods: dmiCtx.animalLactationPeriods ?? metricCtx.animalLactationPeriods ?? [],
  };
  const locationsById = new Map((intakeCtx.locations || []).map((l) => [l.id, l]));
  const allocCtx = { ...intakeCtx, locationsById, linkEvents: allEvents };

  const accByAnimal = new Map();
  const ensureAnimal = (animalId) => {
    if (!accByAnimal.has(animalId)) {
      accByAnimal.set(animalId, {
        animalId,
        pastureKg: 0,
        storedKg: 0,
        countedDays: 0,
        countedDateKeys: new Set(),
        groupDayKeys: new Set(),
        groupIds: new Set(),
        estimatedWeight: false,
        hayUnknown: false,
        feedCheckNeeded: false,
        byGroup: new Map(),
      });
    }
    return accByAnimal.get(animalId);
  };

  // Record live membership days in [windowStart, countedThrough] so animals that changed
  // groups mid-period list each group and its exact days in group.
  const periodDates = windowStart && countedThrough && countedThrough >= windowStart
    ? eachDate(windowStart, countedThrough)
    : [];
  for (const m of memberships) {
    if (!m || !m.animalId || !m.groupId) continue;
    const animal = animalsById.get(m.animalId);
    if (animal && animalHeadCount(animal) <= 0) continue;
    for (const date of periodDates) {
      if (!isMembershipLive(m, m.groupId, date)) continue;
      const acc = ensureAnimal(m.animalId);
      acc.groupIds.add(m.groupId);
      acc.groupDayKeys.add(`${m.groupId}|${date}`);
    }
  }

  const groupAllocated = {};
  const addGroupAllocated = (groupId, pastureKg, storedKg) => {
    if (!groupAllocated[groupId]) {
      groupAllocated[groupId] = { pastureKg: 0, storedKg: 0, totalKg: 0 };
    }
    groupAllocated[groupId].pastureKg += pastureKg;
    groupAllocated[groupId].storedKg += storedKg;
    groupAllocated[groupId].totalKg += pastureKg + storedKg;
  };

  const unallocMap = new Map();
  const recordUnallocated = ({ reason, groupId = null, pastureKg = 0, storedKg = 0, days = 1 }) => {
    const key = `${reason}|${groupId || ''}`;
    if (!unallocMap.has(key)) {
      const group = groupId ? groupsById.get(groupId) : null;
      unallocMap.set(key, {
        reason,
        groupId,
        groupName: group?.name || null,
        days: 0,
        pastureKg: 0,
        storedKg: 0,
        totalKg: 0,
      });
    }
    const entry = unallocMap.get(key);
    entry.days += days;
    entry.pastureKg += pastureKg;
    entry.storedKg += storedKg;
    entry.totalKg += pastureKg + storedKg;
  };

  // Step 1–4: DMI split A — same F1 allocation & demand rows as REP-2 (allocatedIntake).
  for (const ev of allEvents) {
    const alloc = eventAllocationForMetrics(ev, allocCtx);
    if (!alloc?.dates?.length) continue;

    for (const date of alloc.dates) {
      if (!windowStart || !countedThrough || date < windowStart || date > countedThrough) continue;
      const day = alloc.byDate.get(date);
      if (!day) continue;
      const sharePool = day.noPastureOnly ? (day.flagged || []) : day.grazing;
      if (!sharePool.length) continue;
      if (!(day.need > 0) && !(day.hay > 0)) continue;

      const dayPasture = day.noPastureOnly ? 0 : (day.pasture || 0);
      const dayStored = day.hay || 0;
      const demandRows = eventDayDemandRows(ev.id, date, { ...allocCtx, event: ev });

      // Aggregate demand by groupId for this event-day.
      let totalNeed = 0;
      const byGroup = new Map();
      for (const row of demandRows) {
        const gId = row.groupWindow?.groupId;
        if (!gId || !(row.need > 0)) continue;
        totalNeed += row.need;
        const prev = byGroup.get(gId);
        if (prev) prev.need += row.need;
        else byGroup.set(gId, { need: row.need, gw: row.groupWindow });
      }

      if (day.kind === 'unknown' && !(day.pendingCheck && !ev.dateOut)) {
        // Unknown allocation day: never spread silently; record unallocated and flag live members.
        if (byGroup.size > 0) {
          for (const [gId, info] of byGroup) {
            recordUnallocated({ reason: 'unknown', groupId: gId, pastureKg: 0, storedKg: 0, days: 1 });
            const members = groupDayMembers(info.gw, date, { ...dmiCtx, calvingRecords: dmiCtx.calvingRecords });
            for (const m of members) {
              const acc = ensureAnimal(m.animalId);
              acc.hayUnknown = true;
              acc.groupIds.add(gId);
            }
          }
        } else {
          recordUnallocated({ reason: 'unknown', groupId: null, pastureKg: 0, storedKg: 0, days: 1 });
        }
        continue;
      }

      const isPending = day.kind === 'unknown';

      if (!(totalNeed > 0)) {
        recordUnallocated({
          reason: 'no_demand',
          groupId: null,
          pastureKg: dayPasture,
          storedKg: dayStored,
          days: 1,
        });
        continue;
      }

      for (const [gId, info] of byGroup) {
        const share = info.need / totalNeed;
        if (!(share > 0)) continue;
        const gPasture = dayPasture * share;
        const gStored = dayStored * share;

        const members = groupDayMembers(info.gw, date, { ...dmiCtx, calvingRecords: dmiCtx.calvingRecords });
        if (!members.length) {
          recordUnallocated({
            reason: 'no_live_member',
            groupId: gId,
            pastureKg: gPasture,
            storedKg: gStored,
            days: 1,
          });
          continue;
        }

        const slices = splitAcrossMembers(members, gPasture, gStored);
        for (const s of slices) {
          const acc = ensureAnimal(s.animalId);
          acc.pastureKg += s.pastureKg;
          acc.storedKg += s.storedKg;
          acc.groupIds.add(gId);
          acc.groupDayKeys.add(`${gId}|${date}`);
          acc.countedDateKeys.add(`${ev.id}|${gId}|${date}`);
          if (s.estimated) acc.estimatedWeight = true;
          if (isPending) acc.feedCheckNeeded = true;
          const gPrev = acc.byGroup.get(gId) || { pastureKg: 0, storedKg: 0 };
          gPrev.pastureKg += s.pastureKg;
          gPrev.storedKg += s.storedKg;
          acc.byGroup.set(gId, gPrev);
          addGroupAllocated(gId, s.pastureKg, s.storedKg);
        }
      }
    }
  }

  // Finalize animal rows.
  const rows = [];
  for (const acc of accByAnimal.values()) {
    const animal = animalsById.get(acc.animalId) || null;
    const heads = animalHeadCount(animal);
    const isBulk = animal?.isBulk === true && heads > 1;
    const countedDays = acc.countedDateKeys.size;
    const known = countedDays > 0 || !acc.hayUnknown;
    const partial = countedDays > 0 && acc.hayUnknown;
    const pastureKg = known ? acc.pastureKg : null;
    const storedKg = known ? acc.storedKg : null;
    const totalKg = pastureKg != null && storedKg != null ? pastureKg + storedKg : null;
    const groupIds = Array.from(acc.groupIds);
    const groupNames = groupIds
      .map((id) => groupsById.get(id)?.name || id)
      .sort((a, b) => a.localeCompare(b));

    const byGroupObj = {};
    for (const [gId, val] of acc.byGroup) {
      byGroupObj[gId] = {
        pastureKg: val.pastureKg,
        storedKg: val.storedKg,
        totalKg: val.pastureKg + val.storedKg,
      };
    }

    rows.push({
      animalId: acc.animalId,
      name: animalDisplayLabel(animal, acc.animalId),
      tag: animal?.tag || animal?.earTag || null,
      isBulk,
      bulkHeadCount: isBulk ? heads : null,
      groupIds,
      groupNames,
      groupsLabel: groupNames.join(', '),
      daysInGroup: acc.groupDayKeys.size,
      countedDays,
      pastureKg,
      storedKg,
      totalKg,
      perHeadPastureKg: isBulk && pastureKg != null ? pastureKg / heads : null,
      perHeadStoredKg: isBulk && storedKg != null ? storedKg / heads : null,
      perHeadTotalKg: isBulk && totalKg != null ? totalKg / heads : null,
      estimatedWeight: acc.estimatedWeight,
      known,
      partial,
      hayUnknown: acc.hayUnknown,
      feedCheckNeeded: acc.feedCheckNeeded,
      byGroup: byGroupObj,
    });
  }

  rows.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  // Historical 045 rows: group-only history, never allocated to animals.
  const basisRows = historicalAnimalBasis ?? metricCtx.historicalAnimalBasis ?? [];
  const feedingRows = historicalFeedings ?? metricCtx.historicalFeedings ?? [];
  const historicalGroups = [];
  if ((basisRows.length || feedingRows.length) && windowStart && countedThrough && countedThrough >= windowStart) {
    const history = computeWinterHistory({ basisRows, feedingRows });
    const sliced = sliceWinterHistory(history, windowStart, countedThrough);
    for (const [speciesKey, fig] of Object.entries(sliced.bySpecies || {})) {
      if (!(fig.pastureKg > 0) && !(fig.hayKg > 0) && !(fig.days > 0)) continue;
      historicalGroups.push({
        speciesKey,
        label: speciesLabel(speciesKey),
        days: fig.days,
        pastureKg: fig.pastureKg,
        storedKg: fig.hayKg,
        totalKg: fig.pastureKg + fig.hayKg,
        needKg: fig.needKg,
        hayOverNeedKg: fig.hayOverNeedKg,
        firstDate: fig.firstDate,
        lastDate: fig.lastDate,
      });
    }
    historicalGroups.sort((a, b) => a.label.localeCompare(b.label));
  }

  return {
    rows,
    unallocated: Array.from(unallocMap.values()),
    historicalGroups,
    groupAllocated,
  };
}

registerCalc({
  name: 'REP-3',
  primitives: ['time.calendar', 'animal.headWeight', 'rates.dmiPct'],
  title: 'DMI by animal',
  category: 'dmi',
  description: 'Pasture dry matter eaten and stored dry matter fed per animal over a date range. Splits each event-day F1 allocation across live groups by groupDayDmi demand, then across each group live members by weight × class/lactation DMI %. Composite lots report lot total and per-head average. Historical 045 rows stay group-only and unallocated days are listed separately.',
  formula: 'eventDayShare(group) = groupNeed / totalEventNeed; memberShare = (weightKg × classDmiPctFor(cls, lactating) / 100) / sum(memberDemands), with head-weighted fallback when weight is missing.',
  source: 'GTHO rule',
  ruling: 'Reports Hub Phase 3 (Tim card t2643s10422: DMI split A)',
  specRef: 'V2_CALCULATION_SPEC.md §4.2',
  screens: ['Reports'],
  connector: { folded: 'screen-only per-animal split of herd_intake F1 group allocation' },
  inputs: [
    { name: 'groups', type: 'object[]', unit: 'groups' },
    { name: 'animals', type: 'object[]', unit: 'animals' },
    { name: 'memberships', type: 'object[]', unit: 'memberships' },
    { name: 'windowStart', type: 'date', unit: 'YYYY-MM-DD' },
    { name: 'countedThrough', type: 'date', unit: 'YYYY-MM-DD' },
  ],
  output: { type: 'object', unit: 'kg DM' },
  example: {
    inputs: {
      groups: [{ id: 'g', name: 'Herd', headCount: 1, avgWeightKg: 500 }],
      animals: [{ id: 'a1', name: 'Bessie', tag: '101' }],
      memberships: [{ animalId: 'a1', groupId: 'g', dateJoined: '2026-01-01', dateLeft: null }],
      events: [],
      groupWindows: [],
      windowStart: '2026-01-01',
      countedThrough: '2026-01-02',
    },
    output: {
      rows: [{
        animalId: 'a1',
        name: '101 — Bessie',
        tag: '101',
        isBulk: false,
        bulkHeadCount: null,
        groupIds: ['g'],
        groupNames: ['Herd'],
        groupsLabel: 'Herd',
        daysInGroup: 2,
        countedDays: 0,
        pastureKg: 0,
        storedKg: 0,
        totalKg: 0,
        perHeadPastureKg: null,
        perHeadStoredKg: null,
        perHeadTotalKg: null,
        estimatedWeight: false,
        known: true,
        partial: false,
        hayUnknown: false,
        feedCheckNeeded: false,
        byGroup: {},
      }],
      unallocated: [],
      historicalGroups: [],
      groupAllocated: {},
    },
  },
  fn: computeDmiByAnimal,
});

