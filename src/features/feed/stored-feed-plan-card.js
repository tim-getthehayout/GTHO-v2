/**
 * @file #436 / OI-0281 — Feed screen stored-feed plan card and the Edit plan
 * sheet, plus the Home "savings to date" tile. Hidden while schema 052 is held.
 * #377 slice 2a: $ beside DM (D5), fed beside eaten (Bu3) and the pace badge
 * (O). Savings stays on eaten; the Home tile is unchanged.
 * #377 slice 2b: the scorecard (with the shared run-rate panel inside), the
 * "Stored feed by month" report and Pf1 "Fill from last season" in Edit plan.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet } from '../../ui/sheet.js';
import { getAll, add, update, remove } from '../../data/store.js';
import { resolvePlanFarmId, listActiveFarms, chooseFarm } from '../../utils/farm-scope.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { isDesktopLayout } from '../../utils/layout.js';
import { formatMeasure, shortUnit } from '../../utils/units.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { toDisplayValue, toStoredValue } from '../settings/unit-descriptor.js';
import { farmSeasonWindow } from '../../calcs/farm-season.js';
import { computeFeedRunRate } from '../../calcs/feed-run-rate.js';
import { deriveEventStartDate } from '../events/rotation-calendar/location-metrics.js';
import { isStoredFeedPlanReleased, isAmountSourceReleased, RELEASED_SCHEMA_VERSION } from '../../data/schema-release.js';
import * as Plan from '../../entities/stored-feed-plan.js';
import * as PlanRow from '../../entities/stored-feed-plan-row.js';
import { computeFarmForecast, renderForecastBlock } from './stored-forage-forecast-block.js';
import { renderPriceNote, fedText, dollarsSuffix } from './stored-forage-cost-block.js';
import { renderScorecard, computeLastWinter } from './stored-forage-scorecard.js';
import { renderStoredFeedByMonth } from './stored-feed-by-month.js';
import { proposePlanFromLastSeason } from '../../calcs/stored-forage-scorecard.js';
import { setReportsTab } from '../reports/report-tab-state.js';
import { createPlanLinePreviewer, demandOptsFromCtx, eventsWithStart } from './stored-feed-fill-preview.js';
import { proposeFullFeedPlan, recastPlanLines } from '../../calcs/stored-forage-fill.js';
import { isPlanLineLocked, setPlanLineLockCheck } from './plan-line-lock.js';
import {
  lockHistory, effectivePlanRows, snapshotRows, computeLockVariance, isLineLocked, unconvertedPlanLines,
} from '../../calcs/stored-forage-lock.js';
import { currentLockFor, openPlanLockSheet, closePlanLockSheet, buildLockForm, createPlanLock, lockErrorText } from './stored-feed-lock.js';
import { renderVarianceBlock } from './stored-feed-variance-block.js';
import { isPlanLockReleased } from '../../data/schema-release.js';
import { storedFedByDate, onHandDmPrice, computeStoredForageCost } from '../../calcs/stored-forage-cost.js';
import {
  planForFarm, farmStoredDmiByDate, summarizeStoredFeedPlan, validatePlanLines, lineKind,
} from '../../calcs/stored-feed-plan.js';
import { eachDate } from '../../calcs/primitives/time.js';

const WEIGHT = { measureType: 'weight' };

export function farmCtx(farmId) {
  const today = getLocalTodayStr();
  const farmEvents = getAll('events').filter(e => e.farmId === farmId);
  const eventIds = new Set(farmEvents.map(e => e.id));
  const sameEvent = row => eventIds.has(row.eventId);
  const groupWindows = getAll('eventGroupWindows').filter(sameEvent);
  const paddockWindows = getAll('eventPaddockWindows').filter(sameEvent);
  // #543: events have no dateIn; carry the derived start so every need(d) reader sees them open.
  const events = eventsWithStart({ events: farmEvents, paddockWindows, groupWindows });
  return {
    today, farmId,
    events,
    groupWindows,
    paddockWindows,
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'),
    calvingRecords: getAll('animalCalvingRecords'),
    animalLactationPeriods: getAll('animalLactationPeriods'),
    locations: getAll('locations'),
    groups: getAll('groups'),
    feedEntries: getAll('eventFeedEntries').filter(sameEvent),
    feedChecks: getAll('eventFeedChecks').filter(sameEvent),
    feedCheckItems: getAll('eventFeedCheckItems'),
    batches: getAll('batches'),
    feedTypes: getAll('feedTypes'),
  };
}

/** OI-0224 residual at close over the period to date: `{ dmKg, eventsClosed }`, or null on error. */
function wasteFor(ctx, periodStart, periodEnd) {
  const today = ctx.today && ctx.today < periodEnd ? ctx.today : periodEnd;
  const days = Math.max(eachDate(periodStart, today).length, 1);
  const events = ctx.events.map(event => ({
    id: event.id,
    dateIn: deriveEventStartDate(event.id, {
      paddockWindows: ctx.paddockWindows.filter(w => w.eventId === event.id),
      groupWindows: ctx.groupWindows.filter(w => w.eventId === event.id),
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
      batches: Object.fromEntries(ctx.batches.map(b => [b.id, b])),
      feedTypes: Object.fromEntries(ctx.feedTypes.map(ft => [ft.id, ft])),
      groupWindows: ctx.groupWindows,
      memberships: ctx.memberships,
      animals: ctx.animals,
      animalWeightRecords: ctx.animalWeightRecords,
      calvingRecords: ctx.calvingRecords,
    animalLactationPeriods: ctx.animalLactationPeriods,
      animalClasses: Object.fromEntries(ctx.animalClasses.map(c => [c.id, c])),
      groups: ctx.groups,
      paddockWindows: ctx.paddockWindows,
      locations: Object.fromEntries(ctx.locations.map(l => [l.id, l])),
    });
    const kg = result?.residual?.dmKg;
    return { dmKg: kg == null || !Number.isFinite(kg) ? null : kg, eventsClosed: result?.residual?.eventsClosed ?? 0 };
  } catch {
    return null;
  }
}

export function computeFarmPlanSummary(farmId, today = getLocalTodayStr()) {
  if (!isStoredFeedPlanReleased() || !farmId) return null;
  const plan = planForFarm(getAll('storedFeedPlans'), farmId, today);
  if (!plan) return { plan: null, rows: [], summary: summarizeStoredFeedPlan({ plan: null }) };
  const liveRows = getAll('storedFeedPlanRows').filter(r => r.planId === plan.id);
  // #377 slice 3 (Le1): a locked plan plans from its current lock's snapshot lines.
  const lock = currentLockFor(plan.id);
  const rows = effectivePlanRows({ lock, rows: liveRows });
  const ctx = farmCtx(farmId);
  const waste = wasteFor(ctx, plan.periodStart, plan.periodEnd);
  const eatenByDate = farmStoredDmiByDate({
    ...ctx, from: plan.periodStart, to: plan.periodEnd, today,
  });
  const demandOpts = demandOptsFromCtx(ctx);
  const summary = summarizeStoredFeedPlan({
    plan, rows, eatenByDate, today,
    needForDate: { today, demandOpts },
    wasteKg: waste ? waste.dmKg : null,
  });
  // #377 slice 1: season forecast (FED-8) from the same plan, rows and need(d) inputs.
  const forecast = computeFarmForecast({ plan, rows, today, demandOpts });
  // #377 slice 2a: fed (FED-10) by feeding date and $ (FED-9) beside the same summary.
  const fedByDate = storedFedByDate({
    entries: ctx.feedEntries, batches: ctx.batches, from: plan.periodStart, to: plan.periodEnd, today,
  });
  const cost = computeStoredForageCost({
    summary, fedByDate, today, forecast,
    onHandPrice: onHandDmPrice({ batches: ctx.batches, feedTypes: ctx.feedTypes }),
  });
  // #377 slice 3: budgeted vs actual on-hand against the current lock (Os1), and the Bf1 "mixed pool" note.
  const variance = lock ? computeLockVariance({
    lock, rows, today, batches: ctx.batches, feedTypes: ctx.feedTypes,
    adjustments: getAll('batchAdjustments'), balances: getAll('batchLocationBalances'),
    entries: ctx.feedEntries, needForDate: { today, demandOpts },
  }) : null;
  const eatenMixed = [...eatenByDate.values()].some(v => v.mixed);
  const locks = isPlanLockReleased() ? lockHistory(getAll('storedFeedPlanLocks'), plan.id) : [];
  return { plan, rows, liveRows, lock, locks, variance, eatenMixed, summary, forecast, cost, ctx, waste, pace: { plan, rows, eatenByDate, fedByDate, today } };
}

/**
 * True when the plan card's scorecard (with the run-rate panel) is on the
 * current screen, so the Feed Day Goal banner leaves its copy out (one panel
 * per screen).
 *
 * #507: the banner lives only on the Feed screen. On desktop the card is
 * replaced by a summary, so the banner keeps the panel (the no-plan behaviour,
 * even when a plan exists). On the phone the card stays on Feed, so a plan
 * still hosts the panel in the scorecard. The Feed Budget page has the card
 * and no banner.
 */
export function scorecardHostsRunRate(today = getLocalTodayStr()) {
  if (!isStoredFeedPlanReleased()) return false;
  if (isDesktopLayout()) return false;
  const farmId = resolvePlanFarmId();
  return !!(farmId && planForFarm(getAll('storedFeedPlans'), farmId, today));
}

function toneColor(tone) {
  if (tone === 'green') return 'var(--green)';
  if (tone === 'amber') return 'var(--amber)';
  return 'var(--text2)';
}

function kgText(kg, unitSys, compact = false) {
  return formatMeasure(kg, 'weight', { unitSystem: unitSys, compact });
}

function bucketLine(label, bucket, unitSys, { wasteKg, testid, cost = null } = {}) {
  const waste = wasteKg != null
    ? el('span', { className: 'form-hint', 'data-testid': `${testid}-waste` }, [
      ` · ${t('feed.planWaste')}: ${kgText(wasteKg, unitSys)}`,
    ])
    : null;
  return el('div', { className: 'feed-plan-stat', 'data-testid': testid }, [
    el('div', { className: 'feed-plan-stat-label' }, [label]),
    el('div', { className: 'feed-plan-stat-values' }, [
      el('span', { 'data-testid': `${testid}-planned` }, [`${t('feed.planPlanned')}: ${kgText(bucket.plannedKg, unitSys)}`]),
      el('span', {}, [' · ']),
      el('span', { 'data-testid': `${testid}-eaten` }, [
        `${t('feed.planEaten')}: ${kgText(bucket.eatenKg, unitSys)}${bucket.countedDays ? dollarsSuffix(cost?.eatenCost) : ''}`,
      ]),
      cost ? el('span', {}, [' · ']) : null,
      cost ? el('span', { 'data-testid': `${testid}-fed` }, [fedText(cost, unitSys)]) : null,
      waste,
    ]),
    el('div', {
      className: `feed-plan-savings feed-plan-savings--${bucket.tone}`,
      'data-testid': `${testid}-savings`,
      style: { color: toneColor(bucket.tone) },
    }, [
      bucket.countedDays
        ? `${t('feed.planSavings')}: ${kgText(bucket.savingsKg, unitSys)}${dollarsSuffix(cost?.savingsCost)}`
        : t('feed.planNoCountedDays'),
    ]),
  ]);
}

/**
 * #511 Af1: the one multi-farm "All farms" state for the stored-feed plan.
 * The card and the desktop Feed summary both read this text.
 */
export function storedFeedPlanNoFarmText() {
  return t('feed.planChooseFarm');
}

function renderChooseFarmState(card) {
  card.appendChild(el('p', { className: 'form-hint', 'data-testid': 'feed-plan-choose-farm' }, [storedFeedPlanNoFarmText()]));
  const row = el('div', { className: 'feed-plan-open-row', 'data-testid': 'feed-plan-farm-buttons' });
  for (const farm of listActiveFarms()) {
    row.appendChild(el('button', {
      className: 'btn btn-outline btn-sm',
      'data-testid': `feed-open-plan-${farm.id}`,
      // Same path as the header picker: set the active farm, then re-render.
      onClick: () => chooseFarm(farm.id),
    }, [t('feed.openPlanFor', { farm: farm.name })]));
  }
  card.appendChild(row);
  return card;
}

/**
 * Feed screen card. Null while schema 052 is held. The farm is the active one,
 * or the sole active farm of a single-farm operation (Sf1); multi-farm All
 * farms shows one "Open plan for <farm>" button per farm (Af1).
 */
export function renderStoredFeedPlanCard() {
  if (!isStoredFeedPlanReleased()) return null;
  const farmId = resolvePlanFarmId();
  const unitSys = getUnitSystem();
  const card = el('div', { className: 'card feed-plan-card', 'data-testid': 'feed-stored-plan-card' });
  if (!farmId) return renderChooseFarmState(card);
  const data = computeFarmPlanSummary(farmId);
  const ops = getAll('operations');
  const operationId = ops[0]?.id;
  const today = getLocalTodayStr();
  const lock = data.lock ?? null;
  const open = !!data.plan && data.plan.periodEnd >= today;
  const headerButtons = [];
  if (lock) {
    // #377 Le1: a locked plan is read-only; "Change plan" asks for a note and makes a new lock.
    if (open) {
      headerButtons.push(el('button', {
        className: 'btn btn-outline btn-sm', 'data-testid': 'feed-plan-change',
        onClick: () => openStoredFeedPlanSheet(data.plan, operationId, farmId, { change: true }),
      }, [t('feed.lockChange')]));
    }
  } else {
    if (open && isPlanLockReleased() && data.rows.length) {
      headerButtons.push(el('button', {
        className: 'btn btn-outline btn-sm', 'data-testid': 'feed-plan-lock',
        onClick: () => openPlanLockSheet({ plan: data.plan, rows: data.liveRows, operationId }),
      }, [t('feed.lockPlan')]));
    }
    headerButtons.push(el('button', {
      className: 'btn btn-outline btn-sm',
      'data-testid': 'feed-plan-edit',
      onClick: () => openStoredFeedPlanSheet(data.plan, operationId, farmId),
    }, [data.plan ? t('feed.planEdit') : t('feed.planAdd')]));
  }
  card.appendChild(el('div', { className: 'screen-action-bar' }, [
    el('h2', { className: 'settings-section-title', style: { marginBottom: '0' } }, [t('feed.planTitle')]),
    headerButtons.length === 1 ? headerButtons[0] : el('div', { className: 'btn-row' }, headerButtons),
  ]));
  if (!data.plan) {
    card.appendChild(el('p', { className: 'form-hint', 'data-testid': 'feed-plan-empty' }, [t('feed.planEmpty')]));
    card.appendChild(el('p', { className: 'form-hint', 'data-testid': 'feed-forecast-no-plan' }, [t('feed.forecastNoPlan')]));
    return card;
  }
  const s = data.summary;
  card.appendChild(el('div', { className: 'form-hint', 'data-testid': 'feed-plan-period' }, [
    `${s.period.start} – ${s.period.end}`,
  ]));
  if (lock) {
    card.appendChild(el('div', { className: 'form-hint', 'data-testid': 'feed-plan-locked' }, [
      t('feed.lockedLine', { date: lock.lockDate, note: lock.note }),
    ]));
    card.appendChild(el('div', { className: 'form-hint', 'data-testid': 'feed-plan-lock-start' }, [
      t('feed.lockStartLine', { amount: kgText(lock.openingOnHandKgDm, unitSys) }),
    ]));
    if (data.locks.length > 1) {
      card.appendChild(el('div', { className: 'form-hint', 'data-testid': 'feed-plan-lock-history' }, [
        t('feed.lockHistory', { count: data.locks.length - 1 }),
      ]));
    }
  }
  const cost = data.cost;
  const forecastBlock = renderForecastBlock(data.forecast, unitSys, operationId, cost);
  if (forecastBlock) card.appendChild(forecastBlock);
  card.appendChild(bucketLine(t('feed.planSeasonToDate'), s.seasonToDate, unitSys, {
    wasteKg: s.wasteKg, testid: 'feed-plan-season', cost: cost?.seasonToDate,
  }));
  card.appendChild(bucketLine(t('feed.planThisMonth'), s.thisMonth, unitSys, { testid: 'feed-plan-month', cost: cost?.thisMonth }));
  if (data.eatenMixed) {
    card.appendChild(el('div', { className: 'form-hint', 'data-testid': 'feed-plan-eaten-mixed' }, [t('feed.eatenMixedNote')]));
  }
  const priceNote = renderPriceNote(cost, unitSys);
  if (priceNote) card.appendChild(priceNote);
  // #377 slice 2b: scorecard (pace, months under plan, $ saved, waste %, last
  // winter, run-rate panel) and the "Stored feed by month" report.
  const lastWinter = computeLastWinter({
    ctx: data.ctx, periodStart: s.period.start, periodEnd: s.period.end, today: data.pace.today, months: s.months,
  });
  const scorecard = renderScorecard(data, lastWinter, unitSys);
  if (scorecard) card.appendChild(scorecard);
  const varianceBlock = renderVarianceBlock(data.variance, unitSys);
  if (varianceBlock) card.appendChild(varianceBlock);
  card.appendChild(el('div', { className: 'feed-plan-report', 'data-testid': 'feed-plan-report' }, [
    el('div', { className: 'feed-plan-report-head' }, [
      el('div', { className: 'feed-plan-stat-label' }, [t('feed.reportTitle')]),
      el('button', {
        type: 'button', className: 'btn btn-outline btn-xs', 'data-testid': 'feed-plan-report-open',
        onClick: () => { setReportsTab('storedFeed'); globalThis.location.hash = '#/reports'; },
      }, [t('feed.reportOpen')]),
    ]),
    renderStoredFeedByMonth({ summary: s, cost, lastWinter }, unitSys),
  ]));
  return card;
}

export function refreshStoredFeedPlanCard(container) {
  const old = container.querySelector('[data-testid="feed-stored-plan-card"]');
  const next = renderStoredFeedPlanCard();
  if (!old && !next) return;
  if (!old && next) {
    const banner = container.querySelector('[data-testid="feed-day-goal-banner"]');
    if (banner) { banner.before(next); return; }
    const budget = container.querySelector('[data-testid="feed-budget-screen"]');
    if (budget) { budget.appendChild(next); return; }
    container.querySelector('[data-testid="feed-screen"]')?.prepend(next);
    return;
  }
  if (old && !next) { old.remove(); return; }
  old.replaceWith(next);
}

/** Home tile model, or null while 052 is held. */
export function homeStoredFeedPlanTile(unitSys) {
  if (!isStoredFeedPlanReleased()) return null;
  const farmId = resolvePlanFarmId();
  const data = farmId ? computeFarmPlanSummary(farmId) : null;
  const bucket = data?.summary?.seasonToDate;
  const has = bucket && bucket.countedDays > 0;
  return {
    value: has ? kgText(bucket.savingsKg, unitSys, true) : '\u2014',
    label: t('dashboard.planSavings'),
    color: has ? toneColor(bucket.tone) : 'var(--text2)',
    title: has
      ? `${t('feed.planPlanned')}: ${kgText(bucket.plannedKg, unitSys)} · ${t('feed.planEaten')}: ${kgText(bucket.eatenKg, unitSys)}`
      : t('feed.planNoCountedDays'),
    testId: 'dashboard-plan-savings',
  };
}

/** Pf1 proposal for a draft period (FED-12 need + fed, FED-14 lines); null when the period is invalid. */
export function proposeFromLastSeason(farmId, periodStart, periodEnd, today = getLocalTodayStr()) {
  if (!farmId || !periodStart || !periodEnd || periodEnd < periodStart) return null;
  const lastWinter = computeLastWinter({ ctx: farmCtx(farmId), periodStart, periodEnd, today, withNeed: true });
  if (!lastWinter) return null;
  return proposePlanFromLastSeason({ periodStart, periodEnd, lastWinter: lastWinter.months });
}

let planSheet = null;

export function closeStoredFeedPlanSheet() {
  if (planSheet) planSheet.close();
  closePlanLockSheet();
}

function defaultPeriod(farmId) {
  const today = getLocalTodayStr();
  const fs = getAll('farmSettings').find(s => s.farmId === farmId) || null;
  return farmSeasonWindow(today, fs);
}

function draftFrom(plan, rows) {
  if (!plan) {
    const p = defaultPeriod(resolvePlanFarmId());
    return { periodStart: p.start, periodEnd: p.end, notes: '', lines: [] };
  }
  return {
    periodStart: plan.periodStart,
    periodEnd: plan.periodEnd,
    notes: plan.notes || '',
    lines: rows.map(r => ({
      id: r.id,
      startDate: r.startDate,
      endDate: r.endDate,
      kind: lineKind(r) === 'amount' ? 'amount' : 'pct',
      plannedPct: r.plannedPct,
      plannedKgDmPerDay: r.plannedKgDmPerDay,
      amountSource: r.amountSource === 'edited' ? 'edited' : 'herd',
    })),
  };
}

// #377 slice 3 (Le1): what the Recast lock hook reads. Set while the Change plan sheet is open on a
// locked plan; null otherwise (nothing is locked, so Recast works as before).
let sheetLock = null;
setPlanLineLockCheck(line => isLineLocked({ lock: sheetLock?.lock ?? null, line, today: sheetLock?.today, changeMode: true }));

/**
 * The plan editor. A locked plan is read-only: it opens only as `{ change: true }` ("Change plan"),
 * which also asks for a note, the starting on-hand and the budget price, and saves a new lock.
 */
export function openStoredFeedPlanSheet(existing, operationId, farmIdArg, { change = false } = {}) {
  if (!isStoredFeedPlanReleased()) return;
  const activeLock = existing ? currentLockFor(existing.id) : null;
  if (activeLock && (!change || existing.periodEnd < getLocalTodayStr())) return;
  const lockToday = getLocalTodayStr();
  sheetLock = activeLock ? { lock: activeLock, today: lockToday } : null;
  // #511 Sf1/Af1: the farm the sheet plans for. The caller's farm wins; otherwise the shared
  // resolver (active farm, else the sole non-archived farm; read-only, never writes prefs) so the
  // herd need, the main batch, Fill buttons and Save all use one farm.
  const farmId = farmIdArg || existing?.farmId || resolvePlanFarmId();
  if (!farmId) return;
  if (!document.getElementById('stored-feed-plan-sheet-panel')) {
    document.body.appendChild(el('div', {
      className: 'sheet-wrap', id: 'stored-feed-plan-sheet-wrap', style: { zIndex: '230' },
    }, [
      el('div', { className: 'sheet-backdrop', onClick: () => planSheet && planSheet.close() }),
      el('div', { className: 'sheet-panel', id: 'stored-feed-plan-sheet-panel' }),
    ]));
  }
  if (!planSheet) planSheet = new Sheet('stored-feed-plan-sheet-wrap');
  planSheet.onClose = () => { sheetLock = null; };
  const panel = document.getElementById('stored-feed-plan-sheet-panel');
  if (!panel) return;
  clear(panel);
  const unitSys = getUnitSystem();
  const existingRows = existing ? getAll('storedFeedPlanRows').filter(r => r.planId === existing.id) : [];
  const draft = draftFrom(existing, activeLock ? snapshotRows(activeLock) : existingRows);
  const lockForm = activeLock ? buildLockForm({ today: lockToday, noteLabelKey: 'feed.lockChangeNote' }) : null;

  const startIn = el('input', { type: 'date', value: draft.periodStart, 'data-testid': 'feed-plan-period-start' });
  const endIn = el('input', { type: 'date', value: draft.periodEnd, 'data-testid': 'feed-plan-period-end' });
  const notesIn = el('textarea', { 'data-testid': 'feed-plan-notes', rows: '2' }, [draft.notes]);
  const linesEl = el('div', { 'data-testid': 'feed-plan-lines' });
  const statusEl = el('div', { className: 'form-hint', 'data-testid': 'feed-plan-status' });
  // #506: per-line preview (planned DM/day, main-batch units, grazing gap), read-only until Save.
  const previewer = createPlanLinePreviewer({ ctx: farmCtx(farmId) });
  const unitsHintText = previewer.batchHint();
  // #543 (d): the number still shows; animals outside a group on an event are not in it, so say so once.
  const ungroupedN = previewer.ungroupedAnimalCount();
  const ungroupedHint = ungroupedN > 0
    ? el('div', { className: 'form-hint', 'data-testid': 'feed-plan-ungrouped-hint' }, [
      t(ungroupedN === 1 ? 'feed.planUngroupedOne' : 'feed.planUngrouped', { n: ungroupedN }),
    ])
    : null;
  const unitsHint = unitsHintText
    ? el('div', { className: 'form-hint', 'data-testid': 'feed-plan-units-batch' }, [unitsHintText])
    : null;

  function amountDisplay(kg) {
    const v = toDisplayValue(kg, WEIGHT, unitSys);
    return v == null ? '' : String(v);
  }

  // #516 Rc1: until 055 is released every line counts as 'herd' and the edited/kept distinction is hidden.
  const sourceKnown = isAmountSourceReleased(RELEASED_SCHEMA_VERSION);
  const lineSource = line => (sourceKnown && line.kind === 'amount' && line.amountSource === 'edited' ? 'edited' : 'herd');
  const sourceLabel = line => t(lineSource(line) === 'edited' ? 'feed.planSourceEdited' : 'feed.planSourceHerd');
  const unitText = t('feed.planAmountUnit', { unit: shortUnit('weight', unitSys) });
  const newAmountLine = (startDate, endDate) => ({
    startDate, endDate, kind: 'amount', plannedPct: null, amountSource: 'herd',
    plannedKgDmPerDay: previewer.herdNeedKgPerDay(startDate, endDate),
  });

  function redrawLines() {
    clear(linesEl);
    draft.lines.forEach((line, i) => {
      const from = el('input', { type: 'date', value: line.startDate || '', 'data-testid': `feed-plan-line-from-${i}` });
      const to = el('input', { type: 'date', value: line.endDate || '', 'data-testid': `feed-plan-line-to-${i}` });
      const previewSlot = el('div', { 'data-testid': `feed-plan-line-preview-slot-${i}` });
      const refreshPreview = () => {
        clear(previewSlot);
        const block = previewer.render(line, `feed-plan-line-preview-${i}`);
        if (block) previewSlot.appendChild(block);
      };
      // One editable DM/day amount per line, shown in the app's weight unit. A legacy % line
      // reads as pct × need until it is edited or recast.
      const amt = el('input', {
        type: 'number', min: '0', step: 'any',
        value: amountDisplay(line.kind === 'amount' ? line.plannedKgDmPerDay : previewer.lineKgPerDay(line)),
        'aria-label': t('feed.planAmountAria', { unit: unitText }),
        'data-testid': `feed-plan-line-amount-${i}`,
      });
      const sourceBadge = sourceKnown
        ? el('span', { className: 'form-hint', 'data-testid': `feed-plan-line-source-${i}` }, [sourceLabel(line)])
        : null;
      const needHint = el('div', { className: 'form-hint', 'data-testid': `feed-plan-line-need-unknown-${i}`, hidden: true }, [t('feed.planNeedUnknown')]);
      // #543: need known → no hint. No animals on the farm, and animals without weights, each get their own copy.
      // Animals not in a group on an event are explained once above the lines (ungroupedHint), not per line.
      const syncNeedHint = () => {
        const status = amt.value === '' ? previewer.herdNeedStatus(line.startDate, line.endDate) : 'ok';
        const copyKey = { 'no-animals': 'feed.planNeedNoAnimals', 'no-weights': 'feed.planNeedUnknown' }[status];
        needHint.hidden = !copyKey;
        needHint.dataset.needState = status;
        if (copyKey) needHint.textContent = t(copyKey);
      };
      const onAmt = e => {
        const v = e.target.value === '' ? null : toStoredValue(Number(e.target.value), WEIGHT, unitSys);
        line.kind = 'amount';
        line.plannedPct = null;
        line.plannedKgDmPerDay = v;
        // A typed amount is 'edited'; a cleared one is blank again and Recast may refill it.
        line.amountSource = sourceKnown && v != null ? 'edited' : 'herd';
        if (sourceBadge) sourceBadge.textContent = sourceLabel(line);
        syncNeedHint();
        refreshPreview();
      };
      amt.addEventListener('change', onAmt);
      amt.addEventListener('input', onAmt);
      // Moving a herd-sourced line re-prefills it from the herd need over the new span. Edited and
      // legacy % lines keep their amount; an unknown need never overwrites an existing amount.
      const onDates = () => {
        if (line.kind === 'amount' && lineSource(line) === 'herd') {
          const need = previewer.herdNeedKgPerDay(line.startDate, line.endDate);
          if (need != null) { line.plannedKgDmPerDay = need; amt.value = amountDisplay(need); }
        }
        syncNeedHint();
        refreshPreview();
      };
      from.addEventListener('change', e => { line.startDate = e.target.value; onDates(); });
      to.addEventListener('change', e => { line.endDate = e.target.value; onDates(); });
      const del = el('button', {
        type: 'button', className: 'btn btn-outline btn-xs',
        'data-testid': `feed-plan-line-delete-${i}`,
        onClick: () => { draft.lines.splice(i, 1); redrawLines(); },
      }, [t('action.delete')]);
      linesEl.appendChild(el('div', { className: 'feed-plan-line', 'data-testid': 'feed-plan-line' }, [
        from, to, amt, el('span', { className: 'form-hint', 'data-testid': `feed-plan-line-unit-${i}` }, [unitText]), sourceBadge, del,
      ]));
      syncNeedHint();
      refreshPreview();
      linesEl.appendChild(needHint);
      linesEl.appendChild(previewSlot);
    });
  }
  redrawLines();

  function rowsFromDraft(planId) {
    return draft.lines.map(line => PlanRow.create({
      id: line.id,
      operationId,
      planId,
      startDate: line.startDate,
      endDate: line.endDate,
      plannedPct: line.kind === 'pct' ? (line.plannedPct == null ? null : Number(line.plannedPct)) : null,
      plannedKgDmPerDay: line.kind === 'amount' ? line.plannedKgDmPerDay : null,
      amountSource: lineSource(line),
    }));
  }

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [activeLock ? t('feed.lockChange') : existing ? t('feed.planEdit') : t('feed.planAdd')]));
  panel.appendChild(el('label', {}, [t('feed.planPeriodStart'), startIn]));
  panel.appendChild(el('label', {}, [t('feed.planPeriodEnd'), endIn]));
  panel.appendChild(el('label', {}, [t('feed.planNotes'), notesIn]));
  panel.appendChild(el('div', { className: 'form-hint' }, [t('feed.planLinesHint')]));
  if (unitsHint) panel.appendChild(unitsHint);
  if (ungroupedHint) panel.appendChild(ungroupedHint);
  panel.appendChild(linesEl);
  panel.appendChild(el('button', {
    type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'feed-plan-add-line',
    onClick: () => {
      draft.lines.push(newAmountLine(startIn.value, startIn.value));
      redrawLines();
    },
  }, [t('feed.planAddLine')]));
  // #377 Pf1: propose one % line per month from last winter's fed ÷ need. Draft only — nothing saves until Save.
  panel.appendChild(el('button', {
    type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'feed-plan-fill-last-season',
    style: { marginLeft: 'var(--space-2)' },
    onClick: () => {
      clear(statusEl);
      const proposal = proposeFromLastSeason(farmId, startIn.value, endIn.value);
      if (!proposal || !proposal.lines.length) {
        statusEl.appendChild(el('span', { 'data-testid': 'feed-plan-fill-none' }, [t('feed.planFillNone')]));
        return;
      }
      // #516: a Pf1 % becomes an amount (pct × herd need over the line) and counts as edited, since it
      // is last season's pace and not the herd need. With an unknown need it stays a % line.
      draft.lines = proposal.lines.map(l => {
        const need = previewer.herdNeedKgPerDay(l.startDate, l.endDate);
        return need == null
          ? { startDate: l.startDate, endDate: l.endDate, kind: 'pct', plannedPct: l.plannedPct, plannedKgDmPerDay: null, amountSource: 'herd' }
          : {
            startDate: l.startDate, endDate: l.endDate, kind: 'amount', plannedPct: null,
            plannedKgDmPerDay: (Number(l.plannedPct) / 100) * need, amountSource: 'edited',
          };
      });
      redrawLines();
      const parts = [t('feed.planFillDone', { count: proposal.lines.length })];
      if (proposal.capped.length) parts.push(t('feed.planFillCapped', { months: proposal.capped.join(', ') }));
      if (proposal.skipped.length) parts.push(t('feed.planFillSkipped', { months: proposal.skipped.map(x => x.month).join(', ') }));
      statusEl.appendChild(el('span', { 'data-testid': 'feed-plan-fill-done' }, [parts.join(' · ')]));
    },
  }, [t('feed.planFillLastSeason')]));
  // #506 FF1 / #516: one herd-need amount line per month of the draft period (source 'herd'). Draft only; replaces the lines.
  panel.appendChild(el('button', {
    type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'feed-plan-fill-full-feed',
    style: { marginLeft: 'var(--space-2)' },
    onClick: () => {
      clear(statusEl);
      const proposal = proposeFullFeedPlan({ periodStart: startIn.value, periodEnd: endIn.value, needForDate: previewer.needForDate });
      if (!proposal.lines.length) {
        statusEl.appendChild(el('span', { 'data-testid': 'feed-plan-fill-invalid' }, [t('feed.planFullFeedInvalid')]));
        return;
      }
      draft.lines = proposal.lines.map(l => ({
        startDate: l.startDate, endDate: l.endDate, kind: 'amount', plannedPct: null,
        plannedKgDmPerDay: l.plannedKgDmPerDay, amountSource: 'herd',
      }));
      redrawLines();
      statusEl.appendChild(el('span', { 'data-testid': 'feed-plan-full-feed-done' }, [
        t('feed.planFullFeedDone', { count: proposal.lines.length }),
      ]));
    },
  }, [t('feed.planFillFullFeed')]));
  // #516 Rc1: Recast from current herd. Preview first; nothing is written until Confirm, and Cancel
  // writes nothing. Locked lines (slice 3 hook) are never touched.
  const recastEl = el('div', { className: 'feed-plan-recast', 'data-testid': 'feed-plan-recast', hidden: true });
  const recastBtn = el('button', {
    type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'feed-plan-recast-open',
    style: { marginLeft: 'var(--space-2)' },
    onClick: () => {
      clear(statusEl);
      if (!draft.lines.length) {
        recastEl.hidden = true;
        statusEl.appendChild(el('span', { 'data-testid': 'feed-plan-recast-empty' }, [t('feed.planRecastEmpty')]));
        return;
      }
      openRecast();
    },
  }, [t('feed.planRecast')]);
  panel.appendChild(recastBtn);
  panel.appendChild(recastEl);

  const kgText2 = kg => (kg == null ? t('feed.planRecastBlank') : t('feed.planPreviewDm', { amount: formatMeasure(kg, 'weight', { unitSystem: unitSys }) }));

  function computeRecast(replaceEdited) {
    return recastPlanLines({
      lines: draft.lines, needForDate: previewer.needForDate, replaceEdited, isLocked: isPlanLineLocked, sourceKnown,
    });
  }

  function openRecast() {
    clear(recastEl);
    recastEl.hidden = false;
    const listEl = el('div', { 'data-testid': 'feed-plan-recast-list' });
    const replaceBox = sourceKnown
      ? el('input', { type: 'checkbox', 'data-testid': 'feed-plan-recast-replace-edits' })
      : null;
    const drawList = () => {
      clear(listEl);
      const plan = computeRecast(!!replaceBox?.checked);
      plan.forEach((r, i) => {
        const line = draft.lines[r.index];
        const outcome = t(`feed.planRecastOutcome.${r.outcome === 'kept' && r.unknown ? 'keptUnknown' : r.outcome}`);
        const text = t(sourceKnown ? 'feed.planRecastRow' : 'feed.planRecastRowNoSource', {
          from: line.startDate, to: line.endDate, old: kgText2(r.oldKg), next: kgText2(r.newKg),
          source: t(r.source === 'edited' ? 'feed.planSourceEdited' : 'feed.planSourceHerd'), outcome,
        });
        listEl.appendChild(el('div', {
          className: 'form-hint', 'data-testid': `feed-plan-recast-row-${i}`, 'data-outcome': r.outcome,
        }, [text]));
      });
    };
    if (replaceBox) replaceBox.addEventListener('change', drawList);
    drawList();
    recastEl.appendChild(el('div', { className: 'form-hint' }, [t('feed.planRecastHint')]));
    if (replaceBox) recastEl.appendChild(el('label', { className: 'form-hint' }, [replaceBox, ` ${t('feed.planRecastReplaceEdits')}`]));
    recastEl.appendChild(listEl);
    recastEl.appendChild(el('div', { className: 'btn-row' }, [
      el('button', {
        type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'feed-plan-recast-confirm',
        onClick: () => {
          const plan = computeRecast(!!replaceBox?.checked);
          for (const r of plan) {
            if (r.outcome !== 'replaced') continue;
            const line = draft.lines[r.index];
            line.kind = 'amount';
            line.plannedPct = null;
            line.plannedKgDmPerDay = r.newKg;
            line.amountSource = 'herd';
          }
          redrawLines();
          recastEl.hidden = true;
          clear(recastEl);
          savePlan();
        },
      }, [t('feed.planRecastConfirm')]),
      el('button', {
        type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'feed-plan-recast-cancel',
        onClick: () => { recastEl.hidden = true; clear(recastEl); },
      }, [t('action.cancel')]),
    ]));
  }

  function savePlan() {
    clear(statusEl);
    draft.periodStart = startIn.value;
    draft.periodEnd = endIn.value;
    draft.notes = notesIn.value;
    const header = Plan.create({
      ...(existing || {}),
      operationId, farmId,
      periodStart: draft.periodStart,
      periodEnd: draft.periodEnd,
      notes: draft.notes,
      updatedAt: new Date().toISOString(),
    });
    const rows = rowsFromDraft(header.id);
    const unique = [...new Set([
      ...Plan.validate(header).errors,
      ...rows.flatMap(r => PlanRow.validate(r).errors),
      ...validatePlanLines(header, rows),
    ])];
    if (unique.length) {
      statusEl.appendChild(el('span', { 'data-testid': 'feed-plan-error' }, [
        unique.map(c => t(`feed.planError.${c}`)).join(' · '),
      ]));
      return;
    }
    // #377 Le1: Change plan makes a new lock, so it needs a note, a starting figure and an open period.
    let lockValues = null;
    if (lockForm) {
      const read = lockForm.read();
      const problems = [...read.errors];
      if (header.periodEnd < lockToday) problems.push('period_over');
      // Rule (a): checked before any write, so a blocked Change plan leaves the plan and lock untouched.
      if (unconvertedPlanLines(rows).length) problems.push('percent_lines');
      if (problems.length) {
        statusEl.appendChild(el('span', { 'data-testid': 'feed-lock-error' }, [lockErrorText(problems)]));
        return;
      }
      lockValues = read.values;
    }
    try {
      if (existing) {
        update('storedFeedPlans', existing.id, {
          periodStart: header.periodStart, periodEnd: header.periodEnd, notes: header.notes, updatedAt: header.updatedAt,
        }, Plan.validate, Plan.toSupabaseShape, 'stored_feed_plans');
        const keep = new Set(rows.map(r => r.id));
        for (const old of existingRows) {
          if (!keep.has(old.id)) remove('storedFeedPlanRows', old.id, 'stored_feed_plan_rows');
        }
        for (const row of rows) {
          const was = existingRows.find(r => r.id === row.id);
          if (was) {
            update('storedFeedPlanRows', row.id, {
              startDate: row.startDate, endDate: row.endDate,
              plannedPct: row.plannedPct, plannedKgDmPerDay: row.plannedKgDmPerDay,
              amountSource: row.amountSource, updatedAt: row.updatedAt,
            }, PlanRow.validate, PlanRow.toSupabaseShape, 'stored_feed_plan_rows');
          } else {
            add('storedFeedPlanRows', row, PlanRow.validate, PlanRow.toSupabaseShape, 'stored_feed_plan_rows');
          }
        }
      } else {
        add('storedFeedPlans', header, Plan.validate, Plan.toSupabaseShape, 'stored_feed_plans');
        for (const row of rows) add('storedFeedPlanRows', row, PlanRow.validate, PlanRow.toSupabaseShape, 'stored_feed_plan_rows');
      }
      if (lockValues) createPlanLock({ operationId, plan: header, rows, values: lockValues, today: lockToday });
      planSheet.close();
    } catch (err) {
      statusEl.appendChild(el('span', { 'data-testid': 'feed-plan-error' }, [err.message]));
    }
  }

  if (lockForm) {
    panel.appendChild(el('div', { className: 'form-hint' }, [t('feed.lockChangeHint')]));
    panel.appendChild(lockForm.node);
  }
  panel.appendChild(statusEl);
  panel.appendChild(el('div', { className: 'btn-row sheet-actions-sticky' }, [
    el('button', {
      className: 'btn btn-green', 'data-testid': 'feed-plan-save',
      onClick: savePlan,
    }, [t('action.save')]),
    el('button', {
      className: 'btn btn-outline', 'data-testid': 'feed-plan-cancel',
      onClick: () => planSheet.close(),
    }, [t('action.cancel')]),
  ]));
  planSheet.open();
}
