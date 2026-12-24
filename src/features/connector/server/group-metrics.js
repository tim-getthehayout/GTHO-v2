/**
 * @file Connector named read: group_metrics (OI-0297 P4, PR-2).
 * Brief: session_briefs/OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md §3.6 & lock note §1.3, §3.
 * Pure, store-free: delegates to ANI-1, ANI-2, ANI-3, ANI-AU, ANI-AUD, ANI-ADA, ANI-LAC, REP-1,
 * groupDayDmi, getLiveWindowHeadCount, buildLocationMetricRows, and bull-exposure.js.
 * AUD / AUD per acre are forage-only Locations/Reports figures (OI-0343), carrying the partial
 * marker and excluded AU-days (never presence AU-days).
 */
import { getCalcByName } from '../../../utils/calc-registry.js';
import { convert, formatMeasure, formatPerArea } from '../../../utils/units-core.js';
import { isLactationPeriodsReleased, LACTATION_PERIODS_SCHEMA_VERSION } from '../../../data/schema-release.js';
import { withZone, calendarDaysBetween, addDays } from '../../../calcs/primitives/time.js';
import { inMetricsPass } from '../../../calcs/metrics-memo.js';
import { groupDayDmi } from '../../../calcs/window-helpers.js';
import {
  animalHeadCount, getLiveWindowHeadCount, isMembershipLive, latestWeightForAnimal,
} from '../../../calcs/primitives/animal-days.js';
import { lactatingHeadsOnLot } from '../../../calcs/lactation.js';
import {
  deriveBullExposureIntervals,
  resolveAllPregCheckProtocols,
  resolvePregCheckProtocol,
  includedIntervalsForFemale,
  dueBandForFemale,
  isPregnancyCheckMember,
  damsDueWithin,
  isBreedingSpecies,
  FEMALE_ROLE_FAMILY,
} from '../../../calcs/bull-exposure.js';
import { buildLocationMetricRows } from '../../events/rotation-calendar/location-metrics.js';
import { resolveWindow } from './window-resolve.js';
import { createRowLoader } from './read-rows.js';
import { ToolError } from './tools-errors.js';

const SCOPES = Object.freeze(['group', 'animal']);
const OFFSPRING_ROLES = Object.freeze(new Set(['calf', 'lamb', 'kid']));

const fmtWeight = (kg, unitSystem) => (kg == null ? null : formatMeasure(kg, 'weight', { unitSystem, decimals: 1 }));
const fmtAudPerArea = (perHa, unitSystem) => (perHa == null ? null : formatPerArea(perHa, 'count', { unitSystem, decimals: 1 }));

/** Animal label: name, then tag (tagNum), then EID (animal-label.js uses tagNum || name || eid). */
const animalLabel = (a) => a?.name ?? a?.tagNum ?? a?.eid ?? null;

/** A class default weight counts only when it is a positive finite number (null is not 0). */
const classDefaultWeight = (cls) => (typeof cls?.defaultWeightKg === 'number' && Number.isFinite(cls.defaultWeightKg) && cls.defaultWeightKg > 0
  ? cls.defaultWeightKg
  : null);

/**
 * Inclusive last day of a membership / group window: dateLeft is exclusive
 * (live only while dateLeft > now, animal-days.js), so the last counted day is the day before.
 */
const inclusiveEnd = (dateLeft, fallback) => (dateLeft ? addDays(String(dateLeft).slice(0, 10), -1) : fallback);

/** Inclusive calendar days an interval [start, end] overlaps [winStart, winEnd]. */
function overlapDays(start, end, winStart, winEnd) {
  const s = start && start > winStart ? start : winStart;
  const e = end && end < winEnd ? end : winEnd;
  if (!s || !e || e < s) return 0;
  return calendarDaysBetween(s, e) + 1;
}

