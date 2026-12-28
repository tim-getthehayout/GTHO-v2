import { feedSnapshot, isStampedFeedRow, dmKg } from '../../calcs/primitives/feed-dm.js';
import { isResidualRow } from '../../calcs/feed-residual.js';
/** @file Event Detail Sheet — SP-2. Sheet overlay for one event's full data + actions. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { getAll, getById, subscribe, update, remove, isCurrentUserDev } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { convert, display, formatMeasure, shortUnit } from '../../utils/units.js';
import { computeEventNpkToDate, formatEventNpkValue, eventPaddockAreaHa, eventNpkValue } from '../../calcs/event-npk.js';
import { daysBetweenInclusive, getLocalTodayStr } from '../../utils/date-utils.js';
import { compareFeedHistoryNewestFirst } from './feed-history-order.js';
import { formatShortDate } from '../../utils/date-format.js';
import { getCalcByName } from '../../utils/calc-registry.js';
import { logger } from '../../utils/logger.js';
import * as EventEntity from '../../entities/event.js';
import { openMoveWizard } from './move-wizard.js';
import { openCloseEventSheet } from './close.js';
import { openGroupAddSheet, openGroupRemoveSheet } from './group-windows.js';
import { openFeedCheckSheet } from '../feed/check.js';
import { openDeliverFeedSheet } from '../feed/delivery.js';
import { openSubmoveOpenSheet, openSubmoveCloseSheet } from './submove.js';
import { renderDmiChart as renderDmiChartComponent } from '../../ui/dmi-chart.js';
import { openEditGroupWindowDialog } from './edit-group-window.js';
import { openMoveFeedOutSheet } from './move-feed-out.js';
import { openEditPaddockWindowDialog } from './edit-paddock-window.js';
import { reopenEvent } from './reopen-event.js';
import { getLiveWindowHeadCount, getLiveWindowAvgWeight, groupDayDmi, dmiBasisNote } from '../../calcs/window-helpers.js';
import { openEditFeedCheckDialog } from './edit-feed-check.js';
import { getEventStart, setEventStart } from './event-start.js';
import { getMoveLinks, resolveDestForSource } from './edit-move-time.js';
import { openEditMoveTimeDialog, destStartOpensConfirm } from './edit-move-time-dialog.js';
import { formatWindowInstant } from './window-integrity.js';
import { poolMovementWord } from '../feed/pool-movement-label.js';
import { computeBaleNpk } from '../../calcs/bale-npk.js';
import { isManagementLocation, deriveEventStartDate } from './rotation-calendar/location-metrics.js';
import {
  npkTriplet, partialSuffix, baleNpkHoverNotes, sumBaleNpkRows, perAreaParenthetical, isPhoneViewport,
} from './rotation-calendar/bale-npk-display.js';
import { homeDmiCtxFromStore } from '../dashboard/home-dmi.js';
import { computeDmi8Days } from './dmi-chart-context.js';
import { isConfinementLocation, wrapInactiveForage, renderEventFeedRemainingLine } from './confinement-forage-ui.js';
import { renderMeasuredRunoutLine } from './measured-runout-line.js';
import { navigate } from '../../ui/router.js';
import { openLocationSheet } from '../locations/index.js';
import {
  commitDelete as deleteFeedEntry,
  renderInlineFeedForm,
  openEditMode as openFeedFormEdit,
  isFormOpen as isFeedFormOpen,
} from './feed-entry-inline-form.js';
import { feedQuantityLabel } from '../../utils/feed-units.js';


/** Active subscriptions for this view */
let unsubs = [];
let detailSheet = null;

/** Latest displayed rows shown before Show all. */
const FEED_HISTORY_PREVIEW = 3;

/**
 * Expanded feed-history lists, keyed by event id and list.
 * Not persisted. Survives store-subscription re-renders. Reset when the sheet opens.
 * @type {Map<string, { entries: boolean, checks: boolean }>}
 */
const feedHistoryExpanded = new Map();

function isFeedHistoryExpanded(eventId, list) {
  return feedHistoryExpanded.get(eventId)?.[list] === true;
}

function resetFeedHistoryExpanded(eventId) {
  feedHistoryExpanded.set(eventId, { entries: false, checks: false });
}

function feedHistoryToggleWasFocused(testId) {
  const active = document.activeElement;
  return active?.getAttribute?.('data-testid') === testId;
}

function focusFeedHistoryToggle(root, testId) {
  root.querySelector(`[data-testid="${testId}"]`)?.focus();
}

/**
 * @param {object} ctx
 * @param {'entries'|'checks'} list
 */
function toggleFeedHistory(ctx, list) {
  const current = { ...(feedHistoryExpanded.get(ctx.eventId) || { entries: false, checks: false }) };
  current[list] = !current[list];
  feedHistoryExpanded.set(ctx.eventId, current);
  const testId = list === 'entries' ? 'detail-feed-entries-toggle' : 'detail-feed-checks-toggle';
  const root = list === 'entries' ? ctx.sections.feedEntries : ctx.sections.feedChecks;
  if (list === 'entries') renderFeedEntries(ctx);
  else renderFeedChecks(ctx);
  focusFeedHistoryToggle(root, testId);
}

/**
 * Hide the toggle at 3 or fewer displayed rows (`spec.total`).
 * "Show all N" uses `spec.labelCount` when set, otherwise `spec.total`.
 * Feed Checks passes the distinct check count as `labelCount`.
 * @param {object} spec
 * @returns {HTMLElement|null}
 */
function renderFeedHistoryToggle(spec) {
  if (spec.total <= FEED_HISTORY_PREVIEW) return null;
  const labelCount = spec.labelCount ?? spec.total;
  const label = spec.expanded
    ? t('event.feedHistoryShowLatest')
    : t(spec.showAllKey, { n: labelCount });
  const mark = spec.expanded ? '\u25B4' : '\u25BE';
  return el('button', {
    type: 'button',
    className: 'feed-history-toggle',
    'data-testid': spec.testId,
    'aria-expanded': spec.expanded ? 'true' : 'false',
    'aria-controls': spec.listId,
    onClick: spec.onClick,
  }, [
    el('span', { 'aria-hidden': 'true' }, [`${mark} `]),
    label,
  ]);
}

// ---------------------------------------------------------------------------
// Sheet DOM + lifecycle
// ---------------------------------------------------------------------------

const SHEET_SHELL = {
  wrapId: 'event-detail-sheet-wrap',
  panelId: 'event-detail-sheet-panel',
  zIndex: '200',
  panelStyle: { maxWidth: '720px', margin: '0 auto', overflowY: 'auto', maxHeight: 'min(100dvh, 100vh)' },
  onBackdropClick: () => closeEventDetailSheet(),
};

/**
 * Open the event detail sheet.
 * @param {object} event - The event record
 * @param {string} operationId
 * @param {string} farmId
 */
