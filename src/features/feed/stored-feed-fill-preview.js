/**
 * @file #506 — per-line preview under each Edit plan row: planned stored DM
 * per day, the main included batch's units (FED-17), and the grazing gap
 * (FED-16 / GT1). Read-only; the calcs are in `calcs/stored-forage-fill.js`.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { formatMeasure } from '../../utils/units.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { FEED_UNIT_LABEL_KEYS } from '../../utils/feed-units.js';
import { needOnDate } from '../../calcs/stored-feed-plan.js';
import { groupWindowsDailyDemand, farmDemandWindowsOn, animalHeadCount } from '../../calcs/window-helpers.js';
import { groupDayMembers } from '../../calcs/primitives/animal-days.js';
import { deriveEventStartDate } from '../events/rotation-calendar/location-metrics.js';
import { previewPlanLine, mainIncludedBatch, unitsForDm, herdNeedForSpan, lineAmountKgPerDay } from '../../calcs/stored-forage-fill.js';
import { eachDate } from '../../calcs/primitives/time.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const startDecorated = new WeakSet();

/**
 * #543: events carry no `dateIn` (dropped in migration 028), so `eventOpenOn` never sees them open and
 * the herd need comes out 0. Decorate each event with its derived start (earliest paddock or group
 * window, `deriveEventStartDate`) once; an array this returns is not decorated again.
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
  const out = events.map(event => {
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
    groupWindows: ctx.groupWindows, memberships: ctx.memberships, animals: ctx.animals,
    animalClasses: ctx.animalClasses, animalWeightRecords: ctx.animalWeightRecords,
    calvingRecords: ctx.calvingRecords,
    animalLactationPeriods: ctx.animalLactationPeriods,
    events: eventsWithStart(ctx), groups: ctx.groups,
  };
}

const WEIGHT = 'weight';
/** True when the line runs from the 1st to the last day of one calendar month. */
export function isCalendarMonthLine(line) {
  const a = line?.startDate;
  const b = line?.endDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(b ?? '')) return false;
  if (a.slice(0, 7) !== b.slice(0, 7) || a.slice(8) !== '01') return false;
  const [y, m] = a.split('-').map(Number);
  return Number(b.slice(8)) === new Date(y, m, 0).getDate();
}

const num = (v, dp) => v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });

function unitLabel(unit) {
  const key = FEED_UNIT_LABEL_KEYS[unit];
  return (key ? t(key) : String(unit)).toLowerCase();
}

/**
 * Previewer for one open Edit plan sheet. Need per date is cached, so editing
 * a line only re-sums its own span. The main batch is read once per open.
 */
