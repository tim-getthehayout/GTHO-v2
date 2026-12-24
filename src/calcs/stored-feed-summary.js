/**
 * @file Pure, store-free stored-feed plan summary composer (OI-0297 PR-1).
 * Extracted from src/features/feed/stored-feed-plan-card.js so the Feed budget screen
 * and the connector's stored_feed_budget tool run the exact same composition on rows.
 * Requires today (YYYY-MM-DD); never falls back to getLocalTodayStr() or reads the store.
 */
import { deriveEventStartDate } from '../features/events/rotation-calendar/location-metrics.js';
import { computeFeedRunRate } from './feed-run-rate.js';
import { computeStoredForageForecast } from './stored-forage-forecast.js';
import {
  currentLock, lockHistory, effectivePlanRows, computeLockVariance,
} from './stored-forage-lock.js';
import { storedFedByDate, onHandDmPrice, computeStoredForageCost } from './stored-forage-cost.js';
import {
  planForFarm, farmStoredDmiByDate, summarizeStoredFeedPlan, planDates,
} from './stored-feed-plan.js';

const startDecorated = new WeakSet();

/**
 * #543: events carry no dateIn (dropped in migration 028), so eventOpenOn never sees them open and
 * the herd need comes out 0. Decorate each event with its derived start (earliest paddock or group
 * window, deriveEventStartDate) once; an array this returns is not decorated again.
 */
export function eventsWithStart(ctx) {
  const events = ctx?.events || [];
  if (startDecorated.has(events)) return events;
  const byEvent = (rows) => {
    const map = new Map();
    for (const row of rows || []) {
      if (!map.has(row.eventId)) map.set(row.eventId, []);
      map.get(row.eventId).push(row);
    }
    return map;
  };
  const paddocks = byEvent(ctx?.paddockWindows);
  const groups = byEvent(ctx?.groupWindows);
  const out = events.map((event) => {
    const dateIn = deriveEventStartDate(event.id, {
      paddockWindows: paddocks.get(event.id) || [],
      groupWindows: groups.get(event.id) || [],
      event,
    }) || event.dateIn;
    return dateIn && dateIn !== event.dateIn ? { ...event, dateIn } : event;
  });
  startDecorated.add(out);
  return out;
}

/** #436 need(d) inputs from a farm context (same shape the plan summary uses). */
export function demandOptsFromCtx(ctx) {
  return {
    groupWindows: ctx.groupWindows,
    memberships: ctx.memberships,
    animals: ctx.animals,
    animalClasses: ctx.animalClasses,
    animalWeightRecords: ctx.animalWeightRecords,
    calvingRecords: ctx.calvingRecords,
    animalLactationPeriods: ctx.animalLactationPeriods,
    events: eventsWithStart(ctx),
    groups: ctx.groups,
  };
}

/** Build the per-farm context from plain row arrays. today (YYYY-MM-DD) is required. */
export function buildFarmPlanCtx(farmId, rows, today) {
  if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    throw new Error('buildFarmPlanCtx requires today (YYYY-MM-DD)');
  }
  const farmEvents = (rows?.events ?? []).filter((e) => e.farmId === farmId);
  const eventIds = new Set(farmEvents.map((e) => e.id));
  const sameEvent = (row) => eventIds.has(row.eventId);
  const groupWindows = (rows?.eventGroupWindows ?? rows?.groupWindows ?? []).filter(sameEvent);
  const paddockWindows = (rows?.eventPaddockWindows ?? rows?.paddockWindows ?? []).filter(sameEvent);
  const events = eventsWithStart({ events: farmEvents, paddockWindows, groupWindows });
  return {
    today,
    farmId,
    events,
    groupWindows,
    paddockWindows,
    memberships: rows?.animalGroupMemberships ?? rows?.memberships ?? [],
    animals: rows?.animals ?? [],
    animalClasses: rows?.animalClasses ?? [],
    animalWeightRecords: rows?.animalWeightRecords ?? [],
    calvingRecords: rows?.animalCalvingRecords ?? rows?.calvingRecords ?? [],
    animalLactationPeriods: rows?.animalLactationPeriods ?? [],
    locations: rows?.locations ?? [],
    groups: rows?.groups ?? [],
    feedEntries: (rows?.eventFeedEntries ?? rows?.feedEntries ?? []).filter(sameEvent),
    feedChecks: (rows?.eventFeedChecks ?? rows?.feedChecks ?? []).filter(sameEvent),
    feedCheckItems: rows?.eventFeedCheckItems ?? rows?.feedCheckItems ?? [],
    batches: rows?.batches ?? [],
    feedTypes: rows?.feedTypes ?? [],
  };
}