export function openEventDetailSheet(event, operationId, farmId) {
  ensureSheetDOM(SHEET_SHELL);
  if (!detailSheet) {
    detailSheet = new Sheet('event-detail-sheet-wrap');
  }

  const panel = document.getElementById('event-detail-sheet-panel');
  if (!panel) return;

  // Clean up previous subscriptions
  unsubs.forEach(fn => fn());
  unsubs = [];
  clear(panel);

  const eventId = event.id;
  resetFeedHistoryExpanded(eventId);

  if (!getById('events', eventId)) {
    logger.warn('events.detail.not_found', { id: eventId });
    panel.appendChild(el('div', { style: { padding: 'var(--space-6)', textAlign: 'center' } }, [
      el('h2', {}, [t('event.notFound')]),
      el('button', { className: 'btn btn-teal', onClick: () => closeEventDetailSheet() }, [t('event.backToEvents')]),
    ]));
    detailSheet.open();
    return;
  }

  const wrapper = el('div', {
    className: 'event-detail',
    'data-testid': 'event-detail-view',
    style: { padding: 'var(--space-4)' },
  });
  panel.appendChild(wrapper);

  const sections = {
    header: el('div', { 'data-testid': 'detail-header' }),
    summary: el('div', { 'data-testid': 'detail-summary' }),
    dmiChart: el('div', { 'data-testid': 'detail-dmi-chart' }),
    dmiNpk: el('div', { 'data-testid': 'detail-dmi-npk' }),
    paddocks: el('div', { 'data-testid': 'detail-paddocks' }),
    preGraze: el('div', { 'data-testid': 'detail-pre-graze' }),
    postGraze: el('div', { 'data-testid': 'detail-post-graze' }),
    groups: el('div', { 'data-testid': 'detail-groups' }),
    feedEntries: el('div', { 'data-testid': 'detail-feed-entries' }),
    feedChecks: el('div', { 'data-testid': 'detail-feed-checks' }),
    notes: el('div', { 'data-testid': 'detail-notes' }),
    submoves: el('div', { 'data-testid': 'detail-submoves' }),
    actions: el('div', { 'data-testid': 'detail-actions' }),
  };

  for (const s of Object.values(sections)) {
    wrapper.appendChild(s);
  }

  const ctx = { eventId, operationId, farmId, sections };

  // Initial render of all sections
  renderAll(ctx);

  // Subscriptions — surgical re-render per section
  unsubs.push(subscribe('events', () => {
    const evt = getById('events', eventId);
    if (!evt) { closeEventDetailSheet(); return; }
    renderHeader(ctx);
    renderSummary(ctx);
    renderNotes(ctx);
    renderActions(ctx);
  }));
  unsubs.push(subscribe('eventPaddockWindows', () => {
    renderPaddocks(ctx);
    renderSubmoves(ctx);
    renderSummary(ctx);
  }));
  // Pre/post-graze inline cards removed — Edit paddock window is the single surface.
  // Still refresh DMI when observations change (paddock list forage line + chart).
  unsubs.push(subscribe('paddockObservations', () => {
    renderPaddocks(ctx);
    renderDmiChart(ctx);
  }));
  unsubs.push(subscribe('eventFeedEntries', () => {
    renderFeedEntries(ctx);
    renderDmiChart(ctx);
    renderDmiNpk(ctx);
    renderSummary(ctx);
  }));
  const refreshChecks = () => {
    if (!wrapper.isConnected) return;
    renderFeedChecks(ctx);
    renderDmiChart(ctx);
  };
  unsubs.push(subscribe('eventFeedChecks', refreshChecks));
  unsubs.push(subscribe('eventFeedCheckItems', refreshChecks));
  unsubs.push(subscribe('eventGroupWindows', () => {
    renderGroups(ctx);
    renderSummary(ctx);
    renderDmiNpk(ctx);
  }));

  detailSheet.open();
}

/**
 * Close the event detail sheet.
 */
export function closeEventDetailSheet() {
  unsubs.forEach(fn => fn());
  unsubs = [];
  if (detailSheet) detailSheet.close();
}

function renderAll(ctx) {
  renderHeader(ctx);
  renderSummary(ctx);
  renderDmiChart(ctx);
  renderDmiNpk(ctx);
  renderPaddocks(ctx);
  // Inline pre/post-graze sections intentionally empty (list + Edit only).
  clear(ctx.sections.preGraze);
  clear(ctx.sections.postGraze);
  renderGroups(ctx);
  renderFeedEntries(ctx);
  renderFeedChecks(ctx);
  renderNotes(ctx);
  renderSubmoves(ctx);
  renderActions(ctx);
}

// ---------------------------------------------------------------------------
// §1: Header
// ---------------------------------------------------------------------------

function renderHeader(ctx) {
  const el2 = ctx.sections.header;
  clear(el2);
  const event = getById('events', ctx.eventId);
  if (!event) return;

  const isActive = !event.dateOut;
  el2.appendChild(el('div', {
    style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-4)' },
  }, [
    el('button', {
      className: 'btn btn-ghost',
      'aria-label': 'Back',
      'data-testid': 'detail-back-btn',
      onClick: () => closeEventDetailSheet(),
    }, ['\u2190']),
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
      // OI-0147 Bug B fix: Audit button \u2014 gated to dev members. Leftmost in the
      // right-side action cluster so the cancel/x stays at the far right.
      // Neutral outline style (no amber) \u2014 the [DEV MODE] badge on the audit
      // page itself signals the destination; this button stays unobtrusive.
      isCurrentUserDev(event.operationId) ? el('button', {
        className: 'btn btn-outline btn-xs',
        'data-testid': 'event-detail-audit-button',
        onClick: () => navigate(`#/dev/audit?id=${event.id}`),
      }, [t('event.detailAuditButton')]) : null,
      el('span', {
        className: `badge ${isActive ? 'badge-teal' : 'badge-grey'}`,
        'data-testid': 'detail-status-badge',
      }, [isActive ? t('event.active') : t('event.closed')]),
      el('button', {
        className: 'btn btn-ghost btn-xs',
        'data-testid': 'detail-cancel-btn',
        onClick: () => closeEventDetailSheet(),
      }, ['\u2715']),
    ].filter(Boolean)),
  ]));
}

// ---------------------------------------------------------------------------
// §2: Event Summary (hero)
// ---------------------------------------------------------------------------