/** Aggregate forage-only AUDs across Locations metric rows (OI-0343). */
function summarizeForageAuds(locRows, aniAdaFn, unitSystem) {
  let audsSum = 0;
  let knownCount = 0;
  let unknownCount = 0;
  let partial = false;
  let excludedAuDays = 0;
  let hayNotCounted = false;
  let feedCheckNeeded = false;
  let areaHa = 0;

  for (const r of locRows) {
    if (!r) continue;
    const grazed = (r.eventCount || 0) > 0 || (r.countedDays || 0) > 0;
    if (!grazed) continue;
    if (r.hasArea && r.areaHectares > 0) areaHa += r.areaHectares;
    excludedAuDays += Number(r.audsExcludedAuDays) || 0;
    if (r.audsPartial) partial = true;
    if (r.audsHayNotCounted) hayNotCounted = true;
    if (r.audsFeedCheckNeeded) feedCheckNeeded = true;
    if (r.audsKnown && r.auds != null) {
      audsSum += r.auds;
      knownCount += 1;
    } else if (r.audsKnown === false) {
      unknownCount += 1;
    }
  }

  const known = !(unknownCount > 0 && knownCount === 0);
  if (unknownCount > 0 && knownCount > 0) partial = true;
  const auds = known ? audsSum : null;
  const areaAcres = areaHa > 0 ? convert(areaHa, 'area', 'imperial') : 0;
  const audsPerAc = auds != null && areaAcres > 0 ? aniAdaFn({ auds, areaAcres }) : null;
  const audsPerHa = auds != null && areaHa > 0 ? auds / areaHa : null;

  return {
    forage_only: true,
    known,
    partial,
    auds,
    excluded_au_days: excludedAuDays,
    hay_not_counted: hayNotCounted,
    feed_check_needed: feedCheckNeeded,
    grazed_area_ha: areaHa,
    auds_per_ha: audsPerHa,
    auds_per_acre: audsPerAc,
    display: {
      auds_per_area: fmtAudPerArea(audsPerHa, unitSystem),
      grazed_area: areaHa > 0 ? formatMeasure(areaHa, 'area', { unitSystem, decimals: 1 }) : null,
    },
  };
}

/**
 * Handler for connector named read `group_metrics`.
 */