/** OI-0224 residual at close over the period to date: { dmKg, eventsClosed }, or null on error. */
function wasteFor(ctx, periodStart, periodEnd) {
  const today = ctx.today && ctx.today < periodEnd ? ctx.today : periodEnd;
  const days = Math.max(planDates(periodStart, today).length, 1);
  const events = ctx.events.map((event) => ({
    id: event.id,
    dateIn: deriveEventStartDate(event.id, {
      paddockWindows: ctx.paddockWindows.filter((w) => w.eventId === event.id),
      groupWindows: ctx.groupWindows.filter((w) => w.eventId === event.id),
      event,
    }) || event.dateIn,
    dateOut: event.dateOut ?? null,
  }));
  try {
    const result = computeFeedRunRate({
      today,
      days,
      periodStart,
      events,
      entries: ctx.feedEntries,
      checks: ctx.feedChecks,
      items: ctx.feedCheckItems,
      batches: Object.fromEntries(ctx.batches.map((b) => [b.id, b])),
      feedTypes: Object.fromEntries(ctx.feedTypes.map((ft) => [ft.id, ft])),
      groupWindows: ctx.groupWindows,
      memberships: ctx.memberships,
      animals: ctx.animals,
      animalWeightRecords: ctx.animalWeightRecords,
      calvingRecords: ctx.calvingRecords,
      animalLactationPeriods: ctx.animalLactationPeriods,
      animalClasses: Object.fromEntries(ctx.animalClasses.map((c) => [c.id, c])),
      groups: ctx.groups,
      paddockWindows: ctx.paddockWindows,
      locations: Object.fromEntries(ctx.locations.map((l) => [l.id, l])),
    });
    const kg = result?.residual?.dmKg;
    return { dmKg: kg == null || !Number.isFinite(kg) ? null : kg, eventsClosed: result?.residual?.eventsClosed ?? 0 };
  } catch {
    return null;
  }
}

/**
 * Pure composer matching computeFarmPlanSummary in stored-feed-plan-card.js.
 * @param {{
 *   farmId: string,
 *   rows: object,
 *   today: string,
 *   planLockReleased?: boolean,
 * }} input
 */
export function computeFarmPlanSummaryCore({ farmId, rows, today, planLockReleased = true }) {
  if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    throw new Error('computeFarmPlanSummaryCore requires today (YYYY-MM-DD)');
  }
  if (!farmId) return null;
  const plans = rows?.storedFeedPlans ?? [];
  const plan = planForFarm(plans, farmId, today);
  if (!plan) return { plan: null, rows: [], summary: summarizeStoredFeedPlan({ plan: null }) };
  const liveRows = (rows?.storedFeedPlanRows ?? []).filter((r) => r.planId === plan.id);
  const allLocks = planLockReleased ? (rows?.storedFeedPlanLocks ?? []) : [];
  const lock = planLockReleased ? currentLock(allLocks, plan.id) : null;
  const effRows = effectivePlanRows({ lock, rows: liveRows });
  const ctx = buildFarmPlanCtx(farmId, rows, today);
  const waste = wasteFor(ctx, plan.periodStart, plan.periodEnd);
  const eatenByDate = farmStoredDmiByDate({
    ...ctx, from: plan.periodStart, to: plan.periodEnd, today,
  });
  const demandOpts = demandOptsFromCtx(ctx);
  const summary = summarizeStoredFeedPlan({
    plan, rows: effRows, eatenByDate, today,
    needForDate: { today, demandOpts },
    wasteKg: waste ? waste.dmKg : null,
  });
  const adjustments = rows?.batchAdjustments ?? [];
  const balances = rows?.batchLocationBalances ?? [];
  const forecast = computeStoredForageForecast({
    plan, rows: effRows, today,
    batches: ctx.batches, feedTypes: ctx.feedTypes,
    adjustments, balances,
    needForDate: { today, demandOpts },
  });
  const fedByDate = storedFedByDate({
    entries: ctx.feedEntries, batches: ctx.batches, from: plan.periodStart, to: plan.periodEnd, today,
  });
  const cost = computeStoredForageCost({
    summary, fedByDate, today, forecast,
    onHandPrice: onHandDmPrice({ batches: ctx.batches, feedTypes: ctx.feedTypes }),
  });
  const variance = lock ? computeLockVariance({
    lock, rows: effRows, today, batches: ctx.batches, feedTypes: ctx.feedTypes,
    adjustments, balances, entries: ctx.feedEntries,
    needForDate: { today, demandOpts },
  }) : null;
  const eatenMixed = [...eatenByDate.values()].some((v) => v.mixed);
  const locks = planLockReleased ? lockHistory(allLocks, plan.id) : [];
  return {
    plan, rows: effRows, liveRows, lock, locks, variance, eatenMixed,
    summary, forecast, cost, ctx, waste,
    pace: { plan, rows: effRows, eatenByDate, fedByDate, today },
  };
}