function renderSummary(ctx) {
  const el2 = ctx.sections.summary;
  clear(el2);
  const event = getById('events', ctx.eventId);
  if (!event) return;

  const unitSys = getUnitSystem();
  const todayStr = getLocalTodayStr();
  // OI-0117: event start is derived from the earliest child window.
  const eventStart = getEventStart(ctx.eventId);
  const eventDateIn = eventStart?.date || null;
  const eventTimeIn = eventStart?.time || null;
  const dayCount = eventDateIn ? daysBetweenInclusive(eventDateIn, event.dateOut || todayStr) : 0;

  // Head count and weight from group windows (OI-0091: live recompute for open windows)
  const memberships = getAll('animalGroupMemberships');
  const animals = getAll('animals');
  const animalClasses = getAll('animalClasses');
  const animalWeightRecords = getAll('animalWeightRecords');
  const calvingRecords = getAll('animalCalvingRecords');
  const animalLactationPeriods = getAll('animalLactationPeriods');
  const now = event.dateOut || todayStr;
  const gws = getAll('eventGroupWindows').filter(gw => gw.eventId === ctx.eventId && !gw.dateLeft);
  const liveByGwId = new Map();
  let totalHead = 0;
  let totalWeightKg = 0;
  for (const gw of gws) {
    const liveHead = getLiveWindowHeadCount(gw, { memberships, animals, now });
    const liveAvg = getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now });
    liveByGwId.set(gw.id, { head: liveHead, avg: liveAvg });
    totalHead += liveHead;
    totalWeightKg += liveHead * liveAvg;
  }
  const totalWeightDisplay = display(totalWeightKg, 'weight', unitSys, 0);

  // AU calc — OI-0157-B1: route through ANI-AU registry call. Math
  // preserved via the headCount / avgWeightKg back-conversion.
  const auValue = getCalcByName('ANI-AU').fn({
    headCount: totalHead,
    avgWeightKg: totalWeightKg / Math.max(totalHead, 1),
  });

  // DMI from DMI-2 (daily target)
  const dmi2 = getCalcByName('DMI-2');
  let dailyDmi = 0;
  const dmiResults = [];
  if (dmi2) {
    for (const gw of gws) {
      const live = liveByGwId.get(gw.id) || { head: 0, avg: 0 };
      // OI-0279: per-class DMI % from the group's member mix.
      const d = groupDayDmi(gw, now, { memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods, head: live.head, avgWeightKg: live.avg });
      dmiResults.push({ ...d, groupWindow: gw });
      dailyDmi += d.kg;
    }
  }
  const dmiNote = dmiBasisNote(dmiResults);
  const dmiDisplay = dailyDmi > 0 ? display(dailyDmi, 'weight', unitSys, 1) : null;

  // Feed cost
  const cst1 = getCalcByName('CST-1');
  let totalCost = 0;
  if (cst1) {
    const feedEntries = getAll('eventFeedEntries').filter(fe => fe.eventId === ctx.eventId);
    const batches = getAll('batches');
    const batchMap = new Map(batches.map(b => [b.id, b]));
    totalCost = cst1.fn({
      entries: feedEntries.map(fe => ({
        qtyUnits: fe.quantity,
        costPerUnit: batchMap.get(fe.batchId)?.costPerUnit ?? 0,
      })),
    });
  }

  // Hero line tokens
  const heroTokens = [`Day ${dayCount}`, `${totalHead} head`, `${totalWeightDisplay}`];
  if (dmiDisplay) heroTokens.push(`${dmiDisplay} ${t('dmi.targetForecast')}`);
  heroTokens.push(`${auValue.toFixed(1)} AU`);

  // Sub-line
  const dateOutStr = event.dateOut ? formatShortDate(event.dateOut) : '\u2014';
  // OI-0288 / #582: move links decide which Edit move time entry points show.
  const moveLinks = getMoveLinks(ctx.eventId);

  el2.appendChild(el('div', { className: 'card', style: { marginBottom: 'var(--space-5)' } }, [
    el('div', { style: { fontSize: '16px', fontWeight: '600', marginBottom: 'var(--space-2)' }, 'data-testid': 'detail-hero-line', ...(dmiNote ? { title: dmiNote } : {}) }, [
      heroTokens.join(' \u00B7 '),
    ]),
    el('div', { style: { fontSize: '13px', color: 'var(--text2)', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' } }, [
      'In ',
      (() => {
        // OI-0115/OI-0117: capture the render-time value so phantom `change`
        // events fired during teardown cannot write garbage. Writes go through
        // `setEventStart()` which updates the earliest child window rather
        // than a stored `events.date_in` column (dropped in migration 028).
        const renderedDateIn = eventDateIn || '';
        const dateInInput = el('input', { type: 'date', value: renderedDateIn, style: { fontSize: '13px', padding: '2px 4px', border: '0.5px solid var(--border2)', borderRadius: '4px', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'inherit', width: '130px' } });
        dateInInput.addEventListener('change', async () => {
          // Guard 1: the element was torn down by a re-render. Ignore the
          // phantom change — the new input (with the correct derived value
          // from the current store) is now authoritative.
          if (!dateInInput.isConnected) return;
          const newDate = dateInInput.value;
          if (!newDate) return;
          // Guard 2: the value hasn't actually changed from the render-time
          // snapshot. Only a real user-driven edit should proceed.
          if (newDate === renderedDateIn) return;
          // Guard 3: the store's current derived value already matches what
          // the user typed — no-op update that would only re-fire subscribers.
          const currentStart = getEventStart(ctx.eventId);
          if (newDate === (currentStart?.date || '')) return;
          // OI-0288 / #582: a start that is tied to the source close opens the
          // Edit move time confirm (both ends together) instead of a dest-only write.
          const tiedSourceId = destStartOpensConfirm(ctx.eventId);
          if (tiedSourceId) {
            dateInInput.value = renderedDateIn;
            openEditMoveTimeDialog({ sourceEventId: tiedSourceId, destEventId: ctx.eventId, newDate, newTime: currentStart?.time ?? null, origin: 'dest' });
            return;
          }
          const result = await setEventStart(ctx.eventId, newDate, currentStart?.time ?? null, {
            confirm: (names) => window.confirm(
              `Moving the event start will also update these windows with the same opening time: ${names.join(', ')}. Continue?`
            ),
          });
          if (result.blockedBy) {
            window.alert(`Cannot move event start to ${newDate}. "${result.blockedBy.name}" opened on ${result.blockedBy.date}${result.blockedBy.time ? ' ' + result.blockedBy.time : ''}, which is before the new start. Edit that window first.`);
            dateInInput.value = renderedDateIn;
            return;
          }
          if (result.cancelled) {
            dateInInput.value = renderedDateIn;
          }
        });
        return dateInInput;
      })(),
      (() => {
        // OI-0116/OI-0117: sibling time input. Same teardown guards; writes
        // now go through `setEventStart()` rather than a stored column.
        const renderedTimeIn = eventTimeIn || '';
        const timeInInput = el('input', { type: 'time', value: renderedTimeIn, placeholder: 'HH:MM', 'data-testid': 'detail-time-in', style: { fontSize: '13px', padding: '2px 4px', border: '0.5px solid var(--border2)', borderRadius: '4px', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'inherit', width: '90px' } });
        timeInInput.addEventListener('change', async () => {
          // Guard 1: teardown. Phantom change after DOM removal is ignored.
          if (!timeInInput.isConnected) return;
          const raw = timeInInput.value;
          // Empty string → null (normalize, don't store "").
          const newTime = raw === '' ? null : raw;
          // Guard 2: render-time snapshot identity (phantom no-op).
          if ((newTime ?? '') === renderedTimeIn) return;
          // Guard 3: already matches the store's derived time.
          const currentStart = getEventStart(ctx.eventId);
          if ((newTime ?? null) === (currentStart?.time ?? null)) return;
          const tiedSourceId = destStartOpensConfirm(ctx.eventId);
          if (tiedSourceId) {
            timeInInput.value = renderedTimeIn;
            openEditMoveTimeDialog({ sourceEventId: tiedSourceId, destEventId: ctx.eventId, newDate: currentStart?.date ?? null, newTime, origin: 'dest' });
            return;
          }
          const result = await setEventStart(ctx.eventId, currentStart?.date ?? null, newTime, {
            confirm: (names) => window.confirm(
              `Moving the event start time will also update these windows with the same opening date: ${names.join(', ')}. Continue?`
            ),
          });
          if (result.blockedBy) {
            window.alert(`Cannot move event start time. "${result.blockedBy.name}" opened on ${result.blockedBy.date}${result.blockedBy.time ? ' ' + result.blockedBy.time : ''}, which is before the new start. Edit that window first.`);
            timeInInput.value = renderedTimeIn;
            return;
          }
          if (result.cancelled) {
            timeInInput.value = renderedTimeIn;
          }
        });
        return timeInInput;
      })(),
      moveLinks.sourceEventId ? el('button', {
        className: 'btn btn-outline btn-xs',
        'data-testid': 'detail-edit-move-time-dest',
        onClick: () => openEditMoveTimeDialog({ sourceEventId: moveLinks.sourceEventId, destEventId: ctx.eventId, origin: 'dest' }),
      }, [t('event.editMoveTime.action')]) : null,
      ' \u00B7 Out ',
      ...renderOutNodes(ctx, event, moveLinks, dateOutStr),
      ` \u00B7 $${totalCost.toFixed(2)}`,
    ].filter(Boolean)),
  ]));
}

/**
 * OI-0288 / #582: Out shows date and time. On a source with a linked dest it is
 * the entry into Edit move time (not a bare `date_out` editor); with no linked
 * dest it stays read-only (Reopen is unchanged).
 */
function renderOutNodes(ctx, event, moveLinks, dateOutStr) {
  if (!moveLinks.destEventIds.length) {
    return [event.dateOut ? formatWindowInstant(event.dateOut, event.timeOut) : dateOutStr];
  }
  const nodes = [];
  if (event.dateOut) {
    const inputStyle = { fontSize: '13px', padding: '2px 4px', border: '0.5px solid var(--border2)', borderRadius: '4px', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'inherit' };
    const renderedDate = event.dateOut;
    const renderedTime = event.timeOut || '';
    const dateOutInput = el('input', { type: 'date', value: renderedDate, 'data-testid': 'detail-date-out', style: { ...inputStyle, width: '130px' } });
    const timeOutInput = el('input', { type: 'time', value: renderedTime, 'data-testid': 'detail-time-out', style: { ...inputStyle, width: '90px' } });
    const open = () => {
      if (!dateOutInput.isConnected) return;
      const newDate = dateOutInput.value;
      const newTime = timeOutInput.value || null;
      dateOutInput.value = renderedDate;
      timeOutInput.value = renderedTime;
      if (!newDate || (newDate === renderedDate && (newTime || '') === renderedTime)) return;
      openEditMoveTimeDialog({ sourceEventId: ctx.eventId, destEventId: resolveDestForSource(ctx.eventId).destEventId, newDate, newTime, origin: 'source' });
    };
    dateOutInput.addEventListener('change', open);
    timeOutInput.addEventListener('change', open);
    nodes.push(dateOutInput, timeOutInput);
  } else {
    nodes.push(dateOutStr);
  }
  nodes.push(el('button', {
    className: 'btn btn-outline btn-xs',
    'data-testid': 'detail-edit-move-time-source',
    onClick: () => openEditMoveTimeDialog({ sourceEventId: ctx.eventId, destEventId: resolveDestForSource(ctx.eventId).destEventId, origin: 'source' }),
  }, [t('event.editMoveTime.action')]));
  return nodes;
}

// ---------------------------------------------------------------------------
// §3: DMI — Last 3 Days
// ---------------------------------------------------------------------------