export async function handleGroupMetrics(args, ctx, { onlyArgs, uuidArg, farmFacts, finish, calcIds }) {
  onlyArgs(args, ['intent', 'scope', 'group_id', 'animal_id', 'window_start', 'window_end', 'as_of']);
  const scope = args.scope ?? 'group';
  if (!SCOPES.includes(scope)) {
    throw new ToolError('validation', `scope must be one of: ${SCOPES.join(', ')}.`);
  }
  const groupId = uuidArg(args, 'group_id', { optional: true });
  const animalId = uuidArg(args, 'animal_id', { optional: true });

  const rows = createRowLoader({ ...ctx, tool: 'group_metrics' });
  const facts = await farmFacts({ rows, now: ctx.now, args });

  const stamp = ctx.begin.schema_version;
  const loadLactation = async () => {
    if (!isLactationPeriodsReleased(stamp) || stamp < LACTATION_PERIODS_SCHEMA_VERSION) {
      return { rows: [], unknown: true };
    }
    try {
      return { rows: await rows('animalLactationPeriods'), unknown: false };
    } catch {
      return { rows: [], unknown: true };
    }
  };

  const [
    groups, animals, animalClasses, animalWeightRecords, memberships,
    calvingRecords, breedingRecords, lactation,
    events, groupWindows, paddockWindows, locations,
    feedEntries, feedChecks, feedCheckItems,
    batches, feedTypes, forageTypes, batchNutritionalProfiles, settings,
  ] = await Promise.all([
    rows('groups'), rows('animals'), rows('animalClasses'), rows('animalWeightRecords'), rows('animalGroupMemberships'),
    rows('animalCalvingRecords'), rows('animalBreedingRecords'), loadLactation(),
    rows('events'), rows('eventGroupWindows'), rows('eventPaddockWindows'), rows('locations'),
    rows('eventFeedEntries'), rows('eventFeedChecks'), rows('eventFeedCheckItems'),
    rows('batches'), rows('feedTypes'), rows('forageTypes'), rows('batchNutritionalProfiles'), rows('farmSettings'),
  ]);

  if (groupId && !groups.some((g) => g.id === groupId)) {
    throw new ToolError('not_found', 'No such group on this farm.');
  }
  if (animalId && !animals.some((a) => a.id === animalId)) {
    throw new ToolError('not_found', 'No such animal on this farm.');
  }

  const farmSettings = settings[0] ?? null;
  const win = resolveWindow(args, farmSettings, facts.asOf);
  const unitSystem = facts.unitSystem;

  const ani1Fn = getCalcByName('ANI-1').fn;
  const ani2Fn = getCalcByName('ANI-2').fn;
  const ani3Fn = getCalcByName('ANI-3').fn;
  const aniAuFn = getCalcByName('ANI-AU').fn;
  const aniAdaFn = getCalcByName('ANI-ADA').fn;
  const aniLacFn = getCalcByName('ANI-LAC').fn;

  const classesById = Object.fromEntries(animalClasses.map((c) => [c.id, c]));
  const animalsById = new Map(animals.map((a) => [a.id, a]));
  const lacCtx = { calvingRecords, animals, animalClasses, animalLactationPeriods: lactation.rows };

  const metricCtx = {
    events, paddockWindows, groupWindows, memberships, animals,
    animalClasses, animalWeightRecords, calvingRecords,
    animalLactationPeriods: lactation.rows,
    locations, feedEntries, feedChecks, feedCheckItems,
    batches, feedTypes, forageTypes, batchNutritionalProfiles,
    farmSettings, windowStart: win.start, windowEnd: win.end, today: facts.asOf,
  };

  const computed = withZone(facts.tz, () => inMetricsPass(() => {
    const unknown = [];
    if (lactation.unknown) unknown.push('lactation-periods-not-included');

    const intervals = deriveBullExposureIntervals({
      animals, animalClasses, memberships, eventGroupWindows: groupWindows,
    });
    const protocols = resolveAllPregCheckProtocols(farmSettings);

    const farmLocRows = buildLocationMetricRows(locations, metricCtx);
    const farmForageAuds = summarizeForageAuds(farmLocRows, aniAdaFn, unitSystem);

    const weaningTargetFor = (animal) => {
      if (!animal || animal.weaned === true || !animal.birthDate) return null;
      const cls = classesById[animal.classId];
      if (!cls || !OFFSPRING_ROLES.has(cls.role)) return null;
      const days = Number(cls.weaningAgeDays);
      if (!Number.isFinite(days) || days <= 0) return null;
      return {
        animal_id: animal.id,
        name: animalLabel(animal),
        birth_date: String(animal.birthDate).slice(0, 10),
        weaning_age_days: days,
        target_weaning_date: ani3Fn({ birthDate: animal.birthDate, weaningAgeDays: days }),
      };
    };

    const reproForFemale = (animal) => {
      const cls = classesById[animal.classId];
      if (!animal || animal.sex !== 'female' || animal.active === false || animal.cullDate) return null;
      if (!cls || !isBreedingSpecies(cls.species) || !FEMALE_ROLE_FAMILY[cls.role]) return null;
      const femaleIntervals = includedIntervalsForFemale(intervals, animal.id);
      const protocol = resolvePregCheckProtocol(farmSettings, cls.species);
      const pregCheckDue = isPregnancyCheckMember({
        animal, animalClass: cls, intervals, calvingRecords, protocol, farmSettings, asOfDate: facts.asOf,
      });
      const band = dueBandForFemale({
        animal, animalClass: cls, intervals, breedingRecords, calvingRecords, farmSettings, asOfDate: facts.asOf,
      });
      return {
        animal_id: animal.id,
        name: animalLabel(animal),
        species: cls.species,
        protocol,
        exposure_intervals: femaleIntervals.map((iv) => ({
          start: iv.exposureStart ?? null,
          end: iv.exposureEnd ?? null,
          male_id: iv.bullId ?? null,
          source: iv.source ?? null,
          ambiguity_flag: iv.ambiguity_flag ?? null,
        })),
        preg_check_due: pregCheckDue,
        due_window: {
          expected_calving: band.expectedCalving ?? null,
          earliest_due: band.earliestDue ?? null,
          latest_due: band.latestDue ?? null,
          basis: band.basis ?? null,
        },
      };
    };

    if (scope === 'animal') {
      let targetAnimals;
      if (animalId) {
        targetAnimals = animals.filter((a) => a.id === animalId);
      } else if (groupId) {
        const liveIds = new Set(
          memberships.filter((m) => isMembershipLive(m, groupId, win.countedThrough)).map((m) => m.animalId)
        );
        targetAnimals = animals.filter((a) => liveIds.has(a.id));
      } else {
        targetAnimals = animals.filter((a) => a.active !== false && !a.cullDate);
      }

      const outRows = targetAnimals.map((a) => {
        const cls = classesById[a.classId] ?? null;
        const head = animalHeadCount(a);
        const latestW = latestWeightForAnimal(animalWeightRecords, a.id, win.countedThrough);
        // B1: a bulk lot's weight record is the lot total (animal-days.js); the class default is per head.
        const recorded = typeof latestW?.weightKg === 'number' && Number.isFinite(latestW.weightKg) ? latestW.weightKg : null;
        let weightKg;
        if (recorded != null) {
          weightKg = a.isBulk === true ? (head > 0 ? recorded / head : null) : recorded;
        } else {
          weightKg = classDefaultWeight(cls);
        }
        const totalWeightKg = recorded != null && a.isBulk === true ? recorded : (weightKg != null ? head * weightKg : null);
        const au = head > 0 && weightKg != null && weightKg > 0 ? aniAuFn({ headCount: head, avgWeightKg: weightKg }) : null;
        if (weightKg == null) unknown.push('animal-weight-unknown');

        const lac = a.isBulk
          ? (() => {
              const lacHeads = lactatingHeadsOnLot(a, win.countedThrough, lactation.rows);
              return { lactating: lacHeads > 0, since: null, lactating_head: lacHeads, dry_head: Math.max(0, head - lacHeads) };
            })()
          : (() => {
              const st = aniLacFn({ animal: a, dateStr: win.countedThrough, ctx: lacCtx });
              return { lactating: st.lactating, since: st.since ?? null, lactating_head: st.lactating ? head : 0, dry_head: st.lactating ? 0 : head };
            })();

        const dmiPct = lac.lactating && cls?.dmiPctLactating != null
          ? Number(cls.dmiPctLactating)
          : (cls?.dmiPctDry != null ? Number(cls.dmiPctDry) : (cls?.dmiPct != null ? Number(cls.dmiPct) : null));
        const totals = head > 0 && weightKg != null && dmiPct != null
          ? ani1Fn({ entries: [{ headCount: head, avgWeightKg: weightKg, dmiPct }] })
          : null;

        const animalMems = memberships.filter((m) => m.animalId === a.id);
        const memWindows = animalMems
          .map((m) => ({
            headCount: head,
            daysInWindow: overlapDays(
              m.dateJoined ? String(m.dateJoined).slice(0, 10) : win.start,
              inclusiveEnd(m.dateLeft, win.countedThrough),
              win.start,
              win.countedThrough,
            ),
          }))
          .filter((w) => w.daysInWindow > 0);
        const animalDays = ani2Fn({ windows: memWindows });

        return {
          animal_id: a.id,
          name: animalLabel(a),
          class_id: a.classId ?? null,
          class_name: cls?.name ?? null,
          is_bulk: Boolean(a.isBulk),
          head_count: head,
          weight_kg: weightKg,
          total_weight_kg: totalWeightKg,
          au,
          daily_dmi_target_kg: totals ? totals.totalDmiKgPerDay : null,
          animal_days: animalDays,
          lactation: lac,
          weaning_target: weaningTargetFor(a),
          reproduction: reproForFemale(a),
          display: {
            weight: fmtWeight(weightKg, unitSystem),
            total_weight: fmtWeight(totalWeightKg, unitSystem),
            daily_dmi_target: fmtWeight(totals ? totals.totalDmiKgPerDay : null, unitSystem),
          },
        };
      });

      return { rows: outRows, farm_forage_auds: farmForageAuds, protocols, unknown };
    }

    // Default scope: 'group'
    const targetGroups = groupId
      ? groups.filter((g) => g.id === groupId)
      : groups.filter((g) => !g.archived && !g.archivedAt);
    const demandDate = win.countedThrough;

    const outRows = targetGroups.map((g) => {
      const liveGw = groupWindows.find((gw) => gw.groupId === g.id && gw.dateLeft == null
        && (!gw.dateJoined || gw.dateJoined <= demandDate))
        ?? { id: `group:${g.id}`, groupId: g.id, dateLeft: null, headCount: g.headCount ?? null, avgWeightKg: g.avgWeightKg ?? null };

      const liveHead = getLiveWindowHeadCount(liveGw, { memberships, animals, now: demandDate });
      const d = groupDayDmi(liveGw, demandDate, {
        memberships, animals, animalClasses: classesById, animalWeightRecords, calvingRecords,
        animalLactationPeriods: lactation.rows,
      });

      const headCount = d.head ?? liveHead ?? 0;
      const rawAvgWeightKg = d.avgWeightKg ?? null;
      // B2: groupDayDmi returns avgWeightKg 0 when no live member has a weight or class default: unknown, not 0.
      const weightKnown = headCount === 0 || (rawAvgWeightKg != null && rawAvgWeightKg > 0);
      const avgWeightKg = weightKnown ? rawAvgWeightKg : null;
      const totalWeightKg = headCount === 0 ? 0 : (weightKnown ? headCount * avgWeightKg : null);
      const dailyDmiTargetKg = headCount > 0 && weightKnown ? d.kg : null;
      const au = headCount === 0 ? 0 : (weightKnown ? aniAuFn({ headCount, avgWeightKg }) : null);
      if (!weightKnown) unknown.push('group-weight-unknown');
      if (headCount > 0 && dailyDmiTargetKg == null) unknown.push('group-demand-unknown');

      // ANI-2: membership-weighted animal-days over [win.start, win.countedThrough]
      const groupMems = memberships.filter((m) => m.groupId === g.id);
      let animalDaysWindows;
      if (groupMems.length > 0) {
        animalDaysWindows = groupMems
          .map((m) => {
            const a = animalsById.get(m.animalId);
            const start = m.dateJoined ? String(m.dateJoined).slice(0, 10) : win.start;
            const end = inclusiveEnd(m.dateLeft, win.countedThrough);
            return { headCount: animalHeadCount(a), daysInWindow: overlapDays(start, end, win.start, win.countedThrough) };
          })
          .filter((w) => w.daysInWindow > 0);
      } else {
        animalDaysWindows = groupWindows
          .filter((gw) => gw.groupId === g.id)
          .map((gw) => {
            const start = gw.dateJoined ? String(gw.dateJoined).slice(0, 10) : win.start;
            const end = inclusiveEnd(gw.dateLeft, win.countedThrough);
            return { headCount: gw.headCount ?? 0, daysInWindow: overlapDays(start, end, win.start, win.countedThrough) };
          })
          .filter((w) => w.daysInWindow > 0);
      }
      const animalDays = ani2Fn({ windows: animalDaysWindows });

      // Forage-only AUDs & AUD/ac (OI-0343) for events this group participated in
      const groupEventIds = new Set(groupWindows.filter((gw) => gw.groupId === g.id).map((gw) => gw.eventId));
      const groupEvents = events.filter((ev) => groupEventIds.has(ev.id));
      const groupLocRows = groupEvents.length > 0
        ? buildLocationMetricRows(locations, { ...metricCtx, events: groupEvents })
        : [];
      const forageAuds = summarizeForageAuds(groupLocRows, aniAdaFn, unitSystem);
      if (!forageAuds.known) unknown.push('forage-auds-unknown');
      else if (forageAuds.partial) unknown.push('forage-auds-partial');

      // Live members on demandDate for ANI-LAC, ANI-3, and REP-1
      const liveMems = memberships.filter((m) => isMembershipLive(m, g.id, demandDate));
      const liveMembers = liveMems.map((m) => animalsById.get(m.animalId)).filter(Boolean);

      let lactatingHead = 0;
      let dryHead = 0;
      const weaningTargets = [];
      const reproFemales = [];
      for (const a of liveMembers) {
        const h = animalHeadCount(a);
        if (a.isBulk) {
          const lacHeads = lactatingHeadsOnLot(a, demandDate, lactation.rows);
          lactatingHead += lacHeads;
          dryHead += Math.max(0, h - lacHeads);
        } else {
          const st = aniLacFn({ animal: a, dateStr: demandDate, ctx: lacCtx });
          if (st.lactating) lactatingHead += h;
          else dryHead += h;
        }
        const wt = weaningTargetFor(a);
        if (wt) weaningTargets.push(wt);
        const rf = reproForFemale(a);
        if (rf) reproFemales.push(rf);
      }

      const dueWithin30 = damsDueWithin({
        animals: liveMembers,
        animalClasses,
        intervals,
        breedingRecords,
        calvingRecords,
        farmSettings,
        asOfDate: facts.asOf,
        days: 30,
      });

      return {
        group_id: g.id,
        name: g.name ?? null,
        head_count: headCount,
        total_weight_kg: totalWeightKg,
        avg_weight_kg: avgWeightKg,
        daily_dmi_target_kg: dailyDmiTargetKg,
        dmi_basis: d.basis ?? null,
        au,
        animal_days: animalDays,
        forage_auds: forageAuds,
        lactation: {
          as_of: demandDate,
          lactating_head: lactatingHead,
          dry_head: dryHead,
        },
        weaning_targets: weaningTargets,
        reproduction: {
          protocols,
          preg_check_due_count: reproFemales.filter((f) => f.preg_check_due).length,
          due_within_30_days_ids: dueWithin30,
          females: reproFemales,
        },
        display: {
          total_weight: fmtWeight(totalWeightKg, unitSystem),
          avg_weight: fmtWeight(avgWeightKg, unitSystem),
          daily_dmi_target: fmtWeight(dailyDmiTargetKg, unitSystem),
          auds_per_area: forageAuds.display.auds_per_area,
        },
      };
    });

    return { rows: outRows, farm_forage_auds: farmForageAuds, protocols, unknown };
  }));

  return finish(facts, {
    calcIds,
    unknown: [...new Set(computed.unknown)],
    rows: computed.rows.length,
    table: scope === 'animal' ? 'animals' : 'groups',
    scope,
    window: {
      start: win.start,
      end: win.end,
      counted_through: win.countedThrough,
      source: win.source,
    },
    farm_forage_auds: computed.farm_forage_auds,
    reproduction_protocols: computed.protocols,
    items: computed.rows,
  });
}
