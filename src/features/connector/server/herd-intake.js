/**
 * @file Connector named read: herd_intake (OI-0297 P3, PR-1).
 * Scope: 'event' (default) | 'group' | 'paddock'.
 * Computes DMI-1, DMI-1a, DMI-2..DMI-7, DMI-9, DMI-10, FED-7, FED-25, FED-27
 * strictly through the shared calc modules and registry functions.
 * Event-scope stocking efficiency has no event-level source and stays null.
 * Always says "pasture DM eaten" (never production, growth, or yield).
 */
import {
  buildLocationMetricRows, computeLocationMetrics, deriveEventStartDate, deriveEventStartTime, isManagementLocation,
} from '../../events/rotation-calendar/location-metrics.js';
import { groupDayDmi } from '../../../calcs/window-helpers.js';
import { allocatedIntake } from '../../../calcs/allocated-intake.js';
import { computeEventDmiActual, projectMeasuredRunout } from '../../../calcs/event-dmi-actual.js';
import { projectEventFeedDays, formatFeedRemainingLabel } from '../../../calcs/event-feed-days.js';
import { f1HaySpans } from '../../../calcs/f1-close-allocation.js';
import { computeFeedRunRate, DEFAULT_RUN_RATE_DAYS } from '../../../calcs/feed-run-rate.js';
import { feedCheckPlausibility } from '../../../calcs/feed-check-plausibility.js';
import { replayFeedPools } from '../../../calcs/feed-pools.js';
import { getCalcByName } from '../../../utils/calc-registry.js';
import { formatMeasure, formatPerArea } from '../../../utils/units-core.js';
import { presenceDaysBetween, withZone } from '../../../calcs/primitives/time.js';
import { rowInstant } from '../../../utils/date-utils.js';
import { inMetricsPass } from '../../../calcs/metrics-memo.js';
import { isLactationPeriodsReleased, LACTATION_PERIODS_SCHEMA_VERSION } from '../../../data/schema-release.js';
import { ToolError } from './tools-errors.js';
import { createRowLoader } from './read-rows.js';
import { resolveWindow } from './window-resolve.js';

const SCOPES = ['event', 'group', 'paddock'];

function intakeFields(intake, unitSystem, dmi4Fn) {
  const split = intake.known && intake.pastureKg != null && intake.storedKg != null
    ? dmi4Fn({ totalDmiKg: intake.pastureKg + intake.storedKg, storedConsumedKg: intake.storedKg, availablePastureDmKg: null })
    : null;
  return {
    stored_dm_fed: {
      kg: intake.storedKg,
      display: fmtKg(intake.storedKg, unitSystem),
    },
    pasture_dm_eaten: {
      label: 'Pasture DM eaten (implied grazing intake; not growth or yield)',
      known: intake.known,
      partial: intake.partial,
      kg: intake.pastureKg,
      display: fmtKg(intake.pastureKg, unitSystem),
    },
    split_pct: split ? {
      pasture_pct: split.pasturePct ?? null,
      stored_pct: split.pasturePct == null ? null : 100 - split.pasturePct,
    } : null,
  };
}

function fmtKg(kg, unitSystem) {
  return kg == null || !Number.isFinite(kg) ? null : formatMeasure(kg, 'weight', { unitSystem });
}
function fmtKgPerArea(kgPerHa, unitSystem) {
  return kgPerHa == null || !Number.isFinite(kgPerHa) ? null : formatPerArea(kgPerHa, 'weight', { unitSystem });
}