function renderDmiChart(ctx) {
  const el2 = ctx.sections.dmiChart;
  if (!el2.isConnected) return;
  clear(el2);

  const dmi8 = getCalcByName('DMI-8');
  if (!dmi8) {
    logger.info('dmi.chart.skipped', 'DMI-8 not registered');
    return;
  }

  const event = getById('events', ctx.eventId);
  if (!event) return;

  const unitSys = getUnitSystem();
  // OI-0119: shared chart-context + cascade model. Date-routing source-event
  // bridge lives inside computeDmi8Days.
  const chartData = computeDmi8Days(event, dmi8);

  if (!chartData.length) return;

  const card = el('div', { className: 'card', style: { marginBottom: 'var(--space-5)' } }, [
    el('div', { className: 'sec', style: { marginBottom: 'var(--space-3)' } }, ['DMI \u2014 LAST 3 DAYS']),
    renderDmiChartComponent(chartData, unitSys, {
      onNoPastureData: (reason, ctxInfo) => {
        if (!ctxInfo?.pwId) return;
        const pw = getById('eventPaddockWindows', ctxInfo.pwId);
        const ownerEvent = pw ? getById('events', pw.eventId) : null;
        if (reason === 'missing_observation' || reason === 'assumed_full_cover') {
          if (pw && ownerEvent) openEditPaddockWindowDialog(pw, ownerEvent, ctx.operationId);
        } else if (reason === 'missing_forage_type') {
          // OI-0265 Lk1: open that paddock's location edit sheet in place.
          const loc = pw ? getById('locations', pw.locationId) : null;
          if (loc) openLocationSheet(loc, ctx.operationId, loc.farmId);
        }
      },
    }),
  ]);

  const feedLine = renderEventFeedRemainingLine(event.id, {
    today: getLocalTodayStr(),
    testId: `detail-feed-remaining-${event.id}`,
  }).element;
  if (feedLine) card.appendChild(feedLine);

  // #655 R7: measured run-out line under the calculated feed-remaining line (when
  // that shows) on stored-only events whose checks run > 10 % off target. On a
  // no_pasture (non-confinement) event it shows even though the calculated line
  // stays hidden (OI-0209).
  const runoutLine = renderMeasuredRunoutLine(event.id, {
    today: getLocalTodayStr(), unitSystem: unitSys, testId: `detail-feed-runout-${event.id}`,
  });
  if (runoutLine) card.appendChild(runoutLine);

  el2.appendChild(card);
}

// ---------------------------------------------------------------------------
// §4: Paddocks
// ---------------------------------------------------------------------------

function renderPaddocks(ctx) {
  const el2 = ctx.sections.paddocks;
  clear(el2);

  const epws = getAll('eventPaddockWindows').filter(w => w.eventId === ctx.eventId && !w.dateClosed);
  if (!epws.length) return;

  const unitSys = getUnitSystem();
  const todayStr = getLocalTodayStr();

  const card = el('div', { className: 'card', style: { marginBottom: 'var(--space-5)' } }, [
    el('div', { className: 'sec', style: { marginBottom: 'var(--space-3)' } }, [t('event.paddocks')]),
  ]);

  const sortedOpen = [...epws].sort((a, b) => (a.dateOpened || '').localeCompare(b.dateOpened || '')
    || (a.timeOpened || '').localeCompare(b.timeOpened || ''));
  const groups = [];
  const seenCohorts = new Set();
  for (const pw of sortedOpen) {
    if (pw.openCohortId) {
      if (seenCohorts.has(pw.openCohortId)) continue;
      seenCohorts.add(pw.openCohortId);
      groups.push({
        kind: 'cohort',
        id: pw.openCohortId,
        members: sortedOpen.filter((w) => w.openCohortId === pw.openCohortId),
      });
    } else {
      groups.push({ kind: 'single', id: pw.id, members: [pw] });
    }
  }

  function rowGetsClose(pw) {
    if (pw.openCohortId) return true;
    return epws.length > 1;
  }

  function appendPaddockRow(parent, pw) {
    const loc = getById('locations', pw.locationId);
    const locName = loc?.name || '?';
    const locHa = loc?.areaHectares ?? loc?.areaHa;
    // Number only: the row appends its own short unit (ac/ha); display() would add 'acres' too.
    const areaDisplay = locHa ? (unitSys === 'imperial' ? convert(locHa, 'area', 'toImperial') : locHa).toFixed(2) : '';
    const areaUnit = unitSys === 'imperial' ? 'ac' : 'ha';
    const dayCount = daysBetweenInclusive(pw.dateOpened, todayStr);

    const headerText = `${locName}`;
    const statsText = areaDisplay ? `${areaDisplay} ${areaUnit} \u00B7 Day ${dayCount} on paddock` : `Day ${dayCount} on paddock`;

    // Latest pre-graze observation for this paddock (OI-0112: paddock_observations).
    const obs = getAll('paddockObservations')
      .filter(o => o.locationId === pw.locationId && o.type === 'open' && o.source === 'event' && (o.sourceId === pw.id || !o.sourceId))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0];

    const heightStr = obs?.forageHeightCm != null ? display(obs.forageHeightCm, 'length', unitSys, 1) : '\u2014';
    const coverStr = obs?.forageCoverPct != null ? `${obs.forageCoverPct}%` : '\u2014';

    const forageLine = el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, [
      `Height ${heightStr} \u00B7 Cover ${coverStr}`,
    ]);
    const pwCard = el('div', {
      style: { borderBottom: '1px solid var(--border)', padding: 'var(--space-3) 0' },
      'data-testid': `detail-paddock-${pw.id}`,
    }, [
      el('div', { style: { fontWeight: '600', fontSize: '14px' } }, [headerText]),
      el('div', { style: { fontSize: '12px', color: 'var(--text2)', marginBottom: 'var(--space-1)' } }, [statsText]),
      isConfinementLocation(loc)
        ? wrapInactiveForage(forageLine, `detail-paddock-forage-${pw.id}`)
        : forageLine,
    ]);

    // Action buttons
    const pwBtns = el('div', { style: { display: 'flex', gap: '6px', marginTop: 'var(--space-2)' } });
    pwBtns.appendChild(el('button', {
      className: 'btn btn-outline btn-xs',
      onClick: () => { const evt = getById('events', ctx.eventId); openEditPaddockWindowDialog(pw, evt, ctx.operationId); },
    }, ['Edit']));
    if (rowGetsClose(pw)) {
      pwBtns.appendChild(el('button', {
        className: 'btn btn-teal btn-xs',
        'data-testid': `detail-close-paddock-${pw.id}`,
        onClick: () => openSubmoveCloseSheet(pw, ctx.operationId),
      }, [t('event.closePaddock')]));
    }
    pwCard.appendChild(pwBtns);
    parent.appendChild(pwCard);
  }

  for (const group of groups) {
    if (group.kind === 'cohort') {
      const names = group.members
        .map((pw) => getById('locations', pw.locationId)?.name || '?')
        .join(', ');
      const block = el('div', {
        'data-testid': `detail-cohort-${group.id}`,
        style: { marginBottom: 'var(--space-2)' },
      }, [
        el('div', {
          style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginTop: 'var(--space-2)' },
        }, [
          el('div', { style: { fontWeight: '600', fontSize: '13px' } }, [
            t('event.openedTogether', { names }),
          ]),
          el('button', {
            className: 'btn btn-teal btn-xs',
            'data-testid': `detail-close-cohort-${group.id}`,
            onClick: () => openSubmoveCloseSheet(group.members, ctx.operationId),
          }, [t('event.closeThese')]),
        ]),
      ]);
      for (const pw of group.members) appendPaddockRow(block, pw);
      card.appendChild(block);
    } else {
      appendPaddockRow(card, group.members[0]);
    }
  }

  el2.appendChild(card);
}

// ---------------------------------------------------------------------------
// §5 / §6: Pre-graze / Post-graze inline cards REMOVED
// Single pasture surface is the paddock list + Edit sheet (edit-paddock-window).
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// §7: Groups
// ---------------------------------------------------------------------------