export function createPlanLinePreviewer({ ctx, today = getLocalTodayStr() }) {
  const demandOpts = demandOptsFromCtx(ctx);
  const needCache = new Map();
  // #543: the herd is the current active animals on the farm (not culled, not marked inactive).
  const activeAnimals = () => (ctx.animals || []).filter(a => a.active !== false && !a.cullDate && animalHeadCount(a) > 0);
  const needForDate = (date) => {
    if (!needCache.has(date)) needCache.set(date, needOnDate(date, { today, demandOpts }));
    return needCache.get(date);
  };
  // Slice 3 will pass the batch "included in budgeting" flag as `isIncluded`.
  const main = mainIncludedBatch({ batches: getAll('batches'), feedTypes: getAll('feedTypes') });
  const unitSys = getUnitSystem();

  function unitsText(preview, line) {
    const month = isCalendarMonthLine(line);
    if (!main) return null;
    const perDay = unitsForDm(main, preview.plannedKgPerDay);
    const total = unitsForDm(main, preview.plannedKgTotal);
    if (!perDay || !total) return null;
    if (perDay.kind === 'mass') {
      const system = perDay.massUnit === 'lb' ? 'imperial' : 'metric';
      const fmt = kg => formatMeasure(kg, WEIGHT, { unitSystem: system });
      return `${t('feed.planPreviewMassPerDay', { amount: fmt(perDay.asFedKg) })} · ${t(month ? 'feed.planPreviewMassTotalMonth' : 'feed.planPreviewMassTotalSpan', { amount: fmt(total.asFedKg) })}`;
    }
    const label = unitLabel(perDay.unit);
    const totalCount = Math.round(total.units);
    return `${t('feed.planPreviewUnitsPerDay', { count: num(perDay.units, 1), unit: `${label}s` })} · ${t(month ? 'feed.planPreviewUnitsTotalMonth' : 'feed.planPreviewUnitsTotalSpan', {
      count: totalCount === 0 && total.units > 0 ? '<1' : totalCount.toLocaleString('en-US'),
      unit: totalCount === 1 ? label : `${label}s`,
    })}`;
  }

  return {
    main,
    /** #436 need(d), cached; today's herd held flat for future days (FED-16 / FED-18 basis). */
    needForDate,
    /** FED-18: the herd's need over a span, kg DM/day, or null when unknown (never 0). */
    herdNeedKgPerDay(startDate, endDate) {
      return herdNeedForSpan({ startDate, endDate, needForDate })?.needKgPerDay ?? null;
    },
    /**
     * #543: why a line's herd need is, or is not, known.
     *  'ok'         a need number exists
     *  'no-animals' the farm has no active animals
     *  'no-weights' animals are in a group on an event but none has a weight or class default yet
     *  'ungrouped'  active animals exist but none is in a group on an event, so nothing is counted
     *               (need 0 is not "unknown"; the ungrouped hint explains it and the amount stays blank)
     */
    herdNeedStatus(startDate, endDate) {
      if (herdNeedForSpan({ startDate, endDate, needForDate })) return 'ok';
      if (!activeAnimals().length) return 'no-animals';
      const days = new Set();
      if (DATE_RE.test(startDate ?? '') && DATE_RE.test(endDate ?? '') && endDate >= startDate) {
        for (const date of eachDate(startDate, endDate).slice(0, 400)) days.add(date > today ? today : date);
      }
      for (const dt of days) {
        if (groupWindowsDailyDemand(dt, demandOpts).some(row => row.head > 0)) return 'no-weights';
      }
      return 'ungrouped';
    },
    /**
     * #543 (d): head of active animals that are not in a group on an event on `day` (default today, capped
     * at today; the herd is the current animals), so need() leaves them out.
     */
    ungroupedAnimalCount(day = today) {
      const dt = day > today ? today : day;
      const grouped = new Set();
      for (const gw of farmDemandWindowsOn(dt, demandOpts).windows) {
        for (const member of groupDayMembers(gw, dt, demandOpts)) grouped.add(member.animalId);
      }
      let n = 0;
      for (const animal of activeAnimals()) if (!grouped.has(animal.id)) n += animalHeadCount(animal);
      return n;
    },
    /** kg DM/day a draft line plans (a legacy % line reads as pct × need), or null. */
    lineKgPerDay(line) {
      return lineAmountKgPerDay(line, needForDate);
    },
    /** Hint naming the batch the units come from; null with no main batch. */
    batchHint() {
      return main ? t('feed.planPreviewBatch', { batch: main.name || unitLabel(main.unit) }) : null;
    },
    /** Preview block for one draft line; null while the line is incomplete. */
    render(line, testid) {
      const preview = previewPlanLine({ line, needForDate });
      if (!preview) return null;
      const amount = kg => formatMeasure(kg, WEIGHT, { unitSystem: unitSys });
      const wrap = el('div', { className: 'form-hint feed-plan-line-preview', 'data-testid': testid });
      const planned = [t('feed.planPreviewDm', { amount: amount(preview.plannedKgPerDay) })];
      const units = unitsText(preview, line);
      if (units) planned.push(units);
      wrap.appendChild(el('div', { 'data-testid': `${testid}-planned` }, [planned.join(' · ')]));
      if (preview.gap) {
        const g = preview.gap;
        wrap.appendChild(el('div', { className: 'feed-plan-grazing', 'data-testid': `${testid}-grazing` }, [
          t('feed.planGrazing', {
            pct: g.sharePct, dayPerDay: num(g.dayPerDay, 2), days: num(g.grazingDays, 1), amount: amount(g.pastureKgPerDay),
          }),
        ]));
      }
      return wrap;
    },
  };
}