export async function handleHerdIntake(args, ctx, helpers) {
  const { onlyArgs, uuidArg, farmFacts, finish, calcIds } = helpers;
  onlyArgs(args, ['scope', 'event_id', 'group_id', 'location_id', 'window_start', 'window_end', 'as_of']);

  const scope = args?.scope ?? 'event';
  if (typeof scope !== 'string' || !SCOPES.includes(scope)) {
    throw new ToolError('validation', 'scope must be one of: event, group, paddock.');
  }
  const eventId = uuidArg(args, 'event_id', { optional: true });
  const groupId = uuidArg(args, 'group_id', { optional: true });
  const locationId = uuidArg(args, 'location_id', { optional: true });

  const rows = createRowLoader({ ...ctx, tool: 'herd_intake' });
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
    locations, events, groups, paddockWindows, groupWindows, memberships, animals,
    animalClasses, animalWeightRecords, calvingRecords, lactation,
    feedEntries, feedChecks, feedCheckItems, batches, feedTypes,
    forageTypes, paddockObservations, batchNutritionalProfiles, settings,
  ] = await Promise.all([
    rows('locations'), rows('events'), rows('groups'), rows('eventPaddockWindows'), rows('eventGroupWindows'),
    rows('animalGroupMemberships'), rows('animals'), rows('animalClasses'), rows('animalWeightRecords'),
    rows('animalCalvingRecords'), loadLactation(),
    rows('eventFeedEntries'), rows('eventFeedChecks'), rows('eventFeedCheckItems'),
    rows('batches'), rows('feedTypes'), rows('forageTypes'), rows('paddockObservations'),
    rows('batchNutritionalProfiles'), rows('farmSettings'),
  ]);

  if (eventId && !events.some((e) => e.id === eventId)) throw new ToolError('not_found', 'No such event on this farm.');
  if (groupId && !groups.some((g) => g.id === groupId)) throw new ToolError('not_found', 'No such group on this farm.');
  if (locationId && !locations.some((l) => l.id === locationId)) throw new ToolError('not_found', 'No such location on this farm.');

  const farmSettings = settings[0] ?? null;
  const win = resolveWindow(args, farmSettings, facts.asOf);
  const unitSystem = facts.unitSystem;

  const metricCtx = {
    events, paddockWindows, groupWindows, memberships, animals,
    animalClasses, animalWeightRecords, calvingRecords,
    animalLactationPeriods: lactation.rows,
    locations, feedEntries, feedChecks, feedCheckItems,
    batches, feedTypes, forageTypes, batchNutritionalProfiles,
    farmSettings, windowStart: win.start, windowEnd: win.end, today: facts.asOf,
  };

  const dmi8Fn = getCalcByName('DMI-8').fn;
  const for4Fn = getCalcByName('FOR-4').fn;
  const dmi3Fn = getCalcByName('DMI-3').fn;
  const dmi4Fn = getCalcByName('DMI-4').fn;
  const dmi6Fn = getCalcByName('DMI-6').fn;

  const batchesById = Object.fromEntries(batches.map((b) => [b.id, b]));
  const feedTypesById = Object.fromEntries(feedTypes.map((ft) => [ft.id, ft]));
  const classesById = Object.fromEntries(animalClasses.map((c) => [c.id, c]));
  const locationsById = Object.fromEntries(locations.map((l) => [l.id, l]));
  // projectEventFeedDays reads loc.areaHa and forage keyed by location id.
  // Keep locationsById for allocatedIntake, computeEventDmiActual, and plausibility.
  const forageById = Object.fromEntries(forageTypes.map((ft) => [ft.id, ft]));
  const outlookLocations = {};
  const outlookForageTypes = {};
  for (const loc of locations) {
    outlookLocations[loc.id] = { ...loc, areaHa: loc.areaHectares ?? loc.areaHa };
    const ft = loc.forageTypeId ? forageById[loc.forageTypeId] : null;
    if (ft) {
      outlookForageTypes[loc.id] = {
        dmKgPerCmPerHa: ft.dmKgPerCmPerHa,
        minResidualHeightCm: ft.minResidualHeightCm,
        utilizationPct: ft.utilizationPct,
      };
    }
  }
  const outlookObservations = paddockObservations.filter((o) => o.type === 'open' && o.source === 'event');

  const computed = withZone(facts.tz, () => inMetricsPass(() => {
    const unknown = [];
    if (lactation.unknown) unknown.push('lactation-periods-not-included');

    if (scope === 'paddock') {
      const targetLocs = locationId
        ? [locations.find((l) => l.id === locationId)]
        : null;
      const metricRows = targetLocs
        ? targetLocs.map((loc) => ({ loc, m: isManagementLocation(loc, { includeArchived: true }) ? computeLocationMetrics(loc, metricCtx) : null }))
        : buildLocationMetricRows(locations, metricCtx).map((m) => ({ loc: locationsById[m.locationId], m }));

      const outRows = metricRows.map(({ loc, m }) => {
        if (!m) {
          unknown.push('not-a-pasture-paddock');
          return {
            location_id: loc.id, name: loc.name ?? null, eligible: false,
            pasture_dm_eaten: null, stored_dm_fed: null, stocking_efficiency: null,
          };
        }
        const totalDmiKg = (m.dmiKg ?? 0) + (m.storedFeedDmiKg ?? 0);
        const split = m.dmiKnown ? dmi4Fn({ totalDmiKg, storedConsumedKg: m.storedFeedDmiKg ?? 0, availablePastureDmKg: null }) : null;
        if (!m.dmiKnown) unknown.push('pasture-dm-unknown');
        else if (m.dmiPartial) unknown.push('pasture-dm-partial');
        return {
          location_id: m.locationId,
          name: loc?.name ?? null,
          eligible: true,
          counted_days: m.countedDays,
          stored_dm_fed: {
            kg: m.storedFeedDmiKg,
            display: fmtKg(m.storedFeedDmiKg, unitSystem),
          },
          pasture_dm_eaten: {
            label: 'Pasture DM eaten (implied grazing intake; not growth or yield)',
            known: m.dmiKnown,
            partial: m.dmiPartial,
            kg: m.dmiKg,
            kg_per_ha: m.dmiPerHa,
            display: { dm: fmtKg(m.dmiKg, unitSystem), dm_per_area: fmtKgPerArea(m.dmiPerHa, unitSystem) },
          },
          split_pct: split ? {
            pasture_pct: split.pasturePct ?? null,
            stored_pct: split.pasturePct == null ? null : 100 - split.pasturePct,
          } : null,
          stocking_efficiency: m.audsKnown && m.auds != null ? {
            actual_auds: m.auds,
            partial: Boolean(m.audsPartial),
          } : null,
        };
      });
      return { rows: outRows, unknown };
    }

    if (scope === 'group') {
      const targetGroups = groupId ? groups.filter((g) => g.id === groupId) : groups.filter((g) => !g.archived);
      const demandDate = win.countedThrough;
      const outRows = targetGroups.map((g) => {
        // App live-window demand (groupDayDmi): live head count (bulk lots count their
        // bulkHeadCount), head-weighted average weight, and the weight-weighted,
        // lactation-aware member DMI % mix. An open group window on the demand date
        // is used when there is one; otherwise a live window for the group.
        const liveGw = groupWindows.find((gw) => gw.groupId === g.id && gw.dateLeft == null
          && (!gw.dateJoined || gw.dateJoined <= demandDate))
          ?? { id: `group:${g.id}`, groupId: g.id, dateLeft: null, headCount: g.headCount ?? null, avgWeightKg: g.avgWeightKg ?? null };
        const d = groupDayDmi(liveGw, demandDate, {
          memberships, animals, animalClasses: classesById, animalWeightRecords, calvingRecords,
          animalLactationPeriods: lactation.rows,
        });
        const headCount = d.head ?? 0;
        const avgWeightKg = d.avgWeightKg ?? null;
        const demandDmKgPerDay = headCount > 0 && avgWeightKg > 0 ? d.kg : null;
        if (demandDmKgPerDay == null) unknown.push('group-demand-unknown');
        const intake = allocatedIntake({
          events, metricCtx, windowStart: win.start, countedThrough: win.countedThrough, groupId: g.id,
        });
        if (!intake.known) unknown.push('pasture-dm-unknown');
        else if (intake.partial) unknown.push('pasture-dm-partial');
        return {
          group_id: g.id,
          name: g.name ?? null,
          head_count: headCount,
          avg_weight_kg: avgWeightKg,
          demand_dm: {
            kg_per_day: demandDmKgPerDay,
            display: fmtKg(demandDmKgPerDay, unitSystem),
          },
          ...intakeFields(intake, unitSystem, dmi4Fn),
        };
      });
      return { rows: outRows, unknown };
    }

    // Default scope: 'event'. No event-level AUD source exists, so the null is stated once.
    unknown.push('event-stocking-efficiency-unavailable');
    const candidateEvents = eventId
      ? events.filter((e) => e.id === eventId)
      : events.filter((e) => {
          const evPws = paddockWindows.filter((pw) => pw.eventId === e.id);
          const evGws = groupWindows.filter((gw) => gw.eventId === e.id);
          const start = deriveEventStartDate(e.id, { paddockWindows: evPws, groupWindows: evGws, event: e }) || e.dateIn;
          const end = e.dateOut || facts.asOf;
          if (!start) return !e.dateOut;
          return start <= win.end && end >= win.start;
        });

    const outRows = candidateEvents.map((ev) => {
      const evPws = paddockWindows.filter((pw) => pw.eventId === ev.id);
      const evGws = groupWindows.filter((gw) => gw.eventId === ev.id);
      const evEntries = feedEntries.filter((fe) => fe.eventId === ev.id);
      const evChecks = feedChecks.filter((fc) => fc.eventId === ev.id);
      const evCheckIds = new Set(evChecks.map((fc) => fc.id));
      const evCheckItems = feedCheckItems.filter((ci) => evCheckIds.has(ci.feedCheckId));
      const dateIn = deriveEventStartDate(ev.id, { paddockWindows: evPws, groupWindows: evGws, event: ev }) || ev.dateIn || null;

      const evWithStart = { ...ev, dateIn };
      const feedDays = !ev.dateOut ? projectEventFeedDays({
        dmi8Fn, for4Fn, today: facts.asOf,
        ctx: {
          event: evWithStart,
          feedEntries: evEntries,
          feedChecks: evChecks,
          feedCheckItems: evCheckItems,
          batches: batchesById,
          feedTypes: feedTypesById,
          groupWindows: evGws,
          memberships, animals, animalWeightRecords,
          animalClasses: classesById,
          calvingRecords,
          animalLactationPeriods: lactation.rows,
          paddockWindows: evPws,
          observations: outlookObservations,
          forageTypes: outlookForageTypes,
          locations: outlookLocations,
          groups,
        },
      }) : null;

      const actual = computeEventDmiActual({
        event: evWithStart,
        feedEntries: evEntries,
        feedChecks: evChecks,
        feedCheckItems: evCheckItems,
        paddockWindows: evPws,
        groupWindows: evGws,
        memberships, animals, animalWeightRecords,
        animalClasses: classesById,
        calvingRecords,
        animalLactationPeriods: lactation.rows,
        locations: locationsById,
        batches: batchesById,
        feedTypes: feedTypesById,
      }, { today: facts.asOf });

      const nowMs = actual?.show ? ctx.now() : null;
      const runout = actual?.show
        ? projectMeasuredRunout(actual, {
            event: evWithStart,
            feedEntries: evEntries,
            feedChecks: evChecks,
            feedCheckItems: evCheckItems,
            batches: batchesById,
            feedTypes: feedTypesById,
          }, { now: nowMs })
        : null;

      // Latest check by rowInstant for FED-7. event_feed_checks rows carry date + time (no checkedAt).
      const checkInstant = (c) => rowInstant(c.date, c.time);
      const sortedChecks = [...evChecks].sort((a, b) => checkInstant(b).localeCompare(checkInstant(a)));
      const latestCheck = sortedChecks[0] ?? null;
      const latestItems = latestCheck ? evCheckItems.filter((ci) => ci.feedCheckId === latestCheck.id) : [];
      // DMI-1a started units: each pool's live quantity, then one sum for the event.
      // Replay applies the per-pool anchor (latest check that names that pool), signed
      // entries at or after that anchor, and skips residual rows. Unknown mass stays null.
      const pools = replayFeedPools({
        eventId: ev.id,
        entries: evEntries,
        checks: evChecks,
        items: evCheckItems,
        batches: batchesById,
        feedTypes: feedTypesById,
      });
      let startedUnits = 0;
      for (const pool of pools.values()) {
        if (pool.q == null) {
          startedUnits = null;
          break;
        }
        startedUnits += pool.q;
      }

      // F1 close allocation (FED-27). Spans key on eventId and the derived open clock.
      const f1 = f1HaySpans({
        eventId: ev.id,
        openDate: dateIn,
        openTime: deriveEventStartTime(ev.id, dateIn, { paddockWindows: evPws, groupWindows: evGws }),
        feedEntries: evEntries,
        feedChecks: evChecks,
        feedCheckItems: evCheckItems,
        batches: batchesById,
        feedTypes: feedTypesById,
        dateOut: ev.dateOut ?? null,
      });

      // Plausibility check (FED-7) on latest check if present
      let plausibility = null;
      if (latestCheck && latestItems.length > 0) {
        try {
          plausibility = feedCheckPlausibility({
            poolInput: { eventId: ev.id, entries: evEntries, checks: evChecks, items: evCheckItems, batches: batchesById, feedTypes: feedTypesById },
            proposedCheck: { id: latestCheck.id, items: latestItems },
            event: evWithStart, paddockWindows: evPws, locations: locationsById,
            groupWindows: evGws, memberships, animals, animalClasses: classesById, animalWeightRecords,
            calvingRecords, animalLactationPeriods: lactation.rows,
          });
        } catch {
          plausibility = [];
        }
      }

      const targetPerDay = feedDays?.demandKg ?? null;
      const actualPerDay = actual?.show ? actual.hayKgPerDay : null;
      const variance = (actual?.show && actual.hayKgPerDay != null && targetPerDay != null && targetPerDay > 0)
        ? dmi6Fn({ actualConsumedKg: actual.hayKgPerDay, expectedDmiKg: targetPerDay })
        : null;

      // DMI-3 is the declared calc for this field. A bare number is not a group target.
      const eventDailyDmi = targetPerDay != null ? dmi3Fn({ groupDmiTargets: [{ groupDmiKgPerDay: targetPerDay }] }) : null;

      return {
        event_id: ev.id,
        date_in: dateIn,
        date_out: ev.dateOut ?? null,
        demand_dm: {
          kg_per_day: eventDailyDmi,
          display: fmtKg(eventDailyDmi, unitSystem),
        },
        ...(() => {
          const intake = allocatedIntake({
            events: [ev], metricCtx, windowStart: win.start, countedThrough: win.countedThrough,
          });
          if (!intake.known) unknown.push('pasture-dm-unknown');
          else if (intake.partial) unknown.push('pasture-dm-partial');
          const fields = intakeFields(intake, unitSystem, dmi4Fn);
          return {
            ...fields,
            stored_dm_fed: {
              ...fields.stored_dm_fed,
              f1_span_count: Array.isArray(f1?.eventSpans) ? f1.eventSpans.length : 0,
            },
          };
        })(),
        actual_vs_target: {
          measured_days: actual?.show ? actual.days : 0,
          actual_dm_kg_per_day: actualPerDay,
          basis: actual?.show ? (actual.basis ?? 'latest_interval') : null,
          target_dm_kg_per_day: targetPerDay,
          variance,
          measured_runout_days: !runout?.show
            ? null
            : runout.alreadyPast
              ? 0
              : Math.round(presenceDaysBetween(nowMs, runout.runOutAt.getTime()) * 100) / 100,
          display: {
            actual_per_day: fmtKg(actualPerDay, unitSystem),
            target_per_day: fmtKg(targetPerDay, unitSystem),
          },
        },
        feed_days_left: feedDays ? {
          days: feedDays.days ?? null,
          reason: feedDays.reason ?? null,
          display: feedDays.days != null ? formatFeedRemainingLabel(feedDays.days) : null,
        } : null,
        started_units: startedUnits,
        plausibility: plausibility ?? [],
        stocking_efficiency: null,
      };
    });

    // Farm-level DMI-9 implied pasture DM over the run-rate window
    const run = computeFeedRunRate({
      today: facts.asOf,
      days: DEFAULT_RUN_RATE_DAYS,
      events: events.map((ev) => ({
        id: ev.id,
        dateIn: deriveEventStartDate(ev.id, {
          paddockWindows: paddockWindows.filter((w) => w.eventId === ev.id),
          groupWindows: groupWindows.filter((w) => w.eventId === ev.id),
          event: ev,
        }) || ev.dateIn,
        dateOut: ev.dateOut ?? null,
      })),
      entries: feedEntries,
      checks: feedChecks,
      items: feedCheckItems,
      batches: batchesById,
      feedTypes: feedTypesById,
      groupWindows,
      memberships,
      animals,
      animalWeightRecords,
      calvingRecords,
      animalLactationPeriods: lactation.rows,
      animalClasses: classesById,
      groups,
      paddockWindows,
      locations: locationsById,
    });

    return {
      rows: outRows,
      farm_pasture_dm_eaten: {
        label: 'Pasture DM eaten (implied grazing intake over run-rate window; not growth or yield)',
        window_days: run.windowDays,
        measured_days: run.measuredDays,
        dm_kg_per_day: run.rate?.dmKgPerDay ?? null,
        display: fmtKg(run.rate?.dmKgPerDay ?? null, unitSystem),
      },
      unknown,
    };
  }));

  return finish(facts, {
    calcIds,
    unknown: computed.unknown,
    rows: computed.rows.length,
    table: scope === 'paddock' ? 'locations' : scope === 'group' ? 'groups' : 'events',
    scope,
    window: {
      start: win.start,
      end: win.end,
      counted_through: win.countedThrough,
      source: win.source,
      farm_season: win.farmSeason,
    },
    items: computed.rows,
    ...(computed.farm_pasture_dm_eaten ? { farm_pasture_dm_eaten: computed.farm_pasture_dm_eaten } : {}),
  });
}