function renderGroups(ctx) {
  const el2 = ctx.sections.groups;
  clear(el2);
  const event = getById('events', ctx.eventId);
  if (!event) return;

  const isActive = !event.dateOut;
  const unitSys = getUnitSystem();
  const todayStr = getLocalTodayStr();
  const now = event.dateOut || todayStr;
  const memberships = getAll('animalGroupMemberships');
  const animals = getAll('animals');
  const animalClasses = getAll('animalClasses');
  const animalWeightRecords = getAll('animalWeightRecords');
  const gws = getAll('eventGroupWindows').filter(gw => gw.eventId === ctx.eventId && !gw.dateLeft);

  const card = el('div', { className: 'card', style: { marginBottom: 'var(--space-5)' } }, [
    el('div', { className: 'sec', style: { marginBottom: 'var(--space-3)' } }, [t('event.groups')]),
  ]);

  if (!gws.length) {
    card.appendChild(el('div', { className: 'form-hint' }, [t('event.noGroups')]));
  }

  for (const gw of gws) {
    const grp = getById('groups', gw.groupId);
    const grpName = grp?.name || '?';
    const liveHead = getLiveWindowHeadCount(gw, { memberships, animals, now });
    const liveAvg = getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now });
    const weightDisplay = liveAvg > 0 ? display(liveAvg, 'weight', unitSys, 0) : '\u2014';
    // OI-0157-B1: route through ANI-AU registry call.
    const au = getCalcByName('ANI-AU').fn({ headCount: liveHead, avgWeightKg: liveAvg });

    const row = el('div', {
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 'var(--space-2) 0', borderBottom: '1px solid var(--border)' },
      'data-testid': `detail-group-${gw.id}`,
    }, [
      el('div', {}, [
        el('div', { style: { fontSize: '14px', fontWeight: '500' } }, [
          el('span', { style: { display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: 'var(--color-green-base)', marginRight: '6px' } }),
          grpName,
        ]),
        el('div', { style: { fontSize: '12px', color: 'var(--text2)' } }, [
          `${liveHead} head \u00B7 avg ${weightDisplay} \u00B7 ${au.toFixed(1)} AU`,
        ]),
      ]),
      el('div', { style: { display: 'flex', gap: 'var(--space-2)' } }, [
        isActive ? el('button', {
          className: 'btn btn-teal btn-xs',
          // OI-0160: pass `scopedGroupWindowId` so the wizard runs in
          // scoped mode and only closes this group's window — not every
          // group on the event. Mirrors `src/features/dashboard/index.js`
          // line 919 (open-event card) + line 1375 (group strip).
          'data-testid': `detail-group-move-${gw.id}`,
          onClick: () => openMoveWizard(event, ctx.operationId, ctx.farmId, { scopedGroupWindowId: gw.id }),
        }, [t('dashboard.move')]) : null,
        el('button', {
          className: 'btn btn-outline btn-xs',
          onClick: () => openEditGroupWindowDialog(gw, event, ctx.operationId),
        }, ['Edit']),
        isActive ? el('button', {
          className: 'btn btn-ghost btn-xs',
          'data-testid': `detail-remove-group-${gw.id}`,
          onClick: () => openRemoveGroupPicker(ctx, gw),
        }, ['\u2715']) : null,
      ].filter(Boolean)),
    ].filter(Boolean));

    card.appendChild(row);
  }

  if (isActive) {
    card.appendChild(el('button', {
      className: 'btn btn-outline btn-sm',
      style: { marginTop: 'var(--space-3)' },
      'data-testid': 'detail-add-group',
      onClick: () => openGroupAddSheet(event, ctx.operationId),
    }, [t('event.addGroup')]));
  }

  el2.appendChild(card);
}

// ---------------------------------------------------------------------------
// §8: Feed Entries
// ---------------------------------------------------------------------------

/**
 * OI-0108 — pure helper for the feed-entry DM display (testable seam).
 * Returns { text, missing } where `missing` is true when the batch lacks
 * weightPerUnitKg or dmPct (silent-zero guard).
 */
export function computeFeedEntryDm(quantity, batch, unitSys) {
  const weightKg = batch?.weightPerUnitKg;
  const dmPct = batch?.dmPct;
  const canCompute = weightKg != null && weightKg > 0 && dmPct != null && dmPct > 0;
  // OI-0278 Ua: short unit ("lb" / "kg") via the shared helper.
  const massUnit = shortUnit('weight', unitSys);
  if (!canCompute) {
    return { text: t('event.feedEntryDm', { n: '—', unit: massUnit }), missing: true };
  }
  const dm = dmKg(quantity || 0, { weight: weightKg, dmPct });
  if (dm == null) return { text: t('event.feedEntryDm', { n: '—', unit: massUnit }), missing: true };
  const n = formatMeasure(dm, 'weight', { unitSystem: unitSys, decimals: 0, unitInHeader: true });
  return { text: t('event.feedEntryDm', { n, unit: massUnit }), missing: false };
}

/** #615 F1: stamped rows (kind, feed type, or batch + both snapshots) use the
 * row conversion; unstamped legacy rows still read the live lot. */
export function feedEntryDmConversion(row, snap, batch) {
  return isStampedFeedRow(row)
    ? { weightPerUnitKg: snap.weight, dmPct: snap.dmPct }
    : batch;
}

function renderFeedEntries(ctx) {
  const restoreEntriesToggle = feedHistoryToggleWasFocused('detail-feed-entries-toggle');
  const el2 = ctx.sections.feedEntries;
  clear(el2);
  const rawEvent = getById('events', ctx.eventId);
  if (!rawEvent) return;
  // OI-0117: feed-entry-inline-form's pure validators (clampDateToEvent,
  // validateFeedEntryForm) read `event.dateIn`. Decorate with the derived
  // start here so those pure functions keep their current shape.
  const event = { ...rawEvent, dateIn: getEventStart(ctx.eventId)?.date || null };

  const isActive = !event.dateOut;
  const feedEntries = getAll('eventFeedEntries')
    .filter(fe => fe.eventId === ctx.eventId && (fe.entryType !== 'removal' || fe.kind === 'pool_removal'))
    .sort(compareFeedHistoryNewestFirst);
  const entriesExpanded = isFeedHistoryExpanded(ctx.eventId, 'entries');
  const visibleEntries = entriesExpanded ? feedEntries : feedEntries.slice(0, FEED_HISTORY_PREVIEW);
  const batches = getAll('batches');
  const batchMap = new Map(batches.map(b => [b.id, b]));
  const allEntries = getAll('eventFeedEntries');
  const allChecks = getAll('eventFeedChecks');

  const card = el('div', { className: 'card', style: { marginBottom: 'var(--space-5)' } });

  // Section header — title + "+ Add feed" button (v1 pattern)
  const headerChildren = [
    el('div', { className: 'sec', style: { margin: '0' } }, [t('event.feedEntries')]),
  ];
  if (isActive) {
    headerChildren.push(el('button', {
      className: 'btn btn-green btn-xs',
      'data-testid': 'detail-add-feed',
      onClick: () => {
        openDeliverFeedSheet(event, ctx.operationId, { onSaved: () => renderFeedEntries(ctx) });
      },
    }, ['+ Add feed']));
  }
  card.appendChild(el('div', {
    style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-3)' },
  }, headerChildren));

  // List of existing entries. Newest first; collapsed shows the latest 3 rows.
  const list = el('div', { id: 'detail-feed-entries-list', style: { marginBottom: '10px' } });
  if (!feedEntries.length) {
    list.appendChild(el('div', { className: 'form-hint' }, [t('event.noFeedEntries')]));
  } else {
    const unitSys = getUnitSystem();
    for (const fe of visibleEntries) {
      const batch = batchMap.get(fe.batchId);
      const snap = feedSnapshot(fe, batches);
      const movement = fe.kind === 'pool_carry' || fe.kind === 'pool_removal';
      const residual = isResidualRow(fe, { checks: allChecks, entries: allEntries });
      const feedName = batch?.name || getById('feedTypes', fe.feedTypeId)?.name || '?';
      const unit = fe.unitSnapshot || batch?.unit || '';
      // OI-0140: surface which paddock window each entry was attributed to.
      // Mirrors the existing arrow format used on the Feed Checks rows below.
      const feLoc = fe.locationId ? getById('locations', fe.locationId) : null;
      const feLocName = feLoc?.name || '?';
      const movementWord = movement ? poolMovementWord(fe.kind) : '';
      const desc = residual
        ? `${unit ? feedQuantityLabel(fe.quantity ?? 0, unit) : (fe.quantity ?? 0)} ${feedName} → ${feLocName} · ${t('pool.leftAsResidual')}`.trim()
        : `${unit ? feedQuantityLabel(fe.quantity ?? 0, unit) : (fe.quantity ?? 0)} ${feedName} → ${feLocName}${movementWord ? ` · ${movementWord}` : ''}`.trim();
      const cost = (fe.quantity || 0) * (batch?.costPerUnit ?? 0);

      // OI-0108: formula produces dry matter DELIVERED (DM), not DMI (per-head intake).
      // The guard below shows em-dash when batch is missing weight/DM — otherwise a
      // legitimate `quantity === 0` row is indistinguishable from a missing-data row.
      const dm = computeFeedEntryDm(fe.quantity, feedEntryDmConversion(fe, snap, batch), unitSys);
      const dmDivAttrs = { 'data-testid': `detail-feed-entry-dm-${fe.id}` };
      if (dm.missing) dmDivAttrs.title = t('event.feedEntryDmMissing');

      const rightChildren = [
        el('div', {
          style: { textAlign: 'right', fontSize: '12px', color: 'var(--text2)', lineHeight: '1.4' },
        }, [
          el('div', dmDivAttrs, [dm.text]),
          el('div', {}, [`$${cost.toFixed(2)}`]),
        ]),
      ];
      if (isActive && !movement) {
        rightChildren.push(el('button', {
          className: 'btn btn-outline btn-xs',
          onClick: () => {
            openFeedFormEdit(fe);
            renderFeedEntries(ctx);
          },
        }, ['Edit']));
        rightChildren.push(el('button', {
          className: 'btn btn-outline btn-xs',
          style: { color: 'var(--red-d)', borderColor: 'var(--red-d)' },
          onClick: () => {
            if (!confirm(t('event.confirmDeleteFeed'))) return;
            try { deleteFeedEntry(fe); }
            catch (error) { globalThis.alert(error.message); }
          },
        }, ['\u00D7']));
      }

      list.appendChild(el('div', {
        'data-testid': 'detail-feed-entry-row',
        'data-entry-id': fe.id,
        style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '7px 0', borderBottom: '0.5px solid var(--border)' },
      }, [
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { style: { fontSize: '13px', fontWeight: '500' } }, [`${formatShortDate(fe.date) || '\u2014'} ${fe.time || '00:00'}`]),
          el('div', { style: { fontSize: '11px', color: 'var(--text2)' } }, [desc || '\u2014']),
        ]),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexShrink: '0' } }, rightChildren),
      ]));
    }
  }
  card.appendChild(list);
  const entriesToggle = renderFeedHistoryToggle({
    expanded: entriesExpanded,
    total: feedEntries.length,
    listId: 'detail-feed-entries-list',
    testId: 'detail-feed-entries-toggle',
    showAllKey: 'event.feedEntriesShowAll',
    onClick: () => toggleFeedHistory(ctx, 'entries'),
  });
  if (entriesToggle) card.appendChild(entriesToggle);

  // Inline add/edit form mount — survives subscriber-triggered re-renders via module state
  const formContainer = el('div', { 'data-testid': 'feed-entry-inline-form' });
  card.appendChild(formContainer);
  if (isActive && isFeedFormOpen()) {
    renderInlineFeedForm(formContainer, {
      event,
      operationId: ctx.operationId,
      onAfterSave: () => renderFeedEntries(ctx),
      onAfterCancel: () => renderFeedEntries(ctx),
    });
  }

  // Footer: Move feed out only (Deliver feed big button removed — replaced by + Add feed in header)
  if (isActive) {
    card.appendChild(el('div', { style: { display: 'flex', gap: '6px', marginTop: 'var(--space-3)' } }, [
      el('button', {
        className: 'btn btn-outline btn-sm',
        onClick: () => openMoveFeedOutSheet(event, ctx.operationId, ctx.farmId),
      }, ['Move feed out']),
    ]));
  }

  el2.appendChild(card);
  if (restoreEntriesToggle) focusFeedHistoryToggle(el2, 'detail-feed-entries-toggle');
}

// ---------------------------------------------------------------------------
// §9: Feed Checks
// ---------------------------------------------------------------------------

function renderFeedChecks(ctx) {
  const restoreChecksToggle = feedHistoryToggleWasFocused('detail-feed-checks-toggle');
  const el2 = ctx.sections.feedChecks;
  clear(el2);
  const event = getById('events', ctx.eventId);
  if (!event) return;

  const isActive = !event.dateOut;
  const checks = getAll('eventFeedChecks').filter(fc => fc.eventId === ctx.eventId);
  const checkIds = new Set(checks.map(c => c.id));
  const items = getAll('eventFeedCheckItems').filter(i => checkIds.has(i.feedCheckId));

  if (!checks.length && !isActive) return;

  const card = el('div', { className: 'card', style: { marginBottom: 'var(--space-5)' } }, [
    el('div', { className: 'sec', style: { marginBottom: 'var(--space-3)' } }, [t('event.feedChecks')]),
  ]);

  if (!checks.length) {
    card.appendChild(el('div', { className: 'form-hint' }, [t('event.noFeedChecks')]));
  }

  // Render one row per (check × item). A check can have N items (one per
  // batch × location feed line). SP-10 §9 Edit dialog is per-item.
  const checkById = new Map(checks.map(c => [c.id, c]));
  const pairs = items.map(item => ({ check: checkById.get(item.feedCheckId), item }));
  pairs.sort((a, b) => compareFeedHistoryNewestFirst(a.check, b.check));
  const orderedCheckIds = [];
  const seenChecks = new Set();
  for (const { check } of pairs) {
    if (!check || seenChecks.has(check.id)) continue;
    seenChecks.add(check.id);
    orderedCheckIds.push(check.id);
  }
  // Collapsed keeps the latest 3 displayed rows, in this newest-first order.
  // A check can split at that fold. "Show all N" still counts distinct checks.
  const displayedPairs = pairs.filter(pair => pair.check);
  const checksExpanded = isFeedHistoryExpanded(ctx.eventId, 'checks');
  const visiblePairs = checksExpanded
    ? displayedPairs
    : displayedPairs.slice(0, FEED_HISTORY_PREVIEW);

  const list = el('div', { id: 'detail-feed-checks-list' });
  const entryRows = getAll('eventFeedEntries');
  for (const { check, item } of visiblePairs) {
    const batch = getById('batches', item.batchId);
    const loc = getById('locations', item.locationId);
    const dateStr = `${formatShortDate(check.date || check.checkDate || check.createdAt)}${check.time ? ` ${check.time}` : ''}`;
    const itemType = item.feedTypeId || feedSnapshot(item, getAll('batches')).feedTypeId;
    const residual = entryRows.find(row => isResidualRow(row, { checks, entries: entryRows }) && row.transferId === check.id && row.locationId === item.locationId && row.feedTypeId === itemType);
    const remUnit = residual?.unitSnapshot || item.unitSnapshot || batch?.unit || '';
    const remQty = residual ? residual.quantity : item.remainingQuantity;
    const remStr = remUnit ? feedQuantityLabel(remQty, remUnit) : String(remQty);
    const batchName = batch?.name || getById('feedTypes', item.feedTypeId)?.name || '?';
    const locName = loc?.name || '?';
    const noteStr = check.notes ? ` \u00B7 ${check.notes}` : '';
    const residualTag = residual ? ` \u00B7 ${t('pool.leftAsResidual')}` : '';

    list.appendChild(el('div', {
      'data-testid': 'detail-feed-check-row',
      'data-check-id': check.id,
      'data-item-id': item.id,
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px', padding: '4px 0', borderBottom: '1px solid var(--border)' },
    }, [
      el('span', { style: { flex: '1', minWidth: '0' } }, [`${dateStr} \u00B7 ${batchName} \u2192 ${locName} \u00B7 ${remStr}${residualTag}${noteStr}`]),
      el('button', {
        className: 'btn btn-ghost btn-xs',
        onClick: () => openEditFeedCheckDialog(check, item, event, ctx.operationId),
      }, ['\u270E']),
    ]));
  }
  card.appendChild(list);
  const checksToggle = renderFeedHistoryToggle({
    expanded: checksExpanded,
    total: displayedPairs.length,
    labelCount: orderedCheckIds.length,
    listId: 'detail-feed-checks-list',
    testId: 'detail-feed-checks-toggle',
    showAllKey: 'event.feedChecksShowAll',
    onClick: () => toggleFeedHistory(ctx, 'checks'),
  });
  if (checksToggle) card.appendChild(checksToggle);

  if (isActive) {
    card.appendChild(el('button', {
      className: 'btn btn-outline btn-sm',
      style: { marginTop: 'var(--space-3)' },
      'data-testid': 'detail-feed-check',
      onClick: () => openFeedCheckSheet(event, ctx.operationId),
    }, [t('event.feedCheck')]));
  }

  el2.appendChild(card);
  if (restoreChecksToggle) focusFeedHistoryToggle(el2, 'detail-feed-checks-toggle');
}

// ---------------------------------------------------------------------------
// §10: DMI / NPK Breakdown
// ---------------------------------------------------------------------------


function baleNpkDollar(nKg, pKg, kKg) {
  if (nKg == null) return '';
  // Newest price row (prices.npk, Tim Q1 A); no row → no $ suffix.
  const value = eventNpkValue({ nKg, pKg, kKg });
  if (value == null) return '';
  return ` \u00B7 $${Number(value).toFixed(2)} value`;
}

function renderBaleNpkBlock(card, event, unitSys) {
  const pws = (getAll('eventPaddockWindows') || []).filter(pw => pw.eventId === event.id && pw.noPasture);
  if (!pws.length) return;
  const todayStr = getLocalTodayStr();
  const start = getEventStart(event.id)?.date
    || deriveEventStartDate(event.id, {
      paddockWindows: getAll('eventPaddockWindows'),
      groupWindows: getAll('eventGroupWindows'),
      event,
    })
    || event.dateIn;
  if (!start) return;
  const end = event.dateOut || todayStr;
  const ctx = { ...homeDmiCtxFromStore(), windowStart: start, windowEnd: end, today: todayStr };
  const firstDay = new Map();
  for (const pw of pws) {
    const d = pw.dateOpened || start;
    if (!firstDay.has(pw.locationId) || d < firstDay.get(pw.locationId)) firstDay.set(pw.locationId, d);
  }
  const locIds = [...firstDay.keys()].sort((a, b) => {
    const da = firstDay.get(a);
    const db = firstDay.get(b);
    if (da !== db) return da < db ? -1 : 1;
    const na = getById('locations', a)?.name || '';
    const nb = getById('locations', b)?.name || '';
    return na.localeCompare(nb);
  });
  const rows = [];
  for (const id of locIds) {
    const loc = getById('locations', id);
    if (!loc || !isManagementLocation(loc)) continue;
    rows.push({ loc, npk: computeBaleNpk(loc, ctx, { eventId: event.id }) });
  }
  if (!rows.length) return;

  // OI-0314: the Locations-list format: each of N / P / K is the total with its
  // per-acre value in parentheses. No area (or unknown NPK) → totals only; the
  // list's phone rule drops the parentheticals.
  const showPerArea = !isPhoneViewport();
  const withPerArea = (trip, row, hasArea) => (showPerArea && hasArea && !trip.isNull
    ? {
      ...trip,
      n: trip.n + perAreaParenthetical(row.nPerHa, unitSys),
      p: trip.p + perAreaParenthetical(row.pPerHa, unitSys),
      k: trip.k + perAreaParenthetical(row.kPerHa, unitSys),
    }
    : trip);

  const rowEls = rows.map(({ loc, npk }, i, arr) => {
    const hasArea = Number(loc.areaHectares) > 0 && npk.nPerHa != null;
    const trip = withPerArea(npkTriplet(npk, unitSys, { perArea: false }), npk, hasArea);
    const dayLine = t(npk.baleDays === 1 ? 'event.baleNpk.rowOne' : 'event.baleNpk.row', {
      name: loc.name, days: npk.baleDays,
    });
    const dollar = arr.length === 1 ? baleNpkDollar(npk.nKg, npk.pKg, npk.kKg) : '';
    const npkLine = t('event.baleNpk.npk', trip) + partialSuffix(npk) + dollar;
    const hover = baleNpkHoverNotes(npk, unitSys);
    const children = [dayLine, el('div', {}, [npkLine])];
    return el('div', {
      style: { fontSize: '13px', padding: '4px 0 4px 8px' },
      'data-testid': `detail-bale-npk-row-${loc.id}`,
      ...(hover ? { title: hover } : {}),
    }, children);
  });

  const total = sumBaleNpkRows(rows.map(r => r.npk));
  const showTotal = rows.length >= 2;
  const dollar = showTotal ? baleNpkDollar(total.nKg, total.pKg, total.kKg) : '';
  if (showTotal) {
    // One combined per-acre figure: summed total / sum of the paddock areas;
    // any paddock without an area → totals only (Tim card t2234s8900).
    const areas = rows.map(r => Number(r.loc.areaHectares));
    const totalHa = areas.every(a => a > 0) ? areas.reduce((s, a) => s + a, 0) : 0;
    const totalPerHa = totalHa > 0 && total.nKg != null
      ? { nPerHa: total.nKg / totalHa, pPerHa: total.pKg / totalHa, kPerHa: total.kKg / totalHa }
      : null;
    const trip = withPerArea(npkTriplet(total, unitSys, { perArea: false }), totalPerHa, !!totalPerHa);
    const hover = baleNpkHoverNotes(total, unitSys);
    rowEls.push(el('div', {
      style: { fontSize: '13px', padding: '4px 0 4px 8px', fontWeight: '600' },
      'data-testid': 'detail-bale-npk-total',
      ...(hover ? { title: hover } : {}),
    }, [
      t('event.baleNpk.total'),
      el('div', {}, [t('event.baleNpk.npk', trip) + partialSuffix(total) + dollar]),
    ]));
  }

  card.appendChild(el('div', {
    'data-testid': 'detail-bale-npk',
    style: { marginTop: '8px' },
  }, [el('div', { style: { fontWeight: '600', fontSize: '13px' } }, [t('event.baleNpk.heading')]), ...rowEls]));
}

function renderDmiNpk(ctx) {
  const el2 = ctx.sections.dmiNpk;
  clear(el2);

  const unitSys = getUnitSystem();
  const event = getById('events', ctx.eventId);
  if (!event) return;

  const todayStr = getLocalTodayStr();
  const now = event.dateOut || todayStr;
  const memberships = getAll('animalGroupMemberships');
  const animals = getAll('animals');
  const animalClasses = getAll('animalClasses');
  const animalWeightRecords = getAll('animalWeightRecords');
  const calvingRecords = getAll('animalCalvingRecords');
  const animalLactationPeriods = getAll('animalLactationPeriods');
  const gws = getAll('eventGroupWindows').filter(gw => gw.eventId === ctx.eventId && !gw.dateLeft);
  const liveByGwId = new Map();
  for (const gw of gws) {
    liveByGwId.set(gw.id, {
      head: getLiveWindowHeadCount(gw, { memberships, animals, now }),
      avg: getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now }),
    });
  }
  const dmi2 = getCalcByName('DMI-2');

  const card = el('div', { className: 'card', style: { marginBottom: 'var(--space-5)' } }, [
    el('div', { className: 'sec', style: { marginBottom: 'var(--space-3)' } }, [t('event.dmiNpk')]),
  ]);

  // DMI line
  if (dmi2) {
    let dailyDmi = 0;
    const dmiResults = [];
    for (const gw of gws) {
      const live = liveByGwId.get(gw.id) || { head: 0, avg: 0 };
      // OI-0279: per-class DMI % from the group's member mix.
      const d = groupDayDmi(gw, now, { memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods, head: live.head, avgWeightKg: live.avg });
      dmiResults.push({ ...d, groupWindow: gw });
      dailyDmi += d.kg;
    }
    if (dailyDmi > 0) {
      // OI-0278 S3 row 33: one unit ("12.3 lb/day"), not "12.3 lbs lbs/day".
      const dmiStr = formatMeasure(dailyDmi, 'weight', { unitSystem: unitSys, decimals: 1 });
      const dmiNote = dmiBasisNote(dmiResults);
      card.appendChild(el('div', { style: { fontSize: '13px', padding: '4px 0' }, 'data-testid': 'detail-dmi-line', ...(dmiNote ? { title: dmiNote } : {}) }, [
        `${t('dmi.targetForecast')}: ${dmiStr}/day`,
      ]));
    }
  }

  // NPK line — OI-0291: shared helper (all group windows; card spacing).
  {
    const totals = computeEventNpkToDate(event, { today: todayStr });
    if (totals.hasGroups) {
      // OI-0314: combined per-acre figure = whole-event total / sum of the
      // event's paddock areas; totals only when any paddock has no area, and on phone.
      const fmt = formatEventNpkValue(totals, unitSys, {
        areaHa: isPhoneViewport() ? null : eventPaddockAreaHa(event.id),
        perAcre: true,
      });
      card.appendChild(el('div', {
        style: { fontSize: '13px', padding: '4px 0' },
        'data-testid': 'detail-npk-line',
        ...(fmt.hover ? { title: fmt.hover } : {}),
      }, [fmt.line]));
    }
    renderBaleNpkBlock(card, event, unitSys);
  }


  el2.appendChild(card);
}

// ---------------------------------------------------------------------------
// §11: Notes
// ---------------------------------------------------------------------------

function renderNotes(ctx) {
  const el2 = ctx.sections.notes;
  clear(el2);
  const event = getById('events', ctx.eventId);
  if (!event) return;

  let savedTimer = null;

  const textarea = el('textarea', {
    className: 'auth-input',
    style: { width: '100%', minHeight: '80px', resize: 'vertical' },
    'data-testid': 'detail-notes-textarea',
    value: event.notes || '',
    placeholder: t('event.notesPlaceholder'),
    onBlur: () => {
      // OI-0115 belt-and-braces: same teardown-guard pattern as the dateInInput
      // handler. A parent re-render can remove this textarea while a blur
      // event is in-flight; write back only if the element is still live.
      if (!textarea.isConnected) return;
      const newVal = textarea.value;
      if (newVal !== (event.notes || '')) {
        update('events', ctx.eventId, { notes: newVal }, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
        // Show "Saved" flash
        if (savedTimer) clearTimeout(savedTimer);
        savedIndicator.style.opacity = '1';
        savedTimer = setTimeout(() => { savedIndicator.style.opacity = '0'; }, 2000);
      }
    },
  });
  textarea.value = event.notes || '';

  const savedIndicator = el('span', {
    style: { fontSize: '12px', color: 'var(--color-green-base)', opacity: '0', transition: 'opacity 0.3s', marginLeft: 'var(--space-2)' },
    'data-testid': 'detail-notes-saved',
  }, [t('event.saved')]);

  el2.appendChild(el('div', { className: 'card', style: { marginBottom: 'var(--space-5)' } }, [
    el('div', { style: { display: 'flex', alignItems: 'center', marginBottom: 'var(--space-2)' } }, [
      el('span', { className: 'sec' }, [t('event.notes')]),
      savedIndicator,
    ]),
    textarea,
  ]));
}

// ---------------------------------------------------------------------------
// §12: Sub-move History
// ---------------------------------------------------------------------------

function renderSubmoves(ctx) {
  const el2 = ctx.sections.submoves;
  clear(el2);
  const event = getById('events', ctx.eventId);
  if (!event) return;

  const isActive = !event.dateOut;
  const allPws = getAll('eventPaddockWindows').filter(w => w.eventId === ctx.eventId);
  const sorted = [...allPws].sort((a, b) => (a.dateOpened || '').localeCompare(b.dateOpened || ''));
  const submoves = sorted;

  if (!submoves.length && !isActive) return;

  const card = el('div', { className: 'card', style: { marginBottom: 'var(--space-5)' } }, [
    el('div', { className: 'sec', style: { marginBottom: 'var(--space-3)' } }, [t('event.submoveHistory')]),
  ]);

  if (!submoves.length) {
    card.appendChild(el('div', { className: 'form-hint' }, [t('event.noSubmoves')]));
  }

  for (const pw of submoves) {
    const loc = getById('locations', pw.locationId);
    const locName = loc?.name || '?';
    const openDate = formatShortDate(pw.dateOpened);
    const closeDate = pw.dateClosed ? formatShortDate(pw.dateClosed) : '\u2014';

    card.appendChild(el('div', {
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px', padding: '4px 0', borderBottom: '1px solid var(--border)' },
    }, [
      el('span', {}, [`${locName} \u00B7 ${openDate} \u2013 ${closeDate}`]),
      isActive ? el('button', {
        className: 'btn btn-ghost btn-xs',
        onClick: () => { const evt = getById('events', ctx.eventId); openEditPaddockWindowDialog(pw, evt, ctx.operationId); },
      }, ['\u270E']) : null,
    ].filter(Boolean)));
  }

  if (isActive) {
    card.appendChild(el('button', {
      className: 'btn btn-outline btn-sm',
      style: { marginTop: 'var(--space-3)' },
      'data-testid': 'detail-add-submove',
      onClick: () => openSubmoveOpenSheet(event, ctx.operationId),
    }, [t('event.addSubmove')]));
  }

  el2.appendChild(card);
}

// ---------------------------------------------------------------------------
// §13: Actions (footer)
// ---------------------------------------------------------------------------

function renderActions(ctx) {
  const el2 = ctx.sections.actions;
  clear(el2);
  const event = getById('events', ctx.eventId);
  if (!event) return;

  const isActive = !event.dateOut;

  // Row 1: Primary action + Cancel (OI-0074 — v1 parity).
  // V2 auto-saves inline edits, so "Save & recalculate" re-runs every derived
  // view (DMI, NPK, capacity, chart) via renderAll(ctx) and then closes the
  // sheet. Gives the farmer explicit confidence pending values are fresh.
  el2.appendChild(el('div', { className: 'btn-row', style: { flexWrap: 'wrap', gap: '8px' } }, isActive ? [
    el('button', {
      className: 'btn btn-green',
      style: { flex: '2', minWidth: '160px' },
      'data-testid': 'detail-save-recalc',
      onClick: () => { renderAll(ctx); closeEventDetailSheet(); },
    }, [t('action.saveAndRecalculate')]),
    el('button', {
      className: 'btn btn-outline',
      style: { flex: '1', minWidth: '80px' },
      'data-testid': 'detail-cancel',
      onClick: () => closeEventDetailSheet(),
    }, [t('action.cancel')]),
  ] : [
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'detail-cancel',
      onClick: () => closeEventDetailSheet(),
    }, [t('action.cancel')]),
  ]));

  // Row 2: Close & Move (active only, amber full-width)
  if (isActive) {
    el2.appendChild(el('div', { style: { marginTop: '10px' } }, [
      el('button', {
        className: 'btn',
        style: { width: '100%', background: 'var(--amber)', color: '#fff', border: 'none', fontSize: '14px', fontWeight: '600', padding: '13px', borderRadius: 'var(--radius)', cursor: 'pointer' },
        'data-testid': 'detail-close-move',
        onClick: () => openCloseEventSheet(event, ctx.operationId),
      }, ['\u2B07 ' + t('event.closeAndMove')]),
    ]));
  }

  // Reopen button (closed events only)
  if (!isActive) {
    el2.appendChild(el('div', { style: { marginTop: '10px' } }, [
      el('button', {
        className: 'btn btn-outline',
        style: { width: '100%' },
        onClick: () => {
          const evt = getById('events', ctx.eventId);
          reopenEvent(evt, ctx.operationId, () => {
            // Re-render the detail sheet to reflect reopened state
            renderAll(ctx);
          });
        },
      }, ['Reopen event']),
    ]));
  }

  // Row 3: Delete (red, small, left-aligned)
  el2.appendChild(el('div', { style: { marginTop: '8px' } }, [
    el('button', {
      className: 'btn btn-red btn-sm',
      style: { width: 'auto', padding: '10px 16px', fontSize: '12px' },
      'data-testid': 'detail-delete',
      onClick: () => openDeleteConfirm(ctx),
    }, [t('action.delete') + ' event']),
  ]));
}

// ---------------------------------------------------------------------------
// Modals / Pickers
// ---------------------------------------------------------------------------

/** Remove group picker — Unplace vs Move to existing event */
function openRemoveGroupPicker(ctx, gw) {
  const event = getById('events', ctx.eventId);
  if (!event) return;

  const overlay = el('div', {
    className: 'modal-overlay',
    style: { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.5)', zIndex: '300', display: 'flex', alignItems: 'center', justifyContent: 'center' },
    onClick: (e) => { if (e.target === overlay) overlay.remove(); },
  }, [
    el('div', {
      className: 'card',
      style: { padding: 'var(--space-5)', maxWidth: '360px', width: '90%' },
    }, [
      el('h3', { style: { marginBottom: 'var(--space-4)' } }, [t('event.removeGroup')]),
      el('button', {
        className: 'btn btn-outline',
        style: { width: '100%', marginBottom: 'var(--space-2)' },
        'data-testid': 'detail-unplace-group',
        onClick: () => {
          openGroupRemoveSheet(gw);
          overlay.remove();
        },
      }, [t('event.unplace')]),
      el('button', {
        className: 'btn btn-outline',
        style: { width: '100%', marginBottom: 'var(--space-2)' },
        'data-testid': 'detail-move-group',
        onClick: () => {
          openMoveWizard(event, ctx.operationId, ctx.farmId);
          overlay.remove();
        },
      }, [t('event.moveToExisting')]),
      el('button', {
        className: 'btn btn-ghost',
        style: { width: '100%' },
        onClick: () => overlay.remove(),
      }, [t('action.cancel')]),
    ]),
  ]);

  document.body.appendChild(overlay);
}

/** Delete event confirmation */
function openDeleteConfirm(ctx) {
  const overlay = el('div', {
    className: 'modal-overlay',
    style: { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.5)', zIndex: '300', display: 'flex', alignItems: 'center', justifyContent: 'center' },
    onClick: (e) => { if (e.target === overlay) overlay.remove(); },
  }, [
    el('div', {
      className: 'card',
      style: { padding: 'var(--space-5)', maxWidth: '360px', width: '90%' },
    }, [
      el('h3', { style: { marginBottom: 'var(--space-3)' } }, [t('event.confirmDelete')]),
      el('p', { style: { color: 'var(--text2)', marginBottom: 'var(--space-4)' } }, [t('event.confirmDeleteDesc')]),
      el('div', { style: { display: 'flex', gap: 'var(--space-3)' } }, [
        el('button', {
          className: 'btn btn-danger',
          'data-testid': 'detail-confirm-delete',
          onClick: () => {
            remove('events', ctx.eventId, 'events');
            overlay.remove();
            closeEventDetailSheet();
          },
        }, [t('action.delete')]),
        el('button', {
          className: 'btn btn-outline',
          onClick: () => overlay.remove(),
        }, [t('action.cancel')]),
      ]),
    ]),
  ]);

  document.body.appendChild(overlay);
}
